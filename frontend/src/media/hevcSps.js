import { BitReader, findNal, labelNalAsSrgb, unescape, vuiTransferPosition } from './codecBits.js';
// HEVC (H.265) SPS'ten kodlanmış görüntü boyutunu okur (Annex B baytlarından).
//
// Neden: WebView2'nin HEVC çözücüsü, VideoDecoderConfig'te codedWidth/codedHeight verilmeyince ve akış içinde SPS
// değişince (scrcpy flex resize: yeni boyut yalnız keyframe içindeki SPS'te gelir, ayrı yapılandırma paketi YOKTUR)
// eski/varsayılan boyutta (1280x720) kare üretmeye devam ediyordu — Chrome'da görülmeyen bir fark. Boyutu SPS'ten
// okuyup çözücüyü o boyutla yapılandırmak spesifikasyona uygun yoldur (tangoadb: "decoder parses the new config").

const NAL_SPS = 33;

/** Annex B akışındaki ilk HEVC SPS NAL'ının (başlık dahil) baytlarını döner; yoksa null. */
export const findHevcSps = (data) => findNal(data, (first) => ((first >> 1) & 0x3f) === NAL_SPS);

/** profile_tier_level(1, maxSubLayersMinus1) — yalnız atlanır. */
function skipProfileTierLevel(r, maxSubLayersMinus1) {
  r.skip(88); // general: 2+1+5 + 32 + 4 + 43 + 1 = 88 bit
  r.skip(8); // general_level_idc
  const profilePresent = [];
  const levelPresent = [];
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    profilePresent.push(r.bit());
    levelPresent.push(r.bit());
  }
  if (maxSubLayersMinus1 > 0) r.skip(2 * (8 - maxSubLayersMinus1)); // reserved_zero_2bits
  for (let i = 0; i < maxSubLayersMinus1; i++) {
    if (profilePresent[i]) r.skip(88);
    if (levelPresent[i]) r.skip(8);
  }
}

/** SPS'in başından kırpma penceresinin sonuna kadar okur; okuyucu hemen ardında (bit_depth_luma) kalır. */
function readSpsHead(r) {
  r.skip(16); // NAL başlığı
  r.skip(4); // sps_video_parameter_set_id
  const maxSubLayersMinus1 = r.bits(3);
  r.skip(1); // sps_temporal_id_nesting_flag
  skipProfileTierLevel(r, maxSubLayersMinus1);
  r.ue(); // sps_seq_parameter_set_id
  const chroma = r.ue();
  if (chroma === 3) r.skip(1); // separate_colour_plane_flag
  const picW = r.ue();
  const picH = r.ue();
  let width = picW;
  let height = picH;
  if (r.bit()) {
    const subW = chroma === 1 || chroma === 2 ? 2 : 1;
    const subH = chroma === 1 ? 2 : 1;
    const left = r.ue();
    const right = r.ue();
    const top = r.ue();
    const bottom = r.ue();
    width = picW - subW * (left + right);
    height = picH - subH * (top + bottom);
  }
  return { maxSubLayersMinus1, width, height };
}

/**
 * Bir HEVC SPS NAL'ından (2 baytlık NAL başlığı dahil) görüntü boyutu: { width, height } (kırpma penceresi uygulanmış),
 * ayrıştırılamazsa null.
 */
export function parseHevcSpsSize(nal) {
  try {
    const { width, height } = readSpsHead(new BitReader(unescape(nal)));
    if (!(width > 0) || !(height > 0) || width > 16384 || height > 16384) return null;
    return { width, height };
  } catch {
    return null;
  }
}

/** scaling_list_data() — skipped only. se(v) takes as many bits as ue(v). */
function skipScalingLists(r) {
  for (let sizeId = 0; sizeId < 4; sizeId++) {
    for (let matrixId = 0; matrixId < 6; matrixId += sizeId === 3 ? 3 : 1) {
      if (!r.bit()) {
        r.ue();
        continue;
      }
      if (sizeId > 1) r.ue();
      for (let i = Math.min(64, 1 << (4 + (sizeId << 1))); i > 0; i--) r.ue();
    }
  }
}

/** st_ref_pic_set(index): the set's POC deltas, nearest past first, then nearest future (a later set may be coded from them). */
function readRefPicSet(r, index, previous) {
  if (index > 0 && r.bit()) {
    const negative = r.bit();
    const delta = (r.ue() + 1) * (negative ? -1 : 1);
    const kept = [];
    for (const from of [...previous, 0]) {
      const used = r.bit();
      if ((used || r.bit()) && from + delta !== 0) kept.push(from + delta);
    }
    return [...kept.filter((d) => d < 0).sort((x, y) => y - x), ...kept.filter((d) => d > 0).sort((x, y) => x - y)];
  }
  const counts = [r.ue(), r.ue()];
  const deltas = [];
  counts.forEach((count, side) => {
    let poc = 0;
    for (let i = 0; i < count; i++) {
      poc += (r.ue() + 1) * (side === 0 ? -1 : 1);
      r.skip(1); // used_by_curr_pic
      deltas.push(poc);
    }
  });
  return deltas;
}

/** Bit position of transfer_characteristics, read from the start of an unescaped SPS; -1 when the stream carries no colour description. */
function transferBitPosition(r) {
  const { maxSubLayersMinus1 } = readSpsHead(r);
  r.ue(); r.ue(); // bit depths
  const pocBits = r.ue() + 4;
  for (let i = r.bit() ? 0 : maxSubLayersMinus1; i <= maxSubLayersMinus1; i++) { r.ue(); r.ue(); r.ue(); }
  for (let i = 0; i < 6; i++) r.ue(); // block sizes and transform depths
  if (r.bit() && r.bit()) skipScalingLists(r);
  r.skip(2); // amp, sample_adaptive_offset
  if (r.bit()) { r.skip(8); r.ue(); r.ue(); r.skip(1); } // pcm
  const sets = r.ue();
  if (sets > 64) return -1;
  for (let i = 0, previous = []; i < sets; i++) previous = readRefPicSet(r, i, previous);
  if (r.bit()) for (let i = r.ue(); i > 0; i--) r.skip(pocBits + 1); // long-term pictures
  r.skip(2); // temporal_mvp, strong_intra_smoothing
  return vuiTransferPosition(r);
}

/** Config packet (Annex B) with its BT.709 / BT.601 transfer label changed to sRGB (why: codecBits.js); anything else comes back as it is. */
export const labelHevcAsSrgb = (data) => labelNalAsSrgb(data, findHevcSps(data), transferBitPosition);

/** Annex B verisindeki (varsa) ilk SPS'in boyutu. */
export function hevcSizeFromAnnexB(data) {
  const sps = findHevcSps(data);
  return sps ? parseHevcSpsSize(sps) : null;
}
