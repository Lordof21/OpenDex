// A PiP opened while its window already shows an overlay (lock prompt, on the phone, closed there) has to show it too.
import { beforeEach, describe, expect, it } from 'vitest';
import { overlayStateOf, stashOverlayState, takeOverlayState } from '../src/window/pip/pipOverlayState.js';

beforeEach(() => localStorage.clear());

describe('overlays carried into a PiP', () => {
  it('a window with none carries nothing', () => {
    expect(overlayStateOf({ id: 'w1' })).toBeNull();
    stashOverlayState({ id: 'w1' });
    expect(takeOverlayState('w1')).toEqual({});
  });

  it('the app lock prompt that was waiting is still waiting in the PiP, from the same moment', () => {
    stashOverlayState({ id: 'w1', appLockPending: true, appLockPhase: 'timeout', appLockSince: 1234, appLockDynamic: true, appLockMessage: 'locked' });
    expect(takeOverlayState('w1')).toEqual({
      appLockPending: true, appLockPhase: 'timeout', appLockSince: 1234, appLockDynamic: true, appLockMessage: 'locked',
    });
  });

  it('a window on the phone and one whose app was closed there come across too', () => {
    stashOverlayState({ id: 'w1', handoffToPhone: true, handoffMessage: 'on the phone', appClosedOnPhone: true });
    expect(takeOverlayState('w1')).toEqual({ handoffToPhone: true, handoffMessage: 'on the phone', appClosedOnPhone: true });
  });

  it('is taken once, and only by the window it was left for', () => {
    stashOverlayState({ id: 'w1', handoffToPhone: true });
    expect(takeOverlayState('other')).toEqual({});
    expect(takeOverlayState('w1')).toEqual({ handoffToPhone: true, handoffMessage: '' });
    expect(takeOverlayState('w1')).toEqual({});
  });

  it('an old stash is replaced, not added to, when the window shows nothing now', () => {
    stashOverlayState({ id: 'w1', appClosedOnPhone: true });
    stashOverlayState({ id: 'w1' });
    expect(takeOverlayState('w1')).toEqual({});
  });

  it('survives a stash that is not JSON', () => {
    localStorage.setItem('opendex.pip-overlays.w1', 'nope');
    expect(takeOverlayState('w1')).toEqual({});
  });
});
