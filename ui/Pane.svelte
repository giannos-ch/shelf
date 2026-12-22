<script>
  import { Terminal } from '@xterm/xterm';
  import { FitAddon } from '@xterm/addon-fit';
  import { WebLinksAddon } from '@xterm/addon-web-links';
  import { SearchAddon } from '@xterm/addon-search';
  import { tick, untrack } from 'svelte';
  import { send } from './conn.js';
  import { linksAt, openLink } from './links.js';
  import Prompt from './Prompt.svelte';
  import Queue from './Queue.svelte';
  import { ui, insertText, termSelection, startTextDrag, dropText, shownTerm, terms, termOptions, refit, activeTab, tabById, promptPane, select, focusPane, rerun, wantsChanged, viewRun, closePane, minimize, restore, keepPeek, hidePeek, toggleMax, startDrag, tilde, fmtDur, fmtAgo, notify, scroll, openFind, closeFind, findDecorations } from './store.svelte.js';

  let { pane, rect, selected, maximized } = $props();
  let inputEl = $state();
  const peek = $derived(rect?.peek);   // minimized, shown in its pill's popover: a click anywhere restores it
  const stop = (e) => { e.stopPropagation(); e.preventDefault(); };
  const focused = $derived(selected && ui.mode === 'pane');
  $effect(() => { const e = terms.get(pane.id); if (e) e.input = inputEl; });
  $effect(() => { pane.status; terms.get(pane.id)?.align?.(); });

  // The run on screen: the pane itself, or an earlier run picked from its history.
  const shown = $derived(pane.viewing != null ? pane.runs[pane.viewing] : pane);
  const meta = $derived.by(() => {
    const parts = [tilde(shown.cwd)];
    if (shown.status === 'running') parts.push(fmtDur(Math.max(0, ui.now - pane.started)));
    else parts.push(fmtDur(shown.ms));
    return parts.filter(Boolean).join(' · ');
  });
  const runBadge = (r) => r.reason || (r.status === 'err' ? `exit ${r.code}` : '');
  const badge = $derived(runBadge(shown));
  const oneLine = (c) => c.replace(/\n/g, ' ⏎ ');
  const menuOpen = $derived(ui.runs === pane.id);
  // History rows, newest first: i is the run's index, null for a running command (its live terminal).
  const rows = $derived([
    ...(pane.status === 'running' ? [{ r: pane, i: null }] : []),
    ...pane.runs.map((r, i) => ({ r, i })).reverse(),
  ]);
  const onScreen = $derived(pane.viewing ?? (pane.status === 'running' ? null : pane.runs.length - 1));
  function pick(i) { ui.runs = null; viewRun(pane, i); }
  let runsEl = $state();
  $effect(() => { onScreen; runsEl?.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); });

  // Search: the bar searches the run on screen; matches are highlighted and the current one selected.
  let findEl = $state(), fq = $state(''), fres = $state(null), ferr = $state(false);
  const fopt = $state({ caseSensitive: false, wholeWord: false, regex: false });
  const findOpen = $derived(ui.find?.id === pane.id);
  const addon = () => { const t = terms.get(pane.id); return pane.viewing != null && t?.viewSearch || t?.search; };
  function runFind(back = false, incremental = false) {
    const t = terms.get(pane.id), s = addon();
    for (const x of [t?.search, t?.viewSearch]) if (x !== s) x?.clearDecorations();
    ferr = false;
    if (!fq) { s?.clearDecorations(); shownTerm(pane.id)?.clearSelection(); fres = null; return; }
    try {
      if (!s?.[back ? 'findPrevious' : 'findNext'](fq, { ...fopt, incremental, decorations: findDecorations() })) fres = { resultIndex: -1, resultCount: 0 };
    } catch { ferr = true; fres = null; }   // an unfinished regex
  }
  // On each Ctrl+F: take a one-line selection as the query, focus the box.
  $effect(() => {
    if (!findOpen) return;
    ui.find;
    untrack(() => {
      const sel = shownTerm(pane.id)?.getSelection();
      if (sel && !sel.includes('\n') && sel !== fq) { fq = sel; runFind(false, true); }
      else if (ui.find.step) runFind(ui.find.step < 0);
      tick().then(() => { findEl?.focus(); findEl?.select(); });
    });
  });
  $effect(() => { pane.viewing; if (untrack(() => findOpen && fq)) untrack(() => runFind(false, true)); });
  function toggle(k) { fopt[k] = !fopt[k]; runFind(false, true); }
  function findKey(e) {
    const opt = e.altKey && !e.ctrlKey && { KeyC: 'caseSensitive', KeyW: 'wholeWord', KeyR: 'regex' }[e.code];
    if (e.key === 'Enter' || e.key === 'F3') { e.preventDefault(); runFind(e.shiftKey); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
    else if (opt) { e.preventDefault(); toggle(opt); }
    else if (e.ctrlKey && e.code === 'KeyF') { e.preventDefault(); findEl.select(); }
  }

  // xterm's defaults warn (OSC 8 confirm, blank-window trick Electron denies); open directly.
  // In Electron, main.js's setWindowOpenHandler hands the URL to the system browser.
  const openUrl = (uri) => window.open(uri, '_blank', 'noopener');

  // An xterm with links and bottom alignment; `live` is the pane's own terminal, else a read-only view of a past run.
  function makeTerm(node, live) {
    const term = new Terminal({
      ...termOptions(), lineHeight: 1.15, cursorBlink: true, scrollback: 10000,
      macOptionIsMeta: true, allowTransparency: false, allowProposedApi: true,   // proposed: search highlights
      linkHandler: { activate: (e, uri) => openUrl(uri) },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.loadAddon(new WebLinksAddon((e, uri) => openUrl(uri)));
    const search = new SearchAddon();
    term.loadAddon(search);
    search.onDidChangeResults((r) => { if (addon() === search) fres = r; });
    // File paths: underlined if they exist, opened with Ctrl+click (Cmd on macOS); a plain click stays a click.
    term.registerLinkProvider({
      provideLinks: (y, cb) => linksAt(pane, y - 1).then((ls) => cb(ls.length ? ls.map((l) => ({
        range: l.range, text: l.text, decorations: { underline: true, pointerCursor: true },
        activate: (e) => (e.ctrlKey || e.metaKey) && openLink(pane, l),
        hover: () => (node.title = `Ctrl+click to open ${l.label}`),
        leave: () => (node.title = ''),
      })) : undefined), () => cb(undefined)),
    });
    term.open(node);
    term.textarea?.addEventListener('focus', () => {
      select(pane.id);
      ui.mode = 'pane';
      if (pane.status !== 'running') terms.get(pane.id)?.input?.focus();   // a finished terminal types into its own prompt
    });
    // Output shorter than the terminal sits at its bottom: shift the screen down by the unused rows.
    // A running program keeps its cursor row; a full-screen one (alternate buffer) or one with scrollback isn't shifted.
    const align = () => {
      const b = term.buffer.active;
      let used = term.rows;
      if (b.type === 'normal' && b.length <= term.rows) {
        used = live && pane.status === 'running' ? b.cursorY + 1 : 0;
        for (let y = term.rows - 1; y >= used; y--) if (b.getLine(y)?.translateToString(true)) { used = y + 1; break; }
      }
      const ch = term.element.querySelector('.xterm-screen').offsetHeight / (term.element.querySelector('.xterm-rows')?.childElementCount || term.rows);
      term.element.style.transform = used < term.rows ? `translateY(${(term.rows - used) * ch}px)` : '';
    };
    term.onRender(align);
    return { term, fit, align, search };
  }

  function xterm(node) {
    const { term, fit, align, search } = makeTerm(node, true);
    const entry = { term, fit, align, search, lastSize: { cols: 0, rows: 0 }, buf: '' };
    terms.set(pane.id, entry);
    // Programs asking for attention: OSC 9 (iTerm2; `9;<digit>;…` are ConEmu commands such as progress), OSC 777 notify, bell.
    term.parser.registerOscHandler(9, (d) => { if (!/^\d;/.test(d)) notify(pane, d || 'notification'); return true; });
    term.parser.registerOscHandler(777, (d) => {
      const [kind, title, body] = d.split(';');
      if (kind === 'notify') notify(pane, body || title || 'notification');
      return true;
    });
    term.onBell(() => notify(pane, 'bell'));
    // Programs that take keys say so: alternate screen (full-screen apps), bracketed paste (line editors, REPLs), mouse reporting.
    entry.modes = () => term.buffer.active.type === 'alternate' || term.modes.bracketedPasteMode || term.modes.mouseTrackingMode !== 'none';
    term.onWriteParsed(() => pane.status === 'running' && !!entry.modes() !== pane.wants && wantsChanged(pane));
    // Keys and mouse reports reach the program only while this terminal has focus and is on screen.
    term.onData((data) => {
      if (ui.mode === 'pane' && activeTab()?.selected === pane.id && pane.status === 'running' && pane.viewing == null) send({ type: 'input', id: pane.id, data });
    });
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => refit(pane.id));
    });
    ro.observe(node);
    return { destroy: () => ro.disconnect() };
  }

  // A past run's output, replayed over the pane's own terminal, which keeps running underneath. Made on first
  // use and then only hidden: xterm throws if a terminal is disposed right after it opens.
  let viewed = $state(false);
  $effect(() => { if (pane.viewing != null) viewed = true; });
  function overSelection(term, e) {
    const pos = term.getSelectionPosition();
    if (!pos) return false;
    const r = term.element.querySelector('.xterm-screen').getBoundingClientRect();
    const x = Math.floor((e.clientX - r.left) / (r.width / term.cols));
    const y = Math.floor((e.clientY - r.top) / (r.height / term.rows)) + term.buffer.active.viewportY;
    if (x < 0 || x >= term.cols) return false;
    const at = y * term.cols + x;
    return at >= pos.start.y * term.cols + pos.start.x && at < pos.end.y * term.cols + pos.end.x;
  }

  // Middle click copies the selection to this pane's prompt (the main one while it runs); pressing on it drags it.
  // While there is one, hover isn't reported to the program: xterm clears the selection on any report.
  function bodyMousedown(e) {
    if (e.button === 2 && !e.target.closest('.find')) return stop(e);   // opens the menu, not for the program
    if (e.button === 1) {
      const text = termSelection(pane.id);
      if (!text) return;
      e.preventDefault();
      e.stopPropagation();
      window.addEventListener('mouseup', (ev) => { ev.preventDefault(); ev.stopPropagation(); }, { capture: true, once: true });
      insertText(inputEl, text);
    } else if (e.button === 0 && !e.shiftKey && !e.altKey) {
      const term = shownTerm(pane.id);
      if (term?.hasSelection() && overSelection(term, e)) startTextDrag(e, term, term.getSelection());
    }
  }

  function openMenu(e) {
    stop(e);   // xterm would fill its hidden textarea for the browser's own menu
    if (!peek) ui.menu = { id: pane.id, x: e.clientX, y: e.clientY, input: e.target.closest('input, textarea:not(.xterm-helper-textarea)') };
  }

  function history(node, run) {
    const { term, fit, search } = makeTerm(node, false);
    const entry = terms.get(pane.id);
    entry.view = term;
    entry.viewSearch = search;
    const show = (r) => { if (r !== pane) { term.reset(); term.write('\x1b[?25l' + r.data); } };
    try { fit.fit(); } catch {}
    show(run);
    const ro = new ResizeObserver(() => { try { fit.fit(); } catch {} });
    ro.observe(node);
    return { update: show, destroy: () => { ro.disconnect(); term.dispose(); if (entry.view === term) entry.view = entry.viewSearch = null; } };
  }

</script>

<svelte:window onpointerdown={(e) => menuOpen && !e.target.closest('.runs, .hist') && (ui.runs = null)} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<section
  class="pane"
  class:focused
  class:notify={pane.notify}
  class:last={ui.mode === 'prompt' ? promptPane(tabById(pane.tab)) === pane : selected && !focused}
  class:dragging={ui.drag?.id === pane.id}
  class:peek
  hidden={!rect}
  style:left="{rect?.x}px" style:top="{rect?.y}px" style:width="{rect?.w}px" style:height="{rect?.h}px"
  data-pane={pane.id}
  onmouseenter={() => peek && keepPeek()} onmouseleave={() => peek && hidePeek()}
  onmousemovecapture={() => { if (pane.notify) pane.notify = null; }}
  oncontextmenucapture={openMenu}
  onmousedowncapture={(e) => peek && stop(e)}
  onclickcapture={(e) => { if (peek) { stop(e); restore(tabById(pane.tab).minimized.find((m) => m.id === pane.id)); } }}
  onpointerdowncapture={(e) => peek ? stop(e) : (!focused || pane.status === 'running') && !e.target.closest('.find, .pane-prompt, .queue') && focusPane(pane.id)}
  onmousedown={(e) => !e.target.closest('input, textarea') && e.preventDefault()}
  ondragover={(e) => e.dataTransfer.types.includes('text/plain') && !e.target.closest('input, textarea') && e.preventDefault()}
  ondrop={(e) => { if (e.target.closest('input, textarea')) return; e.preventDefault(); dropText(e.dataTransfer.getData('text/plain'), e.currentTarget); }}
>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <header class="pane-head" onpointerdown={(e) => !e.target.closest('button') && startDrag(e, pane.id)} ondblclick={(e) => !e.target.closest('button') && toggleMax()}>
    <span class="dot {shown.status}"></span>
    <span class="cmd" title={shown.cmd}>{oneLine(shown.cmd)}</span>
    {#if pane.viewing != null}<span class="tag">history</span>{/if}
    {#if pane.notify}<span class="tag notify" title={pane.notify}>{pane.notify}</span>{/if}
    {#if pane.wants}<span class="tag wants" title="The command is waiting for input">input</span>{/if}
    <span class="meta">{meta}{#if badge}{' · '}<span class="code">{badge}</span>{/if}</span>
    <span class="btns">
      {#if rows.length > 1}
        <button class="hist" class:on={menuOpen} title="History (Ctrl+; h)"
          onclick={() => (ui.runs = menuOpen ? null : pane.id)}>☰</button>
      {/if}
      <button title="Search (Ctrl+F)" onclick={() => openFind(pane)}>⌕</button>
      <button title="Scroll to top (Ctrl+; Home)" onclick={() => scroll('top', pane.id)}>⤒</button>
      <button title="Scroll to bottom (Ctrl+; End)" onclick={() => scroll('bottom', pane.id)}>⤓</button>
      <button title="Run again (Ctrl+.)" onclick={() => rerun(pane)}>↻</button>
      <button title="Minimize (Ctrl+Q)" onclick={() => minimize(pane)}>–</button>
      <button title="{maximized ? 'Restore' : 'Maximize'} (Ctrl+M)" onclick={toggleMax}>{maximized ? '❐' : '▢'}</button>
      <button class="close" title="Close (Ctrl+D in its empty prompt)" onclick={() => closePane(pane)}>✕</button>
    </span>
  </header>
  {#if menuOpen}
    <ul class="runs" bind:this={runsEl}>
      {#each rows as { r, i } (i ?? 'live')}
        <li><button class:on={onScreen === i} title={r.cmd} onmouseenter={() => viewRun(pane, i)} onclick={() => pick(i)}>
          <span class="dot {r.status}"></span>
          <span class="cmd">{oneLine(r.cmd)}</span>
          <span class="meta" title={new Date(r.started).toLocaleString()}>{r === pane ? 'running' : fmtAgo(r.started)}{#if runBadge(r)}{' · '}<span class="code">{runBadge(r)}</span>{/if}</span>
        </button></li>
      {/each}
    </ul>
  {/if}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="pane-body" onmousedowncapture={bodyMousedown}
    onmousemovecapture={(e) => !e.buttons && shownTerm(pane.id)?.hasSelection() && e.stopPropagation()}>
    {#if findOpen}
      <div class="find" class:err={ferr || fres?.resultCount === 0}>
        <input bind:this={findEl} bind:value={fq} spellcheck="false" autocomplete="off" placeholder="search output…"
          oninput={() => runFind(false, true)} onkeydown={findKey} onfocus={() => { select(pane.id); ui.mode = 'pane'; }} />
        <span class="count">{fq && fres ? (fres.resultIndex < 0 ? (fres.resultCount ? `${fres.resultCount}` : 'none') : `${fres.resultIndex + 1}/${fres.resultCount}`) : ferr ? 'bad regex' : ''}</span>
        <button class:on={fopt.caseSensitive} title="Case-sensitive (Alt+C)" onclick={() => toggle('caseSensitive')}>Aa</button>
        <button class:on={fopt.wholeWord} title="Whole word (Alt+W)" onclick={() => toggle('wholeWord')}>W</button>
        <button class:on={fopt.regex} title="Regex (Alt+R)" onclick={() => toggle('regex')}>.*</button>
        <button title="Previous (Shift+Enter)" onclick={() => runFind(true)}>↑</button>
        <button title="Next (Enter)" onclick={() => runFind()}>↓</button>
        <button title="Close (Esc)" onclick={closeFind}>✕</button>
      </div>
    {/if}
    <div class="term" class:hidden={pane.viewing != null} use:xterm></div>
    {#if viewed}<div class="term view" class:hidden={pane.viewing == null} use:history={shown}></div>{/if}
    {#if shown.cmd && shown.status !== 'running' && (shown === pane ? !pane.gotOutput : !shown.data)}<div class="noout">no output</div>{/if}
  </div>
  <Queue {pane} />
  <Prompt {pane} main={promptPane(tabById(pane.tab)) === pane} bind:input={inputEl} />
</section>
