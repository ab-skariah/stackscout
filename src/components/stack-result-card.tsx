"use client";

import { ShieldCheck } from "lucide-react";
import { needsProtectionBadge } from "@/lib/stack-calculator";
import { formatAge, formatPoints, formatUSD, isStale } from "@/lib/utils";
import type { StackBreakdown } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ExclusionInspector } from "@/components/exclusion-inspector";
import { CheckoutRecipe } from "@/components/checkout-recipe";

function portalRateLabel(stack: StackBreakdown): string {
  const p = stack.portal;
  if (!p) return "No portal rates indexed";
  if (p.appliedRate === 0) {
    return `All portals excluded — ${p.appliedReason}`;
  }
  if (p.rewardCurrency === "USD" || p.rewardCurrency === "CASH") {
    return `${p.portalName}: ${p.appliedRate}% cash (${formatUSD(p.rebateValue)})`;
  }
  return `${p.portalName}: ${p.appliedRate}x ${p.rewardCurrency.replace(/_/g, " ")} (${formatPoints(p.pointsEarned)} pts @ ${p.cpp}¢/pt)`;
}

export function StackResultCard({
  stack,
  highlightWarranty,
  onToggleClo,
}: {
  stack: StackBreakdown;
  highlightWarranty: boolean;
  onToggleClo?: (cloId: string, enabled: boolean) => void;
}) {
  const showProtection =
    highlightWarranty &&
    needsProtectionBadge(stack.product, stack.stickerPrice) &&
    stack.cardSpend &&
    (stack.cardSpend.hasExtendedWarranty ||
      stack.cardSpend.hasPurchaseProtection ||
      stack.cardSpend.hasReturnProtection);

  return (
    <article
      className={`animate-fade-up overflow-hidden rounded-2xl border ${
        stack.isBestStack
          ? "border-[var(--scout-teal)]/50 bg-gradient-to-br from-white via-white to-[var(--scout-teal)]/10 shadow-[0_20px_50px_-28px_rgba(15,90,75,0.45)]"
          : "border-[var(--scout-border)] bg-white/75"
      }`}
      style={{ animationDelay: `${stack.rank * 70}ms` }}
    >
      <header className="flex flex-col gap-4 border-b border-[var(--scout-border)] px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              className={
                stack.isBestStack
                  ? "bg-[var(--scout-teal)] text-white hover:bg-[var(--scout-teal)]"
                  : "bg-[var(--scout-ink)]/10 text-[var(--scout-ink)] hover:bg-[var(--scout-ink)]/10"
              }
            >
              #{stack.rank} {stack.isBestStack ? "Best Stack" : "Runner Up"}
            </Badge>
            <Badge variant="outline" className="border-[var(--scout-border)]">
              {stack.listing.inStock ? "In Stock" : "Out of Stock"}
            </Badge>
          </div>
          <h3 className="font-[family-name:var(--font-display)] text-xl tracking-tight sm:text-2xl">
            {stack.merchant.name}
          </h3>
          <p className="text-sm text-muted-foreground">
            Sticker: {formatUSD(stack.stickerPrice)}
            {stack.shippingCost === 0 ? " · Ship: FREE" : ` · Ship: ${formatUSD(stack.shippingCost)}`}
            {" · "}Est Tax: {formatUSD(stack.estimatedTax)}
          </p>
          <p className="text-xs text-muted-foreground">
            Gross checkout charge: {formatUSD(stack.grossCheckout)}
          </p>
          <p
            className={`text-xs ${
              isStale(stack.listing.lastScrapedAt) ? "text-amber-700" : "text-muted-foreground"
            }`}
          >
            Price checked {formatAge(stack.listing.lastScrapedAt)}
            {isStale(stack.listing.lastScrapedAt) && " — verify at the merchant before buying"}
          </p>
        </div>

        <div className="text-left sm:text-right">
          <p className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
            Net Effective Price
          </p>
          <p className="font-[family-name:var(--font-display)] text-3xl font-semibold tracking-tight text-[var(--scout-ink)] sm:text-4xl">
            {formatUSD(stack.netEffectivePrice)}
          </p>
          <p className="mt-1 text-sm font-medium text-[var(--scout-teal)]">
            Save {formatUSD(stack.totalRebates)} / {stack.savingsPct.toFixed(0)}%
          </p>
        </div>
      </header>

      <div className="space-y-0 px-5 py-2 sm:px-6">
        <p className="pt-3 text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
          The Triple-Stack Breakdown
        </p>

        <StackRow
          index={1}
          label="Portal"
          primary={portalRateLabel(stack)}
          value={-(stack.portal?.rebateValue ?? 0)}
          meta={
            stack.portal ? (
              <div className="flex flex-wrap items-center gap-2">
                {stack.portal.appliedRate > 0 && stack.portal.matchedRule && (
                  <span className="text-xs text-[var(--scout-teal)]">
                    ✓ Verified: rule applied for this SKU
                  </span>
                )}
                {stack.portal.appliedRate === 0 && (
                  <span className="text-xs text-amber-700">
                    ⚠ Category/brand exclusion fired
                  </span>
                )}
                <ExclusionInspector stack={stack} portal={stack.portal} />
                {stack.portal.newUserBonus && (
                  <span className="basis-full text-xs text-muted-foreground">
                    New {stack.portal.portalName} members: {stack.portal.newUserBonus}
                  </span>
                )}
              </div>
            ) : null
          }
        />

        <StackRow
          index={2}
          label="Card Spend"
          primary={
            stack.cardSpend
              ? `${stack.cardSpend.cardName}: ${stack.cardSpend.earnSource}`
              : "No cards in wallet"
          }
          value={-(stack.cardSpend?.rebateValue ?? 0)}
          meta={
            showProtection ? (
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--scout-ink)]">
                <ShieldCheck className="size-3.5 text-[var(--scout-teal)]" />
                Perk:{" "}
                {[
                  stack.cardSpend?.hasExtendedWarranty && "+1 Yr Extended Warranty",
                  stack.cardSpend?.hasPurchaseProtection && "Purchase Protection",
                  stack.cardSpend?.hasReturnProtection && "Return Protection",
                ]
                  .filter(Boolean)
                  .join(" & ")}
              </span>
            ) : null
          }
        />

        <StackRow
          index={3}
          label="Card Offer"
          primary={
            stack.clo?.qualifies
              ? `${stack.clo.clo.issuer.replace(/_/g, " ")}: ${stack.clo.clo.description}`
              : "No active Chase/Amex offers for this merchant"
          }
          value={-(stack.clo?.rebateValue ?? 0)}
          meta={
            stack.clo && onToggleClo ? (
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={true}
                  onCheckedChange={(v) =>
                    onToggleClo(stack.clo!.clo.cloId, v === true)
                  }
                />
                I have this targeted offer (uncheck to recalculate)
              </label>
            ) : null
          }
        />

        {stack.loyaltyLabel && (
          <StackRow
            index={4}
            label="Loyalty"
            primary={stack.loyaltyLabel}
            value={-stack.loyaltyValue}
          />
        )}
      </div>

      <footer className="flex flex-col gap-3 border-t border-[var(--scout-border)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p className="text-sm font-semibold">
          Total rebates:{" "}
          <span className="text-[var(--scout-teal)]">
            −{formatUSD(stack.totalRebates)}
          </span>
        </p>
        {stack.listing.inStock && <CheckoutRecipe stack={stack} />}
      </footer>

      {stack.warnings.length > 0 && (
        <div className="border-t border-amber-500/20 bg-amber-50/80 px-5 py-3 text-xs text-amber-950 sm:px-6">
          {stack.warnings.map((w) => (
            <p key={w} className="leading-relaxed">
              ⚠ {w}
            </p>
          ))}
        </div>
      )}
    </article>
  );
}

function StackRow({
  index,
  label,
  primary,
  value,
  meta,
}: {
  index: number;
  label: string;
  primary: string;
  value: number;
  meta?: React.ReactNode;
}) {
  return (
    <div className="grid gap-1 border-b border-[var(--scout-border)]/70 py-3 last:border-0 sm:grid-cols-[110px_1fr_auto] sm:gap-4">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {index}. {label}
      </p>
      <div>
        <p className="text-sm leading-snug">{primary}</p>
        {meta && <div className="mt-1.5">{meta}</div>}
      </div>
      <p
        className={`text-sm font-semibold tabular-nums sm:text-right ${
          value < 0 ? "text-[var(--scout-teal)]" : "text-muted-foreground"
        }`}
      >
        {value === 0 ? "−$0.00" : `−${formatUSD(Math.abs(value))}`}
      </p>
    </div>
  );
}
