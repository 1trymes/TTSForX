import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadSettings: vi.fn(async () => ({})),
  settings: { voice: 'M1', steps: 8, speed: 1, volume: 1, karaoke: true },
}));
vi.mock('../src/tts/settings', () => ({
  getSettings: () => mocks.settings,
  resolveVoice: () => 'M1',
  loadSettings: mocks.loadSettings,
  onSettingsChange: () => () => {},
}));

let engine: (typeof import('../src/tts/engine'))['engine'];
let receive: (message: Record<string, unknown>) => void;
let disconnected: () => void;
let errorReads: number;
let sent: Record<string, unknown>[];
const flush = async () => { await vi.advanceTimersByTimeAsync(0); };

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  mocks.loadSettings.mockResolvedValue({});
  sent = [];
  errorReads = 0;
  vi.stubGlobal('window', { setTimeout, clearTimeout });
  vi.stubGlobal('browser', { runtime: { get lastError() { errorReads++; return { message: 'port closed' }; }, connect: () => ({
    postMessage: (message: Record<string, unknown>) => sent.push(message),
    onMessage: { addListener: (listener: typeof receive) => { receive = listener; } },
    onDisconnect: { addListener: (listener: () => void) => { disconnected = listener; } },
    disconnect: () => {},
  }) } });
  engine = (await import('../src/tts/engine')).engine;
});
afterEach(() => { engine.dispose(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('speculative generation cancellation', () => {
  it('does not open a port merely to stop idle playback', () => {
    engine.stop();
    expect(sent).toEqual([]);
  });

  it('clears model readiness after a GPU load failure and permits a manual retry', async () => {
    const first = engine.synthesize('first post', { silent: true }).catch(e => e.message);
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const firstId = sent.at(-1)!.id;
    receive({ type: 'ready', device: 'webgpu' });
    expect(engine.isModelReady()).toBe(true);
    receive({ type: 'error', message: 'GPU acceleration is unavailable.' });
    expect(engine.isModelReady()).toBe(false);
    receive({ type: 'error', id: firstId, message: 'GPU acceleration is unavailable.' });
    expect(await first).toBe('GPU acceleration is unavailable.');

    const retry = engine.synthesize('manual retry', { silent: false }).catch(e => e.message);
    await flush();
    const next = sent.at(-1)!;
    expect(next).toMatchObject({ type: 'generate', priority: 1, text: 'manual retry' });
    receive({ type: 'ready', device: 'webgpu' });
    expect(engine.isModelReady()).toBe(true);
    receive({ type: 'error', id: next.id, message: 'cancelled' });
    await retry;
  });

  it('acknowledges a disconnect, rejects interrupted work and reconnects on the next request', async () => {
    const first = engine.synthesize('first post', { silent: true }).catch(e => e.message);
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    disconnected();
    expect(errorReads).toBe(1);
    expect(await first).toBe('TTS connection lost');
    const next = engine.synthesize('next post', { silent: true }).catch(e => e.message);
    await flush();
    expect(sent.at(-1)).toMatchObject({ type: 'ensure-offscreen' });
    receive({ type: 'offscreen-ready' });
    await flush();
    expect(sent.at(-1)).toMatchObject({ type: 'generate', text: 'next post' });
    receive({ type: 'error', id: sent.at(-1)!.id, message: 'cancelled' });
    await next;
  });
  it('starts explicit playback without waiting for the prefetch cooldown', async () => {
    class AudioContextStub {
      state = 'running';
      destination = {};
      createGain() { return { gain: { value: 1 }, connect() {} }; }
    }
    Object.assign(window, { AudioContext: AudioContextStub });
    const controller = new AbortController();
    const warm = engine.synthesize('same post', { silent: true, maxChunks: 1, signal: controller.signal }).catch(e => e.message);
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const warmId = sent.at(-1)!.id;
    const playback = engine.play('same post');
    await flush();
    expect(await warm).toBe('cancelled');
    const request = sent.at(-1)!;
    expect(request).toMatchObject({ type: 'generate', text: 'same post', priority: 1 });
    expect(request.id).not.toBe(warmId);
    const count = sent.length;
    controller.abort();
    expect(sent).toHaveLength(count);
    receive({ type: 'error', id: request.id, message: 'cancelled' });
    await playback;
  });

  it('never opens the backend if aborted during settings loading', async () => {
    let loaded!: () => void;
    mocks.loadSettings.mockImplementationOnce(() => new Promise(resolve => { loaded = () => resolve({}); }));
    const controller = new AbortController();
    const result = engine.synthesize('warm post', { silent: true, maxChunks: 1, signal: controller.signal }).catch(e => e.message);
    controller.abort();
    loaded();
    expect(await result).toBe('cancelled');
    expect(sent).toEqual([]);
  });

  it('does not send a delayed warm request after the backend becomes ready', async () => {
    const controller = new AbortController();
    const result = engine.synthesize('warm post', { silent: true, maxChunks: 1, signal: controller.signal }).catch(e => e.message);
    await flush();
    expect(sent.some(m => m.type === 'ensure-offscreen')).toBe(true);
    controller.abort();
    expect(await result).toBe('cancelled');
    receive({ type: 'offscreen-ready' });
    await flush();
    expect(sent.some(m => m.type === 'generate')).toBe(false);
  });

  it('cancels only the running request and ignores its late audio', async () => {
    const controller = new AbortController();
    const result = engine.synthesize('warm post', { silent: true, maxChunks: 1, signal: controller.signal }).catch(e => e.message);
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const generate = sent.find(m => m.type === 'generate')!;
    expect(generate.priority).toBe(0.5);
    controller.abort();
    expect(await result).toBe('cancelled');
    expect(sent.at(-1)).toEqual({ type: 'cancel', id: generate.id });
    receive({ type: 'audio-done', id: generate.id });
    const next = engine.synthesize('foreground post', { silent: false }).catch(e => e.message);
    await flush();
    expect(sent.at(-1)).toMatchObject({ type: 'generate', priority: 1, text: 'foreground post' });
    receive({ type: 'error', id: sent.at(-1)!.id, message: 'cancelled' });
    await next;
  });

  it('drops queued speculative work without cancelling foreground synthesis', async () => {
    const foreground = engine.synthesize('foreground', { silent: false }).catch(e => e.message);
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const id = sent.at(-1)!.id;
    const controller = new AbortController();
    const background = engine.synthesize('background', { silent: true, signal: controller.signal }).catch(e => e.message);
    await flush();
    const count = sent.length;
    controller.abort();
    expect(await background).toBe('cancelled');
    expect(sent).toHaveLength(count);
    receive({ type: 'error', id, message: 'cancelled' });
    await foreground;
    await flush();
    expect(sent.filter(m => m.type === 'generate')).toHaveLength(1);
  });

  it('clears modelReady on idle model-unloaded and skips alignment when align is false', async () => {
    const unaligned = engine.synthesize('preview voice', { align: false });
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const first = sent.at(-1)!;
    expect(first).toMatchObject({ type: 'generate', align: false });
    receive({ type: 'ready', device: 'webgpu' });
    expect(engine.isModelReady()).toBe(true);

    const { encodePcm16Base64 } = await import('../src/tts/pcmTransport');
    const encoded = encodePcm16Base64(new Float32Array([0.1, 0.2, 0.3, 0.4]));
    receive({
      type: 'audio-chunk',
      id: first.id,
      index: 0,
      total: 1,
      text: 'preview voice',
      samples: encoded,
      encoding: 'pcm-s16le-base64',
      length: 4,
      sampleRate: 44_100,
      wordCues: [],
      aligned: false,
    });
    receive({ type: 'audio-done', id: first.id, complete: true, total: 1 });
    const result = await unaligned;
    expect(result.aligned).toBe(false);
    expect(result.chunks[0]).toBeInstanceOf(Int16Array);

    // Idle unload marks modelReady=false without entering an error state.
    receive({ type: 'model-unloaded' });
    expect(engine.isModelReady()).toBe(false);
    expect(engine.getState().status).not.toBe('error');

    // Requesting aligned playback for the same text upgrades the unaligned cache entry.
    const alignedReq = engine.synthesize('preview voice', { align: true }).catch(e => e.message);
    await flush();
    const second = sent.at(-1)!;
    expect(second).toMatchObject({ type: 'generate', align: true, text: 'preview voice' });
    receive({ type: 'error', id: second.id, message: 'cancelled' });
    await alignedReq;
  });

  it('requires complete word cues with aligned chunks before emitting audio to playback', async () => {
    const receivedChunks: Array<{ index: number; cueCount: number }> = [];
    const req = engine.synthesize('fast start', {
      silent: false,
      align: true,
      onChunk: (_samples, _rate, index, _total, _text, wordCues) =>
        receivedChunks.push({ index, cueCount: wordCues?.length ?? 0 }),
    });
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const msg = sent.at(-1)!;
    expect(msg).toMatchObject({
      type: 'generate',
      align: true,
    });
    expect(msg.streamAudioFirst).toBeUndefined();

    const { encodePcm16Base64 } = await import('../src/tts/pcmTransport');
    const encoded = encodePcm16Base64(new Float32Array(44_100).fill(0.1));
    receive({
      type: 'audio-chunk',
      id: msg.id,
      index: 0,
      total: 1,
      text: 'fast start',
      samples: encoded,
      encoding: 'pcm-s16le-base64',
      length: 44_100,
      sampleRate: 44_100,
      wordCues: [
        { start: 0.05, end: 0.4 },
        { start: 0.45, end: 0.9 },
      ],
      aligned: true,
    });
    expect(receivedChunks).toEqual([{ index: 0, cueCount: 2 }]);

    receive({ type: 'audio-done', id: msg.id, complete: true, total: 1 });
    const out = await req;
    expect(out.aligned).toBe(true);
    expect(out.wordCues[0]).toHaveLength(2);
  });

  it('rejects aligned chunks that arrive without word cues instead of starting unaligned playback', async () => {
    const receivedChunks: number[] = [];
    const req = engine
      .synthesize('fast start', {
        silent: false,
        align: true,
        onChunk: (_samples, _rate, index) => receivedChunks.push(index),
      })
      .catch((e) => e.message);
    await flush();
    receive({ type: 'offscreen-ready' });
    await flush();
    const msg = sent.at(-1)!;

    const { encodePcm16Base64 } = await import('../src/tts/pcmTransport');
    const encoded = encodePcm16Base64(new Float32Array(44_100).fill(0.1));
    receive({
      type: 'audio-chunk',
      id: msg.id,
      index: 0,
      total: 1,
      text: 'fast start',
      samples: encoded,
      encoding: 'pcm-s16le-base64',
      length: 44_100,
      sampleRate: 44_100,
      wordCues: [],
      aligned: false,
    });

    expect(await req).toBe('Word timing metadata is incomplete for chunk 1');
    expect(receivedChunks).toEqual([]);
  });
});
