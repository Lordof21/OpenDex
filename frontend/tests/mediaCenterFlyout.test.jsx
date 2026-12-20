// The media page of the tray panel: the sound line (which volume it drives, the route button) and the cover's two fits.
// Outside the tray panel none of it is there.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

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
      const names = () => screen.getAllByRole('tab').map((tab) => tab.getAttribute('aria-label'));
      const { rerender } = render(many([a, b, c]));
      const before = names();
      rerender(many([c, a, b]));
      expect(names()).toEqual(before);
    });

    it('a small round tab shows how far into its track that stream is, as a ring; the chosen one and a stream of unknown length do not', () => {
      const known = other('YouTube', false);   // 25 % in
      render(many([session(), known, { ...other('Radyo', false), durationMs: 0, positionMs: 0, progress: 0 }]));
      const ring = within(screen.getByRole('tab', { name: 'YouTube: YouTube parçası' })).getByTestId('media-tab-ring');
      const [, bar] = ring.querySelectorAll('circle');
      const C = 2 * Math.PI * 13.25;
      expect(Number(bar.getAttribute('stroke-dashoffset'))).toBeCloseTo(C * 0.75, 0);
      // the head dot sits on the arc's end: a quarter of the way round (25 %) is 90 degrees
      expect(within(screen.getByRole('tab', { name: 'YouTube: YouTube parçası' })).getByTestId('media-tab-ring-head').style.transform).toBe('rotate(90deg)');
      expect(within(screen.getByRole('tab', { selected: true })).queryByTestId('media-tab-ring')).toBeNull();
      expect(within(screen.getByRole('tab', { name: 'Radyo: Radyo parçası' })).queryByTestId('media-tab-ring')).toBeNull();
    });

    it('the tabs are liquid glass, with no blur of their own to animate (hover is scale and sheen in the stylesheet)', () => {
      render(many([session(), other('Chrome', false)]));
      for (const tab of screen.getAllByRole('tab')) {
        expect(tab.className).toContain('liquid-glass');
        expect(tab.className).not.toMatch(/backdrop-blur|hover:bg-/);
      }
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

    describe('another stream’s controls, without choosing it', () => {
      const video = () => other('YouTube', true);
      const tab = () => screen.getByRole('tab', { name: 'YouTube: YouTube parçası' });
      const peek = () => screen.queryByTestId('media-session-peek');
      const wait = (ms) => act(() => { vi.advanceTimersByTime(ms); });
      const controls = () => ({ ...fns(), onToggle: vi.fn(), onSeek: vi.fn() });
      const open = (f = controls()) => {
        render(many([session(), video()], f));
        fireEvent.pointerOver(tab());
        wait(200);
        return f;
      };

      beforeEach(() => vi.useFakeTimers());
      afterEach(() => vi.useRealTimers());

      it('resting on its tab opens them; brushing past does not', () => {
        render(many([session(), video()], controls()));
        fireEvent.pointerOver(tab());
        wait(40);
        fireEvent.pointerOut(tab());
        wait(600);
        expect(peek()).toBeNull();
        fireEvent.pointerOver(tab());
        wait(200);
        expect(peek()).toHaveTextContent('YouTube parçası');
      });

      it('one click on its position bar seeks that stream and leaves the page where it is', () => {
        const f = open();
        const bar = within(peek()).getByRole('slider');
        bar.getBoundingClientRect = () => ({ left: 100, width: 200 });
        const press = (type) => fireEvent(bar, new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 250 }));
        press('pointerdown');
        press('pointerup');
        expect(f.onSeek).toHaveBeenCalledTimes(1);
        expect(f.onSeek).toHaveBeenCalledWith('com.app.YouTube', 75);
        expect(f.onSelect).not.toHaveBeenCalled();
      });

      it('its button plays or pauses that stream only', () => {
        const f = open();
        fireEvent.click(within(peek()).getByRole('button', { name: 'Duraklat' }));
        expect(f.onToggle).toHaveBeenCalledTimes(1);
        expect(f.onToggle.mock.calls[0][0].id).toBe('com.app.YouTube');
        expect(f.onSelect).not.toHaveBeenCalled();
      });

      it('is the very same row as in "Diğer akışlar": the bar takes the sub-line\'s place, the transport is the shared one on a glass tone', () => {
        open();
        const card = peek();
        expect(card.querySelector('.media-row')).not.toBeNull();
        expect(within(card).getByTestId('session-row-scrubber')).toContainElement(within(card).getByRole('slider'));
        expect(card.querySelector('.media-transport[data-tone="glass"]')).not.toBeNull();
        expect(card.querySelector('.media-row-sub')).toHaveTextContent('Sanatçı');
      });

      it.each([['Önceki parça', -1], ['Sonraki parça', 1]])('%s skips that stream, not the one on the page', (name, dir) => {
        const f = open({ ...controls(), onStep: vi.fn() });
        fireEvent.click(within(peek()).getByRole('button', { name }));
        expect(f.onStep).toHaveBeenCalledTimes(1);
        expect(f.onStep.mock.calls[0][0]).toBe(dir);
        expect(f.onStep.mock.calls[0][1].id).toBe('com.app.YouTube');
        expect(f.onSelect).not.toHaveBeenCalled();
      });

      it('its cover and name take that stream to the page', () => {
        const f = open();
        fireEvent.click(within(peek()).getByRole('button', { name: /YouTube parçası/ }));
        expect(f.onSelect).toHaveBeenCalledWith('com.app.YouTube');
        expect(peek()).toBeNull();
      });

      it('they stay while the pointer crosses into them and go once it has left', () => {
        open();
        fireEvent.pointerOut(tab());
        wait(120);
        fireEvent.pointerOver(peek());
        wait(1000);
        expect(peek()).not.toBeNull();
        fireEvent.pointerOut(peek());
        wait(600);
        expect(peek()).toBeNull();
      });

      it('a drag that wanders off the card keeps it until the button is released', () => {
        open();
        fireEvent.pointerDown(within(peek()).getByRole('slider'));
        fireEvent.pointerOut(peek());
        wait(1000);
        expect(peek()).not.toBeNull();
        fireEvent.pointerUp(window);
        wait(600);
        expect(peek()).toBeNull();
      });

      it('keyboard focus opens them; Escape closes them and nothing else', () => {
        render(many([session(), video()], controls()));
        act(() => tab().focus());
        wait(200);
        expect(peek()).not.toBeNull();
        expect(fireEvent.keyDown(tab(), { key: 'Escape' })).toBe(false);
        expect(peek()).toBeNull();
      });

      it('the panel’s letter shortcuts do not act on the other stream from inside them', () => {
        const f = { ...controls(), onStep: vi.fn() };
        open(f);
        fireEvent.keyDown(within(peek()).getByRole('button', { name: 'Duraklat' }), { key: 'n' });
        expect(f.onStep).not.toHaveBeenCalled();
      });

      it('the chosen tab has none', () => {
        render(many([session(), video()], controls()));
        fireEvent.pointerOver(screen.getByRole('tab', { selected: true }));
        wait(600);
        expect(peek()).toBeNull();
      });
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
