// Text that no single key gives has to reach the phone too: Korean, Japanese and Chinese are composed by an input method, and the
// emoji panel inserts its picture without any key. Both exist only for a focused text field.

import React, { useRef } from 'react';
import { act, cleanup, fireEvent, queryAllByRole, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
  wsUrl: (p) => `ws://test${p}`,
}));

import { api } from '../src/lib/api.js';
import { usePhoneKeyboard } from '../src/window/phoneInput.js';

function Surface({ id = 'w1', focused = true, game = false }) {
  const canvasRef = useRef(null);
  const touchRef = useRef(null);
  usePhoneKeyboard({ canvasRef, touchRef, targetId: id, owns: () => focused, game: () => ({ game }) });
  return <canvas ref={canvasRef} data-testid={id} />;
}

/** What has the keyboard, inside a shadow tree as well: the place where the system puts its text. */
function focusedElement() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

const sent = () => api.post.mock.calls.map(([, body]) => body);
const fire = (event) => act(() => { focusedElement().dispatchEvent(event); });
const key = (name, extra = {}) => fire(new KeyboardEvent('keydown', { key: name, bubbles: true, composed: true, cancelable: true, ...extra }));

/** An input method at work: every key of it is a "Process" key, the text comes with the end. */
function compose(text, keys = 3) {
  fire(new CompositionEvent('compositionstart', { bubbles: true, composed: true }));
  for (let i = 0; i < keys; i += 1) {
    key('Process', { keyCode: 229, isComposing: true });
    fire(new InputEvent('input', { data: text, inputType: 'insertCompositionText', isComposing: true, bubbles: true, composed: true }));
  }
  fire(new CompositionEvent('compositionend', { data: text, bubbles: true, composed: true }));
}

beforeEach(() => {
  api.post.mockReset();
  api.post.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('composed text in a phone window', () => {
  it.each([['Korean', '한글'], ['Japanese', '日本語'], ['Chinese', '你好']])('sends %s once, when it is finished', (_name, text) => {
    render(<Surface />);
    compose(text);
    expect(sent()).toEqual([{ window_id: 'w1', kind: 'text', text }]);
  });

  it('sends what the emoji panel inserts', () => {
    render(<Surface />);
    fire(new InputEvent('input', { data: '😀', inputType: 'insertText', bubbles: true, composed: true }));
    expect(sent()).toEqual([{ window_id: 'w1', kind: 'text', text: '😀' }]);
  });

  it('leaves the keys of the input method to it: Enter confirms the word and is not pressed on the phone', () => {
    render(<Surface />);
    key('Enter', { isComposing: true });
    expect(sent()).toEqual([]);
    key('Enter');
    expect(sent()).toEqual([{ window_id: 'w1', kind: 'keycode', key: 'enter' }]);
  });

  it('goes to the window in front, and follows it', () => {
    const both = (front) => <><Surface id="w1" focused={front === 'w1'} /><Surface id="w2" focused={front === 'w2'} /></>;
    const view = render(both('w1'));
    compose('가');
    view.rerender(both('w2'));
    compose('나');
    expect(sent().map((b) => [b.window_id, b.text])).toEqual([['w1', '가'], ['w2', '나']]);
  });
});

describe('what stays as it was', () => {
  // The phone app asks Windows what a click went into, and brings the phone's keyboard for a text box. The field lies right under
  // every click, so a tap anywhere in a phone window (a new tab in Chrome) brought it.
  it('is no text box for whoever asks the system, not even under the click', () => {
    const view = render(<Surface />);
    vi.useFakeTimers();
    fireEvent.pointerDown(view.getByTestId('w1'), { clientX: 120, clientY: 80 });
    act(() => { vi.runAllTimers(); });
    vi.useRealTimers();
    const field = focusedElement();
    expect(field.tagName).toBe('TEXTAREA');
    expect(field.getRootNode().host.style.left).toBe('120px');
    expect(queryAllByRole(field.getRootNode(), 'textbox', { hidden: true })).toEqual([]);
    expect(field.getAttribute('role')).toBe('group');
  });

  it('an ordinary key goes out once, as a key, and no listener takes the window for a text field', () => {
    const targets = [];
    const spy = (e) => targets.push(e.target.closest('input, textarea, select, [contenteditable]'));
    window.addEventListener('keydown', spy);
    render(<Surface />);
    key('a');
    window.removeEventListener('keydown', spy);
    expect(sent()).toEqual([{ window_id: 'w1', kind: 'char', char: 'a' }]);
    expect(targets).toEqual([null]);
  });

  it('a game gets keys, never an input method', () => {
    render(<Surface game />);
    expect(focusedElement()).toBe(document.body);
  });

  it('a text field of OpenDeX keeps the keyboard', () => {
    const own = document.body.appendChild(document.createElement('input'));
    own.focus();
    render(<Surface />);
    expect(document.activeElement).toBe(own);
    own.remove();
  });

  it('nothing is left behind when the window closes', () => {
    const before = document.body.childElementCount;
    render(<Surface />).unmount();
    cleanup();
    expect(document.body.childElementCount).toBe(before);
  });
});
