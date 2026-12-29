// .smmai — ADEZGAINS client support AI on WhatsApp (all users).
// Clients: ask questions, prices/services, how to order/top up, order help.
//   .smmai how do I order?
//   .smmai cheapest tiktok followers
//   .smmai how much is 1000 instagram followers?
//   .smmai my order is pending
// Clients can NOT see the ADEZGAINS balance or place/spend on orders here —
// they order on the site with their own account/balance.
// Owner numbers only (full access, spends the ADEZGAINS_API_KEY balance):
//   .smmai balance | .smmai orders | .smmai status <orderId>
//   .smmai order 1000 tiktok followers https://tiktok.com/@you
//   .smmai confirm   (required before any spend) | .smmai cancel
//   .smmai on | .smmai off   owner toggle for client support (default ON;
//                            also .on smmai / .off smmai). Owner access stays.
import { sendInteractive } from '../../lib/sendInteractive.js';
import { legacyCard } from '../../lib/brand.js';
import { getSettings, updateSetting } from '../../database/config.js';
import {
  adezgainsConfigured, boostBalance, boostServices, boostOrder,
  boostStatus, boostOrders, fmtKsh,
} from '../../lib/adezgains.js';

const OWNER_NUMBERS = new Set([
  '254111783552',
  '254184273466',
  '2541186262049',
  '254107349826',
  '254101579396',
]);
const SITE = 'https://adezhost.indevs.in';
const HUMAN = '+254111783552';
const pending = new Map(); // owner senderDigits -> {service,qty,link,charge,at}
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

const STOP = new Set(['order','buy','get','me','please','cheapest','cheap','best','for','the','a','an','i','want','need','smmai','confirm','service','services','price','prices','how','much','is','to','my','on','in','with','and','of','do','does','can','you','what','are','your']);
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

// Client support answers (same facts as the ADEZGAINS site AI).
// Returns a reply string, or null when the question is a service/price search.
function supportAnswer(low, p) {
  if (/^(hi|hello|hey|niaje|sasa|habari|mambo)\b/.test(low)) {
    return `Hello! Welcome to *ADEZGAINS* support.\nAsk me about services, prices, ordering, M-Pesa top-up or your order.\nExample: ${p}smmai cheapest tiktok followers`;
  }
  if (/\b(human|admin|agent|support|contact|call|whatsapp|talk to)\b/.test(low) && !/tiktok|instagram|facebook|youtube|followers|likes|views/.test(low)) {
    return `For human support, message/call *${HUMAN}* on WhatsApp.\nSend your ADEZGAINS username and order ID (if any) so we help you fast.`;
  }
  if (/(deducted|not credited|not updated|paid but|money.*gone|stk.*(fail|not|no)|no prompt)/.test(low)) {
    return `If M-Pesa deducted but your balance did not update:\n1. Wait 2-3 minutes and refresh Add Funds.\n2. Send your M-Pesa transaction code + username to human support ${HUMAN}.\nDo not pay again until we confirm.`;
  }
  if (/\b(top ?up|deposit|add funds|mpesa|m-pesa|pay|payment|stk)\b/.test(low) && !/followers|likes|views|subscribers/.test(low)) {
    return `*Add funds (M-Pesa STK)*\n1. Login: ${SITE}/pay\n2. Enter amount — minimum *KSh 50* (default 50).\n3. Enter your M-Pesa number, tap Pay, enter PIN on your phone.\nBalance credits automatically after confirmation.`;
  }
  if (/\b(refund|refill|cancel|drop|dropped|partial)\b/.test(low)) {
    return `*Refund / refill*\n- Partial or canceled orders are refunded to your ADEZGAINS balance for the undelivered part.\n- If a service has refill and numbers drop within the refill period, open the order in My Orders and tap Refill (or send the order ID to ${HUMAN}).\n- Completed orders cannot be canceled.`;
  }
  if (/\b(pending|not started|slow|stuck|in progress|processing|how long|when.*start|delay)\b/.test(low)) {
    return `*Order pending / slow?*\nOrders normally start within minutes. Pending means it is queued with the provider — it will start automatically.\nIf it stays pending over 20 minutes it is canceled and refunded to your balance automatically.\nCheck it anytime: ${SITE}/orders/all`;
  }
  if (/\b(discount|tier|silver|gold|vip)\b/.test(low)) {
    return `*Discount tiers* (automatic, based on total spent)\nMember 0% · Silver 3% from KSh 4,999 · Gold 5% from KSh 19,999 · VIP 8% from KSh 49,999.\nDiscount is applied automatically when you order.`;
  }
  if (/\b(bonus|referral|refer|affiliate|earn)\b/.test(low)) {
    return `*Bonus 12%*\nShare your referral link from ${SITE}/profile/referrals — you earn *12%* of every deposit your referrals make, paid to your balance.`;
  }
  if (/\b(api|developer|reseller)\b/.test(low)) {
    return `*ADEZGAINS API*\nLogin, open ${SITE}/developer for your API key, API URL and method examples (services, create order, status, balance, refill, cancel).\nKeep your API key private — it spends your balance.`;
  }
  if (/\b(login|log in|sign ?up|register|account|password|forgot)\b/.test(low)) {
    return `*Account*\nCreate/login here: ${SITE}/login — email/username + password.\nNew accounts get a KSh 4.17 signup bonus. Forgot password? Message human support ${HUMAN}.`;
  }
  if (/\bcoupon|promo|code\b/.test(low) && !/transaction/.test(low)) {
    return `Coupons are redeemed on the site after login (Coupon page). If a code fails, check expiry/minimum spend, or ask human support ${HUMAN}.`;
  }
  if (/\bmass|bulk|many orders\b/.test(low)) {
    return `*Mass order*\nLogin and open ${SITE}/order/multi/simple to add several services/links in one go, then create the order.`;
  }
  if (/\b(private|public|link format|correct link|username or link)\b/.test(low)) {
    return `Make sure your account/post is *public* before ordering, and paste the full correct link (not a shortened/private one). Private accounts cannot receive followers/likes/views.`;
  }
  if (/(how (do|to|can) (i|we)? ?order|how to buy|place (an )?order|ordering|new order|start.*order)/.test(low)) {
    return `*How to order*\n1. Login: ${SITE}/order\n2. Choose platform → category → service.\n3. Enter quantity + your public link, check the price.\n4. Tap Create order.\nNo balance yet? Add funds first (M-Pesa, from KSh 50): ${SITE}/pay\nAsk me prices here: ${p}smmai cheapest tiktok followers`;
  }
  return null;
}

export default {
  name: 'smmai',
  aliases: [],
  description: 'ADEZGAINS client support AI for all users; owner numbers full SMM access',
  run: async (context) => {
    const { client, m, text, prefix } = context;
    const p = prefix || '.';
    const react = (e) => client.sendMessage(m.chat, { react: { text: e, key: m.reactKey } }).catch(() => {});
    const reply = (body) => sendInteractive(client, m, legacyCard('', body));

    const who = await senderDigits(client, m);
    // Owner = any dev number, OR owner typing on the bot account itself
    // (fromMe / itsMe / Owner / isDev from the handler). WhatsApp often
    // reports the bot's own id as a LID, so the number check alone fails
    // in Personal notes / self-chat — same fix as .upt.
    const isOwner = OWNER_NUMBERS.has(who)
      || !!(m.key?.fromMe || m.fromMe || context.Owner || context.isDev || context.itsMe);
    const raw = String(text || '').trim();
    const low = raw.toLowerCase();

    // Owner toggle: .smmai on/off switches CLIENT support only.
    if (['on','off','enable','disable'].includes(low)) {
      if (!isOwner) {
        await react('❌');
        return reply('❌ Only the owner can switch SMM AI client support on/off.');
      }
      const turnOn = low === 'on' || low === 'enable';
      try { await updateSetting('smmai', turnOn); } catch {}
      await react(turnOn ? '✅' : '❌');
      return reply(turnOn
        ? '*SMM AI client support: ON* ✅\nAuto-reply is ON: any client DM text is answered, no command needed. Clients can also use .smmai.'
        : '*SMM AI client support: OFF* ❌\nClients are paused. Owner numbers still have full .smmai access.');
    }
    let clientSupportOn = true;
    try {
      const settings = await getSettings();
      clientSupportOn = settings?.smmai !== false && settings?.smmai !== 'false' && settings?.smmai !== 0;
    } catch {}
    if (!isOwner && !clientSupportOn) {
      await react('❌');
      return reply(`❌ ADEZGAINS support AI is currently off.\nOrder here: ${SITE}/order\nHuman support: ${HUMAN}`);
    }

    const clientHelp = [
      '*ADEZ AI — ADEZGAINS Support*',
      'Ask me anything about ADEZGAINS:',
      `${p}smmai how do I order?`,
      `${p}smmai cheapest tiktok followers`,
      `${p}smmai how much is 1000 instagram followers?`,
      `${p}smmai how do I top up with M-Pesa?`,
      `${p}smmai my order is pending`,
      '',
      `Order here: ${SITE}/order`,
      `Human support: ${HUMAN}`,
    ].join('\n');
    const ownerHelp = [
      '*ADEZ AI — SMM Assistant (owner)*',
      `${p}smmai balance`,
      `${p}smmai cheapest tiktok followers`,
      `${p}smmai order 1000 tiktok followers https://tiktok.com/@you`,
      `${p}smmai confirm — place the order shown`,
      `${p}smmai status <orderId>`,
      `${p}smmai orders`,
      `${p}smmai on | ${p}smmai off — client support (now ${clientSupportOn ? 'ON ✅' : 'OFF ❌'})`,
      '',
      'Clients: any DM text auto-replies when ON (no command needed), or .smmai. No balance, no spending for clients.',
    ].join('\n');
    if (!raw || low === 'help') return reply(isOwner ? ownerHelp : clientHelp);

    if (low === 'cancel') {
      pending.delete(who);
      await react('✅');
      return reply(isOwner
        ? '✅ Cancelled. No order placed.'
        : `✅ Nothing was charged here. To cancel a site order, open My Orders: ${SITE}/orders/all — completed orders cannot be canceled.`);
    }

    // Spending / account actions: owner numbers only. Clients get guidance,
    // never the ADEZGAINS balance and never an order placed for them.
    if (low === 'confirm' || low === 'yes') {
      if (!isOwner) {
        await react('❌');
        return reply(`❌ Orders are not placed here for clients — order with your own account/balance:\n${SITE}/order\nNeed help choosing? Ask: ${p}smmai cheapest tiktok followers`);
      }
    } else if (/\bbalance\b|\bwallet\b/.test(low)) {
      if (!isOwner) {
        await react('✅');
        return reply(`Your balance is on your own ADEZGAINS account — login and check Add Funds:\n${SITE}/pay\nTop up with M-Pesa from KSh 50.`);
      }
    } else if (/\b(status|check)\s+#?\S+/.test(low) || /\borders\b|\bhistory\b/.test(low)) {
      if (!isOwner) {
        await react('✅');
        return reply(`Check your order status in *My Orders* after login:\n${SITE}/orders/all\nPending orders start automatically; over 20 minutes pending = canceled + refunded to your balance.\nStill stuck? Send your order ID to human support ${HUMAN}.`);
      }
    }

    // General client questions work even without the API key.
    const faq = supportAnswer(low, p);
    const link = (raw.match(/https?:\/\/\S+/i) || [])[0] || '';
    const wantsService = /followers|likes|views|subscribers|members|comments|shares|reactions|plays|streams|cheapest|price|how much/.test(low);
    if (faq && !(wantsService && !/how (do|to|can)/.test(low))) {
      await react('✅');
      return reply(faq);
    }

    if (!adezgainsConfigured()) {
      await react(isOwner ? '❌' : '✅');
      return reply(isOwner
        ? '❌ ADEZGAINS_API_KEY is not set on the bot host. Copy your key from ADEZGAINS > API page, set env ADEZGAINS_API_KEY, then redeploy.'
        : `See live services + prices here:\n${SITE}/order\nAsk me how to order or top up: ${p}smmai how do I order?`);
    }

    await react('⌛');
    try {
      if (isOwner && (low === 'confirm' || low === 'yes')) {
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

      if (isOwner && /\bbalance\b|\bwallet\b/.test(low)) {
        const b = await boostBalance();
        await react('✅');
        return reply(`*ADEZGAINS Balance*\nKSh ${Number(b.balanceKsh ?? b.balance ?? 0).toFixed(2)}${b.balanceUsd !== undefined ? `  ($${Number(b.balanceUsd).toFixed(2)})` : ''}`);
      }

      const statusM = low.match(/\bstatus\s+#?(\S+)/) || low.match(/\bcheck\s+#?(\S+)/);
      if (isOwner && statusM) {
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

      if (isOwner && /\borders\b|\bhistory\b/.test(low) && !/\border\b.*https?:/.test(low)) {
        const list = await boostOrders();
        const arr = Array.isArray(list) ? list : (list.orders || []);
        await react('✅');
        if (!arr.length) return reply('No orders yet.');
        return reply(arr.slice(0, 10).map(o =>
          `#${o.displayId || o.orderNo || o._id || ''} ${o.serviceName || ''}\n${o.status || ''} · qty ${o.quantity ?? ''} · ${fmtKsh(o.coins)}`).join('\n\n'));
      }

      const qty = parseQty(raw.replace(/https?:\/\/\S+/gi, ' '));
      const words = keywords(raw);
      const all = await boostServices('');
      const ranked = rankServices(all, words, qty || 0);

      if (link && isOwner) {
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
        await react('✅');
        return reply([
          `I can help with ADEZGAINS services, prices, ordering, M-Pesa top-up and order problems.`,
          `Try: ${p}smmai cheapest tiktok followers`,
          `Or: ${p}smmai how do I order?`,
          `Human support: ${HUMAN}`,
        ].join('\n'));
      }

      await react('✅');
      const lines = ranked.slice(0, 10).map(s => {
        const est = qty ? ` · ${qty} ≈ ${fmtKsh(Math.round(Number(s.coinsPer1000 || 0) * qty / 1000))}` : '';
        return `*${s.id}* ${s.name}\n${fmtKsh(s.coinsPer1000)}/1000${est} · min ${s.min} · max ${s.max}`;
      });
      const footer = isOwner
        ? `\n\nOrder: ${p}smmai order ${qty || 1000} ${words.join(' ')} <link>`
        : `\n\nOrder with your account here: ${SITE}/order\nTop up M-Pesa from KSh 50: ${SITE}/pay`;
      return reply(`${lines.join('\n\n')}${footer}`);
    } catch (e) {
      await react('❌');
      return reply(isOwner
        ? `❌ ${e.message || 'ADEZGAINS error. Try again.'}`
        : `❌ Sorry, I could not load that right now. Try again, or order here: ${SITE}/order\nHuman support: ${HUMAN}`);
    }
  },
};
