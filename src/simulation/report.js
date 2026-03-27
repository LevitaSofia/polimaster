// Gera o bloco de texto do painel de simulação para exibição no terminal.

const ANSI = {
  reset: "\x1b[0m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  gray: "\x1b[90m",
  white: "\x1b[97m",
  bold: "\x1b[1m",
  cyan: "\x1b[36m"
};

function colorPnl(pnl) {
  if (pnl === null || pnl === undefined) return `${ANSI.gray}-${ANSI.reset}`;
  const sign = pnl >= 0 ? "+" : "";
  const color = pnl > 0 ? ANSI.green : pnl < 0 ? ANSI.red : ANSI.gray;
  return `${color}${sign}$${pnl.toFixed(2)}${ANSI.reset}`;
}

function formatWinRate(rate) {
  if (rate === null) return `${ANSI.gray}-${ANSI.reset}`;
  return `${(rate * 100).toFixed(1)}%`;
}

// Abrevia o endereço: 0x1b37...ebec
function shortAddress(addr) {
  if (!addr || addr.length < 10) return addr || "-";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function renderSimulationPanel({ state, stats, walletBalance = null, walletAllowance = null, walletAddress = "", dailyPnl = 0, isReal = false }) {
  const { total, wins, losses, winRate, totalPnl, balance } = stats;

  const lines = [];

  // --- Carteira real ---
  const addrStr = walletAddress ? `${ANSI.cyan}${shortAddress(walletAddress)}${ANSI.reset}` : `${ANSI.gray}-${ANSI.reset}`;
  const usdcStr = (walletBalance !== null && walletBalance !== undefined)
    ? `${ANSI.bold}$${Number(walletBalance).toFixed(2)} USDC${ANSI.reset}`
    : `${ANSI.gray}carregando...${ANSI.reset}`;

  const allowStr = (walletAllowance !== null && walletAllowance !== undefined)
    ? (walletAllowance > 0 ? `${ANSI.green}OK ($${Number(walletAllowance).toFixed(0)})${ANSI.reset}` : `${ANSI.red}Pendente (0)${ANSI.reset}`)
    : `${ANSI.gray}...${ANSI.reset}`;


  lines.push(`${ANSI.white}[ CARTEIRA POLYMARKET ]${ANSI.reset}`);
  lines.push(`Endereço (Cofre): ${addrStr}`);
  lines.push(`Saldo USDC:      ${usdcStr}`);
  lines.push(`Permissão (Allow): ${allowStr}`);
  lines.push("");


  // --- Simulação vs Real ---
  const modeTitle = isReal ? `${ANSI.green}${ANSI.bold}[ EXECUÇÃO REAL POLYMARKET ]${ANSI.reset}` : `${ANSI.white}[ SIMULAÇÃO PAPER TRADING ]${ANSI.reset}`;
  lines.push(modeTitle);
  lines.push(`P&L Diário:      ${colorPnl(dailyPnl)}`);
  lines.push(`Saldo ${isReal ? "Real" : "Sim"}.:     ${ANSI.bold}$${balance.toFixed(2)}${ANSI.reset}  |  P&L Total: ${colorPnl(totalPnl)}`);

  lines.push(`Operações:      ${total}  |  ✅ ${wins}  |  ❌ ${losses}  |  Taxa: ${ANSI.yellow}${formatWinRate(winRate)}${ANSI.reset}`);

  const activeBets = Object.values(state.openBets || {});
  
  if (activeBets.length > 0) {
    lines.push(`Apostas abertas:`);
    for (const b of activeBets) {
      const sideColor = b.side === "UP" ? ANSI.green : ANSI.red;
      const endStr = b.endDate ? new Date(b.endDate).toLocaleTimeString("pt-BR") : "-";
      // Exibe: [BTC] UP @ 0.81¢ | $1.00
      lines.push(`  [${(b.marketSlug || "??").substring(0,3).toUpperCase()}] ${sideColor}${b.side}${ANSI.reset} @ ${(b.entryPrice*100).toFixed(0)}¢ | $${b.betAmount.toFixed(2)} | encerra: ${endStr}`);
    }
  } else {
    lines.push(`Aposta aberta:  ${ANSI.gray}nenhuma${ANSI.reset}`);
  }

  // Últimas 3 apostas do histórico
  if (state.history.length > 0) {
    lines.push("");
    lines.push(`${ANSI.gray}Últimas apostas:${ANSI.reset}`);
    const recent = state.history.slice(-3).reverse();
    for (const bet of recent) {
      let resultColor = ANSI.gray;
      let resultLabel = "〰️ VOID";
      if (bet.result === "WIN") {
        resultColor = ANSI.green;
        resultLabel = "✅ WIN";
      } else if (bet.result === "LOSS") {
        resultColor = ANSI.red;
        resultLabel = "❌ LOSS";
      }
      
      lines.push(
        `  ${ANSI.gray}${bet.closedAt?.slice(0, 10) ?? "?"}${ANSI.reset}` +
        `  ${bet.side.padEnd(4)}` +
        `  ${resultColor}${resultLabel.padEnd(7)}${ANSI.reset}` +
        `  ${colorPnl(bet.pnl)}`
      );
    }
  }

  return lines.join("\n");
}

