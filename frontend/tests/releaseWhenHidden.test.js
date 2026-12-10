// A finger held on the phone is lifted when its up event can no longer arrive.
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useReleaseWhenHidden } from '../src/window/useReleaseWhenHidden.js';

describe('useReleaseWhenHidden', () => {
  it('releases on window blur and on a hidden tab, not on a visible one, and not after unmount', () => {
    const release = vi.fn();
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const { unmount } = renderHook(() => useReleaseWhenHidden({ current: null }, release));

    window.dispatchEvent(new Event('blur'));
    expect(release).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(release).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue(true);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(release).toHaveBeenCalledTimes(2);

    unmount();
    window.dispatchEvent(new Event('blur'));
    expect(release).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
  });
});
