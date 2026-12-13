export type RateType = "PERCENTAGE" | "FLAT_AMOUNT";
export type ExclusionTargetType = "BRAND" | "CATEGORY" | "SKU_KEYWORD" | "GIFT_CARD";
export type CloOfferType = "STATEMENT_CREDIT" | "PERCENT_BACK" | "BONUS_POINTS";
export type PaymentMethodReq = "ANY" | "APPLE_PAY" | "PAYPAL";
/**
 * What counts toward a card-linked offer's minimum spend (and what its percent
 * or points rebate is calculated on). Issuers differ per offer.
 * - MERCHANDISE: item price only (before tax and shipping)
 * - MERCHANDISE_PLUS_TAX: item price plus sales tax
 * - GROSS: item price plus shipping plus sales tax (the full charge)
 */
export type MinSpendBasis = "MERCHANDISE" | "MERCHANDISE_PLUS_TAX" | "GROSS";
export type ValuationMode = "POINTS_MILES" | "CASH_ONLY";
export type SortMode = "NET_EFFECTIVE" | "STICKER" | "MAX_POINTS";

export interface ProductCategory {
  categoryId: string;
  parentCategoryId: string | null;
  slug: string;
  displayName: string;
}

export interface CanonicalProduct {
  productId: string;
  upcGtin: string;
  mpn: string;
  brandName: string;
  title: string;
  categoryId: string;
  attributes: Record<string, string>;
  imageHint?: string;
}

export interface Merchant {
  merchantId: string;
  name: string;
  domain: string;
  acceptsApplePay: boolean;
  acceptsPaypal: boolean;
}

export interface MerchantListing {
  listingId: string;
  productId: string;
  merchantId: string;
  merchantSku: string;
  productUrl: string;
  basePrice: number;
  shippingCost: number;
  inStock: boolean;
  lastScrapedAt: string;
}

export interface ShoppingPortal {
  portalId: string;
  name: string;
  rewardCurrency: string;
  defaultCppValuation: number;
  newUserBonus?: string;
}

export interface PortalMerchantRate {
  rateId: string;
  portalId: string;
  merchantId: string;
  headlineRate: number;
  baseFallbackRate: number;
  rateType: RateType;
  stacksWithPromoCodes: boolean;
  rawTermsText: string;
  lastVerifiedAt: string;
}

export interface PortalExclusionRule {
  ruleId: string;
  rateId: string;
  rulePriority: 1 | 2 | 3;
  targetType: ExclusionTargetType;
  targetValue: string;
  overrideRate: number;
  newCustomerOnly: boolean;
  sourceSnippet: string;
  confidenceScore: number;
}

export interface CreditCard {
  cardId: string;
  issuer: string;
  cardName: string;
  rewardCurrency: string;
  baseEarnRate: number;
  hasExtendedWarranty: boolean;
  hasPurchaseProtection: boolean;
  hasReturnProtection: boolean;
}

export interface CardCategoryMultiplier {
  multiplierId: string;
  cardId: string;
  mccCode: string | null;
  merchantOverrideId: string | null;
  paymentMethodReq: PaymentMethodReq;
  earnRate: number;
  spendCapAmount: number | null;
  validStartDate: string | null;
  validEndDate: string | null;
}

export interface CardLinkedOffer {
  cloId: string;
  issuer: string;
  merchantId: string;
  offerType: CloOfferType;
  minSpend: number;
  /** Defaults to MERCHANDISE (the conservative reading) when omitted. */
  minSpendBasis?: MinSpendBasis;
  rebateValue: number;
  maxRebateCap: number | null;
  isTargeted: boolean;
  expirationDate: string;
  description: string;
}

export interface MerchantMccMapping {
  merchantId: string;
  mccCode: string;
  categoryLabel: string;
}

export interface UserWallet {
  ownedCardIds: string[];
  cppByCurrency: Record<string, number>;
  zipCode: string;
  includeTargetedOffers: boolean;
  highlightWarrantyCards: boolean;
  assumedTargetedCloIds: string[];
}

export interface ResolvedPortalRate {
  portalId: string;
  portalName: string;
  rewardCurrency: string;
  headlineRate: number;
  /** Rate earned on "all other purchases" when no exclusion rule applies. */
  fallbackRate: number;
  appliedRate: number;
  rateType: RateType;
  stacksWithPromoCodes: boolean;
  /** Portal sign-up promo for new members, if one is running. */
  newUserBonus?: string;
  matchedRule: PortalExclusionRule | null;
  appliedReason: string;
  allRules: PortalExclusionRule[];
  lastVerifiedAt: string;
  cpp: number;
  rebateValue: number;
  pointsEarned: number;
}

export interface ResolvedCardSpend {
  cardId: string;
  cardName: string;
  issuer: string;
  rewardCurrency: string;
  earnRate: number;
  earnSource: string;
  cpp: number;
  rebateValue: number;
  pointsEarned: number;
  hasExtendedWarranty: boolean;
  hasPurchaseProtection: boolean;
  hasReturnProtection: boolean;
  paymentCaution?: string;
  /** Payment method the chosen earn rate requires ("ANY" = enter the card directly). */
  paymentReq: PaymentMethodReq;
}

export interface ResolvedClo {
  clo: CardLinkedOffer;
  rebateValue: number;
  qualifies: boolean;
  reason: string;
}

export interface StackBreakdown {
  listing: MerchantListing;
  merchant: Merchant;
  product: CanonicalProduct;
  categoryPath: string[];
  stickerPrice: number;
  shippingCost: number;
  estimatedTax: number;
  grossCheckout: number;
  portal: ResolvedPortalRate | null;
  cardSpend: ResolvedCardSpend | null;
  clo: ResolvedClo | null;
  loyaltyValue: number;
  loyaltyLabel: string | null;
  totalRebates: number;
  netEffectivePrice: number;
  savingsVsSticker: number;
  savingsPct: number;
  warnings: string[];
  isBestStack: boolean;
  rank: number;
}

export interface SearchResult {
  product: CanonicalProduct;
  categoryPath: ProductCategory[];
  stacks: StackBreakdown[];
  query: string;
}

export interface CheckoutStep {
  id: string;
  title: string;
  body: string;
  actionLabel?: string;
  actionUrl?: string;
  copyText?: string;
}
