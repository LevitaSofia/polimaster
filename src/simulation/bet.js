// Lógica de abrir e fechar apostas simuladas.
//
// Modelo de P&L (mercado binário 0-1 USDC):
//   Entrada: compra a `entryPrice` cents (ex: 0.62 = 62¢)
//   Se ganhar: recebe 1.00 USDC por contrato → lucro = (1 - entryPrice) * contratos
//   Se perder: perde o valor apostado
//   Contratos = betAmount / entryPrice

export function openBet({ side, entryPrice, betAmount, marketSlug, endDate }) {
  const contracts = betAmount / entryPrice;

  return {
    openedAt: new Date().toISOString(),
    marketSlug,
    endDate,
    side,          // "UP" | "DOWN"
    entryPrice,    // preço pago por contrato (0..1)
    betAmount,     // USDC investidos
    contracts,     // quantidade de contratos
    status: "OPEN",
    closedAt: null,
    result: null,  // "WIN" | "LOSS"
    pnl: null,
    priceBeat: null,    // preço de referência do mercado
    finalPrice: null    // preço BTC no encerramento
  };
}

// Determina o lado vencedor do mercado com base no preço final vs preço de referência.
// Retorna "UP" se subiu, "DOWN" se caiu ou ficou igual.
export function resolveWinningSide(finalPrice, priceToBeat) {
  if (finalPrice === null || priceToBeat === null) return null;
  return finalPrice > priceToBeat ? "UP" : "DOWN";
}

// Encerra uma aposta aberta e retorna o objeto atualizado com resultado e P&L.
export function closeBet({ bet, winningSide, finalPrice, priceToBeat }) {
  if (!bet || bet.status !== "OPEN") return bet;

  const isWin = winningSide !== null && bet.side === winningSide;
  const pnl = isWin
    ? (1 - bet.entryPrice) * bet.contracts   // ganhou: recebe diferença até 1 USDC
    : -bet.betAmount;                         // perdeu: perde o que apostou

  return {
    ...bet,
    closedAt: new Date().toISOString(),
    status: "CLOSED",
    result: isWin ? "WIN" : "LOSS",
    pnl: parseFloat(pnl.toFixed(4)),
    priceBeat: priceToBeat,
    finalPrice
  };
}
