// H.264 / HEVC in the form WebKitGTK takes them. The phone sends Annex B (start codes, parameter sets as NAL units); WebKitGTK's decoder
// hands everything to GStreamer as "avc" / "hvc1", which is the MP4 form: the parameter sets apart (avcC / hvcC, `description` in
// WebCodecs) and a 4-byte length before each NAL unit. Same picture data, other wrapping: nothing is re-encoded.
// The other engines take Annex B as it is and keep getting it.

import { BitReader, unescape } from './codecBits.js';

/** Every NAL unit in Annex B data, as views into it, without start codes and without the zero bytes that may trail one. */
export function splitNals(data) {
  const n = data.length;
  const nals = [];
  let start = -1;
  const close = (end) => {
    if (start < 0) return;
    let stop = end;
    while (stop > start && data[stop - 1] === 0) stop -= 1; // a NAL unit never ends in 00
    if (stop > start) nals.push(data.subarray(start, stop));
  };
  // Where the third byte is above 1 no start code can begin in these three: most of a frame is skipped three bytes at a time.
  for (let i = 2; i < n;) {
    if (data[i] > 1) i += 3;
    else if (data[i] === 1) {
      if (data[i - 1] === 0 && data[i - 2] === 0) {
        close(i - 2);
        start = i + 1;
      }
      i += 3;
    } else i += 1;
  }
  close(n);
  return nals;
}

/** Annex B → each NAL unit behind its length (4 bytes, big-endian). */
export function toLengthPrefixed(data) {
  const nals = splitNals(data);
  const out = new Uint8Array(nals.reduce((sum, nal) => sum + 4 + nal.length, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const nal of nals) {
    view.setUint32(at, nal.length);
    out.set(nal, at + 4);
    at += 4 + nal.length;
  }
  return out;
}

const withLength = (nal) => [nal.length >> 8, nal.length & 255, ...nal];
const hex = (byte) => byte.toString(16).padStart(2, '0');

const AVC_HIGH = new Set([100, 110, 122, 144]);

/** H.264 config packet → { codec, description } (avcC, ISO/IEC 14496-15 5.3.3.1); null without an SPS and a PPS. */
export function avcConfig(data) {
  const nals = splitNals(data);
  const sps = nals.filter((nal) => (nal[0] & 31) === 7);
  const pps = nals.filter((nal) => (nal[0] & 31) === 8);
  if (!sps.length || !pps.length || sps[0].length < 4) return null;
  const [, profile, compat, level] = sps[0];
  const out = [1, profile, compat, level, 0xff, 0xe0 | sps.length, ...sps.flatMap(withLength), pps.length, ...pps.flatMap(withLength)];
  if (AVC_HIGH.has(profile)) {
    const r = new BitReader(unescape(sps[0]));
    r.skip(32); // header, profile, constraints, level
    r.ue(); // seq_parameter_set_id
    const chroma = r.ue();
    if (chroma === 3) r.skip(1);
    out.push(0xfc | chroma, 0xf8 | r.ue(), 0xf8 | r.ue(), 0);
  }
  return { codec: `avc1.${hex(profile)}${hex(compat)}${hex(level)}`, description: Uint8Array.from(out) };
}

const HEVC_SETS = [32, 33, 34]; // VPS, SPS, PPS

/** HEVC config packet → { codec, description } (hvcC, ISO/IEC 14496-15 8.3.3.1); null without all three parameter sets. */
export function hevcConfig(data) {
  const nals = splitNals(data);
  const sets = HEVC_SETS.map((type) => nals.filter((nal) => ((nal[0] >> 1) & 63) === type));
  if (sets.some((list) => !list.length)) return null;
  const sps = unescape(sets[1][0]);
  // profile_tier_level starts after the 2-byte NAL header and one byte of ids: profile, 4 bytes of flags, 6 of constraints, level.
  const tierLevel = sps.subarray(3, 15);
  if (tierLevel.length < 12) return null;
  const subLayers = ((sps[2] >> 1) & 7) + 1;
  const r = new BitReader(sps);
  r.skip(16 + 8 + 96);
  if (subLayers > 1) {
    const present = Array.from({ length: subLayers - 1 }, () => [r.bit(), r.bit()]);
    r.skip(2 * (9 - subLayers));
    present.forEach(([profile, level]) => r.skip((profile ? 88 : 0) + (level ? 8 : 0)));
  }
  r.ue(); // sps_seq_parameter_set_id
  const chroma = r.ue();
  if (chroma === 3) r.skip(1);
  r.ue(); r.ue(); // width, height
  if (r.bit()) { r.ue(); r.ue(); r.ue(); r.ue(); } // cropping
  const [luma, colour] = [r.ue(), r.ue()]; // bit depths - 8
  const description = Uint8Array.from([
    1, ...tierLevel,
    0xf0, 0, 0xfc, // no minimum segmentation, parallelism not known
    0xfc | chroma, 0xf8 | luma, 0xf8 | colour,
    0, 0, // average frame rate: not said
    (subLayers << 3) | ((sps[2] & 1) << 2) | 3, // temporal layers, nested, 4-byte lengths
    sets.length,
    ...sets.flatMap((list, i) => [0x80 | HEVC_SETS[i], list.length >> 8, list.length & 255, ...list.flatMap(withLength)]),
  ]);
  return { codec: hevcCodec(tierLevel), description };
}

/** The `hvc1.…` name of a profile_tier_level (ISO/IEC 14496-15 Annex E). */
function hevcCodec(tierLevel) {
  const [first, a, b, c, d] = tierLevel;
  let flags = ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
  let reversed = 0;
  for (let i = 0; i < 32; i++) {
    reversed = ((reversed << 1) | (flags & 1)) >>> 0;
    flags >>>= 1;
  }
  const constraints = [...tierLevel.subarray(5, 11)];
  while (constraints.length && constraints.at(-1) === 0) constraints.pop();
  return [
    'hvc1',
    `${['', 'A', 'B', 'C'][first >> 6]}${first & 31}`,
    reversed.toString(16).toUpperCase(),
    `${first & 32 ? 'H' : 'L'}${tierLevel[11]}`,
    ...constraints.map((byte) => byte.toString(16).toUpperCase()),
  ].join('.');
}
