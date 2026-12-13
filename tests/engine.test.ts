import { describe, expect, it } from "vitest";
import { getPortalRateAudit } from "../src/lib/exclusion-engine";
import { extractRulesLocally } from "../src/lib/llm-extraction";
import {
  DEFAULT_WALLET,
  LISTINGS,
  PRODUCTS,
} from "../src/lib/seed-data";
import {
  buildCheckoutRecipe,
  resolveProduct,
  searchAndStack,
} from "../src/lib/stack-calculator";
import type { UserWallet } from "../src/lib/types";

// Fixed clock so offer expiry and promo windows don't make tests flaky.
const NOW = new Date("2026-10-28T12:00:00Z");

const BASE_WALLET: UserWallet = {
  ...DEFAULT_WALLET,
  cppByCurrency: { USD: 1, CASH: 1, AMEX_MR: 1.5, CHASE_UR: 1.8, AA_MILES: 1.4 },
  assumedTargetedCloIds: ["clo-amex-bloomies-100", "clo-chase-crate-10pct"],
  includeTargetedOffers: true,
  highlightWarrantyCards: true,
  zipCode: "19103",
  ownedCardIds: [
    "card-amex-plat",
    "card-chase-fu",
    "card-chase-prime",
    "card-bofa-customized",
  ],
};

function search(q: string, wallet: Partial<UserWallet> = {}, now = NOW, mode: "POINTS_MILES" | "CASH_ONLY" = "POINTS_MILES") {
  const result = searchAndStack(q, { ...BASE_WALLET, ...wallet }, mode, "NET_EFFECTIVE", now);
  if (!result) throw new Error(`no result for ${q}`);
  return Object.fromEntries(result.stacks.map((s) => [s.merchant.name, s]));
}

describe("stacking math", () => {
  it("ranks Bloomingdale's first for the espresso machine using Amex + CLO", () => {
    const s = search("De'Longhi Magnifica");
    expect(s["Bloomingdale's"].netEffectivePrice).toBeLessThan(s["Crate & Barrel"].netEffectivePrice);
    expect(s["Bloomingdale's"].netEffectivePrice).toBeLessThan(s["Amazon"].netEffectivePrice);
    expect(s["Bloomingdale's"].cardSpend?.issuer).toBe("Amex");
    expect(s["Bloomingdale's"].clo?.rebateValue).toBeCloseTo(100, 1);
    expect(s["Bloomingdale's"].netEffectivePrice).toBeCloseTo(423.28, 1);
  });

  it("applies the Amazon Prime Visa 5% and the Amazon small-appliance portal exclusion", () => {
    const amazon = search("De'Longhi Magnifica")["Amazon"];
    expect(amazon.portal?.appliedRate).toBe(0);
    expect(amazon.cardSpend?.cardName).toContain("Prime");
    expect(amazon.cardSpend?.earnRate).toBe(5);
  });

  it("uses the 1% audio rule instead of the 6% headline at Best Buy", () => {
    const bb = search("Sony WH-1000XM5")["Best Buy"];
    expect(bb.portal?.portalName).toBe("Rakuten");
    expect(bb.portal?.appliedRate).toBe(1);
  });
});

describe("card-linked offers", () => {
  it("ignores expired offers", () => {
    const before = search("De'Longhi Magnifica", {}, NOW)["Bloomingdale's"];
    const after = search("De'Longhi Magnifica", {}, new Date("2026-12-12T12:00:00Z"))["Bloomingdale's"];
    expect(before.clo?.clo.cloId).toBe("clo-amex-bloomies-100");
    expect(after.clo?.clo.cloId).not.toBe("clo-amex-bloomies-100");
  });

  it("applies no offers when the wallet has no cards", () => {
    const s = search("De'Longhi Magnifica", { ownedCardIds: [] });
    for (const stack of Object.values(s)) {
      expect(stack.cardSpend).toBeNull();
      expect(stack.clo).toBeNull();
    }
  });

  it("does not combine a PayPal-only bonus with a card-linked offer", () => {
    const stack = search("Technivorm Moccamaster", {
      ownedCardIds: ["card-cff"],
    })["Crate & Barrel"];
    // Either PayPal bonus with no offer, or direct card entry with the offer.
    if (stack.cardSpend?.paymentReq === "PAYPAL") {
      expect(stack.clo).toBeNull();
    } else {
      expect(stack.cardSpend?.paymentReq).toBe("ANY");
    }
  });

  it("values bonus-point offers at 1 cent in cash-only mode", () => {
    const cash = search(
      "Sony WH-1000XM5",
      { assumedTargetedCloIds: ["clo-amex-bestbuy-points"] },
      NOW,
      "CASH_ONLY"
    )["Best Buy"];
    const points = search("Sony WH-1000XM5", { assumedTargetedCloIds: ["clo-amex-bestbuy-points"] })["Best Buy"];
    expect(cash.clo?.rebateValue).toBeLessThan(points.clo?.rebateValue ?? 0);
  });
});

describe("spend caps", () => {
  it("earns the bonus rate only up to the cap", () => {
    const stack = search("Tudor Ranger 39mm", { ownedCardIds: ["card-bofa-customized"] })["Bloomingdale's"];
    const gross = stack.grossCheckout;
    const expected = 2500 * 0.03 + (gross - 2500) * 0.01;
    expect(stack.cardSpend?.rebateValue).toBeCloseTo(expected, 2);
  });
});

function rakutenAudit(productId: string, listingId: string, titleSuffix = "", titleOverride?: string) {
  const product = PRODUCTS.find((p) => p.productId === productId)!;
  const listing = LISTINGS.find((l) => l.listingId === listingId)!;
  return getPortalRateAudit(
    "portal-rakuten",
    listing.merchantId,
    { ...product, title: titleOverride ?? `${product.title}${titleSuffix}` },
    listing,
    BASE_WALLET,
    "POINTS_MILES"
  );
}

describe("exclusion waterfall", () => {
  it("gives Dyson 0% on Rakuten at Best Buy via the brand rule", () => {
    const rate = rakutenAudit("prod-dyson-v15", "list-dyson-bestbuy");
    expect(rate?.appliedRate).toBe(0);
    expect(rate?.matchedRule?.targetType).toBe("BRAND");
  });

  it("does not treat a 'Renewed' title as a gift card", () => {
    const rate = rakutenAudit("prod-sony-xm5", "list-xm5-bestbuy", " (Renewed)");
    expect(rate?.matchedRule?.targetType).not.toBe("GIFT_CARD");
    expect(rate?.appliedRate).toBe(1);
  });

  it("fires the gift-card rule on a gift card title", () => {
    const rate = rakutenAudit("prod-sony-xm5", "list-xm5-bestbuy", "", "Best Buy Gift Card $100");
    expect(rate?.appliedRate).toBe(0);
    expect(rate?.matchedRule?.targetType).toBe("GIFT_CARD");
  });
});

describe("product resolution", () => {
  it("matches by UPC and by name", () => {
    expect(resolveProduct("8712072539785")?.productId).toBe("prod-moccamaster");
    expect(resolveProduct("Dyson V15")?.productId).toBe("prod-dyson-v15");
  });

  it("matches retailer URLs to the right product", () => {
    expect(resolveProduct("https://www.amazon.com/dp/B09XS7JWHH")?.productId).toBe("prod-sony-xm5");
    expect(resolveProduct("https://www.bestbuy.com/site/dyson-v15/6482023.p")?.productId).toBe("prod-dyson-v15");
  });

  it("returns nothing for unknown URLs and unrelated searches", () => {
    expect(resolveProduct("https://www.amazon.com/dp/B000000000")).toBeNull();
    expect(resolveProduct("Apple AirPods Pro")).toBeNull();
    expect(resolveProduct("Sony Bravia TV")).toBeNull();
  });
});

describe("checkout recipe", () => {
  it("states the minimum spend against the full checkout total", () => {
    const stack = search("De'Longhi Magnifica")["Bloomingdale's"];
    const last = buildCheckoutRecipe(stack).at(-1)!;
    expect(last.body).toContain("including tax and shipping");
    expect(last.body).not.toContain("pre-tax");
  });
});

describe("terms extraction", () => {
  const terms =
    "Up to 6% cash back. Appliances & Home Theater: 6%. General Electronics & Audio: 1%. Apple, Dyson & Gaming Consoles: 0%. Gift cards excluded. Unlisted promo codes void cashback.";

  it("finds brand and category rules", () => {
    const { exclusion_rules } = extractRulesLocally(terms);
    expect(exclusion_rules.some((r) => r.target_type === "BRAND")).toBe(true);
    expect(exclusion_rules.some((r) => r.target_type === "CATEGORY")).toBe(true);
  });
});
