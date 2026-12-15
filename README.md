<p align="center"><img src="build/icon.svg" width="96" alt=""></p>

# Shelf

**Every command gets its own terminal. Put them on a shelf.**

You type into a text box under a terminal. `Enter` runs the command there;
`Ctrl+Enter` pops it into its own real terminal pane, so your build, tests,
dev server and `git log` stop shouting over each other. No `&`, no `tmux`, no "wait, which window was that in?". vim, htop
and Claude Code feel right at home.

```bash
npm install && npm start
```

## Tricks no other terminal knows

- 🧱 **One pane per command.** Run three things, get three panes. Scroll,
  copy, maximize or kill one and the others don't notice.
- ⏳ **Type ahead.** Every pane keeps its prompt, even while busy: `Enter`
  queues the next command, and it runs when the current one finishes. 
  Drag a waiting command out to run it right away.
- ✍️ **The prompt is a real text box.** Mouse, multi-line, undo. History
  suggestions as you type: `gcm` finds `git commit -m …`. History and
  aliases are shared with zsh.
- ⌨️ **Keys go where they're wanted.** When a command waits for input (a
  password, a y/N, a REPL, vim), the keys move into it, and come back to the
  prompt when it's done.
- 🔗 **Click a path, land on the line.** `app.ts:42:7`, Python tracebacks,
  Node stacks, Rust, Go, pytest, `grep -n`… `Ctrl+click` opens your editor
  right there. `Ctrl+;` `o` labels every link if you'd rather not touch the
  mouse.
- 🌿 **Git in the prompt.** Branch, ahead/behind, dirty, and the PR number. Hover
  for changed files, unpushed commits and diffs.
- 🖱️ **Drag and drop.** Output into a prompt, panes
  onto edges, other panes or tabs.
- 🧩 **Keyboard-driven tiling.** `Ctrl+;` then arrows to swap, `r` to
  rotate, `d` to duplicate, `1`–`9` for your favourite commands.

## Install

Node 18+ on macOS or Linux, plus `python3`.

```bash
npm install
npm start                  # opens in ~
npx electron . ~/code      # or anywhere
npm run dist:mac           # .dmg + .zip
npm run dist:linux         # .AppImage + .deb + pacman
npm run web                # browser mode at http://127.0.0.1:7777
```

No C++ toolchain for `node-pty`? Shelf falls back to a Python PTY bridge
that works just as well. Retry later with
`npx electron-rebuild -f -o node-pty`.

## Under the hood

Each command is its own process (zsh or bash) in its own PTY. After each one,
Shelf saves the working directory and exported env and carries forward only
what that command changed. Shell functions and unexported vars don't come
along. `core.js` is the shell side, `main.js` the Electron app, `server.js`
browser mode, `ui/` the Svelte front end.

The desktop app has no open port and no Node in the page. Browser mode listens
on 127.0.0.1 only and rejects other origins. It's still a shell with your
permissions, so be nice to it.
