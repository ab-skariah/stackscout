import {
  CATEGORIES,
  EXCLUSION_RULES,
  PORTALS,
  PORTAL_RATES,
} from "./seed-data";
import type {
  CanonicalProduct,
  MerchantListing,
  PortalExclusionRule,
  PortalMerchantRate,
  ResolvedPortalRate,
  ShoppingPortal,
  UserWallet,
  ValuationMode,
} from "./types";

const SKU_KEYWORDS = [
  "gift card",
  "pre-order",
  "preorder",
  "refurbished",
  "renewal",
  "renewed",
  "subscription",
  "warranty plan",
];

function getCategorySlug(categoryId: string): string | null {
  return CATEGORIES.find((c) => c.categoryId === categoryId)?.slug ?? null;
}

function getCategoryAncestorSlugs(categoryId: string): string[] {
  const slugs: string[] = [];
  let current = CATEGORIES.find((c) => c.categoryId === categoryId);
  while (current) {
    slugs.push(current.slug);
    current = current.parentCategoryId
      ? CATEGORIES.find((c) => c.categoryId === current!.parentCategoryId)
      : undefined;
  }
  return slugs;
}

function getRulesForRate(rateId: string): PortalExclusionRule[] {
  return EXCLUSION_RULES.filter((r) => r.rateId === rateId).sort(
    (a, b) => a.rulePriority - b.rulePriority || b.confidenceScore - a.confidenceScore
  );
}

/**
 * 4-step waterfall from the StackScout spec:
 * 1. Brand exclusion (priority 1)
 * 2. SKU keyword / gift card (priority 2)
 * 3. Category tree walk leaf → root (priority 3)
 * 4. Fallback to base_fallback_rate
 */
export function resolvePortalRateForProduct(
  rate: PortalMerchantRate,
  portal: ShoppingPortal,
  product: CanonicalProduct,
  listing: MerchantListing,
  wallet: UserWallet,
  valuationMode: ValuationMode
): ResolvedPortalRate {
  const rules = getRulesForRate(rate.rateId);
  const titleLower = `${product.title} ${listing.merchantSku}`.toLowerCase();
  const categorySlugs = getCategoryAncestorSlugs(product.categoryId);

  let appliedRate = rate.baseFallbackRate;
  let matchedRule: PortalExclusionRule | null = null;
  let appliedReason = `Fallback rate of ${rate.baseFallbackRate}% ("all other purchases")`;

  // Step 1: Brand
  const brandRule = rules.find(
    (r) =>
      r.rulePriority === 1 &&
      r.targetType === "BRAND" &&
      r.targetValue.toLowerCase() === product.brandName.toLowerCase()
  );
  if (brandRule) {
    appliedRate = brandRule.overrideRate;
    matchedRule = brandRule;
    appliedReason = `Brand exclusion matched: ${product.brandName} → ${appliedRate}%`;
  } else {
    // Step 2: SKU keyword / gift card
    const keywordRule = rules.find((r) => {
      if (r.rulePriority !== 2) return false;
      if (r.targetType === "GIFT_CARD" || r.targetType === "SKU_KEYWORD") {
        const needle = r.targetValue.toLowerCase();
        return (
          titleLower.includes(needle) ||
          SKU_KEYWORDS.some((k) => titleLower.includes(k) && needle.includes(k.split(" ")[0]))
        );
      }
      return false;
    });

    // Also fire gift-card rules when title contains gift card keywords even without exact match
    const giftCardHit =
      !keywordRule &&
      SKU_KEYWORDS.some((k) => titleLower.includes(k)) &&
      rules.find((r) => r.rulePriority === 2 && (r.targetType === "GIFT_CARD" || r.targetType === "SKU_KEYWORD"));

    const step2 = keywordRule ?? giftCardHit ?? null;
    if (step2) {
      appliedRate = step2.overrideRate;
      matchedRule = step2;
      appliedReason = `SKU/keyword rule matched ("${step2.targetValue}") → ${appliedRate}%`;
    } else {
      // Step 3: Category tree — most specific first
      for (const slug of categorySlugs) {
        const catRule = rules.find(
          (r) =>
            r.rulePriority === 3 &&
            r.targetType === "CATEGORY" &&
            r.targetValue === slug
        );
        if (catRule) {
          appliedRate = catRule.overrideRate;
          matchedRule = catRule;
          const leaf = getCategorySlug(product.categoryId);
          appliedReason = `Category rule for "${slug}" applied to ${leaf} → ${appliedRate}%`;
          break;
        }
      }
    }
  }

  const currency =
    valuationMode === "CASH_ONLY" && portal.rewardCurrency !== "USD"
      ? "USD"
      : portal.rewardCurrency;

  // When forcing cash-only on a points portal, treat rate as cash % at 1.0 cpp
  const effectiveCurrency =
    valuationMode === "CASH_ONLY" ? "USD" : portal.rewardCurrency;
  const cpp =
    valuationMode === "CASH_ONLY"
      ? 1.0
      : (wallet.cppByCurrency[currency] ?? portal.defaultCppValuation);

  // Portal rebate off pre-tax merchandise subtotal P_m
  // For PERCENTAGE: points = P * rate%; value = points * (cpp/100) when cpp is cents-per-point
  // Spec: V_portal is dollars per point, or 1.0 for cash.
  // Wallet stores cpp as cents per point (1.6 = 1.6¢). Convert: dollars = points * (cpp/100)
  const rateFraction = appliedRate / 100;
  let pointsEarned = 0;
  let rebateValue = 0;

  if (rate.rateType === "PERCENTAGE") {
    if (effectiveCurrency === "USD" || effectiveCurrency === "CASH") {
      rebateValue = listing.basePrice * rateFraction;
      pointsEarned = rebateValue;
    } else {
      // e.g. 10x MR on $359 → 3590 points; value at 1.6 cpp = 3590 * 0.016
      pointsEarned = listing.basePrice * appliedRate; // 10x means 10 points per dollar
      // Heuristic: rates labeled as "x" multipliers for points portals when currency isn't cash
      // For cash portals with % , appliedRate is percent. For MR portals, headline is often "10x".
      // Our seed uses 10.0 for 10x — treat non-USD portal rates as points-per-dollar multipliers.
      rebateValue = pointsEarned * (cpp / 100);
    }
  } else {
    rebateValue = appliedRate;
    pointsEarned = appliedRate;
  }

  return {
    portalId: portal.portalId,
    portalName: portal.name,
    rewardCurrency: effectiveCurrency,
    headlineRate: rate.headlineRate,
    appliedRate,
    rateType: rate.rateType,
    stacksWithPromoCodes: rate.stacksWithPromoCodes,
    matchedRule,
    appliedReason,
    allRules: rules,
    lastVerifiedAt: rate.lastVerifiedAt,
    cpp,
    rebateValue,
    pointsEarned,
  };
}

export function findBestPortalForListing(
  product: CanonicalProduct,
  listing: MerchantListing,
  wallet: UserWallet,
  valuationMode: ValuationMode
): ResolvedPortalRate | null {
  const rates = PORTAL_RATES.filter((r) => r.merchantId === listing.merchantId);
  let best: ResolvedPortalRate | null = null;

  for (const rate of rates) {
    const portal = PORTALS.find((p) => p.portalId === rate.portalId);
    if (!portal) continue;
    const resolved = resolvePortalRateForProduct(
      rate,
      portal,
      product,
      listing,
      wallet,
      valuationMode
    );
    if (!best || resolved.rebateValue > best.rebateValue) {
      best = resolved;
    }
  }

  return best;
}

export function getPortalRateAudit(
  portalId: string,
  merchantId: string,
  product: CanonicalProduct,
  listing: MerchantListing,
  wallet: UserWallet,
  valuationMode: ValuationMode
): ResolvedPortalRate | null {
  const rate = PORTAL_RATES.find(
    (r) => r.portalId === portalId && r.merchantId === merchantId
  );
  const portal = PORTALS.find((p) => p.portalId === portalId);
  if (!rate || !portal) return null;
  return resolvePortalRateForProduct(
    rate,
    portal,
    product,
    listing,
    wallet,
    valuationMode
  );
}
