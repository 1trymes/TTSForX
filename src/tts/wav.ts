/**
 * Encode mono PCM (Int16 or Float32) as a WAV Blob URL for HTMLAudioElement
 * playback. Used so we can set preservesPitch (tempo without pitch shift).
 */

export type PcmSamples = Float32Array | Int16Array;

const IS_LITTLE_ENDIAN =
  new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

function writeWavHeader(view: DataView, sampleCount: number, rate: number): void {
  writeStr(view, 0, 'RIFF');
  view.setUint32(4, 36 + sampleCount * 2, true);
  writeStr(view, 8, 'WAVE');
  writeStr(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits
  writeStr(view, 36, 'data');
  view.setUint32(40, sampleCount * 2, true);
}

export function pcmToWavUrl(samples: PcmSamples, sampleRate: number): string {
  const rate =
    Number.isFinite(sampleRate) && sampleRate >= 8000 && sampleRate <= 96000
      ? sampleRate
      : 44_100;
  const n = samples.length;

  // Fast path: wrap Int16 PCM directly with a 44-byte header without copying
  // or re-quantizing every sample.
  if (samples instanceof Int16Array && IS_LITTLE_ENDIAN) {
    const header = new ArrayBuffer(44);
    writeWavHeader(new DataView(header), n, rate);
    const body = new Uint8Array(
      samples.buffer as ArrayBuffer,
      samples.byteOffset,
      samples.byteLength,
    );
    return URL.createObjectURL(new Blob([header, body], { type: 'audio/wav' }));
  }

  const bytes = new ArrayBuffer(44 + n * 2);
  const view = new DataView(bytes);
  writeWavHeader(view, n, rate);

  let o = 44;
  if (samples instanceof Int16Array) {
    for (let i = 0; i < n; i++) {
      view.setInt16(o, samples[i]!, true);
      o += 2;
    }
  } else {
    for (let i = 0; i < n; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]!));
      view.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      o += 2;
    }
  }

  return URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
}

function writeStr(view: DataView, offset: number, s: string): void {
  for (let i = 0; i < s.length; i++) {
    view.setUint8(offset + i, s.charCodeAt(i));
  }
}

export function applyPreservesPitch(audio: HTMLAudioElement): void {
  audio.preservesPitch = true;
  const any = audio as HTMLAudioElement & {
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  any.mozPreservesPitch = true;
  any.webkitPreservesPitch = true;
}

/**
 * Apply both media-rate properties after assigning the source. Chromium may
 * restore playbackRate from defaultPlaybackRate when a new resource loads.
 */
export function applyMediaPlaybackRate(
  audio: HTMLAudioElement,
  value: number,
): void {
  const rate = Number.isFinite(value)
    ? Math.min(1.5, Math.max(0.5, value))
    : 1;
  applyPreservesPitch(audio);
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}
