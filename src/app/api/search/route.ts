import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_WALLET } from "@/lib/seed-data";
import { searchAndStack } from "@/lib/stack-calculator";
import type { SortMode, UserWallet, ValuationMode } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const query = String(body.query ?? "").trim();
    if (!query) {
      return NextResponse.json({ error: "Query is required" }, { status: 400 });
    }

    const wallet: UserWallet = {
      ...DEFAULT_WALLET,
      ...(body.wallet ?? {}),
      cppByCurrency: {
        ...DEFAULT_WALLET.cppByCurrency,
        ...(body.wallet?.cppByCurrency ?? {}),
      },
    };

    const valuationMode = (body.valuationMode ?? "POINTS_MILES") as ValuationMode;
    const sortMode = (body.sortMode ?? "NET_EFFECTIVE") as SortMode;

    const productId =
      typeof body.productId === "string" && body.productId ? body.productId : undefined;

    const result = searchAndStack(query, wallet, valuationMode, sortMode, new Date(), {
      productId,
    });
    if (!result) {
      return NextResponse.json(
        {
          error: "No matching product",
          hint: "Try Moccamaster, Sony WH-1000XM5, PS5 Pro, Tudor Ranger, Dyson V15, or a UPC.",
        },
        { status: 404 }
      );
    }

    return NextResponse.json(result);
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  const query = req.nextUrl.searchParams.get("q") ?? "";
  const result = searchAndStack(
    query,
    DEFAULT_WALLET,
    "POINTS_MILES",
    "NET_EFFECTIVE"
  );
  if (!result) {
    return NextResponse.json({ error: "No matching product" }, { status: 404 });
  }
  return NextResponse.json(result);
}
