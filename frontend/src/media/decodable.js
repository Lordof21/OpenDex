// Which video codecs this computer really decodes, best first: the phone is asked to send one of them ("auto" is the best of these).
//
// Found by decoding one small picture per codec, the way the windows do (videoDecoder.js): `isConfigSupported` says yes to codecs whose
// decoder is missing or takes another wrapping. The answer goes to the backend, which picks the codec of every stream. A codec that
// fails later, in a window, is taken off the list and the open windows start again with the next one.

import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';
import { platform } from '../lib/platform.js';
import { AV1_CODEC } from './av1.js';
import { avcConfig, hevcConfig, toLengthPrefixed } from './annexB.js';

/** One grey 320×192 key frame each, parameter sets included (made with ffmpeg). */
const PICTURES = {
  h265:
    'AAAAAUABDAH//wFgAAADALAAAAMAAAMAnCwJAAAAAUIBAQFgAAADALAAAAMAAAMAnKAKCAwXLkkKVkuP/AAEAAWoCAgIIAAAAwAgAAADA9iAAAAAAUQB' +
    '4PWAmSAAAAABKAGvwPilWxr8gDSxXHEsUABYAfIpAAADAAADAAADAA4o',
  h264:
    'AAAAAWdCwAuVoFBmhAAAAwAEAAADAAg2giEagAAAAAFozjyAAAABZYiAS8mK33333333333333333331111111111111111111111111111111111111' +
    '11111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111111' +
    '11111111111111111111111111111111111111111111111111111111111111111114',
  av1:
    'EgAKCwAAAAQ8/vza+QBAMhUQAJAAAACgACABtTTPMgsAadwY14A=',
};
/** Best first. AV1 is last: phones mostly encode it in software. */
const PREFERENCE = ['h265', 'h264', 'av1'];
const PATIENCE_MS = 4000;

const bytesOf = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** True when this engine turns the codec's test picture into a frame. Never rejects. */
export function decodes(codec, { repack = platform().engine === 'WebKitGTK' } = {}) {
  if (typeof VideoDecoder === 'undefined') return Promise.resolve(false);
  return new Promise((resolve) => {
    let decoder = null;
    let timer = null;
    const finish = (ok) => {
      clearTimeout(timer);
      try { if (decoder?.state !== 'closed') decoder?.close(); } catch { /* already gone */ }
      resolve(ok);
    };
    timer = setTimeout(() => finish(false), PATIENCE_MS);
    try {
      let data = bytesOf(PICTURES[codec]);
      const annexB = codec !== 'av1';
      const packed = annexB ? (codec === 'h265' ? hevcConfig(data) : avcConfig(data)) : null;
      if (annexB && repack) data = toLengthPrefixed(data);
      decoder = new VideoDecoder({
        output: (frame) => {
          const ok = frame.displayWidth === 320 && frame.displayHeight === 192;
          frame.close();
          finish(ok);
        },
        error: () => finish(false),
      });
      decoder.configure({
        codec: packed?.codec ?? AV1_CODEC,
        codedWidth: 320,
        codedHeight: 192,
        optimizeForLatency: true,
        ...(repack && packed && { description: packed.description }),
      });
      decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data }));
      decoder.flush().then(() => finish(false), () => finish(false)); // flushed and no picture came
    } catch {
      finish(false);
    }
  });
}

let known = null; // the list as last told to the backend

const tell = (codecs) => api.post('/api/system/decodable', { codecs });

/** Tries every codec and tells the backend. Returns { h265, h264, av1 }. */
export async function measureDecodable() {
  const results = await Promise.all(PREFERENCE.map((codec) => decodes(codec)));
  known = PREFERENCE.filter((_, i) => results[i]);
  logger.info('decode', 'çözülebilen kodekler', { codecs: known, engine: platform().engine });
  if (known.length) await tell(known).catch((err) => logger.warn('decode', 'kodek listesi iletilemedi', err));
  return Object.fromEntries(PREFERENCE.map((codec, i) => [codec, results[i]]));
}

/** A window could not go on with `codec`: the phone sends the next one from now on. The last one left is never dropped. */
export async function dropCodec(codec) {
  const left = (known ?? PREFERENCE).filter((c) => c !== codec);
  if (!left.length || (known && !known.includes(codec))) return false;
  known = left;
  logger.warn('decode', `${codec} çözülemiyor, sıradaki kodeğe geçiliyor`, { next: left[0] });
  await tell(left).catch((err) => logger.warn('decode', 'kodek listesi iletilemedi', err));
  return true;
}
