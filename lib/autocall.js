// lib/autocall.js — auto-answer incoming calls and talk a greeting.
//
// Two layers:
//  1. Real accept + talk: if the optional `baileys-voip` package is
//     installed (needs baileys >= 7.2 + node-datachannel + ffmpeg), the
//     call is answered, a TTS greeting is played into the call, then the
//     bot hangs up.
//  2. Fallback (current toxic-baileys fork): Baileys itself cannot accept
//     or carry calls, so the caller instantly gets the greeting as a
//     voice note + text message and the call is NOT rejected.
//
// Gate: `autocall` setting (.callon / .calloff), default OFF (.calloff).
// While autocall is ON, anticall never rejects (see lib/anticall.js).

import fs from 'fs';
import { voiceNoteMessage } from './audioFormat.js';
import os from 'os';
import path from 'path';

export const GREETING =
    process.env.AUTOCALL_GREETING ||
    'Hello! Welcome to ADEZ XMD. My owner, Arnold Adez, is not available right now. Please tell me your name, and send your message here. I will make sure he gets it. Thank you!';

let _greetingFile = null;

async function greetingAudioUrl() {
    const googleTTS = (await import('google-tts-api')).default;
    return googleTTS.getAudioUrl(GREETING, {
        lang: process.env.AUTOCALL_LANG || 'en',
        slow: false,
        host: 'https://translate.google.com',
    });
}

async function greetingFile() {
    if (_greetingFile && fs.existsSync(_greetingFile)) return _greetingFile;
    const url = await greetingAudioUrl();
    const res = await fetch(url);
    if (!res.ok) throw new Error(`TTS fetch ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    _greetingFile = path.join(os.tmpdir(), 'adez-xmd-greeting.mp3');
    fs.writeFileSync(_greetingFile, buf);
    return _greetingFile;
}

export function createAutocall({ getSettings, send, resolveJid, normalizeNumber }) {
    const seenCallIds = new Set();
    const greetedAt = new Map(); // callerNumber -> ts (anti-spam: 1 greeting / 5 min)
    let voip = null;
    let voipTried = false;

    async function initVoip(client) {
        if (voipTried) return voip;
        voipTried = true;
        try {
            const mod = await import('baileys-voip');
            const calls = mod.createCallManager(client);
            calls.on('incoming', async (offer) => {
                try {
                    const settings = await getSettings();
                    if (!settings?.autocall || offer.isGroup) return;
                    const call = await offer.accept();
                    await mod.entersState(call, mod.CallStatus.Active, 30_000);
                    const player = mod.createAudioPlayer({ behaviors: { noSubscriber: 'stop' } });
                    call.subscribe(player);
                    player.play(mod.createAudioResource(await greetingFile()));
                    // hang up after the greeting has had time to play
                    setTimeout(() => { call.hangup().catch(() => {}); }, 30_000);
                    const jid = offer.callerPn || offer.caller;
                    if (jid) send(jid, { text: `📞 ${GREETING}` }).catch(() => {});
                } catch (e) {
                    console.log('❌ [AUTOCALL voip]:', e?.message || e);
                }
            });
            voip = calls;
            console.log('✅ [AUTOCALL] baileys-voip active — calls will be answered with greeting audio');
        } catch {
            voip = null; // not installed / incompatible fork -> fallback below
        }
        return voip;
    }

    async function onCallStanza(json) {
        const settings = await getSettings();
        if (!settings?.autocall) return;
        if (voip) return; // voip manager answers; don't double-greet

        const content = json?.content?.[0];
        if (!content || content.tag !== 'offer') return;
        const callId = content?.attrs?.['call-id'];
        let callerJid = content?.attrs?.['call-creatorAlt'] || content?.attrs?.['call-creator'];
        if (!callId || !callerJid || callerJid.endsWith('@g.us')) return;
        if (seenCallIds.has(callId)) return;
        seenCallIds.add(callId);
        if (seenCallIds.size > 500) seenCallIds.delete(seenCallIds.values().next().value);

        callerJid = resolveJid?.(callerJid) || callerJid;
        const num = normalizeNumber?.(callerJid) || callerJid;
        const now = Date.now();
        if (now - (greetedAt.get(num) || 0) < 5 * 60 * 1000) return;
        greetedAt.set(num, now);

        // Talk: greeting voice note first, then the same words as text.
        // The call itself is left ringing (not rejected) so the owner can
        // still pick up on the phone.
        try {
            const url = await greetingAudioUrl();
            const res = await fetch(url);
            if (!res.ok) throw new Error(`TTS fetch ${res.status}`);
            const mp3 = Buffer.from(await res.arrayBuffer());
            await send(callerJid, await voiceNoteMessage(mp3));
        } catch (e) {
            console.log('❌ [AUTOCALL tts]:', e?.message || e);
        }
        try { await send(callerJid, { text: `📞 ${GREETING}` }); } catch {}
    }

    return { initVoip, onCallStanza, get voipActive() { return !!voip; } };
}

export default createAutocall;
