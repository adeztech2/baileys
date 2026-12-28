// .upt — developer-only update broadcast to everyone deploying ADEZ XMD.
// Posts to the official ADEZ XMD channel; every deployment forwards it to
// its owner (see lib/upt.js). Only Arnold Adez (developer) can use it.
import { broadcastUpdate, quotedKind } from '../../lib/upt.js';

export default {
  name: 'upt',
  aliases: ['updatebroadcast', 'devupdate'],
  description: 'Developer: send an update to all ADEZ XMD deployers',
  run: async (context) => {
    const { client, m, text, prefix, isDev } = context;
    const react = (emoji) => client.sendMessage(m.chat, { react: { text: emoji, key: m.reactKey } }).catch(() => {});
    await react('⌛');

    if (!isDev) {
      await react('❌');
      return client.sendMessage(m.chat, {
        text: '❌ .upt is developer only. Only Arnold Adez can send updates to ADEZ XMD deployers.',
      });
    }

    const kind = quotedKind(m.quoted);
    if (!String(text || '').trim() && !kind) {
      await react('❌');
      return client.sendMessage(m.chat, {
        text: `❌ Usage: ${prefix || '.'}upt <update text>\nOr reply to a document, file, app, audio, text, video, image or sticker with ${prefix || '.'}upt (add a caption after it if you want).`,
      });
    }

    try {
      const { kind: sentKind } = await broadcastUpdate(client, { text, quoted: m.quoted });
      await react('✅');
      return client.sendMessage(m.chat, {
        text: `✅ Update posted to the official ADEZ XMD channel (${sentKind}). Every ADEZ XMD deployment will forward it to its owner.`,
      });
    } catch (e) {
      await react('❌');
      return client.sendMessage(m.chat, {
        text: `❌ Update not sent: ${e?.message || 'channel post failed'}. Make sure this bot number is an admin of the official ADEZ XMD channel, then try again.`,
      });
    }
  },
};
