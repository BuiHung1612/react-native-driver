# react-native-driver

Drive a React Native **dev build** from its React fiber tree, over Metro's Hermes inspector. Built for AI agents: every command is one fast call that acts, waits for the app to go idle and prints what changed, so an agent needs few LLM turns instead of screenshot-and-guess loops.

- **Driver** (`rn-driver`): `press`, `type`, `scroll`, `link`, `batch`, ... by visible text or `@ref`. Refuses instead of guessing: not found, ambiguous, covered by a dialog, not touchable, stale ref.
- **Agent map** (`rn-driver map`): a generated markdown file listing the screens you allow and the controls on each, so an agent does not have to explore.
- **Recipes** (`rn-driver recipe`): verified procedures (like test cases) kept in a JSON file: setup, steps, expected text, teardown.

Zero dependencies. No changes to your app. Node >= 20.

> **Status: early (0.1).** Verified on an iOS simulator with React Native 0.88 (new architecture, Hermes). Android and other RN versions are untested. Dev builds only: it needs the React DevTools hook, Metro and the Hermes debugger, so it does nothing on release builds.

## Quick start

```sh
npm i -D react-native-driver            # or: npx react-native-driver ...
npx rn-driver snap                      # route, tappable controls with @refs, visible texts
npx rn-driver press "Add to cart"       # act, wait for idle, print what changed
npx rn-driver batch "link myapp://cart" "press Checkout" "snap"
```

Start Metro and open the dev build first. The Metro port is auto-detected from 8081/8082/8083/19000 (use `--port` and `--app <title>` when several apps are running). With several booted simulators set `DEVICE=<udid>`.

## Commands

| command | what it does |
|---|---|
| `snap [--all] [--full]` | route, controls as `@ref kind "name"`, visible texts |
| `press <text\|@ref>` | call `onPress` / toggle a switch. Text matches exact > starts-with > contains, including mounted off-screen items (scrolled into view first) |
| `type <input> <text>`, `submit <input>` | `onChangeText`, `onSubmitEditing` |
| `scroll <up\|down\|left\|right\|top\|bottom>`, `scroll to <text>` | scroll the largest scroll view |
| `wait <text>` | until the text is on screen |
| `link <url>` | open a deep link (iOS simulator via `simctl`, else `adb`) and print the new screen |
| `routes`, `goto <Route>` | list mounted navigators; navigate by route name (no params) |
| `batch "<step>" ...` | many steps in one call; stops at the first failing step |
| `recipe list`, `recipe <id> k=v ...` | run a recipe from the recipes file |
| `errors`, `anim off\|on`, `eval <js>` | captured JS errors, disable JS animations, run JS in the app |

Refusals exit with code 2 and nothing is pressed. `--force` overrides "covered"; `--real` sends a real touch (iOS simulator, needs [mobilecli](https://github.com/mobile-next/mobilecli) or `MOBILECLI`).

## How it decides a control would receive a touch

Controls are found by their handlers (`onPress`, `onChangeText`, `onValueChange`), then hit-tested: paint order (zIndex, then tree order), opaque or responder views on top, `pointerEvents`/`display: none`, `disabled`, and clipping by ancestor scroll views. This is a heuristic, not the native hit test: rotated views, native-only overlays and some portal setups are not modelled. When it cannot be sure it says so, and `--real` lets the OS decide.

## Recipes

A JSON array (default `docs/agent-recipes.json` or `agent-recipes.json`, searched upward; or `--recipes <file>`). See [`examples/agent-recipes.example.json`](examples/agent-recipes.example.json).

```json
{
  "id": "set-quantity",
  "params": { "qty": 3 },
  "setup": ["link myapp://cart"],
  "steps": ["press Increase quantity *{{qty-1}}", "snap"],
  "teardown": ["?press Remove"],
  "expect": { "has": ["value=\"{{qty}}\""], "hasNot": ["error"] }
}
```

- `{{p}}` substitutes a parameter; `{{p-N}}` integer arithmetic; `step *N` repeats (0-20); a leading `?` makes a step optional.
- `params` are defaults (`null` = required). Values are substituted into the step text only; they cannot add a repeat or change the command.
- `setup` runs first (a failure aborts), `teardown` always runs (failures ignored). `expect` is a string, an array (all present), or `{ has, hasNot }`, checked against the last step's output.
- Recipes run the steps you write, including `eval`. Only run recipe files you trust.

## Agent map

```sh
npx rn-driver map --routes=Home,Shop,Settings            # route names via the navigation state
npx rn-driver map --routes=Home,Shop --scheme=myapp      # deep links parsed from src/navigation/linking.ts
npx rn-driver map ... --verify --allow-mutations         # also run every recipe on a test account
```

The crawl only opens the screens you list and reads them; it never presses anything. `--routes` is required because opening a screen can run mount effects or crash when it needs params. It fails closed (any unreadable screen or app JS error: nothing is written, exit 1). Emails and long digit strings are redacted unless `--no-redact`. Output is deterministic apart from the commit sha. Point agents at the file (for example in `AGENTS.md`/`CLAUDE.md`): "read `docs/agent-map.generated.md` before exploring".

Link mode needs `--scheme` and parses `screens` entries in a React Navigation `linking` config (best effort, regex based); add extras with `--link=Screen=path`. Expo Router and navigators that are not mounted yet are not discovered.

## Recipes from transcripts

`rn-driver traces session.jsonl > recipes.draft.json` drafts recipes from agent transcripts. Drafts are unverified: add ids, params, setup/teardown and a real `expect`.

## System dialogs (permissions, "Open in app?")

System alerts live outside the React tree, so the driver cannot see or tap them, but they do not block it either: `press`/`type` call the app's handlers directly. They block real touches (screenshot-based tools, `--real`) and can hide the UI from a human.

- **Deep links**: `link` hands the URL to the app's own Linking listeners, so the iOS "Open in <app>?" prompt never appears (`--os` goes through `simctl`/`adb` instead, which does show it once per install).
- **Permissions simctl can grant** (photos, location, microphone, contacts, calendar, ...): `rn-driver permissions <bundle id>` before the first launch.
- **Notifications, tracking, camera** cannot be pre-granted on the iOS simulator. Tap the dialog once with any tool that can (for example mobile-mcp), or let the app skip the request in dev builds. On Android use `adb shell pm grant <pkg> <permission>`.

## Safety and limits

- One command at a time per app (a lock file in the temp dir); refs live in a per-user private temp dir.
- Refs (`@N`) only ever grow; after an app reload an old ref is "stale", never a different button.
- If a handler runs and then throws, the result says the state may have changed.
- Async handlers are tracked until they settle.
- `eval`, `goto` and recipes run code or navigate in your app: use them on dev builds and test accounts.

## Releasing

Bump `version` in `package.json`, commit, then `git tag vX.Y.Z && git push --tags`. The Release workflow checks the tag matches `package.json`, runs the tests, publishes to npm with provenance (skipped if that version is already on npm) and creates a GitHub Release. It needs an npm automation token in the repository secret `NPM_TOKEN`.

## Development

```sh
npm test      # node --test: unit tests with a fake fiber tree, no device needed
```

MIT license.
