# Maestro flows

UI flows that drive the app on a booted simulator and capture screenshots, so
a change can be reviewed as rendered pixels rather than inferred from a
stylesheet. Screenshots land in `~/.maestro/tests/<timestamp>/<flow>/takeScreenshot/`.

## Running

Maestro needs a JRE on PATH:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk/libexec/openjdk.jdk/Contents/Home
export PATH="$JAVA_HOME/bin:$HOME/.maestro/bin:$PATH"

# Boot a simulator and install a debug build first:
#   xcrun simctl boot <device-udid> && open -a Simulator
#   npx expo run:ios --device <device-udid>

maestro test .maestro/home.yaml
maestro test .maestro/areas-and-traffic.yaml
```

## Flows

| Flow | Covers |
|---|---|
| `home.yaml` | Home, top to bottom |
| `areas-and-traffic.yaml` | The area grid (which absorbed Vibe Check) and the full traffic list |
| `capture.yaml` | The camera-or-library chooser on posts and stories. **Needs a signed-in session** — both surfaces gate on auth, and as a guest the compose button routes to Profile instead. It asserts that up front so the reason is obvious. |
| `news.yaml` | Gidi News feed and the in-app reader. |

## The floating tab bar lies to Maestro

An element whose bounds are on-screen but *underneath* the floating tab bar
counts as visible. `scrollUntilVisible` stops the moment the card's bottom
edge enters the viewport, `tapOn` hits its centre, the tab bar absorbs the
tap, and the step reports COMPLETED with nothing having navigated. The
screenshot after it shows the same screen you started on.

- For anything reached by scrolling: `scrollUntilVisible` with
  `centerElement: true`.
- For a Home tile that is a sliver above the bar on first paint: a plain
  `- scroll` first, then tap.

This cost two debug cycles before it was obvious; the tell is a "successful"
tap followed by an unchanged screenshot.

## Notes

- Flows start with `launchApp`, but that **foregrounds an already-running app
  without resetting its scroll position**. A Home screenshot that appears to be
  missing its header is usually the previous run's scroll offset, not a bug.
  Run `xcrun simctl terminate booted com.femola.consumerapp` first when the
  starting state matters.
- **Match on `accessibilityLabel`, not on visible text.** A composed row's
  nested `<Text>` is not surfaced in the accessibility tree on its own, so
  `tapOn: "Explore the area"` fails on a row that plainly shows those words.
  Where a label exists it also *overrides* the visible text, which is why the
  traffic link is matched as "See all 2 routes" rather than "All 2 routes".
  When a flow can't find an element, the fix is usually to add the missing
  label to the component — which is a real accessibility improvement, not a
  test workaround.
- Tab routes are siblings, so `- back` does not return to Home from the area
  screen. Tap the tab instead.
- The expo-dev-client sheet appears in two states on a debug build — the
  first-run onboarding ("Continue") and the menu itself ("Reload"). Both
  dismissals are conditional, so the flow also works on a release build where
  neither appears.
- `takeScreenshot` paths must be bare names. Absolute paths are rejected as
  resolving outside the run's output folder.
- Only one iOS simulator runtime is kept installed; each is roughly 8 GB.
- **A playing vibe never settles.** Before each tap Maestro waits for the
  screen to stop changing, and the vibe viewer's progress bar changes it until
  the vibe ends, so `tapOn` by text after opening one lands about 8 seconds
  later, on Home (a vibe lasts 5). Open it and tap its controls by `point`
  with `waitToSettleTimeoutMs: 200` and `retryTapIfNoChange: false`, and never
  put `waitForAnimationToEnd` inside the viewer. The `…` button sits at
  `81%,10%` on an iPhone 17.
