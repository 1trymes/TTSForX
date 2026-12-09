// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { startObserver } from '../src/x/observer';
import { setButtonState } from '../src/ui/speakerButton';

vi.mock('../src/tts/prefetch', () => ({ watchArticle: vi.fn() }));

let invalidations: Array<() => void>;
let context: ContentScriptContext;
let hidden: boolean;

function addPost(): HTMLElement {
  const article = document.createElement('article');
  article.dataset.testid = 'tweet';
  article.innerHTML = '<div data-testid="tweetText">A readable post.</div>' +
    '<div role="group"><button data-testid="reply"></button><button data-testid="bookmark"></button></div>';
  document.body.append(article);
  return article;
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  hidden = false;
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.stubGlobal('localStorage', { getItem: () => '1', setItem: () => {} });
  invalidations = [];
  context = {
    isInvalid: false,
    onInvalidated: (callback: () => void) => invalidations.push(callback),
    addEventListener: (target: EventTarget, name: string, callback: EventListener) => {
      target.addEventListener(name, callback);
      invalidations.push(() => target.removeEventListener(name, callback));
    },
    setTimeout: (callback: () => void, ms: number) => {
      const id = window.setTimeout(callback, ms);
      invalidations.push(() => window.clearTimeout(id));
      return id;
    },
    requestAnimationFrame: vi.fn((callback: FrameRequestCallback) => {
      const id = window.requestAnimationFrame(callback);
      invalidations.push(() => window.cancelAnimationFrame(id));
      return id;
    }),
  } as unknown as ContentScriptContext;
});

afterEach(() => {
  for (const invalidate of invalidations) invalidate();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('speaker appearance timing', () => {
  it('mounts a burst of new posts together on the next frame', async () => {
    startObserver(context);
    const articles = Array.from({ length: 10 }, addPost);
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
    expect(articles.every((article) => article.querySelector('.ttsx-speaker-btn'))).toBe(true);
    expect(context.requestAnimationFrame).toHaveBeenCalledTimes(1);
  });

  it('repairs a replaced action row on the next frame without resetting loading', async () => {
    const article = addPost();
    startObserver(context);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonState(button, 'loading');
    const spinner = button.querySelector('.ttsx-loading-spinner');
    article.querySelector('[role="group"]')!.outerHTML = '<div role="group"><button data-testid="reply"></button><button data-testid="bookmark"></button></div>';
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
    expect(article.querySelector('.ttsx-speaker-btn')).toBe(button);
    expect(button.querySelector('.ttsx-loading-spinner')).toBe(spinner);
    expect(button.isConnected).toBe(true);
  });

  it('ignores its own icon updates instead of scheduling more article scans', async () => {
    const article = addPost();
    startObserver(context);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonState(button, 'loading', 0);
    setButtonState(button, 'loading', 0.5);
    setButtonState(button, 'playing', 0);
    await Promise.resolve();
    expect(context.requestAnimationFrame).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(2); // Only the two boot catch-up checks.
  });

  it('repairs a control removed by X even when the rest of the action row stays', async () => {
    const article = addPost();
    startObserver(context);
    const button = article.querySelector('.ttsx-speaker-btn')!;
    article.querySelector('.ttsx-action')!.remove();
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
    expect(article.querySelector('.ttsx-speaker-btn')).toBe(button);
    expect(button.isConnected).toBe(true);
  });

  it('catches up before the next paint when returning to a hidden X tab', async () => {
    startObserver(context);
    hidden = true;
    const article = addPost();
    await Promise.resolve();
    expect(context.requestAnimationFrame).not.toHaveBeenCalled();
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersToNextFrame();
    expect(article.querySelector('.ttsx-speaker-btn')).not.toBeNull();
  });

  it('cancels a pending mount when the content script is invalidated', async () => {
    startObserver(context);
    const article = addPost();
    await Promise.resolve();
    for (const invalidate of invalidations) invalidate();
    vi.advanceTimersToNextFrame();
    expect(article.querySelector('.ttsx-speaker-btn')).toBeNull();
  });
});
