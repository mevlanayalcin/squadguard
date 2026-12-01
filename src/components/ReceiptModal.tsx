"use client";
import React from "react";
import { X, ExternalLink, Fingerprint } from "lucide-react";
import type { ToolCallReceipt } from "@/lib/coingecko/client";

export function ReceiptModal({
  receipt,
  onClose,
}: {
  receipt: ToolCallReceipt | null;
  onClose: () => void;
}) {
  if (!receipt) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg sg-card p-4 space-y-3 border-teal-500/40">
        <div className="flex items-center justify-between border-b border-[#1d2d28] pb-2.5">
          <div className="flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-teal-400" />
            <span className="font-mono-num text-sm font-bold text-teal-200">{receipt.receiptId}</span>
            <span className="text-xs text-slate-400">{receipt.toolName}</span>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 text-xs font-mono-num">
          <div className="flex justify-between">
            <span className="text-slate-500">Provider</span>
            <span className="uppercase text-teal-300 font-semibold">{receipt.provider}</span>
          </div>
          <div className="flex justify-between gap-4">
            <span className="text-slate-500 shrink-0">Endpoint</span>
            <span className="text-slate-200 text-right break-all">{receipt.endpoint}</span>
          </div>
          {receipt.params && (
            <div className="flex justify-between gap-4">
              <span className="text-slate-500 shrink-0">Params</span>
              <span className="text-slate-400 text-right break-all">{receipt.params}</span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="text-slate-500">HTTP / Latency</span>
            <span className="text-emerald-400">
              {receipt.status} · {receipt.cacheHit ? "CACHE" : `${receipt.latencyMs}ms`}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Raw Payload SHA-256</span>
            <span className="text-amber-300">{receipt.payloadSha256}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Indexed Grounded Facts</span>
            <span className="text-slate-200">{receipt.factsCount} numeric pointers</span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-500">Timestamp (UTC)</span>
            <span className="text-slate-400">{receipt.timestamp}</span>
          </div>
        </div>

        <div className="pt-2 border-t border-[#1d2d28] flex items-center justify-between text-xs">
          <span className="text-slate-500">Verified Server-Side Proxy · Key Isolated</span>
          <a
            href={receipt.docsUrl}
            target="_blank"
            rel="noreferrer"
            className="text-teal-400 hover:text-teal-300 inline-flex items-center gap-1 font-mono-num"
          >
            API Reference <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </div>
  );
}
