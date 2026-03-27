import { openBet } from "./simulation/bet.js";

// Simulando o estado aos 01:15 do fim
let timeLeftMin = 1.25; 
let marketUp = 0.85;
let marketDown = 0.15;

console.log("=== INICIANDO TESTE DO CRONÔMETRO SNIPER ===");

function checkSniper() {
  const sniperActive = timeLeftMin !== null && timeLeftMin < 1.0;
  let sniperAction = "NO_TRADE";
  let sniperSide = null;

  if (sniperActive && marketUp !== null && marketDown !== null) {
     if (marketUp >= 0.80 && marketDown < 0.80) {
        sniperAction = "ENTER";
        sniperSide = "UP";
     } else if (marketDown >= 0.80 && marketUp < 0.80) {
        sniperAction = "ENTER";
        sniperSide = "DOWN";
     }
  }

  const phase = sniperActive ? "LAST MINUTE" : "WAITING";
  console.log(`⏱ Tempo: ${(timeLeftMin * 60).toFixed(0)}s restantes | UP: ${marketUp}¢ | DOWN: ${marketDown}¢`);
  
  if (sniperAction === "ENTER") {
     console.log(`🎯 GATILHO ACIONADO! -> ENTER ${sniperSide} (${phase})`);
  } else {
     console.log(`⏳ STATUS: NO TRADE (${phase})`);
  }
  console.log("-------------------------------------------------");
}

// Simulando os tiques descendo de 1.25 minutos para 0.5 minutos
checkSniper();
timeLeftMin = 1.05;
checkSniper();
timeLeftMin = 0.95; // Faltam 57 segundos!
checkSniper();
timeLeftMin = 0.50; // Faltam 30 segundos!
checkSniper();
