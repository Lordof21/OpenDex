// The media page of the tray panel: the sound line (which volume it drives, the route button) and the cover's two fits.
// Outside the tray panel none of it is there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue({}), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));

import { MediaCenter } from '../src/taskbar/media-center/MediaCenter.jsx';
import { EmbeddedPanel } from '../src/taskbar/PanelShell.jsx';
import { useAudioMixerStore } from '../src/state/audioMixerStore.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { Travels } from '../src/ui/travel.jsx';
import { rememberCover } from '../src/ui/media/coverCache.js';

const PKG = 'com.app.music';
const session = (extra = {}) => ({
  id: PKG, package: PKG, source: 'Müzik', title: 'Şarkı', artist: 'Sanatçı', art: null, artPending: false,
  progress: 25, positionMs: 50_000, durationMs: 200_000, is_playing: true, trackKey: `${PKG}|t`, ...extra,
});
const page = (s = session()) => <MediaCenter sessions={[s]} activeId={s.id} playing />;
const inPanel = (s) => render(<EmbeddedPanel.Provider value>{page(s)}</EmbeddedPanel.Provider>);
const app = (route, extra = {}) => ({ [PKG]: { package: PKG, windows: ['w1'], route, live_route: route, volume: 0.4, muted: false, ...extra } });
const toggleMuted = vi.fn();
const setRoute = vi.fn();
const transferToPc = vi.fn();
const setStreamVolumeLevel = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  transferToPc.mockResolvedValue({ ok: true });
  useAudioMixerStore.setState({ supported: true, apps: {}, toggleMuted, setRoute, transferToPc });
  useSystemStore.setState({ volumeStreams: [{ id: 3, current: 9, max: 15 }], setStreamVolumeLevel });
});
afterEach(cleanup);

describe('tray panel media page', () => {
  it('sound on the phone: the pill is the phone’s media volume', () => {
    useAudioMixerStore.setState({ apps: app('phone') });
    inPanel();
    expect(screen.getByRole('slider', { name: 'Telefon sesi' })).toHaveAttribute('aria-valuetext', '%60');
  });

  it('sound on DeX: the pill is the app’s own DeX level, and its button mutes that app', () => {
    useAudioMixerStore.setState({ apps: app('pc') });
    inPanel();
    expect(screen.queryByRole('slider', { name: 'Telefon sesi' })).toBeNull();
    expect(screen.getByTestId('media-sound-dock').querySelector('[role="slider"]')).toHaveAttribute('aria-valuetext', '%40');
    fireEvent.click(screen.getByRole('button', { name: 'Sesi kapat' }));
    expect(toggleMuted).toHaveBeenCalledWith(PKG);
    expect(setStreamVolumeLevel).not.toHaveBeenCalled();
  });

  it('a handed-off app follows the phone', () => {
    useAudioMixerStore.setState({ apps: app('pc', { on_phone: true, phone_pick: 'phone' }) });
    inPanel();
    expect(screen.getByRole('slider', { name: 'Telefon sesi' })).toBeInTheDocument();
  });

  it('the round button swaps the route of an app with a window', () => {
    useAudioMixerStore.setState({ apps: app('phone') });
    inPanel();
    fireEvent.click(screen.getByRole('button', { name: /ses çıkışı/ }));
    expect(setRoute).toHaveBeenCalledWith(PKG, 'pc');
  });

  it('an app without a window is taken to DeX instead', () => {
    inPanel();
    fireEvent.click(screen.getByRole('button', { name: /ses çıkışı/ }));
    expect(transferToPc).toHaveBeenCalledWith(PKG, 'pc');
  });

  it('without per-app audio there is no route button, only the pill', () => {
    useAudioMixerStore.setState({ supported: false });
    inPanel();
    expect(screen.queryByRole('button', { name: /ses çıkışı/ })).toBeNull();
    expect(screen.getByRole('slider', { name: 'Telefon sesi' })).toBeInTheDocument();
  });

  it('the taskbar’s media centre has no sound line', () => {
    render(page());
    expect(screen.queryByTestId('media-sound-dock')).toBeNull();
  });

  describe('several streams', () => {
    const other = (name, playing) => session({ id: `com.app.${name}`, package: `com.app.${name}`, source: name, title: `${name} parçası`, is_playing: playing });
    const fns = () => ({ onSelect: vi.fn(), onOpenApp: vi.fn(), onPauseAll: vi.fn() });
    const many = (sessions, f = fns()) => (
      <EmbeddedPanel.Provider value>
        <MediaCenter sessions={sessions} activeId={PKG} playing {...f} />
      </EmbeddedPanel.Provider>
    );

    it('are tabs on the cover, not a list under the player', () => {
      render(many([session(), other('Chrome', false), other('YouTube', true)]));
      expect(screen.getAllByRole('tab')).toHaveLength(3);
      expect(screen.queryByTestId('media-session-list')).toBeNull();
    });

    it('one stream has no tabs and no name in the volume pill', () => {
      inPanel();
      expect(screen.queryByTestId('media-session-tabs')).toBeNull();
      expect(screen.queryByTestId('mixer-caption')).toBeNull();
    });

    it('another tab shows that stream; the chosen tab opens its app', () => {
      const f = fns();
      render(many([session(), other('Chrome', false)], f));
      fireEvent.click(screen.getByRole('tab', { name: 'Chrome: Chrome parçası' }));
      expect(f.onSelect).toHaveBeenCalledWith('com.app.Chrome');
      expect(f.onOpenApp).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('tab', { selected: true }));
      expect(f.onOpenApp).toHaveBeenCalledWith(PKG);
    });

    it('a tab keeps its place when the list is reordered', () => {
      const [a, b, c] = [session(), other('Chrome', false), other('YouTube', false)];
      const names = () => screen.getAllByRole('tab').map((tab) => tab.dataset.tooltip);
      const { rerender } = render(many([a, b, c]));
      const before = names();
      rerender(many([c, a, b]));
      expect(names()).toEqual(before);
    });

    it('only the other streams that are playing carry the equalizer', () => {
      render(many([session(), other('Chrome', false), other('YouTube', true)]));
      expect(screen.getAllByTestId('media-tab-playing')).toHaveLength(1);
    });

    it('"pause all" is offered only while two or more play', () => {
      const f = fns();
      const { rerender } = render(many([session(), other('Chrome', false)], f));
      expect(screen.queryByRole('button', { name: 'Tümünü duraklat' })).toBeNull();
      rerender(many([session(), other('Chrome', true)], f));
      fireEvent.click(screen.getByRole('button', { name: 'Tümünü duraklat' }));
      expect(f.onPauseAll).toHaveBeenCalledTimes(1);
    });

    it('the volume pill says whose volume it is', () => {
      useAudioMixerStore.setState({ apps: app('phone') });
      const view = render(many([session(), other('Chrome', false)]));
      expect(screen.getByTestId('mixer-caption')).toHaveTextContent('Telefon sesi');
      view.unmount();
      useAudioMixerStore.setState({ apps: app('pc') });
      render(many([session(), other('Chrome', false)]));
      expect(screen.getByTestId('mixer-caption')).toHaveTextContent('Müzik');
    });

    it('the taskbar’s media centre keeps its list', () => {
      render(<MediaCenter sessions={[session(), other('Chrome', false)]} activeId={PKG} playing />);
      expect(screen.getByTestId('media-session-list')).toBeInTheDocument();
      expect(screen.queryByTestId('media-session-tabs')).toBeNull();
    });
  });

  it.each([
    ['a wide cover is shown whole', 'http://art/wide.jpg', { w: 1280, h: 720 }, true],
    ['a square cover fills the box', 'http://art/square.jpg', { w: 600, h: 600 }, false],
  ])('%s', (_name, art, size, framed) => {
    rememberCover(art, size);
    const { container } = render(
      <Travels.Provider value>
        <EmbeddedPanel.Provider value>{page(session({ art }))}</EmbeddedPanel.Provider>
      </Travels.Provider>,
    );
    expect(container.querySelector('[data-art-state="image"]')).toBeTruthy();
    expect(Boolean(container.querySelector('[data-art-framed]'))).toBe(framed);
  });
});
