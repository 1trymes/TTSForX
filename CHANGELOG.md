# Changelog

Each release on main needs a new section here, a version bump in
`package.json`, and a matching download name in `README.md`. CI enforces this,
and the Release workflow publishes the GitHub release from the newest section.

## 0.3.0

### Improvements

- Audio starts sooner after you click the speaker. Word alignment no longer
  blocks speech generation, and text is split into faster first chunks.
- Karaoke playback waits for word timing, so the highlight starts on the
  correct word.
- The local speech pipeline is faster and uses less memory.
- The speech GPU now starts only when needed, and failed background retries
  stop instead of repeating.
- Speculative speech generation is deferred while you interact with the page
  and cancelled when it is no longer needed.
- The speaker mounts smoothly and keeps its loading animation.

### Fixes

- Speaker controls work again with X's updated layout and text markup.
- The speaker sits immediately before the Grok control and appears correctly
  on Grok-authored posts.
- Speech controls work on X Articles.
- Karaoke mapping handles Unicode-styled post text.
- The extension recovers when its connection drops on pages restored from
  cache.
- Runtime listeners are guarded while the extension reloads.

## 0.2.0

### Fixes

- X Article headlines are now read before the body and included in karaoke and
  Start from.
- The first karaoke highlight appears directly on the correct timed word
  without jumping from the article origin.
- Holding the speaker opens settings without starting playback when released.
- The in-post settings panel stays beside its speaker and inside the visible
  viewport.
- Both settings surfaces now use the same compact, X-native controls, filled
  sliders, toggle, spacing, and motion.
- The speaker matches neighboring X actions in compact reply rows.
- The voice chooser now opens downward as a compact three-row overlay and
  scrolls internally without moving either settings panel.
- Text mapping is now extension-agnostic: hidden duplicates are ignored, words
  may span arbitrary wrappers, and Start from and karaoke rebuild after live
  DOM rewrites.
