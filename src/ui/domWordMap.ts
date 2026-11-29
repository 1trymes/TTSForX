import { containsWebUrl, omitLinkRanges } from '../tts/prepareText';
import { SELECTORS } from '../x/selectors';

export interface DomWordFragment {
  node: Text;
  start: number;
  end: number;
  text: string;
  /** True when this fragment continues the previous fragment without space. */
  joinsPrevious: boolean;
  /** False for text suppressed by layout/CSS. */
  rendered: boolean;
}

export interface DomWord {
  /** The word exactly as exposed by the rendered surface. */
  text: string;
  /** One word can span any number of wrappers and text nodes. */
  fragments: readonly DomWordFragment[];
}

interface MappedDomWord extends DomWord {
  renderedIndex: number;
}

export interface RenderedRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

type TextVisibility = 'visible' | 'transparent' | 'hidden';

function elementTextVisibility(
  root: HTMLElement,
  element: HTMLElement,
  cache: WeakMap<HTMLElement, TextVisibility>,
): TextVisibility {
  const cached = cache.get(element);
  if (cached) return cached;

  const style = getComputedStyle(element);
  const parent = element.parentElement;
  const ancestorVisibility = element !== root && parent && root.contains(parent)
    ? elementTextVisibility(root, parent, cache)
    : 'visible';
  let visibility: TextVisibility = 'hidden';
  if (
    ancestorVisibility !== 'hidden' &&
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.visibility !== 'collapse' &&
    style.contentVisibility !== 'hidden'
  ) {
    // innerText includes transparent text, which has no visible glyphs.
    visibility = ancestorVisibility === 'transparent' || Number.parseFloat(style.opacity) === 0
      ? 'transparent'
      : 'visible';
  }
  cache.set(element, visibility);
  return visibility;
}

function collectDomFragments(root: HTMLElement): DomWordFragment[] {
  const fragments: DomWordFragment[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const visibilityCache = new WeakMap<HTMLElement, TextVisibility>();
  let previous: DomWordFragment | null = null;
  let canJoinPrevious = false;
  let current = walker.nextNode();
  while (current) {
    const node = current as Text;
    const parent = node.parentElement;
    const visibility = parent
      ? elementTextVisibility(root, parent, visibilityCache)
      : 'hidden';
    if (visibility !== 'hidden') {
      const pattern = /\S+/gu;
      let match: RegExpExecArray | null;
      let consumed = 0;
      while ((match = pattern.exec(node.data))) {
        const separated = /\s/u.test(node.data.slice(consumed, match.index));
        const fragment: DomWordFragment = {
          node,
          start: match.index,
          end: match.index + match[0].length,
          text: match[0],
          joinsPrevious:
            previous != null &&
            canJoinPrevious &&
            !separated,
          rendered: visibility === 'visible',
        };
        fragments.push(fragment);
        previous = fragment;
        consumed = fragment.end;
        canJoinPrevious = fragment.end === node.data.length;
      }
      if (/\s/u.test(node.data.slice(consumed))) canJoinPrevious = false;
    }
    current = walker.nextNode();
  }
  return fragments;
}

function canonicalRenderedText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/[\u2018\u2019\u02bc\u2032\uff07]/gu, "'")
    .replace(/[\u201c\u201d\uff02]/gu, '"')
    .replace(/[\u2010-\u2015\u2212]/gu, '-')
    .replace(/[\u00ad\u200b-\u200d\ufeff\u2060]/giu, '')
    .toLocaleLowerCase();
}

/**
 * Bind rendered words back to their text-node fragments. The rendered word
 * sequence is authoritative; wrappers inserted inside a word are transparent.
 */
export function mapRenderedWordsToDom(
  renderedWords: readonly string[],
  candidates: readonly DomWordFragment[],
): MappedDomWord[] {
  const visible = candidates.filter((fragment) => fragment.rendered);
  return matchRenderedWords(renderedWords, visible);
}

function matchRenderedWords(
  renderedWords: readonly string[],
  fragments: readonly DomWordFragment[],
): MappedDomWord[] {
  const words: MappedDomWord[] = [];
  let cursor = 0;

  for (const [renderedIndex, renderedWord] of renderedWords.entries()) {
    const target = canonicalRenderedText(renderedWord);
    if (!target) continue;

    let matchStart = -1;
    let matchEnd = -1;
    for (let start = cursor; start < fragments.length; start++) {
      let combined = '';
      for (let end = start; end < fragments.length; end++) {
        if (end > start && !fragments[end]!.joinsPrevious) break;
        combined += canonicalRenderedText(fragments[end]!.text);
        if (combined === target) {
          matchStart = start;
          matchEnd = end;
          break;
        }
        if (!target.startsWith(combined)) break;
      }
      if (matchStart >= 0) break;
    }

    if (matchStart < 0 || matchEnd < matchStart) continue;
    words.push({
      renderedIndex,
      text: renderedWord,
      fragments: fragments.slice(matchStart, matchEnd + 1),
    });
    cursor = matchEnd + 1;
  }
  return words;
}

function speechLinks(root: HTMLElement): Set<Element> {
  const links = root.querySelectorAll<HTMLAnchorElement>(
    `a[href]:not(${SELECTORS.showMore})`,
  );
  return new Set([...links].filter((link) => {
    const label = (link.textContent ?? '').trim();
    // X makes mentions, hashtags, and cashtags clickable too.
    return !/^[@#$][\p{L}\p{N}_]+$/u.test(label);
  }));
}

function speechLinkForFragment(
  fragment: DomWordFragment,
  links: ReadonlySet<Element>,
): Element | null {
  const anchor = fragment.node.parentElement?.closest('a[href]');
  return anchor && links.has(anchor) ? anchor : null;
}

/** Find each anchor's rendered range, including line breaks within it. */
function linkedTextRanges(
  text: string,
  fragments: readonly DomWordFragment[],
  links: ReadonlySet<Element>,
) {
  const tokens = [...text.matchAll(/\S+/gu)];
  const words = matchRenderedWords(tokens.map((token) => token[0]), fragments);
  const ranges = new Map<Element, { start: number; end: number }>();
  for (const word of words) {
    let start = tokens[word.renderedIndex]!.index;
    for (const fragment of word.fragments) {
      const end = start + fragment.text.length;
      const link = speechLinkForFragment(fragment, links);
      if (link) {
        const range = ranges.get(link);
        if (range) range.end = end;
        else ranges.set(link, { start, end });
      }
      start = end;
    }
  }

  return ranges.values();
}

export function omitLinkedText(root: HTMLElement, text: string): string {
  if (!text) return text;
  const links = speechLinks(root);
  return links.size
    ? omitLinkRanges(text, linkedTextRanges(text, collectDomFragments(root), links))
    : text;
}

export function buildDomWords(root: HTMLElement): DomWord[] {
  const rendered = root.innerText ?? root.textContent ?? '';
  const fragments = collectDomFragments(root);
  const links = speechLinks(root);
  const text = links.size
    ? omitLinkRanges(rendered, linkedTextRanges(rendered, fragments, links), {
      keepDelimiters: true,
    })
    : rendered;
  const candidates = links.size
    ? fragments.filter((fragment) => !speechLinkForFragment(fragment, links))
    : fragments;
  return mapRenderedWordsToDom(text.match(/\S+/gu) ?? [], candidates);
}

/** Preserve visual reading order across an X Article title and body. */
export function buildDomWordsForRoots(
  roots: readonly HTMLElement[],
): DomWord[] {
  return roots.flatMap((root) => buildDomWords(root));
}

function normalizeWord(word: string): string {
  // Speech preparation folds Unicode bold/fullwidth letters with NFKC.
  // Fold the rendered words too, without changing their original DOM ranges.
  return word.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/**
 * Map the prepared TTS word sequence to the visible DOM word sequence.
 * Karaoke and direct word picking share this exact mapping.
 */
export function alignPreparedWordsToDom(
  prepared: readonly string[],
  dom: readonly DomWord[],
): number[] {
  const map = new Array<number>(prepared.length).fill(-1);
  const visibleWords = dom.map(({ text }) =>
    containsWebUrl(text) ? '' : normalizeWord(text),
  );
  let domIndex = 0;
  let lastDomIndex = -1;
  let lastDomRemainder = '';
  for (let preparedIndex = 0; preparedIndex < prepared.length; preparedIndex++) {
    const preparedRaw = prepared[preparedIndex]!;
    const preparedToken = normalizeWord(preparedRaw);

    // When a single DOM word (for example #OpenSourceAI) expands into multiple
    // spoken words, keep each spoken piece pinned to that same DOM word instead
    // of skipping ahead or dropping the highlight.
    if (
      lastDomIndex >= 0 &&
      preparedToken.length > 0 &&
      lastDomRemainder.length >= preparedToken.length &&
      lastDomRemainder.startsWith(preparedToken)
    ) {
      map[preparedIndex] = lastDomIndex;
      lastDomRemainder = lastDomRemainder.slice(preparedToken.length);
      continue;
    }

    // Only advance the shared cursor on a match. A missing word must not
    // consume the remaining DOM and disable all following captions/picks.
    for (let candidate = domIndex; candidate < dom.length; candidate++) {
      const visible = dom[candidate]!.text;
      const domToken = visibleWords[candidate]!;
      const matches =
        (preparedToken.length > 0 &&
          domToken.length > 0 &&
          (preparedToken === domToken ||
            (preparedToken.length >= 2 &&
              domToken.startsWith(preparedToken) &&
              domToken.length > preparedToken.length) ||
            (preparedToken.length >= 3 && domToken.includes(preparedToken)) ||
            (domToken.length >= 3 && preparedToken.includes(domToken)))) ||
        (!preparedToken && !domToken && preparedRaw === visible);
      if (matches) {
        map[preparedIndex] = candidate;
        domIndex = candidate + 1;
        lastDomIndex = candidate;
        lastDomRemainder =
          preparedToken.length > 0 &&
          domToken.length > preparedToken.length &&
          domToken.startsWith(preparedToken)
            ? domToken.slice(preparedToken.length)
            : '';
        break;
      }
    }
  }
  return map;
}

export function preparedIndexByDomIndex(
  preparedToDom: readonly number[],
): Map<number, number> {
  const reverse = new Map<number, number>();
  for (
    let preparedIndex = 0;
    preparedIndex < preparedToDom.length;
    preparedIndex++
  ) {
    const domIndex = preparedToDom[preparedIndex] ?? -1;
    if (domIndex >= 0) reverse.set(domIndex, preparedIndex);
  }
  return reverse;
}

export function isDomWordConnected(word: DomWord): boolean {
  return word.fragments.every((fragment) => fragment.node.isConnected);
}

/**
 * Coalesce wrapper-split glyph boxes on one line while keeping soft-wrapped
 * pieces separate. A single union box across lines would cover unrelated text.
 */
export function mergeWordRectsByLine(
  rects: readonly RenderedRect[],
  tolerance = 2,
): RenderedRect[] {
  const merged: RenderedRect[] = [];
  for (const rect of rects) {
    if (rect.width <= 0 || rect.height <= 0) continue;
    const previous = merged[merged.length - 1];
    if (previous) {
      const verticalOverlap =
        Math.min(previous.bottom, rect.bottom) -
        Math.max(previous.top, rect.top);
      const sameLine =
        verticalOverlap >= Math.min(previous.height, rect.height) * 0.6;
      const horizontalGap = Math.max(
        0,
        rect.left - previous.right,
        previous.left - rect.right,
      );
      if (sameLine && horizontalGap <= tolerance) {
        const left = Math.min(previous.left, rect.left);
        const top = Math.min(previous.top, rect.top);
        const right = Math.max(previous.right, rect.right);
        const bottom = Math.max(previous.bottom, rect.bottom);
        merged[merged.length - 1] = {
          left,
          top,
          right,
          bottom,
          width: right - left,
          height: bottom - top,
        };
        continue;
      }
    }
    merged.push({
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
    });
  }
  return merged;
}

/** Exact rendered fragments for pointer hit testing. */
export function domWordRects(word: DomWord): DOMRect[] {
  const rects: DOMRect[] = [];
  for (const fragment of word.fragments) {
    const range = document.createRange();
    try {
      range.setStart(fragment.node, fragment.start);
      range.setEnd(fragment.node, fragment.end);
    } catch {
      continue;
    }
    for (const rect of range.getClientRects()) {
      if (rect.width <= 0 || rect.height <= 0) continue;
      rects.push(new DOMRect(rect.left, rect.top, rect.width, rect.height));
    }
  }
  return rects;
}
