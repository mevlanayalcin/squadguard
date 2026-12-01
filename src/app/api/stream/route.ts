import { NextRequest } from "next/server";
import { wsShockWatcher } from "@/lib/coingecko/ws-watcher";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const poolsParam = req.nextUrl.searchParams.get("pools") ?? "";
  const pools = poolsParam
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s))
    .slice(0, 5);
  const targets = pools.length > 0 ? pools : ["3C5YE97HADPDxZehYq9Cis8AXr9aNyrUsczKzE1nDbW9"];

  const enc = new TextEncoder();
  let unsub: (() => void) | null = null;
  let hb: ReturnType<typeof setInterval> | null = null;

  const stream = new ReadableStream({
    start(ctrl) {
      unsub = wsShockWatcher.subscribe(targets, (ev) => {
        try { ctrl.enqueue(enc.encode(`data: ${JSON.stringify(ev)}\n\n`)); } catch { /* closed */ }
      });
      hb = setInterval(() => {
        try { ctrl.enqueue(enc.encode(`: ping\n\n`)); } catch { if (hb) clearInterval(hb); }
      }, 15_000);
    },
    cancel() {
      if (unsub) unsub();
      if (hb) clearInterval(hb);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
