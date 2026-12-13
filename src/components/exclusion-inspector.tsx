"use client";

import { formatUSD } from "@/lib/utils";
import type { ResolvedPortalRate, StackBreakdown } from "@/lib/types";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

function relativeVerified(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const hrs = Math.max(1, Math.round(ms / 3_600_000));
  if (hrs < 24) return `${hrs} hr${hrs === 1 ? "" : "s"} ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function ExclusionInspector({
  stack,
  portal,
}: {
  stack: StackBreakdown;
  portal: ResolvedPortalRate;
}) {
  const categoryRules = portal.allRules.filter((r) => r.targetType === "CATEGORY");
  const brandRules = portal.allRules.filter((r) => r.targetType === "BRAND");
  const otherRules = portal.allRules.filter(
    (r) => r.targetType !== "CATEGORY" && r.targetType !== "BRAND"
  );

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="link"
          className="h-auto p-0 text-xs font-medium text-[var(--scout-teal)] underline-offset-4 hover:underline"
        >
          Why this rate?
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg border-[var(--scout-border)] bg-[var(--scout-panel)] sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-[family-name:var(--font-display)] text-xl tracking-tight">
            Portal rate audit: {stack.merchant.name} via {portal.portalName}
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 text-sm">
          <div className="grid grid-cols-2 gap-3 rounded-lg bg-[var(--scout-ink)]/5 p-3">
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground">
                Advertised headline
              </p>
              <p className="mt-1 text-base font-semibold">
                Up to {portal.headlineRate}
                {portal.rewardCurrency === "USD" || portal.rewardCurrency === "CASH"
                  ? "% cash back"
                  : "x points"}
              </p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wider text-muted-foreground">
                Applied for this SKU
              </p>
              <p className="mt-1 text-base font-semibold text-[var(--scout-teal)]">
                {portal.appliedRate}
                {portal.rewardCurrency === "USD" || portal.rewardCurrency === "CASH"
                  ? "% cash"
                  : "x points"}{" "}
                ({formatUSD(portal.rebateValue)})
              </p>
            </div>
          </div>

          <div>
            <p className="text-xs uppercase tracking-wider text-muted-foreground">
              Why did this change?
            </p>
            <p className="mt-1">
              Classified as{" "}
              <span className="font-medium">[{stack.categoryPath.join(" > ")}]</span>{" "}
              (Brand: {stack.product.brandName})
            </p>
            <p className="mt-2 text-muted-foreground">{portal.appliedReason}</p>
          </div>

          <div>
            <p className="mb-2 text-xs uppercase tracking-wider text-muted-foreground">
              Per {portal.portalName}&apos;s {stack.merchant.name} terms (parsed{" "}
              {relativeVerified(portal.lastVerifiedAt)}):
            </p>
            <ul className="space-y-1.5">
              {[...brandRules, ...categoryRules, ...otherRules].map((rule) => {
                const applied = portal.matchedRule?.ruleId === rule.ruleId;
                return (
                  <li
                    key={rule.ruleId}
                    className={`flex items-start justify-between gap-3 rounded-md px-2 py-1.5 ${
                      applied
                        ? "bg-[var(--scout-teal)]/15 ring-1 ring-[var(--scout-teal)]/40"
                        : "bg-transparent"
                    }`}
                  >
                    <span>
                      {rule.targetType === "BRAND" && `${rule.targetValue} (brand)`}
                      {rule.targetType === "CATEGORY" && rule.targetValue}
                      {(rule.targetType === "SKU_KEYWORD" ||
                        rule.targetType === "GIFT_CARD") &&
                        rule.targetValue}
                      {rule.newCustomerOnly && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          (new customers only)
                        </span>
                      )}
                      {applied && (
                        <span className="ml-2 text-xs font-semibold text-[var(--scout-teal)]">
                          ← APPLIED
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-xs">
                      {rule.overrideRate.toFixed(1)}%
                    </span>
                  </li>
                );
              })}
              <li className="flex items-start justify-between gap-3 px-2 py-1.5 text-muted-foreground">
                <span>All other purchases (fallback)</span>
                <span className="font-mono text-xs">
                  {portal.fallbackRate.toFixed(1)}%
                </span>
              </li>
            </ul>
          </div>

          {!portal.stacksWithPromoCodes && (
            <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-100">
              Coupon warning: Using promo codes not listed on {portal.portalName} will
              void your {portal.appliedRate}% rewards.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
