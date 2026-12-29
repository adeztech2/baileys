// ADEZGAINS support brain: human conversation + memory for .smmai.
// Remembers each chat (name, platform/service/qty/link, last topic and
// last reply) so follow-ups like "pin?", "1000", "what about instagram?"
// or "😂😂" are answered in context, never with the same template twice.
// General chitchat goes to the real AI providers (lib/ai.js) with hard
// ADEZGAINS facts; prices/orders/balance are never invented by the LLM —
// those stay deterministic in plugins/Owner/smmai.js.
import fs from 'fs';
import path from 'path';
import { aiChat } from './ai.js';

const SITE = 'https://adezhost.indevs.in';
const HUMAN = '+254111783552';
const MEM_FILE = path.join(process.cwd(), 'data', 'smmai-memory.json');
const TTL = 7 * 24 * 3600 * 1000;
const mems = new Map();
let loaded = false;
let saveTimer = null;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(fs.readFileSync(MEM_FILE, 'utf8'));
    const now = Date.now();
    for (const [k, v] of Object.entries(raw || {})) {
      if (v && now - (v.at || 0) < TTL) mems.set(k, v);
    }
  } catch {}
}
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(MEM_FILE), { recursive: true });
      const obj = Object.fromEntries([...mems.entries()].slice(-500));
      fs.writeFileSync(MEM_FILE, JSON.stringify(obj));
    } catch {}
  }, 800);
  saveTimer.unref?.();
}

export function cleanName(n) {
  const s = String(n || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 24);
  if (!s || /^\d+$/.test(s) || /whatsapp|adez/i.test(s)) return '';
  return s.split(/\s+/)[0];
}

export function getMem(key, pushName) {
  load();
  let m = mems.get(key);
  if (!m) {
    m = { turns: [], at: Date.now(), variantSeed: Math.floor(Math.random() * 97) };
    mems.set(key, m);
  }
  const name = cleanName(pushName);
  if (name && !m.name) m.name = name;
  m.at = Date.now();
  return m;
}

export function remember(key, userText, botText, patch = {}) {
  const m = getMem(key);
  if (userText) m.turns.push({ r: 'u', t: String(userText).slice(0, 300) });
  if (botText) {
    m.turns.push({ r: 'a', t: String(botText).slice(0, 500) });
    m.lastReply = String(botText);
  }
  m.turns = m.turns.slice(-16);
  Object.assign(m, patch, { at: Date.now() });
  save();
  return m;
}

// Rotate phrasing per user; never the same line twice in a row.
export function pick(mem, arr) {
  if (!arr.length) return '';
  // Rotate per topic (keyed by first variant) so asking the same thing
  // again always gets the next phrasing, never the identical template.
  mem.picks = mem.picks || {};
  const key = String(arr[0]).slice(0, 48);
  const i = ((mem.picks[key] ?? ((mem.variantSeed || 0) % arr.length)) + 1) % arr.length;
  mem.picks[key] = i;
  mem.lastPick = arr[i];
  return arr[i];
}

export function detectLanguage(text, mem={}) {
  const low=' '+String(text||'').toLowerCase()+' ';
  const luo=/\b(misawa|oyawore|ber|erokamano|asante sana|nengo|adwaro|dwaro|kony|konyo|onge|ok\s?anyal|anyalo|wach|wacho|miya|kel|kelna|chako|ochakore|pesa|orumo|odhi|adhi|in\s?kanye|kanye|nying|nyinga|osiep|jahera|wuod|nyako|dhako|chuo|gima|ma\s?en|en\s?ang'o|ang'o|koro|koro\s?to|sani|kae|kama|nikech|to\s?ok|bende|kata|kata\s?kamano|maber|rach|lit|yie|yie\s?to|paro|penj|penjo|duoko|duok|nono|onge\s?chandruok)\b/;
  const sw=/\b(habari|niaje|sasa|mambo|karibu|asante|bei|beu|nataka|unataka|nikusaidie|kusaidia|ku-?top|weka|pesa|akaunti|fungua|login|order\s?yako|yangu|yako|ngapi|gani|hapa|hiyo|hii|sawa|poa|ndiyo|hapana|kwaheri|pole|subiri|dakika|inarudi|imeingia|haijaingia|link\s?ya|website|tovuti|naelewa|sielewi|tafadhali|jambo|shikamoo|uko\s?aje|wewe|mimi|sisi|watu|kukuza|kuongeza)\b/;
  if(luo.test(low)) return 'luo';
  if(sw.test(low)) return 'sw';
  if(/\b(hello|hi|hey|please|thanks|thank|how|what|price|order|followers|likes|views|top up|website|link)\b/.test(low)) return mem.lang==='luo'&&/\b(link|website|order|followers|likes|views)\b/.test(low)&&!/\b(how|what|please|thanks)\b/.test(low)?'luo':'en';
  return mem.lang||'en';
}
export const PLATFORMS = ['tiktok', 'instagram', 'facebook', 'youtube', 'telegram', 'twitter', 'whatsapp', 'threads', 'spotify', 'snapchat', 'audiomack', 'boomplay'];
export const SERVICES = ['followers', 'likes', 'views', 'subscribers', 'members', 'comments', 'shares', 'reactions', 'plays', 'streams', 'watchtime'];

export function detectContext(text, mem) {
  const low = String(text || '').toLowerCase();
  const platform = PLATFORMS.find(p => new RegExp(`\\b${p}\\b`).test(low)) || '';
  const service = SERVICES.find(s => new RegExp(`\\b${s}\\b`).test(low)) || '';
  const link = (String(text).match(/https?:\/\/\S+/i) || [])[0] || '';
  const qtyM = low.replace(/https?:\/\/\S+/g, ' ').match(/\b(\d+(?:\.\d+)?)\s*(k|m)?\b/);
  let qty = 0;
  const orderId = (low.match(/\b(?:order|id|#)\s*#?(\d{3,})\b/) || [])[1] || '';
  if (qtyM && qtyM[1] !== orderId) {
    qty = Number(qtyM[1]) * (qtyM[2] === 'k' ? 1000 : qtyM[2] === 'm' ? 1000000 : 1);
    qty = Math.trunc(qty);
  }
  const nameM = String(text).match(/\b(?:my name is|i am|i'm|naitwa|jina langu ni)\s+([A-Za-z]{2,20})\b/i);
  const patch = {};
  if (platform) patch.platform = platform;
  if (service) patch.service = service;
  if (qty) patch.qty = qty;
  if (link) patch.link = link;
  if (orderId) patch.orderId = orderId;
  if (nameM && cleanName(nameM[1])) patch.name = cleanName(nameM[1]);
  return { platform, service, qty, link, orderId, patch,
    effPlatform: platform || mem.platform || '',
    effService: service || mem.service || '',
    effQty: qty || mem.qty || 0 };
}

const FACTS = [
  `Site: ${SITE} (order: ${SITE}/order, add funds: ${SITE}/pay, my orders: ${SITE}/orders/all, referrals: ${SITE}/profile/referrals, API: ${SITE}/developer, login: ${SITE}/login)`,
  'Add funds: M-Pesa STK push, minimum/default KSh 50. Enter amount + M-Pesa number on /pay, tap Pay, enter PIN on phone. Balance credits automatically.',
  'Order: login, choose platform, category, service, enter quantity + public link, Create order.',
  'Pending orders start automatically; pending over 20 minutes = canceled + refunded to balance automatically.',
  'Partial/canceled orders refund the undelivered part to balance. Refill only if the service includes it.',
  'Discount tiers: Member 0%, Silver 3% from KSh 4,999 spent, Gold 5% from KSh 19,999, VIP 8% from KSh 49,999.',
  'Referral Bonus: 12% of referral deposits. Signup bonus KSh 4.17.',
  `Human support WhatsApp: ${HUMAN}.`,
  'Clients order with their own account/balance on the site. You cannot see their balance, place orders, or check a specific order here.',
].join('\n');

export async function llmReply(mem, text) {
  // Only use a real configured AI key. The keyless fallback model writes
  // poor Sheng and invents things — the human templates below are better.
  const hasKey = process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY
    || process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || process.env.AI_API_KEY;
  if (!hasKey) throw new Error('no AI key configured');
  const history = (mem.turns || []).slice(-10)
    .map(t => `${t.r === 'u' ? 'Client' : 'You'}: ${t.t}`).join('\n');
  const system = [
    'You are ADEZ, the friendly human-like support assistant for ADEZGAINS, a Kenyan SMM panel (followers, likes, views etc).',
    'Talk like a real person on WhatsApp: warm, brief (1-4 short lines), occasional emoji only if they do.',
    `Reply ONLY in the client language: ${mem.lang==='luo'?'Dholuo (Luo) — simple, correct Dholuo, keep service names/prices/links as-is':mem.lang==='sw'?'Kiswahili/Sheng natural':'English'}. Match their language every turn.`,
    'Use the conversation history: remember their name, platform, service and what was already said. Never repeat your previous message or a template. Answer the actual last message, then ask one helpful follow-up question when useful.',
    'Only use these facts; never invent prices, balances, order status, discounts or promises. If they ask a price, say you can check live prices and ask platform + service + quantity.',
    FACTS,
    mem.name ? `Client name: ${mem.name}` : '',
    mem.platform || mem.service ? `They were asking about: ${mem.platform || ''} ${mem.service || ''} ${mem.qty || ''}`.trim() : '',
  ].filter(Boolean).join('\n');
  const prompt = `${history ? `Conversation so far:\n${history}\n\n` : ''}Client just said: ${text}\nReply as ADEZ (only the reply text):`;
  const out = await Promise.race([
    aiChat(prompt, system),
    new Promise((_, rej) => setTimeout(() => rej(new Error('ai timeout')), 25000)),
  ]);
  let clean = String(out || '').trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^(ADEZ|Assistant|You)\s*:\s*/i, '')
    .slice(0, 900);
  if (!clean) throw new Error('empty ai reply');
  if (clean === mem.lastReply) throw new Error('repeat ai reply');
  // Guardrail: any KSh amount the LLM mentions must be a known fact.
  const allowed = new Set(['50', '4.17', '4,999', '4999', '19,999', '19999', '49,999', '49999']);
  for (const amt of clean.matchAll(/KSh\s*([\d,]+(?:\.\d+)?)/gi)) {
    if (!allowed.has(amt[1])) throw new Error('invented price');
  }
  return clean;
}

// Deterministic human fallback when no AI provider answers.
export function chatFallback(mem, text) {
  const low = String(text || '').toLowerCase().trim();
  const name = mem.name ? ` ${mem.name}` : '';
  const topic = [mem.platform, mem.service].filter(Boolean).join(' ');
  if (mem.lang==='luo') {
    if (/erokamano|asante|thank/.test(low)) return pick(mem,[`Onge chandruok${name} 🙏 Bende idwaro akonyi gi gimoro?`,`Erokamano bende${name}. Ka in gi penjo moro, wachna.`]);
    if (/^(ok|okay|sawa|ber|maber|ee|adiera)\b/.test(low)) return pick(mem,[topic?`Ber${name}. Koro wadhi gi ${topic}${mem.qty?`, ${mem.qty}`:''}? Idwaro nengo kata i-order e website?`:`Ber${name} 😊 Idwaro nengo, medo pesa, kata kony kuom order?`,`Sawa${name}. Wachna gima idwaro, an kae.`]);
    if (/^(no|hapana|ok\s?adwaro|acha)\b/.test(low)) return pick(mem,[`Ber, onge chandruok${name}. Bende nitie gimoro machielo?`]);
    if (/misawa|oyawore|habari|niaje|hello|hi\b/.test(low)) return pick(mem,[`Misawa${name} 👋 Karibu ADEZGAINS. Idwaro wadong' ang'o kawuono — TikTok, Instagram kata Facebook?`,`Oyawore${name} 😊 Wachna, idwaro followers, likes kata views?`]);
    return pick(mem,[`Awinjo${name}. ${topic?`Pod en kuom ${topic}? `:''}Wachna platform kod service — ranyisi "tiktok followers" — mondo amiyi nengo ma sani.`,`Ber${name}, awinjo. Idwaro akonyi gi nengo, medo pesa, kata order mari?`,`Sawa${name} 😊 Wachna matin — platform mane, kendo followers/likes/views?`]);
  }
  if (/^(😂|🤣|😭|😅|🥲|😄|😁|🙂|😊|👍|🔥|❤️|🙏|\s)+$/.test(low)) {
    return pick(mem, [
      `😂😂 I see you${name}. So, what are we growing today — TikTok, Instagram, Facebook?`,
      `😅 Sawa${name}. Tell me what you need, followers, likes or views?`,
      `😂 Karibu${name}. Which platform are you working on?`,
    ]);
  }
  if (/\b(thank|thanks|asante|shukran|sawa sawa|poa)\b/.test(low)) {
    return pick(mem, [
      `Anytime${name} 🙏 Anything else you want me to check for you?`,
      `Karibu sana${name}. Ukipata shida yoyote niambie tu.`,
      `You're welcome${name}. Want me to look at prices for anything else?`,
    ]);
  }
  if (/\b(bye|kwaheri|good ?night|later)\b/.test(low)) {
    return pick(mem, [
      `Sawa${name}, take care 👋 Ukirudi niko hapa.`,
      `Bye${name} 👋 Karibu tena anytime.`,
    ]);
  }
  if (/how are you|uko aje|habari yako|mambo vipi/.test(low)) {
    return pick(mem, [
      `Niko poa sana${name}, asante 😊 Wewe je? And what can I do for you today?`,
      `I'm good${name}, thanks for asking. How's your page doing — need a boost?`,
    ]);
  }
  if (/who are you|your name|wewe ni nani/.test(low)) {
    return pick(mem, [
      `I'm ADEZ, your ADEZGAINS support assistant 😊 I help with services, prices, top-ups and orders. What are you trying to grow${name}?`,
      `ADEZ here${name} — I run support for ADEZGAINS. Ask me anything, prices, ordering, M-Pesa, orders.`,
    ]);
  }
  if (/^(ok|okay|sawa|fine|alright|cool|nice|great|yes|yeah|yep|ndio|ndiyo)\b/.test(low)) {
    if (mem.lastIntent === 'topup') return pick(mem, [
      `Poa. Ukishaweka PIN, balance inaingia automatically. Imeingia ama bado${name}?`,
      `Sawa. Tell me once the STK prompt reaches your phone — or if it delays, I'll guide you.`,
    ]);
    if (topic) return pick(mem, [
      `Sawa${name}. So we go with ${topic}${mem.qty ? `, ${mem.qty}` : ''}? Nikupe bei ama unataka ku-order direct kwa site?`,
      `Poa. For ${topic}, how many were you thinking — 500, 1000, more?`,
    ]);
    return pick(mem, [
      `Sawa${name} 😊 What next — prices, top-up, or help with an order?`,
      `Poa. Niambie unachotaka, niko hapa.`,
    ]);
  }
  if (/^(no|nope|hapana|acha)\b/.test(low)) {
    return pick(mem, [
      `Sawa, hakuna shida${name}. Anything else I can help with?`,
      `Okay${name}, no pressure. Ukibadilisha mawazo niambie.`,
    ]);
  }
  return pick(mem, [
    `Got you${name}. ${topic ? `Bado ni kuhusu ${topic}? ` : ''}Niambie platform na service — mfano "tiktok followers" — nikupe bei ya live.`,
    `Sawa${name}, naelewa. Unataka nikusaidie na bei, ku-top up, ama order yako?`,
    `Okay${name} 😊 Tell me a bit more — which platform, and followers/likes/views?`,
  ]);
}
