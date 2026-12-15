<script>
  import { onMount, tick, untrack } from 'svelte';
  import Pane from './Pane.svelte';
  import Prompt from './Prompt.svelte';
  import Settings from './Settings.svelte';
  import GitPop from './GitPop.svelte';
  import { SHORTCUTS, onKeydown } from './keys.js';
  import { shortcuts } from './history.js';
  import { platform, send } from './conn.js';
  import {
    ui, els, init, activeTab, promptPane, tabById, closedPanes, layoutOf, tabTitle, tilde, focusPrompt,
    newTab, closeTab, gotoTab, startTabDrag, reopen, destroy, tabNotified, startResize, openSidebar, closeSidebar, openSettings,
  } from './store.svelte.js';

  let desk;
  const tab = $derived(activeTab());
  const layout = $derived(layoutOf(tab));
  const closed = $derived(closedPanes());
  const SECTIONS = [['any', 'Anywhere'], ['prompt', 'Prompt'], ['pane', 'Pane'], ['layer', 'Command layer (Ctrl+; then…)'], ['find', 'Search (Ctrl+F)'], ['runs', 'History list (Ctrl+; h)'], ['git', 'Git popup (Ctrl+; g)'], ['queue', 'Waiting list (Ctrl+; q)'], ['side', 'Closed list']];
  const px = (r) => `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;

  onMount(() => { els.desk = desk; init(); focusPrompt(); });   // not $effect: init reads ui.tabs, so a new tab would re-run it (hello resets every tab)
  // Core polls git only for the tab on screen; re-sent on reconnect too.
  // The main prompt moves with the full-width bottom terminal (or tab): keep the keys in it.
  $effect(() => { promptPane(tab); if (untrack(() => ui.mode) === 'prompt') tick().then(focusPrompt); });
  $effect(() => { if (ui.connected) send({ type: 'tab-active', tab: ui.active }); });
  $effect(() => { document.title = `${tilde(tab?.cwd || '')} — Shelf`; });
  $effect(() => { if (ui.mode === 'side' && ui.sideSel) document.querySelector('.closed-item.sel')?.scrollIntoView({ block: 'nearest' }); });
</script>

<svelte:window onkeydowncapture={onKeydown} />

<!-- mousedown is cancelled so clicks here leave the keyboard where it was -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<nav id="tabs" onmousedown={(e) => e.preventDefault()}>
  <button class="side-toggle" class:on={ui.sidebar} class:notify={closed.some((p) => p.notify)} title="Closed terminals (Ctrl+; b)" onclick={() => (ui.sidebar ? closeSidebar() : openSidebar())}>
    ☰{#if closed.length}<span class="count">{closed.length}</span>{/if}
  </button>
  {#each ui.tabs as t, i (t.id)}
    <div
      class="tab" class:active={t.id === ui.active} class:notify={tabNotified(t)} class:drop={ui.drag?.tab === t.id}
      data-tab={t.id} title={t.cwd} role="tab" tabindex="-1" aria-selected={t.id === ui.active}
      onclick={() => gotoTab(i)} onkeydown={() => {}} onpointerdown={(e) => startTabDrag(e, t.id)}
      onauxclick={(e) => e.button === 1 && closeTab(t.id)}
    >
      {#if i < 9}<span class="num">{i + 1}</span>{/if}
      <span class="name">{tabTitle(t)}</span>
      <button class="x" title="Close tab (Ctrl+; w)" onclick={(e) => { e.stopPropagation(); closeTab(t.id); }}>✕</button>
    </div>
  {/each}
  <button class="add" title="New tab (Ctrl+; t)" onclick={() => newTab()}>+</button>
  <span class="spacer"></span>
  <button title="Settings (Ctrl+; ,)" onclick={openSettings}>⚙</button>
  <button class="help-btn" title="Shortcuts (F1)" onclick={() => (ui.help = true)}>?</button>
  {#if platform && platform !== 'darwin'}<button title="Menu" onclick={() => send({ type: 'menu' })}>⋯</button>{/if}
</nav>

<div id="main">
  {#if ui.sidebar}
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <aside id="sidebar" onmousedown={(e) => e.preventDefault()}>
      <div class="side-head">Closed <span class="muted">· Ctrl+; b to select · Enter reopens</span></div>
      {#each closed as p (p.id)}
        <div class="closed-item" class:notify={p.notify} class:sel={ui.mode === 'side' && ui.sideSel === p.id} title="{p.cmd}&#10;{p.runCwd}">
          <button class="reopen" onclick={() => reopen(p)}>
            <span class="dot {p.status}"></span>
            <span class="cmd">{p.cmd.replace(/\n/g, ' ⏎ ')}</span>
            {#if p.notify}<span class="tag notify">{p.notify}</span>{/if}
            <span class="where">{tilde(p.runCwd)}</span>
          </button>
          <button class="x" title="{p.status === 'running' ? 'Kill and remove' : 'Remove'} (k)" onclick={() => destroy(p)}>✕</button>
        </div>
      {:else}
        <div class="side-empty">Running terminals you close (Ctrl+Q) keep running here, and stay once they finish.</div>
      {/each}
    </aside>
  {/if}

  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <main
    id="desk" bind:this={desk} tabindex="-1"
    bind:clientWidth={ui.desk.w} bind:clientHeight={ui.desk.h}
    onmousedown={(e) => { if (e.target === desk) e.preventDefault(); }}
  >
    {#each ui.panes as pane (pane.id)}
      {@const t = tabById(pane.tab)}
      <Pane
        {pane}
        rect={pane.tab === ui.active && !pane.closed ? layout.panes.get(pane.id) : null}
        selected={t?.selected === pane.id}
        maximized={t?.maximized === pane.id}
      />
    {/each}
    {#each layout.dividers as d}
      <div class="divider {d.dir}" style={px(d.rect)} onpointerdown={(e) => startResize(e, d)} role="separator"></div>
    {/each}
    {#if ui.drag?.drop}<div class="drop-zone" style={px(ui.drag.drop.rect)}></div>{/if}
    {#if !tab?.tree}
      <div id="empty">
        <div class="empty-title">Type a command below</div>
        <div class="empty-sub">It runs in its own terminal, which keeps this prompt while it is full width at the bottom</div>
        <div class="empty-sub"><kbd>Ctrl+Enter</kbd> runs in a new terminal · Enter while a command runs queues the next one · drag a header to dock it elsewhere · <kbd>F1</kbd> for every shortcut</div>
      </div>
    {/if}
  </main>
</div>

{#each ui.hints?.items ?? [] as h}
  {#if h.label.startsWith(ui.hints.typed)}<span class="link-hint" style="left:{h.left}px;top:{h.top}px">{h.label}</span>{/if}
{/each}

{#if ui.drag}<div class="drag-ghost" style="left:{ui.drag.x + 12}px;top:{ui.drag.y + 12}px">{ui.drag.label}</div>{/if}

<footer id="bar">
  {#if ui.layer}
    <div id="layer">
      <span class="layer-name">Ctrl+;</span>
      {#each SHORTCUTS.filter((s) => s.ctx === 'layer') as s}<span class="hint"><kbd>{s.label}</kbd> {s.hint}</span>{/each}
      <div class="layer-cmds">
        {#each shortcuts() as s, i}<span class="layer-cmd" class:pinned={s.pinned} title={s.cmd}><kbd>{i + 1}</kbd> {s.cmd}</span>{/each}
      </div>
    </div>
  {/if}
  {#if !promptPane(tab)}<Prompt />{/if}
  {#if !ui.connected}<div id="conn">Disconnected — retrying…</div>{/if}
</footer>

<GitPop bind:this={els.gitPop} />
{#if ui.settings}<Settings />{/if}

{#if ui.help}
  <div id="help" role="presentation" onclick={() => (ui.help = false)}>
    <div class="help-card" role="dialog" aria-label="Keyboard shortcuts" tabindex="-1" onclick={(e) => e.stopPropagation()} onkeydown={() => {}}>
      <div class="help-title">Keyboard shortcuts <span class="muted">Esc or F1 to close</span></div>
      <div class="help-cols">
        {#each SECTIONS as [ctx, title]}
          <section>
            <h3>{title}</h3>
            {#each SHORTCUTS.filter((s) => s.ctx === ctx) as s}
              <div class="row"><kbd>{s.label}</kbd><span>{s.desc}</span></div>
            {/each}
          </section>
        {/each}
        <section>
          <h3>Mouse</h3>
          <div class="row"><kbd>click</kbd><span>Focus a terminal, ready to type</span></div>
          <div class="row"><kbd>drag output</kbd><span>Select text (Shift+drag in programs that use the mouse)</span></div>
          <div class="row"><kbd>middle click</kbd><span>Copy the selection to the pane's prompt (the main prompt while it runs)</span></div>
          <div class="row"><kbd>drag selection</kbd><span>Drop it into any prompt or terminal</span></div>
          <div class="row"><kbd>drag header</kbd><span>Dock next to a terminal, a window edge, or onto a tab</span></div>
          <div class="row"><kbd>drag waiting command</kbd><span>Run it now in a new terminal, docked where dropped</span></div>
          <div class="row"><kbd>drag gap</kbd><span>Resize</span></div>
          <div class="row"><kbd>drag tab</kbd><span>Reorder tabs</span></div>
          <div class="row"><kbd>dbl-click header</kbd><span>Maximize / restore</span></div>
          <div class="row"><kbd>Ctrl+click path</kbd><span>Open an underlined file in your editor (a directory: cd there)</span></div>
        </section>
      </div>
    </div>
  </div>
{/if}
