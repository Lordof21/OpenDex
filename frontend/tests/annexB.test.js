import { describe, expect, it } from 'vitest';
import { avcConfig, hevcConfig, splitNals, toLengthPrefixed } from '../src/media/annexB.js';

const hex = (text) => Uint8Array.from(text.trim().split(/\s+/).map((b) => parseInt(b, 16)));
const text = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join(' ');
// What the phone's encoders send as their config packet (960x1024).
const H264 = hex('00 00 00 01 67 64 00 28 ac 1a d4 1e 01 03 4d 40 40 40 41 e1 10 8d 40 00 00 00 01 68 ea 43 cb');

describe('NAL units', () => {
  it('are found behind both kinds of start code, without the zeros that trail them', () => {
    const data = hex('00 00 00 01 67 01 02 00 00 00 01 68 03 00 00 01 65 00 00 03 01 09');
    expect(splitNals(data).map(text)).toEqual(['67 01 02', '68 03', '65 00 00 03 01 09']);
  });

  it('get their length in front instead', () => {
    expect(text(toLengthPrefixed(hex('00 00 01 41 9a 00 00 00 01 41 9b 9c')))).toBe('00 00 00 02 41 9a 00 00 00 03 41 9b 9c');
  });

  it('nothing but noise is nothing', () => {
    expect(splitNals(hex('01 02 03 04'))).toEqual([]);
    expect(toLengthPrefixed(new Uint8Array(0))).toHaveLength(0);
  });
});

describe('the decoder configuration', () => {
  it('H.264: avcC with the parameter sets and the high-profile tail', () => {
    const { codec, description } = avcConfig(H264);
    expect(codec).toBe('avc1.640028');
    expect(text(description)).toBe(
      '01 64 00 28 ff e1 00 13 67 64 00 28 ac 1a d4 1e 01 03 4d 40 40 40 41 e1 10 8d 40 01 00 04 68 ea 43 cb fd f8 f8 00',
    );
  });

  it('HEVC needs its three parameter sets', () => {
    expect(hevcConfig(H264)).toBeNull();
    expect(avcConfig(hex('00 00 00 01 67 64 00 28'))).toBeNull();
  });
});
