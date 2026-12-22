import { tick } from 'svelte';
import { connect, send } from './conn.js';
import * as L from './layout.js';
import { THEMES } from './themes.js';

// xterm instances live outside $state so they are never proxied.
export const terms = new Map();   // pane id -> { term, fit, lastSize }
export const els = { prompt: null, desk: null, gitPop: null };
export const handlers = { completions: null, history: null, stat: null, 'git-files': null, 'git-log': null, 'git-show': null, 'git-diff': null, 'git-key': null };

let paneSeq = 0, tabSeq = 0;
// `selected` is the focused terminal, or the last one focused while the prompt has focus; `recent` is the focus history;
// `minimized` lists { id, tree }: terminals off the desk, oldest first, with the layout from just before each left.
const makeTab = (cwd = '') => ({ id: 't' + (++tabSeq), cwd, tree: null, selected: null, recent: [], maximized: null, minimized: [], lastCreated: null, git: null });

export const ui = $state({
  tabs: [makeTab()],
  active: 't1',
  panes: [],
  mode: 'prompt',          // where keys go: 'prompt' | 'pane' (the selected terminal)
  layer: false,            // the Ctrl+; command layer is open
  help: false,
  home: '',
  connected: true,
  desk: { w: 0, h: 0 },
  drag: null,
  comp: null,
  hsearch: null,           // { input, q } while a history search is open
  hints: null,             // { pane, typed, items } while Ctrl+; o labels links
  find: null,              // { id, step } of the terminal whose search bar is open (a new object on each Ctrl+F)
  runs: null,              // id of the terminal whose history list is open
  queue: null,             // { id, i } while Ctrl+; q selects in a terminal's waiting list (takes the keys)
  gitpop: false,           // the git popup is open from Ctrl+; g and takes the keys
  peek: null,              // { id, left, keys } of the minimized terminal shown in a popover under its pill; `keys`: opened by Ctrl+; m, takes the keys
  menu: null,              // { id, x, y, input } while a terminal's right-click menu is open
  settings: false,         // the settings panel is open
  prefs: { editor: '', theme: 'dark', fontSize: 13, fontFamily: '', cursorStyle: 'block', autoFocus: true, shortcuts: [] },   // core.js's SETTINGS, saved in prefsFile
  prefsFile: '',
  now: Date.now(),
});
setInterval(() => { if (ui.panes.some((p) => p.status === 'running')) ui.now = Date.now(); }, 1000);

export const tabById = (id) => ui.tabs.find((t) => t.id === id);
export const paneById = (id) => ui.panes.find((p) => p.id === id);
export const activeTab = () => tabById(ui.active);
export const selected = () => paneById(activeTab()?.selected);
// The pane wearing the main prompt: the full-width bottom one (or the maximized one); none: the prompt stands alone.
const bottomFull = (t) => t?.pane ?? (t?.dir === 'col' && t.children.at(-1).pane) ?? null;
export const promptPane = (tab = activeTab()) => paneById(tab?.maximized ?? bottomFull(tab?.tree));
const isPromptPane = (p) => !!p && promptPane(tabById(p.tab)) === p;

export const tilde = (d) => (ui.home && d && (d === ui.home || d.startsWith(ui.home + '/')) ? '~' + d.slice(ui.home.length) : d || '');
export const tabTitle = (t) => (tilde(t.cwd) === '~' ? '~' : (t.cwd || '').split('/').filter(Boolean).pop() || '/');
export function fmtDur(ms) {
  if (ms == null) return '';
  if (ms < 1000) return `${ms}ms`;
  const s = ms / 1000;
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)}s`;
  return `${Math.floor(s / 60)}m${String(Math.floor(s % 60)).padStart(2, '0')}s`;
}
// When something happened, git-log style: "just now", "5 minutes ago", "2 days ago".
export function fmtAgo(t) {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 10) return 'just now';
  for (const [n, u] of [[86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']]) {
    if (s >= n) { const v = Math.floor(s / n); return `${v} ${u}${v > 1 ? 's' : ''} ago`; }
  }
}

const box = () => ({ x: L.GAP, y: L.GAP, w: Math.max(0, ui.desk.w - 2 * L.GAP), h: Math.max(0, ui.desk.h - 2 * L.GAP) });
const fullRects = (tab) => L.rects(tab.tree, box()).panes;
export function layoutOf(tab) {
  if (tab?.maximized) return { panes: new Map([[tab.maximized, box()]]), dividers: [] };
  return L.rects(tab?.tree, box());
}

// ------------------------------------------------------------ messages
// --------------------------------------------------------------- settings
const darkOS = matchMedia('(prefers-color-scheme: dark)');
const theme = () => THEMES[ui.prefs.theme === 'system' ? (darkOS.matches ? 'dark' : 'light') : ui.prefs.theme] || THEMES.dark;

// Options for a new or existing xterm from the settings (--mono already includes the font setting).
export const termOptions = () => ({
  theme: theme().term, fontSize: ui.prefs.fontSize, cursorStyle: ui.prefs.cursorStyle,
  fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--mono'),
});

function applyPrefs() {
  const root = document.documentElement.style;
  for (const [k, v] of Object.entries(theme().css)) root.setProperty('--' + k, v);
  if (ui.prefs.fontFamily.trim()) root.setProperty('--font', ui.prefs.fontFamily); else root.removeProperty('--font');
  const opts = termOptions();
  for (const [id, t] of terms) { Object.assign(t.term.options, opts); if (t.view) Object.assign(t.view.options, opts); refit(id); }
}
applyPrefs();
darkOS.addEventListener('change', () => ui.prefs.theme === 'system' && applyPrefs());

export const openSettings = () => { ui.layer = false; ui.settings = true; };
export const closeSettings = () => { ui.settings = false; focusPrompt(); };
export const savePrefs = (patch) => send({ type: 'settings-set', settings: { ...$state.snapshot(ui.prefs), ...patch } });

// Fits a terminal to its box and tells a running program its new size.
export function refit(id) {
  const t = terms.get(id), p = paneById(id);
  if (!t?.term.element?.clientWidth || !t.term.element.clientHeight) return;
  try { t.fit.fit(); } catch { return; }
  t.align?.();
  const { cols, rows } = t.term;
  if (p?.status === 'running' && (cols !== t.lastSize.cols || rows !== t.lastSize.rows)) send({ type: 'resize', id, cols, rows });
  t.lastSize = { cols, rows };
}

export function init() {
  connect({
    onMessage,
    onOpen: () => { ui.connected = true; for (const t of ui.tabs) send({ type: 'tab-open', tab: t.id }); send({ type: 'history' }); },
    onClose: () => {
      ui.connected = false;
      for (const p of ui.panes) if (p.status === 'running') finish(p, null, null, 'disconnected');
    },
  });
}

function onMessage(m) {
  const p = m.id ? paneById(m.id) : null;
  switch (m.type) {
    case 'state':
      ui.home = m.home;
      if (m.tab && tabById(m.tab)) Object.assign(tabById(m.tab), { cwd: m.cwd, git: m.git });
      // The tab's directory is every pane's: idle ones follow it now, running ones when they exit (core sends it then).
      for (const q of ui.panes) if (q.tab === m.tab && q.status !== 'running') q.cwd = m.cwd;
      break;
    case 'started': if (p) p.cwd = p.runCwd = m.cwd; break;
    case 'waiting': if (p) { p.waiting = m.on; wantsChanged(p); } break;
    case 'data':
      if (p && !p.gotOutput) p.gotOutput = true;
      { const t = terms.get(m.id); if (t) { t.buf += m.data; t.term.write(m.data); } }
      break;
    case 'exit': if (p) { if (m.cwd) p.cwd = m.cwd; finish(p, m.code, m.ms, null, m.typed); } break;
    case 'completions': handlers.completions?.(m); break;
    case 'history': handlers.history?.(m); break;
    case 'stat': handlers.stat?.(m); break;
    case 'git-files': case 'git-log': case 'git-show': case 'git-diff': handlers[m.type]?.(m); break;
    case 'settings': ui.prefs = m.settings; ui.prefsFile = m.file; applyPrefs(); break;
    case 'open-pane': if (m.tab === ui.active) runCommand(m.cmd, true); break;
    case 'cd': if (!m.ok && m.tab === ui.active) runCommand(m.cmd, 'prompt'); break;
  }
}

function finish(p, code, ms, reason = null, typed = '') {
  Object.assign(p, { status: code === 0 ? 'ok' : 'err', code, ms: ms ?? Date.now() - p.started, reason });
  if (reason !== 'disconnected') notify(p, code === 0 ? 'done' : `exit ${code}`);
  const t = terms.get(p.id);
  // ponytail: each run's raw output is kept whole for the pane's lifetime, capped at 50 runs; trim data if memory matters.
  p.runs.push({ cmd: p.cmd, cwd: p.runCwd, status: p.status, code, ms: p.ms, started: p.started, reason, data: t?.buf ?? '' });
  if (p.runs.length > 50) { p.runs.shift(); if (p.viewing != null) p.viewing = p.viewing ? p.viewing - 1 : null; }
  if (t) {
    t.term.options.disableStdin = true;
    t.term.options.cursorBlink = false;
    t.term.write('\x1b[?25l');
  }
  p.waiting = p.wants = false;
  // Keys the command never read move into the terminal's own prompt, unless something is typed there already.
  if (typed) tick().then(() => { const i = t?.input; if (i && !i.value) { i.value = typed; i.selectionStart = i.selectionEnd = typed.length; } });
  // Focus follows the terminal into its own prompt.
  if (selected() === p) refocus();
  // Then the next command from its waiting list; a failure (or Ctrl+C) pauses it until resumed.
  if (!p.queue.length || reason === 'disconnected') return;
  if (code !== 0) p.paused = true;
  if (!p.paused) tick().then(() => runInPane(p, p.queue.shift()));
}

// The waiting list: `unqueue` removes entry i, `resume` restarts a paused list.
export function unqueue(p, i) {
  p.queue.splice(i, 1);
  if (!p.queue.length) p.paused = false;
}
// Run waiting entry i now: in its terminal, or in a new one while that is busy.
export function runNow(p, i) {
  if (p.status === 'running') return runBeside(p, i);
  const cmd = p.queue.splice(i, 1)[0];
  p.paused = false;
  if (cmd) return runInPane(p, cmd);
}
// Waiting entry i runs now in a new terminal (docked by `place`, else below the last one); the list goes on.
export function runBeside(p, i, place) {
  const cmd = p.queue[i];
  if (cmd == null) return;
  unqueue(p, i);
  return runCommand(cmd, 'prompt', p.cwd, place);
}
// Ctrl+; q: select in the waiting list with the keys (↑↓, Enter runs now, Delete removes, Esc closes).
export function openQueue(p = selected() ?? promptPane()) { if (p?.queue.length) ui.queue = { id: p.id, i: 0 }; }
export function queueKey(k) {
  const p = paneById(ui.queue.id), n = p?.queue.length ?? 0, i = Math.min(ui.queue.i, n - 1);
  if (k === 'ArrowUp' || k === 'ArrowDown') ui.queue.i = Math.max(0, Math.min(n - 1, i + (k === 'ArrowUp' ? -1 : 1)));
  else if (k === 'Enter') { ui.queue = null; runNow(p, i); }
  else if (k === 'Delete') { unqueue(p, i); ui.queue.i = Math.min(i, n - 2); }
  else if (k === 'Escape') ui.queue = null;
  if (!paneById(ui.queue?.id)?.queue.length) ui.queue = null;
}
export function resume(p = selected() ?? promptPane()) {
  if (!p?.paused) return;
  p.paused = false;
  if (p.status !== 'running' && p.queue.length) runInPane(p, p.queue.shift());
}

// ------------------------------------------------- waiting for input
// `wants`: the command waits for keys (core saw it reading the terminal, or the program switched xterm to the
// alternate screen, bracketed paste or mouse reporting). With the autoFocus setting, a command started from its
// own empty prompt gets the keys when it first wants them and keeps them until it finishes (finish refocuses).
const inOwnPrompt = (p) => { const i = terms.get(p.id)?.input; return !!i && document.activeElement === i && !i.value; };
export function wantsChanged(p) {
  const t = terms.get(p.id);
  const wants = p.status === 'running' && (p.waiting || !!t?.modes?.());
  if (wants === p.wants) return;
  p.wants = wants;
  if (wants && ui.prefs.autoFocus && p.tab === ui.active && inOwnPrompt(p)) focusPane(p.id);
}
const focusOwnPrompt = (p) => (isPromptPane(p) ? focusPrompt() : terms.get(p.id)?.input?.focus());

// ------------------------------------------------------- notifications
// Flags a terminal (OSC 9/777, bell, finished) unless it is the one being looked at; looking at it, or moving the pointer over it, clears the flag.
export function notify(p, text) {
  const looking = ui.peek?.id === p.id || (ui.mode === 'pane' ? selected() === p : ui.mode === 'prompt' && p.tab === ui.active && isPromptPane(p));   // the main prompt is its prompt
  if (document.hasFocus() && looking) return;
  p.notify = text;
}
export const tabNotified = (t) => ui.panes.some((p) => p.tab === t.id && p.notify);
window.addEventListener('focus', () => { const p = ui.mode === 'pane' ? selected() : ui.mode === 'prompt' && promptPane(); if (p) p.notify = null; });

// ---------------------------------------------------------------- focus
// The main prompt: the prompt pane's own prompt, else the one standing alone below the desk.
export const promptEl = () => terms.get(promptPane()?.id)?.input ?? els.prompt;
export function focusPrompt() {
  ui.mode = 'prompt';
  promptEl()?.focus();
}

// Focuses a terminal of the active tab (the selected one by default): a running one's xterm, a finished one's prompt
// (the prompt pane's prompt is the main prompt).
export async function focusPane(id = activeTab()?.selected) {
  if (!id || !paneById(id)) return focusPrompt();
  if (isPromptPane(paneById(id)) && paneById(id).status !== 'running') return focusPrompt();
  select(id);
  ui.mode = 'pane';
  await tick();
  const p = paneById(id), t = terms.get(id);
  const find = ui.find?.id === id && document.querySelector(`[data-pane="${id}"] .find input`);   // an open search keeps the keys
  if (ui.mode === 'pane' && activeTab()?.selected === id) (find || (p?.status === 'running' ? shownTerm(id) : t?.input))?.focus();
}

// After the selected terminal changes or re-renders, keep the keyboard on it (or the prompt if there is none).
const refocus = () => ui.mode === 'pane' && focusPane();

function bottomPane() {
  const rs = [...fullRects(activeTab()).entries()];
  rs.sort(([, a], [, b]) => b.y + b.h - (a.y + a.h) || a.x - b.x);
  return rs[0]?.[0];
}
// A finished prompt pane's prompt is the main prompt itself, so go to the terminal above it instead.
export function focusLast() {
  const tab = activeTab(), id = tab?.selected || bottomPane(), p = paneById(id);
  focusPane(isPromptPane(p) && p.status !== 'running' ? L.neighbor(fullRects(tab), id, 'up', tab.recent) : id);
}
// Main prompt → last terminal; a running terminal → its own prompt; a pane's prompt → main prompt.
export function toggleFocus() {
  if (ui.mode === 'prompt') return focusLast();
  const p = selected();
  if (ui.mode === 'pane' && p?.status === 'running' && document.activeElement === shownTerm(p.id)?.textarea) return focusOwnPrompt(p);
  focusPrompt();
}

export function focusDir(dir) {
  const tab = activeTab(), p = selected(), t = p && terms.get(p.id);
  const next = tab?.selected && L.neighbor(fullRects(tab), tab.selected, dir, tab.recent);
  // A running terminal's own prompt sits below it; ↓ goes there only when no terminal is below.
  if (ui.mode === 'pane' && p?.status === 'running' && t?.input) {
    const inInput = document.activeElement === t.input;
    if (dir === 'down' && !inInput && !next) return t.input.focus();
    if (dir === 'up' && inInput) return focusPane(p.id);
  }
  if (next) focusPane(next);
  else if (dir === 'down') focusPrompt();
}

export function focusPrevious() {
  const tab = activeTab(), live = L.leaves(tab?.tree);
  const cur = ui.mode === 'pane' ? tab.selected : null;
  const prev = tab?.recent.filter((id) => id !== cur && live.includes(id)).pop();
  if (prev) focusPane(prev);
}

// ---------------------------------------------------------------- panes
function insertInto(tab, id) {
  tab.tree = L.insert(tab.tree, tab.lastCreated, id, 'bottom');
  tab.lastCreated = id;
  setSelected(tab, id);
  tab.maximized = null;
}

function detach(p) {
  const tab = tabById(p.tab);
  if (!tab || !L.leaves(tab.tree).includes(p.id)) return;
  if (ui.runs === p.id) ui.runs = null;   // its history list would keep the arrow keys
  if (tab.selected === p.id) {
    const map = fullRects(tab);
    tab.selected = ['down', 'up', 'right', 'left'].map((d) => L.neighbor(map, p.id, d, tab.recent)).find(Boolean) ?? null;
    if (tab.maximized === p.id) tab.maximized = tab.selected;
    if (tab.id === ui.active) refocus();
  }
  tab.recent = tab.recent.filter((id) => id !== p.id);
  tab.tree = L.remove(tab.tree, p.id);
  if (tab.maximized === p.id) tab.maximized = null;
}

function start(id, cwd) {
  const p = paneById(id), t = terms.get(id);
  if (!p || !t) return;
  try { t.fit.fit(); } catch {}
  Object.assign(p, { status: 'running', started: Date.now(), gotOutput: false, code: null, ms: null, reason: null, viewing: null, waiting: false, wants: false, moved: document.activeElement !== t.input });
  t.buf = '';
  if (ui.runs === id) ui.runs = null;
  ui.now = Date.now();
  t.term.options.disableStdin = false;
  t.term.options.cursorBlink = true;
  t.term.write('\x1b[?25h');
  const { cols, rows } = t.term;
  t.lastSize = { cols, rows };
  send({ type: 'run', id, tab: p.tab, cmd: p.cmd, cols, rows, cwd });
  // Started from its own prompt (Enter there), the keys stay in the prompt; autoFocus moves them in when it wants input.
  if (selected() === p && document.activeElement !== t.input) refocus();
}

const CD = /^cd(?:\s+([^\s'"`$\\;&|<>(){}*?[\]!#]+))?$/;

// Runs a command in a new terminal (Ctrl+Enter in a prompt, terminal editors): docked by `place(id)`, else full width
// at the bottom, so it wears the main prompt. focus: true focuses it, 'prompt' focuses its prompt (the keys move
// into it when it reads input).
export async function runCommand(cmd, focus = false, cwd = activeTab()?.cwd, place) {
  const tab = activeTab();
  const id = addPane(tab, cmd, cwd);
  if (place) place(id);
  else {
    tab.tree = L.insert(tab.tree, null, id, 'bottom');
    tab.lastCreated = id;
    setSelected(tab, id);
    tab.maximized = null;
  }
  if (focus === 'prompt') { select(id); ui.mode = isPromptPane(paneById(id)) ? 'prompt' : 'pane'; }
  await tick();
  if (focus === 'prompt') terms.get(id)?.input?.focus();   // before start, so it keeps the keys
  start(id, cwd);
  if (focus === true) focusPane(id);
}

// Enter in a prompt: run in that terminal, or wait for its command to finish.
export function submit(p, cmd) {
  if (!p || !cmd.trim()) return;
  // Focus left this prompt (within the app) since the command started: a new command, so a new terminal (as Ctrl+Enter).
  if (p.status === 'running' && p.moved) return runCommand(cmd.trim(), 'prompt', p.cwd);
  if (p.status === 'running') p.queue.push(cmd.trim());
  else runInPane(p, cmd);
}
// Enter in the main prompt: in the prompt pane; with none, in a new one, where a bare `cd` only changes the tab's
// directory (core answers `cd`; a failing one runs for real).
export function submitMain(cmd) {
  const p = promptPane(), cd = !p && cmd.match(CD);
  if (p) submit(p, cmd);
  else if (cd) send({ type: 'cd', tab: ui.active, path: cd[1] ?? '', cmd });
  else runCommand(cmd, 'prompt');
}

function addPane(tab, cmd, cwd) {
  const id = 'p' + (++paneSeq);
  ui.panes.push({ id, tab: tab.id, cmd, cmds: cmd ? [cmd] : [], runs: [], viewing: null, cwd, runCwd: cwd, status: 'running', notify: null, started: Date.now(), gotOutput: false, code: null, ms: null, reason: null, queue: [], paused: false, waiting: false, wants: false, moved: false });
  return id;
}
// Run the terminal's command again in a new terminal beside it, split along its longer side.
export async function duplicate(p = selected(), cmd = p?.cmd, cwd = p?.runCwd) {
  const tab = activeTab();
  if (!p || !tab) return;
  const r = fullRects(tab).get(p.id);
  const id = addPane(tab, cmd, cwd);
  tab.tree = L.insert(tab.tree, p.id, id, r && r.w > r.h * 2 ? 'right' : 'bottom');
  setSelected(tab, id);
  tab.maximized = null;
  await tick();
  if (ui.mode === 'prompt') focusPrompt();   // before start, so it keeps the keys
  start(id, cwd);
  refocus();
}

function setSelected(tab, id) {
  tab.selected = id;
  tab.recent = [...tab.recent.filter((x) => x !== id), id].slice(-20);
}

export function select(id) {
  const tab = activeTab();
  if (!tab || !id) return;
  setSelected(tab, id);
  paneById(id).notify = null;
  if (tab.maximized) tab.maximized = id;
}

// Takes a terminal off the desk into its tab's pills in the tab bar; its command and waiting list carry on.
export function minimize(p = selected()) {
  if (!p) return;
  const tab = tabById(p.tab);
  tab.minimized.push({ id: p.id, tree: tab.tree });
  detach(p);
}
// Back where it was if the layout hasn't changed since, else docked like a new terminal.
export function restore(m = activeTab()?.minimized.at(-1)) {
  const p = paneById(m?.id), tab = tabById(p?.tab);
  if (!tab) return;
  const same = JSON.stringify(L.remove(m.tree, p.id)) === JSON.stringify(tab.tree);
  tab.minimized = tab.minimized.filter((x) => x.id !== p.id);
  ui.peek = null;
  p.notify = null;
  insertInto(tab, p.id);
  if (same) tab.tree = m.tree;
  focusPane(p.id);
}

// The popover of a minimized terminal: the pane itself, shown over the desk under its pill. Closing waits a moment
// so the pointer can cross from the pill.
let peekTimer;
export const keepPeek = () => clearTimeout(peekTimer);
export const hidePeek = () => { keepPeek(); peekTimer = setTimeout(() => (ui.peek = null), 200); };
export function peek(id = activeTab()?.minimized.at(-1)?.id, keys = !!ui.peek?.keys) {
  keepPeek();
  const pill = document.querySelector(`[data-pill="${id}"]`);
  if (pill) paneById(id).notify = null;
  if (pill && ui.peek?.id !== id) ui.peek = { id, keys, left: pill.getBoundingClientRect().left - els.desk.getBoundingClientRect().left };
  else if (pill) ui.peek.keys = keys;
}
export function peekKey(k) {
  const ms = activeTab().minimized, i = ms.findIndex((m) => m.id === ui.peek.id), { id } = ui.peek;
  if (k === 'ArrowLeft' || k === 'ArrowRight') peek(ms[i + (k === 'ArrowLeft' ? -1 : 1)]?.id ?? id);
  else if (k === 'ArrowUp' || k === 'ArrowDown') shownTerm(id)?.scrollLines(k === 'ArrowUp' ? -3 : 3);
  else if (k === 'Enter') restore(ms[i]);
  else if (k === 'Escape') ui.peek = null;
  else if (k === 'Delete') {
    const next = ms[i + 1] ?? ms[i - 1];
    closePane(paneById(id));
    if (next && !paneById(id)) tick().then(() => peek(next.id, true));
  }
}

// Removes a terminal for good, asking first if its command is still running.
export function closePane(p = selected()) {
  if (!p) return;
  const el = document.activeElement;
  if (p.status === 'running' && !confirm(`Still running: ${p.cmd}\nClose the terminal and kill it?`)) return el?.focus();
  destroy(p);
}

function destroy(p) {
  if (p.status === 'running') send({ type: 'kill', id: p.id });
  detach(p);
  const tab = tabById(p.tab);
  tab.minimized = tab.minimized.filter((m) => m.id !== p.id);
  if (ui.peek?.id === p.id) ui.peek = null;
  terms.get(p.id)?.term.dispose();
  terms.delete(p.id);
  ui.panes.splice(ui.panes.indexOf(p), 1);
}

export function kill(p = selected()) { if (p?.status === 'running') send({ type: 'kill', id: p.id }); }

// Pastes clipboard text into a running terminal (bracketed if the program asked); with no text
// (say, an image) it sends a plain ^V so the program can read the clipboard itself. With an `input`, types it there.
export function paste(p = selected(), input = null) {
  const t = terms.get(p?.id);
  Promise.resolve(navigator.clipboard?.readText()).catch(() => '').then((text) => {
    if (input) return insertText(input, text);
    if (!t || p.status !== 'running') return;
    if (text) t.term.paste(text);
    else send({ type: 'input', id: p.id, data: '\x16' });
  });
}

// Runs the command on screen again: the pane's own, or the earlier run being viewed
// (beside it, if the pane's own command is still running).
export function rerun(p = selected()) {
  const t = p && terms.get(p.id);
  if (!t) return;
  const old = p.viewing != null && p.runs[p.viewing];
  if (old && p.status === 'running') return duplicate(p, old.cmd, old.cwd);
  if (p.status === 'running') send({ type: 'kill', id: p.id });
  if (old && old.cmd !== p.cmd) { p.cmd = old.cmd; p.cmds.push(p.cmd); }
  t.term.reset();
  start(p.id, old ? old.cwd : p.runCwd);
}

// Run another command in a finished terminal, replacing its output, where the last one ended.
export async function runInPane(p, cmd) {
  const t = p && terms.get(p.id);
  if (!t || p.status === 'running' || !cmd.trim()) return;
  p.cmd = cmd.trim();
  p.cmds.push(p.cmd);
  t.term.reset();
  start(p.id, p.cwd);
}

// Show an earlier run of a terminal over its own (index into p.runs), or null for its own output.
// A finished terminal's own output is its last run.
export function viewRun(p, i) {
  if (!p || (i != null && !p.runs[i])) return;
  p.viewing = i === p.runs.length - 1 && p.status !== 'running' ? null : i;
  if (selected() === p) refocus();   // the terminal that had the keys may be gone or hidden
}
// Move through the selected terminal's runs: -1 older, +1 newer (p.runs.length is the running command's live terminal).
export function stepRun(d, p = selected()) {
  if (!p?.runs.length) return;
  const last = p.status === 'running' ? p.runs.length : p.runs.length - 1;
  const i = Math.max(0, Math.min(last, (p.viewing ?? last) + d));
  viewRun(p, i === p.runs.length ? null : i);
}
export function openRuns(p = selected()) { if (p?.runs.length) ui.runs = p.id; }

export function toggleMax() {
  const tab = activeTab();
  if (!tab?.selected) return;
  tab.maximized = tab.maximized ? null : tab.selected;
}

export function swapDir(dir) {
  const tab = activeTab();
  const other = tab?.selected && L.neighbor(fullRects(tab), tab.selected, dir);
  if (other) tab.tree = L.swap(tab.tree, tab.selected, other);
}

export function rotate() {
  const tab = activeTab();
  if (tab?.selected && !tab.maximized) tab.tree = L.rotate(tab.tree, tab.selected);
}

export function nudge(side) {
  const tab = activeTab();
  if (tab?.selected && !tab.maximized) tab.tree = L.nudge(tab.tree, tab.selected, side);
}

export function equalize() { const tab = activeTab(); if (tab) tab.tree = L.equalize(tab.tree); }

// The terminal on screen in a pane: a past run's view, else its own.
export const shownTerm = (id) => { const t = terms.get(id); return paneById(id)?.viewing != null && t?.view || t?.term; };
const selTerm = () => shownTerm(selected()?.id);
export const hasSelection = (id = selected()?.id) => !!shownTerm(id)?.hasSelection();
export const writeClipboard = (text) => navigator.clipboard?.writeText(text).catch(() => {});
export function copySelection(id = selected()?.id) {
  const t = shownTerm(id), text = t?.getSelection().replace(/\s+$/, '');
  if (text) writeClipboard(text);
  t?.clearSelection();
}
// Search (Ctrl+F): the bar lives in Pane.svelte; each xterm has a SearchAddon (`search`, `viewSearch` for a past run's view).
// `step` (F3: 1, Shift+F3: -1) also moves to the next / previous match.
export function openFind(p = selected(), step = 0) { if (p) { ui.layer = false; ui.find = { id: p.id, step }; } }
export function closeFind() {
  const t = ui.find && terms.get(ui.find.id);
  for (const s of [t?.search, t?.viewSearch]) s?.clearDecorations();
  for (const x of [t?.term, t?.view]) x?.clearSelection();
  ui.find = null;
  focusPane();
}
export const findDecorations = () => {
  const { term, css } = theme();
  return { matchBorder: css.muted, matchOverviewRuler: css.muted, activeMatchBackground: term.selectionBackground, activeMatchBorder: term.cursor, activeMatchColorOverviewRuler: term.cursor };
};
export function selectAll(id = selected()?.id) { shownTerm(id)?.selectAll(); }
export function scroll(how, id) {
  const t = id ? shownTerm(id) : selTerm();
  if (!t) return;
  if (how === 'top') t.scrollToTop();
  else if (how === 'bottom') t.scrollToBottom();
  else t.scrollPages(how);
}

// ----------------------------------------------------------------- tabs
export function newTab(activate = true) {
  const from = activeTab();
  const t = makeTab(from?.cwd);
  ui.tabs.push(t);
  send({ type: 'tab-open', tab: t.id, from: from?.id });
  if (activate) { ui.active = t.id; refocus(); }
  return tabById(t.id);
}

export const newWindow = () => send({ type: 'new-window', cwd: activeTab()?.cwd });

export function gotoTab(i) {
  const t = ui.tabs[i];
  if (!t) return;
  ui.active = t.id;
  refocus();
}
const activeIndex = () => ui.tabs.findIndex((t) => t.id === ui.active);
export function shiftTab(d) { gotoTab((activeIndex() + d + ui.tabs.length) % ui.tabs.length); }

export function closeTab(id = ui.active) {
  const tab = tabById(id);
  if (!tab) return;
  const panes = ui.panes.filter((p) => p.tab === id), n = panes.filter((p) => p.status === 'running').length;
  if (n && !confirm(`${n} command${n > 1 ? 's are' : ' is'} still running in this tab.\nClose it and kill ${n > 1 ? 'them' : 'it'}?`)) return refocus();
  panes.forEach(destroy);
  if (ui.tabs.length === 1) newTab();
  const i = ui.tabs.indexOf(tab);
  ui.tabs.splice(i, 1);
  send({ type: 'tab-close', tab: id });
  if (ui.active === id) { ui.active = ui.tabs[Math.max(0, i - 1)].id; refocus(); }
}

export const tabEmpty = () => !ui.panes.some((p) => p.tab === ui.active);   // minimized ones count
export function closeTabOrWindow() { ui.tabs.length === 1 ? window.close() : closeTab(); }

export function moveToTab(p, tabId) {
  const dest = tabById(tabId);
  if (!p || !dest || p.tab === tabId) return;
  detach(p);
  p.tab = tabId;
  insertInto(dest, p.id);
}

export function moveToIndex(i, p = selected()) {
  if (!p || i < 0) return;
  const dest = ui.tabs[i] || newTab(false);
  moveToTab(p, dest.id);
}
export const moveBy = (d) => moveToIndex(activeIndex() + d);

// ---------------------------------------------------------------- mouse
function dock(p, target, side) {
  const tab = activeTab();
  if (!p || target === p.id) return;
  tab.tree = L.insert(L.remove(tab.tree, p.id), target, p.id, side);
  setSelected(tab, p.id);
}

// Drags a terminal by its header, or, with `qi`, entry qi of its waiting list, which then runs in a new terminal
// where it is dropped.
export function startDrag(e, id, qi) {
  if (e.button !== 0 || activeTab().maximized) return;
  e.preventDefault();
  const sx = e.clientX, sy = e.clientY, cmd = qi == null ? null : paneById(id)?.queue[qi];
  let on = false;
  const move = (ev) => {
    if (!on && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
    on = true;
    const base = { id, x: ev.clientX, y: ev.clientY, label: cmd ?? paneById(id)?.cmd };
    const tabEl = cmd == null && document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-tab]');
    if (tabEl) { ui.drag = { ...base, tab: tabEl.dataset.tab }; return; }
    const d = els.desk.getBoundingClientRect();
    ui.drag = { ...base, drop: L.dropTarget(fullRects(activeTab()), box(), ev.clientX - d.left, ev.clientY - d.top, cmd == null ? id : null) };
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    const dr = ui.drag, p = paneById(id);
    ui.drag = null;
    if (!dr || !p) return;
    if (cmd != null) {
      const i = p.queue.indexOf(cmd);   // finish may have moved it along meanwhile
      if (i < 0 || !dr.drop) return;
      return runBeside(p, i, (nid) => dock(paneById(nid), dr.drop.target, dr.drop.side));
    }
    if (dr.tab) moveToTab(p, dr.tab);
    else if (dr.drop) dock(p, dr.drop.target, dr.drop.side);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, { once: true });
}

export function insertText(el, text) {
  if (!el || !text) return;
  el.focus();
  document.execCommand('insertText', false, text);
}

// The selection in a pane's terminal, else in any terminal.
export function termSelection(id) {
  const own = shownTerm(id);
  if (own?.hasSelection()) return own.getSelection();
  for (const t of terms.values()) for (const x of [t.term, t.view]) if (x?.hasSelection()) return x.getSelection();
  return '';
}

// Text dropped on a prompt is typed into it; on a running terminal it is pasted to the program.
export function dropText(text, target) {
  if (!text || !target) return;
  if (target.closest('#prompt')) return insertText(target.closest('#prompt').querySelector('textarea'), text);
  const id = target.closest('[data-pane]')?.dataset.pane, p = paneById(id), t = terms.get(id);
  if (!p || !t) return;
  if (p.status !== 'running' || target.closest('.pane-prompt')) return insertText(t.input, text);
  focusPane(id);
  t.term.paste(text);
}

export function startTextDrag(e, term, text) {
  e.preventDefault();
  e.stopPropagation();
  const sx = e.clientX, sy = e.clientY;
  let on = false;
  const move = (ev) => {
    if (!on && Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 5) return;
    on = true;
    ui.drag = { x: ev.clientX, y: ev.clientY, label: text };
  };
  const up = (ev) => {
    window.removeEventListener('pointermove', move);
    ui.drag = null;
    if (on) dropText(text, document.elementFromPoint(ev.clientX, ev.clientY));
    else term.clearSelection();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up, { once: true });
}

// Reorders live: the tab goes after every other tab whose middle is left of the pointer.
export function startTabDrag(e, id) {
  if (e.button !== 0) return;
  const sx = e.clientX;
  let on = false;
  const move = (ev) => {
    if (!on && Math.abs(ev.clientX - sx) < 5) return;
    on = true;
    const others = [...document.querySelectorAll('#tabs [data-tab]')].filter((el) => el.dataset.tab !== id);
    const to = others.filter((el) => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 < ev.clientX; }).length;
    const from = ui.tabs.findIndex((t) => t.id === id);
    if (to !== from) ui.tabs.splice(to, 0, ...ui.tabs.splice(from, 1));
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
}

export function startResize(e, d) {
  if (e.button !== 0) return;
  e.preventDefault();
  const tab = activeTab();
  const from = $state.snapshot(tab.tree);
  const pos = (ev) => (d.dir === 'row' ? ev.clientX : ev.clientY);
  const s0 = pos(e);
  const move = (ev) => { tab.tree = L.resizeAt(from, d.path, d.i, (pos(ev) - s0) / d.total); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
}
