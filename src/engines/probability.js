import { clamp } from "../utils.js";

export function scoreDirection(inputs) {
  const {
    price,
    vwap,
    vwapSlope,
    rsi,
    rsiSlope,
    macd,
    heikenColor,
    heikenCount,
    failedVwapReclaim
  } = inputs;

  // Inércia de base: ajustada para 3 para permitir que o consenso chegue a 80%+
  let up = 3;
  let down = 3;
  
  const vwapDist = (price !== null && vwap !== null) ? (price - vwap) / vwap : 0;
  const threshold = 0.0003; // 0.03%

  if (price !== null && vwap !== null) {
    if (vwapDist > threshold) up += 3;
    else if (vwapDist < -threshold) down += 3;
    else { up += 0.5; down += 0.5; }
  }

  if (vwapSlope !== null) {
    if (vwapSlope > 0) up += 2;
    if (vwapSlope < 0) down += 2;
  }

  if (rsi !== null && rsiSlope !== null) {
    // Filtro de Exaustão (RSI): Evita topo/fundo esticado
    if (rsi > 80) up -= 5;
    if (rsi < 20) down -= 5;

    if (rsi > 55 && rsiSlope > 0) up += 2;
    if (rsi < 45 && rsiSlope < 0) down += 2;
  }

  if (macd?.hist !== null && macd?.histDelta !== null) {
    const expandingGreen = macd.hist > 0 && macd.histDelta > 0;
    const expandingRed = macd.hist < 0 && macd.histDelta < 0;
    if (expandingGreen) up += 2;
    if (expandingRed) down += 2;

    if (macd.macd > 0) up += 1;
    if (macd.macd < 0) down += 1;
  }

  if (heikenColor) {
    if (heikenColor === "green" && heikenCount >= 2) up += 1;
    if (heikenColor === "red" && heikenCount >= 2) down += 1;
  }

  if (failedVwapReclaim === true) down += 3;

  const rawUp = up / (up + down);
  return { upScore: up, downScore: down, rawUp };
}

export function applyTimeAwareness(rawUp, remainingMinutes, windowMinutes) {
  // Removido penalidade artificial de tempo para permitir entradas reais do Sniper baseadas apenas no placar da Análise Técnica
  const timeDecay = 1.0;
  const adjustedUp = clamp(rawUp, 0, 1);
  return { timeDecay, adjustedUp, adjustedDown: 1 - adjustedUp };
}
