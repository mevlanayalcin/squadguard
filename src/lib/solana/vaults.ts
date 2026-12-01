export interface MonitoredVault {
  id: string;
  label: string;
  address: string;
  description: string;
  type: "MIXED_RWA" | "DAO_TREASURY" | "CONCENTRATED";
}

export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const SOL_MINT = "So11111111111111111111111111111111111111112";

export const VERIFIED_SOLANA_VAULTS: MonitoredVault[] = [
  {
    id: "mixed-rwa-vault",
    label: "Hybrid Crypto + xStocks Vault ($3.98M)",
    address: "4GQeEya6ZTwvXre4Br6ZfDyfe2WQMkcDz2QbkJZazVqS",
    description: "Holds USDC, SOL, Broadcom xStock (AVGOx), and long-tail AI tokens",
    type: "MIXED_RWA",
  },
  {
    id: "btc-sol-treasury",
    label: "BTC / SOL / USDC Treasury ($13.5M)",
    address: "2AQdpHJ2JpcEgPiATUXjQxA8QmafFegfQwSLWSprPicm",
    description: "cbBTC (~35.5%), USDC, SOL, JitoSOL, WIF — tests concentration drift policy",
    type: "DAO_TREASURY",
  },
  {
    id: "concentrated-vault",
    label: "Over-Concentrated Multisig ($187.8M)",
    address: "5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9",
    description: "98.7% single-asset concentration — triggers immediate Squads v4 rebalance draft",
    type: "CONCENTRATED",
  },
];
