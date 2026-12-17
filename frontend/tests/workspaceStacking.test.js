// Workspace'te üst üste binen freeform görevler: çerçeve sırası, arkadaki çerçevenin kırpılması ve "tek başlık" hakemi.
import { describe, expect, it } from 'vitest';
import { occlusionClipPath, workspaceTasksAbove } from '../src/window/windowMath/index.js';
import {
  EDGE_DWELL_MS, anyTaskHeaderOpen, setContainerHeaderWins, setTaskHeaderOpen, useContainerHeaderWins,
} from '../src/window/workspaceHeaderArbiter.js';
import { act, renderHook } from '@testing-library/react';

const tasks = ['a', 'b', 'c'].map((windowId) => ({ windowId }));
const ids = (list) => list.map((t) => t.windowId);

describe('workspaceTasksAbove — çerçevenin üstündeki görevler (odaktaki en üstte)', () => {
  it('odak yoksa dizi sırası: sonuncu en üstte', () => {
    expect(ids(workspaceTasksAbove(tasks, null, 'a'))).toEqual(['b', 'c']);
    expect(ids(workspaceTasksAbove(tasks, null, 'c'))).toEqual([]);
  });
  it('odaktaki görev dizide ortada olsa da herkesin üstündedir', () => {
    expect(ids(workspaceTasksAbove(tasks, 'a', 'c'))).toEqual(['a']);
    expect(ids(workspaceTasksAbove(tasks, 'a', 'a'))).toEqual([]);
    expect(ids(workspaceTasksAbove(tasks, 'a', 'b'))).toEqual(['c', 'a']);
  });
  it('bilinmeyen görev ve boş liste', () => {
    expect(workspaceTasksAbove(tasks, null, 'x')).toEqual([]);
    expect(workspaceTasksAbove(undefined, null, 'a')).toEqual([]);
  });
});

describe('occlusionClipPath — arkadaki çerçeveden öndekinin yerini keser', () => {
  it('kapanan yer yoksa kırpma yok (halka/gölge olduğu gibi)', () => {
    expect(occlusionClipPath(400, 300, [])).toBeUndefined();
    expect(occlusionClipPath(400, 300, [[900, 900, 1000, 1000]])).toBeUndefined();   // çerçeveden uzak
    expect(occlusionClipPath(400, 300, [[10, 10, 10, 50]])).toBeUndefined();          // boş dikdörtgen
  });
  it('tek delik: dış dikdörtgen + bir alt yol, evenodd', () => {
    const d = occlusionClipPath(400, 300, [[200, 100, 500, 400]]);
    expect(d.startsWith("path(evenodd, 'M-2000 -2000H2400V2300H-2000Z")).toBe(true);
    expect(d).toContain('M200 100H500V400H200Z');
  });
  it('çakışan iki delik birleşir: çakışma yeniden dolmaz (her hücre bir kez delinir)', () => {
    const d = occlusionClipPath(400, 300, [[0, 0, 200, 200], [100, 100, 300, 300]]);
    const holes = d.match(/M-?\d+ -?\d+H-?\d+V-?\d+H-?\d+Z/g).slice(1);
    const area = holes.reduce((sum, h) => {
      const [x1, y1, x2, y2] = h.match(/-?\d+/g).map(Number);
      return sum + (x2 - x1) * (y2 - y1);
    }, 0);
    // Birleşim alanı: 200×200 + 200×200 − 100×100 = 70000
    expect(area).toBe(70000);
  });
});

describe('workspaceHeaderArbiter', () => {
  it('bir görev başlığı açıkken "açık" der, hepsi kapanınca kapanır', () => {
    expect(anyTaskHeaderOpen()).toBe(false);
    setTaskHeaderOpen('a', true);
    setTaskHeaderOpen('b', true);
    setTaskHeaderOpen('a', false);
    expect(anyTaskHeaderOpen()).toBe(true);
    setTaskHeaderOpen('b', false);
    expect(anyTaskHeaderOpen()).toBe(false);
  });

  it('kenarda bekleme (2 sn) Workspace başlığını kazandırır; bayrak dinleyenlere yansır', () => {
    expect(EDGE_DWELL_MS).toBe(2000);
    const { result } = renderHook(() => useContainerHeaderWins());
    expect(result.current).toBe(false);
    act(() => setContainerHeaderWins(true));
    expect(result.current).toBe(true);
    act(() => setContainerHeaderWins(false));
    expect(result.current).toBe(false);
  });
});
