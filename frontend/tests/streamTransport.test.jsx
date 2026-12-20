// One play button for every stream that is not on the stage (rows of "Diğer akışlar", the flyout's mini player): the same
// component, the same capsule, only its tone differs. It acts on ITS stream and nothing else.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { StreamTransport } from '../src/ui/media/StreamTransport.jsx';

const SRC = join(__dirname, '..', 'src');
const read = (file) => readFileSync(join(SRC, file), 'utf8');

describe('StreamTransport', () => {
  const session = { id: 'b' };

  it('is previous · play · next in one capsule, and each acts on its own stream', () => {
    const onToggle = vi.fn();
    const onStep = vi.fn();
    const { container } = render(<StreamTransport session={session} playing percent={40} onToggle={onToggle} onStep={onStep} />);
    const buttons = [...container.querySelectorAll('.media-transport-capsule button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['Önceki parça', 'Duraklat', 'Sonraki parça']);
    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);
    fireEvent.click(buttons[2]);
    expect(onStep.mock.calls).toEqual([[-1, session], [1, session]]);
    expect(onToggle).toHaveBeenCalledWith(session);
  });

  it('draws the progress ring only when it is given a percentage', () => {
    const { container, rerender } = render(<StreamTransport session={session} percent={25} />);
    expect(container.querySelector('.media-transport-arc')).not.toBeNull();
    rerender(<StreamTransport session={session} />);
    expect(container.querySelector('.media-transport-arc')).toBeNull();
  });

  it('knows two tones: ink (the panel\'s rows) and glass (the flyout card)', () => {
    const { container, rerender } = render(<StreamTransport session={session} />);
    expect(container.querySelector('.media-transport').dataset.tone).toBe('ink');
    rerender(<StreamTransport session={session} tone="glass" />);
    expect(container.querySelector('.media-transport').dataset.tone).toBe('glass');
  });

  it('is used by both places and written once', () => {
    for (const file of ['taskbar/media-center/SessionSheet.jsx', 'taskbar/media-center/SessionPeek.jsx']) {
      const text = read(file);
      expect(text, file).toContain('<StreamRow');                                   // one row, written once (ui/media/StreamRow.jsx)
      expect(text, file).not.toMatch(/SkipBack|SkipForward|function StepButton|Scrubber|MediaArt/);
    }
    expect(read('ui/media/StreamRow.jsx')).toContain('<StreamTransport');
    expect(screen).toBeTruthy();
  });

  it('the position bar opens under the text, never for the cover, and the row\'s ground grows with the capsule', () => {
    const css = read('index.css');
    expect(css).toMatch(/\.media-row:is\(:has\(\.media-fade-text:hover, \.media-row-scrub:hover/);
    expect(css).not.toMatch(/\.media-row:is\(:hover, :has\(:focus-visible\), :has\(\[data-dragging\]\)\) \.media-row-scrub/);
    expect(css).toMatch(/\.media-row:has\(\.media-transport:is\(:hover, :has\(:focus-visible\)\)\)::before \{\s*right:/);
    expect(css).toMatch(/\.media-peek:has\(\.media-transport:is\(:hover, :has\(:focus-visible\)\)\) \{\s*right:/);
  });
});
