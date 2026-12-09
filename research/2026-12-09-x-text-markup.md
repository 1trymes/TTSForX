# Missing speaker after X text markup change

## Live evidence

Inspected the user's existing signed-in Helium tabs on 2026-12-09:

- <https://x.com/ahall_research/status/2130724703157273020>
- <https://x.com/dileeplearning/status/2130733384091779377>

The connected browser identifies itself as Chrome; the native browser is
Helium. BetterWright could not launch its existing profile because the profile
was created with a newer Chromium than the installed managed browser. The
profile was left untouched, and inspection continued through the existing
browser connection. All live-page inspection was read-only.

The first status page contained nine plain `article` elements, nine
`data-engagement-action="reply"` controls, no legacy `tweetText` nodes, and
no mounted `.ttsx-action` controls. Its post body and ordinary replies used:

```html
<div dir="auto" lang="en"
     class="max-w-full text-body font-normal text-primary whitespace-pre-wrap letterforms-chirp wrap-anywhere">
  <span>Post text</span>
</div>
```

The status hero used `text-lead` in place of `text-body`. X previously used
`wrap-break-word`, which the extension required. No nodes matched that old
selector on either inspected page. On the second status page, twelve text
nodes used `wrap-anywhere`, including quoted content inside nested articles.
Existing quote exclusion already handles those nested articles.

The header still exposes More through `use[href="#icon-more-dots-hor"]`
and the engagement row still uses `data-engagement-action` attributes. This
failure occurs before placement: `extractTweetText` returns an empty string
when no reading root matches, and `mountSpeakerButton` clears the control.

Long replies also use an inline expansion control without the old
`data-testid="tweet-text-show-more-link"` attribute:

```html
<div dir="auto" lang="en" class="whitespace-pre-wrap wrap-anywhere">
  <span>Truncated post text</span>
  <button type="button" lang="en"
          class="max-w-full text-[length:inherit] font-normal text-brand hover:underline">Show more</button>
</div>
```

## Change

- Match modern text with `div[dir="auto"].whitespace-pre-wrap`, removing the
  dependency on the wrapping utility. The legacy test-id selector is retained.
  Speech, language lookup, and karaoke already share this reading-root resolver.
- After checking the legacy expansion selector, resolve the inline
  `:scope > button[type="button"][lang].text-brand` control only within an
  owned modern reading root. The lookup is independent of the localized label
  and excludes quoted articles and unrelated controls.

## Verification

Four new regression cases failed before the source change and passed after it:

- Current `wrap-anywhere` markup mounts one header speaker, reads its declared
  language, exposes the same karaoke words, and dispatches playback once.
- The same behavior holds without any wrapping utility class.
- A localized inline expansion button is clicked before playback, which
  receives the full expanded post and retains a single speaker.
- Nested current-layout quotes contribute neither text nor expansion controls;
  a quote-only parent does not receive a speaker.

Final checks:

- `npm test`: 10 files, 123 tests passed.
- `npm run typecheck`: passed.
- `npm run build`: Chrome MV3 build and packaged runtime verification passed.
- `git diff --check`: passed.

The rebuilt unpacked extension is in `.output/chrome-mv3`. The installed
extension was not reloaded, and live audio playback was not exercised. The
click-to-play-handler path was tested in the DOM regression suite. Reload
TTSForX in the browser's extensions page, then refresh existing X tabs.
