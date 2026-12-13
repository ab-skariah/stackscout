/**
 * Portal terms → structured exclusion rules (LLM extraction contract).
 * In production this runs after a SHA-256 content-hash change on scraped T&Cs.
 * This module ships the prompt, JSON schema, and a deterministic local parser
 * fallback for demos without an LLM API key.
 */

import { createHash } from "crypto";
import { ALLOWED_CATEGORY_SLUGS } from "./seed-data";
import type { ExclusionTargetType, RateType } from "./types";

export const EXTRACTION_SYSTEM_PROMPT = `You are a deterministic financial data extraction engine for a shopping portal aggregator.
Your job is to parse raw merchant cashback rate tables and fine-print terms from shopping portals (e.g., Rakuten, TopCashback, Airline Portals) and convert them into structured database exclusion and override rules.

### CRITICAL EXTRACTION RULES:
1. HEADLINE vs. FALLBACK RATE:
   - \`headline_rate\`: The maximum advertised rate on the page.
   - \`base_fallback_rate\`: The rate earned on "All Other Purchases" or standard items not explicitly listed in special tiers. If the portal only pays on specific categories and says "0% on all other items", set \`base_fallback_rate\` to 0.0.

2. RULE PRIORITY & TARGET TYPES:
   Assign \`rule_priority\` strictly using these tiers:
   - Priority 1 (\`BRAND\`): Specific brand exclusions or overrides. Emit one rule per brand.
   - Priority 2 (\`SKU_KEYWORD\` or \`GIFT_CARD\`): Condition or format restrictions.
   - Priority 3 (\`CATEGORY\`): Product category tiers. Map phrasing to the closest slug from ALLOWED_CATEGORY_SLUGS.

3. PROMO CODE STACKABILITY:
   - Set \`stacks_with_promo_codes\` to \`false\` if external/unlisted coupons void cashback.

4. CONFIDENCE SCORING:
   - Deduct 0.25 if category mapping is ambiguous.
   - Deduct 0.30 if terms contain contradictory rate statements.
`;

export const EXTRACTION_RESPONSE_SCHEMA = {
  type: "object",
  required: [
    "headline_rate",
    "base_fallback_rate",
    "rate_type",
    "stacks_with_promo_codes",
    "exclusion_rules",
  ],
  properties: {
    headline_rate: { type: "number" },
    base_fallback_rate: { type: "number" },
    rate_type: { type: "string", enum: ["PERCENTAGE", "FLAT_AMOUNT"] },
    stacks_with_promo_codes: { type: "boolean" },
    exclusion_rules: {
      type: "array",
      items: {
        type: "object",
        required: [
          "rule_priority",
          "target_type",
          "target_value",
          "override_rate",
          "source_snippet",
          "confidence_score",
        ],
        properties: {
          rule_priority: { type: "integer", enum: [1, 2, 3] },
          target_type: {
            type: "string",
            enum: ["BRAND", "CATEGORY", "SKU_KEYWORD", "GIFT_CARD"],
          },
          target_value: { type: "string" },
          override_rate: { type: "number" },
          source_snippet: { type: "string" },
          confidence_score: { type: "number", minimum: 0, maximum: 1 },
        },
      },
    },
  },
} as const;

export interface ExtractedExclusionRule {
  rule_priority: 1 | 2 | 3;
  target_type: ExclusionTargetType;
  target_value: string;
  override_rate: number;
  source_snippet: string;
  confidence_score: number;
}

export interface ExtractionResult {
  headline_rate: number;
  base_fallback_rate: number;
  rate_type: RateType;
  stacks_with_promo_codes: boolean;
  exclusion_rules: ExtractedExclusionRule[];
  content_hash: string;
  needs_human_review: boolean;
}

export function hashTerms(rawTerms: string): string {
  return createHash("sha256").update(rawTerms).digest("hex");
}

const EXCLUDABLE_KEYWORDS: { value: string; pattern: RegExp }[] = [
  { value: "Refurbished", pattern: /\brefurbished\b/i },
  { value: "Pre-order", pattern: /\bpre[-\s]?orders?\b/i },
  { value: "Subscription", pattern: /\bsubscriptions?\b/i },
];
const EXCLUSION_CUE =
  /\b(?:exclud\w*|ineligible|not\s+(?:eligible|available|earned?)|no\s+(?:cash\s?back|rewards?|points))\b/i;

const PROMO_MENTION = /promo(?:tional)?\s+codes?|coupons?|discount\s+codes?|vouchers?/i;
const VOIDS_REWARDS =
  /\b(?:void\w*|invalidat\w*|forfeit\w*|disqualif\w*|not\s+(?:be\s+)?(?:eligible|earned?|tracked|valid|allowed|permitted|honou?red))\b/i;
const NEGATED_VOID =
  /\b(?:do(?:es)?\s+not|don't|doesn't|won't|will\s+not|never)\s+(?:void|invalidate)/i;

/**
 * Promo codes stack unless a sentence mentioning them also says they void or
 * disqualify the cashback ("Coupons not listed on Rakuten void cashback").
 */
function promoCodesStack(rawTerms: string): boolean {
  const sentences = rawTerms.split(/(?<=[.!?])\s+/);
  return !sentences.some(
    (sentence) =>
      PROMO_MENTION.test(sentence) &&
      VOIDS_REWARDS.test(sentence) &&
      !NEGATED_VOID.test(sentence)
  );
}

/** Several heuristics can hit the same rule; keep the most confident one. */
function dedupeRules(rules: ExtractedExclusionRule[]): ExtractedExclusionRule[] {
  const byKey = new Map<string, ExtractedExclusionRule>();
  for (const rule of rules) {
    const key = `${rule.target_type}|${rule.target_value.toLowerCase()}|${rule.override_rate}`;
    const existing = byKey.get(key);
    if (!existing || rule.confidence_score > existing.confidence_score) {
      byKey.set(key, rule);
    }
  }
  return [...byKey.values()];
}

/** Deterministic regex/heuristic extractor used when no LLM key is configured. */
export function extractRulesLocally(rawTerms: string): ExtractionResult {
  const content_hash = hashTerms(rawTerms);
  const exclusion_rules: ExtractedExclusionRule[] = [];
  let headline_rate = 0;
  let base_fallback_rate = 0;

  const upTo = rawTerms.match(/up to\s+(\d+(?:\.\d+)?)\s*%/i);
  const plainPct = rawTerms.match(/(\d+(?:\.\d+)?)\s*%\s*(?:cash|back|on)/i);
  headline_rate = Number(upTo?.[1] ?? plainPct?.[1] ?? 0);

  const fallback =
    rawTerms.match(/all other[^.]*?(\d+(?:\.\d+)?)\s*%/i) ||
    rawTerms.match(/default[^.]*?(\d+(?:\.\d+)?)\s*%/i) ||
    rawTerms.match(/(\d+(?:\.\d+)?)\s*%\s*on all other/i);
  if (fallback) {
    base_fallback_rate = Number(fallback[1]);
  } else if (/0%\s*on all other/i.test(rawTerms)) {
    base_fallback_rate = 0;
  } else {
    base_fallback_rate = headline_rate;
  }

  const brandBlock = rawTerms.match(
    /((?:Apple|Dyson|Sony|Rolex|Cartier|Tiffany|Lego|Bose)(?:\s*[,&]\s*(?:Apple|Dyson|Sony|Rolex|Cartier|Tiffany|Lego|Bose|Gaming Consoles?))*)[^.]{0,40}?(\d+(?:\.\d+)?)\s*%/i
  );
  if (brandBlock) {
    const rate = Number(brandBlock[2]);
    const brands = brandBlock[1].split(/[,&]/).map((b) => b.trim()).filter(Boolean);
    for (const brand of brands) {
      if (/gaming console/i.test(brand)) {
        exclusion_rules.push({
          rule_priority: 3,
          target_type: "CATEGORY",
          target_value: "electronics/gaming/consoles",
          override_rate: rate,
          source_snippet: brandBlock[0],
          confidence_score: 0.95,
        });
      } else {
        exclusion_rules.push({
          rule_priority: 1,
          target_type: "BRAND",
          target_value: brand,
          override_rate: rate,
          source_snippet: brandBlock[0],
          confidence_score: 1,
        });
      }
    }
  }

  if (/gift cards?/i.test(rawTerms)) {
    exclusion_rules.push({
      rule_priority: 2,
      target_type: "GIFT_CARD",
      target_value: "Gift Card",
      override_rate: 0,
      source_snippet: "Gift cards excluded",
      confidence_score: 1,
    });
  }

  // Condition/format restrictions: only when a sentence says they are excluded
  // ("Refurbished products excluded"), not when it gives them their own rate.
  for (const keyword of EXCLUDABLE_KEYWORDS) {
    const sentence = rawTerms
      .split(/(?<=[.!?])\s+/)
      .find((s) => keyword.pattern.test(s) && EXCLUSION_CUE.test(s));
    if (!sentence) continue;
    exclusion_rules.push({
      rule_priority: 2,
      target_type: "SKU_KEYWORD",
      target_value: keyword.value,
      override_rate: 0,
      source_snippet: sentence.trim(),
      confidence_score: 0.95,
    });
  }

  const categoryHints: { pattern: RegExp; slug: string }[] = [
    { pattern: /appliances?(?:\s*&\s*home theater)?[^.]{0,30}?(\d+(?:\.\d+)?)\s*%/i, slug: "home-kitchen/small-appliances" },
    { pattern: /(?:general\s+)?electronics(?:\s*&\s*audio)?[^.]{0,30}?(\d+(?:\.\d+)?)\s*%/i, slug: "electronics/audio" },
    { pattern: /audio[^.]{0,30}?(\d+(?:\.\d+)?)\s*%/i, slug: "electronics/audio" },
    { pattern: /consoles?[^.]{0,30}?(\d+(?:\.\d+)?)\s*%/i, slug: "electronics/gaming/consoles" },
  ];

  for (const hint of categoryHints) {
    const m = rawTerms.match(hint.pattern);
    if (!m) continue;
    if (!ALLOWED_CATEGORY_SLUGS.includes(hint.slug)) continue;
    exclusion_rules.push({
      rule_priority: 3,
      target_type: "CATEGORY",
      target_value: hint.slug,
      override_rate: Number(m[1]),
      source_snippet: m[0],
      confidence_score: 0.9,
    });
  }

  const stacks_with_promo_codes = promoCodesStack(rawTerms);
  const dedupedRules = dedupeRules(exclusion_rules);

  const needs_human_review = dedupedRules.some((r) => r.confidence_score < 0.9);

  return {
    headline_rate,
    base_fallback_rate,
    rate_type: "PERCENTAGE",
    stacks_with_promo_codes,
    exclusion_rules: dedupedRules,
    content_hash,
    needs_human_review,
  };
}

export function buildExtractionUserPrompt(rawTerms: string): string {
  return `ALLOWED_CATEGORY_SLUGS:\n${ALLOWED_CATEGORY_SLUGS.join("\n")}\n\nRAW_TERMS:\n${rawTerms}`;
}
