const WEB_URL_PREFIXES = [
  /https?:\/\//u,
  /(?<![\p{L}\p{N}_.@-])www\.[a-z0-9][-a-z0-9.]*\.[a-z]{2,}/u,
  /(?<![\p{L}\p{N}_.@-])(?:t\.co|bit\.ly|buff\.ly|ow\.ly|(?:pic\.)?(?:twitter|x)\.com)\//u,
].map((prefix) => prefix.source).join('|');
const WEB_URL = new RegExp(`(?:${WEB_URL_PREFIXES})[^\\s<>"“”]*`, 'iu');
const WEB_URLS = new RegExp(WEB_URL, 'giu');

export function containsWebUrl(text: string): boolean {
  return WEB_URL.test(text.normalize('NFKC'));
}

export function hasSpeakableText(raw: string): boolean {
  return prepareTextForSpeech(raw).length > 0;
}

const OPENING_DELIMITER = new Map([[')', '('], [']', '['], ['}', '{']]);

function urlTextEnd(url: string): number {
  const suffix = (url.match(/[,.!?;:]+$/u)?.[0] ?? '').replace(/^\.{2,}/u, '');
  const body = url.slice(0, url.length - suffix.length);
  const closing = body.at(-1) ?? '';
  const opening = OPENING_DELIMITER.get(closing);
  const closesOutsideUrl = opening &&
    body.split(closing).length > body.split(opening).length;
  return closesOutsideUrl ? body.length - 1 : body.length;
}

/** Omit links and any delimiters that only surround the omitted text. */
export function omitLinkRanges(
  text: string,
  ranges: Iterable<{ start: number; end: number }>,
  { keepDelimiters = false } = {},
): string {
  let result = '';
  let cursor = 0;
  for (const { start, end } of ranges) {
    const before = text.slice(cursor, start);
    const trimmed = before.trimEnd();
    const opening = trimmed.at(-1);
    if (!keepDelimiters && opening && '([{'.includes(opening)) {
      const after = text.slice(end).trimStart();
      if (OPENING_DELIMITER.get(after[0] ?? '') === opening) {
        result += trimmed.slice(0, -1) + ' ';
        cursor = text.length - after.length + 1;
        continue;
      }
    }
    result += before + ' ';
    cursor = end;
  }
  return result + text.slice(cursor);
}

/** Split CamelCase or acronym-prefixed tags (#OpenSourceAI → Open Source AI). */
function splitCamelTag(tag: string): string {
  return tag
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/_/g, ' ');
}

/** Turn post text into speech input. */
export function prepareTextForSpeech(raw: string): string {
  const normalized = raw.normalize('NFKC');
  const urls = Array.from(normalized.matchAll(WEB_URLS), ({ 0: url, index }) => ({
    start: index,
    end: index + urlTextEnd(url),
  }));
  let t = omitLinkRanges(normalized, urls);

  // Strip greentext quote markers (`> text`) and decorative divider lines (`---`).
  t = t.replace(/^[ \t]*>+[ \t]*/gm, '');
  t = t.replace(/^[ \t]*[-_=*•·]{3,}[ \t]*$/gm, '');

  // Hashtags: read the words, not "hash" (split CamelCase like #OpenSourceAI)
  t = t.replace(/#(\w+)/g, (_match, tag: string) => splitCamelTag(tag));

  // @handles: say the name, not "at"
  t = t.replace(/@(\w+)/g, '$1');

  // Cashtags: "dollar TSLA" is worse than just the ticker letters
  t = t.replace(/\$([A-Z]{1,5})\b/g, '$1');

  // Collapse emoji runs and stray variation selectors (model often mangles them)
  t = t.replace(/\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*/gu, ' ');
  t = t.replace(/[\uFE0E\uFE0F]/g, '');

  // Zero-width / bidi junk from copy-paste
  t = t.replace(/[\u200B-\u200D\uFEFF\u2060]/g, '');

  // Common tweet chrome
  t = t.replace(/\bshow this thread\b/gi, '');
  t = t.replace(/\breposted\b/gi, '');

  // Normalize social line breaks into spoken pauses.
  t = t.replace(/\n{2,}/g, '. ');
  t = t.replace(/\n/g, ' ');
  t = t.replace(/[^\S\n]+/g, ' ');
  t = t.replace(/\s+([,.!?])/g, '$1');
  t = t.replace(/\.\s*\./g, '.');
  t = t.trim();

  return /[\p{L}\p{N}]/u.test(t) ? t : '';
}
