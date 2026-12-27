// What the settings say about each video codec, from the backend's report (state/videoCodecStore.js). Pure: the settings page draws the
// table and marks its cards with it, the quick settings (taskbar and tray) get their one-line hints from it.

import { t } from '../i18n/index.js';

export const CODEC_NAMES = { h265: 'H.265', h264: 'H.264', av1: 'AV1' };
export const VIDEO_CODECS = ['h265', 'h264', 'av1'];

const PHONE_WORDS = { hw: t('codec.hw'), hybrid: t('codec.hybrid'), sw: t('codec.sw'), missing: t('codec.missing'), unknown: t('codec.unknown') };
const PC_WORDS = { yes: t('codec.decodes'), no: t('codec.cannot_decode'), unknown: t('codec.unknown') };

const knownEncoders = (report) => (report?.phone === 'known' && Object.keys(report.encoders ?? {}).length > 0 ? report.encoders : null);

/**
 * One codec: how the phone encodes it, whether this computer decodes it, and what stands in the way of choosing it.
 * `phone`: hw | hybrid | sw | missing | unknown · `pc`: yes | no | unknown · `blocked`: phone | pc | null · `used`: the codec a stream
 * is really asked for when this one is chosen. While something is unknown it blocks nothing.
 */
export function codecSupport(report, codec) {
  const encoders = knownEncoders(report);
  const phone = encoders ? encoders[codec] ?? 'missing' : 'unknown';
  const pc = report?.decodable ? (report.decodable.includes(codec) ? 'yes' : 'no') : 'unknown';
  return { codec, phone, pc, blocked: phone === 'missing' ? 'phone' : pc === 'no' ? 'pc' : null, used: report?.used?.[codec] ?? codec };
}

/** The table's rows, in words. */
export const codecRows = (report) => VIDEO_CODECS.map((codec) => {
  const support = codecSupport(report, codec);
  return { ...support, name: CODEC_NAMES[codec], phoneText: PHONE_WORDS[support.phone], pcText: PC_WORDS[support.pc] };
});

/** Why the table does not know the phone's side yet; '' once it does. */
export function phoneNote(report) {
  if (!report || knownEncoders(report)) return '';
  return { none: t('codec.note_none'), asking: t('codec.note_asking') }[report.phone] ?? t('codec.note_silent');
}

/** What "Automatic" takes now. null while there is no phone to say it of. */
export const autoCodec = (report) => (report && ['known', 'silent'].includes(report.phone) ? report.used?.auto ?? null : null);

const nameOf = (codec) => CODEC_NAMES[codec] ?? codec;

function whyNot({ codec, blocked }) {
  return blocked === 'phone' ? t('codec.no_encoder', { codec: nameOf(codec) }) : t('codec.no_decoder', { codec: nameOf(codec) });
}

/** The settings page's cards: what is taken now, what cannot be chosen and why, what costs the phone more. */
export function codecCards(options, report, chosen) {
  if (!report) return options;
  return options.map((option) => {
    if (option.value === 'auto') {
      const now = autoCodec(report);
      return now ? { ...option, tag: t('codec.now', { codec: nameOf(now) }) } : option;
    }
    const support = codecSupport(report, option.value);
    const instead = option.value === chosen && support.used !== option.value ? t('codec.instead', { codec: nameOf(support.used) }) : '';
    if (support.blocked) {
      return {
        ...option,
        unavailable: true,
        tag: support.blocked === 'phone' ? t('codec.tag_phone') : t('codec.tag_pc'),
        description: [whyNot(support), instead].filter(Boolean).join(' '),
      };
    }
    if (instead) return { ...option, description: `${t('codec.failed', { codec: nameOf(option.value) })} ${instead}` };
    if (support.phone === 'sw') return { ...option, tag: t('codec.sw'), description: t('codec.software_note') };
    return option;
  });
}

/** The quick settings' tiles: the name stays, the line under the tiles says the rest in one short sentence. */
export function codecTiles(options, report, chosen) {
  if (!report) return options;
  return options.map((option) => {
    if (option.value === 'auto') {
      const now = autoCodec(report);
      return { ...option, hint: now ? t('codec.now', { codec: nameOf(now) }) : phoneNote(report) };
    }
    const support = codecSupport(report, option.value);
    const [row] = codecRows(report).filter((r) => r.codec === option.value);
    const facts = [
      { name: t('common.telefon'), text: row.phoneText, tone: { hw: 'good', sw: 'bad' }[support.phone] },
      { name: t('common.bilgisayar'), text: row.pcText },
    ];
    let hint = support.blocked ? whyNot(support) : '';
    if (option.value === chosen && support.used !== option.value) {
      const lacks = support.blocked && t(support.blocked === 'phone' ? 'codec.tag_phone' : 'codec.tag_pc');
      hint = lacks ? `${lacks} · ${t('codec.now', { codec: nameOf(support.used) })}` : t('codec.instead', { codec: nameOf(support.used) });
    }
    return { ...option, unavailable: Boolean(support.blocked), ...(hint ? { hint } : { hint: facts.map(({ name, text }) => `${name}: ${text}`).join(' · '), facts }) };
  });
}
