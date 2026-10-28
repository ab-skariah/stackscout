import { NextRequest, NextResponse } from "next/server";
import { getPortalRateAudit } from "@/lib/exclusion-engine";
import { DEFAULT_WALLET, LISTINGS, MERCHANTS } from "@/lib/seed-data";
import { resolveProduct } from "@/lib/stack-calculator";
import type { UserWallet, ValuationMode } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const query = String(body.query ?? "").trim();
    const portalId = String(body.portalId ?? "portal-rakuten");
    const merchantName = String(body.merchantName ?? "").trim();

    const product = resolveProduct(query);
    if (!product) {
      return NextResponse.json({ error: "No product" }, { status: 404 });
    }

    const merchant = MERCHANTS.find(
      (m) => m.name.toLowerCase() === merchantName.toLowerCase()
    );
    if (!merchant) {
      return NextResponse.json({ error: "No merchant" }, { status: 404 });
    }

    const listing = LISTINGS.find(
      (l) => l.productId === product.productId && l.merchantId === merchant.merchantId
    );
    if (!listing) {
      return NextResponse.json({ error: "No listing" }, { status: 404 });
    }

    const wallet: UserWallet = { ...DEFAULT_WALLET, ...(body.wallet ?? {}) };
    const valuationMode = (body.valuationMode ?? "POINTS_MILES") as ValuationMode;

    const audit = getPortalRateAudit(
      portalId,
      merchant.merchantId,
      product,
      listing,
      wallet,
      valuationMode
    );

    return NextResponse.json({ product, merchant, listing, audit });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
