/**
 * Smoke-check stacking math + exclusion waterfall against the seeded catalog.
 * Requires the dev server: npm run dev
 * Run: node scripts/verify-engine.mjs
 */

const API = process.env.STACKSCOUT_URL || "http://127.0.0.1:43123";

async function search(q, walletOverrides = {}) {
  const res = await fetch(`${API}/api/search`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      query: q,
      valuationMode: "POINTS_MILES",
      sortMode: "NET_EFFECTIVE",
      wallet: {
        cppByCurrency: {
          AMEX_MR: 1.5,
          CHASE_UR: 1.8,
          USD: 1,
          CASH: 1,
          AA_MILES: 1.4,
        },
        assumedTargetedCloIds: [
          "clo-amex-bloomies-100",
          "clo-chase-crate-10pct",
        ],
        includeTargetedOffers: true,
        highlightWarrantyCards: true,
        zipCode: "19103",
        ownedCardIds: [
          "card-amex-plat",
          "card-chase-fu",
          "card-chase-prime",
          "card-bofa-customized",
        ],
        ...walletOverrides,
      },
    }),
  });
  if (!res.ok) throw new Error(`Search failed for ${q}: ${res.status}`);
  return res.json();
}

function approx(a, b, tol = 1.5) {
  return Math.abs(a - b) <= tol;
}

const espresso = await search("De'Longhi Magnifica");
const byMerchant = Object.fromEntries(
  espresso.stacks.map((s) => [s.merchant.name, s])
);

const amazon = byMerchant["Amazon"];
const crate = byMerchant["Crate & Barrel"];
const bloomies = byMerchant["Bloomingdale's"];

const checks = [];

checks.push([
  "Bloomingdale's wins on net effective for espresso",
  bloomies.netEffectivePrice < crate.netEffectivePrice &&
    bloomies.netEffectivePrice < amazon.netEffectivePrice,
]);

checks.push([
  "Amazon portal excluded for small appliances",
  amazon.portal?.appliedRate === 0,
]);

checks.push([
  "Amazon Prime Visa 5% earn rate",
  amazon.cardSpend?.cardName.includes("Prime") &&
    approx(amazon.cardSpend.earnRate, 5),
]);

checks.push([
  "Bloomingdale's uses Amex + $100 CLO (joint optimize)",
  bloomies.cardSpend?.issuer === "Amex" &&
    approx(bloomies.clo?.rebateValue ?? 0, 100) &&
    approx(bloomies.netEffectivePrice, 423.28, 2),
]);

checks.push([
  "Crate stack includes TopCashback ~8%",
  crate.portal?.portalName === "TopCashback" &&
    approx(crate.portal.appliedRate, 8),
]);

const xm5 = await search("Sony WH-1000XM5");
const bb = xm5.stacks.find((s) => s.merchant.name === "Best Buy");
checks.push([
  "Best Buy Rakuten audio rule applies 1% not headline 6%",
  bb?.portal?.portalName === "Rakuten" && approx(bb.portal.appliedRate, 1),
]);

const dysonAuditRes = await fetch(`${API}/api/audit-portal`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    query: "Dyson V15",
    merchantName: "Best Buy",
    portalId: "portal-rakuten",
  }),
});
const dysonAudit = await dysonAuditRes.json();
checks.push([
  "Dyson brand exclusion → 0% on Rakuten at Best Buy",
  dysonAudit.audit?.appliedRate === 0 &&
    dysonAudit.audit?.matchedRule?.targetType === "BRAND",
]);

const extract = await fetch(`${API}/api/extract-terms`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    rawTerms:
      "Up to 6% cash back. Appliances & Home Theater: 6%. General Electronics & Audio: 1%. Apple, Dyson & Gaming Consoles: 0%. Gift cards excluded. Unlisted promo codes void cashback.",
  }),
});
const extracted = await extract.json();
checks.push([
  "Terms extractor finds brand + category rules",
  extracted.result?.exclusion_rules?.some((r) => r.target_type === "BRAND") &&
    extracted.result?.exclusion_rules?.some((r) => r.target_type === "CATEGORY"),
]);

let failed = 0;
for (const [name, ok] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}`);
  if (!ok) failed += 1;
}

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  console.log(
    JSON.stringify(
      {
        amazonNet: amazon?.netEffectivePrice,
        crateNet: crate?.netEffectivePrice,
        bloomiesNet: bloomies?.netEffectivePrice,
        bloomiesBreakdown: {
          portal: bloomies?.portal?.rebateValue,
          card: bloomies?.cardSpend?.rebateValue,
          cardName: bloomies?.cardSpend?.cardName,
          clo: bloomies?.clo?.rebateValue,
          loyalty: bloomies?.loyaltyValue,
        },
        bestBuyXm5Rate: bb?.portal?.appliedRate,
        dysonAudit: dysonAudit?.audit,
      },
      null,
      2
    )
  );
  process.exit(1);
}

console.log(`\nAll ${checks.length} checks passed`);
