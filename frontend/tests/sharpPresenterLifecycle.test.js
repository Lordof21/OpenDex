// A canvas whose WebGL context was given up (destroy → loseContext) hands that SAME dead context to the next getContext — React's StrictMode
// (tauri dev) runs an effect, its cleanup and the effect again on one canvas, so the second presenter got a lost context and every window said
// "sharpPresenter disabled: shader: null". The presenter must leave the context alive when it lets go.
import { describe, expect, it, vi } from 'vitest';
import { createSharpPresenter } from '../src/media/sharpPresenter.js';

/** A canvas like the browser's: the context it made once is the one it keeps handing out (and a lost one stays lost). */
function fakeCanvas() {
  const state = { lost: false, loseCalls: 0, deleted: [] };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, TEXTURE_2D: 5, TEXTURE_MIN_FILTER: 6, TEXTURE_MAG_FILTER: 7,
    TEXTURE_WRAP_S: 8, TEXTURE_WRAP_T: 9, LINEAR_MIPMAP_LINEAR: 10, LINEAR: 11, CLAMP_TO_EDGE: 12, UNPACK_FLIP_Y_WEBGL: 13, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 14,
    isContextLost: () => state.lost,
    createShader: () => (state.lost ? null : {}),
    shaderSource() {}, compileShader() {},
    getShaderParameter: (shader) => Boolean(shader),
    getShaderInfoLog: (shader) => (shader ? '' : null),
    deleteShader() {},
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true, getProgramInfoLog: () => '',
    getUniformLocation: () => ({}), createTexture: () => ({}), bindTexture() {}, texParameteri() {}, pixelStorei() {}, useProgram() {}, uniform1i() {},
    createVertexArray: () => ({}), bindVertexArray() {},
    deleteTexture: () => state.deleted.push('texture'), deleteVertexArray: () => state.deleted.push('vao'), deleteProgram: () => state.deleted.push('program'),
    getExtension: (name) => (name === 'WEBGL_lose_context' ? { loseContext: () => { state.lost = true; state.loseCalls += 1; } } : null),
  };
  return { state, canvas: { width: 1440, height: 3200, getContext: () => gl } };
}

describe('letting go of the presenter', () => {
  it('frees its GL objects and shrinks the buffer, but does not kill the context', () => {
    const { canvas, state } = fakeCanvas();
    const presenter = createSharpPresenter(canvas);
    presenter.destroy();
    expect(state.deleted).toEqual(expect.arrayContaining(['texture', 'vao', 'program']));
    expect(state.loseCalls).toBe(0);
    expect(canvas.width).toBeLessThanOrEqual(1);                 // the drawing buffer is not kept at the size it was shown
  });

  it('a second presenter on the same canvas works (StrictMode: effect, cleanup, effect)', () => {
    const { canvas } = fakeCanvas();
    createSharpPresenter(canvas).destroy();
    expect(createSharpPresenter(canvas)).not.toBeNull();
  });

  it('a canvas whose context is already lost says so instead of "shader: null"', () => {
    const { canvas, state } = fakeCanvas();
    state.lost = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(createSharpPresenter(canvas)).toBeNull();
    expect(String(warn.mock.calls[0].join(' '))).toMatch(/context was lost/);
    warn.mockRestore();
  });
});
