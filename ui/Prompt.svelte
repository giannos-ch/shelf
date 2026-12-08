<script>
  import { send } from './conn.js';
  import { requestCompletion } from './complete.js';
  import Completions from './Completions.svelte';
  import HistorySearch from './HistorySearch.svelte';
  import GitPop from './GitPop.svelte';
  import { setHistory, expandBang, record, recall, suggest, hideSuggest, navKey } from './history.js';
  import { ui, els, handlers, activeTab, runCommand, tilde } from './store.svelte.js';

  let input = $state();
  const cwd = $derived(activeTab()?.cwd || '');
  const git = $derived(activeTab()?.git);
  let gitPop;

  handlers.history = ({ items }) => setHistory(items);

  function autoGrow() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight + 2, 180) + 'px'; }
  function setInput(v) { input.value = v; autoGrow(); input.selectionStart = input.selectionEnd = v.length; }

  function runInput(focus) {
    const cmd = expandBang(input.value.trim());
    if (!cmd) return;
    record(cmd);
    input.value = ''; autoGrow(); ui.comp = ui.hsearch = null;
    runCommand(cmd, focus);
  }

  function onKeydown(e) {
    const v = input.value, pos = input.selectionStart;
    if (navKey(e)) return;
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); runInput(!e.ctrlKey); }
    else if (e.key === 'Tab') { e.preventDefault(); requestCompletion(input, ui.active); }
    else if ((e.key === 'ArrowUp' && !v.slice(0, pos).includes('\n')) || (e.key === 'ArrowDown' && !v.slice(pos).includes('\n'))) {
      const h = recall(input, e.key === 'ArrowUp' ? -1 : 1);
      if (h != null) { setInput(h); e.preventDefault(); }
    }
  }

  $effect(() => { els.prompt = input; });
  $effect(() => {
    const refresh = () => send({ type: 'history' });
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  });
</script>

{#if ui.comp && ui.comp.input === input}<Completions />{/if}
{#if ui.hsearch && ui.hsearch.input === input}<HistorySearch />{/if}
<GitPop bind:this={gitPop} />
<div id="prompt">
  <div id="cwd" title={cwd}><bdi>{tilde(cwd)}{#if git}<span class="git" class:dirty={git.dirty} role="status" onmouseenter={(e) => gitPop.show(e.currentTarget)} onmouseleave={() => gitPop.hide()}><span class="mark">{git.dirty ? '●' : '✓'}</span>{git.branch}{#if git.pr}<button class="pr" title={git.pr.url} onpointerdown={(e) => e.preventDefault()} onclick={() => send({ type: 'open-pr', tab: ui.active })}>#{git.pr.number}</button>{/if}{#if git.ahead}<span class="ab">↑{git.ahead}</span>{/if}{#if git.behind}<span class="ab">↓{git.behind}</span>{/if}</span>{/if} ❯</bdi></div>
  <textarea
    bind:this={input} rows="1" spellcheck="false" autocomplete="off" autocapitalize="off"
    placeholder="Run a command…   (Ctrl+↑: terminals · F1: help)"
    oninput={(e) => { autoGrow(); ui.comp = null; suggest(e); }}
    onblur={hideSuggest}
    onkeydown={onKeydown}
    onfocus={() => (ui.mode = 'prompt')}
  ></textarea>
</div>
