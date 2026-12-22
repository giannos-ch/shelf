import * as S from './store.svelte.js';
import { closeSearch, replaceText, shortcuts, record } from './history.js';
import { platform } from './conn.js';
import { showHints, hintKey } from './links.js';

const { ui } = S;
const DIR = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const SIDE = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom' };
const arrows = (mod) => Object.keys(DIR).map((k) => mod + k);
const arrowOf = (k) => k.split('+').pop();
const digits = (mod) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => mod + 'Digit' + n);
const digitOf = (k) => +k.slice(-1);
const running = () => S.selected()?.status === 'running';
// Keys go to the program: a running terminal is focused, not its own prompt (which stays visible while it runs).
const inPanePrompt = () => { const i = S.terms.get(S.selected()?.id)?.input; return !!i && document.activeElement === i; };
const toProgram = () => ui.mode === 'pane' && running() && !inPanePrompt();
const closeLists = () => (ui.comp ? (ui.comp = null) : closeSearch());
// A text input's own selection wins over the terminal's. Not xterm's helper textarea: on Linux it holds
// a copy of the terminal's selection (for middle-click paste), selected.
const inputSelection = () => {
  const el = document.activeElement;
  return !el?.classList.contains('xterm-helper-textarea') && el?.selectionStart < el?.selectionEnd;
};

// Esc in a terminal's prompt: close completions or suggestions, then clear the text, then back to the main prompt.
function escPanePrompt() {
  const input = S.terms.get(S.selected()?.id)?.input;
  if (ui.comp || ui.hsearch) closeLists();
  else if (input?.value) replaceText(input, 0, input.value.length, '');
  else S.focusPrompt();
}

// The text box keys go to: the main prompt, or a finished terminal's own prompt.
const promptInput = () => (ui.mode === 'prompt' ? S.promptEl() : toProgram() ? null : S.terms.get(S.selected()?.id)?.input);
// Shift+←/→ select in a prompt's text, and move to the next terminal from its start / end (always in a running terminal).
const atEdge = (k) => {
  const el = promptInput(), at = { ArrowLeft: 0, ArrowRight: el?.value.length }[arrowOf(k)];
  return !el || at == null || (el.selectionStart === at && el.selectionEnd === at);
};
// Ctrl+D in a prompt: delete the character under the cursor (before it at the end of the text); with no text, close the terminal
// (in the main prompt of a tab with none: close the tab, or the window if it is the last one).
function deleteOrClose() {
  const el = promptInput();
  if (!el?.value) return ui.mode === 'prompt' && S.tabEmpty() ? S.closeTabOrWindow() : S.closePane();
  const { selectionStart: a, selectionEnd: b } = el;
  if (a < b) replaceText(el, a, b, '');
  else if (a < el.value.length) replaceText(el, a, a + 1, '');
  else replaceText(el, a - 1, a, '');
}
// Ctrl+; 1-9: run shortcut i like Enter in the focused prompt: in the focused terminal, else from the main prompt (queued if busy).
function runShortcut(i) {
  const cmd = shortcuts()[i]?.cmd, p = S.selected();
  if (!cmd) return;
  record(cmd);
  if (ui.mode === 'pane' && p) S.submit(p, cmd);
  else S.submitMain(cmd);
}
// Ctrl+K / Ctrl+U in a prompt: cut from the cursor to the end / start of its line, onto the clipboard.
function cutLine(k) {
  const el = promptInput(), v = el?.value ?? '', a = el?.selectionStart;
  if (!v) return;
  const nl = v.indexOf('\n', a);
  const [from, to] = k === 'Ctrl+KeyK' ? [a, nl < 0 ? v.length : nl] : [a && v.lastIndexOf('\n', a - 1) + 1, a];
  if (from >= to) return;
  navigator.clipboard?.writeText(v.slice(from, to)).catch(() => {});
  replaceText(el, from, to, '');
}

// Keys are physical (e.code), so shortcuts work whatever the keyboard layout. Contexts: `any`, `prompt` (main
// prompt focused), `pane` (a terminal focused), `layer` (the key after Ctrl+;).
// `when` narrows an entry further. Entries without `run` are handled where they occur and listed for help only.
// Only take Ctrl keys programs can't receive or barely use: everything else must reach the program.
export const SHORTCUTS = [
  { ctx: 'any', label: 'Ctrl+`', keys: ['Ctrl+Backquote'], desc: 'Terminal → its prompt → main prompt; from the main prompt, the last terminal', run: S.toggleFocus },
  { ctx: 'any', label: 'Ctrl+Tab', keys: ['Ctrl+Tab'], desc: 'Focus the previously focused terminal', run: S.focusPrevious },
  { ctx: 'any', label: 'Ctrl+M', keys: ['Ctrl+KeyM'], desc: 'Maximize / restore', run: S.toggleMax },
  { ctx: 'any', label: 'Ctrl+Q', keys: ['Ctrl+KeyQ'], desc: 'Minimize: the terminal becomes a pill in the tab bar, and its command keeps running', run: () => S.minimize() },
  { ctx: 'any', label: 'Ctrl+.', keys: ['Ctrl+Period'], desc: 'Run again', run: () => S.rerun() },
  { ctx: 'any', label: 'Ctrl+C', keys: ['Ctrl+KeyC'], when: () => S.hasSelection() && !inputSelection(), desc: 'With output selected: copy it (otherwise ^C goes to the program)', run: () => S.copySelection() },
  { ctx: 'any', label: 'Shift+PgUp / PgDn', keys: ['Shift+PageUp', 'Shift+PageDown'], desc: 'Scroll the output a page', run: (k) => S.scroll(k === 'Shift+PageUp' ? -1 : 1) },
  { ctx: 'any', label: 'Ctrl+PgUp / PgDn, Ctrl+[ / ]', keys: ['Ctrl+PageUp', 'Ctrl+PageDown', 'Ctrl+BracketLeft', 'Ctrl+BracketRight'], desc: 'Previous / next tab', run: (k) => S.shiftTab(['Ctrl+PageUp', 'Ctrl+BracketLeft'].includes(k) ? -1 : 1) },
  { ctx: 'any', label: 'Ctrl+1 … 9', keys: digits('Ctrl+'), desc: 'Go to tab', run: (k) => S.gotoTab(digitOf(k) - 1) },
  { ctx: 'any', label: 'Ctrl+F', keys: ['Ctrl+KeyF'], when: () => !toProgram(), desc: 'Search the terminal’s output (in a running terminal ^F goes to the program: use Ctrl+; f)', run: () => S.openFind() },
  { ctx: 'any', label: 'F3 / Shift+F3', keys: ['F3', 'Shift+F3'], when: () => !toProgram(), desc: 'Search and go to the next / previous match (in a running terminal F3 goes to the program)', run: (k) => S.openFind(undefined, k === 'F3' ? 1 : -1) },
  { ctx: 'any', label: 'Ctrl+;', keys: ['Ctrl+Semicolon'], desc: 'Command layer (see below)', run: () => (ui.layer = true) },
  { ctx: 'any', label: 'F1', keys: ['F1'], desc: 'This help', run: () => (ui.help = true) },
  { ctx: 'any', label: '…', desc: 'Terminal actions apply to the focused terminal, or to the last one while the prompt has focus' },

  { ctx: 'prompt', label: 'Enter', desc: 'Run in the full-width bottom terminal (none: in a new one); while it is busy, add to its waiting list (with history matches shown: pick the selected one). With no text: resume a paused waiting list' },
  { ctx: 'prompt', label: 'Ctrl+Enter', desc: 'Run in a new terminal, full width at the bottom, and focus its prompt' },
  { ctx: 'prompt', label: '…', desc: 'A command waiting for input gets the keys, and gives them back a second after it stops (setting: auto-focus)' },
  { ctx: 'prompt', label: 'Shift+Enter', desc: 'New line' },
  { ctx: 'prompt', label: 'Tab', desc: 'Pick the selected history match (→ at line end too), else complete' },
  { ctx: 'prompt', label: '↑ ↓ (typing)', desc: 'Select among history matches shown while typing' },
  { ctx: 'prompt', label: 'Shift+Delete', desc: 'Remove the selected history match from history (terminal prompts too)' },
  { ctx: 'prompt', label: '↑ ↓', desc: 'History' },
  { ctx: 'prompt', label: 'Shift+↑', keys: ['Shift+ArrowUp'], desc: 'Focus the bottom terminal while it runs, else the last terminal', run: () => (S.promptPane()?.status === 'running' ? S.focusPane(S.promptPane().id) : S.focusLast()) },
  { ctx: 'prompt', label: 'Shift+← →', keys: ['Shift+ArrowLeft', 'Shift+ArrowRight'], when: atEdge, desc: 'Select text; at the start / end of the text: focus the terminal beside the last one', run: (k) => S.focusDir(DIR[arrowOf(k)]) },
  { ctx: 'prompt', label: 'Ctrl+D', keys: ['Ctrl+KeyD'], desc: 'Delete a character; with no text: close the last terminal, asking first if it is running (no terminals, minimized included: close the tab, or the window if it is the last tab)', run: deleteOrClose },
  { ctx: 'prompt', label: 'Ctrl+K / U', keys: ['Ctrl+KeyK', 'Ctrl+KeyU'], desc: 'Cut the text after / before the cursor', run: cutLine },
  { ctx: 'prompt', label: '!!', desc: 'In a command: the last command run (sudo !!)' },
  { ctx: 'prompt', label: 'Esc', keys: ['Escape'], when: () => ui.comp || ui.hsearch, desc: 'Close completions or suggestions', run: closeLists },

  { ctx: 'pane', label: 'Shift+←↑→↓', keys: arrows('Shift+'), when: atEdge, desc: 'Focus the terminal in that direction (↓ in a running one with none below: its prompt; ↑ from that prompt: its output; ← → in a prompt select text until its start / end)', run: (k) => S.focusDir(DIR[arrowOf(k)]) },
  { ctx: 'pane', label: 'Ctrl+V', keys: ['Ctrl+KeyV'], when: toProgram, desc: 'Paste text (with no text on the clipboard, ^V goes to the program)', run: () => S.paste() },
  { ctx: 'pane', label: 'Ctrl+Z', keys: ['Ctrl+KeyZ'], when: toProgram, desc: 'Ignored: commands run without job control, so a suspended one could never resume', run: () => {} },
  { ctx: 'pane', label: 'Shift+Home / End', keys: ['Shift+Home', 'Shift+End'], when: toProgram, desc: 'Scroll to the top / bottom', run: (k) => S.scroll(k === 'Shift+Home' ? 'top' : 'bottom') },
  { ctx: 'pane', label: '…', desc: 'In a running terminal’s output, every other key, Esc included, goes to the program' },
  { ctx: 'pane', label: 'Esc', keys: ['Escape'], when: () => !toProgram(), desc: 'Terminal’s prompt: close completions or suggestions, then clear it, then back to the main prompt', run: escPanePrompt },
  { ctx: 'pane', label: 'Enter', desc: 'Terminal’s prompt: run in that terminal; while it is busy, add to its waiting list (✕ removes one, drag one out to run it in a new terminal). With no text: resume a paused waiting list' },
  { ctx: 'pane', label: 'Ctrl+Enter', desc: 'Terminal’s prompt: run in a new terminal, in that terminal’s directory, and focus its prompt' },
  { ctx: 'pane', label: 'Tab', desc: 'Terminal’s prompt: pick the selected history match, else complete' },
  { ctx: 'pane', label: '↑ ↓', desc: 'Terminal’s prompt: its own commands, then the rest of history' },
  { ctx: 'pane', label: 'Ctrl+K / U', keys: ['Ctrl+KeyK', 'Ctrl+KeyU'], when: () => !toProgram(), desc: 'Terminal’s prompt: cut the text after / before the cursor', run: cutLine },
  { ctx: 'pane', label: 'Ctrl+D', keys: ['Ctrl+KeyD'], when: () => !toProgram(), desc: 'Terminal’s prompt: delete a character; with no text: close the terminal, asking first if it is running', run: deleteOrClose },

  { ctx: 'layer', label: '←↑→↓', keys: arrows(''), hint: 'swap', stay: true, desc: 'Swap with the terminal in that direction (repeatable)', run: (k) => S.swapDir(DIR[k]) },
  { ctx: 'layer', label: 'Shift+←↑→↓', keys: arrows('Shift+'), hint: 'resize', stay: true, desc: 'Move a border of the terminal (repeatable)', run: (k) => S.nudge(SIDE[arrowOf(k)]) },
  { ctx: 'layer', label: 'r', keys: ['KeyR'], hint: 'rotate', stay: true, desc: 'Rotate the terminal and its closest neighbor a quarter turn counter-clockwise (twice: upside down; repeatable)', run: S.rotate },
  { ctx: 'layer', label: 'd', keys: ['KeyD'], hint: 'duplicate', desc: 'Duplicate: run the same command in a new terminal beside it', run: () => S.duplicate() },
  { ctx: 'layer', label: '=', keys: ['Equal'], hint: 'equalize', stay: true, desc: 'Equalize sizes', run: S.equalize },
  { ctx: 'layer', label: 't / w', keys: ['KeyT', 'KeyW'], hint: 'tab new/close', desc: 'New tab (starts in this tab’s directory) / close tab (asks first if commands are running, then kills them)', run: (k) => (k === 'KeyT' ? S.newTab() : S.closeTab()) },
  { ctx: 'layer', label: '1 … 9', keys: digits(''), hint: 'run shortcut', desc: 'Run shortcut N (listed in the layer; pin them in settings) in the focused terminal if it has finished, else from the prompt', run: (k) => runShortcut(digitOf(k) - 1) },
  { ctx: 'layer', label: '[ / ]', keys: ['BracketLeft', 'BracketRight'], hint: 'move to prev/next tab', desc: 'Move the terminal to the previous / next tab (new tab past the end)', run: (k) => S.moveBy(k === 'BracketLeft' ? -1 : 1) },
  { ctx: 'layer', label: 'c', keys: ['KeyC'], hint: 'resume list', desc: 'Resume the terminal’s waiting list, paused when a command failed or was stopped', run: () => S.resume() },
  { ctx: 'layer', label: 'q', keys: ['KeyQ'], hint: 'waiting list', desc: 'Select in the terminal’s waiting list with the keys', run: () => S.openQueue() },
  { ctx: 'layer', label: 'k', keys: ['KeyK'], hint: 'kill', desc: 'Kill the command', run: () => S.kill() },
  { ctx: 'layer', label: 'u', keys: ['KeyU'], hint: 'restore', desc: 'Restore the last minimized terminal', run: () => S.restore() },
  { ctx: 'layer', label: 'm', keys: ['KeyM'], hint: 'minimized', desc: 'Look through the minimized terminals', run: () => S.peek(undefined, true) },
  { ctx: 'layer', label: 'o', keys: ['KeyO'], hint: 'open link', desc: 'Label the file links in the terminal; type a label to open it (Esc cancels)', run: () => showHints() },
  { ctx: 'layer', label: 'f', keys: ['KeyF'], hint: 'find', desc: 'Search the terminal’s output (works in a running terminal too)', run: () => S.openFind() },
  { ctx: 'layer', label: 'h', keys: ['KeyH'], hint: 'history', desc: 'Open the terminal’s history list', run: () => S.openRuns() },
  { ctx: 'layer', label: 'g', keys: ['KeyG'], hint: 'git', desc: 'Open the git popup', run: () => (ui.gitpop = true) },
  { ctx: 'layer', label: 'Home / End', keys: ['Home', 'End'], hint: 'top/bottom', desc: 'Scroll the output to the top / bottom', run: (k) => S.scroll(k === 'Home' ? 'top' : 'bottom') },
  { ctx: 'layer', label: 'a', keys: ['KeyA'], hint: 'select all', desc: 'Select all output (then Ctrl+C copies)', run: () => S.selectAll() },
  ...(platform ? [{ ctx: 'layer', label: 'n', keys: ['KeyN'], hint: 'new window', desc: 'New window', run: S.newWindow }] : []),
  { ctx: 'layer', label: ',', keys: ['Comma'], hint: 'settings', desc: 'Settings: editor, theme, font, cursor, shortcuts', run: S.openSettings },
  { ctx: 'layer', label: '?', keys: ['Shift+Slash'], hint: 'help', desc: 'This help', run: () => (ui.help = true) },
  { ctx: 'layer', label: 'Esc', keys: ['Escape'], hint: 'leave', desc: 'Leave the layer (any other key does too, and is swallowed)', run: () => {} },

  { ctx: 'runs', label: '↑ ↓', keys: ['ArrowUp', 'ArrowDown'], desc: 'Select a newer / older run and show its output', run: (k) => S.stepRun(k === 'ArrowUp' ? 1 : -1) },
  { ctx: 'runs', label: 'Enter / Esc', keys: ['Enter', 'Escape'], desc: 'Close the list, keeping the selected run on screen', run: () => (ui.runs = null) },

  { ctx: 'find', label: 'Enter / Shift+Enter, F3 / Shift+F3', desc: 'Next (older) / previous (newer) match; matches are highlighted as you type' },
  { ctx: 'find', label: 'Alt+C / W / R', desc: 'Toggle case-sensitive / whole word / regex' },
  { ctx: 'find', label: 'Ctrl+C', desc: 'The current match is selected: copy it (with no text selected in the box)' },
  { ctx: 'find', label: 'Esc', desc: 'Close the search and go back to the terminal' },

  { ctx: 'git', label: '↑ ↓', desc: 'Select a row (in a diff: scroll it)' },
  { ctx: 'git', label: '→', desc: 'Open the commit’s or file’s popup beside it' },
  { ctx: 'git', label: 'Enter', desc: 'Same as clicking the row' },
  { ctx: 'git', label: '← / Esc', desc: 'Close the last popup' },

  { ctx: 'peek', label: '← →', desc: 'Show the previous / next minimized terminal' },
  { ctx: 'peek', label: '↑ ↓', desc: 'Scroll its output' },
  { ctx: 'peek', label: 'Enter', desc: 'Restore it (same as clicking it)' },
  { ctx: 'peek', label: 'Delete', desc: 'Close it, asking first if it is running' },
  { ctx: 'peek', label: 'Esc', desc: 'Close the popover' },

  { ctx: 'queue', label: '↑ ↓', desc: 'Select a waiting command' },
  { ctx: 'queue', label: 'Enter', desc: 'Run it now, in a new terminal if this one is busy' },
  { ctx: 'queue', label: 'Delete', desc: 'Remove it from the waiting list' },
  { ctx: 'queue', label: 'Esc', desc: 'Close the selection' },
];

export const keyName = (e) => (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + (e.metaKey ? 'Meta+' : '') + e.code;

const consume = (e) => { e.preventDefault(); e.stopPropagation(); };
const find = (ctx, k) => SHORTCUTS.find((s) => s.run && s.ctx === ctx && s.keys.includes(k) && (!s.when || s.when(k)));

export function onKeydown(e) {
  if (e.isComposing || ['Shift', 'Control', 'Alt', 'AltGraph', 'Meta'].includes(e.key)) return;
  const k = keyName(e);
  if (ui.help) {
    consume(e);
    if (['Escape', 'F1', 'Shift+Slash'].includes(k)) ui.help = false;
    return;
  }
  if (ui.settings) {   // the panel's inputs get every key; Esc closes it
    if (k === 'Escape') { consume(e); S.closeSettings(); }
    return;
  }
  if (ui.menu) {   // any key closes the menu; Esc does only that
    ui.menu = null;
    if (k === 'Escape') { consume(e); return; }
  }
  if (ui.hints) { consume(e); hintKey(e); return; }
  if (ui.gitpop) { consume(e); S.handlers['git-key']?.(k); return; }
  if (ui.peek?.keys) { consume(e); S.peekKey(k); return; }
  if (ui.queue) { consume(e); S.queueKey(k); return; }
  // In the search box only the app-wide shortcuts apply; it handles its own keys (Pane.svelte).
  if (e.target.closest?.('.find')) {
    const sc = k !== 'Ctrl+KeyF' && find('any', k);
    if (sc) { consume(e); sc.run(k); }
    return;
  }
  const rk = ui.runs && find('runs', k);
  if (rk) { consume(e); rk.run(k); return; }
  if (ui.layer) {
    consume(e);
    const sc = find('layer', k);   // unknown keys just close the layer
    ui.layer = !!sc?.stay;
    sc?.run(k);
    return;
  }
  const sc = find(ui.mode, k) || find('any', k);
  if (sc) { consume(e); sc.run(k); }
}
