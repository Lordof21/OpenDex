// Telefon ↔ PC web bağlantıları ("PC'de aç" / "Telefonda aç"): hangi uygulamada düğme görünür, tıklayınca ne olur, nasıl bildirilir.
// Arka uç: windows/page_links.py (backend/tests/test_page_links.py). Burada telefonun ne dediğine göre arayüz sınanır.
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MotionGlobalConfig } from 'framer-motion';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/lib/openExternal.js', async (original) => ({ ...(await original()), openExternal: vi.fn().mockResolvedValue(true) }));
const shell = vi.hoisted(() => ({ flyout: false, invokeShell: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/lib/tauriShell.js', async (original) => ({
  ...(await original()),
  isFlyoutWebview: () => shell.flyout,
  invokeShell: shell.invokeShell,
}));
vi.mock('../src/flyout/desktopHost.js', () => ({ open: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/flyout/desktopMirror.js', () => ({ sendCommand: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn().mockResolvedValue({ dynamic_resolution_enabled: true }),
  saveSettings: vi.fn().mockResolvedValue({}),
  subscribeSettings: vi.fn(() => () => {}),
}));
vi.mock('../src/window/VideoCanvas.jsx', () => ({ default: () => <div data-testid="video-canvas" /> }));
vi.mock('../src/window/WorkspaceCanvas.jsx', () => ({ default: () => <div />, computeWorkspaceViewport: () => ({}) }));
vi.mock('../src/window/WorkspaceCropCanvas.jsx', () => ({ default: () => <div /> }));
vi.mock('../src/window/ResizeHandle.jsx', () => ({ default: () => null }));

import { api } from '../src/lib/api.js';
import { openExternal } from '../src/lib/openExternal.js';
import { open as openDesktopWindow } from '../src/flyout/desktopHost.js';
import { sendCommand } from '../src/flyout/desktopMirror.js';
import { useSystemStore } from '../src/state/systemStore.js';
import { useWindowStore } from '../src/window/windowStore.js';
import WindowFrame from '../src/window/WindowFrame/WindowFrame.jsx';
import { MediaCenter } from '../src/taskbar/media-center/MediaCenter.jsx';
import { appMenuModel } from '../src/taskbar/taskbarModel.js';
import { useCopiedLinkStore } from '../src/links/copiedLinks.js';
import ClipboardRow from '../src/clipboard/ClipboardRow.jsx';
import {
  clockOf, describeLink, forgetPageLink, openClipboardLinkOnPhone, openLinkOnPhone, openPageOnPc, openPhoneClipboardLinkOnPc, usePackagePageLink, usePageLink,
} from '../src/links/pageLinks.js';

const YT = 'https://www.youtube.com/watch?v=jNQXAC9IVRw&t=399s';
const PAGE = { window_id: 'b1', available: true, url: 'https://en.wikipedia.org/wiki/Android', host: 'en.wikipedia.org', position_ms: null, video: false };
const VIDEO = { package: 'com.google.android.youtube', available: true, url: YT, host: 'youtube.com', position_ms: 399_700, video: true };
const NO_PAGE = { window_id: 'b1', available: false, reason: 'no_page' };

let pushToast;
beforeEach(() => {
  vi.clearAllMocks();
  forgetPageLink();
  shell.flyout = false;
  openExternal.mockResolvedValue(true);
  api.get.mockResolvedValue(PAGE);
  api.post.mockResolvedValue({ ok: true });
  pushToast = vi.fn();
  useSystemStore.setState({ pushToast });
});
afterEach(cleanup);

const pageGets = () => api.get.mock.calls.map(([url]) => url).filter((url) => /page-link|links\/page/.test(url));

describe('yazılar', () => {
  it('saniye: 6:39 ve 1:02:03', () => {
    expect(clockOf(399_700)).toBe('6:39');
    expect(clockOf(3_723_000)).toBe('1:02:03');
    expect(clockOf(0)).toBe('0:00');
  });

  it('eylemin yanında site, oynatıcıysa saniye de yazar', () => {
    expect(describeLink({ host: 'youtube.com', positionMs: 399_700 })).toBe('youtube.com · 6:39');
    expect(describeLink({ host: 'en.wikipedia.org', positionMs: null })).toBe('en.wikipedia.org');
    expect(describeLink(null)).toBe('');
  });
});

describe('usePageLink', () => {
  it('uygulama sayfa adresini bildiriyorsa döner; pencerenin kendi ucuna sorar', async () => {
    const { result } = renderHook(() => usePageLink('b1', true));
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current).toEqual({ url: PAGE.url, host: 'en.wikipedia.org', positionMs: null, video: false });
    expect(api.get).toHaveBeenCalledWith('/api/windows/b1/page-link');
  });

  it('kapalıyken telefona HİÇ sorulmaz (boştayken sıfır çağrı)', async () => {
    const { result } = renderHook(() => usePageLink('b1', false));
    await new Promise((r) => setTimeout(r, 20));
    expect(result.current).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
    renderHook(() => usePageLink(null, true));
    expect(api.get).not.toHaveBeenCalled();
  });

  it('adres bildirmeyen uygulamada, hatada ve eski arka uçta null; hata "yok" diye hatırlanmaz', async () => {
    api.get.mockResolvedValueOnce(NO_PAGE);
    const none = renderHook(() => usePageLink('b1', true));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
    expect(none.result.current).toBeNull();
    none.unmount();
    forgetPageLink();

    api.get.mockRejectedValueOnce(new Error('offline'));
    const failing = renderHook(() => usePageLink('b1', true));
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    expect(failing.result.current).toBeNull();
    failing.unmount();

    const retry = renderHook(() => usePageLink('b1', true));          // the failure was not remembered: asked again
    await waitFor(() => expect(retry.result.current).not.toBeNull());
    expect(api.get).toHaveBeenCalledTimes(3);
  });

  it('Hub ile menü aynı anda sorarsa tek istek gider ve yanıt birkaç saniye hatırlanır', async () => {
    const a = renderHook(() => usePageLink('b1', true));
    const b = renderHook(() => usePageLink('b1', true));
    await waitFor(() => expect(a.result.current).not.toBeNull());
    await waitFor(() => expect(b.result.current).not.toBeNull());
    expect(pageGets()).toHaveLength(1);
    const later = renderHook(() => usePageLink('b1', true));
    expect(later.result.current).not.toBeNull();                       // remembered: there from the first frame
    expect(pageGets()).toHaveLength(1);
  });

  it('paket kaynağı: uygulamaya sorar, parça değişince yeniden', async () => {
    api.get.mockResolvedValue(VIDEO);
    const { result, rerender } = renderHook(({ track }) => usePackagePageLink('com.google.android.youtube', true, track), { initialProps: { track: 'a' } });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(api.get).toHaveBeenCalledWith('/api/links/page?package=com.google.android.youtube');
    expect(result.current).toMatchObject({ host: 'youtube.com', positionMs: 399_700, video: true });
    rerender({ track: 'b' });
    await waitFor(() => expect(pageGets()).toHaveLength(2));
  });
});

describe('PC\'de aç', () => {
  it('tıklanınca telefona TAZE sorulur, bilgisayarın tarayıcısında açılır ve bildirilir', async () => {
    const fresh = { ...PAGE, url: 'https://en.wikipedia.org/wiki/Android_(operating_system)' };
    api.get.mockResolvedValue(fresh);
    const shown = { url: PAGE.url, host: PAGE.host, positionMs: null, video: false };
    expect(await openPageOnPc({ windowId: 'b1' }, shown)).toBe(true);
    expect(api.get).toHaveBeenCalledWith('/api/windows/b1/page-link?fresh=1');
    expect(openExternal).toHaveBeenCalledWith(fresh.url);
    expect(pushToast).toHaveBeenCalledWith('en.wikipedia.org bilgisayarda açıldı', { tone: 'success' });
    expect(api.post).not.toHaveBeenCalled();                            // not a player: nothing is paused
  });

  it('oynatıcıysa telefondaki oynatma durdurulur ve bildirim bunu söyler', async () => {
    api.get.mockResolvedValue({ ...VIDEO, window_id: 'y1' });
    api.post.mockResolvedValue({ paused: true });
    const shown = { url: YT, host: 'youtube.com', positionMs: 390_000, video: true };
    await openPageOnPc({ windowId: 'y1' }, shown);
    expect(openExternal).toHaveBeenCalledWith(YT);
    expect(api.post).toHaveBeenCalledWith('/api/links/pause-phone', { window_id: 'y1' });
    expect(pushToast).toHaveBeenCalledWith('youtube.com bilgisayarda açıldı · telefondaki oynatma duraklatıldı', { tone: 'success' });
  });

  it('medya merkezinde uygulama adıyla durdurur; durdurulamazsa yine "açıldı" der', async () => {
    api.get.mockResolvedValue(VIDEO);
    api.post.mockRejectedValue(new Error('offline'));
    await openPageOnPc({ package: 'com.google.android.youtube' }, { url: YT, host: 'youtube.com', positionMs: 1, video: true });
    expect(api.post).toHaveBeenCalledWith('/api/links/pause-phone', { package: 'com.google.android.youtube' });
    expect(pushToast).toHaveBeenCalledWith('youtube.com bilgisayarda açıldı', { tone: 'success' });
  });

  it('telefon yanıt vermezse düğmenin gösterildiği sayfa açılır', async () => {
    api.get.mockRejectedValue(new Error('offline'));
    await openPageOnPc({ windowId: 'b1' }, { url: PAGE.url, host: PAGE.host, positionMs: null, video: false });
    expect(openExternal).toHaveBeenCalledWith(PAGE.url);
  });

  it('tarayıcı açılamazsa hata bildirilir ve telefon durdurulmaz', async () => {
    openExternal.mockResolvedValue(false);
    api.get.mockResolvedValue(VIDEO);
    expect(await openPageOnPc({ package: 'com.google.android.youtube' }, { url: YT, host: 'youtube.com', positionMs: 1, video: true })).toBe(false);
    expect(pushToast).toHaveBeenCalledWith('Bağlantı bilgisayarda açılamadı', { tone: 'error' });
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('Telefonda aç', () => {
  it('uygulamayı Android seçer, pencere açılır (uygulama kendiliğinden başlatılmadan), bağlantı o pencereye gider', async () => {
    api.post.mockResolvedValueOnce({ package: 'com.android.chrome' }).mockResolvedValueOnce({ ok: true, host: 'example.com' });
    expect(await openLinkOnPhone('https://example.com/a')).toBe(true);
    expect(api.post.mock.calls).toEqual([
      ['/api/links/viewer', { url: 'https://example.com/a' }],
      ['/api/links/open-on-phone', { url: 'https://example.com/a', target: 'window', package: 'com.android.chrome' }],
    ]);
    expect(openDesktopWindow).toHaveBeenCalledWith({ package: 'com.android.chrome' }, 'pc', { auto_start_app: false });
    expect(pushToast).toHaveBeenCalledWith('example.com telefonda açıldı', { tone: 'success' });
  });

  it('tepsi panelinden: panel kapanır ve ana pencereye açma komutu gider', async () => {
    shell.flyout = true;
    api.post.mockResolvedValueOnce({ package: 'com.google.android.youtube' }).mockResolvedValueOnce({ ok: true, host: 'youtube.com' });
    await openLinkOnPhone('https://www.youtube.com/watch?v=a');
    expect(shell.invokeShell).toHaveBeenCalledWith('flyout_hide');
    expect(sendCommand).toHaveBeenCalledWith({ type: 'open', app: { package: 'com.google.android.youtube' }, where: 'pc', options: { auto_start_app: false } });
    expect(openDesktopWindow).not.toHaveBeenCalled();
  });

  it('açacak uygulama yoksa pencere açılmaz, nedeni söylenir', async () => {
    api.post.mockRejectedValueOnce(Object.assign(new Error('Telefonda bu bağlantıyı açacak bir uygulama bulunamadı.'), { status: 409 }));
    expect(await openLinkOnPhone('https://example.com/')).toBe(false);
    expect(openDesktopWindow).not.toHaveBeenCalled();
    expect(pushToast).toHaveBeenCalledWith('Telefonda bu bağlantıyı açacak bir uygulama bulunamadı.', { tone: 'error' });
  });

  it('telefon bağlantıyı reddederse hata bildirilir', async () => {
    api.post.mockResolvedValueOnce({ package: 'com.android.chrome' }).mockRejectedValueOnce(new Error('Telefon bağlantıyı açamadı.'));
    expect(await openLinkOnPhone('https://example.com/')).toBe(false);
    expect(pushToast).toHaveBeenCalledWith('Telefon bağlantıyı açamadı.', { tone: 'error' });
  });

  it('pano: panodaki tek bağlantı okunur ve açılır; bağlantı yoksa pano nedenini söyler', async () => {
    api.post
      .mockResolvedValueOnce({ url: 'https://example.com/a', host: 'example.com' })
      .mockResolvedValueOnce({ package: 'com.android.chrome' })
      .mockResolvedValueOnce({ ok: true, host: 'example.com' });
    expect(await openClipboardLinkOnPhone()).toBe(true);
    expect(api.post.mock.calls[0]).toEqual(['/api/clipboard/link']);
    expect(api.post.mock.calls[1]).toEqual(['/api/links/viewer', { url: 'https://example.com/a' }]);

    api.post.mockRejectedValueOnce(new Error('Panoda tek bir güvenli (https) bağlantı yok.'));
    expect(await openClipboardLinkOnPhone()).toBe(false);
    expect(pushToast).toHaveBeenLastCalledWith('Panoda tek bir güvenli (https) bağlantı yok.', { tone: 'error' });
  });

  it('pano satırındaki düğme bağlantıyı açar', async () => {
    api.get.mockResolvedValue({ mode: 'manual', supported: true, last: null });
    api.post
      .mockResolvedValueOnce({ url: 'https://example.com/a', host: 'example.com' })
      .mockResolvedValueOnce({ package: 'com.android.chrome' })
      .mockResolvedValueOnce({ ok: true, host: 'example.com' });
    useSystemStore.setState({ connectionState: 'connected', pushToast });
    render(<ClipboardRow />);
    fireEvent.click(await screen.findByTestId('clipboard-open-link'));
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith('example.com telefonda açıldı', { tone: 'success' }));
  });

  it('telefon panosu: telefondaki tek bağlantı okunur ve bilgisayarın tarayıcısında açılır; bağlantı yoksa nedeni söylenir', async () => {
    api.post.mockResolvedValueOnce({ url: 'https://example.com/a', host: 'example.com' });
    expect(await openPhoneClipboardLinkOnPc()).toBe(true);
    expect(api.post.mock.calls[0]).toEqual(['/api/clipboard/phone-link']);
    expect(openExternal).toHaveBeenCalledWith('https://example.com/a');

    api.post.mockRejectedValueOnce(new Error('Panoda tek bir güvenli (https) bağlantı yok.'));
    expect(await openPhoneClipboardLinkOnPc()).toBe(false);
    expect(pushToast).toHaveBeenLastCalledWith('Panoda tek bir güvenli (https) bağlantı yok.', { tone: 'error' });
  });

  it('pano satırında iki bağlantı düğmesi var: biri telefonda, biri PC\'de açar', async () => {
    api.get.mockResolvedValue({ mode: 'manual', supported: true, last: null });
    api.post.mockResolvedValueOnce({ url: 'https://example.com/b', host: 'example.com' });
    useSystemStore.setState({ connectionState: 'connected', pushToast });
    render(<ClipboardRow />);
    expect(await screen.findByTestId('clipboard-open-link')).toHaveAttribute('data-tooltip', 'Bilgisayar panosundaki bağlantıyı telefonda aç');
    const pc = screen.getByTestId('clipboard-open-link-pc');
    expect(pc).toHaveAttribute('data-tooltip', 'Telefon panosundaki bağlantıyı PC\'de aç');
    fireEvent.click(pc);
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith('https://example.com/b'));
    expect(api.post.mock.calls.at(-1)).toEqual(['/api/clipboard/phone-link']);
  });
});

const BROWSER = {
  id: 'b1', package: 'com.brave.browser', title: 'Brave', x: 10, y: 10, w: 800, h: 600, zIndex: 2, focused: true, minimized: false,
  wsUrl: '/ws/video/b1', deviceW: 800, deviceH: 600,
};
const NOTES = { ...BROWSER, id: 'n1', package: 'com.reddit.frontpage', title: 'Reddit', wsUrl: '/ws/video/n1' };

function Live({ id }) {
  const win = useWindowStore((s) => s.windows.find((w) => w.id === id));
  return <WindowFrame win={win} settings={{ dynamic_resolution_enabled: true }} />;
}

describe('Pencere Hub\'ı', () => {
  beforeEach(() => {
    useWindowStore.setState({ windows: [BROWSER, NOTES], nextZ: 10 });
    api.get.mockImplementation(async (url) => {
      if (url.includes('/b1/page-link')) return PAGE;
      if (url.includes('/n1/page-link')) return { window_id: 'n1', available: false, reason: 'no_page' };
      return { available: false };
    });
  });

  it('uygulama sayfa bildiriyorsa "PC\'de aç" karosu görünür, tıklayınca açar ve Hub kapanır', async () => {
    render(<Live id="b1" />);
    fireEvent.click(screen.getByLabelText('Pencere Hub ayarları'));
    const tile = await screen.findByTestId('hub-open-pc');
    expect(tile.title).toContain('en.wikipedia.org');
    fireEvent.click(tile);
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(PAGE.url));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: "Pencere Hub'ı" })).toBeNull());
  });

  it('bildirmeyen uygulamada karo hiç görünmez', async () => {
    render(<Live id="n1" />);
    fireEvent.click(screen.getByLabelText('Pencere Hub ayarları'));
    await waitFor(() => expect(pageGets()).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('hub-open-pc')).toBeNull();
  });

  it('Hub kapalıyken telefona sorulmaz', async () => {
    render(<Live id="b1" />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(pageGets()).toHaveLength(0);
  });
});

describe('telefonda kopyalanan bağlantı: başlık + Hub', () => {
  const COPIED = 'https://www.reddit.com/r/foss/s/xjXFaDAcps';
  const copy = (windowId) => act(() => {
    useCopiedLinkStore.getState().offer({ web_url: COPIED, host: 'reddit.com', window_id: windowId, package: 'x' });
  });
  const hubTile = async (id) => {
    fireEvent.click(screen.getByLabelText('Pencere Hub ayarları'));
    return screen.findByTestId('hub-open-pc');
  };

  beforeEach(() => {
    MotionGlobalConfig.skipAnimations = true;      // the pill's exit motion would otherwise keep it in the DOM for the test
    useCopiedLinkStore.getState().reset();
    useWindowStore.setState({ windows: [BROWSER, NOTES], nextZ: 10 });
    api.get.mockImplementation(async (url) => {
      if (url.includes('/b1/page-link')) return PAGE;
      if (url.includes('/n1/page-link')) return { window_id: 'n1', available: false, reason: 'no_page' };
      return { available: false };
    });
  });
  afterEach(() => {
    MotionGlobalConfig.skipAnimations = false;
    useCopiedLinkStore.getState().reset();
  });

  it('adres bildirmeyen uygulamada (Reddit) kopyalayınca başlıkta düğme çıkar; tıklayınca açar ve gider', async () => {
    render(<Live id="n1" />);
    expect(screen.queryByTestId('titlebar-copied-link')).toBeNull();
    copy('n1');
    const pill = screen.getByRole('button', { name: "PC'de aç (reddit.com)" });
    await act(async () => { fireEvent.click(pill); });
    expect(openExternal).toHaveBeenCalledWith(COPIED);
    await waitFor(() => expect(screen.queryByTestId('titlebar-copied-link')).toBeNull());   // after its exit motion
  });

  it('Hub: bildirmeyen uygulamada karo kopyalanan bağlantıyla görünür, kullanılınca (Hub kapanır) hem karo hem başlık gider', async () => {
    render(<Live id="n1" />);
    copy('n1');
    const tile = await hubTile();
    expect(tile.title).toContain('reddit.com');
    await act(async () => { fireEvent.click(tile); });
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(COPIED));
    await waitFor(() => expect(screen.queryByTestId('titlebar-copied-link')).toBeNull());
    fireEvent.click(screen.getByLabelText('Pencere Hub ayarları'));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('hub-open-pc')).toBeNull();          // Reddit says no page: nothing stays behind
  });

  it('sayfa bildiren uygulamada kopyalanan önce gelir; kullanılınca kalıcı sayfa yerinde durur', async () => {
    render(<Live id="b1" />);
    copy('b1');
    let tile = await hubTile();
    expect(tile.title).toContain('reddit.com');
    await act(async () => { fireEvent.click(tile); });
    await waitFor(() => expect(openExternal).toHaveBeenLastCalledWith(COPIED));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: "Pencere Hub'ı" })).toBeNull());
    fireEvent.click(screen.getByLabelText('Pencere Hub ayarları'));
    tile = await screen.findByTestId('hub-open-pc');
    expect(tile.title).toContain('en.wikipedia.org');                // the permanent page is untouched
    await act(async () => { fireEvent.click(tile); });
    await waitFor(() => expect(openExternal).toHaveBeenLastCalledWith(PAGE.url));
  });

  it('süre dolunca Hub\'daki geçici karo gider, kalıcı sayfa kalır', async () => {
    render(<Live id="b1" />);
    copy('b1');
    act(() => useCopiedLinkStore.getState().drop('b1'));             // what the 30 s timer does
    const tile = await hubTile();
    expect(tile.title).toContain('en.wikipedia.org');
  });
});

describe('görev çubuğu menüsü modeli', () => {
  it('"PC\'de aç" yalnız gerçek uygulama + bildirilen sayfa varsa sunulur', () => {
    const win = { id: 'b1', focused: true, minimized: false };
    expect(appMenuModel(win, { hasSession: true, hasPageLink: true }).canOpenOnPc).toBe(true);
    expect(appMenuModel(win, { hasSession: true, hasPageLink: false }).canOpenOnPc).toBe(false);
    expect(appMenuModel(win, { hasSession: false, hasPageLink: true }).canOpenOnPc).toBe(false);
    expect(appMenuModel(win, { hasSession: true }).canOpenOnPc).toBe(false);
  });
});

describe('medya merkezi', () => {
  const session = (package_, extra = {}) => ({
    id: package_, package: package_, source: 'Uygulama', title: 'Parça', artist: 'Sanatçı', art: null, artPending: false,
    progress: 25, positionMs: 50_000, durationMs: 200_000, is_playing: true, trackKey: 'a|b', ...extra,
  });
  const mount = (s) => render(
    <MediaCenter sessions={[s]} activeId={s.id} playing onSelect={vi.fn()} onToggle={vi.fn()} onStep={vi.fn()} onSeek={vi.fn()} onOpenApp={vi.fn()} onPauseAll={vi.fn()} />,
  );

  it('çalan uygulama sayfa bildiriyorsa kapağın üstünde düğme çıkar ve sayfayı açar', async () => {
    api.get.mockResolvedValue(VIDEO);
    mount(session('com.google.android.youtube'));
    const chip = await screen.findByTestId('media-open-on-pc');
    expect(chip.getAttribute('aria-label')).toBe("PC'de aç: youtube.com · 6:39");
    fireEvent.click(chip);
    await waitFor(() => expect(openExternal).toHaveBeenCalledWith(YT));
  });

  it('adres bildirmeyen müzik uygulamasında düğme yoktur', async () => {
    api.get.mockResolvedValue({ package: 'com.google.android.apps.youtube.music', available: false, reason: 'no_page' });
    mount(session('com.google.android.apps.youtube.music'));
    await waitFor(() => expect(pageGets()).toHaveLength(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('media-open-on-pc')).toBeNull();
  });
});
