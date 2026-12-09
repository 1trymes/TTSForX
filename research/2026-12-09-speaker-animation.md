# Speaker appearance and loading animation

Baseline: `b8a5dfe` on 2026-12-09. The user reported delayed, abrupt speaker
appearance and a jittery loading indicator while speech otherwise worked.

## Icon appearance

### Findings

The article observer delayed new-post mounts and action-row repairs by 350 ms.
That delay also applied when a post was already visible. Changes made while
the tab was hidden were skipped without a visibility-restoration scan, so
some controls depended on later unrelated mutations or catch-up checks.

The observer also treated its own SVG replacements and karaoke children as
new article mutations. Recreating controls when their placement changed, or
when X replaced an action row, discarded the existing control and its state.

### Change and checks

- Coalesce affected articles into one lifecycle-aware animation-frame callback
  before the next paint. Keep full-document catch-up scans debounced and avoid
  full-document scans on ordinary article updates.
- Catch up on the next frame when a hidden tab becomes visible.
- Ignore changes within extension UI and karaoke. If X removes the entire
  speaker cell, repair it promptly; a still-connected moved cell does not
  trigger another scan.
- Retain one action cell per article in a WeakMap, reusing it for header/bar
  migration or replacement-row repair. Clear retained cells when text becomes
  unreadable or the content script is cleared.
- Fade in a newly created control over 120 ms using opacity alone. Do not
  replay that entrance on reused controls. Respect reduced-motion preferences.

Six observer regressions cover ten newly inserted posts sharing one frame,
replacement-row repair without losing loading state, ignoring self-generated
updates, repairing a separately removed control, visibility restoration, and
cancellation on invalidation. Before the observer change, four of the first
five cases failed; the invalidation case already passed. The separate-removal
case was added to guard the new self-mutation filter.

## Loading indicator jitter

### Findings

Every `setButtonState(button, 'loading', progress)` assigned `innerHTML`,
recreating the SVG and restarting its CSS animation at zero. Download and
synthesis progress can emit repeatedly, leaving the spinner visibly stuck or
jittering. Playback also recreated the progress ring whenever a progress jump
was at least 0.02, defeating its CSS transition. Row replacement could briefly
restore an idle speaker before the engine repainted loading.

### Change and checks

Keep the loading SVG while the state remains loading. Update the existing
playback ring's dash array for progress changes of any size. Preserve the same
button, listeners, and state across row migration and replacement. Explicitly
rotate the loading SVG around its view-box center.

Four DOM regressions failed before the source change and passed afterward:
repeated loading updates retain the SVG, large playback-progress changes retain
the ring, late-header migration retains loading, and header replacement
reattaches the same loading button.

### Browser comparison

Used BetterWright in a separate `ttsx-ui-check` profile with a local HTML
fixture. Bundled the baseline and current speaker modules with their respective
real stylesheets using esbuild. No installed extension reload, user X tab
mutation, model download, or live speech playback was performed.

Thirty loading updates, each followed by an animation frame and a 50 ms timer:

| Observation | Baseline | Updated |
| --- | ---: | ---: |
| Distinct loading SVGs | 30 | 1 |
| Distinct CSS animation instances | 30 | 1 |
| Last sampled animation time, ms | 0 | 1933.288 |
| Button-center drift, px | 0 | 0 |
| Same button after header replacement | no | yes |
| Same loading SVG after header replacement | no | yes |
| State after header replacement | idle | loading |

The updated animation continues through repeated loading updates. Retained
DOM identity and state were checked after replacement; this experiment did
not measure animation phase across a real X rerender. A browser screenshot
was captured and inspected. A separate reduced-motion check returned
`animation-name: none` for the control's entrance.

The generated fixture builder, browser probe, and raw result are under ignored
`.output/research/`: `build-speaker-ui.mjs`, `check-speaker-ui.js`, and
`speaker-browser-results.json`. The temporary browser session and local server
were closed after inspection.

## Final validation

- Full Vitest suite: 11 files, 136 tests passed.
- `npm run typecheck`: passed.
- `npm run build`: Chrome MV3 build and packaged runtime verification passed.
- `git diff --check`: passed.

The rebuilt unpacked extension is in `.output/chrome-mv3`. Reload TTSForX on
the browser's extensions page, then refresh existing X tabs.
