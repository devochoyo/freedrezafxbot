'use strict';
/* Sends to Telegram. The bot token is read from the environment and is never exposed to a browser. */
async function call(token, method, body, retries = 2) {
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body });
  let j = {}; try { j = await res.json(); } catch (e) {}
  if (res.status === 429 && retries > 0) {
    const wait = ((j.parameters && j.parameters.retry_after) || 3) * 1000;
    await new Promise(r => setTimeout(r, wait + 300));
    return call(token, method, body, retries - 1);
  }
  if (!res.ok || !j.ok) throw new Error(`Telegram ${method} failed: ${j.description || res.status}`);
  return j.result;
}

async function sendPhoto({ token, chatId }, png, caption) {
  const fd = new FormData();
  fd.append('chat_id', chatId);
  fd.append('caption', String(caption).slice(0, 1000));
  fd.append('photo', new Blob([png], { type: 'image/png' }), 'pattern.png');
  return call(token, 'sendPhoto', fd);
}
async function sendMessage({ token, chatId }, text) {
  const fd = new FormData();
  fd.append('chat_id', chatId); fd.append('text', String(text).slice(0, 4000));
  return call(token, 'sendMessage', fd);
}
module.exports = { sendPhoto, sendMessage };
