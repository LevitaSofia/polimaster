// Modelo de Probabilidade Calibrado v4 — "Sabedoria e Lucro"
// 
// MELHORIAS V4:
// 1. Drift Dinâmico: Ajuste do peso do drift baseado na volatilidade.
// 2. Filtro de TA Integrado: O TA Score agora atua como um multiplicador de confiança.
// 3. Janela de Execução Otimizada: Foco nos últimos 120 segundos para reduzir risco de reversão.
// 4. Critério de Kelly Conservador: Dimensionamento de aposta sugerido para preservação de capital.

import { clamp } from "../utils.js";

/**
 * Estima a volatilidade recente em basis points por minuto.
 */
export function estimateVolatility(closes, lookback = 30) {
  if (!Array.isArray(closes) || closes.length < lookback + 1) {
    return 10;
  }

  const recent = closes.slice(-lookback - 1);
  let sumSqReturns = 0;
  let count = 0;

  for (let i = 1; i < recent.length; i++) {
    const ret = (recent[i] - recent[i - 1]) / recent[i - 1];
    sumSqReturns += ret * ret;
    count++;
  }

  const stdPerMin = Math.sqrt(sumSqReturns / count) * 10000;
  return Math.max(stdPerMin, 3);
}

/**
 * Estima o drift (momentum) recente em bps por minuto.
 */
export function estimateDrift(closes, lookback = 5) {
  if (!Array.isArray(closes) || closes.length < lookback + 1) {
    return 0;
  }

  const recent = closes.slice(-lookback - 1);
  let sumReturns = 0;
  let count = 0;

  for (let i = 1; i < recent.length; i++) {
    const ret = (recent[i] - recent[i - 1]) / recent[i - 1];
    sumReturns += ret;
    count++;
  }

  return (sumReturns / count) * 10000;
}

/**
 * Aproximação de sigmoid que imita a CDF da normal (Φ).
 */
function normalCdfApprox(z) {
  return 1 / (1 + Math.exp(-z * 1.7));
}

/**
 * Calcula a probabilidade calibrada de UP com drift e confirmação de TA.
 */
export function computePriceProbability({ currentPrice, priceToBeat, timeLeftMin, volBps, driftBps = 0, taScore = 0.5 }) {
  if (
    currentPrice === null || currentPrice === undefined ||
    priceToBeat === null || priceToBeat === undefined ||
    timeLeftMin === null || timeLeftMin === undefined ||
    !Number.isFinite(currentPrice) || !Number.isFinite(priceToBeat) ||
    priceToBeat === 0
  ) {
    return { probUp: 0.5, probDown: 0.5, z: 0, confidence: "NONE", distBps: 0 };
  }

  const distBps = ((currentPrice - priceToBeat) / priceToBeat) * 10000;
  const tMin = Math.max(timeLeftMin, 0.05);

  // DRIFT: Reduzimos o peso do drift se a volatilidade for muito alta (sinal ruidoso)
  const driftWeight = clamp(1 - (volBps / 50), 0.3, 0.8);
  const driftContribution = driftBps * tMin * driftWeight;

  const expectedFinalDistBps = distBps + driftContribution;
  const expectedMoveBps = volBps * Math.sqrt(tMin);

  let z = expectedMoveBps > 0 ? expectedFinalDistBps / expectedMoveBps : 0;

  // INTEGRAÇÃO TA: Se o TA Score (0 a 1) confirma a direção do Z-score, aumentamos a confiança.
  // Se o TA Score contradiz, reduzimos o Z-score (penalidade de divergência).
  const taBias = (taScore - 0.5) * 2; // -1 a +1
  if ((z > 0 && taBias > 0) || (z < 0 && taBias < 0)) {
    z += taBias * 0.5; // Reforço suave
  } else {
    z *= 0.7; // Penalidade por divergência técnica
  }

  const probUp = clamp(normalCdfApprox(z), 0.01, 0.99);
  const probDown = 1 - probUp;

  const absZ = Math.abs(z);
  let confidence;
  if (absZ >= 3.0) confidence = "EXTREME";
  else if (absZ >= 2.0) confidence = "HIGH";
  else if (absZ >= 1.0) confidence = "MEDIUM";
  else confidence = "LOW";

  return { probUp, probDown, z, distBps, driftBps, driftContribution, expectedFinalDistBps, expectedMoveBps, confidence };
}

/**
 * Calcula o edge e EV com foco em preservação de capital.
 */
export function computeEdgeVsMarket({ modelProb, marketPrice }) {
  if (modelProb === null || marketPrice === null || marketPrice <= 0 || marketPrice >= 1) {
    return { edge: 0, ev: 0, viable: false };
  }

  const edge = modelProb - marketPrice;
  const ev = modelProb * (1 - marketPrice) - (1 - modelProb) * marketPrice;
  
  // Critério de Kelly fracionário (10% do Kelly teórico) para evitar quebras
  const b = (1 - marketPrice) / marketPrice;
  const rawKelly = (b * modelProb - (1 - modelProb)) / b;
  const suggestedFraction = clamp(rawKelly * 0.1, 0, 0.05); 

  return {
    edge,
    ev,
    suggestedFraction,
    viable: edge > 0.02 && ev > 0.01 // Exigimos pelo menos 2% de edge e 1% de EV
  };
}

/**
 * Decision Engine v4: "Sabedoria e Lucro"
 */
export function decideEntry({
  currentPrice,
  priceToBeat,
  timeLeftMin,
  volBps,
  driftBps = 0,
  marketUpPrice,
  marketDownPrice,
  taScore = 0.5
}) {
  const prob = computePriceProbability({ currentPrice, priceToBeat, timeLeftMin, volBps, driftBps, taScore });

  const bestSide = prob.probUp >= prob.probDown ? "UP" : "DOWN";
  const bestProb = bestSide === "UP" ? prob.probUp : prob.probDown;
  const bestMarketPrice = bestSide === "UP" ? marketUpPrice : marketDownPrice;

  const baseDetails = { ...prob, bestMarketPrice, bestSide, bestProb, taScore };

  if (currentPrice === null || priceToBeat === null) {
    return { action: "NO_TRADE", side: null, reason: "Sem Dados Preço", details: baseDetails };
  }

  // 1. Janela de Entrada: Reduzida para 2.0 minutos (evita reversões de longo prazo)
  if (timeLeftMin === null || timeLeftMin > 2.0) {
    return { action: "NO_TRADE", side: null, reason: `Aguarde (${timeLeftMin?.toFixed(1)}m)`, details: baseDetails };
  }
  
  // 2. Bloqueio de fim de mercado: Não entrar nos últimos 15 segundos (spread alto/baixa liquidez)
  if (timeLeftMin < 0.25) {
    return { action: "NO_TRADE", side: null, reason: "Fim de Mercado", details: baseDetails };
  }

  if (bestMarketPrice === null || bestMarketPrice > 0.92) { // Reduzido de 95¢ para 92¢ para melhor R:R
    return { action: "NO_TRADE", side: null, reason: `Preço Alto (${(bestMarketPrice * 100).toFixed(0)}¢)`, details: baseDetails };
  }

  // 3. Probabilidade Mínima: Elevada para 75% para garantir "Sabedoria"
  if (bestProb < 0.75) {
    return { action: "NO_TRADE", side: null, reason: `Prob Baixa (${(bestProb * 100).toFixed(0)}%)`, details: baseDetails };
  }

  const edgeCalc = computeEdgeVsMarket({ modelProb: bestProb, marketPrice: bestMarketPrice });

  // 4. Exigência de Viabilidade (Edge > 2% e EV > 1%)
  if (!edgeCalc.viable) {
    return { action: "NO_TRADE", side: null, reason: "Edge Insuficiente", details: { ...baseDetails, ...edgeCalc } };
  }

  // ✅ ENTRADA CONFIRMADA
  return {
    action: "ENTER",
    side: bestSide,
    reason: `SABEDORIA: P=${(bestProb * 100).toFixed(0)}% EV=${(edgeCalc.ev * 100).toFixed(1)}¢`,
    details: { ...baseDetails, ...edgeCalc }
  };
}
