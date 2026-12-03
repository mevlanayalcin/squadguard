import { NextRequest, NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { inspectSquadsAccountOnMainnet } from "@/lib/solana/squads-onchain";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const address = (req.nextUrl.searchParams.get("address") || "").trim();
    try {
      new PublicKey(address);
    } catch {
      return NextResponse.json({ error: "Invalid Solana base58 address" }, { status: 400 });
    }
    const inspection = await inspectSquadsAccountOnMainnet(address);
    return NextResponse.json({ inspection });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Mainnet inspection failed" },
      { status: 502 }
    );
  }
}
