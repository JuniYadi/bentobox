# Changelog

All notable changes to BentoBox are documented here. This file is generated from
Conventional Commits by `scripts/changelog.ts` (run automatically by `bun run bump`); do not edit by hand.

## [0.11.0] - 2026-12-30

### Features

- **ADR-0052**: native-looking sidebar with Show more, Recents and PR badges ([#225](https://github.com/JuniYadi/bentobox/pull/225))
- **ADR-0020**: send advertised slash commands unchanged ([#224](https://github.com/JuniYadi/bentobox/pull/224))
- **ADR-0057**: hide older tool steps until asked for ([#223](https://github.com/JuniYadi/bentobox/pull/223))
- **ADR-0013**: bump GitHub Actions versions ([#222](https://github.com/JuniYadi/bentobox/pull/222))

## [0.10.4] - 2026-12-28

### Features

- **ADR-0057**: show turn activity as a status line, step timeline and plan ([#220](https://github.com/JuniYadi/bentobox/pull/220))
- **ADR-0096**: show long pastes as chips, send huge ones as files ([#214](https://github.com/JuniYadi/bentobox/pull/214))

## [0.10.3] - 2026-12-24

### Features

- **ADR-0048**: support pasting files and images from clipboard into composer ([#212](https://github.com/JuniYadi/bentobox/pull/212))

### Chores

- add static landing page and GitHub Pages workflow ([#211](https://github.com/JuniYadi/bentobox/pull/211))

## [0.10.2] - 2026-12-23

### Bug Fixes

- **ADR-0016**: sort project sessions by last activity without reordering projects ([#208](https://github.com/JuniYadi/bentobox/pull/208))
- **ADR-0013**: relaunch macOS app after exit to avoid duplicate Dock icon ([#209](https://github.com/JuniYadi/bentobox/pull/209))

## [0.10.1] - 2026-12-22

### Features

- **ADR-0095**: route Jira issue links in chat to right panel ([#205](https://github.com/JuniYadi/bentobox/pull/205))

### Bug Fixes

- **ADR-0016, ADR-0022**: resolve failing Rust and frontend CI tests ([#206](https://github.com/JuniYadi/bentobox/pull/206))

## [0.10.0] - 2026-12-22

### Features

- **ADR-0095**: add native Atlassian Jira REST API integration ([#203](https://github.com/JuniYadi/bentobox/pull/203))
- **ADR-0076**: add preview mode for markdown files in file editor tab ([#202](https://github.com/JuniYadi/bentobox/pull/202))

## [0.9.3] - 2026-12-22

### Bug Fixes

- **ADR-0017, ADR-0018**: overlay reply copy button and stream ACP chunks live ([#200](https://github.com/JuniYadi/bentobox/pull/200))
- **ADR-0012, ADR-0085**: isolate MCP token role per agent ([#199](https://github.com/JuniYadi/bentobox/pull/199))

## [0.9.2] - 2026-12-21

### Features

- **ADR-0073**: compact thinking, tool activity, and sub-agent UI ([#197](https://github.com/JuniYadi/bentobox/pull/197))

### Bug Fixes

- **ADR-0072**: show Ready for review button on draft PRs and toggle diff on filename click ([#196](https://github.com/JuniYadi/bentobox/pull/196))

## [0.9.1] - 2026-12-20

### Features

- **ADR-0037**: send native OS notifications when a session finishes or fails ([#194](https://github.com/JuniYadi/bentobox/pull/194))
- **ADR-0082**: streamline Cmd+N new-session flow with project defaults and 1-9 quick pick ([#193](https://github.com/JuniYadi/bentobox/pull/193))

### Bug Fixes

- **ADR-0018**: cancel running task when switching harness mid-session ([#192](https://github.com/JuniYadi/bentobox/pull/192))

## [0.9.0] - 2026-12-20

### Features

- **ADR-0081, ADR-0082**: add sticky sessions and Cmd+N project picker modal ([#190](https://github.com/JuniYadi/bentobox/pull/190))
- **ADR-0013**: show changelog range and full changelog in updater ([#188](https://github.com/JuniYadi/bentobox/pull/188))

### Refactoring

- **ADR-0090**: silence non-macOS compiler warnings in preview ([#189](https://github.com/JuniYadi/bentobox/pull/189))

### Chores

- enable macOS ad-hoc signing in tauri.conf.json ([#187](https://github.com/JuniYadi/bentobox/pull/187))

## [0.8.3] - 2026-12-19

### Bug Fixes

- **ADR-0093**: bump LATEST_SCHEMA_VERSION to 25 ([#184](https://github.com/JuniYadi/bentobox/pull/184))
- **ADR-0070**: stop long chats from jumping to the first message ([#166](https://github.com/JuniYadi/bentobox/pull/166))

### Tests

- **ADR-0013**: run tests on PRs and gate releases on them ([#185](https://github.com/JuniYadi/bentobox/pull/185))

## [0.8.2] - 2026-12-19

### Features

- **ADR-0094**: add one-shot terminal run and animated code copy feedback ([#180](https://github.com/JuniYadi/bentobox/pull/180))

### Bug Fixes

- **ADR-0057**: render agent detail tools with ToolActivity and unwrap legacy omp outputs ([#182](https://github.com/JuniYadi/bentobox/pull/182))
- **ADR-0057**: dispatch tool parsing by harness for omp task and wait ([#181](https://github.com/JuniYadi/bentobox/pull/181))

## [0.8.1] - 2026-12-16

### Features

- **ADR-0093**: add per-rule shell operators toggle with global allow-all override ([#177](https://github.com/JuniYadi/bentobox/pull/177))
- **ADR-0034, ADR-0048, ADR-0060, ADR-0030**: preserve user chat newlines, preview attached images, and wrap file review at 80 chars ([#175](https://github.com/JuniYadi/bentobox/pull/175))

### Bug Fixes

- **ADR-0081**: only auto-archive PR-associated sessions on merge ([#178](https://github.com/JuniYadi/bentobox/pull/178))
- **ADR-0081**: show sub-repo name in right sidebar item header ([#176](https://github.com/JuniYadi/bentobox/pull/176))

## [0.8.0] - 2026-12-16

### Features

- **ADR-0081**: reveal right panel immediately with real-component skeleton ([#171](https://github.com/JuniYadi/bentobox/pull/171))
- **ADR-0079**: allow opt-in shell operator matching with warning ([#170](https://github.com/JuniYadi/bentobox/pull/170))
- **ADR-0091**: move ScrollRail to left with active emphasis, previews, and jump button contrast ([#169](https://github.com/JuniYadi/bentobox/pull/169))
- **ADR-0090**: add in-app browser preview in right panel ([#165](https://github.com/JuniYadi/bentobox/pull/165))
- **ADR-0061**: per-project right panel width, full-width mode and tab shortcuts ([#156](https://github.com/JuniYadi/bentobox/pull/156))

### Bug Fixes

- **ADR-0092**: preserve key names and skip placeholder values in redaction ([#173](https://github.com/JuniYadi/bentobox/pull/173))
- **ADR-0068**: preserve file:// links and worktree paths for markdown file preview ([#172](https://github.com/JuniYadi/bentobox/pull/172))
- **ADR-0081**: track agent-opened PRs to sessions and auto-archive on merge ([#168](https://github.com/JuniYadi/bentobox/pull/168))
- **ADR-0081**: scope right-panel PR/issue tab IDs by repo and persist URL ([#167](https://github.com/JuniYadi/bentobox/pull/167))

## [0.7.1] - 2026-12-14

### Features

- **ADR-0018**: group nested tool calls by parent_tool_call_id ([#163](https://github.com/JuniYadi/bentobox/pull/163))

### Bug Fixes

- **ADR-0057**: show latest 3 tool calls and colorize file changes ([#162](https://github.com/JuniYadi/bentobox/pull/162))

## [0.7.0] - 2026-12-14

### Features

- **ADR-0052**: add project focus mode and hide/unhide drawer ([#160](https://github.com/JuniYadi/bentobox/pull/160))
- **ADR-0089**: support concise sub-agent titles ([#159](https://github.com/JuniYadi/bentobox/pull/159))
- **ADR-0088**: extend ACP permission rules to MCP tool calls ([#158](https://github.com/JuniYadi/bentobox/pull/158))
- **ADR-0085**: MCP Catalog and Skills Across Harnesses ([#157](https://github.com/JuniYadi/bentobox/pull/157))

### Bug Fixes

- **ADR-0005**: stop redacting prose that only mentions credential words ([#155](https://github.com/JuniYadi/bentobox/pull/155))

## [0.6.0] - 2026-12-12

### Features

- **ADR-0084**: local usage ledger, models.dev price cache and usage dashboard ([#151](https://github.com/JuniYadi/bentobox/pull/151))

### Bug Fixes

- **ADR-0034**: show the agent's failure reason in the chat error banner ([#153](https://github.com/JuniYadi/bentobox/pull/153))
- **ADR-0083**: honor per-harness concurrency and never hide a waiting message ([#150](https://github.com/JuniYadi/bentobox/pull/150))
- **ADR-0074**: stop terminal stealing prompt focus and draw PromptEditor caret ([#149](https://github.com/JuniYadi/bentobox/pull/149))
- **ADR-0021**: keep expired model catalogs visible and refresh them in the background ([#148](https://github.com/JuniYadi/bentobox/pull/148))

### Documentation

- propose ADR-0085 MCP catalog and skills, ADR-0086 data durability and retention, ADR-0087 open log folder ([#152](https://github.com/JuniYadi/bentobox/pull/152))

## [0.5.0] - 2026-12-10

### Features

- **ADR-0012**: require context gathering and handoff guidance in routing note ([#146](https://github.com/JuniYadi/bentobox/pull/146))
- **ADR-0037**: spotlight two-pane command palette and multi-step flows ([#145](https://github.com/JuniYadi/bentobox/pull/145))
- **ADR-0074**: run chat shell code blocks in right-sidebar terminal and send output ([#144](https://github.com/JuniYadi/bentobox/pull/144))
- **ADR-0005**: add masked diagnostic logging with tauri-plugin-log ([#143](https://github.com/JuniYadi/bentobox/pull/143))
- **ADR-0081**: auto-archive session on PR merge and URL-based GitHub link routing ([#140](https://github.com/JuniYadi/bentobox/pull/140))
- **ADR-0016**: support custom drag-and-drop project ordering ([#135](https://github.com/JuniYadi/bentobox/pull/135))

### Bug Fixes

- **ADR-0004**: set CREATE_NO_WINDOW on background commands ([#142](https://github.com/JuniYadi/bentobox/pull/142))
- **ADR-0068**: improve file link opening and add Open file action ([#141](https://github.com/JuniYadi/bentobox/pull/141))
- **ADR-0068**: place right panel + button inline with tabs ([#139](https://github.com/JuniYadi/bentobox/pull/139))
- **ADR-0076**: preserve draft prompt focus and simplify status bar ([#136](https://github.com/JuniYadi/bentobox/pull/136))

## [0.4.0] - 2026-12-09

### Features

- **ADR-0076**: support center tab reordering and cross-pane file tab drag-and-drop ([#133](https://github.com/JuniYadi/bentobox/pull/133))
- **ADR-0030**: add compact 10-theme picker cards with 5 light and 5 dark presets ([#132](https://github.com/JuniYadi/bentobox/pull/132))
- **ADR-0030**: add curated theme presets (Tokyo Night, Catppuccin, Nord, Rose Pine, Gruvbox) ([#130](https://github.com/JuniYadi/bentobox/pull/130))
- **ADR-0079**: add client-side ACP permission rules, scoped Always Allow, and history ([#128](https://github.com/JuniYadi/bentobox/pull/128))
- **ADR-0068**: show repo name in GitHub refresh header and lead rows with item ID ([#126](https://github.com/JuniYadi/bentobox/pull/126))

### Bug Fixes

- **ADR-0030**: allow curated theme presets in backend settings validation ([#131](https://github.com/JuniYadi/bentobox/pull/131))
- **ADR-0076**: add tab context menu, overflow scrolling, compact width, and archive cleanup ([#129](https://github.com/JuniYadi/bentobox/pull/129))
- **ADR-0055**: update pi harness package and npm --ignore-scripts flag ([#127](https://github.com/JuniYadi/bentobox/pull/127))
- **ADR-0013**: fix 24h update check scheduling, render markdown changelog, and add sidebar update icon ([#125](https://github.com/JuniYadi/bentobox/pull/125))
- **ADR-0057**: unwrap structured rawOutput in tool_call events ([#124](https://github.com/JuniYadi/bentobox/pull/124))

## [0.3.0] - 2026-12-09

### Features

- **ADR-0078**: first-class Git operations UI and backend ([#121](https://github.com/JuniYadi/bentobox/pull/121))
- **ADR-0077**: master-detail layout and progressive disclosure for harnesses settings ([#116](https://github.com/JuniYadi/bentobox/pull/116))
- **ADR-0076**: center-pane tabs for chats, editable files and git diffs ([#115](https://github.com/JuniYadi/bentobox/pull/115))

### Bug Fixes

- **ADR-0076**: keep prompt editor focused when materializing a draft session ([#122](https://github.com/JuniYadi/bentobox/pull/122))
- **ADR-0027**: preserve newlines in permission operations and omit diff notice for non-edit tools ([#120](https://github.com/JuniYadi/bentobox/pull/120))
- **ADR-0073**: keep Reasoning above ToolActivity with a single Stop button ([#119](https://github.com/JuniYadi/bentobox/pull/119))
- **ADR-0057**: preview 4 rows on finish, allow running expand, unwrap long commands ([#118](https://github.com/JuniYadi/bentobox/pull/118))
- **ADR-0018**: switch harness cleanly from review task ([#117](https://github.com/JuniYadi/bentobox/pull/117))
- **ADR-0058**: anchor the final answer only when taller than the viewport ([#114](https://github.com/JuniYadi/bentobox/pull/114))

## [0.2.0] - 2026-12-08

### Features

- **ADR-0075**: run gh as a per-project account and add a default-account button ([#112](https://github.com/JuniYadi/bentobox/pull/112))
- **ADR-0074**: add Terminal and SSH tabs to the right panel ([#109](https://github.com/JuniYadi/bentobox/pull/109))

### Bug Fixes

- **ADR-0052**: hide composer when no session or draft is open ([#111](https://github.com/JuniYadi/bentobox/pull/111))
- **ADR-0070**: ease out the anchor spacer when a turn finishes ([#108](https://github.com/JuniYadi/bentobox/pull/108))

### Documentation

- README screenshots, issue templates and sidebar icon ([#107](https://github.com/JuniYadi/bentobox/pull/107))

### Chores

- remove unused tauri.svg and vite.svg template assets ([#110](https://github.com/JuniYadi/bentobox/pull/110))
- add CHANGELOG.md, SECURITY.md and changelog generation on version bump ([#106](https://github.com/JuniYadi/bentobox/pull/106))

## [0.1.0] - 2026-12-07

### Features

- **ADR-0073**: chat Reasoning, Terminal, Suggestions and Context card ([#104](https://github.com/JuniYadi/bentobox/pull/104))
- **ADR-0071**: separate dev and release database ([#101](https://github.com/JuniYadi/bentobox/pull/101))
- **ADR-0070**: collapsible long content, scroll navigation, Subagent trace card ([#100](https://github.com/JuniYadi/bentobox/pull/100))

### Bug Fixes

- **ADR-0027**: tint unified right-panel PR and issue tabs by GitHub state ([#102](https://github.com/JuniYadi/bentobox/pull/102))

### Documentation

- **ADR-0072**: propose PR view cards, diff preview and action menu ([#103](https://github.com/JuniYadi/bentobox/pull/103))

## [0.0.16] - 2026-12-07

### Features

- **ADR-0068**: unified right-panel tabs, GitHub cache and auto refresh ([#98](https://github.com/JuniYadi/bentobox/pull/98))
- **ADR-0067**: file tree context menu, @ file suggestions, preview line numbers and size ([#96](https://github.com/JuniYadi/bentobox/pull/96))
- **ADR-0066**: composer menu cleanup, auto-compact and a persistent context ring ([#95](https://github.com/JuniYadi/bentobox/pull/95))

### Bug Fixes

- **ADR-0065**: worktree branches from origin/main; warn on dirty checkout ([#94](https://github.com/JuniYadi/bentobox/pull/94))
- **ADR-0064**: resize handle, dark scrollbar, Files tab ignored default and refresh spinner ([#93](https://github.com/JuniYadi/bentobox/pull/93))

### Refactoring

- **ADR-0066**: collapse top bar buttons to icons on small screens ([#97](https://github.com/JuniYadi/bentobox/pull/97))

## [0.0.15] - 2026-12-07

### Features

- **ADR-0063**: show session usage in the status bar and task usage only in the agent panel ([#91](https://github.com/JuniYadi/bentobox/pull/91))
- **ADR-0060**: read-only Files tab with a lazy file tree and preview ([#89](https://github.com/JuniYadi/bentobox/pull/89))

### Bug Fixes

- **ADR-0013, ADR-0021**: ignore idle agents on update, seed draft picker from project defaults, serve stale model catalog while revalidating ([#87](https://github.com/JuniYadi/bentobox/pull/87))

### Documentation

- propose ADR-0062 to edit files in the Files tab ([#90](https://github.com/JuniYadi/bentobox/pull/90))

### Tests

- **ADR-0017, ADR-0018**: repair two stale runner tests ([#88](https://github.com/JuniYadi/bentobox/pull/88))

## [0.0.14] - 2026-12-06

### Bug Fixes

- **ADR-0057**: label tool rows from the ACP call's rawInput and title, not only its location ([#85](https://github.com/JuniYadi/bentobox/pull/85))
- **ADR-0061**: keep the composer aligned with messages when the agent rail is visible ([#84](https://github.com/JuniYadi/bentobox/pull/84))

## [0.0.13] - 2026-12-06

### Features

- **ADR-0057, ADR-0058, ADR-0059**: migrate chat UI to shadcn AI Elements recipes ([#82](https://github.com/JuniYadi/bentobox/pull/82))
- **ADR-0055**: harness update check and terminal-based install ([#80](https://github.com/JuniYadi/bentobox/pull/80))

### Bug Fixes

- **ADR-0056**: stop queued tasks, evict idle agents, and route @harness through the main agent ([#81](https://github.com/JuniYadi/bentobox/pull/81))

## [0.0.12] - 2026-12-05

### Features

- **ADR-0054**: merge composer Write/Preview into a CodeMirror live-preview editor ([#77](https://github.com/JuniYadi/bentobox/pull/77))

### Bug Fixes

- **ADR-0052**: enable attachments in session drafts ([#78](https://github.com/JuniYadi/bentobox/pull/78))

## [0.0.11] - 2026-12-05

### Features

- **ADR-0053**: animate live agent activity and add stop controls ([#74](https://github.com/JuniYadi/bentobox/pull/74))
- **ADR-0052**: implement sidebar drafts and controls ([#73](https://github.com/JuniYadi/bentobox/pull/73))

## [0.0.10] - 2026-12-05

### Features

- **ADR-0051**: show indicator-only status bar items with tooltip details ([#71](https://github.com/JuniYadi/bentobox/pull/71))
- **ADR-0050**: add Markdown preview and diff colors ([#70](https://github.com/JuniYadi/bentobox/pull/70))

## [0.0.9] - 2026-12-05

### Features

- **ADR-0049, ADR-0018**: keep the conversation in the session, brief sub-agents, surface compaction ([#68](https://github.com/JuniYadi/bentobox/pull/68))

### Bug Fixes

- **ADR-0021**: cache ACP models and improve composer ([#67](https://github.com/JuniYadi/bentobox/pull/67))

## [0.0.8] - 2026-12-04

### Features

- **ADR-0046, ADR-0047, ADR-0048**: add agent rail actions and attachments ([#65](https://github.com/JuniYadi/bentobox/pull/65))
- **ADR-0045**: register Antigravity (`agy acp`) as a native ACP harness ([#64](https://github.com/JuniYadi/bentobox/pull/64))
- **ADR-0044**: sub-agent rail, kept prompt and one result row ([#62](https://github.com/JuniYadi/bentobox/pull/62))

### Bug Fixes

- **ADR-0013**: write latest.json once, after every build ([#61](https://github.com/JuniYadi/bentobox/pull/61))

### Documentation

- record agy ACP research and propose ADR-0045 for the Antigravity harness ([#63](https://github.com/JuniYadi/bentobox/pull/63))

## [0.0.7] - 2026-12-03

### Features

- **ADR-0043**: pinned merge status and a split merge button with a remembered method ([#59](https://github.com/JuniYadi/bentobox/pull/59))
- **ADR-0043**: merge, squash or rebase a pull request from its GitHub tab ([#58](https://github.com/JuniYadi/bentobox/pull/58))
- **ADR-0036**: GitHub dynamic tabs, plus ADR-0043 PR merge proposal ([#57](https://github.com/JuniYadi/bentobox/pull/57))

## [0.0.6] - 2026-12-03

### Features

- **ADR-0013**: check for updates in the background and prompt the user (v0.0.6) ([#56](https://github.com/JuniYadi/bentobox/pull/56))

## [0.0.5] - 2026-12-03

### Features

- **ADR-0012**: multi-route sub-agents that report back to the main agent ([#54](https://github.com/JuniYadi/bentobox/pull/54))
- **ADR-0040**: simplify the chat composer and unblock sessions after a failed run ([#53](https://github.com/JuniYadi/bentobox/pull/53))

## [0.0.4] - 2026-12-02

### Features

- **ADR-0038**: show worktree branch and scoped diff ([#50](https://github.com/JuniYadi/bentobox/pull/50))
- **ADR-0038, ADR-0030, ADR-0028**: protect worktrees and complete UI contracts ([#49](https://github.com/JuniYadi/bentobox/pull/49))
- **ADR-0028, ADR-0038**: read-only orchestrator revision and handoff dispatch ([#44](https://github.com/JuniYadi/bentobox/pull/44))
- **ADR-0039**: UI inspection with Tauri MCP bridge and Playwright MCP ([#42](https://github.com/JuniYadi/bentobox/pull/42))
- **ADR-0032**: always show the Auto mode control in the composer ([#43](https://github.com/JuniYadi/bentobox/pull/43))
- **ADR-0038, ADR-0028**: plan editor, worktree popover, project defaults and handoff modal ([#41](https://github.com/JuniYadi/bentobox/pull/41))
- **ADR-0034, ADR-0031**: chat v2 with Markdown, quiet activity, retry and usage popover ([#40](https://github.com/JuniYadi/bentobox/pull/40))
- **ADR-0030, ADR-0033**: settings sections, keybindings and worktree prune ([#39](https://github.com/JuniYadi/bentobox/pull/39))
- **ADR-0035, ADR-0029**: unified agent progress panel ([#37](https://github.com/JuniYadi/bentobox/pull/37))
- **ADR-0032, ADR-0022**: composer picker mode config and live catalogs ([#38](https://github.com/JuniYadi/bentobox/pull/38))
- **ADR-0037, ADR-0027**: onboarding, dialogs, search palette, row menus and notifications ([#36](https://github.com/JuniYadi/bentobox/pull/36))
- **ADR-0036, ADR-0027**: GitHub issue and PR detail, filters and agent actions ([#34](https://github.com/JuniYadi/bentobox/pull/34))
- **ADR-0024, ADR-0025, ADR-0022, ADR-0012**: two-pane harness picker with effort and favorites, harness path overrides ([#29](https://github.com/JuniYadi/bentobox/pull/29))

### Bug Fixes

- **ADR-0027, ADR-0028, ADR-0033**: restore navigation controls ([#48](https://github.com/JuniYadi/bentobox/pull/48))
- **ADR-0027, ADR-0030, ADR-0029**: show accurate agent activity ([#47](https://github.com/JuniYadi/bentobox/pull/47))
- **ADR-0038, ADR-0028, ADR-0035**: restore handoff and plan workflows ([#46](https://github.com/JuniYadi/bentobox/pull/46))
- **ADR-0028, ADR-0036, ADR-0035, ADR-0030**: restore screen contracts ([#45](https://github.com/JuniYadi/bentobox/pull/45))
- **ADR-0026**: preserve worktrees and queued prompts safely ([#35](https://github.com/JuniYadi/bentobox/pull/35))
- **ADR-0026**: precheck bugs B1-B10 and chat extraction ([#33](https://github.com/JuniYadi/bentobox/pull/33))

### Refactoring

- **ADR-0038**: build without dev-only libc dependency ([#51](https://github.com/JuniYadi/bentobox/pull/51))
- **ADR-0023**: drop unused mut on shell stdout binding ([#31](https://github.com/JuniYadi/bentobox/pull/31))

### Documentation

- accept ADR-0027 to ADR-0038 and ADR-0022.D3, resolve frame overlaps ([#32](https://github.com/JuniYadi/bentobox/pull/32))
- ADR-0026 precheck backlog, must-fix UX, 12 design frames with feature specs ([#30](https://github.com/JuniYadi/bentobox/pull/30))

## [0.0.3] - 2026-11-29

### Bug Fixes

- **ADR-0023**: import login shell PATH so GUI launches detect harnesses ([#28](https://github.com/JuniYadi/bentobox/pull/28))

## [0.0.2] - 2026-11-29

### Features

- **ADR-0013**: sign macOS and Windows builds, opt-in signed updates ([#26](https://github.com/JuniYadi/bentobox/pull/26))
- **ADR-0011, ADR-0012**: teams with fallback chains, generated teams, inline @route syntax ([#25](https://github.com/JuniYadi/bentobox/pull/25))
- **ADR-0016, ADR-0018, ADR-0020, ADR-0021**: match UI to frames, chat frame, plain prompt, per-session model picker ([#22](https://github.com/JuniYadi/bentobox/pull/22))
- **ADR-0018, ADR-0019**: chat-first agent sessions and native project picker ([#21](https://github.com/JuniYadi/bentobox/pull/21))
- **ADR-0017**: run approved plan tasks as ACP agents ([#20](https://github.com/JuniYadi/bentobox/pull/20))
- **ADR-0016**: plan card, sub-agent detail, settings view ([#17](https://github.com/JuniYadi/bentobox/pull/17))
- **ADR-0016**: shadcn foundation and window-sized app shell ([#16](https://github.com/JuniYadi/bentobox/pull/16))
- **ADR-0010, ADR-0002**: orchestrator-only sessions, plan gate, usage vs quota ([#14](https://github.com/JuniYadi/bentobox/pull/14))
- **ADR-0003, ADR-0004, ADR-0007**: worktrees, auth status, handoff ([#9](https://github.com/JuniYadi/bentobox/pull/9))

### Documentation

- accept ADR-0017 run agents over ACP ([#19](https://github.com/JuniYadi/bentobox/pull/19))
- propose ADR-0017 run agents over ACP ([#18](https://github.com/JuniYadi/bentobox/pull/18))
- propose ADR-0016 UI from approved design frames ([#15](https://github.com/JuniYadi/bentobox/pull/15))
- accept ADR-0014 and ADR-0015 ([#13](https://github.com/JuniYadi/bentobox/pull/13))
- propose ADR-0014 window geometry and ADR-0015 build footprint ([#10](https://github.com/JuniYadi/bentobox/pull/10))
- accept ADR-0013 release pipeline ([#6](https://github.com/JuniYadi/bentobox/pull/6))
- accept ADRs 0010-0012, design system v2 ([#4](https://github.com/JuniYadi/bentobox/pull/4))

### Chores

- gitignore screenshoots/ and .worktrees/ ([#24](https://github.com/JuniYadi/bentobox/pull/24))
- add BentoBox app icon set and favicon ([#23](https://github.com/JuniYadi/bentobox/pull/23))
- **deps**: bump actions/setup-node from 4 to 7 ([#12](https://github.com/JuniYadi/bentobox/pull/12))
- **deps**: bump actions/checkout from 4 to 7 ([#11](https://github.com/JuniYadi/bentobox/pull/11))
- trim debug info in dev profile to cut target/ size ([#8](https://github.com/JuniYadi/bentobox/pull/8))
- open main window maximized with sane minimum size ([#7](https://github.com/JuniYadi/bentobox/pull/7))

## [0.0.1] - 2026-11-28

### Features

- **ADR-0009**: implement three-column desktop layout with mode switcher and github bridge (7530744)

### Documentation

- ADR-0013 release pipeline + version 0.0.1 ([#3](https://github.com/JuniYadi/bentobox/pull/3))
- add design system specification and tokens (ea7d8cd)
- accept foundational ADRs 0001 through 0009 (d1ba5fc)

### Chores

- add release build workflow for Tauri bundles ([#2](https://github.com/JuniYadi/bentobox/pull/2))
- initialize repository with decision-protocol and foundational ADRs (3222843)

