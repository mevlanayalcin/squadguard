import { NextResponse } from "next/server";
import { loadRunHistory } from "@/lib/agent/engine";

export const dynamic = "force-dynamic";

export async function GET() {
  const runs = loadRunHistory(500);
  return NextResponse.json({
    count: runs.length,
    runs,
  });
}
