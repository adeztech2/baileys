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
import { getSettings, updateSetting } from '../../database/config.js';
import {
  adezgainsConfigured, boostBalance, boostServices, boostOrder,
  boostStatus, boostOrders, fmtKsh,
} from '../../lib/adezgains.js';
import { getMem, remember, pick, detectContext, detectLanguage, llmReply, chatFallback } from '../../lib/smmaiBrain.js';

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

// Client support answers: human phrasing, rotated per user (pick), with
// memory of name/topic. Returns {text,intent} or null for price search.
function supportAnswer(low, p, mem) {
  const name = mem.name ? ` ${mem.name}` : '';
  const topic = [mem.platform, mem.service].filter(Boolean).join(' ');
  const lang = mem.lang || 'en';
  // Reply in client's language: English / Kiswahili / Dholuo.
  if (lang === 'luo' || lang === 'en') {
    const T = lang === 'luo' ? {
      greet:[`Misawa${name} 👋 Karibu ADEZGAINS. Idwaro wadong' ang'o kawuono?`,`Oyawore${name} 😊 Wachna, idwaro followers, likes kata views — platform mane?`],
      topup:[`Yot ahinya${name}: donji ${SITE}/pay, ket pesa (chakre KSh 50), namba mari mar M-Pesa, dii Pay — prompt biro biro, ket PIN, pesa donjo sani sani. Idwaro keto pesa adi?`,`Medo pesa en M-Pesa STK${name}: ${SITE}/pay → pesa chakre KSh 50 → namba mari → Pay → PIN e simu.`],
      order:[`Ber${name}, en kamano: login ${SITE}/order, yier platform → category → service, ket quantity kod link mari ma public, neno nengo, dii Create order. Onge pesa e balance? Med pesa mokwongo chakre KSh 50. ${topic?`Wachak gi ${topic}?`:'Idwaro platform mane amiyi nengo mokwongo?'}`],
      pending:[`Pending nyiso ni order ni e queue mar provider${name}, obiro chakre owuon — pile e dakika matin. Ka okalo dakika 20, i-cancel kendo pesa duogo e balance owuon. Inyalo nene kae: ${SITE}/orders/all`],
      refund:[`Kik ipar${name} — order ka en partial kata canceled, pesa mar bath ma ok ochopo duogo e balance owuon. Ka service nigi refill kendo numbers oselwar, yawo order e My Orders idi Refill.`],
      human:[`Ber${name}, human support en ${HUMAN} e WhatsApp. Orne username mari${mem.orderId?` kod order #${mem.orderId}`:' kod order ID ka nitie'}.`],
      pin:[`Ee${name} — ka idii Pay e website, STK prompt biro biro e simu mari, ket M-Pesa PIN mari kanyo (kik ior PIN kae). Balance donjo owuon.`],
      priceAsk:[`Ber${name}, amiyi nengo ma sani. Wachna platform kod service — ranyisi "tiktok followers" — kod quantity ka in godo.`],
    } : {
      greet:[`Hey${name} 👋 Welcome to ADEZGAINS. What are we growing today?`,`Hello${name} 😊 Tell me, followers, likes or views — which platform?`],
      topup:[`Easy${name}: go to ${SITE}/pay, enter amount (minimum KSh 50), your M-Pesa number, tap Pay — prompt comes, enter PIN, balance credits instantly. How much do you want to add?`],
      order:[`Sure${name}: login ${SITE}/order, choose platform → category → service, enter quantity + your public link, check price, tap Create order. No balance? Top up first from KSh 50. ${topic?`Start with ${topic}?`:'Which platform should I price first?'}`],
      pending:[`Pending means it's in the provider queue${name}, it starts by itself — usually within minutes. Over 20 minutes, it cancels and money returns to your balance automatically. Check here: ${SITE}/orders/all`],
      refund:[`Don't worry${name} — partial/canceled orders refund the undelivered part to your balance automatically. If your service has refill and numbers dropped, open My Orders and tap Refill.`],
      human:[`Sure${name}, human support is ${HUMAN} on WhatsApp. Send your username${mem.orderId?` and order #${mem.orderId}`:' and order ID if you have one'}.`],
      pin:[`Yes${name} — tap Pay on the site, STK prompt comes to your phone, enter your M-Pesa PIN there (never send PIN here). Balance credits automatically.`],
      priceAsk:[`Sure${name}, I'll check live prices. Tell me platform + service — e.g. "tiktok followers" — and quantity if you have one.`],
    };
    if (/^(hi|hello|hey|misawa|oyawore|habari|niaje|sasa|mambo)\b/.test(low) && low.length < 30) return {intent:'greet',text:pick(mem,T.greet)};
    if (/^(pin)\??$/.test(low) || (/\bpin\b/.test(low) && mem.lastIntent==='topup')) return {intent:'topup',text:pick(mem,T.pin)};
    if (/\b(human|admin|agent|contact|call|kony|adwaro\s?wuoyo)\b/.test(low) && !/tiktok|instagram|facebook|followers|likes|views/.test(low)) return {intent:'human',text:pick(mem,T.human)};
    if (/\b(top ?up|deposit|add funds|mpesa|m-pesa|pay|payment|stk|medo pesa|ket pesa)\b/.test(low) && !/followers|likes|views/.test(low)) return {intent:'topup',text:pick(mem,T.topup)};
    if (/\b(refund|refill|cancel|drop|dropped|partial|duogo|oselwar)\b/.test(low)) return {intent:'refund',text:pick(mem,T.refund)};
    if (/\b(pending|not started|slow|stuck|processing|how long|delay|ok ochakore|rit)\b/.test(low)) return {intent:'pending',text:pick(mem,T.pending)};
    if (/(how (do|to|can) (i|we)? ?order|how to buy|place (an )?order|ordering|new order|adwaro order|order nade|nade.*order)/.test(low)) return {intent:'order',text:pick(mem,T.order)};
    if (/^(bei|beu|nengo|price|prices)\??$/.test(low)) return {intent:'price',text:pick(mem,T.priceAsk)};
    if (/link (ya|mar)? ?(website|tovuti)|website link/.test(low)) return {intent:'order',text:pick(mem, lang==='luo'?[`Link mar website en ${SITE} — order: ${SITE}/order, medo pesa: ${SITE}/pay. Idwaro aorder ang'o${name}?`]:[`Website link is ${SITE} — order: ${SITE}/order, add funds: ${SITE}/pay. What do you want to order${name}?`])};
  }
  if (/^(hi|hello|hey|niaje|sasa|habari|mambo|yo|sup)\b/.test(low) && low.length < 30) {
    return { intent: 'greet', text: pick(mem, [
      `Hey${name} 👋 Karibu ADEZGAINS. What are we growing today?`,
      `Niaje${name} 😊 Niambie, unataka followers, likes ama views — platform gani?`,
      `Hello${name}, good to see you. Nikusaidie na nini leo?`,
      `Sasa${name} 👋 ${topic ? `Bado tunashughulikia ${topic}, ama kuna jipya?` : 'Which platform are you working on?'}`,
    ]) };
  }
  if (/\b(human|admin|agent|contact|call|talk to (a )?(person|human|someone))\b/.test(low) && !/tiktok|instagram|facebook|youtube|followers|likes|views/.test(low)) {
    return { intent: 'human', text: pick(mem, [
      `Sawa${name}, human support ni ${HUMAN} kwa WhatsApp. Mtumie username yako${mem.orderId ? ` na order #${mem.orderId}` : ' na order ID kama iko'} akusaidie haraka.`,
      `No problem — message ${HUMAN} directly. Lakini pia naweza kukusaidia hapa, shida ni gani hasa?`,
    ]) };
  }
  if (/(deducted|not credited|not updated|paid but|money.*gone|stk.*(fail|not|no)|no prompt|haijaingia|imekata)/.test(low)) {
    return { intent: 'topup', text: pick(mem, [
      `Pole${name} 😔 Usilipe tena kwanza. Subiri dakika 2-3 kisha refresh Add Funds — mara nyingi inaingia. Kama bado, tuma M-Pesa transaction code + username kwa ${HUMAN}.`,
      `Ah, hiyo hutokea wakati mwingine${name}. Check balance tena baada ya dakika chache; ikikataa, nitumie transaction code ama uongee na ${HUMAN}. Usirudie kulipa.`,
    ]) };
  }
  if (/^(pin|namba ya siri)\??$/.test(low) || (/\bpin\b/.test(low) && mem.lastIntent === 'topup')) {
    return { intent: 'topup', text: pick(mem, [
      `Ndiyo${name} — ukibonyeza Pay kwa site, STK prompt itakuja kwa simu yako, weka M-Pesa PIN yako hapo (usiwahi kunitumia PIN hapa). Balance inaingia automatically.`,
      `PIN unaweka kwa prompt ya M-Pesa inayokuja kwa simu, si hapa chat${name}. Imekufikia ama bado?`,
    ]) };
  }
  if (/\b(top ?up|deposit|add funds|mpesa|m-pesa|pay|payment|stk|kuweka pesa|weka pesa)\b/.test(low) && !/followers|likes|views|subscribers/.test(low)) {
    return { intent: 'topup', text: pick(mem, [
      `Rahisi sana${name}: ingia ${SITE}/pay, weka amount (minimum KSh 50), namba yako ya M-Pesa, bonyeza Pay — prompt itakuja, weka PIN, balance inaingia papo hapo. Unataka kuweka kiasi gani?`,
      `Ku-top up ni M-Pesa STK${name}: ${SITE}/pay → amount kuanzia KSh 50 → namba yako → Pay → PIN kwa simu. Ukikwama niambie hatua gani.`,
      `Sawa${name}, nenda Add Funds: ${SITE}/pay. Amount, M-Pesa number, Pay, halafu PIN kwa prompt. Niambie ukishaweka nikuhakikishie.`,
    ]) };
  }
  if (/\b(refund|refill|cancel|drop|dropped|partial|zimerudi|zimeshuka)\b/.test(low)) {
    return { intent: 'refund', text: pick(mem, [
      `Usijali${name} — order ikiwa partial au canceled, pesa ya sehemu ambayo haikufika inarudi kwa balance yako automatically. Kama service ina refill na numbers zimeshuka ndani ya muda wa refill, fungua order kwa My Orders ubonyeze Refill. Order iliyokamilika haiwezi ku-cancel.`,
      `Kwa refund${name}: undelivered part inarudishwa kwa balance. Refill inategemea service uliyochukua — niambie order ID ama angalia My Orders: ${SITE}/orders/all`,
    ]) };
  }
  if (/\b(pending|not started|slow|stuck|in progress|processing|how long|when.*start|delay|haijaanza|inasubiri)\b/.test(low)) {
    return { intent: 'pending', text: pick(mem, [
      `Pending inamaanisha iko kwa queue ya provider${name}, itaanza yenyewe — kawaida ndani ya dakika chache. Ikikaa zaidi ya dakika 20, ina-cancel na pesa inarudi kwa balance automatically. Unaweza kuicheki hapa: ${SITE}/orders/all — yako imekaa muda gani?`,
      `Pole kwa kusubiri${name}. Pending si shida, ni foleni tu. Ikizidi dakika 20 bila kuanza, refund ni automatic. Order ID yako ni gani niangalie ushauri?`,
    ]) };
  }
  if (/\b(discount|tier|silver|gold|vip|punguzo)\b/.test(low)) {
    return { intent: 'discount', text: pick(mem, [
      `Discount ni automatic kulingana na total uliyotumia${name}: Member 0%, Silver 3% kuanzia KSh 4,999, Gold 5% kuanzia KSh 19,999, VIP 8% kuanzia KSh 49,999. Hakuna code ya kuweka.`,
      `Kadiri unavyo-order zaidi ndivyo discount inavyopanda${name} — 3%, 5%, hadi 8% kwa VIP. Ina-apply yenyewe uki-order.`,
    ]) };
  }
  if (/\b(bonus|referral|refer|affiliate|earn|kuvuta watu)\b/.test(low)) {
    return { intent: 'bonus', text: pick(mem, [
      `Hii ni nzuri${name} 😊 Share referral link yako kutoka ${SITE}/profile/referrals — kila mtu unayemleta aki-deposit, unapata 12% yake kwa balance yako.`,
      `Bonus ni 12% ya deposit za watu unaowaalika${name}. Link yako iko hapa: ${SITE}/profile/referrals`,
    ]) };
  }
  if (/\b(api|developer|reseller)\b/.test(low)) {
    return { intent: 'api', text: pick(mem, [
      `API iko${name}: login kisha fungua ${SITE}/developer upate key yako na examples. Key yako ni siri — inatumia balance yako, usi-share.`,
      `Kama unataka ku-resell, API key + docs ziko ${SITE}/developer baada ya login${name}.`,
    ]) };
  }
  if (/\b(login|log in|sign ?up|register|account|password|forgot|akaunti|fungua)\b/.test(low)) {
    return { intent: 'account', text: pick(mem, [
      `Fungua akaunti ama login hapa ${SITE}/login — email/username na password tu, na akaunti mpya inapata KSh 4.17 bonus. Umesahau password? Ongea na ${HUMAN}.`,
      `Ni rahisi${name}: ${SITE}/login, jaza details, umemaliza. Tayari una akaunti ama unafungua mpya?`,
    ]) };
  }
  if (/\bcoupon|promo\b/.test(low) && !/transaction/.test(low)) {
    return { intent: 'coupon', text: pick(mem, [
      `Coupon una-redeem kwa site ukisha-login${name}. Ikikataa, check expiry ama minimum spend — ama niambie code yenyewe (si PIN) niangalie.`,
    ]) };
  }
  if (/\bmass|bulk|many orders|orders nyingi\b/.test(low)) {
    return { intent: 'mass', text: pick(mem, [
      `Kwa orders nyingi mara moja tumia Mass order${name}: ${SITE}/order/multi/simple — ongeza services na links, kisha create.`,
    ]) };
  }
  if (/\b(private|public|link format|correct link|username or link)\b/.test(low)) {
    return { intent: 'link', text: pick(mem, [
      `Muhimu sana${name}: akaunti/post iwe public kabla ya ku-order, na link iwe kamili sahihi. Private haiwezi kupokea followers/likes. Yako iko public?`,
    ]) };
  }
  if (/(how (do|to|can) (i|we)? ?order|how to buy|place (an )?order|ordering|new order|start.*order|kuorder|ku-order|naorder aje|order aje)/.test(low)) {
    return { intent: 'order', text: pick(mem, [
      `Sawa${name}, ni hivi: login ${SITE}/order, chagua platform → category → service, weka quantity na link yako ya public, angalia bei, bonyeza Create order. Balance huna? Top up kwanza kuanzia KSh 50. ${topic ? `Tuanze na ${topic}?` : 'Unataka platform gani nikupe bei kwanza?'}`,
      `Ku-order ni dakika moja${name}: ${SITE}/order, chagua service, quantity + link, Create order. Niambie unachotaka nikupe bei ya live kabla hujaenda.`,
    ]) };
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
    const react = async () => {}; // no check reactions in .smmai chat
    const who = await senderDigits(client, m);
    const memKey = `${m.chat || ''}:${who || m.sender || ''}`;
    const mem = getMem(memKey, m.pushName || context.pushName);
    const raw0 = String(text || '').trim();
    mem.lang = detectLanguage(raw0, mem);
    const ctx0 = detectContext(raw0, mem);
    // Human reply: typing presence, memory, and never the identical
    // message twice in a row to a client.
    const reply = async (body, intent) => {
      let out = String(body);
      if (out && out === mem.lastReply) {
        out = `${pick(mem, ['Yep —', 'Ndiyo,', 'Sawa,', 'As I was saying,'])} ${out.charAt(0).toLowerCase()}${out.slice(1)}`;
      }
      try { await client.sendPresenceUpdate?.('composing', m.chat); } catch {}
      await new Promise(r => setTimeout(r, Math.min(400 + out.length * 4, 1600)));
      const sent = await client.sendMessage(m.chat, { text: out }); // plain text, no view-details card
      remember(memKey, raw0, out, { ...ctx0.patch, ...(intent ? { lastIntent: intent } : {}) });
      try { await client.sendPresenceUpdate?.('paused', m.chat); } catch {}
      return sent;
    };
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

    const clientHelp = mem.lang==='luo' ? pick(mem,[`Misawa${mem.name?` ${mem.name}`:''} 👋 An ADEZ, jakony mari mar ADEZGAINS. Wachna gima idwaro — followers, likes, views? Platform mane?`]) : mem.lang==='en' ? pick(mem,[`Hey${mem.name?` ${mem.name}`:''} 👋 I'm ADEZ, your ADEZGAINS assistant. Tell me what you need — followers, likes, views? Which platform?`]) : pick(mem, [
      `Hey${mem.name ? ` ${mem.name}` : ''} 👋 I'm ADEZ, your ADEZGAINS assistant. Niambie unachotaka — followers, likes, views? Platform gani?`,
      `Karibu${mem.name ? ` ${mem.name}` : ''} 😊 Naweza kukupa bei za live, kukuelekeza ku-order ama ku-top up. Tuanze wapi?`,
      `Niaje${mem.name ? ` ${mem.name}` : ''} 👋 Unataka kukuza page gani leo — TikTok, Instagram, Facebook?`,
    ]);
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
        return reply(`Your balance is on your own ADEZGAINS account — login and check Add Funds:\n${SITE}/pay\nTop up with M-Pesa from KSh 50.`);
      }
    } else if (/\b(status|check)\s+#?\S+/.test(low) || /\borders\b|\bhistory\b/.test(low)) {
      if (!isOwner) {
        return reply(`Check your order status in *My Orders* after login:\n${SITE}/orders/all\nPending orders start automatically; over 20 minutes pending = canceled + refunded to your balance.\nStill stuck? Send your order ID to human support ${HUMAN}.`);
      }
    }

    // General client questions work even without the API key.
    const faq = supportAnswer(low, p, mem);
    const link = (raw.match(/https?:\/\/\S+/i) || [])[0] || '';
    const wantsService = /followers|likes|views|subscribers|members|comments|shares|reactions|plays|streams|cheapest|price|how much|bei|beu|nengo|adwaro|dwaro/.test(low);
    // Context follow-ups a human would get: emoji, thanks, ok, qty only,
    // platform swap ("what about instagram?"), link only, name intro.
    if (!isOwner) {
      const emojiOnly = /^(\p{Extended_Pictographic}|\s)+$/u.test(raw) && raw.length <= 12;
      const qtyOnly = /^\d+(\.\d+)?\s*(k|m)?$/i.test(raw);
      const swap = /^(what about|na|je|and|how about)\b/.test(low) && ctx0.platform;
      if (ctx0.patch.name && /my name|naitwa|jina/.test(low)) {
        return reply(pick(mem, [
          `Nice to meet you, ${ctx0.patch.name} 😊 Sasa niambie, unataka kukuza nini?`,
          `Karibu ${ctx0.patch.name} 👋 Platform gani tunashughulikia leo?`,
        ]), 'greet');
      }
      if (emojiOnly || /\b(thank|thanks|asante|bye|kwaheri|how are you|uko aje|who are you|wewe ni nani)\b/.test(low)
          || /^(ok|okay|sawa|fine|alright|cool|nice|great|yes|yeah|yep|ndio|ndiyo|no|nope|hapana)\b/.test(low)) {
        return reply(chatFallback(mem, raw), mem.lastIntent || 'chat');
      }
      if (link && !wantsService && !ctx0.qty) {
        return reply(pick(mem, [
          `Nimeipata link yako${mem.name ? ` ${mem.name}` : ''} 👍 Unataka niweke nini hapo — followers, likes ama views? Na ngapi?`,
          `Sawa, link iko. ${mem.platform || mem.service ? `Bado ni ${[mem.platform, mem.service].filter(Boolean).join(' ')}?` : 'Ni ya platform gani, na unataka service gani?'}`,
        ]), 'link');
      }
      if ((qtyOnly || swap) && (mem.platform || mem.service || ctx0.platform)) {
        // fall through to live price search with remembered context
      } else if (faq && !(wantsService && !/how (do|to|can)/.test(low))) {
        return reply(faq.text, faq.intent);
      }
    } else if (faq && !(wantsService && !/how (do|to|can)/.test(low)) && !/\b(balance|orders|status|confirm)\b/.test(low)) {
      return reply(faq.text, faq.intent);
    }

    if (!adezgainsConfigured()) {
      await react(isOwner ? '❌' : '✅');
      return reply(isOwner
        ? '❌ ADEZGAINS_API_KEY is not set on the bot host. Copy your key from ADEZGAINS > API page, set env ADEZGAINS_API_KEY, then redeploy.'
        : await (async () => { try { return await llmReply(mem, raw); } catch { return chatFallback(mem, raw); } })());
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

      const qty = parseQty(raw.replace(/https?:\/\/\S+/gi, ' ')) || (!isOwner ? (mem.qty || 0) : 0);
      let words = keywords(raw);
      if (!isOwner && (words.length < 2 || /^(what about|na|je|and|how about)\b/.test(low))) {
        words = [...new Set([ctx0.effPlatform, ctx0.effService, ...words].filter(Boolean))];
      }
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
        if (!isOwner) {
          try { return reply(await llmReply(mem, raw), 'chat'); }
          catch { return reply(chatFallback(mem, raw), 'chat'); }
        }
        await react('❌');
        return reply(`❌ No service matches "${words.join(' ')}". Try: ${p}smmai cheapest tiktok followers`);
      }

      if (isOwner) await react('✅');
      mem.lastServices = ranked.slice(0, 5).map(s => s.id);
      const lines = ranked.slice(0, 5).map(s => {
        const est = qty ? ` · ${qty} ≈ ${fmtKsh(Math.round(Number(s.coinsPer1000 || 0) * qty / 1000))}` : '';
        return `*${s.id}* ${s.name}\n${fmtKsh(s.coinsPer1000)}/1000${est} · min ${s.min} · max ${s.max}`;
      });
      const intro = isOwner ? '' : pick(mem, [
        `Sawa${mem.name ? ` ${mem.name}` : ''}, hizi ndizo bei za live 👇\n\n`,
        `Nimekuangalia${mem.name ? ` ${mem.name}` : ''} — cheapest options ni hizi:\n\n`,
        `Poa, hizi hapa 👇\n\n`,
      ]);
      const footer = isOwner
        ? `\n\nOrder: ${p}smmai order ${qty || 1000} ${words.join(' ')} <link>`
        : pick(mem, [
          `\n\nYa kwanza ndiyo cheapest. Ukiwa tayari, order hapa: ${SITE}/order — ama niambie quantity nikuhesabie jumla.`,
          `\n\nUnataka ngapi? Niambie quantity nikupe total, kisha una-order kwa ${SITE}/order`,
          `\n\nBalance huna bado? Top up M-Pesa kuanzia KSh 50: ${SITE}/pay`,
        ]);
      return reply(`${intro}${lines.join('\n\n')}${footer}`, 'price');
    } catch (e) {
      await react('❌');
      return reply(isOwner
        ? `❌ ${e.message || 'ADEZGAINS error. Try again.'}`
        : `❌ Sorry, I could not load that right now. Try again, or order here: ${SITE}/order\nHuman support: ${HUMAN}`);
    }
  },
};
