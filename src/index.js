import "dotenv/config.js";
import { CONFIG } from "./config.js";
import { startChainlinkPriceStream } from "./data/chainlinkWs.js";
import { startPolymarketChainlinkPriceStream } from "./data/polymarketLiveWs.js";
import {
  fetchMarketBySlug,
  fetchLiveEventsBySeriesId,
  flattenEventMarkets,
  pickLatestLiveMarket,
  fetchClobPrice,
  fetchOrderBook,
  summarizeOrderBook
} from "./data/polymarket.js";
import { formatNumber, formatPct, getCandleWindowTiming, sleep } from "./utils.js";
import { startBinanceTradeStream } from "./data/binanceWs.js";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { applyGlobalProxyFromEnv } from "./net/proxy.js";
import { createInitialState, computeStats, computeDailyStats } from "./simulation/state.js";
import { openBet, closeBet, resolveWinningSide } from "./simulation/bet.js";
import { loadSimulationState, saveSimulationState } from "./simulation/persist.js";
import { renderSimulationPanel } from "./simulation/report.js";
import { fetchWalletBalance } from "./data/wallet.js";
import { sendTelegram, msgApostaAberta, msgApostaFechada, msgStatus, msgBotOnline } from "./net/telegram.js";

// --- Configuração do paper trading ---
const BET_AMOUNT = Number(process.env.PAPER_BET_AMOUNT) || 1.0;
const INITIAL_BALANCE = Number(process.env.PAPER_INITIAL_BALANCE) || 10.0;
const WALLET_ADDRESS = CONFIG.wallet.funderAddress;

import { processAssetTick } from "./assetPipeline.js";
import { ACTIVE_ASSETS, ASSETS } from "./config.js";


// --- Handlers globais para depurar fechamentos inesperados ---
process.on("unhandledRejection", (reason) => {
  console.error("\n❌ UNHANDLED REJECTION:", reason);
  if (reason instanceof Error) console.error(reason.stack);
});
process.on("uncaughtException", (err) => {
  console.error("\n❌ UNCAUGHT EXCEPTION:", err);
  if (err instanceof Error) console.error(err.stack);
  process.exit(1);
});



function countVwapCrosses(closes, vwapSeries, lookback) {
  if (closes.length < lookback || vwapSeries.length < lookback) return null;
  let crosses = 0;
  for (let i = closes.length - lookback + 1; i < closes.length; i += 1) {
    const prev = closes[i - 1] - vwapSeries[i - 1];
    const cur = closes[i] - vwapSeries[i];
    if (prev === 0) continue;
    if ((prev > 0 && cur < 0) || (prev < 0 && cur > 0)) crosses += 1;
  }
  return crosses;
}

applyGlobalProxyFromEnv();

function fmtTimeLeft(mins) {
  const totalSeconds = Math.max(0, Math.floor(mins * 60));
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

const ANSI = {
  reset: "\x1b[0m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  lightRed: "\x1b[91m",
  gray: "\x1b[90m",
  white: "\x1b[97m",
  dim: "\x1b[2m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m"
};

function screenWidth() {
  const w = Number(process.stdout?.columns);
  return Number.isFinite(w) && w >= 40 ? w : 80;
}

function sepLine(ch = "─") {
  const w = screenWidth();
  return `${ANSI.white}${ch.repeat(w)}${ANSI.reset}`;
}

function renderScreen(text) {
  try {
    if (process.stdout.isTTY) {
      readline.cursorTo(process.stdout, 0, 0);
      readline.clearScreenDown(process.stdout);
    } else {
      // Se não for TTY, imprime um divisor claro
      process.stdout.write("\n" + "=".repeat(20) + " TICK " + "=".repeat(20) + "\n");
    }
    process.stdout.write(text);
  } catch (err) {
    // Falha silenciosa
  }
}


function stripAnsi(s) {
  return String(s).replace(/\x1b\[[0-9;]*m/g, "");
}

function padLabel(label, width) {
  const visible = stripAnsi(label).length;
  if (visible >= width) return label;
  return label + " ".repeat(width - visible);
}

function centerText(text, width) {
  const visible = stripAnsi(text).length;
  if (visible >= width) return text;
  const left = Math.floor((width - visible) / 2);
  const right = width - visible - left;
  return " ".repeat(left) + text + " ".repeat(right);
}

const LABEL_W = 16;
function kv(label, value) {
  const l = padLabel(String(label), LABEL_W);
  return `${l}${value}`;
}

function section(title) {
  return `${ANSI.white}${title}${ANSI.reset}`;
}

function colorPriceLine({ label, price, prevPrice, decimals = 0, prefix = "" }) {
  if (price === null || price === undefined) {
    return `${label}: ${ANSI.gray}-${ANSI.reset}`;
  }

  const p = Number(price);
  const prev = prevPrice === null || prevPrice === undefined ? null : Number(prevPrice);

  let color = ANSI.reset;
  let arrow = "";
  if (prev !== null && Number.isFinite(prev) && Number.isFinite(p) && p !== prev) {
    if (p > prev) {
      color = ANSI.green;
      arrow = " ↑";
    } else {
      color = ANSI.red;
      arrow = " ↓";
    }
  }

  const formatted = `${prefix}${formatNumber(p, decimals)}`;
  return `${label}: ${color}${formatted}${arrow}${ANSI.reset}`;
}

function formatSignedDelta(delta, base) {
  if (delta === null || base === null || base === 0) return `${ANSI.gray}-${ANSI.reset}`;
  const sign = delta > 0 ? "+" : delta < 0 ? "-" : "";
  const pct = (Math.abs(delta) / Math.abs(base)) * 100;
  return `${sign}$${Math.abs(delta).toFixed(2)}, ${sign}${pct.toFixed(2)}%`;
}

function colorByNarrative(text, narrative) {
  if (narrative === "LONG") return `${ANSI.green}${text}${ANSI.reset}`;
  if (narrative === "SHORT") return `${ANSI.red}${text}${ANSI.reset}`;
  return `${ANSI.gray}${text}${ANSI.reset}`;
}

function formatNarrativeValue(label, value, narrative) {
  return `${label}: ${colorByNarrative(value, narrative)}`;
}

function narrativeFromSign(x) {
  if (x === null || x === undefined || !Number.isFinite(Number(x)) || Number(x) === 0) return "NEUTRAL";
  return Number(x) > 0 ? "LONG" : "SHORT";
}

function narrativeFromRsi(rsi) {
  if (rsi === null || rsi === undefined || !Number.isFinite(Number(rsi))) return "NEUTRAL";
  const v = Number(rsi);
  if (v >= 55) return "LONG";
  if (v <= 45) return "SHORT";
  return "NEUTRAL";
}

function narrativeFromSlope(slope) {
  if (slope === null || slope === undefined || !Number.isFinite(Number(slope)) || Number(slope) === 0) return "NEUTRAL";
  return Number(slope) > 0 ? "LONG" : "SHORT";
}

function formatProbPct(p, digits = 0) {
  if (p === null || p === undefined || !Number.isFinite(Number(p))) return "-";
  return `${(Number(p) * 100).toFixed(digits)}%`;
}

function fmtEtTime(now = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false
    }).format(now);
  } catch {
    return "-";
  }
}

function getBtcSession(now = new Date()) {
  const h = now.getUTCHours();
  const inAsia = h >= 0 && h < 8;
  const inEurope = h >= 7 && h < 16;
  const inUs = h >= 13 && h < 22;

  if (inEurope && inUs) return "Europe/US overlap";
  if (inAsia && inEurope) return "Asia/Europe overlap";
  if (inAsia) return "Asia";
  if (inEurope) return "Europe";
  if (inUs) return "US";
  return "Off-hours";
}


const marketCaches = {};

async function resolveCurrentMarket(assetConfig) {
  if (!CONFIG.polymarket.autoSelectLatest || !assetConfig.polymarket.seriesId) return null;

  const now = Date.now();
  if (!marketCaches[assetConfig.id]) {
    marketCaches[assetConfig.id] = { market: null, fetchedAtMs: 0 };
  }
  const cache = marketCaches[assetConfig.id];

  if (cache.market && now - cache.fetchedAtMs < CONFIG.pollIntervalMs) {
    return cache.market;
  }

  try {
    const events = await fetchLiveEventsBySeriesId({ seriesId: assetConfig.polymarket.seriesId, limit: 25 });
    const markets = flattenEventMarkets(events);
    const picked = pickLatestLiveMarket(markets);
    cache.market = picked;
    cache.fetchedAtMs = now;
    return picked;
  } catch (err) {
    return null;
  }
}

async function fetchPolymarketSnapshot(assetConfig) {
  const market = await resolveCurrentMarket(assetConfig);

  if (!market) return { ok: false, reason: "market_not_found" };

  const outcomes = Array.isArray(market.outcomes) ? market.outcomes : (typeof market.outcomes === "string" ? JSON.parse(market.outcomes) : []);
  const outcomePrices = Array.isArray(market.outcomePrices)
    ? market.outcomePrices
    : (typeof market.outcomePrices === "string" ? JSON.parse(market.outcomePrices) : []);

  const clobTokenIds = Array.isArray(market.clobTokenIds)
    ? market.clobTokenIds
    : (typeof market.clobTokenIds === "string" ? JSON.parse(market.clobTokenIds) : []);

  let upTokenId = null;
  let downTokenId = null;
  for (let i = 0; i < outcomes.length; i += 1) {
    const label = String(outcomes[i]);
    const tokenId = clobTokenIds[i] ? String(clobTokenIds[i]) : null;
    if (!tokenId) continue;

    if (label.toLowerCase() === assetConfig.polymarket.upOutcomeLabel.toLowerCase()) upTokenId = tokenId;
    if (label.toLowerCase() === assetConfig.polymarket.downOutcomeLabel.toLowerCase()) downTokenId = tokenId;
  }

  const upIndex = outcomes.findIndex((x) => String(x).toLowerCase() === assetConfig.polymarket.upOutcomeLabel.toLowerCase());
  const downIndex = outcomes.findIndex((x) => String(x).toLowerCase() === assetConfig.polymarket.downOutcomeLabel.toLowerCase());

  const gammaYes = upIndex >= 0 ? Number(outcomePrices[upIndex]) : null;
  const gammaNo = downIndex >= 0 ? Number(outcomePrices[downIndex]) : null;

  if (!upTokenId || !downTokenId) {
    return {
      ok: false,
      reason: "missing_token_ids",
      market,
      outcomes,
      clobTokenIds,
      outcomePrices
    };
  }

  let upBuy = null;
  let downBuy = null;
  let upBookSummary = { bestBid: null, bestAsk: null, spread: null, bidLiquidity: null, askLiquidity: null };
  let downBookSummary = { bestBid: null, bestAsk: null, spread: null, bidLiquidity: null, askLiquidity: null };

  try {
    const [yesBuy, noBuy, upBook, downBook] = await Promise.all([
      fetchClobPrice({ tokenId: upTokenId, side: "buy" }),
      fetchClobPrice({ tokenId: downTokenId, side: "buy" }),
      fetchOrderBook({ tokenId: upTokenId }),
      fetchOrderBook({ tokenId: downTokenId })
    ]);

    upBuy = yesBuy;
    downBuy = noBuy;
    upBookSummary = summarizeOrderBook(upBook);
    downBookSummary = summarizeOrderBook(downBook);
  } catch {
    upBuy = null;
    downBuy = null;
    upBookSummary = {
      bestBid: Number(market.bestBid) || null,
      bestAsk: Number(market.bestAsk) || null,
      spread: Number(market.spread) || null,
      bidLiquidity: null,
      askLiquidity: null
    };
    downBookSummary = {
      bestBid: null,
      bestAsk: null,
      spread: Number(market.spread) || null,
      bidLiquidity: null,
      askLiquidity: null
    };
  }

  return {
    ok: true,
    market,
    tokens: { upTokenId, downTokenId },
    prices: {
      up: upBuy ?? gammaYes,
      down: downBuy ?? gammaNo
    },
    orderbook: {
      up: upBookSummary,
      down: downBookSummary
    }
  };
}

async function main() {
  const streams = {};
  const states = {};

  for (const assetId of ACTIVE_ASSETS) {
    const asset = ASSETS[assetId];
    streams[assetId] = {
      binance: startBinanceTradeStream({ symbol: asset.symbol }),
      polymarketLive: startPolymarketChainlinkPriceStream({ symbolIncludes: asset.symbol }),
      chainlink: startChainlinkPriceStream({ aggregator: asset.chainlink.aggregator })
    };
    states[assetId] = {
      prevSpotPrice: null,
      prevCurrentPrice: null,
      priceToBeatState: { slug: null, value: null, setAtMs: null },
      prevMarketSlug: null
    };
  }

  const initialState = createInitialState({ initialBalance: INITIAL_BALANCE });
  let simState = loadSimulationState(initialState);

  // Se estiver em modo REAL, começamos com saldo 0 até o primeiro fetch da carteira
  if (CONFIG.relayer.realTrading) {
    simState.balance = 0;
  }

  // Notifica no Telegram que o bot subiu
  await sendTelegram(msgBotOnline());

  let ticks = 0;


  while (true) {
    ticks += 1;
    try {
      const daily = computeDailyStats(simState);
      const isStopLossHit = daily.pnl <= -CONFIG.relayer.dailyStopLoss;
      const isTargetHit = daily.pnl >= CONFIG.relayer.dailyProfitTarget;
      const riskActive = isStopLossHit || isTargetHit;

      const walletData = await fetchWalletBalance().catch(() => null);
      const walletBalance = walletData?.balance ?? null;
      const walletAllowance = walletData?.allowance ?? null;

      
      // Sincroniza o saldo da simulação com o saldo REAL se estiver em modo real
      if (CONFIG.relayer.realTrading && walletBalance !== null) {
        if (simState.balance === 0) {
          // No primeiro fetch real, redefinimos a base para o lucro ser 0
          simState.initialBalance = walletBalance;
        }
        simState.balance = walletBalance;
      } else if (CONFIG.relayer.realTrading && walletBalance === null && ticks === 1) {
        simState.balance = 0;
      }



      const promises = ACTIVE_ASSETS.map(assetId => {
        const assetConfig = ASSETS[assetId];
        return processAssetTick({
          assetId,
          assetConfig,
          streams: streams[assetId],
          state: states[assetId],
          simState,
          walletBalance,
          walletAddress: WALLET_ADDRESS,
          betAmount: BET_AMOUNT,
          fetchPolymarketSnapshot,
          riskActive: riskActive // Nova flag de trava
        }).then(res => ({ assetId, res })).catch(err => {
          return { assetId, error: err };
        });
      });

      const tickResults = await Promise.all(promises);

      const lines = [];
      lines.push(sepLine("━"));
      lines.push(centerText(`${ANSI.white}MULTI-ASSET POLYMARKET TERMINAL${ANSI.reset}`, screenWidth()));
      lines.push(sepLine("━"));

      for (const { assetId, res, error } of tickResults) {
        if (error) {
          lines.push(`Error computing ${assetId}: ${error.message}`);
          continue;
        }

        const {
          timeLeftMin, settlementLeftMin, poly, timeAware, edge, priceToBeat,
          spotPrice, currentPrice, lastPrice, vwapNow, vwapSlope, vwapDist,
          rsiNow, rsiSlope, macd, consec, rec, volBps
        } = res;

        const timeColor = timeLeftMin >= 10 ? ANSI.green : timeLeftMin >= 5 ? ANSI.yellow : ANSI.red;
        lines.push(section(`[ ${assetId} ]`));
        
        const marketSlug = poly.ok ? (poly.market?.slug ?? "-") : "Market not found";
        lines.push(kv("Market:", marketSlug));
        lines.push(kv("Time left:", `${timeColor}${fmtTimeLeft(timeLeftMin)}${ANSI.reset}`));

        const marketUp = poly.ok ? poly.prices.up : null;
        const marketDown = poly.ok ? poly.prices.down : null;
        const polyHeaderValue = `${ANSI.green}↑ UP${ANSI.reset} ${marketUp ?? "-"}¢ | ${ANSI.red}↓ DOWN${ANSI.reset} ${marketDown ?? "-"}¢`;

        // Mostrar probabilidade calibrada do modelo
        const modelProbUp = rec.details?.probUp ?? timeAware?.adjustedUp;
        const modelProbDown = rec.details?.probDown ?? timeAware?.adjustedDown;
        const predictValue = `${ANSI.green}UP ${formatProbPct(modelProbUp, 0)}${ANSI.reset} | ${ANSI.red}DOWN ${formatProbPct(modelProbDown, 0)}${ANSI.reset}`;
        
        const currentPriceLine = colorPriceLine({ label: "PRICE", price: currentPrice, prevPrice: states[assetId].prevCurrentPrice, decimals: 2, prefix: "$" });
        const ptbDelta = (currentPrice !== null && priceToBeat !== null && Number.isFinite(currentPrice) && Number.isFinite(priceToBeat))
          ? currentPrice - priceToBeat
          : null;
        
        const ptbDeltaText = ptbDelta === null ? `${ANSI.gray}-${ANSI.reset}` : `${ptbDelta > 0 ? ANSI.green + "+" : ANSI.red + "-"}$${Math.abs(ptbDelta).toFixed(2)}${ANSI.reset}`;
        
        const zStr = rec.details?.z != null ? `z:${rec.details.z.toFixed(1)}` : "";
        const volStr = volBps != null ? `vol:${volBps.toFixed(0)}bp` : "";
        
        lines.push(kv("Model:", `${predictValue} ${zStr} ${volStr}`));
        lines.push(kv("Phase:", `${rec.phase} | ${rec.strength}`));
        lines.push(kv("Action:", `${rec.action === "ENTER" ? `${ANSI.green}${ANSI.bold}BUY ${rec.side} ← ${rec.reason}${ANSI.reset}` : `${ANSI.gray}${rec.reason}${ANSI.reset}`}`));
        lines.push(kv("Polymarket:", polyHeaderValue));
        lines.push(kv("Current:", `${currentPriceLine.split(": ")[1]} (dist: ${ptbDeltaText})`));
        const ptbDecimals = priceToBeat !== null && priceToBeat < 10 ? 4 : 2;
        lines.push(kv("PriceBeat:", `$${formatNumber(priceToBeat, ptbDecimals) || "-"}`));
        lines.push(sepLine("-"));
      }

      const simStats = computeStats(simState);
      const simPanel = renderSimulationPanel({
        state: simState,
        stats: simStats,
        walletBalance,
        walletAllowance,
        walletAddress: CONFIG.wallet.funderAddress,
        dailyPnl: daily.pnl,
        isReal: CONFIG.relayer.realTrading
      });

      if (isStopLossHit) {
        lines.push(`${ANSI.red}${ANSI.bold}🛑 STOP-LOSS DIÁRIO ATINGIDO! (${daily.pnl.toFixed(2)})${ANSI.reset}`);
      } else if (isTargetHit) {
        lines.push(`${ANSI.green}${ANSI.bold}🎯 META DIÁRIA ATINGIDA! (${daily.pnl.toFixed(2)})${ANSI.reset}`);
      }

      lines.push(simPanel);
      lines.push(sepLine("━"));
      lines.push(centerText(`${ANSI.gray}${fmtEtTime(new Date())} ET | ${getBtcSession(new Date())} | #${ticks}${ANSI.reset}`, screenWidth()));

      renderScreen(lines.join("\n") + "\n");
    } catch (err) {
      console.log("────────────────────────────");
      console.log(`Global Loop Error: ${err?.message ?? String(err)}`);
      console.log("────────────────────────────");
    }

    await sleep(CONFIG.pollIntervalMs);
  }
}

main();
