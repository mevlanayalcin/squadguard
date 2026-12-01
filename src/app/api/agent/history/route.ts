import { NextResponse } from "next/server";
import { loadRunHistory } from "@/lib/agent/engine";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ runs: loadRunHistory(30) });
}
