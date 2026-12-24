// AV1 akışı için yardımcılar.
//
// H.264/HEVC scrcpy akışı Annex B'dir (00 00 01 başlangıç kodları); AV1 ise OBU akışıdır — başlangıç kodu YOKTUR. Çözücü
// eskiden tanımadığı her şeyi H.264 sanıyordu: AV1 verisi H.264 olarak çözülmeye çalışılıp "Decoding error" veriyordu.

import { BitReader, writeSrgbTransfer } from './codecBits.js';

/** Main profil, 8 bit, seviye 5.1 (3200x1800'e kadar). Gerçek parametreler akış içindeki dizi başlığındadır. */
export const AV1_CODEC = 'av01.0.13M.08';

/** Veri Annex B (00 00 01 / 00 00 00 01 ile başlıyor) mı? */
export function isAnnexB(data) {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  return u8.length >= 4 && u8[0] === 0 && u8[1] === 0 && (u8[2] === 1 || (u8[2] === 0 && u8[3] === 1));
}

const OBU_SEQUENCE_HEADER = 1;

/** The sequence header's payload (a view into `u8`), or null. */
function findSequenceHeader(u8) {
  for (let i = 0; i < u8.length;) {
    const header = u8[i];
    i += header & 4 ? 2 : 1; // extension byte
    let size = u8.length - i;
    if (header & 2) { // has_size_field: leb128
      size = 0;
      for (let shift = 0; shift < 35; shift += 7) {
        const byte = u8[i++];
        size += (byte & 0x7f) * 2 ** shift;
        if (!(byte & 0x80)) break;
      }
    }
    if (((header >> 3) & 15) === OBU_SEQUENCE_HEADER) return u8.subarray(i, i + size);
    i += size;
  }
  return null;
}

/** Bit position of transfer_characteristics in a sequence header (AV1 spec 5.5); -1 when it has no colour description. */
function transferBitPosition(r) {
  const profile = r.bits(3);
  r.skip(1); // still_picture
  const reduced = r.bit();
  if (reduced) r.skip(5); // level
  else {
    let delayBits = 0;
    if (r.bit()) { // timing_info
      r.skip(64);
      if (r.bit()) r.ue(); // uvlc: read like ue(v)
      if (r.bit()) { // decoder_model_info
        delayBits = r.bits(5) + 1;
        r.skip(42);
      }
    }
    const displayDelay = r.bit();
    for (let i = r.bits(5); i >= 0; i--) { // operating points
      r.skip(12);
      if (r.bits(5) > 7) r.skip(1); // level, tier
      if (delayBits && r.bit()) r.skip(2 * delayBits + 1);
      if (displayDelay && r.bit()) r.skip(4);
    }
  }
  const sizeBits = r.bits(4) + 1 + r.bits(4) + 1;
  r.skip(sizeBits); // width, height
  if (!reduced && r.bit()) r.skip(7); // frame ids
  r.skip(3); // 128 superblock, filter_intra, intra_edge_filter
  if (!reduced) {
    r.skip(4); // interintra, masked, warped, dual_filter
    const orderHint = r.bit();
    if (orderHint) r.skip(2); // jnt_comp, ref_frame_mvs
    const screenContent = r.bit() || r.bit(); // chosen per frame, or forced on / off
    if (screenContent && !r.bit()) r.skip(1); // integer_mv
    if (orderHint) r.skip(3);
  }
  r.skip(3); // superres, cdef, restoration
  const highDepth = r.bit();
  if (profile === 2 && highDepth) r.skip(1); // twelve_bit
  if (profile !== 1) r.skip(1); // mono_chrome
  if (!r.bit()) return -1; // color_description_present
  r.skip(8); // color_primaries
  return r.pos;
}

/**
 * A keyframe with its BT.709 / BT.601 transfer label changed to sRGB (why: codecBits.js); anything else comes back as it is.
 * AV1 has no separate config packet with it: every keyframe carries its own sequence header.
 */
export function labelAv1AsSrgb(data) {
  try {
    const copy = new Uint8Array(data); // copies a Uint8Array
    const header = findSequenceHeader(copy);
    return header && writeSrgbTransfer(header, transferBitPosition(new BitReader(header))) ? copy : data;
  } catch {
    return data;
  }
}
