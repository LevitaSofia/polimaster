import { fetchKlines, fetchLastPrice } from "./data/binance.js";
import { fetchChainlinkPrice } from "./data/chainlink.js";
import { computeSessionVwap, computeVwapSeries } from "./indicators/vwap.js";
import { computeRsi, sma, slopeLast } from "./indicators/rsi.js";
import { computeMacd } from "./indicators/macd.js";
import { computeHeikenAshi, countConsecutive } from "./indicators/heikenAshi.js";
import { detectRegime } from "./engines/regime.js";
import { scoreDirection, applyTimeAwareness } from "./engines/probability.js";
import { computeEdge, decide } from "./engines/edge.js";
import { estimateVolatility, estimateDrift, decideEntry } from "./engines/priceModel.js";
import { appendCsvRow, formatNumber, formatPct, getCandleWindowTiming } from "./utils.js";
import { renderSimulationPanel } from "./simulation/report.js";
import { computeStats } from "./simulation/state.js";
import { openBet, closeBet, resolveWinningSide } from "./simulation/bet.js";
import { saveSimulationState } from "./simulation/persist.js";
import { sendTelegram, msgApostaAberta, msgApostaFechada, msgStatus } from "./net/telegram.js";
import { priceToBeatFromPolymarketMarket, placeRelayerOrder } from "./data/polymarket.js";
import { CONFIG } from "./config.js";
import fs from "node:fs";
import path from "node:path";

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

export async function processAssetTick({
  assetId,
  assetConfig,
  streams,
  state,
  simState,
  walletBalance,
  walletAddress,
  betAmount,
  fetchPolymarketSnapshot,
  riskActive
}) {
  const timing = getCandleWindowTiming(CONFIG.candleWindowMinutes);

  const wsTick = streams.binance.getLast();
  const wsPrice = wsTick?.price ?? null;

  const polymarketWsTick = streams.polymarketLive.getLast();
  const polymarketWsPrice = polymarketWsTick?.price ?? null;

  const chainlinkWsTick = streams.chainlink.getLast();
  const chainlinkWsPrice = chainlinkWsTick?.price ?? null;

  const chainlinkPromise = polymarketWsPrice !== null
    ? Promise.resolve({ price: polymarketWsPrice, updatedAt: polymarketWsTick?.updatedAt ?? null, source: "polymarket_ws" })
    : chainlinkWsPrice !== null
      ? Promise.resolve({ price: chainlinkWsPrice, updatedAt: chainlinkWsTick?.updatedAt ?? null, source: "chainlink_ws" })
      : fetchChainlinkPrice(assetConfig.chainlink.aggregator);

  const [klines1m, klines5m, lastPrice, chainlink, poly] = await Promise.all([
    fetchKlines({ symbol: assetConfig.symbol, interval: "1m", limit: 240 }),
    fetchKlines({ symbol: assetConfig.symbol, interval: "5m", limit: 200 }),
    fetchLastPrice(assetConfig.symbol),
    chainlinkPromise,
    fetchPolymarketSnapshot(assetConfig)
  ]);

  const settlementMs = poly.ok && poly.market?.endDate ? new Date(poly.market.endDate).getTime() : null;
  const settlementLeftMin = settlementMs ? (settlementMs - Date.now()) / 60_000 : null;

  const timeLeftMin = settlementLeftMin ?? timing.remainingMinutes;

  const candles = klines1m;
  const closes = candles.map((c) => c.close);

  const vwap = computeSessionVwap(candles);
  const vwapSeries = computeVwapSeries(candles);
  const vwapNow = vwapSeries[vwapSeries.length - 1];

  const lookback = CONFIG.vwapSlopeLookbackMinutes;
  const vwapSlope = vwapSeries.length >= lookback ? (vwapNow - vwapSeries[vwapSeries.length - lookback]) / lookback : null;
  const vwapDist = vwapNow ? (lastPrice - vwapNow) / vwapNow : null;

  const rsiNow = computeRsi(closes, CONFIG.rsiPeriod);
  const rsiSeries = [];
  for (let i = 0; i < closes.length; i += 1) {
    const sub = closes.slice(0, i + 1);
    const r = computeRsi(sub, CONFIG.rsiPeriod);
    if (r !== null) rsiSeries.push(r);
  }
  const rsiMa = sma(rsiSeries, CONFIG.rsiMaPeriod);
  const rsiSlope = slopeLast(rsiSeries, 3);

  const macd = computeMacd(closes, CONFIG.macdFast, CONFIG.macdSlow, CONFIG.macdSignal);

  const ha = computeHeikenAshi(candles);
  const consec = countConsecutive(ha);

  const vwapCrossCount = countVwapCrosses(closes, vwapSeries, 20);
  const volumeRecent = candles.slice(-20).reduce((a, c) => a + c.volume, 0);
  const volumeAvg = candles.slice(-120).reduce((a, c) => a + c.volume, 0) / 6;

  const failedVwapReclaim = vwapNow !== null && vwapSeries.length >= 3
    ? closes[closes.length - 1] < vwapNow && closes[closes.length - 2] > vwapSeries[vwapSeries.length - 2]
    : false;

  const regimeInfo = detectRegime({
    price: lastPrice,
    vwap: vwapNow,
    vwapSlope,
    vwapCrossCount,
    volumeRecent,
    volumeAvg
  });

  const scored = scoreDirection({
    price: lastPrice,
    vwap: vwapNow,
    vwapSlope,
    rsi: rsiNow,
    rsiSlope,
    macd,
    heikenColor: consec.color,
    heikenCount: consec.count,
    failedVwapReclaim
  });

  const timeAware = applyTimeAwareness(scored.rawUp, timeLeftMin, CONFIG.candleWindowMinutes);

  const marketUp = poly.ok ? poly.prices.up : null;
  const marketDown = poly.ok ? poly.prices.down : null;
  const edge = computeEdge({ modelUp: timeAware.adjustedUp, modelDown: timeAware.adjustedDown, marketYes: marketUp, marketNo: marketDown });

  // === Preparar dados de preço para o modelo ===
  const spotPrice = wsPrice ?? lastPrice;
  const currentPrice = chainlink?.price ?? spotPrice;
  const currentMarketSlug = poly.ok ? String(poly.market?.slug ?? "") : "";
  const marketEndDate = poly.ok ? poly.market?.endDate ?? null : null;
  const marketStartMs = poly.ok && poly.market?.eventStartTime ? new Date(poly.market.eventStartTime).getTime() : null;
  const parsedPriceBeat = poly.ok && poly.market ? priceToBeatFromPolymarketMarket(poly.market) : null;

  if (currentMarketSlug && state.priceToBeatState.slug !== currentMarketSlug) {
    state.priceToBeatState = { slug: currentMarketSlug, value: null, setAtMs: null };
  }
  if (state.priceToBeatState.slug && state.priceToBeatState.value === null && parsedPriceBeat !== null) {
    state.priceToBeatState = { slug: state.priceToBeatState.slug, value: parsedPriceBeat, setAtMs: Date.now() };
  }
  if (state.priceToBeatState.slug && state.priceToBeatState.value === null && currentPrice !== null) {
    const nowMs = Date.now();
    const okToLatch = marketStartMs === null ? true : nowMs >= marketStartMs;
    if (okToLatch) {
      state.priceToBeatState = { slug: state.priceToBeatState.slug, value: Number(currentPrice), setAtMs: nowMs };
    }
  }
  const priceToBeat = state.priceToBeatState.slug === currentMarketSlug ? state.priceToBeatState.value : null;

  // === ESTRATÉGIA V2: Modelo de Preço Calibrado ===
  const volBps = estimateVolatility(closes, 30);
  const driftBps = estimateDrift(closes, 5); // Estimativa de tendência recente (5 min)

  let rec;
  if (riskActive) {
    rec = { action: "NO_TRADE", side: null, phase: "RISK STOPPED", strength: "-", reason: "Risk Limit Hit", details: null };
  } else if (!poly.ok) {
    rec = { action: "NO_TRADE", side: null, phase: "WAITING", strength: "-", reason: "Mkt Data Err", details: null };
  } else {
    const decision = decideEntry({
      currentPrice,
      priceToBeat,
      timeLeftMin,
      volBps,
      driftBps,
      marketUpPrice: marketUp,
      marketDownPrice: marketDown,
      taScore: scored.rawUp // TA como confirmação secundária
    });

    const inWindow = timeLeftMin !== null && timeLeftMin <= 1.5;
    rec = {
      action: decision.action,
      side: decision.side,
      phase: inWindow ? "LAST 90s" : "WAITING",
      strength: decision.details?.confidence ?? "-",
      reason: decision.reason,
      details: decision.details
    };
  }

  const signal = rec.action === "ENTER" ? `BUY ${rec.side}` : "NO TRADE";

  const entryPrice = rec.side === "UP" ? marketUp : (rec.side === "DOWN" ? marketDown : null);

  const myOpenBet = simState.openBets[assetId] || null;

  // 0) Detecta aposta órfã de uma sessão anterior (bot reiniciado tarde demais)
  if (myOpenBet && state.prevMarketSlug === null && currentMarketSlug && myOpenBet.marketSlug && myOpenBet.marketSlug !== currentMarketSlug) {
      simState.balance += myOpenBet.betAmount; // Reembolsa
      
      const voided = {
        ...myOpenBet,
        status: "VOIDED",
        closedAt: new Date().toISOString(),
        result: "VOID_STALE_MARKET",
        pnl: 0,
        finalPrice: null
      };

      simState.history.push(voided);
      delete simState.openBets[assetId];
      saveSimulationState(simState);
      const stats = computeStats(simState);
      sendTelegram(`⚠️ Aposta órfã de ${assetId} reembolsada (Mercado já encerrou enquanto o bot estava desligado).`);
      sendTelegram(msgStatus({ stats, walletBalance, walletAddress }));
  }

  const activeBet = simState.openBets[assetId] || null;

  // 1) Detecta troca de mercado em tempo real: encerra aposta aberta se o slug mudou
  if (activeBet && state.prevMarketSlug && currentMarketSlug && currentMarketSlug !== state.prevMarketSlug) {
    const winningSide = resolveWinningSide(currentPrice, activeBet.priceBeat ?? priceToBeat);
    if (winningSide !== null) {
      const closed = closeBet({
        bet: activeBet,
        winningSide,
        finalPrice: currentPrice,
        priceToBeat: activeBet.priceBeat ?? priceToBeat
      });
      simState.balance += closed.pnl;
      simState.history.push(closed);
      delete simState.openBets[assetId];
      saveSimulationState(simState);
      const stats = computeStats(simState);
      sendTelegram(msgApostaFechada({ bet: closed, walletBalance }));
      sendTelegram(msgStatus({ stats, walletBalance, walletAddress }));
    }
  }

  // 2) Atualiza o priceBeat na aposta aberta caso ainda não esteja definido
  if (activeBet && activeBet.priceBeat === null && priceToBeat !== null) {
    simState.openBets[assetId] = { ...activeBet, priceBeat: priceToBeat };
  }

  // 3) Verifica se o mercado atual encerrou (timeLeftMin <= 0) com aposta aberta
  if (simState.openBets[assetId] && timeLeftMin <= 0) {
    const latestOpenBet = simState.openBets[assetId];
    const winningSide = resolveWinningSide(currentPrice, latestOpenBet.priceBeat ?? priceToBeat);
    if (winningSide !== null) {
      const closed = closeBet({
        bet: latestOpenBet,
        winningSide,
        finalPrice: currentPrice,
        priceToBeat: latestOpenBet.priceBeat ?? priceToBeat
      });
      simState.balance += closed.pnl;
      simState.history.push(closed);
      delete simState.openBets[assetId];
      saveSimulationState(simState);
      const stats = computeStats(simState);
      sendTelegram(msgApostaFechada({ bet: closed, walletBalance }));
      sendTelegram(msgStatus({ stats, walletBalance, walletAddress }));
    }
  }

  // 4) Abre nova aposta se houver sinal, não tiver aposta aberta e tiver preço válido
  if (
    rec.action === "ENTER" &&
    !simState.openBets[assetId] &&
    entryPrice !== null &&
    entryPrice > 0 &&
    entryPrice < 1 &&
    simState.balance >= betAmount
  ) {
    // Se REAL_TRADING estiver ON, envia para o relayer
    if (CONFIG.relayer.realTrading) {
      const tokenId = rec.side === "UP" ? poly.tokens.upTokenId : poly.tokens.downTokenId;
      if (tokenId) {
        try {
          const size = betAmount / entryPrice; // Contratos
          await placeRelayerOrder({
            tokenId,
            side: "BUY",
            price: entryPrice,
            size: size
          });
          sendTelegram(`🚀 [REAL ORDER] ${assetId}: Comprou ${rec.side} no Relayer.`);
        } catch (err) {
          sendTelegram(`❌ [REAL ORDER ERROR] ${assetId}: ${err.message}`);
          throw new Error(`Real order failed: ${err.message}`);
        }
      }
    }

    simState.openBets[assetId] = openBet({
      side: rec.side,
      entryPrice,
      betAmount: betAmount,
      marketSlug: currentMarketSlug,
      endDate: marketEndDate
    });
    if (priceToBeat !== null) {
      simState.openBets[assetId] = { ...simState.openBets[assetId], priceBeat: priceToBeat };
    }
    // Incluir flag de real se for o caso
    if (CONFIG.relayer.realTrading) {
      simState.openBets[assetId].isReal = true;
    }

    saveSimulationState(simState);
    sendTelegram(msgApostaAberta(simState.openBets[assetId]));

  }

  state.prevMarketSlug = currentMarketSlug;

  state.prevSpotPrice = spotPrice ?? state.prevSpotPrice;
  state.prevCurrentPrice = currentPrice ?? state.prevCurrentPrice;

  // Append Telemetry
  const probUp = rec.details?.probUp ?? timeAware.adjustedUp;
  const probDown = rec.details?.probDown ?? timeAware.adjustedDown;
  const edgeVal = rec.details?.edge ?? 0;
  const header = [
    "timestamp", "asset", "time_left_min", "regime", "signal",
    "prob_up", "prob_down", "mkt_up", "mkt_down", "edge", "vol_bps",
    "dist_bps", "z_score", "confidence", "recommendation"
  ];
  appendCsvRow("./logs/signals.csv", header, [
    new Date().toISOString(),
    assetId,
    timeLeftMin.toFixed(3),
    regimeInfo.regime,
    signal,
    probUp?.toFixed?.(4) ?? "",
    probDown?.toFixed?.(4) ?? "",
    marketUp,
    marketDown,
    edgeVal?.toFixed?.(4) ?? "",
    volBps?.toFixed?.(1) ?? "",
    rec.details?.distBps?.toFixed?.(1) ?? "",
    rec.details?.z?.toFixed?.(2) ?? "",
    rec.details?.confidence ?? "",
    rec.action === "ENTER" ? `${rec.side}:${rec.strength}:${rec.reason}` : "NO_TRADE"
  ]);

  return {
    klines1m, lastPrice, spotPrice, currentPrice, poly, timing, timeLeftMin, settlementLeftMin,
    vwapNow, vwapDist, vwapSlope, rsiNow, rsiSlope, macd, consec,
    timeAware, edge, rec, priceToBeat, volBps
  };
}
