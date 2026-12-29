// .smmai ON = auto-reply to any client DM text, no command needed.
// Plain DM text ("how do I order?", "cheapest tiktok followers", "hi")
// is answered by the same ADEZGAINS support brain as .smmai.
// Guards: DM only (never groups), never the bot's own messages, never
// owner/dev numbers (they keep full .smmai command access — and a plain
// "yes" from an owner must never confirm/spend), never prefixed commands.
import smmai from '../plugins/Owner/smmai.js';
import { isOwnSent } from '../lib/ownMessages.js';

const PREFIXES = ['.', '!', '#', '/', '$', '?', '+', '-', '*', '~', '@', '%', '&', '^', '=', '|'];
const _seen = new Map(); // msgId -> ts, dedupe re-deliveries

export function smmaiAutoOn(settings) {
  // Default ON, same as the .smmai command toggle (.smmai off pauses it).
  return settings?.smmai !== false && settings?.smmai !== 'false' && settings?.smmai !== 0;
}

export default async function smmaiAuto({ client, m, settings, body, prefix, isDev, Owner, itsMe, cmdRan }) {
  try {
    if (!smmaiAutoOn(settings)) return false;
    if (cmdRan) return false;
    if (!m || m.isGroup) return false;
    const chat = String(m.chat || m.key?.remoteJid || '');
    if (!chat.endsWith('@s.whatsapp.net') && !chat.endsWith('@lid')) return false;
    if (m.key?.fromMe || m.fromMe || itsMe || Owner || isDev) return false;
    const text = String(
      m.message?.conversation
      || m.message?.extendedTextMessage?.text
      || m.message?.ephemeralMessage?.message?.conversation
      || m.message?.ephemeralMessage?.message?.extendedTextMessage?.text
      || ''
    ).trim();
    if (!text) return false;
    if (PREFIXES.some(p => text.startsWith(p))) return false; // commands stay commands
    if (isOwnSent({ jid: chat, id: m.key?.id, text })) return false;
    const id = m.key?.id;
    if (id) {
      const now = Date.now();
      if (_seen.has(id)) return false;
      _seen.set(id, now);
      if (_seen.size > 500) for (const [k, ts] of _seen) if (now - ts > 3600000) _seen.delete(k);
    }
    await smmai.run({ client, m, text, prefix: prefix || '.', isDev: false, Owner: false, itsMe: false });
    return true;
  } catch (e) {
    console.log('❌ [SMMAI-AUTO]:', e?.message || e);
    return false;
  }
}
