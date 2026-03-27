// Busca o saldo USDC da carteira na rede Polygon.
// Usa ethers.js (já é dependência do projeto) e o RPC configurado.
// Não precisa de API key — é uma leitura pública da blockchain.

import { ethers } from "ethers";
import { CONFIG } from "../config.js";

const USDC_BRIDGED = "0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174";
const USDC_NATIVE = "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359";
const USDC_DECIMALS = 6;

const BALANCE_ABI = [
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)"
];
const iface = new ethers.Interface(BALANCE_ABI);

const POLYMARKET_EXCHANGE = "0x4bFb359781E83F0C5229606869a8E73f8FEEf796".toLowerCase(); // Proxy/Exchange address on Polygon

let cached = { balance: null, allowance: null, fetchedAtMs: 0 };
const CACHE_MS = 10_000;


export async function fetchWalletBalance(address) {
  const addr = address || CONFIG.wallet.funderAddress;
  if (!addr) return null;
  const now = Date.now();
  if (cached.balance !== null && (now - cached.fetchedAtMs) < CACHE_MS) {
    return { balance: cached.balance, allowance: cached.allowance };
  }

  const rpcs = [
    "https://polygon-bor-rpc.publicnode.com",
    "https://polygon.llamarpc.com",
    "https://poly-mainnet.gateway.pokt.network/v1/lb/627a34931a7243003a35ac51",
    "https://1rpc.io/matic"
  ];
  
  const balanceData = iface.encodeFunctionData("balanceOf", [addr]);
  const allowanceData = iface.encodeFunctionData("allowance", [addr, POLYMARKET_EXCHANGE]);

  for (const rpc of rpcs) {
    try {
      // Usamos chamadas individuais para não deixar um 401 travar tudo
      const b1Raw = await jsonRpcCall(rpc, USDC_BRIDGED, balanceData);
      const b2Raw = await jsonRpcCall(rpc, USDC_NATIVE, balanceData);
      const allowRaw = await jsonRpcCall(rpc, USDC_NATIVE, allowanceData);
      
      const b1 = Number(iface.decodeFunctionResult("balanceOf", b1Raw)[0]);
      const b2 = Number(iface.decodeFunctionResult("balanceOf", b2Raw)[0]);
      const allow = Number(iface.decodeFunctionResult("allowance", allowRaw)[0]);
      
      const totalBalance = (b1 + b2) / 10**6;
      const totalAllowance = allow / 10**6;

      // Se obtivemos pelo menos um valor hex válido
      if (b1Raw?.startsWith("0x") || b2Raw?.startsWith("0x")) {
        cached = { balance: totalBalance, allowance: totalAllowance, fetchedAtMs: now };
        return { balance: totalBalance, allowance: totalAllowance };
      }
    } catch { continue; }
  }

  return { balance: cached.balance, allowance: cached.allowance };
}

async function jsonRpcCall(rpc, to, data) {
  const res = await fetch(rpc, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to, data }, "latest"]
    }),
    signal: AbortSignal.timeout(3000)
  });

  if (!res.ok) throw new Error("RPC error");
  const json = await res.json();
  if (json.error) throw new Error(json.error.message);
  return json.result;
}
