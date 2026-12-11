// Gravação do vídeo. O vídeo é salvo em pedaços de 1 segundo no banco do
// navegador enquanto grava: se o navegador fechar, o take não se perde.

import { takesDB, uid } from './storage.js';

const MIME_PREFS = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function recordingSupported() {
  return typeof window.MediaRecorder === 'function';
}

export function pickMime() {
  if (!recordingSupported()) return '';
  for (const m of MIME_PREFS) {
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {}
  }
  return '';
}

export function extensionFor(mime) {
  return /mp4/.test(mime) ? 'mp4' : 'webm';
}

export class TakeRecorder {
  constructor(stream, { videoBitsPerSecond = 12_000_000 } = {}) {
    this.stream = stream;
    this.videoBitsPerSecond = videoBitsPerSecond;
    this.queue = Promise.resolve();
    this.seq = 0;
  }

  /** Começa a gravar. `meta` vai junto com o take (roteiro, palavra inicial…). */
  async start(meta) {
    const mime = pickMime();
    const opts = { videoBitsPerSecond: this.videoBitsPerSecond, audioBitsPerSecond: 192000 };
    if (mime) opts.mimeType = mime;
    let rec;
    try {
      rec = new MediaRecorder(this.stream, opts);
    } catch {
      rec = new MediaRecorder(this.stream);
    }
    this.rec = rec;
    const vt = this.stream.getVideoTracks()[0]?.getSettings() || {};
    this.take = {
      id: uid(),
      createdAt: Date.now(),
      lastChunkAt: Date.now(),
      status: 'recording',
      mime: rec.mimeType || mime || 'video/mp4',
      width: vt.width || 0,
      height: vt.height || 0,
      size: 0,
      duration: 0,
      ...meta,
    };
    await takesDB.put(this.take);
    rec.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      const seq = this.seq++;
      const blob = e.data;
      this.take.size += blob.size;
      this.take.lastChunkAt = Date.now();
      this.queue = this.queue
        .then(() => takesDB.putChunk(this.take.id, seq, blob))
        .then(() => (seq % 5 === 0 ? takesDB.put(this.take) : null))
        .catch((err) => {
          console.error('Falha ao salvar pedaço do vídeo', err);
          this.saveError = err;
        });
    };
    this.stopped = new Promise((resolve) => (rec.onstop = resolve));
    rec.start(1000);
    this.startedAt = performance.now();
    return this.take;
  }

  get elapsed() {
    return this.startedAt ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async stop() {
    if (!this.rec) return null;
    const duration = this.elapsed;
    if (this.rec.state !== 'inactive') this.rec.stop();
    await this.stopped;
    await this.queue;
    this.take.status = 'done';
    this.take.duration = Math.round(duration);
    await takesDB.put(this.take);
    const t = this.take;
    this.rec = null;
    return t;
  }
}
