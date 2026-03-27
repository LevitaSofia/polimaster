// Salva e carrega o estado da simulação em ./logs/simulation.json
// Simples e legível — sem banco de dados, sem dependências externas.

import fs from "node:fs";
import path from "node:path";

const FILE_PATH = "./logs/simulation.json";

export function loadSimulationState(fallback) {
  try {
    if (!fs.existsSync(FILE_PATH)) return fallback;
    const raw = fs.readFileSync(FILE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    // Garante que os campos obrigatórios existem
    return {
      balance: parsed.balance ?? fallback.balance,
      openBets: parsed.openBets ?? fallback.openBets ?? {},
      history: Array.isArray(parsed.history) ? parsed.history : []
    };
  } catch {
    return fallback;
  }
}

export function saveSimulationState(state) {
  try {
    fs.mkdirSync(path.dirname(FILE_PATH), { recursive: true });
    fs.writeFileSync(FILE_PATH, JSON.stringify(state, null, 2), "utf8");
  } catch {
    // falha silenciosa — a simulação continua em memória
  }
}
