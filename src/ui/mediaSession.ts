/**
 * Lightweight MediaSession integration so hardware media keys, Bluetooth
 * headphones, and the browser's Global Media Controls work seamlessly with
 * active post playback without adding any in-page UI chrome.
 */

export interface PostMediaMetadata {
  title: string;
  artist: string;
  artworkSrc?: string;
}

export interface MediaSessionHandlers {
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
}

const MAX_TITLE_CHARS = 76;

function compactSnippet(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_TITLE_CHARS) return collapsed || 'Post on X';
  const cut = collapsed.slice(0, MAX_TITLE_CHARS - 1).trimEnd();
  const space = cut.lastIndexOf(' ');
  return `${space >= 24 ? cut.slice(0, space) : cut}…`;
}

export function extractPostMediaMetadata(
  article: HTMLElement,
  preparedText: string,
): PostMediaMetadata {
  const title = compactSnippet(preparedText);
  let artist = 'X';
  const userEl = article.querySelector<HTMLElement>('[data-testid="User-Name"]');
  if (userEl) {
    const lines = (userEl.innerText ?? userEl.textContent ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && line !== '·');
    const name = lines[0];
    const handle = lines.find((line) => line.startsWith('@'));
    if (name && handle && name !== handle) artist = `${name} (${handle})`;
    else if (name) artist = name;
    else if (handle) artist = handle;
  }

  const avatar = article.querySelector<HTMLImageElement>(
    '[data-testid="Tweet-User-Avatar"] img[src], img[src*="profile_images"]',
  );
  const src = avatar?.getAttribute('src')?.trim();
  const artworkSrc = src && /^https?:\/\//i.test(src) ? src : undefined;
  return { title, artist, artworkSrc };
}

function getMediaSession(): MediaSession | null {
  try {
    return typeof navigator !== 'undefined' && 'mediaSession' in navigator
      ? navigator.mediaSession
      : null;
  } catch {
    return null;
  }
}

function safeSetAction(
  session: MediaSession,
  action: MediaSessionAction,
  handler: MediaSessionActionHandler | null,
): void {
  try {
    session.setActionHandler(action, handler);
  } catch {
    /* unsupported action in this browser */
  }
}

export function updateMediaSession(
  status: 'playing' | 'paused',
  meta: PostMediaMetadata,
  handlers: MediaSessionHandlers,
): void {
  const session = getMediaSession();
  if (!session) return;

  try {
    if (typeof MediaMetadata !== 'undefined') {
      session.metadata = new MediaMetadata({
        title: meta.title,
        artist: meta.artist,
        album: 'TTSForX',
        artwork: meta.artworkSrc
          ? [{ src: meta.artworkSrc }]
          : [],
      });
    }
    session.playbackState = status;
  } catch {
    /* ignore */
  }

  safeSetAction(session, 'play', () => handlers.onPlay());
  safeSetAction(session, 'pause', () => handlers.onPause());
  safeSetAction(session, 'stop', () => handlers.onStop());
}

export function clearMediaSession(): void {
  const session = getMediaSession();
  if (!session) return;

  try {
    session.playbackState = 'none';
    session.metadata = null;
  } catch {
    /* ignore */
  }
  safeSetAction(session, 'play', null);
  safeSetAction(session, 'pause', null);
  safeSetAction(session, 'stop', null);
}
