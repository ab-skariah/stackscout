import { NextRequest, NextResponse } from "next/server";
import {
  EXTRACTION_RESPONSE_SCHEMA,
  EXTRACTION_SYSTEM_PROMPT,
  extractRulesLocally,
  hashTerms,
} from "@/lib/llm-extraction";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawTerms = String(body.rawTerms ?? "").trim();
    if (!rawTerms) {
      return NextResponse.json({ error: "rawTerms is required" }, { status: 400 });
    }

    const previousHash = body.previousHash ? String(body.previousHash) : null;
    const contentHash = hashTerms(rawTerms);

    if (previousHash && previousHash === contentHash) {
      return NextResponse.json({
        unchanged: true,
        content_hash: contentHash,
        message: "Hash unchanged — update last_verified_at only",
      });
    }

    const extracted = extractRulesLocally(rawTerms);

    return NextResponse.json({
      unchanged: false,
      system_prompt: EXTRACTION_SYSTEM_PROMPT,
      response_schema: EXTRACTION_RESPONSE_SCHEMA,
      result: extracted,
      pipeline: "local-deterministic-fallback",
      note: "Wire an LLM worker for production; local extractor ships for demos without API keys.",
    });
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
}
