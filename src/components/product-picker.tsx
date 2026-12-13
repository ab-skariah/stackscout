"use client";

import type { SearchResult } from "@/lib/types";

const chip =
  "rounded-full border px-3 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2";

/**
 * Lets the user correct an ambiguous match ("Did you mean...") and switch
 * between versions of the matched product (colour, size...).
 */
export function ProductPicker({
  result,
  onPick,
}: {
  result: SearchResult;
  onPick: (productId: string) => void;
}) {
  const { candidates, variants, ambiguous } = result;
  if (candidates.length === 0 && variants.length === 0) return null;

  return (
    <div className="mt-3 space-y-3">
      {variants.length > 1 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Versions
          </span>
          {variants.map((v) => (
            <button
              key={v.productId}
              type="button"
              aria-pressed={v.isCurrent}
              disabled={v.isCurrent}
              onClick={() => onPick(v.productId)}
              className={`${chip} ${
                v.isCurrent
                  ? "border-[var(--scout-teal)] bg-[var(--scout-teal)]/10 text-[var(--scout-teal)]"
                  : "border-[var(--scout-border)] bg-white/60 hover:border-[var(--scout-teal)]"
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      )}

      {candidates.length > 0 && (
        <div
          className={`rounded-xl border px-3 py-2.5 ${
            ambiguous
              ? "border-amber-500/30 bg-amber-50/80"
              : "border-[var(--scout-border)] bg-white/50"
          }`}
        >
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {ambiguous ? "Your search matches more than one product — did you mean:" : "Other matches"}
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {candidates.map((c) => (
              <li key={c.productId}>
                <button
                  type="button"
                  onClick={() => onPick(c.productId)}
                  className={`${chip} border-[var(--scout-border)] bg-white/80 text-left hover:border-[var(--scout-teal)]`}
                  title={`${c.categoryPath} · UPC ${c.upcGtin}`}
                >
                  {c.title}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
