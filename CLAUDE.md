# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install                # also rebuilds node-pty for Electron (postinstall); failure is non-fatal
npm start                  # builds ui/, then the Electron app in $HOME (or: npx electron . <dir>)
npm run web                # builds ui/, then browser mode at http://127.0.0.1:7777 (PORT=, HOST= to change)
npm run dev                # vite build --watch (rebuild public/ on change; reload the page)
npm run check              # node assert scripts: docking layout tree (ui/layout.js), path matcher (ui/paths.js)
npm run dist:linux         # / dist:mac — electron-builder output in dist/
npx electron-rebuild -f -o node-pty   # retry the native PTY build
```

The UI is Svelte 5 in `ui/`, built by Vite into `public/` (gitignored build output, served by `resolveAsset`). xterm is bundled from npm. There is no test suite beyond `npm run check` (layout tree + path matcher). `npm run web` is the quickest way to exercise changes.

## Architecture

Shelf is a terminal where the prompt is a text box and each command runs in its own PTY, shown in its own xterm.js pane.

- **`core.js`** — all shell logic, shared by both front-ends. `Session` takes client messages via `handle(msg)` and emits `'message'` events back. Message types in: `hello`, `tab-open`, `tab-close`, `run`, `input`, `resize`, `kill`, `complete`, `stat`, `open`, `settings-set`, `cd`, `tab-active` (the only tab whose git status is polled), `git-files`, `git-log`, `git-show`, `open-pr`. Out: `waiting` (`{id, on}`: the command is blocked reading its terminal — Linux only, `/proc/<pid>/syscall` polled every 150ms per run by `waitingForInput`, or, for processes it can't read such as sudo, the tty's echo being off), `state` (with `git`: branch, last commit, ahead/behind, dirty, `pr` — `{number, url}` from `gh pr view`, looked up when the tab's branch or cwd changes, and again when the last commit has changed since a lookup over 10 minutes old), `started`, `data`, `exit` (with `typed`: keys the command never read, drained from the PTY by the EXIT trap), `completions`, `stat`, `open-pane`, `settings`, `git-files` / `git-log` / `git-show` (on-demand changed files, commit list and one commit's files, for the git pill's popup in `GitPop.svelte`). Each UI tab has its own cwd/env (`stateFor(tab)`, cloned from the base state or the `from` tab); `run`/`complete`/`state` carry `tab`. Also hosts tab completion (bash `compgen`) and static-asset resolution (`resolveAsset`).
  - `stat` / `open` serve file links. `open` takes only an absolute path that exists and never builds shell text from it: the editor template is split into words before `{file}`/`{line}`/`{col}` are filled, GUI editors are spawned with an argv, and a terminal editor comes back as `open-pane` with each word shell-quoted for the UI to run in a new pane.
  - Settings live in `~/.config/shelf/settings.json`, shared by every session: `SETTINGS` lists each one's default and validator, `settings-set` saves and every session gets a `settings` message. A new setting goes in `SETTINGS` (core), `ui.prefs` + `applyPrefs` (`store.svelte.js`) and `Settings.svelte`. Colours come from `ui/themes.js` (CSS vars + xterm palette), not `style.css`.
- **`main.js`** — Electron: one `Session` per window (keyed by `webContents.id`), IPC channel `shelf:send` / `shelf:msg`, UI served via a custom `app://` protocol (no HTTP server). `preload.js` exposes only `window.shelf.{send,onMessage,platform}`; context isolation + sandbox are on.
- **`server.js`** — browser mode: same `Session` over a WebSocket; all tabs share one cwd/env `state`; rejects foreign `Origin`s.
- **`ui/`** — the renderer.
  - `conn.js` picks the Electron bridge (`window.shelf`) or a WebSocket.
  - `store.svelte.js` holds all `$state` (tabs, panes, mode) and the actions; xterm instances live in a plain `terms` Map, never in `$state`.
  - `layout.js` is the pure docking tree (`{pane}` leaves, `{dir, children, sizes}` splits) → rects, neighbors, drop targets.
  - `keys.js` holds the `SHORTCUTS` table; it drives both the capture-phase keydown handler and the help overlay, so add shortcuts there.
  - Panes render as one flat keyed list, absolutely positioned from the tree's rects, so xterm never remounts when the layout changes.
  - Main prompt (`Prompt.svelte`): a look, not a pane. The full-width bottom pane of the tree (or the maximized one), `promptPane(tab)`, renders its own prompt as the main prompt; with none, the main prompt stands alone below the desk (`els.prompt`), where Enter runs in a new pane. Either way it is `ui.mode === 'prompt'` and `promptEl()`.
  - Prompts: every pane has one, always visible. Enter runs in that pane (`submit`; while it runs, the command goes on its waiting list, `pane.queue`, run by `finish`, which pauses it on a failure, `pane.paused`, until `resume`); Ctrl+Enter runs in a new pane, full width at the bottom (so it wears the main prompt), and focuses its prompt (`runCommand`). Dragging a waiting command runs it in a new pane.
  - Focus: keys go to one place, the main prompt or one pane (`ui.mode`: `prompt` / `pane`); the focused pane is the tab's `selected` one, and a running pane's terminal gets every key the app doesn't claim, Esc included (`toProgram` in `keys.js`; its prompt doesn't). `pane.wants` (core's `waiting`, or xterm's alt screen / bracketed paste / mouse modes) moves the keys from a pane's own empty prompt into its terminal until it finishes (`wantsChanged`, setting `autoFocus`). `Ctrl+;` opens a one-key command layer (`ui.layer`).
  - File links: `paths.js` is the pure matcher (one line of text → `{start, end, path, line?, col?}`, checked by `paths.check.js`); `links.js` joins soft-wrapped rows, asks core's `stat` message which paths exist (resolved against `pane.runCwd`, then its git root) and sends `open`. `Ctrl+;` `o` shows link hints (`ui.hints`).
  - Notifications: OSC 9, OSC 777 `notify`, a bell, or a command finishing while not looked at set `pane.notify` (`notify()` in the store), which flags the pane (or its pill) and its tab until the pane is selected, hovered, peeked or restored. In-app only, nothing goes to the OS.
  - Minimizing (`minimize`, Ctrl+Q): the pane leaves the tree for `tab.minimized` (`{id, tree}`, shown as pills in the tab bar for the active tab) and keeps running; hovering a pill, or `Ctrl+;` `m` (`peekKey`), shows the pane itself in a popover (`ui.peek`), refitted to it like any other box; `restore` puts it back in the saved `tree` if the layout hasn't changed since, else docks it like a new one. Closing a running pane or tab asks, then kills (`closePane`, `closeTab`).
  - No per-command special cases, except a bare `cd <dir>` from the standalone main prompt, which just changes the tab's cwd (`Session.cd`); anything fancier, or a failing cd, runs in a new pane.

### State carry-over between commands

Each command runs as `zsh -f -c WRAPPER` when the login shell is zsh, else `bash --noprofile --norc -c WRAPPER`, with the command in `__TP_CMD`. An `EXIT` trap writes `pwd` and the env (dumped as JSON by the Electron binary run with `ELECTRON_RUN_AS_NODE`) to temp files; `applyChanges` then merges only what *that* command changed and only where state hasn't been changed by another command meanwhile — so a slow command finishing late can't undo a later `cd`/`export`. The cwd is tab-wide: every idle pane takes the tab's on each `state`, a running one on `exit` (which carries the tab's cwd, not where the command ended). Aliases, functions and unexported vars are not carried. `__TP_*` vars are internal and filtered out.

### PTY backends

`spawnPty` returns a uniform `{onData,onExit,write,resize,kill}` wrapper over either `node-pty` (optional dependency) or `ptybridge.py` (python3 fallback; resize goes over fd 3). Keep both paths working when changing PTY behavior. In packaged builds, files run by external programs must be resolved via `unpacked()` (`app.asar.unpacked`) and listed in `build.asarUnpack`; new runtime files must also be added to `build.files` in `package.json`.

### Platform note

Shelf only takes Ctrl keys that programs can't receive or barely use (see `keys.js`); everything else must reach the program. Don't add Ctrl+Shift shortcuts.
