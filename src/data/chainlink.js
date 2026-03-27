import { ethers } from "ethers";
import { CONFIG } from "../config.js";

const AGGREGATOR_ABI = [
  "function latestRoundData() view returns (uint80 roundId,int256 answer,uint256 startedAt,uint256 updatedAt,uint80 answeredInRound)",
  "function decimals() view returns (uint8)"
];

const iface = new ethers.Interface(AGGREGATOR_ABI);

let preferredRpcUrl = null;

const caches = {}; // aggregator -> { decimals, result, fetchedAt }
const MIN_FETCH_INTERVAL_MS = 3_000;
const RPC_TIMEOUT_MS = 1_500;

function getRpcCandidates() {
  const fromList = Array.isArray(CONFIG.chainlink.polygonRpcUrls) ? CONFIG.chainlink.polygonRpcUrls : [];
  const single = CONFIG.chainlink.polygonRpcUrl ? [CONFIG.chainlink.polygonRpcUrl] : [];
  const defaults = [
    "https://polygon-bor-rpc.publicnode.com",
    "https://polygon.llamarpc.com",
    "https://poly-mainnet.gateway.pokt.network/v1/lb/627a34931a7243003a35ac51",
    "https://1rpc.io/matic",
    "https://polygon.meowrpc.com"
  ];

  const all = [...fromList, ...single, ...defaults].map((s) => String(s).trim()).filter(Boolean);
  return Array.from(new Set(all));
}

function getOrderedRpcs() {
  const rpcs = getRpcCandidates();
  const pref = preferredRpcUrl;
  if (pref && rpcs.includes(pref)) {
    return [pref, ...rpcs.filter((x) => x !== pref)];
  }
  return rpcs;
}

async function jsonRpcRequest(rpcUrl, method, params) {
  const payload = { jsonrpc: "2.0", id: 1, method, params };

  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(RPC_TIMEOUT_MS)
  });

  if (!res.ok) {
    throw new Error(`rpc_http_${res.status}`);
  }

  const data = await res.json();
  if (data.error) {
    throw new Error(`rpc_error_${data.error.code}`);
  }
  return data.result;
}

async function ethCall(rpcUrl, to, data) {
  return await jsonRpcRequest(rpcUrl, "eth_call", [{ to, data }, "latest"]);
}

async function fetchDecimals(rpcUrl, aggregator) {
  const data = iface.encodeFunctionData("decimals", []);
  const result = await ethCall(rpcUrl, aggregator, data);
  const [dec] = iface.decodeFunctionResult("decimals", result);
  return Number(dec);
}

async function fetchLatestRoundData(rpcUrl, aggregator) {
  const data = iface.encodeFunctionData("latestRoundData", []);
  const result = await ethCall(rpcUrl, aggregator, data);
  const decoded = iface.decodeFunctionResult("latestRoundData", result);
  return {
    answer: decoded[1],
    updatedAt: decoded[3]
  };
}

export async function fetchChainlinkPrice(aggregator) {
  if (!aggregator) {
    return { price: null, updatedAt: null, source: "missing_config" };
  }

  const now = Date.now();
  if (!caches[aggregator]) {
    caches[aggregator] = { decimals: null, result: { price: null, updatedAt: null, source: "chainlink" }, fetchedAtMs: 0 };
  }
  const cache = caches[aggregator];

  if (cache.fetchedAtMs && now - cache.fetchedAtMs < MIN_FETCH_INTERVAL_MS) {
    return cache.result;
  }

  const rpcs = getOrderedRpcs();
  if (rpcs.length === 0) return { price: null, updatedAt: null, source: "missing_config" };

  for (const rpc of rpcs) {
    preferredRpcUrl = rpc;
    try {
      if (cache.decimals === null) {
        cache.decimals = await fetchDecimals(rpc, aggregator);
      }

      const round = await fetchLatestRoundData(rpc, aggregator);
      const answer = Number(round.answer);
      const scale = 10 ** Number(cache.decimals);
      const price = answer / scale;

      cache.result = {
        price,
        updatedAt: Number(round.updatedAt) * 1000,
        source: "chainlink"
      };
      cache.fetchedAtMs = now;
      preferredRpcUrl = rpc;
      return cache.result;
    } catch {
      cache.decimals = null;
      continue;
    }
  }

  return cache.result;
}
