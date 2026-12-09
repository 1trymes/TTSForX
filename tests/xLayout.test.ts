// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { tokenizeWords } from '../src/tts/karaokeCues';
import { prepareTextForSpeech } from '../src/tts/prepareText';
import { alignPreparedWordsToDom, buildDomWords } from '../src/ui/domWordMap';
import { mountSpeakerButton, extractTweetText, registerPlayHandler, setButtonError, setButtonState } from '../src/ui/speakerButton';
import { SELECTORS } from '../src/x/selectors';
import { ownShowMoreControl, readingLanguage, readingTextRoots } from '../src/x/textRoot';

function modernPost(body: string, header = true): HTMLElement {
  const article = document.createElement('article');
  article.innerHTML = `
    ${header ? '<div class="actions"><span><button aria-label="Explain this post"><svg data-icon="icon-logo-grok"></svg></button></span><button><svg><use href="#icon-more-dots-hor"></use></svg></button></div>' : ''}
    ${body}
    <div class="engagement"><div data-engagement-action="reply"><a href="/compose/post?in_reply_to=1">Reply</a></div><div data-engagement-action="like"></div><div data-engagement-action="bookmark"></div></div>`;
  document.body.append(article);
  return article;
}

const modernText = (text: string) => `<div dir="auto" class="max-w-full whitespace-pre-wrap wrap-break-word"><span>${text}</span></div>`;

// The status page puts /grok profile links before the actual Grok control.
const grokControl = '<div class="grok-cell"><button aria-label="Grok actions"></button></div>';

function grokPost(withControl = true): HTMLElement {
  const article = document.createElement('article');
  article.dataset.testid = 'tweet';
  article.innerHTML = `
    <a href="/grok" aria-label="Square profile picture"></a>
    <div class="header">
      <div data-testid="User-Name"><a href="/grok">Grok</a><a href="/grok">@grok</a></div>
      <div class="actions">
        ${withControl ? grokControl : ''}
        <div><div><div><button data-testid="caret" aria-label="More"></button></div></div></div>
      </div>
    </div>
    <div data-testid="tweetText">Grok's own words.</div>
    <div class="engagement" role="group"><button data-testid="reply"></button><button data-testid="bookmark"></button></div>`;
  document.body.append(article);
  return article;
}

describe('X post layouts', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.stubGlobal('localStorage', { getItem: () => '1', setItem: () => {} });
  });

  it('finds text, mounts next to header actions and plays it once', async () => {
    const article = modernPost(modernText('A post with words.'));
    const play = vi.fn();
    registerPlayHandler(play);
    expect(document.querySelectorAll(SELECTORS.tweet)).toHaveLength(1);
    expect(extractTweetText(article)).toBe('A post with words.');
    mountSpeakerButton(article);
    mountSpeakerButton(article);
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
    expect(article.querySelector('.actions')?.firstElementChild?.classList.contains('ttsx-action')).toBe(true);
    article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0]?.[0]).toBe('A post with words.');
  });

  it('uses the engagement row when a header is absent', () => {
    const article = modernPost(modernText('A reply.'), false);
    mountSpeakerButton(article);
    expect(article.querySelector('.engagement .ttsx-speaker-btn')).not.toBeNull();
  });

  it.each([
    '<svg data-icon="icon-logo-grok"></svg>',
    '<svg><use href="#icon-logo-grok"></use></svg>',
  ])('places the speaker between Follow and the Grok logo in current headers (%s)', (icon) => {
    const article = modernPost(modernText('A post with words.'));
    const row = article.querySelector('.actions')!;
    row.innerHTML = '<span class="follow-cell"><button aria-label="Follow @author">Follow</button></span>' +
      `<span class="grok-cell"><button aria-label="Diesen Post erklären">${icon}</button></span>` +
      '<button class="more"><svg><use href="#icon-more-dots-hor"></use></svg></button>';
    mountSpeakerButton(article);
    mountSpeakerButton(article);
    const cell = article.querySelector('.ttsx-action')!;
    expect(cell.parentElement).toBe(row);
    expect(cell.previousElementSibling).toBe(row.querySelector('.follow-cell'));
    expect(cell.nextElementSibling).toBe(row.querySelector('.grok-cell'));
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
  });

  it('reseats an existing speaker beside Grok when Follow is inserted later', () => {
    const article = modernPost(modernText('A post with words.'));
    mountSpeakerButton(article);
    const button = article.querySelector('.ttsx-speaker-btn');
    const cell = article.querySelector('.ttsx-action')!;
    const grok = cell.nextElementSibling!;
    grok.insertAdjacentHTML('beforebegin', '<span class="follow-cell"><button>Follow</button></span>');
    mountSpeakerButton(article);
    expect(cell.nextElementSibling).toBe(grok);
    expect(cell.previousElementSibling).toBe(article.querySelector('.follow-cell'));
    expect(article.querySelector('.ttsx-speaker-btn')).toBe(button);
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
  });

  it('keeps one running spinner through repeated loading updates', () => {
    const article = modernPost(modernText('A post with words.'));
    mountSpeakerButton(article);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonState(button, 'loading', 0);
    const spinner = button.querySelector('.ttsx-loading-spinner');
    for (const progress of [0.1, 0.4, 1, 0, 0.7]) {
      setButtonState(button, 'loading', progress);
      expect(button.querySelector('.ttsx-loading-spinner')).toBe(spinner);
    }
    expect(button.getAttribute('aria-label')).toBe('Loading voice…');
    setButtonState(button, 'playing', 0);
    expect(button.querySelector('.ttsx-loading-spinner')).toBeNull();
    expect(button.getAttribute('aria-label')).toBe('Pause');
  });

  it('updates large playback progress changes without recreating the ring', () => {
    const article = modernPost(modernText('A post with words.'));
    mountSpeakerButton(article);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonState(button, 'playing', 0);
    const ring = button.querySelector('.ttsx-progress');
    const head = button.querySelector('.ttsx-spinner-head');
    setButtonState(button, 'playing', 0.5);
    setButtonState(button, 'playing', 1);
    expect(button.querySelector('.ttsx-progress')).toBe(ring);
    expect(head?.getAttribute('stroke-dasharray')).toBe('56.5 56.5');
  });

  it('preserves the loading button when a late header moves it out of the action bar', () => {
    const article = modernPost(modernText('A post with words.'), false);
    mountSpeakerButton(article);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonState(button, 'loading');
    const spinner = button.querySelector('.ttsx-loading-spinner');
    article.insertAdjacentHTML('afterbegin', '<div class="actions"><span><button aria-label="Grok actions"></button></span><button><svg><use href="#icon-more-dots-hor"></use></svg></button></div>');
    mountSpeakerButton(article);
    expect(article.querySelector('.actions .ttsx-speaker-btn')).toBe(button);
    expect(button.querySelector('.ttsx-loading-spinner')).toBe(spinner);
    expect(button.dataset.ttsxState).toBe('loading');
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
  });

  it('reattaches the same loading button when X replaces its header row', () => {
    const article = modernPost(modernText('A post with words.'));
    mountSpeakerButton(article);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonState(button, 'loading');
    const spinner = button.querySelector('.ttsx-loading-spinner');
    article.querySelector('.actions')!.outerHTML = '<div class="actions"><span><button aria-label="Grok actions"></button></span><button><svg><use href="#icon-more-dots-hor"></use></svg></button></div>';
    expect(button.isConnected).toBe(false);
    mountSpeakerButton(article);
    expect(article.querySelector('.actions .ttsx-speaker-btn')).toBe(button);
    expect(button.querySelector('.ttsx-loading-spinner')).toBe(spinner);
    expect(button.isConnected).toBe(true);
    expect(button.dataset.ttsxState).toBe('loading');
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
  });

  it.each(['wrap-anywhere', ''])('reads the current X text layout with wrapping class "%s"', async (wrap) => {
    const article = modernPost(
      `<div dir="auto" lang="de" class="max-w-full text-lead font-normal text-primary whitespace-pre-wrap letterforms-chirp ${wrap}"><span>Ein lesbarer Beitrag.</span></div>`,
    );
    const play = vi.fn();
    registerPlayHandler(play);
    mountSpeakerButton(article);
    mountSpeakerButton(article);
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
    expect(article.querySelector('.actions .ttsx-speaker-btn')).not.toBeNull();
    expect(readingLanguage(article)).toBe('de');
    expect(readingTextRoots(article)).toEqual([article.querySelector('[dir="auto"]')]);
    expect(buildDomWords(readingTextRoots(article)[0]!).map((word) => word.text)).toEqual(
      ['Ein', 'lesbarer', 'Beitrag.'],
    );
    article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0]?.[0]).toBe('Ein lesbarer Beitrag.');
  });

  it('expands the current localized inline Show more control before playing', async () => {
    const article = modernPost(
      '<div dir="auto" lang="de" class="whitespace-pre-wrap wrap-anywhere"><span>Der Anfang.</span> <button type="button" lang="de" class="text-brand hover:underline">Mehr anzeigen</button></div>',
    );
    const more = article.querySelector<HTMLButtonElement>('button[lang="de"]')!;
    more.addEventListener('click', () => {
      more.parentElement!.innerHTML = '<span>Der Anfang. Und der bisher verborgene Rest.</span>';
    });
    expect(ownShowMoreControl(article)).toBe(more);
    const play = vi.fn();
    registerPlayHandler(play);
    mountSpeakerButton(article);
    article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0]?.[0]).toBe('Der Anfang. Und der bisher verborgene Rest.');
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
  });

  it('excludes the current nested quote and its inline Show more control', () => {
    const quote = '<article><div dir="auto" lang="en" class="whitespace-pre-wrap wrap-anywhere"><span>Quoted words.</span> <button type="button" lang="en" class="text-brand">Show more</button></div></article>';
    const article = modernPost(
      '<div dir="auto" lang="de" class="whitespace-pre-wrap wrap-anywhere"><span>Eigene Worte.</span></div>' + quote,
    );
    expect(extractTweetText(article)).toBe('Eigene Worte.');
    expect(readingLanguage(article)).toBe('de');
    expect(ownShowMoreControl(article)).toBeNull();
    const quoteOnly = modernPost(quote);
    mountSpeakerButton(quoteOnly);
    expect(extractTweetText(quoteOnly)).toBe('');
    expect(ownShowMoreControl(quoteOnly)).toBeNull();
    expect(quoteOnly.querySelector('.ttsx-speaker-btn')).toBeNull();
  });

  it('places Grok-authored posts beside the Grok action and plays their own text once', async () => {
    const article = grokPost();
    const play = vi.fn();
    registerPlayHandler(play);
    mountSpeakerButton(article);
    mountSpeakerButton(article);
    const cell = article.querySelector('.ttsx-action');
    expect(cell?.parentElement).toBe(article.querySelector('.actions'));
    expect(cell?.nextElementSibling).toBe(article.querySelector('.grok-cell'));
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
    expect(article.querySelector('.engagement .ttsx-speaker-btn')).toBeNull();
    article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0]?.[0]).toBe("Grok's own words.");
  });

  it('moves the speaker from the engagement row when Grok actions arrive later', () => {
    const article = grokPost(false);
    mountSpeakerButton(article);
    expect(article.querySelector('.engagement .ttsx-speaker-btn')).not.toBeNull();
    article.querySelector('.actions')!.insertAdjacentHTML('afterbegin', grokControl);
    mountSpeakerButton(article);
    expect(article.querySelector('.actions .ttsx-speaker-btn')).not.toBeNull();
    expect(article.querySelector('.engagement .ttsx-speaker-btn')).toBeNull();
    expect(article.querySelectorAll('.ttsx-speaker-btn')).toHaveLength(1);
  });

  it('does not treat a Grok profile or mention as a header action', () => {
    const article = grokPost(false);
    article.querySelector('[data-testid="tweetText"]')!.innerHTML = '<a href="/grok">@grok</a> has words.';
    mountSpeakerButton(article);
    expect(article.querySelector('.actions .ttsx-speaker-btn')).toBeNull();
    expect(article.querySelector('.engagement .ttsx-speaker-btn')).not.toBeNull();
  });

  it('explains failed speech on the speaker and clears the message on retry', () => {
    const article = modernPost(modernText('A readable post.'));
    mountSpeakerButton(article);
    const button = article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!;
    setButtonError(button, 'GPU acceleration is unavailable.');
    expect(button.title).toBe('GPU acceleration is unavailable. Click to retry.');
    expect(button.getAttribute('aria-label')).toContain('GPU acceleration is unavailable.');
    expect(button.disabled).toBe(false);
    setButtonState(button, 'loading');
    expect(button.title).toBe('Loading voice…');
    expect(button.getAttribute('aria-label')).toBe('Loading voice…');
  });

  it('never reads a quoted post as the parent post', () => {
    const quote = `<div role="link" data-href="/other/status/42">${modernText('Quoted words.')}</div>`;
    const article = modernPost(modernText('Original words.') + quote);
    expect(extractTweetText(article)).toBe('Original words.');
    const quoteOnly = modernPost(quote);
    mountSpeakerButton(quoteOnly);
    expect(extractTweetText(quoteOnly)).toBe('');
    expect(quoteOnly.querySelector('.ttsx-speaker-btn')).toBeNull();
  });

  it('keeps legacy posts readable', () => {
    const article = document.createElement('article');
    article.dataset.testid = 'tweet';
    article.innerHTML = '<div data-testid="tweetText">Legacy post.</div><div role="group"><button data-testid="reply"></button></div>';
    document.body.append(article);
    mountSpeakerButton(article);
    expect(extractTweetText(article)).toBe('Legacy post.');
    expect(article.querySelector('.ttsx-speaker-btn')).not.toBeNull();
  });

  it('skips each rendered segment of an X status link during playback', async () => {
    const article = modernPost(
      `<div data-testid="tweetText">He wrote about it (<a href="/author/status/42">` +
      '<span aria-hidden="true" style="opacity:0">https://</span>x.com/author/' +
      '<span aria-hidden="true" style="opacity:0">status/42?s=20</span>' +
      '<span aria-hidden="true">…</span></a>) and followed up.</div>',
    );
    const root = article.querySelector<HTMLElement>(SELECTORS.tweetText)!;
    Object.defineProperty(root, 'innerText', {
      value: 'He wrote about it (\nhttps://\nx.com/author/\nstatus/42?s=20\n…) and followed up.',
    });
    const play = vi.fn();
    registerPlayHandler(play);
    mountSpeakerButton(article);
    article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    const spoken = prepareTextForSpeech(play.mock.calls[0]![0]);
    expect(spoken).toBe('He wrote about it and followed up.');

    const visible = buildDomWords(root);
    const mapped = alignPreparedWordsToDom(tokenizeWords(spoken), visible);
    expect(mapped.map((index) => visible[index]?.text)).toEqual(
      ['He', 'wrote', 'about', 'it', 'and', 'followed', 'up.'],
    );
    expect(visible.flatMap((word) => word.fragments).some(
      (fragment) => fragment.node.parentElement?.closest('a'),
    )).toBe(false);
  });

  it('omits linked labels while keeping matching plain text and X tags', () => {
    const article = modernPost(modernText(
      'Read more. <a href="https://example.com">Read more</a> <a href="/alice">@alice</a> tagged <a href="/hashtag/Voice">#Voice</a> and <a href="/search?q=%24NVDA">$NVDA</a>.',
    ));
    expect(prepareTextForSpeech(extractTweetText(article))).toBe(
      'Read more. alice tagged Voice and NVDA.',
    );
  });

  it('does not mount a speaker when the post contains just a link', () => {
    const article = modernPost(modernText('<a href="https://t.co/abc">example.com/story…</a>'));
    mountSpeakerButton(article);
    expect(article.querySelector('.ttsx-speaker-btn')).toBeNull();
  });

  it('ignores a Show More button inside a quoted post instead of clicking or stalling on it', async () => {
    const quoteShowMoreClick = vi.fn();
    const quote =
      `<div data-testid="quoteTweet">${modernText('Long quoted post')}` +
      '<button data-testid="tweet-text-show-more-link">Show more</button></div>';
    const article = modernPost(modernText('Short parent comment.') + quote);
    article
      .querySelector<HTMLButtonElement>('[data-testid="tweet-text-show-more-link"]')!
      .addEventListener('click', quoteShowMoreClick);

    const play = vi.fn();
    registerPlayHandler(play);
    mountSpeakerButton(article);
    article.querySelector<HTMLButtonElement>('.ttsx-speaker-btn')!.click();
    await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1));
    expect(play.mock.calls[0]?.[0]).toBe('Short parent comment.');
    expect(quoteShowMoreClick).not.toHaveBeenCalled();
  });
});
