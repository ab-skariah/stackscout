"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { Loader2, Search } from "lucide-react";
import { DEFAULT_WALLET, SAMPLE_QUERIES } from "@/lib/seed-data";
import type {
  SearchResult,
  SortMode,
  UserWallet,
  ValuationMode,
} from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ProductPicker } from "@/components/product-picker";
import { StackResultCard } from "@/components/stack-result-card";
import { WalletSheet } from "@/components/wallet-sheet";

const WALLET_STORAGE_KEY = "stackscout.wallet.v1";

export function SearchDashboard() {
  const [query, setQuery] = useState("");
  const [wallet, setWallet] = useState<UserWallet>(DEFAULT_WALLET);
  const [valuationMode, setValuationMode] =
    useState<ValuationMode>("POINTS_MILES");
  const [sortMode, setSortMode] = useState<SortMode>("NET_EFFECTIVE");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [walletLoaded, setWalletLoaded] = useState(false);
  const [pending, startTransition] = useTransition();
  const walletRef = useRef(wallet);
  const valuationRef = useRef(valuationMode);
  const sortRef = useRef(sortMode);
  const queryRef = useRef(query);
  const hasSearchedRef = useRef(hasSearched);
  const bootstrappedRef = useRef(false);
  const requestIdRef = useRef(0);
  // A product the user picked from the candidate/variant chips; cleared on a new query.
  const productIdRef = useRef<string | undefined>(undefined);
  const abortRef = useRef<AbortController | null>(null);

  walletRef.current = wallet;
  valuationRef.current = valuationMode;
  sortRef.current = sortMode;
  queryRef.current = query;
  hasSearchedRef.current = hasSearched;

  async function runSearch(
    nextQuery: string,
    nextWallet = walletRef.current,
    nextValuation = valuationRef.current,
    nextSort = sortRef.current,
    nextProductId = productIdRef.current
  ) {
    const q = nextQuery.trim();
    if (!q) return;
    setError(null);
    setHint(null);
    setHasSearched(true);

    // Only the newest request may update the UI; abort any older one in flight.
    const requestId = ++requestIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/search", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: q,
          wallet: nextWallet,
          valuationMode: nextValuation,
          sortMode: nextSort,
          productId: nextProductId,
        }),
      });
      const data = await res.json();
      if (requestId !== requestIdRef.current) return;
      if (!res.ok) {
        setResult(null);
        setError(data.error ?? "Search failed");
        setHint(data.hint ?? null);
        return;
      }
      setResult(data);
    } catch (err) {
      if (controller.signal.aborted || requestId !== requestIdRef.current) return;
      console.error(err);
      setResult(null);
      setError("Could not reach the StackScout API");
    }
  }

  // Passing an async function keeps `pending` true until the request settles.
  function search(nextQuery = query) {
    productIdRef.current = undefined;
    startTransition(async () => {
      await runSearch(nextQuery);
    });
  }

  useEffect(() => {
    if (bootstrappedRef.current) return;
    bootstrappedRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const q = params.get("q");
    if (q) {
      setQuery(q);
      productIdRef.current = undefined;
      startTransition(async () => {
        await runSearch(q);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Restore the saved wallet after mount (avoids a hydration mismatch).
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(WALLET_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<UserWallet>;
        setWallet({
          ...DEFAULT_WALLET,
          ...parsed,
          cppByCurrency: { ...DEFAULT_WALLET.cppByCurrency, ...parsed.cppByCurrency },
        });
      }
    } catch {
      // ignore corrupt or unavailable storage
    }
    setWalletLoaded(true);
  }, []);

  useEffect(() => {
    if (!walletLoaded) return;
    try {
      window.localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(wallet));
    } catch {
      // storage may be full or blocked
    }
  }, [wallet, walletLoaded]);

  // Recalculate when wallet / valuation / sort change after a successful
  // search. Debounced so typing a ZIP code doesn't fire a request per keystroke.
  useEffect(() => {
    if (!hasSearchedRef.current || !queryRef.current.trim()) return;
    const timer = window.setTimeout(() => {
      startTransition(async () => {
        await runSearch(queryRef.current, wallet, valuationMode, sortMode);
      });
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet, valuationMode, sortMode]);

  function pickProduct(productId: string) {
    productIdRef.current = productId;
    startTransition(async () => {
      await runSearch(queryRef.current, undefined, undefined, undefined, productId);
    });
  }

  function onToggleClo(cloId: string, enabled: boolean) {
    const assumed = enabled
      ? Array.from(new Set([...wallet.assumedTargetedCloIds, cloId]))
      : wallet.assumedTargetedCloIds.filter((id) => id !== cloId);
    setWallet({ ...wallet, assumedTargetedCloIds: assumed });
  }

  const showHero = !hasSearched && !result;

  return (
    <div className="relative min-h-screen overflow-x-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_rgba(36,140,118,0.18),_transparent_55%),radial-gradient(ellipse_at_bottom_right,_rgba(20,40,48,0.12),_transparent_50%),linear-gradient(180deg,#f3f7f5_0%,#e8f0ec_45%,#f7faf8_100%)]" />
        <div className="absolute inset-0 opacity-[0.35] [background-image:linear-gradient(rgba(15,40,35,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(15,40,35,0.04)_1px,transparent_1px)] [background-size:48px_48px]" />
      </div>

      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 pb-2 pt-6 sm:px-6">
        <div className="flex items-baseline gap-2">
          <span className="font-[family-name:var(--font-display)] text-2xl font-bold tracking-tight text-[var(--scout-ink)] sm:text-3xl">
            StackScout
          </span>
          <span className="hidden text-xs uppercase tracking-[0.18em] text-muted-foreground sm:inline">
            Net effective price
          </span>
        </div>
        <div className="flex items-center gap-2">
          <div className="hidden items-center gap-2 sm:flex">
            <Label htmlFor="zip-inline" className="text-xs text-muted-foreground">
              Zip
            </Label>
            <Input
              id="zip-inline"
              className="h-9 w-[88px] border-[var(--scout-border)] bg-white/70"
              value={wallet.zipCode}
              onChange={(e) =>
                setWallet({
                  ...wallet,
                  zipCode: e.target.value.replace(/\D/g, "").slice(0, 5),
                })
              }
            />
          </div>
          <WalletSheet wallet={wallet} onChange={setWallet} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl px-4 pb-20 sm:px-6">
        {showHero && (
          <section className="animate-fade-up flex min-h-[58vh] flex-col justify-center py-10">
            <p className="mb-3 text-sm font-medium uppercase tracking-[0.22em] text-[var(--scout-teal)]">
              Triple-stack shopping
            </p>
            <h1 className="max-w-3xl font-[family-name:var(--font-display)] text-4xl font-semibold leading-[1.05] tracking-tight text-[var(--scout-ink)] sm:text-6xl">
              StackScout finds the real lowest price after portals, cards, and offers.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--scout-ink)]/70 sm:text-lg">
              Search a product, UPC, or retailer URL. We rank merchants by net effective
              cost — not sticker price — using your wallet and custom point valuations.
            </p>
          </section>
        )}

        <form
          className={`relative ${showHero ? "mt-2" : "mt-4"}`}
          onSubmit={(e) => {
            e.preventDefault();
            search();
          }}
        >
          <div className="flex flex-col gap-3 rounded-2xl border border-[var(--scout-border)] bg-white/80 p-2 shadow-[0_24px_60px_-36px_rgba(15,50,40,0.55)] backdrop-blur sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  productIdRef.current = undefined;
                }}
                placeholder='Search "Tudor Ranger 39mm" or UPC / URL…'
                className="h-12 border-0 bg-transparent pl-10 text-base shadow-none focus-visible:ring-0"
                aria-label="Product search"
              />
            </div>
            <Button
              type="submit"
              disabled={pending || !query.trim()}
              className="h-12 bg-[var(--scout-ink)] px-6 text-[var(--scout-foam)] hover:bg-[var(--scout-ink)]/90"
            >
              {pending ? <Loader2 className="size-4 animate-spin" /> : "Scout stacks"}
            </Button>
          </div>
        </form>

        {showHero && (
          <div className="mt-4 flex flex-wrap gap-2">
            {SAMPLE_QUERIES.filter((q) => !/^\d+$/.test(q)).map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setQuery(sample);
                  productIdRef.current = undefined;
                  startTransition(async () => {
                    await runSearch(sample);
                  });
                }}
                className="rounded-full border border-[var(--scout-border)] bg-white/60 px-3 py-1 text-xs text-[var(--scout-ink)]/80 transition hover:border-[var(--scout-teal)] hover:text-[var(--scout-teal)]"
              >
                {sample}
              </button>
            ))}
          </div>
        )}

        {hasSearched && (
          <section className="mt-8 space-y-6">
            <div className="flex flex-col gap-4 rounded-2xl border border-[var(--scout-border)] bg-white/70 p-4 sm:p-5">
              {result && (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                    Product match
                  </p>
                  <h2 className="mt-1 font-[family-name:var(--font-display)] text-xl tracking-tight sm:text-2xl">
                    {result.product.title}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    UPC: {result.product.upcGtin} · Category:{" "}
                    {result.categoryPath.map((c) => c.displayName).join(" > ")}
                  </p>
                  <ProductPicker result={result} onPick={pickProduct} />
                </div>
              )}

              <div className="flex flex-col gap-4 border-t border-[var(--scout-border)] pt-4 lg:flex-row lg:items-center lg:justify-between">
                <fieldset className="space-y-2">
                  <legend className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Valuation mode
                  </legend>
                  <div className="flex flex-wrap gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="valuation"
                        checked={valuationMode === "POINTS_MILES"}
                        onChange={() => setValuationMode("POINTS_MILES")}
                        className="accent-[var(--scout-teal)]"
                      />
                      Points & Miles (custom CPP)
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="valuation"
                        checked={valuationMode === "CASH_ONLY"}
                        onChange={() => setValuationMode("CASH_ONLY")}
                        className="accent-[var(--scout-teal)]"
                      />
                      Cash back only
                    </label>
                  </div>
                </fieldset>

                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={wallet.includeTargetedOffers}
                      onCheckedChange={(v) =>
                        setWallet({ ...wallet, includeTargetedOffers: v === true })
                      }
                    />
                    Include targeted Amex/Chase offers
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={wallet.highlightWarrantyCards}
                      onCheckedChange={(v) =>
                        setWallet({ ...wallet, highlightWarrantyCards: v === true })
                      }
                    />
                    Highlight extended warranty cards
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Sort by
                </span>
                <Select
                  value={sortMode}
                  onValueChange={(v) => setSortMode(v as SortMode)}
                >
                  <SelectTrigger className="w-[260px] border-[var(--scout-border)] bg-white">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NET_EFFECTIVE">
                      Lowest Net Effective Price
                    </SelectItem>
                    <SelectItem value="STICKER">Lowest Upfront Sticker Price</SelectItem>
                    <SelectItem value="MAX_POINTS">Max Points</SelectItem>
                  </SelectContent>
                </Select>
                {pending && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Loader2 className="size-3 animate-spin" /> Recalculating
                  </span>
                )}
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                <p className="font-medium">{error}</p>
                {hint && <p className="mt-1 text-red-800/80">{hint}</p>}
              </div>
            )}

            {result && (
              <div className="space-y-4">
                {result.stacks.map((stack) => (
                  <StackResultCard
                    key={stack.listing.listingId}
                    stack={stack}
                    highlightWarranty={wallet.highlightWarrantyCards}
                    onToggleClo={
                      stack.clo?.clo.isTargeted ? onToggleClo : undefined
                    }
                  />
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
}
