import { Connection, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import {
  SQUADS_V4_PROGRAM_ID,
  deriveSquadsV4ProposalPda,
  deriveSquadsV4TransactionPda,
  deriveSquadsV4VaultPda,
} from "./squads";

export interface SquadsOnchainInspection {
  address: string;
  accountExists: boolean;
  ownerProgram: string | null;
  lamports: number;
  solBalance: number;
  dataLength: number;
  isSquadsV4Multisig: boolean;
  decodedMultisig: {
    createKey: string;
    configAuthority: string;
    threshold: number;
    timeLockSeconds: number;
    transactionIndex: string;
    staleTransactionIndex: string;
    memberCount: number;
    membersSample: Array<{ key: string; permissionsMask: number }>;
  } | null;
  derivedVaultPda: string;
  nextTransactionIndex: string;
  nextTransactionPda: string;
  nextProposalPda: string;
  inspectedAtUtc: string;
}

/**
 * Decodes a real Squads Protocol v4 Multisig account buffer (Anchor layout):
 * [0..8)    discriminator
 * [8..40)   create_key (Pubkey)
 * [40..72)  config_authority (Pubkey)
 * [72..74)  threshold (u16 LE)
 * [74..78)  time_lock (u32 LE)
 * [78..86)  transaction_index (u64 LE)
 * [86..94)  stale_transaction_index (u64 LE)
 * [94]      rent_collector Option tag (0 = None, 1 = Some(Pubkey 32 bytes))
 * [+1]      bump (u8)
 * [+4]      members Vec len (u32 LE), each Member = Pubkey(32) + permissions(u8) = 33 bytes
 */
export const SQUADS_V4_MULTISIG_DISCRIMINATOR = Buffer.from("e07479ba44a14fec", "hex");

export function decodeSquadsV4MultisigBuffer(data: Buffer): SquadsOnchainInspection["decodedMultisig"] {
  if (data.length < 100) return null;
  if (!data.subarray(0, 8).equals(SQUADS_V4_MULTISIG_DISCRIMINATOR)) return null;
  try {
    const createKey = new PublicKey(data.subarray(8, 40)).toBase58();
    const configAuthority = new PublicKey(data.subarray(40, 72)).toBase58();
    const threshold = data.readUInt16LE(72);
    const timeLockSeconds = data.readUInt32LE(74);
    const transactionIndex = data.readBigUInt64LE(78);
    const staleTransactionIndex = data.readBigUInt64LE(86);

    let offset = 94;
    const hasRentCollector = data.readUInt8(offset);
    offset += 1;
    if (hasRentCollector === 1) {
      if (offset + 32 > data.length) return null;
      offset += 32;
    } else if (hasRentCollector !== 0) {
      return null;
    }
    // bump (u8)
    offset += 1;
    if (offset + 4 > data.length) return null;
    const memberCount = data.readUInt32LE(offset);
    offset += 4;
    if (memberCount < 1 || memberCount > 128) return null;
    if (threshold < 1 || threshold > memberCount) return null;
    if (offset + memberCount * 33 > data.length) return null;

    const membersSample: Array<{ key: string; permissionsMask: number }> = [];
    for (let i = 0; i < Math.min(memberCount, 12); i++) {
      if (offset + 33 > data.length) break;
      const key = new PublicKey(data.subarray(offset, offset + 32)).toBase58();
      const permissionsMask = data.readUInt8(offset + 32);
      membersSample.push({ key, permissionsMask });
      offset += 33;
    }

    return {
      createKey,
      configAuthority,
      threshold,
      timeLockSeconds,
      transactionIndex: transactionIndex.toString(),
      staleTransactionIndex: staleTransactionIndex.toString(),
      memberCount,
      membersSample,
    };
  } catch {
    return null;
  }
}

export async function inspectSquadsAccountOnMainnet(address: string): Promise<SquadsOnchainInspection> {
  const pubkey = new PublicKey(address.trim());
  const rpcPool = Array.from(
    new Set(
      [
        process.env.SOLANA_RPC_URL?.trim(),
        "https://solana-rpc.publicnode.com",
        "https://api.mainnet-beta.solana.com",
      ].filter((x): x is string => Boolean(x))
    )
  );
  let info: Awaited<ReturnType<Connection["getAccountInfo"]>> = null;
  let lastErr: unknown = null;
  for (const rpcUrl of rpcPool) {
    try {
      const conn = new Connection(rpcUrl, {
        commitment: "confirmed",
        disableRetryOnRateLimit: true,
      });
      info = await conn.getAccountInfo(pubkey, "confirmed");
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
    }
  }
  if (lastErr) throw lastErr;

  const ownerProgram = info ? info.owner.toBase58() : null;
  const isSquadsV4 = ownerProgram === SQUADS_V4_PROGRAM_ID.toBase58();
  const buf = info?.data ? Buffer.from(info.data) : Buffer.alloc(0);
  const decodedMultisig = isSquadsV4 ? decodeSquadsV4MultisigBuffer(buf) : null;

  const nextTxIdx = decodedMultisig ? BigInt(decodedMultisig.transactionIndex) + 1n : 1n;
  const derivedVaultPda = deriveSquadsV4VaultPda(pubkey.toBase58(), 0);
  const nextTransactionPda = deriveSquadsV4TransactionPda(pubkey.toBase58(), nextTxIdx);
  const nextProposalPda = deriveSquadsV4ProposalPda(pubkey.toBase58(), nextTxIdx);

  return {
    address: pubkey.toBase58(),
    accountExists: Boolean(info),
    ownerProgram,
    lamports: info?.lamports ?? 0,
    solBalance: Number(((info?.lamports ?? 0) / LAMPORTS_PER_SOL).toFixed(4)),
    dataLength: buf.length,
    isSquadsV4Multisig: Boolean(isSquadsV4 && decodedMultisig),
    decodedMultisig,
    derivedVaultPda,
    nextTransactionIndex: nextTxIdx.toString(),
    nextTransactionPda,
    nextProposalPda,
    inspectedAtUtc: new Date().toISOString(),
  };
}
