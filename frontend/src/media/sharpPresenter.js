// High-quality downscaling of a video canvas for display (the phone mirror: a 1440×3200 screen shown in a window a third of that).
//
// The browser shrinks a canvas through CSS with one bilinear tap per screen pixel: past ~2× smaller, most source pixels are skipped,
// fine text crawls and jags. Players solve it on the GPU; this does what they do, cheaply:
//   1. the frame is uploaded as a texture and its mip chain built (each level a 2×2 box average of the one before);
//   2. per screen pixel, the level whose texel is just under the pixel's footprint is chosen and the footprint is AREA-averaged
//      there with four bilinear taps (a box filter: no aliasing, and sharper than trilinear blending between two levels).
// The result is drawn at the size it is SHOWN (×devicePixelRatio), so what is left for CSS is ~1:1.
//
// The source canvas is not touched: screenshots, recording and touch mapping keep reading the full-size frame from it.

const VERTEX = `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0));
out vec2 uv;
void main() {
  vec2 p = P[gl_VertexID];
  uv = (p + 1.0) * 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D frame;
uniform vec2 ratio;          // source size / target size, per axis (>= 1)
uniform float sharpen;       // 0.0 = off, ~0.35 = adaptive, ~0.70 = ultra (replaces heavy SVG feConvolveMatrix)
in vec2 uv;
out vec4 color;
void main() {
  float lod = max(0.0, floor(log2(max(ratio.x, ratio.y))));
  vec2 level = vec2(textureSize(frame, int(lod)));
  vec2 foot = ratio / exp2(lod);                 // the pixel's footprint in this level's texels (1..2)
  vec2 d = (foot * 0.25) / level;                // four taps a quarter footprint from the centre
  vec3 c = (textureLod(frame, uv + vec2(-d.x, -d.y), lod).rgb
          + textureLod(frame, uv + vec2( d.x, -d.y), lod).rgb
          + textureLod(frame, uv + vec2(-d.x,  d.y), lod).rgb
          + textureLod(frame, uv + vec2( d.x,  d.y), lod).rgb) * 0.25;
  if (sharpen > 0.001) {
    vec2 px = foot / level;
    vec3 n = textureLod(frame, uv + vec2(0.0, -px.y), lod).rgb;
    vec3 s = textureLod(frame, uv + vec2(0.0,  px.y), lod).rgb;
    vec3 e = textureLod(frame, uv + vec2( px.x, 0.0), lod).rgb;
    vec3 w = textureLod(frame, uv + vec2(-px.x, 0.0), lod).rgb;
    vec3 avg = (n + s + e + w) * 0.25;
    c = clamp(c + (c - avg) * sharpen, 0.0, 1.0);
  }
  color = vec4(c, 1.0);
}`;

/** Below this scale (shown size / frame size, in device pixels) the presenter is worth it; above, CSS is near 1:1 and fine. */
export const PRESENT_BELOW = 0.8;

/**
 * The scale a frame is shown at, in device pixels: the larger axis ratio of its box (so `contain`, `cover` and `fill` all get at least
 * one presented pixel per screen pixel), times the window's own zoom; never above 1 (nothing is enlarged here).
 */
export function presentScale(boxW, boxH, frameW, frameH, dpr = 1, zoom = 1) {
  if (!(boxW > 0 && boxH > 0 && frameW > 0 && frameH > 0)) return 1;
  return Math.min(1, Math.max(boxW / frameW, boxH / frameH) * dpr * zoom);
}

/** True when the shader reads below the full-size level: its `lod = floor(log2(max ratio))` is above 0, i.e. a 2× shrink or more. */
export function usesMipmaps(ratioX, ratioY) {
  return Math.max(ratioX, ratioY) >= 2;
}

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`sharpPresenter shader: ${log}`);
  }
  return shader;
}

/** A presenter on `canvas`, or null when WebGL2 is not available (the plain CSS scaling stays). */
export function createSharpPresenter(canvas) {
  let gl = null;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false,
      desynchronized: true, powerPreference: 'high-performance',
    });
  } catch {
    gl = null;
  }
  if (!gl) return null;
  if (gl.isContextLost()) {
    // A canvas hands out the context it made first, and a lost one stays lost: say what it is instead of a shader error with no text.
    console.warn('[sharpPresenter] disabled: the canvas context was lost before it could be used');
    return null;
  }
  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'link');
  } catch (err) {
    console.warn('[sharpPresenter] disabled:', err);
    return null;
  }
  const ratioAt = gl.getUniformLocation(program, 'ratio');
  const frameAt = gl.getUniformLocation(program, 'frame');
  const sharpenAt = gl.getUniformLocation(program, 'sharpen');
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.useProgram(program);
  gl.uniform1i(frameAt, 0);
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  let hasFullTex = false;
  let hasMips = true;   // the filter set above

  return {
    /** Draws `source` (a canvas / VideoFrame) into this canvas at `w`×`h`. False when the context is gone. */
    present(source, w, h, sharpenStrength = 0) {
      if (gl.isContextLost()) return false;
      const sw = source.width || source.displayWidth;
      const sh = source.height || source.displayHeight;
      if (!(sw > 0 && sh > 0 && w > 0 && h > 0)) return false;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      const rx = Math.max(1, sw / w);
      const ry = Math.max(1, sh / h);
      // The shader reads the levels below the full one only from a 2× shrink on (its lod); under that the chain would be rebuilt
      // every frame for nothing. Without mipmaps the texture must not ask for them, or it is incomplete (and samples black).
      const mips = usesMipmaps(rx, ry);
      if (mips !== hasMips) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
        hasMips = mips;
      }
      if (mips) gl.generateMipmap(gl.TEXTURE_2D);
      hasFullTex = true;
      gl.uniform2f(ratioAt, rx, ry);
      if (sharpenAt) gl.uniform1f(sharpenAt, sharpenStrength);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return true;
    },
    /** Releases the full-res mipmapped texture and drawing buffer while hidden/1:1 without killing the GL context. */
    park() {
      if (gl.isContextLost()) return;
      try {
        if (hasFullTex) {
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          hasFullTex = false;
        }
        if (canvas.width > 1 || canvas.height > 1) {
          canvas.width = 1;
          canvas.height = 1;
        }
      } catch {
        // already gone
      }
    },
    /**
     * Lets go of the GPU objects and shrinks the drawing buffer, but leaves the CONTEXT alive: a context given up with loseContext stays lost on
     * its canvas, and React (StrictMode in development: effect, cleanup, effect) builds the next presenter on the very same canvas — which then
     * found a dead context and never presented. The canvas goes away with its window; the context goes with it.
     */
    destroy() {
      try {
        gl.deleteTexture(texture);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
        canvas.width = 1;
        canvas.height = 1;
      } catch {
        // already gone
      }
    },
  };
}
