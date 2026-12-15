import { ui, handlers } from './store.svelte.js';
import { send } from './conn.js';

export const history = { items: [] };   // oldest first; shared by every prompt

// Called with the items reloaded from the history file.
export function setHistory(items) {
  history.items = items;
  if (nav && nav.idx > items.length) nav.idx = items.length;
}
// Set here, not in a component: the reply to init()'s request can come before any prompt mounts.
handlers.history = ({ items }) => setHistory(items);
// Other windows add to the history file too.
window.addEventListener('focus', () => send({ type: 'history' }));

// Every prompt records what it runs, so ↑ in any prompt reaches commands run from the others.
export function record(cmd) {
  const c = cmd.trim();
  if (!c) return;
  send({ type: 'history-add', cmd });
  if (history.items[history.items.length - 1] !== c) history.items.push(c);
  nav = null;
}

// `!!` stands for the last command run, as in bash (`sudo !!`).
// ponytail: also inside quotes, unlike bash; skip quoted ones if that bites.
export const expandBang = (cmd) => (history.items.length ? cmd.replace(/!!/g, () => history.items.at(-1)) : cmd);

// Removes every copy of `cmd` from history, here and in the history file.
export function forget(cmd) {
  history.items = history.items.filter((h) => h !== cmd);
  send({ type: 'history-delete', cmd });
  nav = null;
}

// ↑/↓ through history (dir -1 / +1) in `input`, coming back to what was typed past the newest;
// only one prompt navigates at a time. `own` (oldest first) comes first going up, then the rest of history.
// The text to show, or null at either end.
let nav = null;   // { input, idx, draft }
export function recall(input, dir, own = []) {
  const mine = [...new Set(own.map((c) => c.trim()).reverse())].reverse();
  const items = [...history.items.filter((h) => !mine.includes(h)), ...mine];
  if (nav?.input !== input) nav = { input, idx: items.length, draft: '' };
  const idx = nav.idx + dir;
  if (idx < 0 || idx > items.length) return null;
  if (nav.idx === items.length) nav.draft = input.value;
  nav.idx = idx;
  return idx === items.length ? nav.draft : items[idx];
}

// The command typed exactly comes first (so Enter runs it), then fzf-style: space-separated terms, closest match first (prefix, then word start, then substring,
// then abbreviation; earlier in the command first within each), less recent counting against it,
// then shorter commands first, then newest first.
// Scores one term against a lowercased command; null when it doesn't match. Abbreviations (`gcm` for
// `git commit -m`) match each char right after the previous one or at a word start, must start in the
// first two words and end within a word or so per char; fewer word hops and an earlier start score better.
// All-digit terms only match as substrings.
// ponytail: greedy, prefers the next char over a word start; can miss an alignment, backtrack if it bites.
function termScore(t, l) {
  const wordStart = (k) => k === 0 || !/[a-z0-9]/.test(l[k - 1]);
  const word = (k) => l.slice(0, k).split(/\s+/).length - 1;   // which space-separated word k is in
  let i = l.indexOf(t);
  while (i > 0 && !wordStart(i)) { const n = l.indexOf(t, i + 1); if (n < 0) break; i = n; }   // a word-start one if any
  if (i === 0) return 0;
  if (i > 0) return (wordStart(i) ? 1 : 2) + Math.min(word(i), 9) / 10;
  if (/^\d+$/.test(t)) return null;
  let k = -1, hops = -1, first = -1;
  for (const c of t) {
    if (k >= 0 && l[k + 1] === c) { k++; continue; }
    do k++; while (k < l.length && !(l[k] === c && wordStart(k)));
    if (k >= l.length) return null;
    if (first < 0) first = word(k);
    hops++;
  }
  return first > 1 || word(k) > t.length + 1 ? null : 3 + hops + first;
}
// ponytail: scores the whole history on every call; cache per query if it gets slow on huge histories.
export function matches(q) {
  const items = history.items, terms = q.toLowerCase().split(/\s+/).filter(Boolean), seen = new Set(), found = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const h = items[i], l = h.toLowerCase();
    if (seen.has(h)) continue;
    seen.add(h);
    let score = 0;
    for (const t of terms) { const s = termScore(t, l); if (s == null) { score = null; break; } score += s; }
    // ponytail: fixed log weight (+0.5 per 10x older); tune if recent commands win or lose too often.
    if (h === q.trim()) found.push({ h, score: -Infinity });
    else if (score != null) found.push({ h, score: score + Math.log10(seen.size) / 2 });
  }
  found.sort((a, b) => a.score - b.score || a.h.length - b.h.length);   // stable: ties stay newest first
  return found.slice(0, 100).map((m) => m.h);
}

// The 9 commands Ctrl+; 1-9 run: slot i is the one pinned in settings, else the next most frecent in history
// (each run counts 1 / (1 + runs since / 100), over the last 1000). A bare cd is left out: it runs no terminal.
// ponytail: fixed decay; tune if picks feel stale or jumpy.
export function shortcuts() {
  const pinned = ui.prefs.shortcuts ?? [], score = new Map(), items = history.items.slice(-1000);
  items.forEach((h, i) => { if (!/^cd(\s|$)/.test(h) && !pinned.includes(h)) score.set(h, (score.get(h) ?? 0) + 1 / (1 + (items.length - 1 - i) / 100)); });
  const auto = [...score.keys()].sort((a, b) => score.get(b) - score.get(a));
  return Array.from({ length: 9 }, (_, i) => (pinned[i] ? { cmd: pinned[i], pinned: true } : { cmd: auto.shift() })).filter((s) => s.cmd);
}

// Replaces input[start, end) with `text` as one edit Ctrl+Z can undo (setting .value would clear the undo stack).
// execCommand only edits the focused element; an unfocused input still changes, just not undoably.
let scripted = false;
export function replaceText(input, start, end, text) {
  input.setSelectionRange(start, end);
  scripted = true;
  try {
    if (document.activeElement !== input || !document.execCommand('insertText', false, text)) {
      input.setRangeText(text, start, end, 'end');
      input.dispatchEvent(new Event('input'));
    }
  } finally { scripted = false; }
}

// Suggestions under a prompt while typing; scripted edits, like picks and completions, close them.
export function suggest(e) {
  const input = e.target, q = input.value;
  ui.hsearch = e.isTrusted && !scripted && q.trim() ? { input, q, sel: 0 } : null;
}
export function hideSuggest() { ui.hsearch = null; }

// ↑/↓ move the selection, Enter or Tab (or → at the end of the line) picks; picking closes the list,
// so a second Enter runs the pick (one Enter does when the pick is already what was typed). Shift+Delete removes the selected match from history. True when the key was used.
export function navKey(e) {
  const s = ui.hsearch;
  if (s?.input !== e.target) return false;
  const found = matches(s.q);
  if (!found.length) return false;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    if (found[s.sel] === e.target.value.trim()) { ui.hsearch = null; return false; }   // nothing to pick: let Enter run it
    closeSearch(found[s.sel]); e.preventDefault(); return true;
  }
  if (e.key === 'Delete' && e.shiftKey) { forgetMatch(s.sel); e.preventDefault(); return true; }
  const step = { ArrowUp: 1, ArrowDown: -1 }[e.key];
  if (step) s.sel = Math.max(0, Math.min(found.length - 1, s.sel + step));
  else if (e.key === 'Tab' || (e.key === 'ArrowRight' && e.target.selectionStart === e.target.value.length)) closeSearch(found[s.sel]);
  else return false;
  e.preventDefault();
  return true;
}

// Removes the i-th shown match from history, keeping the selection on the same command.
export function forgetMatch(i) {
  const s = ui.hsearch, found = matches(s.q);
  forget(found[i]);
  ui.hsearch = { ...s, sel: Math.max(0, Math.min(s.sel - (i < s.sel), found.length - 2)) };   // a new object so the list recomputes
}

// Puts `pick` (if any) into the prompt the suggestions belong to and focuses it again.
export function closeSearch(pick) {
  const input = ui.hsearch?.input;
  ui.hsearch = null;
  if (!input) return;
  if (pick != null) replaceText(input, 0, input.value.length, pick);
  input.focus();
}
