// Generates the "-NEW" frames from one shared shell so every frame is identical outside its content.
// Run: node .design/gen-new.mjs   (writes .design/frames/<id>.html, then edit frames.json for metadata)
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'frames');

// ---------- primitives (one class string per primitive, reused by every frame) ----------
const C = {
  btn: 'inline-flex h-8 items-center justify-center gap-2 rounded-md px-3 text-label font-medium whitespace-nowrap',
  primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
  outline: 'border border-input bg-background hover:bg-accent',
  ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
  icon: 'inline-grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground',
  chip: 'inline-flex h-6 items-center gap-1.5 rounded-full border border-border px-2 text-meta text-muted-foreground',
  mono: 'grid size-5 shrink-0 place-items-center rounded-sm bg-surface-elevated font-mono text-meta text-foreground',
  card: 'rounded-lg border border-border bg-card',
  field: 'h-8 rounded-md border border-input bg-background px-2 text-label text-foreground',
  label: 'text-meta text-muted-foreground',
};
const btn = (kind, text, attrs = '') => `<button type="button" ${attrs} class="${C.btn} ${C[kind]}">${text}</button>`;
const iconBtn = (label, svg, attrs = '') => `<button type="button" aria-label="${label}" ${attrs} class="${C.icon}">${svg}</button>`;

const svg = (d, cls = 'size-4') => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" class="${cls} shrink-0">${d}</svg>`;
const I = {
  logo: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  chev: svg('<path d="m6 9 6 6 6-6"/>'),
  chevR: svg('<path d="m9 18 6-6-6-6"/>'),
  more: svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>'),
  panel: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>'),
  send: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  swap: svg('<path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>'),
  check: svg('<path d="M20 6 9 17l-5-5"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="1"/>'),
  file: svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
  branch: svg('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="9" r="2"/><path d="M6 7v10M18 11c0 4-6 3-12 6"/>'),
  x: svg('<path d="M18 6 6 18M6 6l12 12"/>'),
};
const dot = (s) => `<span aria-hidden="true" class="size-1.5 shrink-0 rounded-full ${({ run: 'bg-success', wait: 'bg-warning', fail: 'bg-danger', idle: 'bg-muted-foreground' })[s]}"></span>`;
const mono = (t) => `<span aria-hidden="true" class="${C.mono}">${t}</span>`;

const HARNESS = {
  claude: { mono: 'Cl', name: 'Claude Code', model: 'Sonnet 5.5' },
  codex: { mono: 'Cx', name: 'OpenAI Codex', model: 'gpt-6.1' },
  omp: { mono: 'om', name: 'Oh My Pi', model: 'default' },
};
const agentChip = (h, extra = '') => `<span class="${C.chip}">${mono(HARNESS[h].mono)}${HARNESS[h].name}${extra}</span>`;

// ---------- shared shell ----------
const sidebar = (active) => `
  <aside class="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground" aria-label="Projects and sessions">
    <div class="flex flex-col gap-2.5 px-3 pt-3 pb-2">
      <div class="flex h-8 items-center gap-2 px-1 font-semibold"><span class="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground">${I.logo}</span>bentobox</div>
      <button type="button" data-feature="SHELL-1" class="flex h-8 items-center gap-2 rounded-md border border-border bg-background px-2 text-label text-muted-foreground">${I.search}<span class="flex-1 text-left">Search sessions</span><span class="font-mono text-meta">⌘K</span></button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto px-2 pt-1">
      <div class="flex h-8 items-center justify-between px-2 text-label text-muted-foreground">Projects ${iconBtn('Add project', I.plus, 'data-feature="SHELL-2"')}</div>
      <div class="flex h-8 items-center gap-2 px-2 text-label font-medium"><span class="text-muted-foreground">${I.chev}</span><span class="flex-1">bentobox</span><span class="font-mono text-meta text-muted-foreground">main</span></div>
      <div class="ml-4 flex flex-col gap-0.5 border-l border-border pl-2" data-feature="SHELL-3">
        ${[['Fix worktree guard', 'run', 'Cx', '2m', true], ['Settings cleanup plan', 'wait', 'Cl', '14m'], ['Handoff dialog', 'idle', 'Cl', '1h']]
          .map(([t, s, h, age, cur]) => `<button type="button" ${cur && active === 'chat' ? 'aria-current="page"' : ''} class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-label ${cur && active === 'chat' ? 'bg-surface-elevated' : 'hover:bg-accent'}">${dot(s)}<span class="flex-1 truncate text-left">${t}</span><span class="font-mono text-meta text-muted-foreground">${h}</span><span class="text-meta text-muted-foreground">${age}</span></button>`).join('')}
        <button type="button" data-feature="SHELL-4" class="flex h-8 items-center gap-2 px-2 text-label text-muted-foreground hover:text-foreground">${I.plus} New session</button>
      </div>
    </div>
    <div class="border-t border-border p-2">
      <button type="button" data-goto="settings-new" data-feature="SHELL-5" ${active === 'settings' ? 'aria-current="page"' : ''} class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-label ${active === 'settings' ? 'bg-surface-elevated' : 'text-muted-foreground hover:bg-accent'}">${I.gear} Settings</button>
    </div>
  </aside>`;

const topbar = ({ crumb, right = '', branch = true }) => `
    <header class="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
      <span class="text-muted-foreground">bentobox</span><span class="text-muted-foreground">${I.chevR}</span><span class="font-medium">${crumb}</span>
      ${branch ? `<span class="ml-1 inline-flex items-center gap-1 font-mono text-meta text-muted-foreground">${I.branch}feat/worktree-guard</span>` : ''}
      <div class="ml-auto flex items-center gap-2">${right}</div>
    </header>`;

const statusbar = `
  <footer class="flex h-7 shrink-0 items-center gap-2 border-t border-border px-3 text-meta text-muted-foreground">
    <button type="button" data-feature="SHELL-6" class="inline-flex items-center gap-1.5">${dot('run')}3 agents ready</button>
    <span class="ml-auto font-mono">12.4k tokens this session</span>
  </footer>`;

const panelToggle = `${iconBtn('Toggle right panel', I.panel, 'data-goto="agent-new" data-feature="SHELL-7"')}`;
const handoffBtn = `<button type="button" data-goto="handoff-new" data-feature="CHATN-2" class="${C.btn} ${C.outline}">${I.swap} Hand off</button>`;

const PREFIX = { 'chat-new': 'CHATN', 'handoff-new': 'HANDN', 'plan-new': 'PLANN', 'agent-new': 'AGENTN', 'settings-new': 'SETN', 'onboarding-new': 'ONBN' };
const MAP = {};
// Features are unique per frame in the manifest: ids that belong to another frame or to the shared shell are re-numbered 100+ here.
function localize(id, html) {
  const px = PREFIX[id];
  const seen = {};
  let n = 100;
  MAP[id] = {};
  return html.replace(/data-feature="([A-Z0-9]+-\d+)"/g, (m, f) => {
    if (f.startsWith(px + '-') && !f.startsWith('SHELL')) return m;
    if (!seen[f]) { seen[f] = `${px}-${++n}`; MAP[id][seen[f]] = f; }
    return `data-feature="${seen[f]}"`;
  });
}
function frame({ id, tag, title, body }) {
  body = localize(id, body);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${tag} · ${title}</title>
<link rel="stylesheet" href="../tokens.css">
<script src="../tailwind.js"></script>
</head>
<body data-frame-id="${id}" data-frame-tag="${tag}" class="h-screen overflow-hidden bg-background font-sans text-sm text-foreground antialiased tabular-nums">
<div class="flex h-full flex-col">
${body}
</div>
</body>
</html>
`;
}
const shell = ({ active = 'chat', crumb, right, main, rail = '', overlay = '', branch = true }) => `
<div class="relative flex min-h-0 flex-1">
${sidebar(active)}
  <main class="flex min-w-0 flex-1 flex-col">
${topbar({ crumb, right, branch })}
${main}
  </main>
${rail}
${overlay}
</div>
${statusbar}`;

// ---------- conversation pieces ----------
const userMsg = (t) => `<div class="max-w-4/5 self-end rounded-lg bg-surface-elevated px-3 py-2">${t}</div>`;
const agentHead = (h) => `<div class="flex items-center gap-2 text-label font-medium">${mono(HARNESS[h].mono)}${HARNESS[h].name}<span class="${C.label} font-normal">${HARNESS[h].model}</span></div>`;
const handoffDivider = (a, b) => `<div class="flex items-center gap-3 text-meta text-muted-foreground" data-feature="HANDN-4"><span class="h-px flex-1 bg-border"></span><span class="inline-flex items-center gap-1.5 rounded-full border border-border px-2.5 py-1">${I.swap} Handed off from ${HARNESS[a].name} to ${HARNESS[b].name} · summary + 2 files carried</span><span class="h-px flex-1 bg-border"></span></div>`;
const changed = `<div class="${C.card} flex items-center gap-3 px-3 py-2 text-label" data-feature="CHATN-3">${I.file}<span class="font-mono">src/features/worktree/guard.ts</span><span class="font-mono text-meta text-success">+34</span><span class="font-mono text-meta text-danger">−6</span><span class="flex-1"></span>${btn('ghost', 'View diff', 'data-goto="github-detail"')}</div>`;

const composer = (hint = 'Enter to send · Shift+Enter for a new line · @ to route to another agent', agent = 'codex', running = false) => `
    <div class="mx-auto w-full max-w-180 shrink-0 px-6 pt-2 pb-3">
      <form class="rounded-lg border border-input bg-background" data-feature="CHATN-4">
        <textarea aria-label="Message" placeholder="Describe what you want done…" class="block min-h-14 w-full resize-none bg-transparent px-3 py-2.5 text-sm text-foreground outline-none placeholder:text-muted-foreground"></textarea>
        <div class="flex items-center gap-1 px-2 pb-2">
          <button type="button" data-goto="composer-picker" data-feature="CHATN-5" class="${C.btn} ${C.ghost}">${mono(HARNESS[agent].mono)}${HARNESS[agent].name} · ${HARNESS[agent].model}${I.chev}</button>
          ${iconBtn('More options', I.more, 'data-feature="CHATN-6"')}
          <span class="flex-1"></span>
          ${running
            ? `<button type="button" data-feature="CHATN-7" class="${C.btn} ${C.outline}">${I.stop} Stop</button>`
            : `<button type="submit" data-feature="CHATN-7" class="${C.btn} ${C.primary}">Send ${I.send}</button>`}
        </div>
      </form>
      <p class="pt-1.5 text-meta text-muted-foreground">${hint}</p>
    </div>`;

const permission = `
      <section aria-label="Permission request" data-feature="CHATN-8" class="${C.card} flex items-center gap-3 px-3 py-2 text-label">${dot('wait')}<span class="font-medium">Codex wants to edit</span><span class="font-mono text-meta text-muted-foreground">src/features/worktree/adopt.ts</span><span class="flex-1"></span>${btn('outline', 'Deny')}${btn('primary', 'Allow')}</section>`;

const thread = (inner) => `
    <section class="min-h-0 flex-1 overflow-y-auto" aria-label="Conversation"><div class="mx-auto flex max-w-180 flex-col gap-4 px-6 pt-6 pb-4">${inner}</div></section>`;

// ---------- the frames ----------
const frames = [];

// CHAT-01-NEW · main conversation, hand-off one click away
frames.push({
  id: 'chat-new', tag: 'CHAT-01-NEW', title: 'Chat',
  body: shell({
    crumb: 'Fix worktree guard',
    right: `${agentChip('codex', ` ${dot('run')}`)}${handoffBtn}${panelToggle}`,
    main: `${thread(`
      ${userMsg('Stop the worktree adopt flow from deleting branches that still have unmerged commits.')}
      <article class="flex flex-col gap-2">${agentHead('claude')}
        <details class="text-meta text-muted-foreground" data-feature="CHATN-1"><summary class="w-fit cursor-pointer rounded-full border border-border px-2 py-1">Used 4 tools · 12s</summary><ul class="list-disc pt-1.5 pl-5"><li>Read <span class="font-mono">src/features/worktree/adopt.ts</span></li><li>Searched for <span class="font-mono">deleteBranch</span></li></ul></details>
        <p>I added a guard that refuses to adopt a worktree when its branch has commits that are not merged. The user now sees which commits are at risk and can choose to keep the branch.</p>
        ${changed}
      </article>
      ${handoffDivider('claude', 'codex')}
      <article class="flex flex-col gap-2">${agentHead('codex')}<p>Picking up from Claude's summary. I'm writing tests for the guard, starting with the unmerged-commit case.<span aria-label="Streaming" class="ml-1 inline-block h-3.5 w-0.5 bg-foreground align-middle"></span></p></article>`)}
    <div class="mx-auto w-full max-w-180 shrink-0 px-6">${permission}</div>
${composer('Enter to send · Shift+Enter for a new line · @ to route to another agent', 'codex', true)}`,
  }),
});

// HAND-01-NEW · hand-off dialog
const target = (h, state, selected) => {
  const disabled = state !== 'Ready';
  return `<label class="flex items-center gap-3 rounded-md border ${selected ? 'border-ring bg-surface-elevated' : 'border-border'} px-3 py-2 ${disabled ? 'opacity-60' : 'cursor-pointer'}"><input type="radio" name="target" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''} class="size-4"><span class="flex flex-1 items-center gap-2">${mono(HARNESS[h].mono)}<span class="font-medium">${HARNESS[h].name}</span></span><span class="${C.label}">${state}</span></label>`;
};
frames.push({
  id: 'handoff-new', tag: 'HAND-01-NEW', title: 'Hand off to another agent',
  body: shell({
    crumb: 'Fix worktree guard',
    right: `${agentChip('claude', ` ${dot('run')}`)}${handoffBtn}${panelToggle}`,
    main: `${thread(`${userMsg('Stop the worktree adopt flow from deleting branches that still have unmerged commits.')}<article class="flex flex-col gap-2">${agentHead('claude')}<p>I added a guard that refuses to adopt a worktree when its branch has unmerged commits.</p>${changed}</article>`)}${composer('Enter to send · Shift+Enter for a new line · @ to route to another agent', 'claude')}`,
    overlay: `
  <div class="absolute inset-0 z-40 grid place-items-center bg-background/80">
    <div role="dialog" aria-labelledby="ho-title" class="w-140 rounded-lg border border-border bg-popover p-5 shadow-lg">
      <div class="flex items-start justify-between"><div><h2 id="ho-title" class="text-base font-semibold">Hand off this session</h2><p class="mt-1 text-label text-muted-foreground">Another agent continues in the same branch. Nothing you have so far is lost.</p></div>${iconBtn('Close', I.x, 'data-feature="HANDN-6"')}</div>
      <fieldset class="mt-4 flex flex-col gap-2" data-feature="HANDN-1"><legend class="${C.label} pb-1">Continue with</legend>
        ${target('codex', 'Ready', true)}${target('omp', 'Sign in needed', false)}
      </fieldset>
      <div class="mt-3 flex items-center gap-2" data-feature="HANDN-2"><label for="ho-model" class="${C.label}">Model</label><select id="ho-model" class="${C.field}"><option>gpt-6.1</option><option>gpt-6</option><option>gpt-6-mini</option></select><label for="ho-eff" class="${C.label} ml-2">Effort</label><select id="ho-eff" class="${C.field}"><option>Medium</option><option>Low</option><option>High</option></select></div>
      <fieldset class="mt-4 flex flex-col gap-2" data-feature="HANDN-3"><legend class="${C.label} pb-1">Bring along</legend>
        <label class="flex items-center gap-2 text-label"><input type="checkbox" checked class="size-4">Summary of this conversation <span class="${C.label}">recommended</span></label>
        <label class="flex items-center gap-2 text-label"><input type="checkbox" checked class="size-4">Changed files and diff <span class="${C.label}">2 files</span></label>
        <label class="flex items-center gap-2 text-label"><input type="checkbox" class="size-4">Full transcript <span class="${C.label}">uses more tokens</span></label>
      </fieldset>
      <label for="ho-note" class="${C.label} mt-4 block pb-1">Note for Codex (optional)</label>
      <textarea id="ho-note" data-feature="HANDN-3" class="block min-h-16 w-full resize-none rounded-md border border-input bg-background px-3 py-2 text-label text-foreground placeholder:text-muted-foreground" placeholder="e.g. Focus on tests; don't touch the UI."></textarea>
      <div class="mt-5 flex items-center justify-between"><span class="${C.label}">Claude Code stops first. Switch back any time.</span><div class="flex gap-2">${btn('outline', 'Cancel', 'data-feature="HANDN-6"')}${btn('primary', `${I.swap} Hand off to Codex`, 'data-goto="chat-new" data-feature="HANDN-5"')}</div></div>
    </div>
  </div>`,
  }),
});

// PLAN-01-NEW · inline plan card across harnesses
const step = (n, title, h, state) => {
  const icon = state === 'done' ? `<span class="text-success">${I.check}</span>` : state === 'run' ? dot('run') : `<span aria-hidden="true" class="size-3 rounded-full border border-input"></span>`;
  return `<li class="flex items-center gap-3 px-3 py-2"><span class="grid w-4 place-items-center">${icon}</span><span class="font-mono text-meta text-muted-foreground">${n}</span><span class="flex-1 ${state === 'done' ? 'text-muted-foreground' : ''}">${title}</span><button type="button" data-feature="PLANN-2" class="${C.chip}">${mono(HARNESS[h].mono)}${HARNESS[h].name}${I.chev}</button><span class="w-14 text-right text-meta text-muted-foreground">${state === 'done' ? 'Done' : state === 'run' ? 'Running' : 'Waiting'}</span></li>`;
};
frames.push({
  id: 'plan-new', tag: 'PLAN-01-NEW', title: 'Plan across agents',
  body: shell({
    crumb: 'Settings cleanup plan',
    right: `${handoffBtn}${panelToggle}`,
    main: `${thread(`
      ${userMsg('Clean up Settings: merge duplicate sections and add tests.')}
      <article class="flex flex-col gap-3">${agentHead('claude')}<p>This is three steps. I suggest the cheapest capable agent for each.</p>
        <section class="${C.card}" aria-label="Plan" data-feature="PLANN-1">
          <div class="flex items-center gap-2 border-b border-border px-3 py-2"><span class="font-medium">Plan · 3 steps</span><span class="${C.label}">1 of 3 done</span><span class="flex-1"></span>${btn('ghost', 'Edit', 'data-feature="PLANN-3"')}${btn('outline', `${I.stop} Stop`, 'data-feature="PLANN-4"')}</div>
          <ol class="divide-y divide-border text-label">${step(1, 'Merge duplicate Updates sections', 'claude', 'done')}${step(2, 'Move routing defaults into Teams &amp; routing', 'codex', 'run')}${step(3, 'Add tests for the new Settings layout', 'omp', 'wait')}</ol>
        </section>
        <p class="${C.label}">Each step runs in its own worktree session. Change an agent before it starts, or hand a running step to another agent.</p>
      </article>`)}${composer('Plan is running. New messages are queued until the current step ends.', 'claude', true)}`,
  }),
});

// AGENT-01-NEW · right rail: agents in this session
const rail = `
  <aside class="flex w-80 shrink-0 flex-col border-l border-border bg-sidebar" aria-label="Agents in this session">
    <div class="flex h-12 items-center gap-2 border-b border-border px-4"><span class="font-medium">Agents</span><span class="flex-1"></span>${iconBtn('Close panel', I.x, 'data-feature="AGENTN-5"')}</div>
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
      <section class="${C.card} p-3" aria-label="Current agent" data-feature="AGENTN-1">
        <div class="flex items-center gap-2">${mono('Cx')}<span class="font-medium">OpenAI Codex</span><span class="${C.label}">gpt-6.1 · medium</span></div>
        <div class="mt-2 flex items-center gap-2 text-label">${dot('run')}Writing tests for the guard<span class="flex-1"></span><span class="font-mono text-meta text-muted-foreground">02:14</span></div>
        <div class="mt-3 flex gap-2">${btn('outline', `${I.swap} Hand off`, 'data-goto="handoff-new" data-feature="AGENTN-2"')}${btn('outline', `${I.stop} Stop`, 'data-feature="AGENTN-3"')}</div>
      </section>
      <section aria-label="Earlier agents" data-feature="AGENTN-4"><h3 class="${C.label} pb-2">Earlier in this session</h3>
        <div class="flex items-center gap-2 rounded-md px-2 py-1.5 text-label">${mono('Cl')}<span class="flex-1">Claude Code</span><span class="${C.label}">Handed off · 6m</span></div>
      </section>
      <section aria-label="Changed files" data-feature="AGENTN-6"><h3 class="${C.label} pb-2">Changed files · 3</h3>
        ${['src/features/worktree/guard.ts|+34|−6', 'src/features/worktree/adopt.ts|+8|−2', 'tests/worktree-guard.test.ts|+61|−0'].map((r) => { const [f, a, d] = r.split('|'); return `<button type="button" class="flex h-8 w-full items-center gap-2 rounded-md px-2 text-label hover:bg-accent">${I.file}<span class="flex-1 truncate text-left font-mono text-meta">${f}</span><span class="font-mono text-meta text-success">${a}</span><span class="font-mono text-meta text-danger">${d}</span></button>`; }).join('')}
      </section>
    </div>
  </aside>`;
frames.push({
  id: 'agent-new', tag: 'AGENT-01-NEW', title: 'Agents in this session',
  body: shell({
    crumb: 'Fix worktree guard',
    right: `${agentChip('codex', ` ${dot('run')}`)}${handoffBtn}${panelToggle}`,
    main: `${thread(`${userMsg('Stop the worktree adopt flow from deleting branches that still have unmerged commits.')}<article class="flex flex-col gap-2">${agentHead('claude')}<p>I added a guard that refuses to adopt a worktree when its branch has unmerged commits.</p></article>${handoffDivider('claude', 'codex')}<article class="flex flex-col gap-2">${agentHead('codex')}<p>Writing tests for the guard.<span aria-label="Streaming" class="ml-1 inline-block h-3.5 w-0.5 bg-foreground align-middle"></span></p></article>`)}${composer('Enter to send · Shift+Enter for a new line · @ to route to another agent', 'codex', true)}`,
    rail,
  }),
});

// SET-01-NEW · Settings → Agents
const SECTIONS = ['General', 'Agents', 'Teams &amp; routing', 'GitHub', 'Advanced'];
const agentCard = (h, state, ver, models) => `
      <section class="${C.card} p-4" aria-label="${HARNESS[h].name}" data-feature="SETN-2">
        <div class="flex items-center gap-3">${mono(HARNESS[h].mono)}<span class="font-medium">${HARNESS[h].name}</span><span class="${C.label}">${ver}</span>
          <span class="inline-flex items-center gap-1.5 text-label">${dot(state === 'Ready' ? 'run' : 'wait')}${state}</span><span class="flex-1"></span>
          ${state === 'Ready' ? `<label class="inline-flex items-center gap-2 text-label">Enabled<input type="checkbox" role="switch" checked class="size-4"></label>` : btn('outline', 'Sign in', 'data-feature="SETN-3"')}</div>
        ${state === 'Ready' ? `<div class="mt-3 flex items-center gap-2"><label class="${C.label}" for="m-${h}">Default model</label><select id="m-${h}" class="${C.field}"><option>${models}</option></select><label class="${C.label} ml-2" for="e-${h}">Effort</label><select id="e-${h}" class="${C.field}"><option>Medium</option></select><span class="flex-1"></span>${btn('ghost', `Advanced ${I.chevR}`, 'data-feature="SETN-4"')}</div>` : ''}
      </section>`;
frames.push({
  id: 'settings-new', tag: 'SET-01-NEW', title: 'Settings · Agents',
  body: shell({
    active: 'settings',
    branch: false,
    crumb: 'Settings',
    right: btn('outline', 'Done', 'data-goto="chat-new" data-feature="SETN-1"'),
    main: `
    <div class="flex min-h-0 flex-1">
      <nav aria-label="Settings sections" class="flex w-48 shrink-0 flex-col gap-0.5 border-r border-border p-3">${SECTIONS.map((s) => `<button type="button" ${s === 'Agents' ? 'aria-current="page"' : ''} class="h-8 rounded-md px-3 text-left text-label ${s === 'Agents' ? 'bg-surface-elevated font-medium' : 'text-muted-foreground hover:bg-accent'}">${s}</button>`).join('')}</nav>
      <div class="min-h-0 flex-1 overflow-y-auto"><div class="mx-auto flex max-w-180 flex-col gap-4 px-8 py-6">
        <div><h1 class="text-xl font-semibold">Agents</h1><p class="mt-1 text-label text-muted-foreground">The agents BentoBox can run. Each signs in with its own login.</p></div>
        ${agentCard('claude', 'Ready', '2.1.4', 'Sonnet 5.5')}${agentCard('codex', 'Ready', '0.9.2', 'gpt-6.1')}${agentCard('omp', 'Sign in needed', '14.2.0', '')}
        <section class="${C.card} p-4" aria-label="Hand-off defaults" data-feature="SETN-5"><h2 class="font-medium">Hand-off</h2>
          <p class="mt-1 text-label text-muted-foreground">What happens when an agent fails or runs out of quota.</p>
          <div class="mt-3 flex flex-col gap-2"><label class="flex items-center gap-2 text-label"><input type="radio" name="fb" checked class="size-4">Ask me which agent to continue with</label><label class="flex items-center gap-2 text-label"><input type="radio" name="fb" class="size-4">Hand off automatically to the next ready agent</label></div>
          <div class="mt-3 flex items-center gap-2"><label class="${C.label}" for="carry">Bring along by default</label><select id="carry" class="${C.field}"><option>Summary and changed files</option><option>Summary only</option><option>Full transcript</option></select></div>
        </section>
      </div></div>
    </div>`,
  }),
});

// ONB-01-NEW · first run: only the welcome card
frames.push({
  id: 'onboarding-new', tag: 'ONB-01-NEW', title: 'First run',
  body: `
<main class="grid min-h-0 flex-1 place-items-center px-6">
  <section class="${C.card} w-140 p-8" aria-label="Welcome">
    <div class="flex items-center gap-2 font-semibold"><span class="grid size-6 place-items-center rounded-md bg-primary text-primary-foreground">${I.logo}</span>bentobox</div>
    <h1 class="mt-5 text-xl font-semibold">Run coding agents side by side</h1>
    <p class="mt-1 text-label text-muted-foreground">Add a project folder, type what you want, and hand the work between agents when you need to.</p>
    ${btn('primary', `${I.plus} Add project`, 'data-goto="chat-new" data-feature="ONBN-1"').replace('inline-flex h-8', 'mt-5 inline-flex h-9')}
    <h2 class="${C.label} mt-7 pb-2">Agents found on this computer</h2>
    <ul class="divide-y divide-border rounded-md border border-border text-label" data-feature="ONBN-2">
      <li class="flex items-center gap-3 px-3 py-2">${mono('Cl')}<span class="flex-1">Claude Code</span><span class="inline-flex items-center gap-1.5">${dot('run')}Ready</span></li>
      <li class="flex items-center gap-3 px-3 py-2">${mono('Cx')}<span class="flex-1">OpenAI Codex</span><span class="inline-flex items-center gap-1.5">${dot('run')}Ready</span></li>
      <li class="flex items-center gap-3 px-3 py-2">${mono('om')}<span class="flex-1">Oh My Pi</span><button type="button" data-feature="ONBN-3" class="text-label underline underline-offset-3">Sign in</button></li>
      <li class="flex items-center gap-3 px-3 py-2">${mono('Op')}<span class="flex-1 text-muted-foreground">OpenCode</span><span class="text-muted-foreground">Not installed</span></li>
    </ul>
    <p class="mt-4 text-meta text-muted-foreground">You can change this later in <button type="button" data-goto="settings-new" data-feature="ONBN-4" class="underline underline-offset-3">Settings</button>.</p>
  </section>
</main>`,
});

for (const f of frames) {
  fs.writeFileSync(path.join(OUT, `${f.id}.html`), frame(f));
  console.log('wrote', f.id, f.tag);
}
fs.writeFileSync(path.join(OUT, '..', 'new-frames.map.json'), JSON.stringify(MAP, null, 1));
