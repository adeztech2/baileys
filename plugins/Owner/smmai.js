// .smmai — AI-style SMM assistant (ADEZGAINS). Only Arnold's numbers.
//   .smmai balance
//   .smmai cheapest tiktok followers
//   .smmai order 1000 tiktok followers https://tiktok.com/@you
//   .smmai confirm   (required before any spend)
//   .smmai status <orderId> | .smmai orders | .smmai cancel
import { sendInteractive } from '../../lib/sendInteractive.js';
import { legacyCard } from '../../lib/brand.js';
import {
  adezgainsConfigured, boostBalance, boostServices, boostOrder,
  boostStatus, boostOrders, fmtKsh,
} from '../../lib/adezgains.js';

const ALLOWED = new Set([
  '254111783552',
  '254184273466',
  '2541186262049',
  '254107349826',
  '254101579396',
]);
const pending = new Map(); // senderDigits -> {service,qty,link,charge,at}
const digits = (s) => String(s || '').replace(/\D/g, '');

async function senderDigits(client, m) {
  const ids = [m.sender, m.key?.participant, m.participant, m.chat].filter(Boolean);
  for (const id of ids) {
    if (String(id).endsWith('@s.whatsapp.net')) return digits(String(id).split('@')[0].split(':')[0]);
  }
  for (const id of ids) {
    if (String(id).endsWith('@lid')) {
      try {
        const lm = client?.signalRepository?.lidMapping;
        const pn = lm?.getPNForLID ? await lm.getPNForLID(id) : null;
        if (pn) return digits(String(pn).split('@')[0].split(':')[0]);
      } catch {}
    }
  }
  return digits(String(m.sender || '').split('@')[0].split(':')[0]);
}

function parseQty(t) {
  const m = String(t).toLowerCase().match(/(\d+(?:\.\d+)?)\s*(k|m)?\b/);
  if (!m) return 0;
  let n = Number(m[1]);
  if (m[2] === 'k') n *= 1000;
  if (m[2] === 'm') n *= 1000000;
  return Math.trunc(n);
}

const STOP = new Set(['order','buy','get','me','please','cheapest','cheap','best','for','the','a','an','i','want','need','smmai','confirm','service','services','price','prices','how','much','is','to','my','on','in','with','and','of']);
function keywords(t) {
  return String(t).toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/).filter(w => w && !STOP.has(w) && !/^\d+$/.test(w));
}

function rankServices(list, words, qty) {
  return list
    .map(s => {
      const hay = `${s.name} ${s.category || ''}`.toLowerCase();
      const score = words.reduce((a, w) => a + (hay.includes(w) ? 1 : 0), 0);
      const okQty = !qty || (qty >= Number(s.min || 1) && qty <= Number(s.max || Infinity));
      return { s, score, okQty };
    })
    .filter(x => x.score > 0 && x.okQty)
    .sort((a, b) => b.score - a.score || Number(a.s.coinsPer1000 || 1e18) - Number(b.s.coinsPer1000 || 1e18))
    .map(x => x.s);
}

export default {
  name: 'smmai',
  aliases: [],
  description: 'ADEZ AI SMM assistant: balance, services, order with confirm (restricted numbers)',
  run: async (context) => {
    const { client, m, text, prefix } = context;
    const p = prefix || '.';
    const react = (e) => client.sendMessage(m.chat, { react: { text: e, key: m.reactKey } }).catch(() => {});
    const reply = (body) => sendInteractive(client, m, legacyCard('', body));

    const who = await senderDigits(client, m);
    if (!ALLOWED.has(who)) {
      await react('❌');
      return reply('❌ .smmai is restricted.');
    }

    const raw = String(text || '').trim();
    const low = raw.toLowerCase();
    const help = [
      '*ADEZ AI — SMM Assistant*',
      `${p}smmai balance`,
      `${p}smmai cheapest tiktok followers`,
      `${p}smmai order 1000 tiktok followers https://tiktok.com/@you`,
      `${p}smmai confirm — place the order shown`,
      `${p}smmai status <orderId>`,
      `${p}smmai orders`,
    ].join('\n');
    if (!raw || low === 'help') return reply(help);

    if (low === 'cancel') {
      pending.delete(who);
      await react('✅');
      return reply('✅ Cancelled. No order placed.');
    }

    if (!adezgainsConfigured()) {
      await react('❌');
      return reply('❌ ADEZGAINS_API_KEY is not set on the bot host. Copy your key from ADEZGAINS > API page, set env ADEZGAINS_API_KEY, then redeploy.');
    }

    await react('⌛');
    try {
      if (low === 'confirm' || low === 'yes') {
        const job = pending.get(who);
        if (!job || Date.now() - job.at > 5 * 60 * 1000) {
          pending.delete(who);
          await react('❌');
          return reply(`❌ Nothing to confirm (or it expired). Start again:\n${p}smmai order 1000 tiktok followers <link>`);
        }
        pending.delete(who);
        const o = await boostOrder(job.service.id, job.qty, job.link);
        const id = o.displayId || o.orderNo || o._id || o.id || '';
        const isPending = o.pendingProvider || o.status === 'pending';
        await react('✅');
        return reply([
          `✅ Order created${id ? ` — #${id}` : ''}`,
          `${job.service.name}`,
          `Qty: ${o.quantity ?? job.qty} · Charge: ${fmtKsh(o.coins)}`,
          `Status: ${isPending ? 'Pending — will start automatically, or cancel + refund after 20 minutes' : (o.status || 'processing')}`,
          id ? `Check: ${p}smmai status ${id}` : '',
        ].filter(Boolean).join('\n'));
      }

      if (/\bbalance\b|\bwallet\b/.test(low)) {
        const b = await boostBalance();
        await react('✅');
        return reply(`*ADEZGAINS Balance*\nKSh ${Number(b.balanceKsh ?? b.balance ?? 0).toFixed(2)}${b.balanceUsd !== undefined ? `  ($${Number(b.balanceUsd).toFixed(2)})` : ''}`);
      }

      const statusM = low.match(/\bstatus\s+#?(\S+)/) || low.match(/\bcheck\s+#?(\S+)/);
      if (statusM) {
        const o = await boostStatus(statusM[1]);
        await react('✅');
        return reply([
          `*Order #${o.displayId || o.orderNo || statusM[1]}*`,
          o.serviceName ? `${o.serviceName}` : '',
          `Status: ${o.status || 'unknown'}`,
          o.quantity !== undefined ? `Qty: ${o.quantity}${o.remains !== null && o.remains !== undefined ? ` · remains ${o.remains}` : ''}` : '',
          o.coins !== undefined ? `Charge: ${fmtKsh(o.coins)}${o.refunded ? ' (refunded)' : ''}` : '',
        ].filter(Boolean).join('\n'));
      }

      if (/\borders\b|\bhistory\b/.test(low) && !/\border\b.*https?:/.test(low)) {
        const list = await boostOrders();
        const arr = Array.isArray(list) ? list : (list.orders || []);
        await react('✅');
        if (!arr.length) return reply('No orders yet.');
        return reply(arr.slice(0, 10).map(o =>
          `#${o.displayId || o.orderNo || o._id || ''} ${o.serviceName || ''}\n${o.status || ''} · qty ${o.quantity ?? ''} · ${fmtKsh(o.coins)}`).join('\n\n'));
      }

      const link = (raw.match(/https?:\/\/\S+/i) || [])[0] || '';
      const qty = parseQty(raw.replace(/https?:\/\/\S+/gi, ' '));
      const words = keywords(raw);
      const all = await boostServices('');
      const ranked = rankServices(all, words, link ? qty : 0);

      if (link) {
        if (!qty) {
          await react('❌');
          return reply(`❌ Tell me quantity too. Example:\n${p}smmai order 1000 tiktok followers ${link}`);
        }
        if (!ranked.length) {
          await react('❌');
          return reply(`❌ No service matches "${words.join(' ')}" for qty ${qty}. Try: ${p}smmai cheapest tiktok followers`);
        }
        const s = ranked[0];
        const charge = Math.round(Number(s.coinsPer1000 || 0) * qty / 1000);
        pending.set(who, { service: s, qty, link, charge, at: Date.now() });
        await react('✅');
        return reply([
          '*Confirm order?*',
          `${s.name}`,
          `Service ID: ${s.id} · ${fmtKsh(s.coinsPer1000)}/1000`,
          `Qty: ${qty} · Charge: ${fmtKsh(charge)}`,
          `Link: ${link}`,
          '',
          `Reply ${p}smmai confirm to place it, or ${p}smmai cancel.`,
          'Expires in 5 minutes. Nothing charged yet.',
        ].join('\n'));
      }

      if (!ranked.length) {
        await react('❌');
        return reply(`❌ No services found for "${words.join(' ') || raw}". Try: ${p}smmai cheapest tiktok followers`);
      }
      await react('✅');
      const lines = ranked.slice(0, 10).map(s =>
        `*${s.id}* ${s.name}\n${fmtKsh(s.coinsPer1000)}/1000 · min ${s.min} · max ${s.max}`);
      return reply(`${lines.join('\n\n')}\n\nOrder: ${p}smmai order 1000 ${words.join(' ')} <link>`);
    } catch (e) {
      await react('❌');
      return reply(`❌ ${e.message || 'ADEZGAINS error. Try again.'}`);
    }
  },
};
