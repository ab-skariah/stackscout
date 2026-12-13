import { describe, expect, it } from "vitest";
import { getPortalRateAudit } from "../src/lib/exclusion-engine";
import { extractRulesLocally } from "../src/lib/llm-extraction";
import {
  DEFAULT_WALLET,
  CARD_LINKED_OFFERS,
  LISTINGS,
  PORTAL_RATES,
  PRODUCTS,
} from "../src/lib/seed-data";
import {
  buildCheckoutRecipe,
  qualifyingAmount,
  resolveProduct,
  searchAndStack,
} from "../src/lib/stack-calculator";
import { formatAge, isStale } from "../src/lib/utils";
import type { CardLinkedOffer, MinSpendBasis, UserWallet } from "../src/lib/types";

// Fixed clock so offer expiry and promo windows don't make tests flaky.
const NOW = new Date("2026-10-28T12:00:00Z");

const PORTAL_TERMS_BEST_BUY = PORTAL_RATES.find((r) => r.rateId === "rate-rakuten-bestbuy")!.rawTermsText;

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

describe("minimum-spend basis", () => {
  const amounts = { merchandise: 359, shipping: 10, tax: 28.72, gross: 397.72 };
  const offer = (basis?: MinSpendBasis): CardLinkedOffer => ({
    cloId: "test",
    issuer: "AMEX_OFFERS",
    merchantId: "merch-bloomies",
    offerType: "STATEMENT_CREDIT",
    minSpend: 380,
    minSpendBasis: basis,
    rebateValue: 50,
    maxRebateCap: null,
    isTargeted: true,
    expirationDate: "2026-12-31",
    description: "test offer",
  });

  it("measures each basis differently, defaulting to item price only", () => {
    expect(qualifyingAmount(offer(), amounts)).toBe(359);
    expect(qualifyingAmount(offer("MERCHANDISE"), amounts)).toBe(359);
    expect(qualifyingAmount(offer("MERCHANDISE_PLUS_TAX"), amounts)).toBeCloseTo(387.72, 2);
    expect(qualifyingAmount(offer("GROSS"), amounts)).toBeCloseTo(397.72, 2);
  });

  it("qualifies an offer only when its own basis meets the minimum", () => {
    // Moccamaster at Bloomingdale's: $359 item, free shipping, ~$28.72 tax.
    const run = (basis?: MinSpendBasis) => {
      const test = { ...offer(basis), cloId: "test-min-spend" };
      CARD_LINKED_OFFERS.push(test);
      try {
        return search("Technivorm Moccamaster", {
          ownedCardIds: ["card-amex-plat"],
          assumedTargetedCloIds: ["test-min-spend"],
        })["Bloomingdale's"].clo;
      } finally {
        CARD_LINKED_OFFERS.pop();
      }
    };
    expect(run("MERCHANDISE")).toBeNull(); // $359 < $380
    expect(run("MERCHANDISE_PLUS_TAX")?.clo.cloId).toBe("test-min-spend"); // $387.72 >= $380
    expect(run("GROSS")?.clo.cloId).toBe("test-min-spend");
  });

  it("applies percent-back to the same amount the minimum is measured on", () => {
    const stack = search("Technivorm Moccamaster", {
      ownedCardIds: ["card-chase-fu"],
      assumedTargetedCloIds: ["clo-chase-crate-10pct"],
    })["Crate & Barrel"];
    // Chase counts sales tax; 10% of (359 + tax), capped at $30.
    expect(stack.clo?.rebateValue).toBe(30);
  });

  it("explains the basis in the checkout recipe", () => {
    const stack = search("De'Longhi Magnifica")["Bloomingdale's"];
    const last = buildCheckoutRecipe(stack).at(-1)!;
    expect(last.body).toContain("item price before tax and shipping");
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

describe("terms extraction details", () => {
  it("does not emit duplicate rules", () => {
    const terms = PORTAL_TERMS_BEST_BUY;
    const { exclusion_rules } = extractRulesLocally(terms);
    const keys = exclusion_rules.map((r) => `${r.target_type}|${r.target_value}|${r.override_rate}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("reads promo-code stackability from what the terms actually say", () => {
    expect(extractRulesLocally("5% cash back. Promo codes are allowed.").stacks_with_promo_codes).toBe(true);
    expect(extractRulesLocally("5% cash back. Coupon codes do not void cashback.").stacks_with_promo_codes).toBe(true);
    expect(extractRulesLocally("5% cash back.").stacks_with_promo_codes).toBe(true);
    expect(extractRulesLocally("5% cash back. Unlisted promo codes void cashback.").stacks_with_promo_codes).toBe(false);
    expect(extractRulesLocally("5% cash back. Coupons not listed on Rakuten void cashback.").stacks_with_promo_codes).toBe(false);
    expect(extractRulesLocally("5% cash back. Promo codes are not allowed.").stacks_with_promo_codes).toBe(false);
  });
});

describe("quick wins", () => {
  it("resolves a bare ASIN or retailer SKU", () => {
    expect(resolveProduct("B09XS7JWHH")?.productId).toBe("prod-sony-xm5");
    expect(resolveProduct("b09xs7jwhh")?.productId).toBe("prod-sony-xm5");
    expect(resolveProduct("6482023")?.productId).toBe("prod-dyson-v15");
  });

  it("exposes the fallback rate and any new-member bonus on the portal result", () => {
    const rakuten = search("Technivorm Moccamaster")["Bloomingdale's"].portal;
    expect(rakuten?.portalName).toBe("Rakuten");
    expect(rakuten?.fallbackRate).toBe(10);
    expect(rakuten?.newUserBonus).toContain("$50");
    const topcashback = search("Technivorm Moccamaster")["Crate & Barrel"].portal;
    expect(topcashback?.newUserBonus).toBeUndefined();
  });

  it("formats price age and flags stale prices", () => {
    const now = new Date("2026-10-28T12:00:00Z");
    expect(formatAge("2026-10-28T11:30:00Z", now)).toBe("30 min ago");
    expect(formatAge("2026-10-28T09:00:00Z", now)).toBe("3 hrs ago");
    expect(formatAge("2026-10-26T12:00:00Z", now)).toBe("2 days ago");
    expect(isStale("2026-10-28T09:00:00Z", now)).toBe(false);
    expect(isStale("2026-10-25T12:00:00Z", now)).toBe(true);
  });
});

describe("refurbished and pre-order exclusions", () => {
  function audit(portalId: string, title: string, listingId = "list-xm5-bestbuy") {
    const product = PRODUCTS.find((p) => p.productId === "prod-sony-xm5")!;
    const listing = LISTINGS.find((l) => l.listingId === listingId)!;
    return getPortalRateAudit(
      portalId,
      listing.merchantId,
      { ...product, title },
      listing,
      BASE_WALLET,
      "POINTS_MILES"
    );
  }

  it("TopCashback excludes refurbished items at Best Buy, but not new ones", () => {
    const refurb = audit("portal-topcashback", "Sony WH-1000XM5 Headphones (Refurbished)");
    expect(refurb?.appliedRate).toBe(0);
    expect(refurb?.matchedRule?.targetValue).toBe("Refurbished");
    expect(audit("portal-topcashback", "Sony WH-1000XM5 Headphones")?.appliedRate).toBe(1);
  });

  it("does not invent exclusions for portals whose terms don't list them", () => {
    // Rakuten's seeded Best Buy terms say nothing about refurbished items.
    expect(audit("portal-rakuten", "Sony WH-1000XM5 (Refurbished)")?.appliedRate).toBe(1);
  });

  it("matches keywords regardless of hyphens and spaces", () => {
    const rate = audit("portal-rakuten", "Best Buy Gift-Card $50");
    expect(rate?.matchedRule?.targetType).toBe("GIFT_CARD");
  });

  it("extracts refurbished / pre-order exclusions only when the terms exclude them", () => {
    const rules = (terms: string) =>
      extractRulesLocally(terms).exclusion_rules
        .filter((r) => r.target_type === "SKU_KEYWORD")
        .map((r) => r.target_value);
    expect(rules("Up to 2%. Gift cards and refurbished products excluded.")).toEqual(["Refurbished"]);
    expect(rules("Pre-orders are not eligible for cash back. Refurbished items earn 2%.")).toEqual(["Pre-order"]);
    expect(rules("Up to 2% on everything.")).toEqual([]);
  });

  it("the seeded TopCashback terms text and rules agree", () => {
    const rate = PORTAL_RATES.find((r) => r.rateId === "rate-tc-bestbuy")!;
    const extracted = extractRulesLocally(rate.rawTermsText).exclusion_rules;
    expect(extracted.some((r) => r.target_value === "Refurbished")).toBe(true);
    expect(extracted.some((r) => r.target_type === "GIFT_CARD")).toBe(true);
  });
});

