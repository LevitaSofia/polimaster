// Gerencia o estado da simulação em memória.
// Carregado uma vez ao iniciar, atualizado a cada aposta aberta ou fechada.

export function createInitialState({ initialBalance }) {
  return {
    balance: initialBalance,
    openBets: {},        // aposta em aberto por ativo (ex: { BTC: {...}, ETH: {...} })
    history: []          // apostas encerradas
  };
}

export function computeStats(state) {
  const { history, balance } = state;
  const resolved = history.filter((b) => b.result === "WIN" || b.result === "LOSS");
  const total = resolved.length;
  const wins = resolved.filter((b) => b.result === "WIN").length;
  const losses = resolved.filter((b) => b.result === "LOSS").length;
  const voided = history.length - total;
  const winRate = total > 0 ? wins / total : null;
  const totalPnl = history.reduce((acc, b) => acc + (b.pnl ?? 0), 0);

  return { total, wins, losses, voided, winRate, totalPnl, balance };
}

export function computeDailyStats(state) {
  const today = new Date().toISOString().slice(0, 10);
  const dailyHistory = state.history.filter(b => b.closedAt && b.closedAt.startsWith(today));
  const resolved = dailyHistory.filter(b => b.result === "WIN" || b.result === "LOSS");
  
  const total = resolved.length;
  const wins = resolved.filter(b => b.result === "WIN").length;
  const losses = resolved.filter(b => b.result === "LOSS").length;
  const pnl = dailyHistory.reduce((acc, b) => acc + (b.pnl ?? 0), 0);

  return { total, wins, losses, pnl };
}
