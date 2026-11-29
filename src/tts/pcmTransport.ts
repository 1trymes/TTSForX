/**
 * Compact PCM transport for Chromium extension ports.
 *
 * Chromium runtime messaging JSON-serializes values, so Float32Array either
 * loses its payload or expands into an enormous object/number array. Audio is
 * ultimately written to a 16-bit WAV; transporting the same signed PCM format
 * as base64 keeps messages compact without adding another quantization step.
 */

const BINARY_CHUNK_BYTES = 0x8000;
const IS_LITTLE_ENDIAN =
  new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

export function float32ToInt16Pcm(samples: Float32Array): Int16Array {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.max(-1, Math.min(1, samples[i]!));
    pcm[i] = value < 0 ? Math.round(value * 32_768) : Math.round(value * 32_767);
  }
  return pcm;
}

export function encodePcm16Base64(samples: Float32Array): string {
  const pcm = float32ToInt16Pcm(samples);

  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += BINARY_CHUNK_BYTES) {
    const part = bytes.subarray(
      offset,
      Math.min(bytes.length, offset + BINARY_CHUNK_BYTES),
    );
    binary += String.fromCharCode(...part);
  }
  return btoa(binary);
}

/** Decode base64 little-endian s16le PCM directly into Int16Array (zero float expansion). */
export function decodePcm16Int16Base64(encoded: string): Int16Array {
  if (!encoded) return new Int16Array();

  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    return new Int16Array();
  }
  if (binary.length === 0 || binary.length % 2 !== 0) {
    return new Int16Array();
  }

  if (IS_LITTLE_ENDIAN) {
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Int16Array(bytes.buffer);
  }

  const out = new Int16Array(binary.length / 2);
  for (let i = 0; i < out.length; i++) {
    const lo = binary.charCodeAt(i * 2);
    const hi = binary.charCodeAt(i * 2 + 1);
    let value = lo | (hi << 8);
    if (value & 0x8000) value -= 0x1_0000;
    out[i] = value;
  }
  return out;
}

export function decodePcm16Base64(encoded: string): Float32Array {
  const pcm = decodePcm16Int16Base64(encoded);
  if (!pcm.length) return new Float32Array();
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    const value = pcm[i]!;
    out[i] = value < 0 ? value / 32_768 : value / 32_767;
  }
  return out;
}
