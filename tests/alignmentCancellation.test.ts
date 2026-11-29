import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ processor: vi.fn(), generate: vi.fn(), extract: vi.fn(), dispose: vi.fn() }));
vi.mock('../src/tts/supertonic3', () => ({ getSharedWebGpuAdapter: () => ({}) }));
vi.mock('@huggingface/transformers', () => ({
  env: { backends: { onnx: { webgpu: {} } } },
  pipeline: async () => ({
    processor: mocks.processor,
    tokenizer: Object.assign(
      (text: string) => {
        const count = text.trim().split(/\s+/).filter(Boolean).length;
        return {
          input_ids: {
            tolist: () => [Array.from({ length: count }, (_, i) => 10 + i)],
            dispose() {},
          },
        };
      },
      {
        collateWordTimestamps: (tokens: number[], timestamps: [number, number][]) =>
          tokens.map((token, idx) => ({
            text: `w${token}`,
            timestamp: timestamps[idx]!,
          })),
      },
    ),
    model: {
      _prepare_generation_config: () => ({ eos_token_id: 9, alignment_heads: [[0, 0]] }),
      _retrieve_init_tokens: () => [1, 2, 3, 4],
      generate: mocks.generate,
      _extract_token_timestamps: mocks.extract,
    },
  }),
}));

beforeEach(() => { vi.resetModules(); vi.clearAllMocks(); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

describe('alignment cancellation boundaries', () => {
  it('skips preprocessing for an already-cancelled chunk', async () => {
    const { alignWordsToAudio } = await import('../src/tts/wordAlignment');
    const result = alignWordsToAudio('word', new Float32Array(1600), 16000, 'en', undefined, () => true).catch(e => e.message);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe('cancelled');
    expect(mocks.processor).not.toHaveBeenCalled();
  });

  it('does not submit a GPU alignment pass after cancellation during preprocessing', async () => {
    let finish!: () => void;
    mocks.processor.mockImplementation(() => new Promise(resolve => {
      finish = () => resolve({ input_features: { dispose: mocks.dispose } });
    }));
    const { alignWordsToAudio } = await import('../src/tts/wordAlignment');
    let cancelled = false;
    const result = alignWordsToAudio('word', new Float32Array(1600), 16000, 'en', undefined, () => cancelled).catch(e => e.message);
    await vi.advanceTimersByTimeAsync(10);
    expect(mocks.processor).toHaveBeenCalledOnce();
    cancelled = true;
    finish();
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe('cancelled');
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(mocks.dispose).toHaveBeenCalledOnce();
  });

  it('releases an already-running GPU result without doing timestamp extraction', async () => {
    mocks.processor.mockResolvedValue({ input_features: { dispose: mocks.dispose } });
    let finish!: () => void;
    mocks.generate.mockImplementation(() => new Promise(resolve => {
      finish = () => resolve({ sequences: { dispose: mocks.dispose }, cross_attentions: [[{ dispose: mocks.dispose }]] });
    }));
    const { alignWordsToAudio } = await import('../src/tts/wordAlignment');
    let cancelled = false;
    const result = alignWordsToAudio('word', new Float32Array(1600), 16000, 'en', undefined, () => cancelled).catch(e => e.message);
    await vi.advanceTimersByTimeAsync(10);
    expect(mocks.generate).toHaveBeenCalledOnce();
    cancelled = true;
    finish();
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe('cancelled');
    expect(mocks.extract).not.toHaveBeenCalled();
    expect(mocks.dispose).toHaveBeenCalledTimes(3);
  });

  it('aligns chunks longer than 29.5s across overlapping Whisper windows without failing', async () => {
    vi.useRealTimers();
    mocks.processor.mockImplementation(async () => ({
      input_features: { dispose: mocks.dispose },
    }));
    const sliceable = {
      slice: () => ({ dispose: mocks.dispose }),
      dispose: mocks.dispose,
    };
    mocks.generate.mockImplementation(async () => ({
      sequences: { dispose: mocks.dispose },
      cross_attentions: [[sliceable]],
    }));
    // First window (29s): 3 words -> 0..10s, 10..20s, 20..28.5s (first two committed <= 26.5s)
    // Second window (~16s tail): remaining 1 word -> 0.5..10s
    mocks.extract
      .mockReturnValueOnce({
        tolist: () => [[0, 0, 10, 20, 28.5]],
        dispose: mocks.dispose,
      })
      .mockReturnValueOnce({
        tolist: () => [[0, 0.5, 10]],
        dispose: mocks.dispose,
      });

    const { alignWordsToAudio } = await import('../src/tts/wordAlignment');
    const longAudio = new Float32Array(36 * 16_000).fill(0.2);
    const cues = await alignWordsToAudio('w10 w11 w12', longAudio, 16_000, 'en');

    expect(cues).toHaveLength(3);
    expect(mocks.generate).toHaveBeenCalledTimes(2);
    expect(cues[0]!.start).toBeCloseTo(0, 1);
    expect(cues[1]!.end).toBeCloseTo(20, 1);
    expect(cues[2]!.start).toBeGreaterThan(19.9);
    expect(cues[2]!.end).toBeCloseTo(29.96, 1);
  });
});
