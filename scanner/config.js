'use strict';
/* All settings come from environment variables (Render > Environment). Nothing secret lives in the code. */
const env = (k, d = '') => (process.env[k] ?? d).toString().trim();
const num = (k, d) => { const v = parseFloat(env(k)); return Number.isFinite(v) ? v : d; };
const list = (k, d) => (env(k) || d).split(',').map(s => s.trim()).filter(Boolean);

const TF_SECONDS = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '8h': 28800, '1D': 86400 };

module.exports = {
  TELEGRAM_BOT_TOKEN: env('TELEGRAM_BOT_TOKEN'),
  TELEGRAM_CHAT_ID: env('TELEGRAM_CHAT_ID'),
  FIREBASE_SERVICE_ACCOUNT: env('FIREBASE_SERVICE_ACCOUNT'),          // service-account JSON (plain or base64)
  FIREBASE_PROJECT_ID: env('FIREBASE_PROJECT_ID'),                    // or these three separate values
  FIREBASE_CLIENT_EMAIL: env('FIREBASE_CLIENT_EMAIL'),
  FIREBASE_PRIVATE_KEY: env('FIREBASE_PRIVATE_KEY'),
  ALERTS_COLLECTION: env('ALERTS_COLLECTION', 'patternAlerts'),
  DERIV_APP_ID: env('DERIV_APP_ID', '1089'),
  DERIV_WS: env('DERIV_WS'),
  SYMBOLS: list('SCAN_SYMBOLS', 'EURUSD,GBPUSD,USDJPY,AUDUSD,USDCAD,USDCHF,NZDUSD,EURGBP,EURJPY,GBPJPY,AUDJPY,XAUUSD,BTCUSD'),
  TFS: list('SCAN_TFS', '4h,2h,1h,30m,15m,5m').filter(t => TF_SECONDS[t]),
  INTERVAL_MIN: num('SCAN_INTERVAL_MIN', 5),
  MIN_SCORE: num('MIN_SCORE', 0.65),          // lowest pattern quality that may be sent
  CLEAR_SCORE: num('CLEAR_SCORE', 0.78),      // below this the scanner drops to a lower timeframe to look for a cleaner view
  COOLDOWN_HOURS: num('COOLDOWN_HOURS', 6),   // one alert per pair and direction in this time
  ALERT_LIFETIME_HOURS: num('ALERT_LIFETIME_HOURS', 72),
  DRY_RUN: env('DRY_RUN') === '1',            // 1 = never send; save the images to ./out instead
  ADMIN_KEY: env('ADMIN_KEY'),
  // Chart sync goes ONLY to the account(s) named here (your sign-in email, or Firebase user id). Nothing named = no chart sync.
  APP_EMAIL: list('APP_EMAIL', '').map(e => e.toLowerCase()),
  APP_UID: list('APP_UID', ''),
  SYNC_DRAWINGS: env('SYNC_DRAWINGS') !== '0',
  PORT: num('PORT', 10000),
  TF_SECONDS,
  // which bigger timeframe gives the STRUCTURE for a pattern timeframe
  HTF: { '5m': '1h', '15m': '4h', '30m': '4h', '1h': '4h', '2h': '1D', '4h': '1D', '1D': '1D' },
  // where to look for a cleaner view of the same pattern
  LOWER: { '4h': ['1h', '15m'], '2h': ['30m', '15m'], '1h': ['15m', '5m'], '30m': ['5m'], '15m': ['5m'], '5m': [] }
};
