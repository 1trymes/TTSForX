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

## Speaker placement follow-up

The user's screenshot showed `speaker, Follow, Grok, More`. The modern
header branch used the first button-containing child as its insertion anchor.
On status pages that child can be Follow, placing it between the speaker and
the Grok logo. The earlier live DOM inspection also recorded that Follow and
Grok share this header actions row.

The anchor now resolves the actual Grok control by its SVG identity
(`svg[data-icon="icon-logo-grok"]` or `use[href="#icon-logo-grok"]`), then
finds its direct cell in the header row. Legacy Grok labels/links remain a
fallback; headers without Grok place the speaker before More. The intended
order is `Follow, speaker, Grok, More`.

An existing wired header speaker also checks its immediate next sibling
before taking the fast return. If X inserts Follow between it and Grok later,
the same button is moved back beside Grok without recreating its listeners.

Three new regression cases failed before the change and passed afterward:
both Grok SVG representations with localized action labels and a preceding
Follow button, plus late insertion of Follow while retaining the same speaker
button. `npm test` passed all 126 tests; typecheck, Chrome production build,
packaged-runtime verification, and `git diff --check` also passed. The local
build is ready for an extension reload and X refresh. The screenshot and DOM
tests establish the requested order; the installed extension was not reloaded
for a live visual check.
