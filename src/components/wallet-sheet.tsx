"use client";

import { Wallet } from "lucide-react";
import { getAllCreditCards, getOffersForWallet } from "@/lib/stack-calculator";
import { CARD_LINKED_OFFERS, MERCHANTS } from "@/lib/seed-data";
import type { UserWallet } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Separator } from "@/components/ui/separator";

export function WalletSheet({
  wallet,
  onChange,
}: {
  wallet: UserWallet;
  onChange: (next: UserWallet) => void;
}) {
  const cards = getAllCreditCards();
  const assumed = getOffersForWallet(wallet);

  function toggleCard(cardId: string) {
    const owned = wallet.ownedCardIds.includes(cardId)
      ? wallet.ownedCardIds.filter((id) => id !== cardId)
      : [...wallet.ownedCardIds, cardId];
    onChange({ ...wallet, ownedCardIds: owned });
  }

  function toggleClo(cloId: string) {
    const next = wallet.assumedTargetedCloIds.includes(cloId)
      ? wallet.assumedTargetedCloIds.filter((id) => id !== cloId)
      : [...wallet.assumedTargetedCloIds, cloId];
    onChange({ ...wallet, assumedTargetedCloIds: next });
  }

  function setCpp(currency: string, value: number) {
    onChange({
      ...wallet,
      cppByCurrency: { ...wallet.cppByCurrency, [currency]: value },
    });
  }

  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="outline"
          className="gap-2 border-[var(--scout-border)] bg-white/70 backdrop-blur"
        >
          <Wallet className="size-4" />
          My Wallet
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto border-[var(--scout-border)] bg-[var(--scout-panel)] sm:max-w-md">
        <SheetHeader>
          <SheetTitle className="font-[family-name:var(--font-display)] text-2xl">
            My Wallet
          </SheetTitle>
          <SheetDescription>
            Zero-PII profile — pick cards you hold and how you value points. No bank
            logins required.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-6 space-y-8 px-1">
          <section>
            <Label htmlFor="zip">ZIP code (for tax estimate)</Label>
            <Input
              id="zip"
              className="mt-2 max-w-[140px]"
              value={wallet.zipCode}
              onChange={(e) =>
                onChange({ ...wallet, zipCode: e.target.value.replace(/\D/g, "").slice(0, 5) })
              }
              inputMode="numeric"
            />
          </section>

          <section>
            <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-wide">
              Custom cents-per-point
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-3">
              {[
                { key: "AMEX_MR", label: "Amex MR" },
                { key: "CHASE_UR", label: "Chase UR" },
                { key: "AA_MILES", label: "AA Miles" },
              ].map((row) => (
                <div key={row.key}>
                  <Label htmlFor={row.key} className="text-xs text-muted-foreground">
                    {row.label} (¢)
                  </Label>
                  <Input
                    id={row.key}
                    type="number"
                    step="0.1"
                    min="0.5"
                    max="5"
                    className="mt-1"
                    value={wallet.cppByCurrency[row.key] ?? 1}
                    onChange={(e) => setCpp(row.key, Number(e.target.value) || 1)}
                  />
                </div>
              ))}
            </div>
          </section>

          <Separator />

          <section>
            <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-wide">
              Cards in wallet
            </h3>
            <ul className="mt-3 space-y-2">
              {cards.map((card) => (
                <li
                  key={card.cardId}
                  className="flex items-start gap-3 rounded-lg border border-[var(--scout-border)] bg-white/50 px-3 py-2.5"
                >
                  <Checkbox
                    id={card.cardId}
                    checked={wallet.ownedCardIds.includes(card.cardId)}
                    onCheckedChange={() => toggleCard(card.cardId)}
                    className="mt-0.5"
                  />
                  <label htmlFor={card.cardId} className="flex-1 cursor-pointer text-sm">
                    <span className="font-medium">{card.cardName}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {card.issuer} · {card.baseEarnRate}x {card.rewardCurrency.replace(/_/g, " ")}
                      {card.hasExtendedWarranty ? " · Extended warranty" : ""}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h3 className="font-[family-name:var(--font-display)] text-sm font-semibold tracking-wide">
              Targeted offers I have
            </h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Check offers visible in your Amex/Chase/BofA apps ({assumed.length} active).
            </p>
            <ul className="mt-3 space-y-2">
              {CARD_LINKED_OFFERS.filter((o) => o.isTargeted).map((clo) => {
                const merchant = MERCHANTS.find((m) => m.merchantId === clo.merchantId);
                return (
                  <li
                    key={clo.cloId}
                    className="flex items-start gap-3 rounded-lg border border-[var(--scout-border)] bg-white/50 px-3 py-2.5"
                  >
                    <Checkbox
                      id={clo.cloId}
                      checked={wallet.assumedTargetedCloIds.includes(clo.cloId)}
                      onCheckedChange={() => toggleClo(clo.cloId)}
                      className="mt-0.5"
                    />
                    <label htmlFor={clo.cloId} className="flex-1 cursor-pointer text-sm">
                      <span className="font-medium">{merchant?.name}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">
                        {clo.description}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
