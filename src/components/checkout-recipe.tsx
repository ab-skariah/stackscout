"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { buildCheckoutRecipe } from "@/lib/stack-calculator";
import { formatUSD } from "@/lib/utils";
import type { StackBreakdown } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";

export function CheckoutRecipe({ stack }: { stack: StackBreakdown }) {
  const steps = buildCheckoutRecipe(stack);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState(false);

  async function copyAndLaunch(copyText?: string, url?: string) {
    if (copyText) {
      try {
        await navigator.clipboard.writeText(copyText);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        // clipboard may be blocked
      }
    }
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button className="bg-[var(--scout-ink)] text-[var(--scout-foam)] hover:bg-[var(--scout-ink)]/90">
          View Checkout Recipe
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto border-[var(--scout-border)] bg-[var(--scout-panel)] sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="font-[family-name:var(--font-display)] text-2xl tracking-tight">
            Step-by-step checkout recipe
          </SheetTitle>
          <SheetDescription>
            Target net price:{" "}
            <span className="font-semibold text-[var(--scout-teal)]">
              {formatUSD(stack.netEffectivePrice)}
            </span>{" "}
            at {stack.merchant.name}
          </SheetDescription>
        </SheetHeader>

        <ol className="mt-8 space-y-5 px-1">
          {steps.map((step, index) => (
            <li
              key={step.id}
              className="animate-fade-up rounded-xl border border-[var(--scout-border)] bg-white/60 p-4"
              style={{ animationDelay: `${index * 80}ms` }}
            >
              <div className="flex items-start gap-3">
                <Checkbox
                  id={step.id}
                  checked={!!done[step.id]}
                  onCheckedChange={(v) =>
                    setDone((prev) => ({ ...prev, [step.id]: v === true }))
                  }
                  className="mt-1"
                />
                <div className="flex-1">
                  <label
                    htmlFor={step.id}
                    className={`block text-sm font-semibold ${
                      done[step.id] ? "text-muted-foreground line-through" : ""
                    }`}
                  >
                    Step {index + 1}: {step.title}
                  </label>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    {step.body}
                  </p>
                  {step.actionLabel && (
                    <Button
                      size="sm"
                      className="mt-3 gap-2 bg-[var(--scout-teal)] text-white hover:bg-[var(--scout-teal)]/90"
                      onClick={() => copyAndLaunch(step.copyText, step.actionUrl)}
                    >
                      {copied && step.copyText ? (
                        <Check className="size-3.5" />
                      ) : step.copyText ? (
                        <Copy className="size-3.5" />
                      ) : (
                        <ExternalLink className="size-3.5" />
                      )}
                      {copied && step.copyText ? "UPC copied — launching…" : step.actionLabel}
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
