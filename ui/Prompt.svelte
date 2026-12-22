<script>
  import { send } from './conn.js';
  import { requestCompletion } from './complete.js';
  import Completions from './Completions.svelte';
  import HistorySearch from './HistorySearch.svelte';
  import { expandBang, record, recall, suggest, hideSuggest, navKey } from './history.js';
  import { ui, els, activeTab, runCommand, submit, submitMain, resume, select, tilde } from './store.svelte.js';

  // A prompt: a pane's own, or the main prompt (`main`), which is the full-width bottom pane's prompt
  // dressed up (a textarea, the git pill), or, with no `pane`, stands alone below the desk.
  let { pane = null, main = true, input = $bindable() } = $props();
  const cwd = $derived((pane ? pane.cwd : activeTab()?.cwd) || '');
  const git = $derived(activeTab()?.git);
  const placeholder = $derived(main
    ? (!pane ? 'Run a command…   (Ctrl+↑: terminals · F1: help)' : pane.status !== 'running' && pane.paused ? 'Waiting list paused…   (Enter: resume it · ✕ removes a command)' : pane.status === 'running' && pane.moved ? 'Run in a new pane…   (this one is still running)' : pane.status === 'running' ? 'Queue a command…   (runs when this one finishes · Ctrl+Enter: in a new pane)' : 'Run a command…   (Ctrl+Enter: in a new pane · F1: help)')
    : (pane.status !== 'running' && pane.paused ? 'waiting list paused…  (Enter: resume it)' : pane.status === 'running' && pane.moved ? 'run in a new pane…  (this one is still running)' : pane.status === 'running' ? 'queue a command…  (runs when this one finishes)' : 'run here…  (Ctrl+Enter: in a new pane · Esc: main prompt)'));

  function autoGrow() { if (main) { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 180) + 'px'; } }
  function setInput(v) { input.value = v; autoGrow(); input.selectionStart = input.selectionEnd = v.length; }

  // Enter: run in its pane (or queue it there; alone: in a new one); Ctrl+Enter: in a new terminal.
  function runInput(newPane) {
    const cmd = expandBang(input.value.trim());
    if (!cmd) return !newPane && pane?.paused && pane.status !== 'running' && resume(pane);
    record(cmd);
    input.value = ''; autoGrow(); ui.comp = ui.hsearch = null;
    if (newPane) runCommand(cmd, 'prompt', pane?.cwd);
    else if (pane) submit(pane, cmd);
    else submitMain(cmd);
  }

  function onKeydown(e) {
    const v = input.value, pos = input.selectionStart;
    if (navKey(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); runInput(e.ctrlKey); }
    else if (e.key === 'Tab') { e.preventDefault(); requestCompletion(input, pane?.tab ?? ui.active, pane?.cwd); }
    else if ((e.key === 'ArrowUp' && !v.slice(0, pos).includes('\n')) || (e.key === 'ArrowDown' && !v.slice(pos).includes('\n'))) {
      const h = recall(input, e.key === 'ArrowUp' ? -1 : 1, pane?.cmds);
      if (h != null) { setInput(h); e.preventDefault(); }
    }
  }

  const attrs = $derived({
    spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', placeholder, onkeydown: onKeydown,
    oninput: (e) => { autoGrow(); ui.comp = null; suggest(e); },
    onblur: () => { hideSuggest(); if (pane && document.hasFocus()) pane.moved = true; },
    onfocus: () => { if (!main) { select(pane.id); ui.mode = 'pane'; } else { ui.mode = 'prompt'; if (pane) pane.notify = null; } },
  });

  $effect(() => { if (!pane) { els.prompt = input; return () => { if (els.prompt === input) els.prompt = null; }; } });
</script>

<!-- A span, not a button: a button is never cut with an ellipsis, it disappears whole. -->
{#snippet directory()}
  <span class="directory" title="{cwd} (click to open it in the file explorer)" role="button" tabindex="-1" onkeydown={() => {}}
    onmousedown={(e) => e.preventDefault()} onclick={() => send({ type: 'open', tab: pane?.tab ?? ui.active, abs: cwd })}>{tilde(cwd)}</span>
{/snippet}

<div id={main ? 'prompt' : undefined} class="pane-prompt" class:away={!main && pane.status === 'running' && pane.moved}>
  {#if ui.comp && ui.comp.input === input}<Completions />{/if}
  {#if ui.hsearch && ui.hsearch.input === input}<HistorySearch />{/if}
  {#if main}
    <div id="cwd"><bdi>{@render directory()}{#if git}<span class="pill git" class:dirty={git.dirty} role="status" onmouseenter={(e) => els.gitPop.show(e.currentTarget)} onmouseleave={() => els.gitPop.hide()}><span class="mark">{git.dirty ? '●' : '✓'}</span>{git.branch}{#if git.pr}<button class="pr" title={git.pr.url} onpointerdown={(e) => e.preventDefault()} onclick={() => send({ type: 'open-pr', tab: ui.active })}>#{git.pr.number}</button>{/if}{#if git.ahead}<span class="ab">↑{git.ahead}</span>{/if}{#if git.behind}<span class="ab">↓{git.behind}</span>{/if}</span>{/if} ❯</bdi></div>
    <textarea bind:this={input} rows="1" {...attrs}></textarea>
  {:else}
    <span class="where"><bdi>{@render directory()} ❯</bdi></span>
    <input bind:this={input} {...attrs} />
  {/if}
</div>
