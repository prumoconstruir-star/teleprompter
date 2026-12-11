// Câmera e microfone do aparelho.

const QUALITY = {
  '720': { w: 1280, h: 720, bps: 6_000_000 },
  '1080': { w: 1920, h: 1080, bps: 12_000_000 },
  '4k': { w: 3840, h: 2160, bps: 35_000_000 },
};

export function qualityBitrate(q) {
  return (QUALITY[q] || QUALITY['1080']).bps;
}

export function cameraAvailable() {
  return !!navigator.mediaDevices?.getUserMedia;
}

function audioConstraints({ micId, rawAudio }) {
  const a = {
    echoCancellation: !rawAudio,
    noiseSuppression: !rawAudio,
    autoGainControl: !rawAudio,
    channelCount: { ideal: 1 },
  };
  if (micId) a.deviceId = { exact: micId };
  return a;
}

/**
 * Abre câmera + microfone para gravar.
 * A resolução é pedida no formato "deitado" do sensor; o próprio aparelho
 * gira a imagem quando você grava em pé (9:16).
 */
export async function openCamera({ facing = 'user', quality = '1080', micId = '', rawAudio = true, audio = true }) {
  const q = QUALITY[quality] || QUALITY['1080'];
  const video = {
    facingMode: { ideal: facing },
    width: { ideal: q.w },
    height: { ideal: q.h },
    frameRate: { ideal: 30, max: 30 },
  };
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video, audio: audio ? audioConstraints({ micId, rawAudio }) : false });
  } catch (err) {
    if (micId && err.name === 'OverconstrainedError') {
      // microfone escolhido não existe mais: usa o padrão
      stream = await navigator.mediaDevices.getUserMedia({ video, audio: audio ? audioConstraints({ rawAudio }) : false });
    } else throw err;
  }
  return stream;
}

/** Só o microfone (modo teleprompter, quando outra câmera grava). */
export async function openMic({ micId = '' } = {}) {
  const a = audioConstraints({ micId, rawAudio: false });
  return navigator.mediaDevices.getUserMedia({ audio: a, video: false });
}

export function stopStream(stream) {
  stream?.getTracks().forEach((t) => t.stop());
}

export function videoInfo(stream) {
  const t = stream?.getVideoTracks()[0];
  if (!t) return null;
  const s = t.getSettings();
  return { width: s.width, height: s.height, fps: Math.round(s.frameRate || 30), facing: s.facingMode || '' };
}

export async function listDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices();
    return {
      mics: all.filter((d) => d.kind === 'audioinput'),
      cams: all.filter((d) => d.kind === 'videoinput'),
    };
  } catch {
    return { mics: [], cams: [] };
  }
}

export function friendlyMediaError(err) {
  const n = err?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError')
    return 'O acesso à câmera/microfone foi negado. Libere nas configurações do navegador e tente de novo.';
  if (n === 'NotFoundError' || n === 'DevicesNotFoundError') return 'Não encontrei câmera ou microfone neste aparelho.';
  if (n === 'NotReadableError' || n === 'TrackStartError')
    return 'A câmera ou o microfone está sendo usado por outro app. Feche os outros apps e tente de novo.';
  if (n === 'OverconstrainedError') return 'A câmera não aceita essa qualidade. Escolha uma qualidade menor nos ajustes.';
  if (!window.isSecureContext) return 'A câmera só funciona em endereço seguro (https). Publique o site ou use localhost.';
  return 'Não foi possível abrir a câmera: ' + (err?.message || n);
}
