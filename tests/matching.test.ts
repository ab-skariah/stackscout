import { describe, expect, it } from "vitest";
import {
  searchProducts,
  summarizeMatches,
  variantGroupKey,
  variantOptions,
} from "../src/lib/product-matching";
import { DEFAULT_WALLET, PRODUCTS } from "../src/lib/seed-data";
import { searchAndStack } from "../src/lib/stack-calculator";
import type { CanonicalProduct } from "../src/lib/types";

const NOW = new Date("2026-10-28T12:00:00Z");
const xm5 = PRODUCTS.find((p) => p.productId === "prod-sony-xm5")!;
const ps5 = PRODUCTS.find((p) => p.productId === "prod-ps5-pro")!;

// The seeded catalog has no variants, so variant behaviour is tested on fixtures.
const xm5Black: CanonicalProduct = {
  ...xm5,
  productId: "fx-xm5-black",
  upcGtin: "000000000001",
  title: "Sony WH-1000XM5 Wireless Headphones (Black)",
  attributes: { color: "Black", wireless: "true" },
  variantGroup: "sony-xm5",
};
const xm5Silver: CanonicalProduct = {
  ...xm5Black,
  productId: "fx-xm5-silver",
  upcGtin: "000000000002",
  title: "Sony WH-1000XM5 Wireless Headphones (Silver)",
  attributes: { color: "Silver", wireless: "true" },
};
const console1tb: CanonicalProduct = {
  ...ps5,
  productId: "fx-ps5-1tb",
  title: "PlayStation 5 Pro Console",
  attributes: { storage: "1TB", edition: "Pro" },
  variantGroup: "ps5-pro",
};
const console2tb: CanonicalProduct = {
  ...console1tb,
  productId: "fx-ps5-2tb",
  attributes: { storage: "2TB", edition: "Pro" },
};
const fixtureCatalog = [xm5Black, xm5Silver, console1tb, console2tb];

describe("ranked product search", () => {
  it("returns an empty list for unrelated queries", () => {
    expect(searchProducts("Apple AirPods Pro")).toEqual([]);
    expect(searchProducts("")).toEqual([]);
  });

  it("returns a single EXACT match for a UPC, MPN, SKU or URL", () => {
    for (const q of [
      "8712072539785",
      "KBGV-SELECT-PS",
      "B09XS7JWHH",
      "https://www.amazon.com/dp/B09XS7JWHH",
    ]) {
      const matches = searchProducts(q);
      expect(matches).toHaveLength(1);
      expect(matches[0].confidence).toBe("EXACT");
    }
  });

  it("does not fall back to keywords for an unknown retailer URL", () => {
    expect(searchProducts("https://www.amazon.com/dp/B000000000")).toEqual([]);
  });

  it("ranks the better match first and reports which words matched", () => {
    const matches = searchProducts("sony wh-1000xm5");
    expect(matches[0].product.productId).toBe("prod-sony-xm5");
    expect(matches[0].matchedOn).toContain("wh-1000xm5");
    expect(matches[0].confidence).toBe("STRONG");
  });

  it("matches on category words too", () => {
    const ids = searchProducts("small appliances").map((m) => m.product.productId);
    expect(ids).toEqual(
      expect.arrayContaining(["prod-moccamaster", "prod-espresso", "prod-dyson-v15"])
    );
  });
});

describe("variants", () => {
  it("lets an attribute word choose the variant", () => {
    expect(searchProducts("sony wh-1000xm5 silver", fixtureCatalog)[0].product.productId).toBe(
      "fx-xm5-silver"
    );
    expect(searchProducts("sony wh-1000xm5 black", fixtureCatalog)[0].product.productId).toBe(
      "fx-xm5-black"
    );
  });

  it("labels each version by the attributes that differ", () => {
    expect(variantOptions(xm5Silver, fixtureCatalog)).toEqual([
      { productId: "fx-xm5-black", label: "Black", isCurrent: false },
      { productId: "fx-xm5-silver", label: "Silver", isCurrent: true },
    ]);
    expect(variantOptions(console2tb, fixtureCatalog).map((v) => v.label)).toEqual(["1TB", "2TB"]);
  });

  it("returns no variants for a product with none", () => {
    expect(variantOptions(xm5, PRODUCTS)).toEqual([]);
  });

  it("does not offer a product's own variants as 'did you mean' alternatives", () => {
    const matches = searchProducts("sony", fixtureCatalog);
    const { candidates } = summarizeMatches(matches, matches[0].product, false);
    expect(candidates.map((c) => c.productId)).not.toContain("fx-xm5-silver");
    expect(candidates.map((c) => c.productId)).not.toContain("fx-xm5-black");
  });

  it("shows each other product once even when it has several variants", () => {
    const matches = searchProducts("sony", fixtureCatalog);
    const { candidates } = summarizeMatches(matches, xm5Black, false);
    expect(candidates).toHaveLength(1);
    const alternative = fixtureCatalog.find((p) => p.productId === candidates[0].productId)!;
    expect(variantGroupKey(alternative)).toBe("ps5-pro");
  });
});

describe("ambiguity in search results", () => {
  const run = (q: string, productId?: string) =>
    searchAndStack(q, DEFAULT_WALLET, "POINTS_MILES", "NET_EFFECTIVE", NOW, { productId })!;

  it("flags a query that fits several products and lists the alternatives", () => {
    const r = run("sony");
    expect(r.ambiguous).toBe(true);
    expect(r.candidates.map((c) => c.productId)).toContain("prod-ps5-pro");
    expect(r.candidates.map((c) => c.productId)).not.toContain(r.product.productId);
  });

  it("is not ambiguous for a specific query or an identifier", () => {
    for (const q of ["Sony WH-1000XM5", "8712072539785", "Dyson V15"]) {
      const r = run(q);
      expect(r.ambiguous).toBe(false);
      expect(r.candidates).toEqual([]);
    }
    expect(run("8712072539785").matchConfidence).toBe("EXACT");
  });

  it("switches to a picked product and keeps the others reachable", () => {
    const r = run("sony", "prod-ps5-pro");
    expect(r.product.productId).toBe("prod-ps5-pro");
    expect(r.matchConfidence).toBe("SELECTED");
    expect(r.ambiguous).toBe(false);
    expect(r.candidates.map((c) => c.productId)).toContain("prod-sony-xm5");
    expect(r.stacks.length).toBeGreaterThan(0);
  });

  it("ignores an unknown product id and falls back to the query", () => {
    expect(run("sony", "does-not-exist").product.productId).toBeDefined();
    expect(run("Dyson V15", "does-not-exist").product.productId).toBe("prod-dyson-v15");
  });

  it("still returns nothing for unrelated queries", () => {
    expect(
      searchAndStack("Apple AirPods Pro", DEFAULT_WALLET, "POINTS_MILES", "NET_EFFECTIVE", NOW)
    ).toBeNull();
  });
});
