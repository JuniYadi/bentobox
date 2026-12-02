// Adds `tag` to every frame and registers the -NEW frames. Idempotent.
import fs from 'fs';
const p = new URL('./frames.json', import.meta.url);
const d = JSON.parse(fs.readFileSync(p));
const OLD = { 'project-tree-shadcn':'TREE-01','project-tree-plan-approve':'PLAN-01','agent-detail':'AGENT-01','settings-teams':'SET-01','chat':'CHAT-01','composer-picker':'PICK-01','settings-harnesses':'SET-02','chat-v2':'CHAT-02','agent-progress':'PROG-01','github-detail':'GH-01','onboarding-and-dialogs':'ONB-01','plan-and-worktree':'WT-01' };
const F = (id, title, trigger, behavior, extra = {}) => ({ id, title, trigger, behavior, ...extra });
const NEW = [
 { id:'onboarding-new', tag:'ONB-01-NEW', title:'First run', group:'simple-v1', pos:[3140,80], notes:'Only the welcome card until the first project exists. Shows which agents are ready so hand-off is possible from day one.',
   links:[{to:'chat-new',label:'Add project'},{to:'settings-new',label:'Settings'}],
   features:[F('ONBN-1','Add project','Click Add project','Opens the folder picker; on success shows the shell with the new project and one empty session.',{states:['loading: button disabled while the folder is read','error: inline message under the button']}),
             F('ONBN-2','Agents found','Shown on load','Lists every agent with Ready, Sign in or Not installed, read from detection.',{data:'agent detection (existing harness status)'}),
             F('ONBN-3','Sign in','Click Sign in','Starts that agent\'s own login flow.'),
             F('ONBN-4','Settings link','Click Settings','Opens Settings → Agents.')]},
 { id:'chat-new', tag:'CHAT-01-NEW', title:'Chat', group:'simple-v1', pos:[3140,1100], notes:'Chat with no modes. Header shows the agent working now and a Hand off button; composer is agent picker, ⋯ and Send.',
   links:[{to:'handoff-new',label:'Hand off'},{to:'agent-new',label:'Agents panel'},{to:'github-detail',label:'View diff'},{to:'composer-picker',label:'Agent picker'}],
   features:[F('CHATN-1','Tool activity','Click "Used N tools"','Expands readable steps for that turn; collapsed by default.'),
             F('CHATN-2','Hand off','Click Hand off in the top bar','Opens the hand-off dialog for this session. Hidden while no agent has run.',{rules:['Disabled while a permission request is unanswered']}),
             F('CHATN-3','Changed files card','Appears after an agent edits files','Shows the file, +/− counts and a View diff action that opens the diff.'),
             F('CHATN-4','Message box','Type and press Enter','Sends to the current agent. Shift+Enter inserts a newline. @agent or @team routes this message elsewhere.'),
             F('CHATN-5','Agent picker','Click the agent chip','Opens the picker to change agent, model and effort for the next message.'),
             F('CHATN-6','More options','Click ⋯','Menu: Run in worktree, Concise replies, Show tool activity, Team (only if teams exist).'),
             F('CHATN-7','Send / Stop','Click Send, or Stop while running','One submit path. Becomes Stop while an agent is running.'),
             F('CHATN-8','Permission request','Appears when an agent asks','Pinned above the box. Allow and Deny disable while the answer is sent.')]},
 { id:'handoff-new', tag:'HAND-01-NEW', title:'Hand off to another agent', group:'simple-v1', pos:[3140,2120], notes:'One dialog to move a session to another agent: pick agent, say what to bring, optional note.',
   links:[{to:'chat-new',label:'Hand off'}],
   features:[F('HANDN-1','Choose agent','Open the dialog','Lists agents other than the current one. Not-ready agents are shown but cannot be selected, with the reason.',{data:'agent detection'}),
             F('HANDN-2','Model and effort','Change the selects','Defaults to the agent\'s default model and effort from Settings.'),
             F('HANDN-3','Bring along','Toggle options and edit the note','Summary and changed files are on by default; full transcript is off. The note is added to the first message the new agent receives.'),
             F('HANDN-4','Hand-off marker','After hand off','A divider in the conversation records who handed to whom and what was carried.'),
             F('HANDN-5','Hand off','Click Hand off to <agent>','Stops the current agent, creates the next turn for the chosen agent in the same branch or worktree, and shows the marker.',{states:['loading: button disabled while the first agent stops','error: dialog stays open with the reason']}),
             F('HANDN-6','Cancel / close','Click Cancel or Escape','Closes the dialog with no change.')]},
 { id:'plan-new', tag:'PLAN-01-NEW', title:'Plan across agents', group:'simple-v1', pos:[3140,3140], notes:'Inline plan card. Each step shows which agent runs it and can be changed before it starts.',
   links:[{to:'handoff-new',label:'Hand off'}],
   features:[F('PLANN-1','Plan card','Appears when the agent proposes multi-step work','Shows numbered steps with state: done, running, waiting.'),
             F('PLANN-2','Step agent','Click the agent chip on a waiting step','Changes the agent for that step. Disabled once the step has started; use Hand off instead.'),
             F('PLANN-3','Edit','Click Edit','Step titles, agents and order become inputs inside the card.'),
             F('PLANN-4','Stop','Click Stop','Stops the running step and keeps the rest waiting.')]},
 { id:'agent-new', tag:'AGENT-01-NEW', title:'Agents in this session', group:'simple-v1', pos:[3140,4160], notes:'Right panel (closed by default). Shows the agent working now, earlier agents and changed files.',
   links:[{to:'handoff-new',label:'Hand off'}],
   features:[F('AGENTN-1','Current agent','Panel open','Shows agent, model, effort, what it is doing and elapsed time.'),
             F('AGENTN-2','Hand off','Click Hand off','Opens the hand-off dialog.'),
             F('AGENTN-3','Stop','Click Stop','Asks for confirmation, then stops the agent.'),
             F('AGENTN-4','Earlier agents','After a hand off','Lists agents that ran before in this session and when they were handed off.'),
             F('AGENTN-5','Close panel','Click ×','Closes the panel; the choice persists.'),
             F('AGENTN-6','Changed files','Click a file','Opens its diff.')]},
 { id:'settings-new', tag:'SET-01-NEW', title:'Settings · Agents', group:'simple-v1', pos:[3140,5180], notes:'Five-section Settings. Agents page: one card per agent plus hand-off defaults.',
   links:[{to:'chat-new',label:'Done'}],
   features:[F('SETN-1','Done','Click Done','Returns to the previous session.'),
             F('SETN-2','Agent card','Per detected agent','Enable switch, default model and effort, status. Changes save immediately.'),
             F('SETN-3','Sign in','Click Sign in on a card','Starts that agent\'s own login flow.'),
             F('SETN-4','Advanced','Click Advanced','Reveals executable path, concurrency, per-model effort and adapter launcher for that agent.'),
             F('SETN-5','Hand-off defaults','Change the choice','Sets whether a failed or out-of-quota agent asks you or hands off automatically, and what is brought along.',{open:'Should automatic hand-off be allowed at all in v1, or ask-only?'})]},
];
const SHELL = {
 'SHELL-1':F('SHELL-1','Search sessions','Click or press ⌘K','Opens the search palette over all projects and sessions.'),
 'SHELL-2':F('SHELL-2','Add project','Click +','Opens the folder picker and adds the project to the list.'),
 'SHELL-3':F('SHELL-3','Session list','Click a session','Opens that session. Dot shows state; the letters show the agent working on it.'),
 'SHELL-4':F('SHELL-4','New session','Click New session','Creates an empty session in the project.'),
 'SHELL-5':F('SHELL-5','Settings','Click Settings','Opens Settings.'),
 'SHELL-6':F('SHELL-6','Agent status','Click the status dot','Popover lists each agent\'s readiness, quota and gh status.'),
 'SHELL-7':F('SHELL-7','Toggle right panel','Click the panel icon or press ⌥⌘B','Opens or closes the Agents panel; the choice persists.'),
};
const DEFS = Object.fromEntries(NEW.flatMap(n => n.features).map(x => [x.id, x]));
Object.assign(DEFS, SHELL);
const MAP = JSON.parse(fs.readFileSync(new URL('./new-frames.map.json', import.meta.url)));
for (const n of NEW) for (const [nid, oid] of Object.entries(MAP[n.id] || {})) n.features.push({ ...DEFS[oid], id: nid, ...(DEFS[oid].open ? {} : {}) });
const byId = new Map(d.frames.map(f => [f.id, f]));
for (const [id, tag] of Object.entries(OLD)) { const f = byId.get(id); f.tag = tag; f.title = f.title.replace(/^[A-Z0-9]+-\d+(-NEW)? · /, ''); f.title = `${tag} · ${f.title}`; }
for (const n of NEW) {
  const f = { id:n.id, tag:n.tag, title:`${n.tag} · ${n.title}`, file:`frames/${n.id}.html`, group:n.group, viewport:{width:1440,height:900}, position:{x:n.pos[0],y:n.pos[1]}, status:'draft', notes:n.notes, links:n.links, features:n.features };
  if (byId.has(n.id)) Object.assign(byId.get(n.id), f); else d.frames.push(f);
}
d.entry = 'chat-new';
fs.writeFileSync(p, JSON.stringify(d, null, 2) + '\n');
