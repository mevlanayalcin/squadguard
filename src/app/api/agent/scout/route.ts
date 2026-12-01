import { NextResponse } from "next/server";
import { ReceiptLedger } from "@/lib/coingecko/client";
import { scoutNewSolanaPools } from "@/lib/coingecko/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const ledger = new ReceiptLedger();
  try {
    const pools = await scoutNewSolanaPools(ledger);
    return NextResponse.json({ pools, receipts: ledger.receipts });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "Scout failed" }, { status: 500 });
  }
}
