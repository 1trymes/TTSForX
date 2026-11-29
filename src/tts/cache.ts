/**
 * Chunk-aware PCM cache.
 * Prefetch can store only the first chunk so taps start instantly;
 * play fills the rest. Speed is playback-only — not part of the key.
 */

import { float32ToInt16Pcm } from './pcmTransport';
import {
  DEFAULT_GENERATION_STEPS,
  normalizeGenerationSteps,
} from './quality';
import type { WordCue } from './karaokeCues';
import type { PcmSamples } from './wav';

export interface CachedAudio {
  chunks: Int16Array[];
  sampleRate: number;
  /** True when every Supertonic 3 chunk for this text is present. */
  complete: boolean;
  /** Known total chunk count (0 if unknown). */
  total: number;
  /** Per-chunk source text (same order as chunks). */
  texts: string[];
  /** Per-chunk word boundaries measured from the generated PCM. */
  wordCues: WordCue[][];
  /** True when wordCues were acoustically aligned for every cached chunk. */
  aligned: boolean;
}

interface Entry {
  key: string;
  chunks: Int16Array[];
  texts: string[];
  wordCues: WordCue[][];
  sampleRate: number;
  complete: boolean;
  aligned: boolean;
  total: number;
  bytes: number;
  lastAccess: number;
}

const MAX_ENTRIES = 20;
const MAX_BYTES = 48 * 1024 * 1024;

function toOwnedInt16(samples: PcmSamples): Int16Array {
  return samples instanceof Int16Array
    ? new Int16Array(samples)
    : float32ToInt16Pcm(samples);
}

const entries = new Map<string, Entry>();
let totalBytes = 0;

export function cacheKey(
  text: string,
  voice: string,
  language = 'en',
  steps = DEFAULT_GENERATION_STEPS,
): string {
  // Version both synthesis and acoustic alignment. Cached PCM is valid only
  // when its word-cue contract was produced by this pinned aligner revision.
  return `supertonic3-3cadd1ee+xenova-whisper-tiny-forced-v2|q${normalizeGenerationSteps(steps)}|${language}|${voice}|${hashText(text)}`;
}

export function cacheHas(key: string): boolean {
  return entries.has(key);
}

/** True when at least the first chunk is ready to start playback. */
export function cacheHasStart(key: string): boolean {
  return cacheChunkCount(key) > 0;
}

/** How many PCM chunks are cached for this key. */
export function cacheChunkCount(key: string): number {
  const e = entries.get(key);
  if (!e) return 0;
  let n = 0;
  for (const c of e.chunks) if (c) n++;
  return n;
}

export function cacheGet(key: string): CachedAudio | null {
  const e = entries.get(key);
  if (!e) return null;
  e.lastAccess = Date.now();
  entries.delete(key);
  entries.set(key, e);
  return {
    chunks: e.chunks.map((c) => new Int16Array(c)),
    sampleRate: e.sampleRate,
    complete: e.complete,
    total: e.total,
    texts: e.texts.slice(),
    wordCues: e.wordCues.map((cues) => cues.map((cue) => ({ ...cue }))),
    aligned: e.aligned,
  };
}

export function cacheSetChunks(
  key: string,
  chunks: PcmSamples[],
  sampleRate: number,
  complete: boolean,
  total = chunks.length,
  texts: string[] = [],
  wordCues: WordCue[][] = [],
  aligned = true,
): void {
  if (!chunks.length) return;
  const copies = chunks.map((c) => toOwnedInt16(c));
  const bytes = copies.reduce((n, c) => n + c.byteLength, 0);
  if (bytes > MAX_BYTES) return;

  const prev = entries.get(key);
  if (prev) {
    totalBytes -= prev.bytes;
    entries.delete(key);
  }

  while (
    (entries.size >= MAX_ENTRIES || totalBytes + bytes > MAX_BYTES) &&
    entries.size > 0
  ) {
    evictOldest();
  }

  const textCopy = texts.slice(0, copies.length);
  while (textCopy.length < copies.length) textCopy.push('');
  const cueCopy = wordCues
    .slice(0, copies.length)
    .map((cues) => cues.map((cue) => ({ ...cue })));
  while (cueCopy.length < copies.length) cueCopy.push([]);

  entries.set(key, {
    key,
    chunks: copies,
    texts: textCopy,
    wordCues: cueCopy,
    sampleRate,
    complete,
    aligned,
    total: Math.max(total, copies.length),
    bytes,
    lastAccess: Date.now(),
  });
  totalBytes += bytes;
}

/** Merge newly synthesized chunks into an existing (possibly partial) entry. */
export function cacheMergeChunks(
  key: string,
  startIndex: number,
  newChunks: PcmSamples[],
  sampleRate: number,
  complete: boolean,
  total: number,
  newTexts: string[] = [],
  newWordCues: WordCue[][] = [],
  aligned = true,
): void {
  const existing = entries.get(key);
  // If we are upgrading an unaligned partial/full cache entry with aligned
  // chunks starting at 0, replace cleanly so mixed aligned/unaligned entries
  // can never exist.
  const keepExisting =
    existing != null &&
    !(aligned && !existing.aligned && startIndex === 0);
  const merged: Int16Array[] = keepExisting ? [...existing.chunks] : [];
  const mergedTexts: string[] = keepExisting ? [...existing.texts] : [];
  const mergedWordCues: WordCue[][] = keepExisting
    ? existing.wordCues.map((cues) => cues.map((cue) => ({ ...cue })))
    : [];
  for (let i = 0; i < newChunks.length; i++) {
    merged[startIndex + i] = toOwnedInt16(newChunks[i]!);
    const t = newTexts[i];
    if (typeof t === 'string' && t) mergedTexts[startIndex + i] = t;
    const cues = newWordCues[i];
    if (cues?.length) {
      mergedWordCues[startIndex + i] = cues.map((cue) => ({ ...cue }));
    } else if (!aligned) {
      mergedWordCues[startIndex + i] = [];
    }
  }
  const dense: Int16Array[] = [];
  const denseTexts: string[] = [];
  const denseWordCues: WordCue[][] = [];
  for (let i = 0; i < merged.length; i++) {
    if (!merged[i]) break;
    dense.push(merged[i]!);
    denseTexts.push(mergedTexts[i] || '');
    denseWordCues.push(
      (mergedWordCues[i] || []).map((cue) => ({ ...cue })),
    );
  }
  const mergedAligned = keepExisting ? existing.aligned && aligned : aligned;
  cacheSetChunks(
    key,
    dense,
    sampleRate || existing?.sampleRate || 44_100,
    complete || (keepExisting && existing.complete) || false,
    Math.max(total || 0, (keepExisting ? existing.total : 0) || 0, dense.length),
    denseTexts,
    denseWordCues,
    mergedAligned,
  );
}

export function cacheClear(): void {
  entries.clear();
  totalBytes = 0;
}

export function cacheStats(): { size: number; bytes: number } {
  return { size: entries.size, bytes: totalBytes };
}

function evictOldest(): void {
  const first = entries.keys().next().value as string | undefined;
  if (first == null) return;
  const e = entries.get(first);
  if (e) totalBytes -= e.bytes;
  entries.delete(first);
}

function hashText(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${text.length.toString(36)}_${(h >>> 0).toString(36)}`;
}
