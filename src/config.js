// --- Configuração Global ---
export const CONFIG = {
  binanceBaseUrl: "https://api.binance.com",
  gammaBaseUrl: "https://gamma-api.polymarket.com",
  clobBaseUrl: "https://clob.polymarket.com",

  pollIntervalMs: 1_000,
  candleWindowMinutes: 15, // Alvo: velas de 15m para o motor principal ou 5m (ajustado externamente)

  vwapSlopeLookbackMinutes: 5,
  rsiPeriod: 14,
  rsiMaPeriod: 14,

  macdFast: 12,
  macdSlow: 26,
  macdSignal: 9,

  polymarket: {
    autoSelectLatest: (process.env.POLYMARKET_AUTO_SELECT_LATEST || "true").toLowerCase() === "true",
    liveDataWsUrl: process.env.POLYMARKET_LIVE_WS_URL || "wss://ws-live-data.polymarket.com"
  },

  chainlink: {
    polygonRpcUrls: (process.env.POLYGON_RPC_URLS || "").split(",").map((s) => s.trim()).filter(Boolean),
    polygonRpcUrl: process.env.POLYGON_RPC_URL || "https://polygon-rpc.com",
    polygonWssUrls: (process.env.POLYGON_WSS_URLS || "").split(",").map((s) => s.trim()).filter(Boolean),
    polygonWssUrl: process.env.POLYGON_WSS_URL || ""
  },

  wallet: {
    address: process.env.WALLET_ADDRESS || "",
    funderAddress: process.env.PROXY_ADDRESS || process.env.WALLET_ADDRESS || "",
    apiKey: process.env.POLYMARKET_API_KEY || ""
  },
  
  relayer: {
    apiKey: process.env.RELAYER_API_KEY || "",
    apiAddress: process.env.RELAYER_API_KEY_ADDRESS || "",
    realTrading: (process.env.REAL_TRADING || "false").toLowerCase() === "true",
    dailyStopLoss: Number(process.env.DAILY_STOP_LOSS) || 10.0,
    dailyProfitTarget: Number(process.env.DAILY_PROFIT_TARGET) || 50.0
  }
};

// --- Configuração de Ativos (Multi-Cripto) ---
export const ASSETS = {
  BTC: {
    id: "BTC",
    symbol: "BTCUSDT",
    polymarket: {
      seriesId: process.env.POLYMARKET_SERIES_ID || "10684",
      seriesSlug: process.env.POLYMARKET_SERIES_SLUG || "btc-updown-5m",
      upOutcomeLabel: process.env.POLYMARKET_UP_LABEL || "Up",
      downOutcomeLabel: process.env.POLYMARKET_DOWN_LABEL || "Down"
    },
    chainlink: {
      aggregator: process.env.CHAINLINK_BTC_USD_AGGREGATOR || "0xc907E116054Ad103354f2D350FD2514433D57F6f" // BTC/USD na Polygon
    }
  },
  ETH: {
    id: "ETH",
    symbol: "ETHUSDT",
    polymarket: {
      seriesId: process.env.POLYMARKET_ETH_SERIES_ID || "",
      seriesSlug: process.env.POLYMARKET_ETH_SERIES_SLUG || "eth-updown-5m", // Placeholder/Depende do env
      upOutcomeLabel: "Up",
      downOutcomeLabel: "Down"
    },
    chainlink: {
      aggregator: process.env.CHAINLINK_ETH_USD_AGGREGATOR || "0xF9680D99D6C9589e2a93a78A04A279e509205945" // ETH/USD na Polygon
    }
  },
  SOL: {
    id: "SOL",
    symbol: "SOLUSDT",
    polymarket: {
      seriesId: process.env.POLYMARKET_SOL_SERIES_ID || "",
      seriesSlug: process.env.POLYMARKET_SOL_SERIES_SLUG || "sol-updown-5m",
      upOutcomeLabel: "Up",
      downOutcomeLabel: "Down"
    },
    chainlink: {
      aggregator: process.env.CHAINLINK_SOL_USD_AGGREGATOR || "" // SOL/USD não disponível na Polygon — usa Binance como fallback
    }
  },
  XRP: {
    id: "XRP",
    symbol: "XRPUSDT",
    polymarket: {
      seriesId: process.env.POLYMARKET_XRP_SERIES_ID || "",
      seriesSlug: process.env.POLYMARKET_XRP_SERIES_SLUG || "xrp-up-or-down-5m",
      upOutcomeLabel: "Up",
      downOutcomeLabel: "Down"
    },
    chainlink: {
      aggregator: process.env.CHAINLINK_XRP_USD_AGGREGATOR || "" // XRP/USD não disponível na Polygon — usa Binance como fallback
    }
  }
};

// Lista de ativos ativos a serem processados no loop. Ex: process.env.ACTIVE_ASSETS="BTC,ETH"
const activeStr = process.env.ACTIVE_ASSETS || "BTC";
export const ACTIVE_ASSETS = activeStr.split(",").map(a => a.trim().toUpperCase()).filter(a => ASSETS[a]);


