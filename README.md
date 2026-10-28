# StackScout

Product search & rewards stacking aggregator. Enter a product name, UPC, or retailer URL and rank every merchant by **net effective cost** after shopping portals, credit card multipliers, and card-linked offers.

This repo ships a working web app with seeded catalog data, the category-exclusion waterfall, the net-effective-price calculator, wallet/CPP settings, checkout recipes, a terms-extraction API, and a Manifest V3 extension scaffold — matching the StackScout master technical specification.

## Quick start

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:43123](http://127.0.0.1:43123).

## What you can do

1. Search samples like `Technivorm Moccamaster`, `Sony WH-1000XM5`, `De'Longhi Magnifica`, `PlayStation 5 Pro`, `Tudor Ranger`, or `Dyson V15`.
2. Toggle **Points & Miles** vs **Cash back only**, and set custom cents-per-point in **My Wallet**.
3. Expand **Why this rate?** to audit portal category/brand exclusions (e.g. Best Buy via Rakuten: audio → 1%, Dyson → 0%).
4. Open **View Checkout Recipe** for the activate-CLO → pause coupon extensions → portal launch → pay-with-card checklist.
5. Sort by lowest net effective price, lowest sticker, or max points.

## Architecture (this slice)

| Area | Location |
| --- | --- |
| Seeded catalog / rates / CLOs | `src/lib/seed-data.ts` |
| Category exclusion waterfall | `src/lib/exclusion-engine.ts` |
| Net effective price + search | `src/lib/stack-calculator.ts` |
| LLM terms extraction contract + local fallback | `src/lib/llm-extraction.ts` |
| Search API | `POST /api/search` |
| Terms extraction API | `POST /api/extract-terms` |
| PostgreSQL DDL (reference) | `db/schema.sql` |
| Browser extension (MV3) | `extension/` |

### Net effective price

\[
G = P + S + (P \times T),\quad
Net = G - (D_{portal} + D_{card} + D_{CLO})
\]

Portal rebates use merchandise subtotal \(P\); card multipliers and CLOs use gross \(G\).

### Exclusion waterfall

1. Brand rules → 2. SKU keyword / gift card → 3. Category tree (leaf → root) → 4. Portal fallback rate.

## Extension

Load `extension/` as an unpacked Chrome extension (Developer mode). On product pages it parses JSON-LD / Open Graph, injects a HUD, and deep-links into the local app. CLO sync content scripts run on Amex/Chase offer pages and store sanitized offer metadata in `chrome.storage.local` (no bank credentials).

## Verify stacking math

With the dev server running:

```bash
node scripts/verify-engine.mjs
```

## Stack

Next.js (App Router) · TypeScript · Tailwind · shadcn/ui

No database or auth required for the demo — all merchants, portals, and offers are seeded in-memory.
