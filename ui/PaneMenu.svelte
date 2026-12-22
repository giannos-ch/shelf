<script>
  import { send } from './conn.js';
  import { ui, terms, paneById, hasSelection, copySelection, selectAll, paste, openFind, writeClipboard } from './store.svelte.js';

  // The right-click menu of a pane. `input`: the text box that was clicked, if any; copy and paste then act on it.
  const { id, x, y, input } = ui.menu;
  const pane = $derived(paneById(id));
  const inputText = input?.value.slice(input.selectionStart, input.selectionEnd);
  const command = $derived(pane && (pane.runs[pane.viewing] ?? pane).cmd);
  const left = x < innerWidth / 2, top = y < innerHeight / 2;   // opens towards the middle of the window

  const items = $derived(pane ? [
    ['Copy', () => (inputText ? writeClipboard(inputText) : copySelection(id)), !inputText && !hasSelection(id)],
    ['Paste', () => paste(pane, input ?? (pane.status === 'running' ? null : terms.get(id)?.input))],
    ['Select all output', () => selectAll(id)],
    ['Copy command', () => writeClipboard(command), !command],
    ['Search output', () => openFind(pane)],
    ['Open directory', () => send({ type: 'open', tab: pane.tab, abs: pane.cwd })],
  ] : []);
</script>

<svelte:window onpointerdown={(e) => !e.target.closest('#pane-menu') && (ui.menu = null)} onblur={() => (ui.menu = null)} />

<div id="pane-menu" role="menu" tabindex="-1"
  style:left={left ? `${x}px` : null} style:right={left ? null : `${innerWidth - x}px`}
  style:top={top ? `${y}px` : null} style:bottom={top ? null : `${innerHeight - y}px`}
  onmousedown={(e) => e.preventDefault()} oncontextmenu={(e) => e.preventDefault()}>
  {#each items as [label, run, disabled]}
    <button role="menuitem" {disabled} onclick={() => { ui.menu = null; run(); }}>{label}</button>
  {/each}
</div>
