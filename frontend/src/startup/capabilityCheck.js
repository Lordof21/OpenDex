// Runtime capability discovery.
//
// Tauri uses the OS webview: WebView2 (Chromium) on Windows, WKWebView on macOS, WebKitGTK on Linux. WebCodecs support differs per
// engine, so every codec is tried (media/decodable.js) instead of assumed.

import { platform } from '../lib/platform.js';
import { measureDecodable } from '../media/decodable.js';

/** Said by the shell: WebKitGTK and WKWebView send the same kind of user agent. A plain browser during development counts as WebView2. */
export const detectWebviewEngine = () => platform().engine;

export async function checkWebCodecsSupport() {
  const { h264, h265, av1 } = await measureDecodable();
  return { h264, hevc: h265, av1, video: h264 || h265 || av1, audio: typeof AudioDecoder !== 'undefined' };
}

/**
 * Mirrors the backend's own "auto" resolution (scrcpy_launcher.py
 * _build_command(): effective_codec = video_codec or DEFAULT_VIDEO_CODEC;
 * "auto" -> "h265") so callers probe/report on the SAME codec the server
 * will actually spawn with, not a hardcoded guess.
 */
export function resolveEffectiveVideoCodec(projectVideoCodec) {
  if (!projectVideoCodec || projectVideoCodec === 'auto') return 'h265';
  return projectVideoCodec;
}

/**
 * Adaptive codec selection: raw PCM is the default everywhere (zero
 * decoder dependency); Opus only where AudioDecoder exists AND bandwidth is
 * constrained (wireless) — the backend makes the final call via settings.
 */
export function chooseAudioCodec(support) {
  return support.audio ? 'opus-capable' : 'raw';
}

export async function runStartupChecks() {
  const engine = detectWebviewEngine();
  const codecs = await checkWebCodecsSupport();
  return { engine, codecs, audioCodec: chooseAudioCodec(codecs) };
}
