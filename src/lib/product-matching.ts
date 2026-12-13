import { CATEGORIES, LISTINGS, PRODUCTS } from "./seed-data";
import type {
  CanonicalProduct,
  ProductCandidate,
  ProductMatch,
  ProductVariantOption,
} from "./types";

/** Share of query words that must match for a keyword result to count. */
const MIN_TOKEN_COVERAGE = 0.6;
/** A runner-up scoring at least this share of the best score is a real alternative. */
const ALTERNATIVE_SCORE_RATIO = 0.6;
const MAX_CANDIDATES = 4;
const EXACT_SCORE = 1000;

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

function categoryNames(categoryId: string): string[] {
  const names: string[] = [];
  let current = CATEGORIES.find((c) => c.categoryId === categoryId);
  while (current) {
    names.unshift(current.displayName);
    current = current.parentCategoryId
      ? CATEGORIES.find((c) => c.categoryId === current!.parentCategoryId)
      : undefined;
  }
  return names;
}

/** Everything a keyword search can match against for one product. */
function searchableText(p: CanonicalProduct): string {
  const attributeValues = Object.values(p.attributes).filter(
    (v) => v !== "true" && v !== "false"
  );
  return [p.title, p.brandName, p.mpn, ...attributeValues, ...categoryNames(p.categoryId)]
    .join(" ")
    .toLowerCase();
}

/** Products that are versions of one another (colour, size...) share a group. */
export function variantGroupKey(p: CanonicalProduct): string {
  return p.variantGroup ?? p.productId;
}

type IdentifierLookup =
  | { kind: "hit"; product: CanonicalProduct; via: string }
  | { kind: "miss" } // looked like an identifier/URL but matched nothing
  | { kind: "none" }; // not an identifier: fall through to keyword search

/** UPC/GTIN, MPN, retailer SKU/ASIN, or a retailer product URL. */
function lookupIdentifier(q: string, catalog: CanonicalProduct[]): IdentifierLookup {
  const digits = q.replace(/\D/g, "");
  const byCode = catalog.find(
    (p) => p.upcGtin === digits || p.upcGtin === q || p.mpn.toLowerCase() === q
  );
  if (byCode) return { kind: "hit", product: byCode, via: "UPC / MPN" };

  const skuListing = LISTINGS.find((l) => l.merchantSku.toLowerCase() === q);
  const bySku = skuListing && catalog.find((p) => p.productId === skuListing.productId);
  if (bySku) return { kind: "hit", product: bySku, via: "retailer SKU" };

  // Retailer URL: match the host AND the specific product (SKU or path), never the host alone.
  if (/^https?:\/\//.test(q) || /^(www\.)?[a-z0-9-]+\.[a-z]{2,}\//.test(q)) {
    try {
      const url = new URL(q.startsWith("http") ? q : `https://${q}`);
      const host = url.hostname.replace(/^www\./, "");
      const path = url.pathname.toLowerCase().replace(/\/+$/, "");
      const listing = LISTINGS.find((l) => {
        const listed = new URL(l.productUrl);
        if (listed.hostname.replace(/^www\./, "") !== host) return false;
        const listedPath = listed.pathname.toLowerCase().replace(/\/+$/, "");
        const sku = l.merchantSku.toLowerCase();
        return listedPath === path || path.includes(sku) || url.href.toLowerCase().includes(sku);
      });
      const product = listing && catalog.find((p) => p.productId === listing.productId);
      return product ? { kind: "hit", product, via: "retailer URL" } : { kind: "miss" };
    } catch {
      return { kind: "miss" };
    }
  }

  return { kind: "none" };
}

/**
 * Rank every catalog product against a query, best first.
 * Identifier / URL hits return a single EXACT match. Keyword searches need most
 * query words to match, so unrelated queries return an empty list.
 */
export function searchProducts(
  query: string,
  catalog: CanonicalProduct[] = PRODUCTS
): ProductMatch[] {
  const q = normalizeQuery(query);
  if (!q) return [];

  const lookup = lookupIdentifier(q, catalog);
  if (lookup.kind === "hit") {
    return [
      { product: lookup.product, score: EXACT_SCORE, confidence: "EXACT", matchedOn: [lookup.via] },
    ];
  }
  if (lookup.kind === "miss") return [];

  const tokens = q.split(" ").filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];

  const matches: ProductMatch[] = [];
  for (const product of catalog) {
    const text = searchableText(product);
    const matchedOn = tokens.filter((t) => text.includes(t));
    if (matchedOn.length === 0) continue;
    const coverage = matchedOn.length / tokens.length;
    if (coverage < MIN_TOKEN_COVERAGE) continue;

    let score = matchedOn.reduce((sum, t) => sum + t.length, 0);
    if (text.includes(q)) score += 50;
    matches.push({
      product,
      score,
      confidence: coverage === 1 ? "STRONG" : "PARTIAL",
      matchedOn,
    });
  }

  // Array.prototype.sort is stable, so ties keep catalog order.
  return matches.sort((a, b) => b.score - a.score);
}

/**
 * The other versions of a product (colour, size...), labelled by the attributes
 * that differ within its group. Empty when the product has no variants.
 */
export function variantOptions(
  product: CanonicalProduct,
  catalog: CanonicalProduct[] = PRODUCTS
): ProductVariantOption[] {
  const key = variantGroupKey(product);
  const group = catalog.filter((p) => variantGroupKey(p) === key);
  if (group.length < 2) return [];

  const keys = new Set(group.flatMap((p) => Object.keys(p.attributes)));
  const differing = [...keys].filter(
    (k) => new Set(group.map((p) => p.attributes[k] ?? "")).size > 1
  );

  return group.map((p) => ({
    productId: p.productId,
    label: differing.map((k) => p.attributes[k]).filter(Boolean).join(" · ") || p.title,
    isCurrent: p.productId === product.productId,
  }));
}

export interface MatchSummary {
  /** Close alternatives to the chosen product, variants collapsed, best first. */
  candidates: ProductCandidate[];
  /** True when the query fits more than one distinct product and none was chosen. */
  ambiguous: boolean;
}

/**
 * Work out which other products a query plausibly meant. Variants of the chosen
 * product are not alternatives (they are offered separately as variants).
 */
export function summarizeMatches(
  matches: ProductMatch[],
  chosen: CanonicalProduct,
  userChose: boolean
): MatchSummary {
  const best = matches[0];
  if (!best || best.confidence === "EXACT") return { candidates: [], ambiguous: false };

  const chosenKey = variantGroupKey(chosen);
  const seenGroups = new Set<string>([chosenKey]);
  const candidates: ProductCandidate[] = [];

  for (const m of matches) {
    const key = variantGroupKey(m.product);
    if (seenGroups.has(key)) continue;
    if (m.score < best.score * ALTERNATIVE_SCORE_RATIO) continue;
    seenGroups.add(key);
    candidates.push({
      productId: m.product.productId,
      title: m.product.title,
      brandName: m.product.brandName,
      upcGtin: m.product.upcGtin,
      categoryPath: categoryNames(m.product.categoryId).join(" > "),
      confidence: m.confidence,
    });
    if (candidates.length === MAX_CANDIDATES) break;
  }

  return { candidates, ambiguous: !userChose && candidates.length > 0 };
}
