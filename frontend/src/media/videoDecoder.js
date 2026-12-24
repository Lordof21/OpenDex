// Per-window H.264 decode → canvas.
//
// One WindowVideoDecoder per panel: own WebSocket, own VideoDecoder, own canvas.
// Wire format = scrcpy v4.x frame meta: 12-byte header (8B PTS+flags / 4B
// size) then Annex-B NAL data. With no `description` in the decoder config,
// WebCodecs accepts Annex-B directly.
//
// Bit layout (scrcpy v4.x, shifted down one bit from v3.3.1 to make room for
// a new top-bit "session packet" discriminator — see backend's
// streams/video_stream.py docstring):
// bit63 = session-packet flag, bit62 = config, bit61 = keyframe, low 61 bits
// = PTS. Bit63 is asserted 0 for everything that reaches this decoder — the
// backend intercepts and never forwards actual session packets over WS (they
// carry no NAL payload and would desync this parser); only ordinary media
// packets arrive here, just with config/keyframe one bit lower than pre-v4.x.

import { wsUrl } from '../lib/api.js';
import { closeSocket, openSocket } from '../lib/socketLife.js';
import { FramePacer } from './framePacer.js';
import { StreamStatsAccumulator } from './streamStats.js';
import { hevcSizeFromAnnexB, labelHevcAsSrgb } from './hevcSps.js';
import { labelAvcAsSrgb } from './avcSps.js';
import { AV1_CODEC, isAnnexB, labelAv1AsSrgb } from './av1.js';
import { avcConfig, hevcConfig, toLengthPrefixed } from './annexB.js';
import { platform } from '../lib/platform.js';

const HEADER_SIZE = 12;

// Text message to the backend's video socket: "my decoder cannot continue without a keyframe". The encoder's own keyframe
// is up to 10 s away (scrcpy's I-frame interval); the backend turns this into RESET_VIDEO and one follows in a few
// hundred ms. The backend rate-limits per window too — this throttle only keeps a dropping stream from spamming it.
export const KEYFRAME_REQUEST = 'keyframe';
export const KEYFRAME_REQUEST_MIN_INTERVAL_MS = 1000;
// Decoder errors in a row, without one picture in between, after which this engine is taken to be unable to decode the codec.
export const GIVE_UP_AFTER_ERRORS = 3;

export function parseFrameHeader(buffer) {
  const view = new DataView(buffer);
  const ptsAndFlags = view.getBigUint64(0);
  return {
    isConfig: Boolean((ptsAndFlags >> 62n) & 1n),
    isKeyFrame: Boolean((ptsAndFlags >> 61n) & 1n),
    ptsUs: Number(ptsAndFlags & ((1n << 61n) - 1n)),
    size: view.getUint32(8),
    // Zero-copy view over incoming WS ArrayBuffer (EncodedVideoChunk copies internally per WebCodecs spec).
    nalData: new Uint8Array(buffer, HEADER_SIZE),
  };
}

const CODEC_NAMES = { hvc1: 'h265', avc1: 'h264', av01: 'av1' };

/** The engine gives up on a codec: the phone is asked for another one (media/decodable.js). Loaded only when it happens. */
function reportUndecodable(fourcc) {
  import('./decodable.js').then((m) => m.dropCodec(CODEC_NAMES[fourcc])).catch(() => {});
}

/** WebCodecs codec dizesi: yapılandırma paketinden (Annex B: HEVC VPS/SPS ya da H.264 SPS) ya da AV1 bayrağından. */
function detectCodecString(spsNalData, isAv1) {
  if (isAv1) return AV1_CODEC;
  let codecString = 'avc1.64002a'; // High Profile 4.2 default
  if (spsNalData && spsNalData.byteLength >= 4) {
    const u8 = spsNalData instanceof Uint8Array ? spsNalData : new Uint8Array(spsNalData);
    for (let i = 0; i < u8.length - 4; i++) {
      if (u8[i] === 0 && u8[i + 1] === 0 && (u8[i + 2] === 1 || (u8[i + 2] === 0 && u8[i + 3] === 1))) {
        const nalStart = (u8[i + 2] === 0 && u8[i + 3] === 1) ? i + 4 : i + 3;
        if (nalStart >= u8.length) continue;

        // Check H.265 (HEVC): NAL Type = (byte >> 1) & 0x3F
        // VPS is 32, SPS is 33
        const hevcNalType = (u8[nalStart] >> 1) & 0x3f;
        if (hevcNalType === 32 || hevcNalType === 33) {
          codecString = 'hvc1.1.6.L120.B0'; // WebCodecs HEVC Main Profile Level 4.0
          break;
        }

        // Check H.264 (AVC): NAL Type = byte & 0x1F
        // SPS is 7
        const nalType = u8[nalStart] & 0x1f;
        if (nalType === 7 && nalStart + 3 < u8.length) {
          const profile = u8[nalStart + 1].toString(16).padStart(2, '0');
          const compat = u8[nalStart + 2].toString(16).padStart(2, '0');
          const level = u8[nalStart + 3].toString(16).padStart(2, '0');
          codecString = `avc1.${profile}${compat}${level}`;
          break;
        }
      }
    }
  }
  return codecString;
}

/**
 * Akışın kimliği: codec ailesi + (HEVC) kodlanmış boyut. Yapılandırma paketinde değişirse çalışan çözücü yeni akışı çözemez:
 * H.264 ⇄ H.265 ⇄ AV1 geçişi (ayar değişti, sunucu yeniden kuruldu) ya da flex resize'ta yeni boyut (HEVC'de akış içi SPS YOK,
 * boyut yalnız yapılandırma paketinde gelir; WebView2 boyutu kendisi izlemiyor, Chrome izliyor).
 */
function describeStream(spsNalData, isAv1) {
  const codec = detectCodecString(spsNalData, isAv1);
  const size = codec.startsWith('hvc1') ? hevcSizeFromAnnexB(spsNalData) : null;
  return { codec, size, key: codec.slice(0, 4) + (size ? `:${size.width}x${size.height}` : '') };
}

export class WindowVideoDecoder {
  constructor(canvas, { onFirstFrame, onFrameResolutionChanged, onBeforeResolutionChange, onFrameRendered, getCropRect, onCannotDecode = reportUndecodable } = {}) {
    this.canvas = canvas;
    this.ctx2d = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.ws = null;
    this.decoder = null;
    this.configData = null;
    this.onFirstFrame = onFirstFrame;
    this.onFrameResolutionChanged = onFrameResolutionChanged;
    this.onBeforeResolutionChange = onBeforeResolutionChange;
    this.onFrameRendered = onFrameRendered;
    // Workspace Sub-PiP: (frameW, frameH) => {sx, sy, sw, sh}. Verilirse canvas KAYNAK
    // karenin değil kırpılan bölgenin boyutunda tutulur ve yalnızca o bölge çizilir.
    this.getCropRect = getCropRect;
    this.onCannotDecode = onCannotDecode;
    this._errors = 0;             // decoder errors since the last picture
    // WebKitGTK takes H.264 / HEVC only in the MP4 form (annexB.js); AV1 is the same everywhere.
    this._repack = platform().engine === 'WebKitGTK';
    this.currentFrameWidth = 0;
    this.currentFrameHeight = 0;
    this.firstFrameSeen = false;
    this.destroyed = false;
    this.reconnectTimer = null;
    this.path = null;
    this._statsListeners = new Set();
    // GERÇEK ölçümler (streamStats.js): yalnız bir dinleyici (F8 telemetrisi) varken sayılır — yoksa paket başına
    // sayaç tutmak ve saniyelik zamanlayıcı boşa iş olurdu (bkz. onStats/offStats).
    this._stats = null;
    this._statsInterval = null;
    this._pacer = new FramePacer();
    this._lastKeyframeRequestMs = -Infinity;
    // Çözücüye henüz verilmemiş paketler (sırayla). Bağlanınca arka uç tüm GOP'u TEK SEFERDE yollar (yüzlerce paket): hepsini
    // çözücünün kendi kuyruğuna yığmak eşiği aşıp çözücüyü sıfırlıyor ve görüntü sonraki anahtar kareye kadar donuk kalıyordu.
    this._pending = [];
    this._warnedAt = new Map();
    // Set while the pictures replayed to us on joining are being decoded (see _onWireNotice).
    this._replay = null;
    // The paint gate (setVisible): while nobody can see the window, its frames are decoded but not drawn one by one.
    this._visible = true;
    this._unseen = null;          // the newest decoded frame not drawn yet
    this._unseenPaintMs = 0;      // when a frame was last drawn while unseen
  }

  // Çözücüye AYNI ANDA verilen paket sayısı. Gerisi `_pending`'de bekler ve çözücü boşaldıkça (dequeue) akar — hiçbir paket atlanmaz
  // (delta atmak referans zincirini bozardı), yalnızca eski kareler ekrana basılmaz (bkz. framePacer.js).
  static MAX_IN_FLIGHT = 16;
  // Bekleyen paket sayısı bunu aşarsa çözücü gerçekten yetişemiyordur: temiz bir decoder ile bir sonraki keyframe'ten devam edilir.
  // 450 (~7.5 s @ 60fps): safely above GOP replay bursts (~300) while capping stalled backlog RAM (< 12 MB).
  static MAX_PENDING = 450;
  // Tekrar oynatma bitmeden çözücü bu kadar süre boş kalırsa elde tutulan kare çizilir (bazı çözücüler son kareyi yeni girdi gelene dek vermez).
  static REPLAY_SETTLE_MS = 400;
  // Tekrar oynatmayı çizmeden bekleme üst sınırı: yavaş bir çözücü pencereyi boş bırakmasın.
  static REPLAY_MAX_MS = 5000;
  // Görünmeyen pencere en geç bu aralıkta bir kare çizer: görev çubuğu önizlemesi ve ekran görüntüsü çok eskimez.
  static UNSEEN_PAINT_MS = 1000;

  /**
   * The paint gate. Unseen (minimized, behind a window that fills the screen, page hidden): each decoded frame replaces the one
   * held before it instead of being drawn, except the first one, one of a new size (the resize flow waits for it) and one a
   * second. Seen again: the held frame is drawn at once, so the window never shows an old picture.
   * Decoding itself never stops: skipping a frame would break the reference chain.
   */
  setVisible(visible) {
    const next = Boolean(visible);
    if (next === this._visible) return;
    this._visible = next;
    if (!next) {
      this._unseenPaintMs = performance.now();
      return;
    }
    const held = this._unseen;
    this._unseen = null;
    if (!held) return;
    if (this.destroyed) {
      held.close();
      return;
    }
    const ts = held.timestamp; // _paint kareyi kapatır
    this._paint(held);
    this._stats?.onFrameRendered(performance.now(), ts);
  }

  /** While unseen: true when this frame is drawn anyway (see setVisible). */
  _paintsWhileUnseen(frame, nowMs) {
    if (!this.firstFrameSeen) return true;
    if (frame.displayWidth !== this.currentFrameWidth || frame.displayHeight !== this.currentFrameHeight) return true;
    return nowMs - this._unseenPaintMs >= WindowVideoDecoder.UNSEEN_PAINT_MS;
  }

  _dropUnseen() {
    this._unseen?.close();
    this._unseen = null;
  }

  /** Aynı uyarıyı en çok 2 sn'de bir yazar (kopan bir çözücü saniyede yüzlerce satır üretip günlüğü ve arka ucu boğuyordu). */
  _warnThrottled(key, ...args) {
    const now = performance.now();
    const last = this._warnedAt.get(key);
    if (last !== undefined && now - last.at < 2000) {
      last.skipped += 1;
      return;
    }
    console.warn(...args, last?.skipped ? `(+${last.skipped} benzer)` : '');
    this._warnedAt.set(key, { at: now, skipped: 0 });
  }

  connect(path) {
    this.path = path || this.path;
    openSocket(this, wsUrl(this.path), {
      binary: true,
      quickRetryMs: 400,
      onMessage: (ev) => (typeof ev.data === 'string' ? this._onWireNotice(ev.data) : this._onWireChunk(ev.data)),
      onClosed: () => this._endReplay(),
    });
  }

  _ensureDecoder(spsNalData) {
    if (this.decoder && this.decoder.state !== 'closed') return;

    const { codec: named, size, key } = describeStream(spsNalData, this._isAv1);
    this._streamKey = key;
    const packed = this._packedConfig(spsNalData, named);
    const codecString = packed?.codec ?? named;

    try {
      const decoder = new VideoDecoder({
        output: (frame) => {
          this._errors = 0;
          this._renderWithSync(frame);
        },
        error: (e) => {
          if (this.decoder !== decoder) return;     // zaten değiştirilmiş/kapatılmış çözücünün gecikmiş hatası
          this._warnThrottled('decoder-error', '[VideoDecoder] Hardware decode error, resetting:', e);
          this._errors += 1;
          if (this._errors === GIVE_UP_AFTER_ERRORS) this.onCannotDecode?.(codecString.slice(0, 4));
          this._resyncDecoder('decoder-error');
        },
      });
      this.decoder = decoder;
      decoder.ondequeue = () => {
        if (this.decoder === decoder) this._drain();
      };
      // HEVC: boyut verilmezse WebView2 1280x720 gibi varsayılan boyutta kare üretiyor (Chrome vermese de doğru çözüyor).
      this.decoder.configure({
        codec: codecString,
        optimizeForLatency: true,
        ...(size && { codedWidth: size.width, codedHeight: size.height }),
        ...(packed && { description: packed.description }),
      });
    } catch (e) {
      console.error('[VideoDecoder] Decoder configuration failed for codec ' + codecString + ':', e);
      try { this.decoder?.close(); } catch {}
      this.decoder = null;
      this.onCannotDecode?.(codecString.slice(0, 4)); // another codec has to come from the phone; this stream stays what it is
    }
  }

  /** { codec, description } where the engine wants the parameter sets apart; null where Annex B goes in as it is. */
  _packedConfig(config, codec) {
    if (!this._repack || this._isAv1 || !config) return null;
    try {
      return codec.startsWith('hvc1') ? hevcConfig(config) : avcConfig(config);
    } catch {
      return null; // unreadable parameter sets: the decoder says so itself
    }
  }

  /**
   * The backend's only text message on this socket: `{"replay": N}`, sent first when the next N pictures are old ones from its cache
   * (the last keyframe and the frames since it). They have to be decoded to reach the live picture, and they must not be painted:
   * painted, a PiP that opens shows the last seconds again, fast-forwarded.
   */
  _onWireNotice(text) {
    let count;
    try {
      count = JSON.parse(text)?.replay;
    } catch {
      return;
    }
    if (!Number.isInteger(count) || count < 2) return;
    this._endReplay();
    this._replay = { total: count, left: count, endPts: null, held: null, timer: null, since: performance.now() };
  }

  /** Counts the replayed pictures as they arrive, to learn the timestamp of the last one. */
  _noteReplayChunk(isKeyFrame, ptsUs) {
    const replay = this._replay;
    if (!replay || replay.endPts !== null) return;
    if (isKeyFrame && replay.left < replay.total) {
      replay.endPts = ptsUs; // a live keyframe arrived first: the backend dropped the rest of the replay
      return;
    }
    replay.left -= 1;
    if (replay.left === 0) replay.endPts = ptsUs;
  }

  /** True when this decoded picture belongs to the replay: it is held back instead of painted (the previous one is closed). */
  _holdForReplay(videoFrame) {
    const replay = this._replay;
    if (!replay) return false;
    if (replay.endPts !== null && videoFrame.timestamp >= replay.endPts) {
      this._endReplay();
      return false;
    }
    if (replay.held) {
      this._stats?.onSkip(replay.held.timestamp);
      replay.held.close();
    }
    replay.held = videoFrame;
    clearTimeout(replay.timer);
    replay.timer = setTimeout(() => this._onReplayQuiet(), WindowVideoDecoder.REPLAY_SETTLE_MS);
    return true;
  }

  /** No picture came out for a while during a replay: wait on while the decoder still has work, otherwise show what we have. */
  _onReplayQuiet() {
    const replay = this._replay;
    if (!replay) return;
    const work = (this.decoder ? this.decoder.decodeQueueSize || 0 : 0) + this._pending.length;
    if (work > 0 && performance.now() - replay.since < WindowVideoDecoder.REPLAY_MAX_MS) {
      replay.timer = setTimeout(() => this._onReplayQuiet(), WindowVideoDecoder.REPLAY_SETTLE_MS);
      return;
    }
    const frame = replay.held;
    replay.held = null;
    this._endReplay();
    if (!frame) return;
    const ts = frame.timestamp; // _paint kareyi kapatır
    this._paint(frame);
    this._stats?.onFrameRendered(performance.now(), ts);
  }

  _endReplay() {
    const replay = this._replay;
    if (!replay) return;
    this._replay = null;
    clearTimeout(replay.timer);
    replay.held?.close();
  }

  /** Drops the decoder and whatever waits for it; the next keyframe gets a fresh one. */
  _dropDecoder() {
    this._dropUnseen();
    try { this.decoder?.close(); } catch (e) {}
    this.decoder = null;
    this.hasReceivedKeyFrame = false;
    this._pending.length = 0;
    this._pacer.reset();
    this._stats?.onResync();
  }

  /** The chain broke (decoder error, backlog): start over, and ask for the keyframe that lets it. */
  _resyncDecoder(reason) {
    this._endReplay();
    this._dropDecoder();
    if (reason) this._warnThrottled(`resync-${reason}`, `[VideoDecoder] resync (${reason}) — keyframe isteniyor`);
    this._requestKeyframe();
  }

  /** Bekleyen paketleri, çözücünün kuyruğunda yer oldukça verir. */
  _drain() {
    const decoder = this.decoder;
    if (!decoder || decoder.state !== 'configured') return;
    while (this._pending.length && (decoder.decodeQueueSize || 0) < WindowVideoDecoder.MAX_IN_FLIGHT) {
      const next = this._pending.shift();
      try {
        decoder.decode(new EncodedVideoChunk({ type: next.type, timestamp: next.ptsUs, data: next.data }));
      } catch (err) {
        this._warnThrottled('decode-throw', '[VideoDecoder] decode() chunk error, recovering:', err);
        this._resyncDecoder(null);
        return;
      }
    }
  }

  /** Asks the backend for a keyframe now instead of waiting for the encoder's own. Throttled; a no-op while the socket
   *  is not open (a reconnect gets a replay with a keyframe anyway). */
  _requestKeyframe() {
    const now = performance.now();
    if (now - this._lastKeyframeRequestMs < KEYFRAME_REQUEST_MIN_INTERVAL_MS) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    this._lastKeyframeRequestMs = now;
    try {
      this.ws.send(KEYFRAME_REQUEST);
    } catch {
      // the socket is closing: the reconnect brings a keyframe
    }
  }

  _onWireChunk(buffer) {
    if (!buffer) return;
    const { isConfig, isKeyFrame, ptsUs, nalData } = parseFrameHeader(buffer);
    this._stats?.onChunk(performance.now(), buffer.byteLength || 0, { isConfig, ptsUs: isConfig ? null : ptsUs });
    // AV1 akışı Annex B değildir (başlangıç kodu yok). Aksi halde AV1 verisi H.264 olarak çözülmeye çalışılır
    // ("Decoding error"). Karar her yapılandırma paketinde (= kodlayıcı başlangıcı) yenilenir; paket gelmemişse ilk veriden.
    if (isConfig || this._isAv1 === undefined) {
      if (nalData.byteLength >= 4) {
        this._isAv1 = !isAnnexB(nalData);
      }
    }
    if (isConfig) {
      // Copy only rare tiny config packets so they do not pin a larger WS ArrayBuffer.
      this.configData = nalData instanceof Uint8Array
        ? nalData.slice()
        : new Uint8Array(nalData.slice(0));
      if (!this._isAv1) this.configData = labelAvcAsSrgb(labelHevcAsSrgb(this.configData)); // WebView2 would draw dark tones too dark
      // Akış kimliği değiştiyse (bkz. describeStream) temiz çözücü + yeni keyframe; eskiden ancak ilk 'Decoding error'dan sonra.
      // Keyframe istenmez: yeni akışınki bu paketin hemen arkasından gelir (gelmezse ilk delta ister). Tekrar oynatma da sürer.
      // With the parameter sets apart, new ones only take effect in a new decoder.
      if (this.decoder && (this._repack || describeStream(this.configData, this._isAv1).key !== this._streamKey)) {
        this._dropDecoder();
      }
      this._ensureDecoder(this.configData);
      return;
    }
    this._noteReplayChunk(isKeyFrame, ptsUs);

    // A decoder is built for a KEYFRAME only. A delta can never start a chain: building (and hardware-initialising) a fresh
    // VideoDecoder for every delta that arrives while a keyframe is awaited used to churn decoders at the stream's frame rate
    // — Chrome's hardware decoder then answered "Unsupported configuration" and the picture stayed frozen.
    if (!this.decoder || this.decoder.state === 'closed') {
      this.hasReceivedKeyFrame = false;
      if (!isKeyFrame) {
        this._requestKeyframe();
        return;
      }
      this._ensureDecoder(this.configData);
      if (!this.decoder || this.decoder.state === 'closed') return;
    }

    // Drop delta frames until a valid keyframe arrives (avoids WebCodecs crash) — and keep asking for one: the request
    // that started this wait may have been dropped or rate-limited.
    if (!this.hasReceivedKeyFrame && !isKeyFrame) {
      this._requestKeyframe();
      return;
    }

    // Acil durum (nadir): bekleyen paket sayısı gerçekten yetişilemez boyuta ulaştı. Ortadan paket
    // ATMAK referans zincirini bozardı (bozuk/kirli resim); temiz decoder + keyframe beklenir.
    if (this._pending.length > WindowVideoDecoder.MAX_PENDING) {
      this._resyncDecoder('decode-backlog');
      if (!isKeyFrame) return;
      this._ensureDecoder(this.configData);
      if (!this.decoder || this.decoder.state === 'closed') return;
    }

    let data = nalData;
    if (isKeyFrame) {
      this.hasReceivedKeyFrame = true;
      // AV1 yapılandırması (av1C/OBU) Annex B değildir: ham önek olarak EKLENEMEZ; keyframe kendi dizi başlığını taşır.
      if (this.configData && !this._isAv1 && !this._repack) {
        const cfg = this.configData instanceof Uint8Array ? this.configData : new Uint8Array(this.configData);
        const nal = nalData instanceof Uint8Array ? nalData : new Uint8Array(nalData);
        const merged = new Uint8Array(cfg.byteLength + nal.byteLength);
        merged.set(cfg, 0);
        merged.set(nal, cfg.byteLength);
        data = merged;
      } else if (this._isAv1) {
        data = labelAv1AsSrgb(nalData);
      }
    }
    if (this._repack && !this._isAv1) data = toLengthPrefixed(data);

    // A keyframe starts a fresh chain: whatever still waits behind it is older and no longer needed — the burst of a reconnect's GOP
    // replay, or a live stream we lag behind, catches up here instead of decoding every stale delta.
    if (isKeyFrame) this._pending.length = 0;
    this._pending.push({ type: isKeyFrame ? 'key' : 'delta', ptsUs, data });
    this._drain();
  }

  _renderWithSync(videoFrame) {
    if (this.destroyed) {
      videoFrame.close();
      return;
    }
    if (this._holdForReplay(videoFrame)) return;
    const pending = (this.decoder ? this.decoder.decodeQueueSize || 0 : 0) + this._pending.length;
    if (!this._pacer.shouldPaint(pending, performance.now())) {
      // Daha yeni kareler çözülmeyi bekliyor: bu eski kareyi ekrana basmak "hızlı sarma"
      // görüntüsü olurdu. Çözme zinciri BOZULMADI (kare zaten çözüldü), yalnızca sunum atlanır.
      this._stats?.onSkip(videoFrame.timestamp);
      videoFrame.close();
      return;
    }
    if (!this._visible) {
      const now = performance.now();
      this._dropUnseen();
      if (!this._paintsWhileUnseen(videoFrame, now)) {
        this._unseen = videoFrame;
        return;
      }
      this._unseenPaintMs = now;
    }
    const ts = videoFrame.timestamp; // _paint kareyi kapatır
    this._paint(videoFrame);
    this._stats?.onFrameRendered(performance.now(), ts);
  }

  _paint(videoFrame) {
    if (this.destroyed) {
      videoFrame.close();
      return;
    }

    if (this.getCropRect) {
      this._paintCropped(videoFrame);
      return;
    }

    let displayW = 0;
    let displayH = 0;
    let sizeChanged = false;
    try {
      displayW = videoFrame.displayWidth;
      displayH = videoFrame.displayHeight;

      sizeChanged =
        this.canvas.width !== displayW ||
        this.canvas.height !== displayH;

      if (sizeChanged) {
        if (this.onBeforeResolutionChange && this.canvas.width > 0 && this.canvas.height > 0) {
          try {
            this.onBeforeResolutionChange(this.canvas);
          } catch (err) {
            console.warn('[VideoDecoder] onBeforeResolutionChange error:', err);
          }
        }
        this.canvas.width = displayW;
        this.canvas.height = displayH;
        this.currentFrameWidth = displayW;
        this.currentFrameHeight = displayH;
        this.ctx2d.imageSmoothingEnabled = true;
        this.ctx2d.imageSmoothingQuality = 'high';
      }

      this.ctx2d.drawImage(videoFrame, 0, 0);
    } finally {
      videoFrame.close(); // MANDATORY — even if drawImage throws
    }

    // Client-side SyncFence notification: new native buffer rendered to canvas
    if (sizeChanged && this.onFrameResolutionChanged) {
      try {
        this.onFrameResolutionChanged({ width: displayW, height: displayH });
      } catch (err) {
        console.warn('[VideoDecoder] onFrameResolutionChanged callback error:', err);
      }
    }

    if (this.onFrameRendered) {
      try {
        this.onFrameRendered({ width: displayW, height: displayH, sizeChanged });
      } catch (err) {}
    }

    if (!this.firstFrameSeen) {
      this.firstFrameSeen = true;
      this.onFirstFrame?.();
    }
  }

  _paintCropped(videoFrame) {
    let frameW = 0;
    let frameH = 0;
    let crop = null;
    try {
      frameW = videoFrame.displayWidth;
      frameH = videoFrame.displayHeight;
      crop = this.getCropRect(frameW, frameH);

      if (this.canvas.width !== crop.sw || this.canvas.height !== crop.sh) {
        this.canvas.width = crop.sw;
        this.canvas.height = crop.sh;
        if (this.ctx2d) {
          this.ctx2d.imageSmoothingEnabled = true;
          this.ctx2d.imageSmoothingQuality = 'high';
        }
      }

      this.ctx2d?.drawImage(videoFrame, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, crop.sw, crop.sh);
    } finally {
      videoFrame.close(); // MANDATORY
    }
    if (!crop) return;

    // onFrameResolutionChanged KAYNAK akış boyutunu bildirir (kırpmayı değil) — dokunma
    // eşlemesi ve teşhis için tam olarak aynı sözleşme.
    const frameSizeChanged = this.currentFrameWidth !== frameW || this.currentFrameHeight !== frameH;
    if (frameSizeChanged) {
      this.currentFrameWidth = frameW;
      this.currentFrameHeight = frameH;
      try {
        this.onFrameResolutionChanged?.({ width: frameW, height: frameH });
      } catch (err) {
        console.warn('[VideoDecoder] onFrameResolutionChanged callback error:', err);
      }
    }
    if (this.onFrameRendered) {
      try {
        this.onFrameRendered({ width: crop.sw, height: crop.sh, sizeChanged: frameSizeChanged });
      } catch (err) {}
    }
    if (!this.firstFrameSeen) {
      this.firstFrameSeen = true;
      this.onFirstFrame?.();
    }
  }

  destroy() {
    if (this._statsInterval) {
      clearInterval(this._statsInterval);
      this._statsInterval = null;
    }
    this._statsListeners?.clear();
    this.destroyed = true;
    this._endReplay();
    this._dropUnseen();
    this.onFrameResolutionChanged = null;
    this.onFrameRendered = null;
    this.onFirstFrame = null;
    closeSocket(this);
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close();
    }
    this.decoder = null;
    this._pending.length = 0;
  }

  _emitStats() {
    if (this.destroyed || !this._stats) return;
    const snap = this._stats.snapshot(performance.now());
    for (const l of this._statsListeners) l(snap);
  }

  /** İlk dinleyici sayımı başlatır (taze bir pencereyle: eski bir ortalama "anlık" diye görünmez). */
  onStats(listener) {
    if (this.destroyed) return;
    this._statsListeners.add(listener);
    if (this._stats) return;
    this._stats = new StreamStatsAccumulator();
    this._statsInterval = setInterval(() => this._emitStats(), 1000);
  }

  /** Son dinleyici gidince sayım ve zamanlayıcı tamamen durur. */
  offStats(listener) {
    this._statsListeners.delete(listener);
    if (this._statsListeners.size > 0 || !this._stats) return;
    clearInterval(this._statsInterval);
    this._statsInterval = null;
    this._stats = null;
  }
}
