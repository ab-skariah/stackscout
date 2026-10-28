import { findBestPortalForListing } from "./exclusion-engine";
import {
  CARD_LINKED_OFFERS,
  CARD_MULTIPLIERS,
  CATEGORIES,
  CREDIT_CARDS,
  LISTINGS,
  LOYALTY_OVERLAYS,
  MCC_MAPPINGS,
  MERCHANTS,
  PRODUCTS,
  TAX_RATES_BY_ZIP,
} from "./seed-data";
import type {
  CanonicalProduct,
  CardLinkedOffer,
  CheckoutStep,
  CreditCard,
  Merchant,
  MerchantListing,
  ProductCategory,
  ResolvedCardSpend,
  ResolvedClo,
  SearchResult,
  SortMode,
  StackBreakdown,
  UserWallet,
  ValuationMode,
} from "./types";

function getTaxRate(zip: string): number {
  return TAX_RATES_BY_ZIP[zip] ?? 0.08;
}

function categoryPath(categoryId: string): ProductCategory[] {
  const path: ProductCategory[] = [];
  let current = CATEGORIES.find((c) => c.categoryId === categoryId);
  while (current) {
    path.unshift(current);
    current = current.parentCategoryId
      ? CATEGORIES.find((c) => c.categoryId === current!.parentCategoryId)
      : undefined;
  }
  return path;
}

function categoryPathNames(categoryId: string): string[] {
  return categoryPath(categoryId).map((c) => c.displayName);
}

function isMultiplierActive(
  start: string | null,
  end: string | null,
  today = new Date()
): boolean {
  if (!start && !end) return true;
  const t = today.getTime();
  if (start && t < new Date(start).getTime()) return false;
  if (end && t > new Date(end + "T23:59:59").getTime()) return false;
  return true;
}

function scoreCardSpend(
  card: CreditCard,
  merchant: Merchant,
  grossCheckout: number,
  wallet: UserWallet,
  valuationMode: ValuationMode
): ResolvedCardSpend {
  const mcc = MCC_MAPPINGS.find((m) => m.merchantId === merchant.merchantId);
  const candidates = CARD_MULTIPLIERS.filter(
    (m) => m.cardId === card.cardId && isMultiplierActive(m.validStartDate, m.validEndDate)
  );

  let earnRate = card.baseEarnRate;
  let earnSource = `Base ${card.baseEarnRate}x ${card.rewardCurrency.replace(/_/g, " ")}`;
  let paymentCaution: string | undefined;

  const merchantOverride = candidates.find(
    (m) => m.merchantOverrideId === merchant.merchantId
  );
  if (merchantOverride) {
    earnRate = merchantOverride.earnRate;
    earnSource = `${earnRate}% at ${merchant.name}`;
  } else {
    const applePayMult = candidates.find(
      (m) => m.paymentMethodReq === "APPLE_PAY" && merchant.acceptsApplePay
    );
    const paypalMult = candidates.find(
      (m) => m.paymentMethodReq === "PAYPAL" && merchant.acceptsPaypal
    );
    const mccMult = candidates.find(
      (m) =>
        m.paymentMethodReq === "ANY" &&
        m.mccCode &&
        (m.mccCode === mcc?.mccCode ||
          (m.mccCode === "5964" && merchant.domain !== "walmart.com"))
    );

    const ranked = [
      applePayMult && { m: applePayMult, label: `${applePayMult.earnRate}x via Apple Pay` },
      paypalMult && { m: paypalMult, label: `${paypalMult.earnRate}x via PayPal` },
      mccMult && {
        m: mccMult,
        label: `${mccMult.earnRate}x ${mcc?.categoryLabel ?? "category"}`,
      },
    ].filter(Boolean) as { m: (typeof candidates)[0]; label: string }[];

    ranked.sort((a, b) => b.m.earnRate - a.m.earnRate);
    if (ranked[0] && ranked[0].m.earnRate > earnRate) {
      earnRate = ranked[0].m.earnRate;
      earnSource = ranked[0].label;
      if (ranked[0].m.paymentMethodReq === "APPLE_PAY") {
        paymentCaution =
          "Requires Apple Pay. May interfere with some Amex Offer merchant ID tracking.";
      }
      if (ranked[0].m.paymentMethodReq === "PAYPAL") {
        paymentCaution = "Requires PayPal checkout for this bonus category.";
      }
    }
  }

  const cpp =
    card.rewardCurrency === "CASH" ||
    card.rewardCurrency === "USD" ||
    valuationMode === "CASH_ONLY"
      ? 1.0
      : (wallet.cppByCurrency[card.rewardCurrency] ?? 1.0);

  let pointsEarned = 0;
  let rebateValue = 0;

  if (
    card.rewardCurrency === "CASH" ||
    card.rewardCurrency === "USD" ||
    valuationMode === "CASH_ONLY"
  ) {
    rebateValue = grossCheckout * (earnRate / 100);
    pointsEarned = rebateValue;
  } else {
    pointsEarned = grossCheckout * earnRate;
    rebateValue = pointsEarned * (cpp / 100);
  }

  return {
    cardId: card.cardId,
    cardName: card.cardName,
    issuer: card.issuer,
    rewardCurrency: valuationMode === "CASH_ONLY" ? "USD" : card.rewardCurrency,
    earnRate,
    earnSource,
    cpp,
    rebateValue,
    pointsEarned,
    hasExtendedWarranty: card.hasExtendedWarranty,
    hasPurchaseProtection: card.hasPurchaseProtection,
    hasReturnProtection: card.hasReturnProtection,
    paymentCaution,
  };
}

/** Jointly pick the card + CLO combo with the highest combined rebate. */
function resolveCardAndClo(
  merchant: Merchant,
  grossCheckout: number,
  wallet: UserWallet,
  valuationMode: ValuationMode
): { cardSpend: ResolvedCardSpend | null; clo: ResolvedClo | null } {
  const owned = CREDIT_CARDS.filter((c) => wallet.ownedCardIds.includes(c.cardId));
  if (owned.length === 0) {
    return { cardSpend: null, clo: resolveClo(merchant.merchantId, grossCheckout, wallet, null) };
  }

  let bestCard: ResolvedCardSpend | null = null;
  let bestClo: ResolvedClo | null = null;
  let bestTotal = -1;

  for (const card of owned) {
    const scored = scoreCardSpend(card, merchant, grossCheckout, wallet, valuationMode);
    const clo = resolveClo(merchant.merchantId, grossCheckout, wallet, scored);
    const total = scored.rebateValue + (clo?.rebateValue ?? 0);
    const warrantyBoost =
      wallet.highlightWarrantyCards && scored.hasExtendedWarranty ? 0.001 : 0;

    if (total + warrantyBoost > bestTotal) {
      bestTotal = total + warrantyBoost;
      bestCard = scored;
      bestClo = clo;
    }
  }

  return { cardSpend: bestCard, clo: bestClo };
}

function resolveClo(
  merchantId: string,
  grossCheckout: number,
  wallet: UserWallet,
  card: ResolvedCardSpend | null
): ResolvedClo | null {
  if (!wallet.includeTargetedOffers && !CARD_LINKED_OFFERS.some((o) => !o.isTargeted)) {
    return null;
  }

  const offers = CARD_LINKED_OFFERS.filter((o) => {
    if (o.merchantId !== merchantId) return false;
    if (o.isTargeted && !wallet.includeTargetedOffers) return false;
    if (o.isTargeted && !wallet.assumedTargetedCloIds.includes(o.cloId)) return false;
    // Prefer issuer alignment when possible
    if (card && o.issuer.startsWith("AMEX") && card.issuer !== "Amex") return false;
    if (card && o.issuer.startsWith("CHASE") && card.issuer !== "Chase") return false;
    if (card && o.issuer.startsWith("BANKAMERI") && card.issuer !== "BofA") return false;
    return true;
  });

  let best: ResolvedClo | null = null;

  for (const offer of offers) {
    const qualifies = grossCheckout >= offer.minSpend;
    let rebateValue = 0;
    let reason = qualifies
      ? "Meets minimum spend"
      : `Needs $${offer.minSpend.toFixed(2)} pre-rebate gross (have $${grossCheckout.toFixed(2)})`;

    if (qualifies) {
      if (offer.offerType === "STATEMENT_CREDIT") {
        rebateValue = offer.rebateValue;
      } else if (offer.offerType === "PERCENT_BACK") {
        rebateValue = grossCheckout * (offer.rebateValue / 100);
        if (offer.maxRebateCap != null) {
          rebateValue = Math.min(rebateValue, offer.maxRebateCap);
        }
      } else if (offer.offerType === "BONUS_POINTS") {
        // rebateValue field = bonus points per dollar; value at user's Amex cpp
        const pts = grossCheckout * offer.rebateValue;
        const cpp = wallet.cppByCurrency.AMEX_MR ?? 1.6;
        rebateValue = pts * (cpp / 100);
        reason = `+${offer.rebateValue} pts/$ → ${Math.round(pts)} pts`;
      }
    }

    const resolved: ResolvedClo = { clo: offer, rebateValue, qualifies, reason };
    if (rebateValue > 0 && (!best || rebateValue > best.rebateValue)) {
      best = resolved;
    }
  }

  return best;
}

function buildWarnings(
  portal: StackBreakdown["portal"],
  card: ResolvedCardSpend | null,
  clo: ResolvedClo | null
): string[] {
  const warnings: string[] = [];
  if (portal && !portal.stacksWithPromoCodes && portal.appliedRate > 0) {
    warnings.push(
      `Using promo codes not listed on ${portal.portalName} will void your portal rewards.`
    );
  }
  if (portal && portal.appliedRate === 0 && portal.headlineRate > 0) {
    warnings.push(
      `${portal.portalName} advertises up to ${portal.headlineRate}% but this SKU earns ${portal.appliedRate}% after category/brand rules.`
    );
  }
  if (card?.paymentCaution) {
    warnings.push(card.paymentCaution);
  }
  if (
    clo?.qualifies &&
    card &&
    clo.clo.issuer.startsWith("AMEX") &&
    card.paymentCaution?.includes("Apple Pay")
  ) {
    warnings.push(
      "Do NOT pay with Apple Pay or PayPal — enter the Amex card number directly so the offer tracks."
    );
  }
  return warnings;
}

export function needsProtectionBadge(product: CanonicalProduct, sticker: number): boolean {
  if (sticker < 250) return false;
  return categoryPathNames(product.categoryId).some((n) =>
    /electronics|watches|jewelry|audio|gaming|headphones|consoles/i.test(n)
  );
}

function computeLoyalty(
  merchantId: string,
  stickerPrice: number
): { value: number; label: string | null } {
  const overlay = LOYALTY_OVERLAYS[merchantId];
  if (!overlay) return { value: 0, label: null };
  if (stickerPrice >= overlay.minSpend) {
    return { value: overlay.value, label: overlay.label };
  }
  return { value: 0, label: null };
}

export function calculateStackForListing(
  product: CanonicalProduct,
  listing: MerchantListing,
  merchant: Merchant,
  wallet: UserWallet,
  valuationMode: ValuationMode
): StackBreakdown {
  const taxRate = getTaxRate(wallet.zipCode);
  const stickerPrice = listing.basePrice;
  const shippingCost = listing.shippingCost;
  const estimatedTax = stickerPrice * taxRate;
  const grossCheckout = stickerPrice + shippingCost + estimatedTax;

  const portal = findBestPortalForListing(product, listing, wallet, valuationMode);
  const { cardSpend, clo } = resolveCardAndClo(
    merchant,
    grossCheckout,
    wallet,
    valuationMode
  );
  const loyalty = computeLoyalty(merchant.merchantId, stickerPrice);

  const portalRebate = portal?.rebateValue ?? 0;
  const cardRebate = cardSpend?.rebateValue ?? 0;
  const cloRebate = clo?.rebateValue ?? 0;
  const totalRebates = portalRebate + cardRebate + cloRebate + loyalty.value;
  const netEffectivePrice = Math.max(0, grossCheckout - totalRebates);
  const savingsVsSticker = stickerPrice - netEffectivePrice;
  // Wireframe compares savings vs sticker / gross narrative — use gross for % of checkout
  const savingsPct = grossCheckout > 0 ? (totalRebates / grossCheckout) * 100 : 0;

  const warnings = buildWarnings(portal, cardSpend, clo);

  return {
    listing,
    merchant,
    product,
    categoryPath: categoryPathNames(product.categoryId),
    stickerPrice,
    shippingCost,
    estimatedTax,
    grossCheckout,
    portal,
    cardSpend,
    clo,
    loyaltyValue: loyalty.value,
    loyaltyLabel: loyalty.label,
    totalRebates,
    netEffectivePrice,
    savingsVsSticker,
    savingsPct,
    warnings,
    isBestStack: false,
    rank: 0,
  };
}

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

export function resolveProduct(query: string): CanonicalProduct | null {
  const q = normalizeQuery(query);
  if (!q) return null;

  // UPC / GTIN / ASIN-like
  const upcHit = PRODUCTS.find(
    (p) =>
      p.upcGtin === q.replace(/\D/g, "") ||
      p.upcGtin === q ||
      p.mpn.toLowerCase() === q
  );
  if (upcHit) return upcHit;

  // URL domain + sku hints
  if (q.includes("http") || q.includes(".com")) {
    try {
      const url = q.startsWith("http") ? new URL(q) : new URL(`https://${q}`);
      const listing = LISTINGS.find(
        (l) =>
          l.productUrl.includes(url.hostname.replace(/^www\./, "")) ||
          l.productUrl.toLowerCase().includes(q)
      );
      if (listing) {
        return PRODUCTS.find((p) => p.productId === listing.productId) ?? null;
      }
    } catch {
      // fall through to keyword
    }
  }

  // Keyword / brand / title
  const scored = PRODUCTS.map((p) => {
    const hay = `${p.title} ${p.brandName} ${p.mpn}`.toLowerCase();
    let score = 0;
    for (const token of q.split(" ")) {
      if (token.length < 2) continue;
      if (hay.includes(token)) score += token.length;
    }
    if (hay.includes(q)) score += 50;
    return { p, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.p ?? null;
}

export function searchAndStack(
  query: string,
  wallet: UserWallet,
  valuationMode: ValuationMode,
  sortMode: SortMode
): SearchResult | null {
  const product = resolveProduct(query);
  if (!product) return null;

  const listings = LISTINGS.filter((l) => l.productId === product.productId);
  const stacks = listings
    .map((listing) => {
      const merchant = MERCHANTS.find((m) => m.merchantId === listing.merchantId);
      if (!merchant) return null;
      return calculateStackForListing(product, listing, merchant, wallet, valuationMode);
    })
    .filter((s): s is StackBreakdown => s !== null);

  stacks.sort((a, b) => {
    if (sortMode === "STICKER") return a.stickerPrice - b.stickerPrice;
    if (sortMode === "MAX_POINTS") {
      const pts = (s: StackBreakdown) =>
        (s.portal?.rewardCurrency !== "USD" ? s.portal?.pointsEarned ?? 0 : 0) +
        (s.cardSpend?.rewardCurrency !== "USD" ? s.cardSpend?.pointsEarned ?? 0 : 0);
      return pts(b) - pts(a);
    }
    // Prefer in-stock, then net effective
    if (a.listing.inStock !== b.listing.inStock) {
      return a.listing.inStock ? -1 : 1;
    }
    return a.netEffectivePrice - b.netEffectivePrice;
  });

  stacks.forEach((s, i) => {
    s.rank = i + 1;
    s.isBestStack = i === 0 && s.listing.inStock;
  });

  return {
    product,
    categoryPath: categoryPath(product.categoryId),
    stacks,
    query,
  };
}

export function buildCheckoutRecipe(stack: StackBreakdown): CheckoutStep[] {
  const steps: CheckoutStep[] = [];

  if (stack.clo?.qualifies) {
    steps.push({
      id: "activate-clo",
      title: "Activate Your Card-Linked Offer First",
      body: `Open your ${stack.cardSpend?.issuer ?? "bank"} app and add the "${stack.clo.clo.description}" offer${
        stack.cardSpend ? ` to your ${stack.cardSpend.cardName}` : ""
      }. Adding after checkout will not trigger the credit.`,
    });
  }

  steps.push({
    id: "disable-extensions",
    title: "Disable Ad-Blockers & Other Coupon Extensions",
    body: "Temporarily pause Honey, Capital One Shopping, or Pie so they don't hijack the portal affiliate cookie at checkout.",
  });

  if (stack.portal && stack.portal.appliedRate > 0) {
    steps.push({
      id: "launch-portal",
      title: `Launch Merchant via ${stack.portal.portalName}`,
      body: `Copy UPC ${stack.product.upcGtin} and open ${stack.portal.portalName}'s ${stack.merchant.name} portal redirect in a clean tab, then navigate to the product.`,
      actionLabel: `Copy UPC & open ${stack.merchant.name}`,
      actionUrl: stack.listing.productUrl,
      copyText: stack.product.upcGtin,
    });
  } else {
    steps.push({
      id: "open-merchant",
      title: `Open ${stack.merchant.name} Directly`,
      body: "No portal earns on this SKU after category rules. Go straight to the merchant product page.",
      actionLabel: `Open ${stack.merchant.name}`,
      actionUrl: stack.listing.productUrl,
    });
  }

  if (stack.cardSpend) {
    const cloNote = stack.clo?.qualifies
      ? " Enter the card number directly — do not use Apple Pay or PayPal if an Amex/Chase offer is attached."
      : "";
    const minSpend = stack.clo?.qualifies
      ? ` Ensure pre-tax total is at least $${stack.clo.clo.minSpend.toFixed(2)}.`
      : "";
    steps.push({
      id: "pay-card",
      title: `Pay with Your ${stack.cardSpend.cardName}`,
      body: `Use ${stack.cardSpend.cardName} for ${stack.cardSpend.earnSource}.${cloNote}${minSpend}`,
    });
  }

  return steps;
}

export function getAllCreditCards(): CreditCard[] {
  return CREDIT_CARDS;
}

export function getAllMerchants(): Merchant[] {
  return MERCHANTS;
}

export function getOffersForWallet(wallet: UserWallet): CardLinkedOffer[] {
  return CARD_LINKED_OFFERS.filter(
    (o) => !o.isTargeted || wallet.assumedTargetedCloIds.includes(o.cloId)
  );
}
