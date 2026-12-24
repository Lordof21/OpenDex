import { t } from '../i18n/index.js';
// Bit-level reading of codec headers (HEVC / H.264 SPS, AV1 sequence header), and the one edit made to them: the colour label.
//
// Why the edit: WebView2 / Edge take a BT.709 or BT.601 transfer label as gamma 2.2 (the VideoFrame says `transfer: null`) and the canvas
// then draws dark tones too dark (13 → 5, 30 → 24), while Chrome draws them as they are. The phone encodes its sRGB screen without
// converting, so sRGB is what the numbers really are. VideoDecoderConfig.colorSpace does not help: a label in the stream wins over it.
// Measured (Edge 159, WebView2 158): only HEVC is drawn too dark. H.264 and AV1 were right before the edit and stay right after it; they
// are relabelled as well so that every codec reaches the canvas with the same label.

/** The first NAL unit (header included) in Annex B data whose first byte satisfies `matches`; null when there is none. */
export function findNal(data, matches) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  const n = u8.length;
  for (let i = 0; i + 4 < n; i++) {
    if (u8[i] !== 0 || u8[i + 1] !== 0) continue;
    let start = -1;
    if (u8[i + 2] === 1) start = i + 3;
    else if (u8[i + 2] === 0 && u8[i + 3] === 1) start = i + 4;
    if (start < 0 || start + 2 >= n) continue;
    if (!matches(u8[start])) continue;
    let end = n;
    for (let j = start + 2; j + 2 < n; j++) {
      if (u8[j] === 0 && u8[j + 1] === 0 && (u8[j + 2] === 1 || (u8[j + 2] === 0 && j + 3 < n && u8[j + 3] === 1))) {
        end = j;
        break;
      }
    }
    return u8.subarray(start, end);
  }
  return null;
}

/** NAL yükünden emülasyon önleme baytlarını (00 00 03 → 00 00) çıkarır. */
export function unescape(nal) {
  const out = new Uint8Array(nal.length);
  let o = 0;
  let zeros = 0;
  for (let i = 0; i < nal.length; i++) {
    const b = nal[i];
    if (zeros >= 2 && b === 3) {
      zeros = 0;
      continue;
    }
    out[o++] = b;
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, o);
}

export class BitReader {
  constructor(bytes) {
    this.b = bytes;
    this.pos = 0;
  }

  bit() {
    const byte = this.b[this.pos >> 3];
    if (byte === undefined) throw new RangeError('SPS bitleri bitti');
    const v = (byte >> (7 - (this.pos & 7))) & 1;
    this.pos += 1;
    return v;
  }

  bits(n) {
    let v = 0;
    for (let i = 0; i < n; i++) v = v * 2 + this.bit();
    return v;
  }

  skip(n) {
    this.pos += n;
  }

  ue() {
    let zeros = 0;
    while (this.bit() === 0) {
      zeros += 1;
      if (zeros > 31) throw new RangeError(t('media.gecersiz_ue_v'));
    }
    return (2 ** zeros) - 1 + this.bits(zeros);
  }

  se() {
    const k = this.ue();
    return k % 2 ? (k + 1) / 2 : -k / 2;
  }
}

/** The inverse of unescape: 00 00 followed by 00..03 gets a 03 in between. */
function escape(rbsp) {
  const out = [];
  let zeros = 0;
  for (const b of rbsp) {
    if (zeros >= 2 && b <= 3) {
      out.push(3);
      zeros = 0;
    }
    out.push(b);
    zeros = b === 0 ? zeros + 1 : 0;
  }
  return out;
}

/** From vui_parameters_present_flag on (the same bits in H.264 and HEVC): where transfer_characteristics is, -1 when not present. */
export function vuiTransferPosition(r) {
  if (!r.bit()) return -1; // vui_parameters_present
  if (r.bit() && r.bits(8) === 255) r.skip(32); // aspect ratio
  if (r.bit()) r.skip(1); // overscan
  if (!r.bit()) return -1; // video_signal_type_present
  r.skip(4); // video_format, full_range
  if (!r.bit()) return -1; // colour_description_present
  r.skip(8); // colour_primaries
  return r.pos;
}

const TRANSFER_BT709 = 1;
const TRANSFER_BT601 = 6;
const TRANSFER_SRGB = 13;

/** Turns the 8-bit transfer label at bit `at` into sRGB, in place. False (nothing written) unless it was BT.709 / BT.601. */
export function writeSrgbTransfer(bytes, at) {
  if (at < 0) return false;
  const r = new BitReader(bytes);
  r.skip(at);
  const transfer = r.bits(8);
  if (transfer !== TRANSFER_BT709 && transfer !== TRANSFER_BT601) return false;
  for (let i = 0; i < 8; i++) {
    const mask = 0x80 >> ((at + i) & 7);
    if ((TRANSFER_SRGB >> (7 - i)) & 1) bytes[(at + i) >> 3] |= mask;
    else bytes[(at + i) >> 3] &= ~mask;
  }
  return true;
}

/**
 * Annex B `data` with the label of its SPS `nal` (a view into it, or null) changed to sRGB; `data` itself when there is nothing to change or
 * the SPS cannot be read. `positionOf(reader)` finds the label.
 */
export function labelNalAsSrgb(data, nal, positionOf) {
  if (!nal) return data;
  try {
    const rbsp = unescape(nal);
    if (!writeSrgbTransfer(rbsp, positionOf(new BitReader(rbsp)))) return data;
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    const start = nal.byteOffset - u8.byteOffset;
    return Uint8Array.from([...u8.subarray(0, start), ...escape(rbsp), ...u8.subarray(start + nal.length)]);
  } catch {
    return data;
  }
}
