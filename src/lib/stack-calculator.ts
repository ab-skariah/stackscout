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
  MinSpendBasis,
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

/** The pieces of a checkout charge that different offers count differently. */
export interface CheckoutAmounts {
  merchandise: number;
  shipping: number;
  tax: number;
  gross: number;
}

const BASIS_LABEL: Record<MinSpendBasis, string> = {
  MERCHANDISE: "item price before tax and shipping",
  MERCHANDISE_PLUS_TAX: "item price plus sales tax",
  GROSS: "total including tax and shipping",
};

export function minSpendBasisLabel(offer: CardLinkedOffer): string {
  return BASIS_LABEL[offer.minSpendBasis ?? "MERCHANDISE"];
}

/** Amount an offer's minimum spend (and percent/points rebate) is measured against. */
export function qualifyingAmount(offer: CardLinkedOffer, amounts: CheckoutAmounts): number {
  switch (offer.minSpendBasis ?? "MERCHANDISE") {
    case "GROSS":
      return amounts.gross;
    case "MERCHANDISE_PLUS_TAX":
      return amounts.merchandise + amounts.tax;
    default:
      return amounts.merchandise;
  }
}

function isOfferActive(expirationDate: string, today = new Date()): boolean {
  return today.getTime() <= new Date(expirationDate + "T23:59:59").getTime();
}

function isCashCurrency(card: CreditCard, valuationMode: ValuationMode): boolean {
  return (
    card.rewardCurrency === "CASH" ||
    card.rewardCurrency === "USD" ||
    valuationMode === "CASH_ONLY"
  );
}

/**
 * Score one card at one merchant.
 * `allowPaymentBonus` = false ignores Apple Pay / PayPal-only earn rates, which
 * is required when a card-linked offer must track the transaction.
 */
function scoreCardSpend(
  card: CreditCard,
  merchant: Merchant,
  grossCheckout: number,
  wallet: UserWallet,
  valuationMode: ValuationMode,
  now: Date,
  allowPaymentBonus = true
): ResolvedCardSpend {
  const mcc = MCC_MAPPINGS.find((m) => m.merchantId === merchant.merchantId);
  const candidates = CARD_MULTIPLIERS.filter(
    (m) => m.cardId === card.cardId && isMultiplierActive(m.validStartDate, m.validEndDate, now)
  );

  let earnRate = card.baseEarnRate;
  let earnSource = `Base ${card.baseEarnRate}x ${card.rewardCurrency.replace(/_/g, " ")}`;
  let paymentCaution: string | undefined;
  let paymentReq: ResolvedCardSpend["paymentReq"] = "ANY";
  let spendCap: number | null = null;

  const merchantOverride = candidates.find(
    (m) => m.merchantOverrideId === merchant.merchantId
  );
  if (merchantOverride) {
    earnRate = merchantOverride.earnRate;
    earnSource = `${earnRate}% at ${merchant.name}`;
    spendCap = merchantOverride.spendCapAmount;
  } else {
    const applePayMult = allowPaymentBonus
      ? candidates.find((m) => m.paymentMethodReq === "APPLE_PAY" && merchant.acceptsApplePay)
      : undefined;
    const paypalMult = allowPaymentBonus
      ? candidates.find((m) => m.paymentMethodReq === "PAYPAL" && merchant.acceptsPaypal)
      : undefined;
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
      spendCap = ranked[0].m.spendCapAmount;
      paymentReq = ranked[0].m.paymentMethodReq;
      if (paymentReq === "APPLE_PAY") {
        paymentCaution =
          "Requires Apple Pay. May interfere with some Amex Offer merchant ID tracking.";
      }
      if (paymentReq === "PAYPAL") {
        paymentCaution = "Requires PayPal checkout for this bonus category.";
      }
    }
  }

  // Bonus earn rates stop at the spend cap; the remainder earns the base rate.
  const boostedSpend =
    spendCap != null ? Math.min(grossCheckout, spendCap) : grossCheckout;
  const baseSpend = grossCheckout - boostedSpend;
  if (spendCap != null && baseSpend > 0) {
    earnSource += ` (first $${spendCap.toLocaleString("en-US")}, then ${card.baseEarnRate}x)`;
  }

  const cash = isCashCurrency(card, valuationMode);
  const cpp = cash ? 1.0 : (wallet.cppByCurrency[card.rewardCurrency] ?? 1.0);

  let pointsEarned = 0;
  let rebateValue = 0;

  if (cash) {
    rebateValue =
      boostedSpend * (earnRate / 100) + baseSpend * (card.baseEarnRate / 100);
    pointsEarned = rebateValue;
  } else {
    pointsEarned = boostedSpend * earnRate + baseSpend * card.baseEarnRate;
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
    paymentReq,
  };
}

/**
 * Jointly pick the card + CLO combo with the highest combined rebate.
 * A bonus that needs Apple Pay / PayPal can't be combined with a card-linked
 * offer (the offer needs the card entered directly), so both are evaluated.
 */
function resolveCardAndClo(
  merchant: Merchant,
  amounts: CheckoutAmounts,
  wallet: UserWallet,
  valuationMode: ValuationMode,
  now: Date
): { cardSpend: ResolvedCardSpend | null; clo: ResolvedClo | null } {
  const grossCheckout = amounts.gross;
  const owned = CREDIT_CARDS.filter((c) => wallet.ownedCardIds.includes(c.cardId));
  // Card-linked offers are attached to a card, so none apply without one.
  if (owned.length === 0) return { cardSpend: null, clo: null };

  let bestCard: ResolvedCardSpend | null = null;
  let bestClo: ResolvedClo | null = null;
  let bestTotal = -1;

  for (const card of owned) {
    const withBonus = scoreCardSpend(card, merchant, grossCheckout, wallet, valuationMode, now, true);
    const options: { scored: ResolvedCardSpend; clo: ResolvedClo | null }[] = [];

    if (withBonus.paymentReq === "ANY") {
      options.push({
        scored: withBonus,
        clo: resolveClo(merchant.merchantId, amounts, wallet, withBonus, valuationMode, now),
      });
    } else {
      // Payment-method bonus: no CLO. Alternative: pay directly and keep the CLO.
      options.push({ scored: withBonus, clo: null });
      const direct = scoreCardSpend(card, merchant, grossCheckout, wallet, valuationMode, now, false);
      options.push({
        scored: direct,
        clo: resolveClo(merchant.merchantId, amounts, wallet, direct, valuationMode, now),
      });
    }

    for (const { scored, clo } of options) {
      const total = scored.rebateValue + (clo?.rebateValue ?? 0);
      const warrantyBoost =
        wallet.highlightWarrantyCards && scored.hasExtendedWarranty ? 0.001 : 0;
      if (total + warrantyBoost > bestTotal) {
        bestTotal = total + warrantyBoost;
        bestCard = scored;
        bestClo = clo;
      }
    }
  }

  return { cardSpend: bestCard, clo: bestClo };
}

function resolveClo(
  merchantId: string,
  amounts: CheckoutAmounts,
  wallet: UserWallet,
  card: ResolvedCardSpend,
  valuationMode: ValuationMode,
  now: Date
): ResolvedClo | null {
  const offers = CARD_LINKED_OFFERS.filter((o) => {
    if (o.merchantId !== merchantId) return false;
    if (!isOfferActive(o.expirationDate, now)) return false;
    if (o.isTargeted && !wallet.includeTargetedOffers) return false;
    if (o.isTargeted && !wallet.assumedTargetedCloIds.includes(o.cloId)) return false;
    // The offer must belong to the issuer of the card being used
    if (o.issuer.startsWith("AMEX") && card.issuer !== "Amex") return false;
    if (o.issuer.startsWith("CHASE") && card.issuer !== "Chase") return false;
    if (o.issuer.startsWith("BANKAMERI") && card.issuer !== "BofA") return false;
    return true;
  });

  let best: ResolvedClo | null = null;

  for (const offer of offers) {
    const counted = qualifyingAmount(offer, amounts);
    const qualifies = counted >= offer.minSpend;
    let rebateValue = 0;
    let reason = qualifies
      ? "Meets minimum spend"
      : `Needs $${offer.minSpend.toFixed(2)} ${minSpendBasisLabel(offer)} (have $${counted.toFixed(2)})`;

    if (qualifies) {
      if (offer.offerType === "STATEMENT_CREDIT") {
        rebateValue = offer.rebateValue;
      } else if (offer.offerType === "PERCENT_BACK") {
        rebateValue = counted * (offer.rebateValue / 100);
        if (offer.maxRebateCap != null) {
          rebateValue = Math.min(rebateValue, offer.maxRebateCap);
        }
      } else if (offer.offerType === "BONUS_POINTS") {
        // rebateValue field = bonus points per dollar; value at user's Amex cpp
        const pts = counted * offer.rebateValue;
        const cpp =
          valuationMode === "CASH_ONLY" ? 1.0 : (wallet.cppByCurrency.AMEX_MR ?? 1.6);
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
  valuationMode: ValuationMode,
  now: Date = new Date()
): StackBreakdown {
  const taxRate = getTaxRate(wallet.zipCode);
  const stickerPrice = listing.basePrice;
  const shippingCost = listing.shippingCost;
  const estimatedTax = stickerPrice * taxRate;
  const grossCheckout = stickerPrice + shippingCost + estimatedTax;

  const portal = findBestPortalForListing(product, listing, wallet, valuationMode);
  const { cardSpend, clo } = resolveCardAndClo(
    merchant,
    {
      merchandise: stickerPrice,
      shipping: shippingCost,
      tax: estimatedTax,
      gross: grossCheckout,
    },
    wallet,
    valuationMode,
    now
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

  // Retailer SKU / ASIN (e.g. "B09XS7JWHH", Best Buy "6505727")
  const skuHit = LISTINGS.find((l) => l.merchantSku.toLowerCase() === q);
  if (skuHit) return PRODUCTS.find((p) => p.productId === skuHit.productId) ?? null;

  // Retailer URL: match the host AND the specific product (SKU or path),
  // never the host alone.
  if (/^https?:\/\//.test(q) || /^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//.test(q)) {
    try {
      const url = new URL(q.startsWith("http") ? q : `https://${q}`);
      const host = url.hostname.replace(/^www\./, "");
      const path = url.pathname.toLowerCase().replace(/\/+$/, "");
      const listing = LISTINGS.find((l) => {
        const listed = new URL(l.productUrl);
        if (listed.hostname.replace(/^www\./, "") !== host) return false;
        const listedPath = listed.pathname.toLowerCase().replace(/\/+$/, "");
        return (
          listedPath === path ||
          path.includes(l.merchantSku.toLowerCase()) ||
          url.href.toLowerCase().includes(l.merchantSku.toLowerCase())
        );
      });
      return listing
        ? (PRODUCTS.find((p) => p.productId === listing.productId) ?? null)
        : null;
    } catch {
      return null;
    }
  }

  // Keyword / brand / title. Most query words must match, otherwise report
  // "no match" instead of returning an unrelated product.
  const tokens = q.split(" ").filter((t) => t.length >= 2);
  if (tokens.length === 0) return null;
  const scored = PRODUCTS.map((p) => {
    const hay = `${p.title} ${p.brandName} ${p.mpn}`.toLowerCase();
    let score = 0;
    let matched = 0;
    for (const token of tokens) {
      if (hay.includes(token)) {
        score += token.length;
        matched += 1;
      }
    }
    if (hay.includes(q)) score += 50;
    return { p, score, ratio: matched / tokens.length };
  })
    .filter((x) => x.score > 0 && x.ratio >= 0.6)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.p ?? null;
}

export function searchAndStack(
  query: string,
  wallet: UserWallet,
  valuationMode: ValuationMode,
  sortMode: SortMode,
  now: Date = new Date()
): SearchResult | null {
  const product = resolveProduct(query);
  if (!product) return null;

  const listings = LISTINGS.filter((l) => l.productId === product.productId);
  const stacks = listings
    .map((listing) => {
      const merchant = MERCHANTS.find((m) => m.merchantId === listing.merchantId);
      if (!merchant) return null;
      return calculateStackForListing(product, listing, merchant, wallet, valuationMode, now);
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
    const minSpend =
      stack.clo?.qualifies && stack.clo.clo.minSpend > 0
        ? ` Ensure the ${minSpendBasisLabel(stack.clo.clo)} is at least $${stack.clo.clo.minSpend.toFixed(2)}.`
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
