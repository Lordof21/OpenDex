// The tray's battery icon: a thin outline and five round segments (20 % each); the lit ones say the level, the last one lit in proportion.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { BatteryGlyph } from '../src/taskbar/Taskbar/trayParts.jsx';

const segments = (props) => {
  const { container } = render(<BatteryGlyph {...props} />);
  return [...container.querySelectorAll('[data-segment]')].map((el) => el.dataset.segment);
};

describe('BatteryGlyph', () => {
  it('shows the level in segments: 53 % is two full ones, a half one and two empty', () => {
    expect(segments({ percent: 53, charging: false })).toEqual(['full', 'full', 'part', 'empty', 'empty']);
  });

  it('is all lit at 100 % and all empty at 0 %', () => {
    expect(segments({ percent: 100, charging: false })).toEqual(['full', 'full', 'full', 'full', 'full']);
    expect(segments({ percent: 0, charging: false })).toEqual(['empty', 'empty', 'empty', 'empty', 'empty']);
  });

  it('is clamped: nonsense never draws more than five or fewer than none', () => {
    expect(segments({ percent: 250 })).toHaveLength(5);
    expect(segments({ percent: -5 })).toEqual(['empty', 'empty', 'empty', 'empty', 'empty']);
    expect(segments({ percent: undefined })).toEqual(['empty', 'empty', 'empty', 'empty', 'empty']);
  });

  it('is red with the last segment at 20 % or less, off the charger', () => {
    const { container } = render(<BatteryGlyph percent={18} charging={false} />);
    const svg = container.querySelector('[data-testid="battery-glyph"]');
    expect(svg.dataset.state).toBe('low');
    expect(svg.getAttribute('class')).toContain('text-destructive');
  });

  it('is green with a bolt while charging, even when low', () => {
    const { container } = render(<BatteryGlyph percent={12} charging />);
    const svg = container.querySelector('[data-testid="battery-glyph"]');
    expect(svg.dataset.state).toBe('charging');
    expect(svg.getAttribute('class')).toContain('text-status-active');
    expect(svg.querySelectorAll('path')).toHaveLength(2);        // the terminal and the bolt
  });

  it('has no bolt when not charging', () => {
    const { container } = render(<BatteryGlyph percent={60} charging={false} />);
    expect(container.querySelectorAll('[data-testid="battery-glyph"] path')).toHaveLength(1);
  });
});
