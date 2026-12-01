import WebSocket from "ws";

export interface PoolShockEvent {
  type: "shock" | "heartbeat" | "status";
  poolAddress?: string;
  severity?: "INFO" | "WARN" | "CRITICAL";
  timestampMs: number;
  message: string;
  buyVol5mUsd?: number;
  sellVol5mUsd?: number;
  sellPressurePct?: number;
  connected?: boolean;
}

type Listener = (ev: PoolShockEvent) => void;

class WsShockWatcher {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private pools = new Set<string>();
  private history: PoolShockEvent[] = [];
  private connected = false;
  private confirmed = new Set<string>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  public subscribe(poolAddresses: string[], listener: Listener): () => void {
    this.listeners.add(listener);
    let changed = false;
    for (const p of poolAddresses.slice(0, 6)) {
      if (p && !this.pools.has(p)) {
        this.pools.add(p);
        changed = true;
      }
    }
    while (this.pools.size > 10) {
      const first = this.pools.values().next().value;
      if (first) this.pools.delete(first);
    }

    listener({
      type: "status",
      connected: this.connected,
      timestampMs: Date.now(),
      message: this.connected
        ? `Watching ${this.pools.size} treasury pools on CoinGecko Analyst WebSocket`
        : "Connecting to wss://stream.coingecko.com/v1…",
    });
    for (const h of this.history.slice(0, 12).reverse()) listener(h);

    this.ensureConnected();
    if (changed && this.connected) this.sendPools();

    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(ev: PoolShockEvent) {
    if (ev.type === "shock") {
      this.history.unshift(ev);
      if (this.history.length > 40) this.history.length = 40;
    }
    for (const l of this.listeners) {
      try { l(ev); } catch { /* ignore */ }
    }
  }

  private ensureConnected() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    const key = process.env.COINGECKO_API_KEY?.trim();
    if (!key) return;
    const ws = new WebSocket(`wss://stream.coingecko.com/v1?x_cg_pro_api_key=${encodeURIComponent(key)}`);
    this.ws = ws;
    this.confirmed.clear();

    ws.on("open", () => {
      this.connected = true;
      ws.send(JSON.stringify({ command: "subscribe", identifier: JSON.stringify({ channel: "OnchainPoolStats" }) }));
      ws.send(JSON.stringify({ command: "subscribe", identifier: JSON.stringify({ channel: "OnchainTrade" }) }));
      this.emit({
        type: "status",
        connected: true,
        timestampMs: Date.now(),
        message: "Live CoinGecko WebSocket Sentinel active (OnchainPoolStats + OnchainTrade)",
      });
    });

    ws.on("message", (buf) => {
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(buf.toString()); } catch { return; }
      if (msg.type === "ping") return;
      if (msg.type === "confirm_subscription" && typeof msg.identifier === "string") {
        this.confirmed.add(msg.identifier);
        this.sendPools(msg.identifier);
        return;
      }

      if (msg.c === "G5" && typeof msg.pa === "string") {
        const m5 = (msg.m5 ?? {}) as Record<string, number>;
        const bvo = Number(m5.bvo ?? 0);
        const svo = Number(m5.svo ?? 0);
        const tot = bvo + svo;
        const sellPct = tot > 0 ? (svo / tot) * 100 : 50;
        const severity: PoolShockEvent["severity"] =
          svo > 25_000 && sellPct >= 70 ? "CRITICAL" : svo > 5_000 && sellPct >= 58 ? "WARN" : "INFO";
        this.emit({
          type: "shock",
          poolAddress: msg.pa,
          severity,
          timestampMs: Date.now(),
          buyVol5mUsd: bvo,
          sellVol5mUsd: svo,
          sellPressurePct: sellPct,
          message:
            severity === "CRITICAL"
              ? `Heavy 5m sell imbalance (${sellPct.toFixed(0)}% sell · $${Math.round(svo).toLocaleString()} outflow)`
              : `5m pool telemetry: Buy $${Math.round(bvo).toLocaleString()} vs Sell $${Math.round(svo).toLocaleString()}`,
        });
      } else if (msg.c === "G2" && typeof msg.pa === "string") {
        const vo = Number(msg.vo ?? 0);
        if (vo >= 1500) {
          const isSell = msg.ty !== "b";
          this.emit({
            type: "shock",
            poolAddress: msg.pa,
            severity: isSell && vo >= 10_000 ? "WARN" : "INFO",
            timestampMs: Number(msg.t ?? Date.now()),
            message: `Whale ${isSell ? "SELL" : "BUY"} $${Math.round(vo).toLocaleString()} @ $${Number(msg.pu ?? 0).toFixed(4)} (slot ${msg.bn})`,
          });
        }
      }
    });

    ws.on("close", () => {
      this.connected = false;
      this.ws = null;
      if (this.listeners.size > 0 && !this.reconnectTimer) {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.ensureConnected();
        }, 3000);
      }
    });
    ws.on("error", () => {});
  }

  private sendPools(targetId?: string) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const keys = Array.from(this.pools).map((p) => `solana:${p}`);
    if (keys.length === 0) return;
    for (const id of targetId ? [targetId] : Array.from(this.confirmed)) {
      this.ws.send(
        JSON.stringify({
          command: "message",
          identifier: id,
          data: JSON.stringify({ "network_id:pool_addresses": keys, action: "set_pools" }),
        })
      );
    }
  }
}

const g = globalThis as unknown as { __sgWsWatcher?: WsShockWatcher };
export const wsShockWatcher = (g.__sgWsWatcher ??= new WsShockWatcher());
