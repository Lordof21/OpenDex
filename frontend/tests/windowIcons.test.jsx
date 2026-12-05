// Pencere başlığının iki özel ikonu: "telefondan geri al" ve "ses telefonda". Telefona aktarılınca düğme gerçekten GERİ ALIR (kendi ikonu,
// kendi adı, tıklama yeniden aktarmaz); ses telefona yönlenince ses ikonu, yanındaki "telefona aktar" telefonundan ayrışır.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../src/lib/api.js', () => ({
  BASE: 'http://localhost:8710',
  api: { get: vi.fn().mockResolvedValue([]), post: vi.fn().mockResolvedValue({ ok: true }), put: vi.fn().mockResolvedValue({}) },
  wsUrl: (p) => `ws://test${p}`,
}));
vi.mock('../src/settings/settingsApi.js', () => ({
  getSettings: vi.fn().mockResolvedValue({ phone_handoff_windowing: 'freeform' }),
  saveSettings: vi.fn().mockResolvedValue({}),
  subscribeSettings: vi.fn(() => () => {}),
}));

import TitleBar from '../src/window/TitleBar.jsx';
import AudioButton from '../src/window/titlebar/AudioButton.jsx';
import { RouteSelector, routeOption } from '../src/ui/audioRouting.jsx';
import { PcReturnIcon, PhoneSoundIcon } from '../src/ui/icons/WindowIcons.jsx';
import { useAudioMixerStore } from '../src/state/audioMixerStore.js';
import { useWindowStore } from '../src/window/windowStore.js';

const WIN = { id: 'w1', package: 'com.google.android.youtube', title: 'YouTube', focused: true, x: 10, y: 10, w: 600, h: 400 };
const bar = (win = WIN) => render(
  <TitleBar win={win} onDragStart={() => {}} frameRef={{ current: null }} pipWindow={null} setPipWindow={() => {}} />,
);
const iconOf = (el) => el.querySelector('svg')?.getAttribute('data-icon') ?? el.querySelector('svg')?.getAttribute('class') ?? '';

beforeEach(() => {
  vi.clearAllMocks();
  useWindowStore.setState({ windows: [{ ...WIN }], nextZ: 10 });
});
afterEach(cleanup);

describe('özel ikonlar', () => {
  it('ikisi de currentColor çizgili, aria-hidden, className ile boyutlanan SVG', () => {
    for (const [Icon, name] of [[PcReturnIcon, 'pc-return'], [PhoneSoundIcon, 'phone-sound']]) {
      const { container, unmount } = render(<Icon className="size-4" />);
      const svg = container.querySelector('svg');
      expect(svg).toHaveAttribute('data-icon', name);
      expect(svg).toHaveAttribute('stroke', 'currentColor');
      expect(svg).toHaveAttribute('aria-hidden', 'true');
      expect(svg).toHaveClass('size-4');
      expect(svg).toHaveAttribute('viewBox', '0 0 24 24');
      unmount();
    }
  });

  it('çizgi kalınlığı değiştirilebilir (lucide gibi)', () => {
    const { container } = render(<PcReturnIcon strokeWidth={1.5} />);
    expect(container.querySelector('svg')).toHaveAttribute('stroke-width', '1.5');
  });
});

describe('başlık: "Telefona aktar" → aktarılınca "PC\'ye geri al"', () => {
  it('uygulama PC\'deyken: telefon ikonlu "Telefona aktar" düğmesi, geri al düğmesi yok', () => {
    bar();
    expect(screen.getByLabelText('Telefona aktar')).toBeInTheDocument();
    expect(screen.queryByTestId('titlebar-take-back')).toBeNull();
  });

  it('uygulama telefondayken: düğme "PC\'ye Geri Al" olur, kendi ikonunu taşır ve "Telefona aktar" yok olur', () => {
    bar({ ...WIN, handoffToPhone: true });
    const back = screen.getByTestId('titlebar-take-back');
    expect(back).toHaveAttribute('aria-label', "PC'ye Geri Al");
    expect(iconOf(back)).toBe('pc-return');
    expect(screen.queryByLabelText('Telefona aktar')).toBeNull();
  });

  it('geri al düğmesine basmak GERİ ALIR; aktarım komutunu yeniden göndermez', () => {
    const reclaim = vi.spyOn(useWindowStore.getState(), 'reclaimWindow').mockResolvedValue(undefined);
    const handoff = vi.spyOn(useWindowStore.getState(), 'handoffWindowToPhone').mockResolvedValue(undefined);
    bar({ ...WIN, handoffToPhone: true });
    fireEvent.click(screen.getByTestId('titlebar-take-back'));
    expect(reclaim).toHaveBeenCalledWith('w1');
    expect(handoff).not.toHaveBeenCalled();
  });

  it('DeX-içi kırpma penceresinde geri alınan şey kaynak Workspace görevidir', () => {
    const reclaim = vi.spyOn(useWindowStore.getState(), 'reclaimWindow').mockResolvedValue(undefined);
    bar({ ...WIN, handoffToPhone: true, sourceTaskId: 'task-7' });
    fireEvent.click(screen.getByTestId('titlebar-take-back'));
    expect(reclaim).toHaveBeenCalledWith('task-7');
  });

  it('uygulama geri gelince düğme eski haline döner', () => {
    const { rerender } = bar({ ...WIN, handoffToPhone: true });
    expect(screen.getByTestId('titlebar-take-back')).toBeInTheDocument();
    rerender(<TitleBar win={{ ...WIN, handoffToPhone: false }} onDragStart={() => {}} frameRef={{ current: null }} pipWindow={null} setPipWindow={() => {}} />);
    expect(screen.queryByTestId('titlebar-take-back')).toBeNull();
    expect(screen.getByLabelText('Telefona aktar')).toBeInTheDocument();
  });
});

const app = (over = {}) => ({
  package: 'com.google.android.youtube', route: 'pc', live_route: 'pc', volume: 0.7, muted: false,
  explicit: false, windows: ['w1'], on_phone: false, stream_id: 3, error: null, ...over,
});
const seed = (apps) => {
  useAudioMixerStore.getState().reset();
  useAudioMixerStore.getState().onAudioMode({ mode: 'per_app', supported: true });
  apps.forEach((a) => useAudioMixerStore.getState().onAppAudioState(a));
};

describe('ses düğmesi: ses telefondayken kendi ikonu', () => {
  it('ses telefondayken "telefon + hoparlör" ikonu (düz telefon DEĞİL: yanındaki aktarma ikonuyla karışırdı)', () => {
    seed([app({ route: 'phone', live_route: 'phone' })]);
    render(<AudioButton windowId="w1" />);
    const button = screen.getByRole('button', { name: /telefonda/i });
    expect(iconOf(button)).toBe('phone-sound');
  });

  it('ses DeX\'teyken hoparlör (lucide), sessizdeyken çarpılı hoparlör — telefon ikonu yok', () => {
    seed([app()]);
    const { unmount } = render(<AudioButton windowId="w1" />);
    const speaker = screen.getByRole('button', { name: 'Sessize al' });
    expect(iconOf(speaker)).toContain('lucide-volume');
    expect(iconOf(speaker)).not.toBe('phone-sound');
    unmount();
    seed([app({ muted: true })]);
    render(<AudioButton windowId="w1" />);
    expect(iconOf(screen.getByRole('button', { name: 'Sesi aç' }))).toContain('lucide-volume-x');
  });

  it('telefon sesi açılır penceresinde de aynı ikon ("uygulama telefona devredildi")', () => {
    seed([app({ route: 'phone', live_route: 'phone', on_phone: true })]);
    render(<AudioButton windowId="w1" />);
    fireEvent.click(screen.getByRole('button', { name: /telefonda/i }));
    const dialog = screen.getByRole('dialog', { name: 'Pencere ses ayarları' });
    expect(dialog.querySelector('svg[data-icon="phone-sound"]')).not.toBeNull();
  });

  it('ses yolu seçici: "Telefon" seçeneği her yerde aynı ikonla çizilir', () => {
    expect(routeOption('phone').icon).toBe(PhoneSoundIcon);
    const { container } = render(<RouteSelector value="phone" onChange={() => {}} label="Ses çıkışı" />);
    expect(within(container).getAllByRole('radio').length).toBeGreaterThan(0);
    expect(container.querySelector('svg[data-icon="phone-sound"]')).not.toBeNull();
  });
});
