import { SELECTORS } from './selectors';

export const LONG_FORM_TEXT_ROOT =
  '[data-testid="twitterArticleRichTextView"], [data-testid="note-text"]';
export const ARTICLE_TITLE_ROOT = '[data-testid="twitter-article-title"]';

/** True when a candidate belongs to a quote, card, or nested post. */
function isForeignTextRoot(
  node: HTMLElement,
  article: HTMLElement,
): boolean {
  const nested = node.closest('article');
  if (nested && nested !== article) {
    // X Articles render their readable title/body inside a second article
    // (`twitterArticleReadView`) nested in the tweet article that owns the
    // action bar. Treat that one container as part of the owning post; other
    // nested articles are quotes/replies and must stay excluded.
    const isOwnedLongFormArticle =
      nested.getAttribute('data-testid') === 'twitterArticleReadView' &&
      nested.closest(SELECTORS.tweet) === article;
    if (!isOwnedLongFormArticle) return true;
  }
  if (node.closest('[data-testid="quoteTweet"]')) return true;
  if (node.closest('[data-testid="card.wrapper"]')) return true;

  // Quotes are sometimes role=link islands instead of nested articles.
  let current: HTMLElement | null = node.parentElement;
  while (current && current !== article) {
    // New X quote cards are links to another status inside the owning post.
    if (
      current.getAttribute('role') === 'link' &&
      /\/status\/\d+/.test(current.getAttribute('data-href') ?? '')
    ) return true;
    if (
      current.getAttribute('role') === 'link' &&
      current.querySelector('[data-testid="User-Name"]')
    ) {
      const link = current;
      return [
        ...article.querySelectorAll<HTMLElement>(SELECTORS.tweetText),
      ].some((text) => text !== node && !link.contains(text));
    }
    current = current.parentElement;
  }
  return false;
}

/**
 * Resolve the one DOM surface whose text is sent to TTS. Karaoke imports this
 * same function so audio and captions cannot disagree across timeline posts,
 * status pages, Notes, or long-form X Articles.
 */
export function readingTextRoots(
  article: HTMLElement,
): HTMLElement[] {
  for (const node of article.querySelectorAll<HTMLElement>(
    SELECTORS.tweetText,
  )) {
    if (!isForeignTextRoot(node, article)) return [node];
  }

  const roots: HTMLElement[] = [];
  const title = article.querySelector<HTMLElement>(ARTICLE_TITLE_ROOT);
  if (title && !isForeignTextRoot(title, article)) roots.push(title);

  for (const node of article.querySelectorAll<HTMLElement>(
    LONG_FORM_TEXT_ROOT,
  )) {
    if (!isForeignTextRoot(node, article)) {
      roots.push(node);
      break;
    }
  }
  if (!roots.length) {
    for (const node of article.querySelectorAll<HTMLElement>(SELECTORS.modernTweetText)) {
      if (!isForeignTextRoot(node, article)) return [node];
    }
  }
  return roots;
}

/** First visible reading surface, retained for narrow single-root callers. */
export function primaryReadingTextRoot(
  article: HTMLElement,
): HTMLElement | null {
  return readingTextRoots(article)[0] ?? null;
}

/** Return the owning post's Show More control, ignoring controls inside quote cards. */
export function ownShowMoreControl(article: HTMLElement): HTMLElement | null {
  for (const control of article.querySelectorAll<HTMLElement>(
    SELECTORS.showMore,
  )) {
    if (!isForeignTextRoot(control, article)) return control;
  }
  // Current X puts a localized inline button directly inside the post text,
  // without the legacy test id. Search only owned reading roots, so quoted
  // posts and unrelated header/engagement controls cannot be expanded.
  for (const root of readingTextRoots(article)) {
    if (!root.matches(SELECTORS.modernTweetText)) continue;
    const control = root.querySelector<HTMLElement>(
      ':scope > button[type="button"][lang].text-brand',
    );
    if (control) return control;
  }
  return null;
}

/**
 * Resolve the BCP-47 `lang` declared on the owning post's reading surface,
 * never crossing into a nested quote card.
 */
export function readingLanguage(article: HTMLElement): string | null {
  if (typeof article.querySelectorAll !== 'function') {
    return (
      article
        .querySelector?.<HTMLElement>('[data-testid="tweetText"][lang]')
        ?.getAttribute('lang') ?? null
    );
  }
  const roots = readingTextRoots(article);
  for (const root of roots) {
    let cur: HTMLElement | null = root;
    while (cur && cur !== article) {
      const lang = cur.getAttribute('lang')?.trim();
      if (lang) return lang;
      cur = cur.parentElement;
    }
    const inner = root.querySelector<HTMLElement>('[lang]');
    const innerLang = inner?.getAttribute('lang')?.trim();
    if (innerLang) return innerLang;
  }
  const articleLang = article.getAttribute?.('lang')?.trim();
  return articleLang || null;
}
