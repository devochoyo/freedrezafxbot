'use strict';
const up = s => String(s).toUpperCase();

/* the note: explains the structure behind the pattern in plain words */
function noteFor({ cand, struct, htf, tf, from, digits }) {
  const f = p => p.toFixed(digits), bear = cand.bias === 'bearish';
  const key = bear ? cand.upper.p2 : cand.lower.p2;
  const keyName = bear ? 'resistance' : 'support';
  const parts = [];
  if (struct.choch && struct.choch.dir === struct.state && struct.state !== 'ranging') {
    parts.push(`There was a change of character (${struct.state} CHoCH) on the ${htf} timeframe${struct.choch.level ? ', breaking ' + f(struct.choch.level) : ''}, which turned structure ${struct.state}.`);
  } else if (struct.state !== 'ranging') {
    parts.push(`${htf} structure is ${struct.state} (${bear ? 'lower highs and lower lows' : 'higher highs and higher lows'}).`);
  } else {
    parts.push(`${htf} structure is ranging, so this setup needs extra caution.`);
  }
  parts.push(`The ${cand.pattern} formed after an impulsive move ${bear ? 'down' : 'up'}, with price pulling ${bear ? 'up' : 'down'} into key ${keyName} near ${f(key)}.`);
  if (from && from !== tf) parts.push(`Spotted on ${from} and refined on ${tf} for a cleaner view.`);
  return parts.join(' ');
}

function caption({ symbol, tf, cand, struct, trend, htf, from, digits }) {
  return [
    `💹 PAIR: ${symbol}`,
    `📈 STRUCTURE: ${up(struct.state)}`,
    `📉 CURRENT TREND: ${up(trend)}`,
    `✅ PATTERN: ${up(cand.pattern)}`,
    `⏰ TIMEFRAME: ${tf}`,
    `👌 NOTE: ${noteFor({ cand, struct, htf, tf, from, digits })}`
  ].join('\n');
}

function breakoutCaption({ symbol, tf, cand, struct, dir, price, digits }) {
  const f = p => p.toFixed(digits), withTrend = dir === cand.dir;
  const where = dir > 0 ? 'above the upper' : 'below the lower';
  return [
    withTrend ? '🚀 BREAKOUT' : '⚠️ BREAKOUT AGAINST THE PATTERN',
    `💹 PAIR: ${symbol}`,
    `📈 STRUCTURE: ${up(struct.state)}`,
    `✅ PATTERN: ${up(cand.pattern)}`,
    `⏰ TIMEFRAME: ${tf}`,
    `👌 NOTE: A candle closed ${where} boundary at ${f(price)}. ` + (withTrend
      ? `That is a breakout in the direction of the prior impulse (${cand.bias}).`
      : `That is against the direction of the prior impulse, so the continuation setup may have failed.`)
  ].join('\n');
}
module.exports = { caption, breakoutCaption, noteFor };
