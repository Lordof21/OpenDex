import { describe, it, expect } from 'vitest';
import { labelAvcAsSrgb } from '../src/media/avcSps.js';
import { labelAv1AsSrgb } from '../src/media/av1.js';
import { labelHevcAsSrgb } from '../src/media/hevcSps.js';

// What the phone's own encoders send (960x1024, BT.709), captured from a scrcpy session.
const hex = (text) => Uint8Array.from(text.trim().split(/\s+/).map((b) => parseInt(b, 16)));
const H264 = hex('00 00 00 01 67 64 00 28 ac 1a d4 1e 01 03 4d 40 40 40 41 e1 10 8d 40 00 00 00 01 68 ea 43 cb');
const AV1 = hex('12 00 0a 0e 00 00 00 42 67 bf ff d0 1a 20 20 20 20 80 32 03 10 45 d0'); // the frame OBU is cut short

/** The bits that differ, as [bit position, new value]. */
function changedBits(before, after) {
  const out = [];
  after.forEach((b, i) => {
    for (let k = 0; k < 8; k++) if (((before[i] ^ b) >> (7 - k)) & 1) out.push([i * 8 + k, (b >> (7 - k)) & 1]);
  });
  return out;
}

describe.each([['H.264', H264, labelAvcAsSrgb], ['AV1', AV1, labelAv1AsSrgb]])('%s colour label', (_name, stream, label) => {
  it('changes BT.709 (0000 0001) to sRGB (0000 1101) and nothing else', () => {
    const before = stream.slice();
    const out = label(stream);
    expect(out).toHaveLength(stream.length);
    const changed = changedBits(stream, out);
    expect(changed.map(([, v]) => v)).toEqual([1, 1]);
    expect(changed[1][0] - changed[0][0]).toBe(1);
    expect(stream).toEqual(before); // the caller's bytes stay as they were
  });

  it('leaves a stream that is already sRGB, or cannot be read, alone', () => {
    const once = label(stream);
    expect(label(once)).toBe(once);
    const cut = stream.slice(0, 10);
    expect(label(cut)).toBe(cut);
  });
});

it('an H.264 packet is not mistaken for HEVC', () => {
  expect(labelHevcAsSrgb(H264)).toBe(H264);
});
