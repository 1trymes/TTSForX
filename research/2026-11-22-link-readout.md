# Link readout in X posts

## Reproduction

On November 22, 2026, the reported status rendered an internal X link inside
parentheses in the primary `tweetText` root. The anchor's `innerText` contained
separate lines for the scheme, displayed path, status and query suffix, and
ellipsis. The scheme, suffix, and ellipsis were in `aria-hidden` spans.
[Reported X post](https://x.com/_AashishReddy/status/2124144421100822812)

The original URL pattern required a non-whitespace character after the scheme.
It left the split link in the speech input and substituted the word `link` for
URLs it recognized. A regression fixture with the observed markup produced
`He wrote about it ( https:// x.com/author/ status/42?s=20..) and followed up.`
before the fix and `He wrote about it and followed up.` after it.

## Change

- Extraction matches rendered words to their DOM text nodes and skips the
  whole anchor range, including internal line breaks. This keeps identical
  unlinked text and preserves X mentions, hashtags, and cashtags.
- Speech preparation skips plain web URLs and removes delimiters that only
  wrapped the skipped link. A post containing only a link has no speaker.
  The author-written word `link` remains speakable.
- Karaoke and Start from skip the same anchor fragments. Text adjacent to a
  link keeps its DOM ranges. Transparent link fragments are included when
  locating the link in `innerText` and excluded from glyph mapping.

## Verification

- The two focused test files reported six expected failures against the
  original source after the regression assertions were added.
- The full Vitest suite passed with 106 tests across 10 files.
- A Chromium fixture using native `innerText` passed with split URL spans,
  transparent URL spans, repeated link labels, and punctuation touching a
  link. It checked the prepared speech text and the DOM word mapping.
- `npm run typecheck`, `npm run build`, and `npm run build:firefox` passed.
  The builds are in `.output/chrome-mv3` and `.output/firefox-mv2`.

Live inspection confirmed the original markup. Audio playback with the rebuilt
extension on the live post remains unverified.
