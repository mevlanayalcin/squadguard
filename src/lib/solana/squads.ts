import crypto from "node:crypto";
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import type { SwapPriceCheckResult } from "./jupiter";

// Official Squads Protocol v4 Mainnet Program ID
export const SQUADS_V4_PROGRAM_ID = new PublicKey("SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf");
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

export interface SquadsProposalDraft {
  proposalId: string;
  squadsProgramId: string;
  multisigOrVaultAddress: string;
  derivedSquadsVaultPda: string;
  createdAt: string;
  actionType: "REBALANCE_SWAP" | "HOLD_COMPLIANT" | "DEPEG_ALERT_HOLD";
  title: string;
  rationale: string;
  evidenceRootSha256: string;
  tranches: Array<{
    fromMint: string;
    fromSymbol: string;
    toMint: string;
    toSymbol: string;
    totalExcessUsd: number;
    recommendedTrancheUsd: number;
    trancheCount: number;
    maxSlippageBps: number;
    jupiterGuard: SwapPriceCheckResult | null;
  }>;
  squadsCliHint: string;
}

/**
 * Deterministic Squads v4 Vault PDA derivation: seeds = ["multisig", multisigPda, "vault", u8(vaultIndex)]
 */
export function deriveSquadsV4VaultPda(multisigAddress: string, vaultIndex = 0): string {
  const multisigKey = new PublicKey(multisigAddress);
  const [pda] = PublicKey.findProgramAddressSync(
    [
      Buffer.from("multisig"),
      multisigKey.toBuffer(),
      Buffer.from("vault"),
      Buffer.from([vaultIndex & 0xff]),
    ],
    SQUADS_V4_PROGRAM_ID
  );
  return pda.toBase58();
}


export function deriveSquadsV4TransactionPda(multisigAddress: string, txIndex = 1n): string {
  const multisigKey = new PublicKey(multisigAddress);
  const idxBuf = Buffer.alloc(8);
  idxBuf.writeBigUInt64LE(txIndex);
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("multisig"), multisigKey.toBuffer(), Buffer.from("transaction"), idxBuf],
    SQUADS_V4_PROGRAM_ID
  );
  return pda.toBase58();
}

export function deriveSquadsV4ProposalPda(multisigAddress: string, txIndex = 1n): string {
  const multisigKey = new PublicKey(multisigAddress);
  const idxBuf = Buffer.alloc(8);
  idxBuf.writeBigUInt64LE(txIndex);
  const [pda] = PublicKey.findProgramAddressSync(
    [Buffer.from("multisig"), multisigKey.toBuffer(), Buffer.from("proposal"), idxBuf],
    SQUADS_V4_PROGRAM_ID
  );
  return pda.toBase58();
}

export function computeEvidenceRootHash(receiptHashes: string[]): string {
  return crypto
    .createHash("sha256")
    .update(receiptHashes.join("|"))
    .digest("hex")
    .slice(0, 24);
}

export async function buildProposalAttestationTx(params: {
  payerAddress: string;
  vaultAddress: string;
  proposalId: string;
  evidenceRootSha256: string;
  actionType: string;
  groundedScorePct: number;
}): Promise<{ transactionBase64: string; memoText: string; blockhash: string }> {
  const rpcUrl = process.env.SOLANA_RPC_URL?.trim() || "https://api.mainnet-beta.solana.com";
  const conn = new Connection(rpcUrl, "confirmed");
  const payer = new PublicKey(params.payerAddress);
  const { blockhash } = await conn.getLatestBlockhash("confirmed");

  const memoText = `SquadGuard|prop=${params.proposalId}|vault=${params.vaultAddress.slice(0, 12)}|act=${params.actionType}|grounded=${params.groundedScorePct}%|sha=${params.evidenceRootSha256}|src=coingecko+jupiter`;

  const tx = new Transaction({ feePayer: payer, recentBlockhash: blockhash }).add(
    new TransactionInstruction({
      keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
      programId: MEMO_PROGRAM_ID,
      data: Buffer.from(memoText, "utf8"),
    })
  );

  return {
    transactionBase64: tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString("base64"),
    memoText,
    blockhash,
  };
}
