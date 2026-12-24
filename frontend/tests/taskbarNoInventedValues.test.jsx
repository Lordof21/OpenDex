// A value the phone has not told is never drawn as one: the bar said 68 % with no phone connected.
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import React from 'react';
import TaskbarTray from '../src/taskbar/Taskbar/TaskbarTray.jsx';
import { MixerRow } from '../src/taskbar/MixerRow.jsx';
import { Volume2 } from 'lucide-react';

const noop = () => {};
const tray = (props) => render(
  <TaskbarTray toggleSurface={noop} openQuick={noop} closePreview={noop} setSurface={noop} toggleDexQuickPanel={noop} toggleBrowserFullscreen={noop}
    notifications={[]} batteryPercent={null} batteryInfo={null} isWifiOn={null} {...props} />,
);

describe('taskbar without a phone', () => {
  it('shows no battery figure and calls Wi-Fi unknown', () => {
    const { container, getByLabelText, queryByLabelText } = tray();
    expect(container.textContent).not.toMatch(/\d+\s*%|%\s*\d+|68/);
    expect(queryByLabelText(/^Pil yüzde/)).toBeNull();
    expect(getByLabelText(/Wi.Fi: Bilinmiyor/)).toBeTruthy();
  });

  it('shows the level the phone told', () => {
    expect(tray({ batteryPercent: 41, batteryInfo: { level: 41, is_charging: false } }).getByText('41')).toBeTruthy();
  });

  it('a sound whose level is unknown can be neither dragged nor muted', () => {
    const { getByRole } = render(<MixerRow icon={Volume2} label="Zil" value={0} max={1} disabled onChange={noop} />);
    expect(getByRole('slider').getAttribute('aria-valuetext')).toBe('Bilinmiyor');
    expect(getByRole('button').disabled).toBe(true);
  });
});
