// H.264 SPS: only where its colour label is (why it is changed: codecBits.js).

import { findNal, labelNalAsSrgb, vuiTransferPosition } from './codecBits.js';

const NAL_SPS = 7;
// Profiles whose SPS carries the chroma format, bit depths and scaling lists.
const HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 134, 135, 138, 139]);

function skipScalingList(r, size) {
  let last = 8;
  let next = 8;
  for (let i = 0; i < size; i++) {
    if (next !== 0) next = (last + r.se() + 256) % 256;
    if (next !== 0) last = next;
  }
}

function transferBitPosition(r) {
  r.skip(8); // NAL header
  const profile = r.bits(8);
  r.skip(16); // constraint flags, level
  r.ue(); // seq_parameter_set_id
  if (HIGH_PROFILES.has(profile)) {
    const chroma = r.ue();
    if (chroma === 3) r.skip(1); // separate_colour_plane
    r.ue(); r.ue(); // bit depths
    r.skip(1); // qpprime_y_zero_transform_bypass
    if (r.bit()) for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) if (r.bit()) skipScalingList(r, i < 6 ? 16 : 64);
  }
  r.ue(); // log2_max_frame_num
  const pocType = r.ue();
  if (pocType === 0) r.ue();
  else if (pocType === 1) {
    r.skip(1);
    r.ue(); r.ue();
    for (let i = r.ue(); i > 0; i--) r.ue();
  }
  r.ue(); // max_num_ref_frames
  r.skip(1); // gaps_in_frame_num_allowed
  r.ue(); r.ue(); // width, height in macroblocks
  if (!r.bit()) r.skip(1); // frame_mbs_only, else mb_adaptive_frame_field
  r.skip(1); // direct_8x8_inference
  if (r.bit()) { r.ue(); r.ue(); r.ue(); r.ue(); } // cropping
  return vuiTransferPosition(r);
}

/** Config packet (Annex B) with its BT.709 / BT.601 transfer label changed to sRGB; anything else comes back as it is. */
export const labelAvcAsSrgb = (data) => labelNalAsSrgb(data, findNal(data, (first) => (first & 0x1f) === NAL_SPS), transferBitPosition);
