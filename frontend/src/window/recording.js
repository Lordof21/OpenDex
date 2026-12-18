// A window's video recording: its picture, with its own sound where this page plays it, written to the video folder (Videos\OpenDeX
// unless the settings name another) a second at a time (a long recording never sits in memory, and one cut short is still a playable
// file).
//
// The picture is copied onto a canvas of a fixed size (the encoder cannot follow a resize of the window): a window that changes
// shape during the recording is fitted inside it. `region`: only a part of the picture, kept as fractions of it so it stays on the same
// content when the picture's size changes; when the picture turns from portrait to landscape the part means nothing, and the
// recording ends there (what was recorded is saved).
import { create } from 'zustand';
import { inTauri } from '../lib/isTauri.js';
import { logger } from '../lib/logger.js';
import { useSystemStore } from '../state/systemStore.js';
import { appAudioMixer } from '../media/appAudioMixer.js';
import { pictureOf, screenshotName } from './screenshot.js';
import { areaRecording, closeArea, showShelf } from './captureStore.js';
import { evenSize, fromFraction, toFraction, turned } from './captureRegion.js';
import { t } from '../i18n/index.js';

export const FPS = 30;
const CHUNK_MS = 1000;
const BITS_PER_SECOND = 8_000_000;
const GONE_AFTER_MS = 3000;
const TYPES = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1,opus',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm',
];

/** Window id → when its recording started (ms). */
export const useRecordingStore = create(() => ({ since: {} }));

const running = new Map(); // window id → stop()
const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

export const recordingType = () => TYPES.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || null;

function mark(winId, since) {
  const next = { ...useRecordingStore.getState().since };
  if (since) next[winId] = since;
  else delete next[winId];
  useRecordingStore.setState({ since: next });
}

/** Where the chunks go: a file the shell appends to, or (in a plain browser) one download at the end. */
async function openSink(name, extension) {
  if (inTauri()) {
    const { invoke } = await import('@tauri-apps/api/core');
    const id = await invoke('recording_start', { name, extension });
    return {
      write: async (blob) => invoke('recording_append', new Uint8Array(await blob.arrayBuffer()), { headers: { 'x-id': String(id) } }),
      close: () => invoke('recording_finish', { id }),
    };
  }
  const chunks = [];
  return {
    write: async (blob) => chunks.push(blob),
    close: async () => {
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(chunks)), download: `${name}.${extension}` });
      link.click();
      URL.revokeObjectURL(link.href);
      return `${name}.${extension}`;
    },
  };
}

/**
 * @param {string} winId
 * @param {string} title
 * @param {{x:number,y:number,w:number,h:number}|null} region  a rectangle of the picture in its own pixels; null: all of it
 */
export async function startRecording(winId, title, region = null) {
  if (running.has(winId)) return false;
  const first = pictureOf(winId);
  const type = recordingType();
  if (!first || !type) {
    toast(t(first ? 'record.unsupported' : 'screenshot.no_picture'), 'warning');
    return false;
  }
  running.set(winId, () => {});                                 // a second press while starting is not a second recording
  let sound = null;
  let timer = null;
  try {
    const canvas = document.createElement('canvas');
    const start = { w: first.width, h: first.height };
    const fraction = region ? toFraction(region, start) : null;
    const wanted = region || { x: 0, y: 0, w: first.width, h: first.height };
    canvas.width = evenSize(wanted.w);
    canvas.height = evenSize(wanted.h);
    const context = canvas.getContext('2d', { alpha: false });
    let source = first;
    let lostAt = null;
    let turnedAway = false;
    const draw = () => {
      if (!source.isConnected) source = pictureOf(winId) || source;
      if (!source.isConnected) {
        lostAt ??= performance.now();
        if (performance.now() - lostAt > GONE_AFTER_MS) stopRecording(winId);      // the window was closed
        return;
      }
      lostAt = null;
      const size = { w: source.width, h: source.height };
      if (fraction && turned(start, size) && !turnedAway) {
        turnedAway = true;
        toast(t('record.area_turned'), 'warning');
        stopRecording(winId);
        return;
      }
      const part = fraction ? fromFraction(fraction, size) : { x: 0, y: 0, w: size.w, h: size.h };
      const scale = Math.min(canvas.width / part.w, canvas.height / part.h);
      const [w, h] = [part.w * scale, part.h * scale];
      context.fillStyle = 'black';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(source, part.x, part.y, part.w, part.h, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    };
    draw();
    const startedAt = Date.now();

    const stream = canvas.captureStream(FPS);
    sound = appAudioMixer.tap(winId);
    if (sound) stream.addTrack(sound.track);
    const sink = await openSink(screenshotName(title, new Date(), Boolean(region)), type.startsWith('video/mp4') ? 'mp4' : 'webm');
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: BITS_PER_SECOND });
    let queue = Promise.resolve();
    let broken = null;
    recorder.ondataavailable = (event) => {
      if (!event.data?.size) return;
      queue = queue.then(() => sink.write(event.data)).catch((err) => {
        broken = err;
        stopRecording(winId);
      });
    };
    const finished = new Promise((resolve) => { recorder.onstop = resolve; });
    recorder.onerror = (event) => { broken = event.error || new Error('recorder'); stopRecording(winId); };

    const end = () => {
      clearInterval(timer);
      sound?.stop();
      running.delete(winId);
      mark(winId, null);
      if (fraction) closeArea();                                // the region's frame goes with its recording
    };
    running.set(winId, async () => {
      end();
      if (recorder.state !== 'inactive') recorder.stop();
      await finished;
      stream.getTracks?.().forEach((track) => { try { track.stop(); } catch {} });
      canvas.width = 0;
      canvas.height = 0;
      try {
        await queue;
        const path = await sink.close();
        if (broken) throw broken;
        showShelf({ winId, kind: 'video', title, path, silent: !sound, seconds: Math.round((Date.now() - startedAt) / 1000) });
      } catch (err) {
        logger.warn('record', 'kayıt tamamlanamadı', err);
        toast(t('record.failed'), 'error');
      }
    });
    timer = setInterval(draw, 1000 / FPS);
    recorder.start(CHUNK_MS);
    mark(winId, Date.now());
    if (fraction) areaRecording(fraction);
    return true;
  } catch (err) {
    clearInterval(timer);
    sound?.stop();
    running.delete(winId);
    logger.warn('record', 'kayıt başlatılamadı', err);
    toast(t('record.failed'), 'error');
    return false;
  }
}

export async function stopRecording(winId) {
  await running.get(winId)?.();
}

export const toggleRecording = (winId, title) => (running.has(winId) ? stopRecording(winId) : startRecording(winId, title));

/** How long a recording has run, as the header and the capture bar show it: "0:05", "12:40". */
export function recordingClock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
