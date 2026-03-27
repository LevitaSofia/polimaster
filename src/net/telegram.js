// Módulo de notificações via Telegram.
// Usa a API HTTP do Telegram — sem dependência extra (apenas fetch nativo do Node 18+).
// Envia mensagens ao chat configurado no .env.

// Envia uma mensagem de texto (HTML) para o chat configurado.
// Falha silenciosamente para não interromper o loop principal.
export async function sendTelegram(text) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;

  try {
    const url = `https://api.telegram.org/bot${token}/sendMessage`;
    await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: "HTML",
        disable_notification: false
      }),
      signal: AbortSignal.timeout(5000)
    });
  } catch (err) {
    // falha silenciosa
  }
}

export function msgBotOnline() {
  return `🚀 <b>Sniper Bot Iniciado!</b>\nO bot está online e monitorando os ativos...`;
}


// --- Mensagens prontas ---

export function msgApostaAberta({ side, entryPrice, betAmount, marketSlug, endDate }) {
  const sideEmoji = side === "UP" ? "📈" : "📉";
  const endStr = endDate ? new Date(endDate).toLocaleTimeString("pt-BR") : "-";
  return (
    `${sideEmoji} <b>Aposta aberta</b>\n` +
    `Mercado: <code>${marketSlug}</code>\n` +
    `Lado: <b>${side}</b> @ ${(entryPrice * 100).toFixed(1)}¢\n` +
    `Valor: <b>$${betAmount.toFixed(2)}</b>\n` +
    `Encerra: ${endStr}`
  );
}

export function msgApostaFechada({ bet, walletBalance }) {
  const isWin = bet.result === "WIN";
  const emoji = isWin ? "✅" : "❌";
  const pnlSign = bet.pnl >= 0 ? "+" : "";
  return (
    `${emoji} <b>Aposta encerrada — ${bet.result}</b>\n` +
    `Mercado: <code>${bet.marketSlug}</code>\n` +
    `Lado: <b>${bet.side}</b> @ ${(bet.entryPrice * 100).toFixed(1)}¢\n` +
    `P&L: <b>${pnlSign}$${bet.pnl.toFixed(2)}</b>\n` +
    (walletBalance !== null ? `Saldo USDC real: <b>$${walletBalance.toFixed(2)}</b>\n` : "")
  );
}

export function msgStatus({ stats, walletBalance, walletAddress }) {
  const addr = walletAddress
    ? `${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}`
    : "-";
  const winRate = stats.winRate !== null ? `${(stats.winRate * 100).toFixed(1)}%` : "-";
  const pnlSign = stats.totalPnl >= 0 ? "+" : "";
  return (
    `📊 <b>Status da Simulação</b>\n` +
    `\n` +
    `👛 Carteira: <code>${addr}</code>\n` +
    (walletBalance !== null ? `💵 Saldo USDC: <b>$${walletBalance.toFixed(2)}</b>\n` : "") +
    `\n` +
    `🎯 Operações: <b>${stats.total}</b>  (✅ ${stats.wins} / ❌ ${stats.losses})\n` +
    `📈 Taxa de acerto: <b>${winRate}</b>\n` +
    `💰 P&L acumulado: <b>${pnlSign}$${stats.totalPnl.toFixed(2)}</b>\n` +
    `🏦 Saldo simulado: <b>$${stats.balance.toFixed(2)}</b>`
  );
}
