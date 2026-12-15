<script>
  // A terminal's waiting list: commands Enter queued while it was busy, run in order as each one finishes.
  // A failure pauses it; drag an entry out to run it in a new terminal.
  import { ui, startDrag, unqueue, resume, runNow, runBeside } from './store.svelte.js';
  let { pane } = $props();
</script>

<svelte:window onpointerdown={(e) => ui.queue?.id === pane.id && !e.target.closest('.queue') && (ui.queue = null)} />

{#if pane.queue.length}
  <ul class="queue">
    {#if pane.paused}
      <li class="paused">
        <span class="cmd">⏸ paused{pane.status === 'err' ? ` after exit ${pane.code}` : ''}</span>
        <button title="Resume the waiting list (Enter in the empty prompt, Ctrl+; c)" disabled={pane.status === 'running'} onclick={() => resume(pane)}>▶ resume</button>
        <button title="Remove every waiting command" onclick={() => { pane.queue.length = 0; pane.paused = false; }}>clear</button>
      </li>
    {/if}
    {#each pane.queue as cmd, i}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <li class:kb={ui.queue?.id === pane.id && ui.queue.i === i} title="Drag out to run it in a new terminal" onpointerdown={(e) => !e.target.closest('button') && startDrag(e, pane.id, i)}>
        <span class="cmd">⏳ {cmd.replace(/\n/g, ' ⏎ ')}</span>
        <button title={pane.status === 'running' ? 'Run it now in a new terminal' : 'Run it now'} onclick={() => (pane.status === 'running' ? runBeside(pane, i) : runNow(pane, i))}>▶ now</button>
        <button title="Remove from the waiting list" onclick={() => unqueue(pane, i)}>✕</button>
      </li>
    {/each}
  </ul>
{/if}
