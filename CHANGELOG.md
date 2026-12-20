# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [7.15.2] - 2026-12-21

### Fixed

- **Task-trace eviction no longer swaps victims between tasks that finish in
  the same millisecond.** The eviction order was `(finishedAt, taskId)`, with
  the task id's lexicographic order breaking ties — but the capacity contract
  (keep the most recent 500 terminal records) is asserted in dispatch order.
  When two tasks shared a `finishedAt`, the tie-break could pick the
  later-dispatched one for eviction, shifting the boundary by one: on a fast
  CI runner (Node 22), the `trace-capacity` probe failed intermittently with
  "the 99th oldest record is still in memory" (reproduced 1-in-5 on a clean
  tree at Node 22.23.0; the local machine was slow enough to never hit it).
  The registry now stamps every record with a monotonic submission sequence
  and evicts by `(finishedAt, submission order)` — dispatch order is the
  eviction order. Restored records get their sequence from the readdir load
  order, which stays deterministic within a process. The tie-break probe was
  corrected to assert submission order (the contract written precisely, not
  loosened); the spec decision 29 and both status pages were updated to match.
  Verified: 8 consecutive `task.test.ts` runs green on Node 22.23.0, full
  `pnpm test` 399 tests green on both Node 26 and Node 22, mutation gate
  139/139 killed.

## [7.15.1] - 2026-11-15

### Fixed

- **The official DeepSeek OCR tool no longer reports "nothing was recognised" as
  a success.** The official endpoint sometimes answers HTTP 200 while
  recognising no text at all (the page list comes back, but every page body is
  empty — or no page comes back at all). The rendered result now says so
  explicitly, with a trailing notice
  (`（官方没识别出正文——可能是空白页、扫描件识别失败或格式不支持；可重试）`).
  Before, the model only saw a bare page header with an empty body and could
  not tell "the official did not recognise anything" apart from "this document
  really is a blank page".
- **A failed recognition is no longer memorised.** The OCR memory guard used
  to key on "did the official return any page", so a page list with empty
  bodies was cached: the next request for the same file hit the memory and
  never asked the official again, turning one transient failure into a
  permanent conclusion. The guard now uses the same predicate as the notice
  (does any page carry recognised text), so such a result is neither cached
  nor reported as recognised. The quota release is unchanged — the official did
  bill that request.
- **The OCR tool's machine-readable channel now says whether anything was
  recognised.** `structuredContent` carries a `recognized` boolean next to the
  page counts: `pages: 1` cannot tell "one page of text" apart from "the
  official returned one empty page".

## [7.15.0] - 2026-11-15

### Changed

- **The whole test layer was rebuilt on Vitest 5.1.0** (ADR-0029). The 38
  `node:test` probes under `tests/` (5329 lines / 274 cases / 795 assertions)
  were deleted and rewritten as `vitest` probes grouped by face
  (`tests/<face>/*.test.ts`), and `scripts/mutation-check.mjs` became
  `scripts/mutate.mjs`: a registry-driven mutation gate that requires every
  mutant to be killed **by the case named in its `kills` entry** (a probe
  going red for another reason is a false kill and does not count).
- **The blade rule (user-approved `layer-only` scope)**: the _carrier_ (the
  test layer) is rewritten; the _judges_ (2774 lines of hand-written
  business checks — the artifact import gate, the six site gates and their
  counterfactual harness, the grader self-check, five real-machine smoke
  scripts, the Kimi correctness matrix) stay where they are and are called by
  thin adapter probes that assert their exit codes; the _judged_ (product
  code, site sources and artifacts, the Python grader and its fixtures, the
  plugin runtime, assembly and research scripts) is untouched.
- **Seven `vitest` projects** replace the old four-test-suite split: `pi`,
  `output`, `kimi`, `standalone`, `website`, `bench`, `live`. Probes of
  one face can no longer reach into another — that is now enforced by
  configuration rather than by directory convention. `pnpm test` runs the
  four fast faces plus the artifact import gate; `pnpm run test:site`,
  `test:bench` and `test:live` are separate commands, and a missing
  dependency fails loudly instead of skipping.
- **The test suite is not slower than the layer it replaced** — measured
  back-to-back on the same machine (the old `node:test` probes were restored
  into a scratch directory for the comparison): **4.8s** for the old layer
  (274 cases) vs **5.6s** for the Vitest layer (341 cases plus the artifact
  import gate), i.e. `+0.8s` for `+25%` cases and the Kimi correctness matrix
  the old layer never ran. Two real causes were found and fixed: the probes
  used to spawn the **real `pi`** on `PATH` (the version probe pays for a real
  `pi` startup and drags the rest of its file down — the shared fixture now
  installs a fake `pi` at `1.5.2`, the same version as the local `pi`), and the
  8-second Kimi matrix used to share a file with the rest of its face (it is
  now its own probe file, so `vitest` runs it in parallel).
- **The mutation gate is 4.4x faster** — the fast faces (96 mutants) went
  from 326s to 74s without weakening a single judgment: the baseline now
  runs each probe file once instead of once per capability (probes marked
  `alone` — the site counterfactual harness digests the real working tree —
  still run on their own), each mutant
  runs only the case named in its `kills` entry (the attribution verdict is
  unchanged; the full file is still run when that case stays green), and the
  runner calls the `vitest` / `rolldown` binaries directly instead of going
  through `pnpm`. The old gate checked 21 mutants, all on two OCR/Kimi probes —
  the extra wall clock was four times as much work, not slower judging.
- **The full mutation gate passes end to end**: `node scripts/mutate.mjs --all`
  (102 mutants / 58 capabilities / all eight faces) kills **102 / 102** with
  **0** survivors in 1m40s, including the three site-gate counterfactuals.
- **The site counterfactual harness stopped copying 3 GB it never reads**: `bench/ab`
  holds the grader's fixtures plus untracked experiment data that no site gate touches
  (the five gates read `packages/` and the built site only), yet every counterfactual
  case copied the whole tree twice and digested it three times. Pruning `bench/ab` from
  the copy and the digest takes the tree copy from 23.5s to 0.28s and the digest from
  6.4s to 0.27s: the harness's five cases go from ~12min to 5.25s, the site probe's nine
  cases from 984s to 13.7s, and the full mutation gate from 16m26s to **1m40s** (still
  102 / 102 killed, 0 survivors). No verdict changes — every gate still reports the same
  thing, and the harness's own "the unmutated copy must be green" check would have
  shouted if pruning had changed one.
- **CI**: the existing `check` job keeps its three Node legs (22 / 24 / 26)
  and a new `mutations` job (Node 24) runs the mutation gate over the fast
  faces. The `site`, `bench` and `live` faces stay out of CI — they were
  never in CI — and move into the release checklist.

### Added

- `vitest@^5.1.0` as the only new direct dependency (its `vite@8` pulls
  `rolldown ~1.2.18`, already in this repository's tree).
- **Verified baseline (2026-11-14)**: `pnpm test` → 16 probe files / 341 cases
  green (four fast faces plus the artifact import gate); the mutation gate
  kills **96 / 96** fast-face mutants with **0** survivors (bench face 3 / 3
  separately), each kill attributed to the exact case named in its `kills`
  entry; the one-off byte-for-byte narrow-rebuild equivalence check passes for
  7 packages.
- **Verified baseline (2026-11-15)**: `pnpm test` → 17 probe files / 348 cases
  green (four fast faces plus the artifact import gate); the mutation gate kills
  **101 / 101** fast-face mutants with **0** survivors in 190s, and the full gate
  kills **107 / 107** (60 capabilities / all eight faces) in 261s.
- **The landing-page gate is green again**: `ptc_progress_update` (registered in
  v7.11.0, never added to either list) is now declared absent with a reason — it
  is the auxiliary progress channel for long-running tasks, and the landing
  page covers `ptc_run_code` / `ptc_workflow` / the task surface. The site's
  five checks pass again; CI's `website.yml` had been failing on it since
  v7.11.0.
- **Real-machine smokes now tell provider errors apart from behaviour**: a new
  `scripts/provider-error.mjs` recognises a 429 / quota / rate-limit refusal in
  pi's event stream, so `session-model-smoke`, `knobs-smoke` and
  `compact-inject-smoke` report "provider unavailable, this round did not
  measure X" instead of blaming the model for not dispatching a child.
- The site's counterfactual harness gained the missing case for
  `check-router-links.mjs` (the fifth gate) — the harness was reporting it as
  unproven, which is exactly what that harness is for.

### Fixed

- **The real-machine smokes now run on DeepSeek**: the `minimax-cn` route is out
  of Token Plan quota (429 "usage limit reached"), which had kept the live face
  red since 2026-11-14. The smokes default to
  `magpie/deepseek/deepseek-flash` (DeepSeek-V4.1-Flash via the local magpie
  proxy) and can be overridden per script with `PI_SMOKE_MODEL` /
  `SMOKE_MODEL`. `pnpm run test:live` is green end to end for the first
  time: five probes, 200.3s.
- **Three defects the model switch uncovered in the smoke scripts**:
  `session-model-smoke` built its `assert.ok` message eagerly, so a healthy
  provider (`providerError === null`) crashed on `null.slice` and masked the
  real assertion; `knobs-smoke` copied only `auth.json` into its isolated
  agent directory, so pi could not resolve a custom provider whose definition
  lives in `models.json` (the child died instantly as "rejected"); and the live
  probes pass an **empty string** through `process.env.X ?? ""`, so the scripts
  have to fall back with `||` — `??` does not fire for an empty string and the
  model name ended up empty.
- **The OCR tool now delivers the structured result it promises**: the entry
  tool declared an `outputSchema` but returned no `structuredContent`, so the
  machine-readable channel pi exposes to the model stayed empty. Both now
  carry the same payload.
- **A failed OCR call is no longer cached as "this file is empty"**: an empty
  result is not written into the search memory any more, so a transient
  recognition failure does not permanently keep the same file from ever
  reaching the official API again.
- **The landing-page gate knows the `doc_ds_` tool family**: its tool-name
  patterns only covered `ptc` / `pi_task` / `web_ds`, so the OCR tool slipped
  through the check. `doc_ds_ocr` is now declared absent with a reason (it is
  registered inside the child process and is the third MCP tool of the Kimi
  face — the landing page does not expand on it).
- **The mutation gate attributes a kill to the whole probe file**: it used to
  run only the single case named in a mutant's `kills` entry, but probes share
  state (the 84 cases of `dispatch.test.ts` share a fake clock), so the red
  case was not always red _because of_ that mutant — a false kill. The gate now
  runs the whole file and additionally requires `kills` to match exactly one
  case name; a file-level crash is reported separately as `crashed` instead of
  being mixed into `failed` (an empty array there would read as "the baseline
  is green").
- **Provider errors are told apart from behaviour errors**: `turn_end` with
  `stopReason=error` only counts as a provider refusal when the message itself
  carries a provider signature; otherwise the module returns `null` and the
  caller reports the real error instead of "quota exhausted".

## [7.14.0] - 2026-11-11

### Added

- **Support for pi 1.5.1 and 1.5.2** (released 2026-11-09 / 2026-11-10). The
  existing extension API, CLI flags, JSON event names, required runtime exports
  and built-in tool path handling are unchanged, so **no runtime code changed**.
  Pi 1.5.1's custom `GrepOperations.readFile` breaking change does not affect
  this package: programs call pi's tool definitions or `ctx.executeTool`, never
  a custom grep operations table. The dev dependency now tracks
  `@earendil-works/pi-coding-agent@^1.5.2`, the pinned
  `@earendil-works/pi-tui` moves to 1.5.2, and the version smoke script lists
  both new versions. The four-leg smoke passes on 1.5.1, 1.5.2 and PATH 1.5.2
  (`RUN=42` / `READ=2437` / `PAR=2` / non-empty task handle, zero `isError`).
  The knob probe (timeout, projectContext, report/usage fallback, project facts
  and stall guard), both differential session-model-inheritance rounds, and
  compaction followed by task-list reinjection pass on both versions. Standard
  checks and all 254 repository tests pass on 1.5.2.

### Changed

- **Tool-result truncation keeps head and tail, eliding the middle
  (ADR-0027).** When a `ptc_run_code` / `ptc_workflow` result exceeded
  50 KB / 2000 lines, the old contract kept only the tail — the first hits of
  a fan-in (batched grep/read) vanished, forcing the model to re-read the
  full-text temp file. Now the 2000-line budget splits into a 500-line head
  plus 1500-line tail, with a marker line between the windows reporting the
  exact elided line range (`省略第 X–Y 行 / M 字节，全文在 PATH`), so the
  model can Read back precisely the omitted slice. When bytes run out, the
  windows shrink alternately (tail window first; its end stays anchored
  because the program's return value is rendered last); giant single lines
  split 25%/75% by byte with UTF-8 boundary-aligned cuts (fixes the U+FFFD
  half-character the old tail byte-cut produced). The ceiling values — 50 KB /
  2000 lines, pi's "Tools MUST truncate" contract — are unchanged. The same
  function also serves `ptc_task_output` child text and program-type
  envelopes, so all three surfaces improve at once. The recovery protocol is
  written into both faces' tool descriptions and the Kimi skill (read the
  head/tail first; re-read by line range; reduce inside the program).
  Tests rewritten to a mutation standard: 7 mutation points each pinned by
  content-level assertions, 3 manually injected mutations confirmed red.
  257 tests pass (output 9); 19-leg version smoke fails=0; real-machine smoke
  against the assembled Kimi bundle verified head/tail survival, the exact
  line range, and range-based recovery of an elided probe line.

## [7.13.0] - 2026-11-10

### Added

- **Program-type subagents: `pi_task_ptc({ task, program })` dispatches a PTC
  program instead of a pi session (issue #293).** When `program` carries PTC
  source, the child process is `node dist/ptc/cli.js <program> --workdir .
  --json` — no pi, no model, no tool table; the fs five-piece bindings jail
  to the workdir; the single JSON envelope on stdout is the deliverable
  (`reportChannel: "program"`, usage `turns: 0`). Same engine lifecycle as pi
  children (six gates, slots, registry, notifications, capacity); delivery
  trail is derived from the engine's own sub-call ledger
  (`SubCallRecord` now carries structured args), not parsed back out of pi's
  event stream. Pilot bench (3 mechanical tasks × 2 arms × 2 reps, pi 1.5.0):
  wall 131–155ms vs 4.5–35s (30–270×), child tokens **0** vs 106–1176,
  output trail 318–849B vs 46–267KB, accuracy tied 12/12 facts both arms.
  Program children skip the stall guard by design (a silent program is a
  computing one — the guard's in-flight-tool exemption can't see it; wall
  clock stays covered by `timeoutMs`). Three gates reject before an id is
  minted (empty program, `program` combined with `agent/model/thinkingLevel`,
  CLI artifact missing — resolved from the entry's own directory with a
  layout probe covering repo/published/src-run layouts). Tests:
  `tests/pi/program-child.test.mjs` 8 cases + `program-carrier-path.test.mjs`
  3 cases; real-machine end-to-end verified (envelope `value=2437`). Routing
  rule for the model: dispatch `program` only when the solution can be fully
  written down before dispatch (mechanical batch work); exploration and
  bash-needing work stay on pi children.

## [7.12.0] - 2026-11-10

### Added

- **Delivery check now flags claimed-but-unobserved file edits (provenance
  filter, inspired by Zero-Mem's pre-reader evidence calibration).** The
  `deliveryNote` line attached to both task doors and `ptc_task_output` already
  rendered the engine-observed trail (tools / paths / errors / textChars); it
  now also receives `report.files_touched` and, when **every** claimed file
  misses the observed paths, appends a deterministic warning: "claimed N files,
  zero hits in the observed trail — no measured support; verify before trusting
  (bash-only runs leave no file trail, so this is a blind spot, not proof of
  lying)". Matching is **suffix-based** and runs on the full path list, not the
  5-item display cap; partial hits stay silent. Verified against 781 real bench
  child outputs: naive exact matching false-alarms on 14/21 reports with
  `files_touched` (children self-report relative paths, the trail records
  absolute ones — 67% false-positive rate); suffix matching drops that to 0
  (19 full / 0 partial / 2 zero-hit), and both zero-hits were true signals
  (bash-only children claiming `/tmp/*.pdf` they never touched). Review-fixed
  before merge: a `"./"` entry stripped to an empty norm could one-vote-suppress
  the whole warning via `endsWith("/")` on directory paths, and the zero-output
  branch could emit a doubled period. Tests: `tests/pi/delivery-trail.test.mjs`
  now pins 10 cases including 4 anti-fake-green ones (suffix-match regression,
  warning-must-fire, entry-wiring integration, no-unconditional-append).

## [7.11.1] - 2026-11-09

### Changed

- **The new-version line now lands at the end of the reply** (ADR-0023): the skill
  contract used to ask the model to lead with the update notice; it now asks for a
  trailing one-liner in the KimiCU style — "顺带一提：ptc-tools 有新版 X（当前 Y），
  想升级在 /plugins 面板选中 ptc-tools 按 Enter，或跑 /plugins install
  https://github.com/a1121611810/pi-ptc-subagents". Same trigger (the
  UserPromptSubmit hook result), same once-per-version dedup; only the position
  and phrasing changed, after the user confirmed the notice was reaching the model
  context all along but was invisible in the chat UI.

## [7.11.0] - 2026-11-09

### Added

- **Kimi face: adoption nudge gate + `/ptc-tools:batch` command + skill copy
  tightening (Desktop visibility).** Mining 107 local sessions showed 6/101
  adoption with 1402 missed same-shape runs, so the plugin now ships a
  PreToolUse gate (`release/kimi/nudge.mjs` + shared `lib/tool-shape.mjs`,
  imported by `adoption-mining.mjs` as the single source): the 5th
  consecutive same-shape file-tool call (Read/Grep/Glob/Edit/Write or Bash
  pure-read) is blocked with a reason that restates the loaded ptc skill's
  routing rule and offers a retry out; 4 nudges per session; fail-open
  (`PTC_NUDGE=0` disables). Probe-established facts baked in: PostToolUse
  stdout never reaches model context (observation-only), only blockable
  events do; block reasons must state standing rules, not new commands —
  the probe model refused an embedded "output X" instruction while citing
  the skill's own guidance as legitimate. Desktop has no plugin UI surface
  (verified: hook stdout only reaches the model; MCP has no user-notification
  channel), so visibility comes from a namespaced slash command
  `/ptc-tools:batch <task>` (command prose lives in the routes booklet per
  ADR-0013) and a one-line "tell the user what you batched" rule in the
  sessionStart skill. Skill copy: Bash pure-read fan-out now counts as
  "should program"; only true shell semantics stay direct. Mining drift
  note: ptc calls are now transparent to runs, so baseline comparisons
  against the old 1402 figure are approximate.
  Probe: `tests/kimi/nudge-gate.test.mjs` 7/7 standalone; E2E against the
  managed snapshot: explicit-sequential prompt → gate fired exactly at the
  5th Grep, retry-out passed, the model surfaced the block to the user;
  undirected fan-out prompt → the model wrote a ptc_run_code program
  proactively and the gate never fired.

- **`ptc_progress_update` — progress updates in the conversation (pi port of
  Kimi Code's experimental "进展更新" / NotifyUser).** pi's extension API has
  no "inject into the conversation" surface, but tool-call entries natively
  persist in the TUI scrollback — so one call is one progress card that stays
  in the conversation after the turn. A custom `renderResult` draws the card
  (folded = `▸ 进展更新 · ` + a **bold** one-line title — accent-bold chrome,
  dim separator, three-level hierarchy; expanded flips the marker to `▾` and
  renders the body excerpt indented with an omission note; bounded by the
  frozen `RENDER_BOUNDS`). The model gets back a minimal
  `"ok"`; the body travels only in `details` as a bounded excerpt, so no
  double-billing if `details` ever reaches the context. Prose lives in the
  routes registry, including restraint guidance ("post only stage-level
  conclusions — spamming is a net loss"). Switch: `PI_PTC_PROGRESS`
  (default **on**, fail-open); `off`/`0`/`false` unregisters the tool instead
  of no-op'ing. Not part of the PTC orchestration layer: `/ptc off` leaves it
  usable. rpc/json clients get machine-readable progress via the native
  `tool_call` events; print mode sees nothing (it only prints the final
  answer). Known gaps vs. the Kimi original: no rich text, cards sit in the
  tool-call stream, calls do enter the model context.
  Probe: `tests/pi/progress-face-render.test.mjs` 6/6 (fold/expand/omission/
  empty fallbacks/wiring on both surfaces/switch states); route index stays
  under the 560-token budget on both surfaces (553/536) after trimming
  duplicated copy (evidence retained in the detail files).
  Review round (same PR): with the switch off the route index no longer
  mentions the tool (`renderRouteIndex` gains a session-constant
  `progressEnabled` arg — the map doesn't lie about a tool that isn't
  registered; verified zero mentions in the off system prompt on real pi);
  `title` gains `maxLength: 200` (modern pi's pi-schema enforces it, so a
  misposted wall of text can't be double-carried in `details`); the
  no-details raw-content fallback is extracted into one shared
  `addRawContentFallback` used by both card faces (−7 lines). Full-version
  smoke: 17/17 legs green (0.86.0–1.5.0 + PATH 1.5.0), fails=0.

## [7.10.0] - 2026-11-03

### Added

- **Support for pi 1.5.0** (released 2026-11-02). The extension API surface is
  unchanged — `ExtensionContext`, `ExtensionToolContext`, `ToolDefinition`
  (`exposure` / `defaultActive` / `outputSchema`), `setWidget`, the nested
  `ctx.executeTool` channel, the JSON event stream and the RPC command shapes
  are byte-identical to 1.4.0 — so **no runtime code changed**. Measured on a
  real pi 1.5.0: the four-leg smoke (`RUN=42` / `READ=2436` / `PAR=2` /
  non-empty task handle, zero `isError`), the knob probe (`timeoutMs`
  reaping, `projectContext` auto-vs-none, report channel and usage fallback,
  project-convention facts, stall guard) and the session-model-inheritance
  probe (both differential rounds) all pass. The dev dependency now tracks
  `@earendil-works/pi-coding-agent@^1.5.0`, the pinned
  `@earendil-works/pi-tui` moves to 1.5.0, and the version smoke script
  lists 1.5.0.
- **Readable folded rendering in the pi TUI.** Tool results now carry state
  colors and a static running marker, and the task face gets its own folded
  view:
  - `ptc_run_code` / `ptc_workflow`: the status word is colored
    (`fulfilled` → `success`, `rejected` → `error`, `canceled` →
    `warning`, the same token table the subagent panel uses) and a running
    program shows `● ` in `accent` before its title.
  - `ptc_task_list` / `ptc_task_output`: folded view instead of raw JSON —
    the list shows `N 条 · M 在飞` (+ `还有 K 条未列` when the candidates
    exceed the returned entries), the output shows the task id with its state;
    expanding renders one row per task or the child's prose excerpt. Both are
    bounded by the frozen `RENDER_BOUNDS.MAX_LOG_LINES_EXPANDED`, so no new
    limit and no new ADR.
  - `ptc_task_stop` keeps pi's default fallback on purpose: its result is
    three lines of JSON.
  - No shimmer animation: pi's `Loader` needs a `TUI` instance that the
    renderer context does not provide, the host rebuilds the renderer
    component on every update, and `Component` has no dispose hook — a
    self-scheduled timer would leak. Running state is already carried by the
    host's `toolPendingBg` background plus the title marker.

### Changed

- pi 1.5.0 validates tool arguments with `@earendil-works/pi-schema`, so
  TypeBox features outside JSON Schema (`Type.Refine()`, `Type.BigInt()`,
  codecs, …) no longer apply to tool arguments. Every schema this package
  registers is plain JSON Schema, so nothing changes for us; plain JSON
  Schema tools (including the MCP edition) now get the same coercion the
  TypeBox tools had.
- The version matrix, AGENTS.md and the two status pages record the 1.5.0
  measurements. The end-to-end compaction-injection probe needed a fix of its
  own first: its English long prompt ("count the words in the following
  text") makes the model go looking through the session instead of
  answering, so it never settles and the compaction never starts — on
  **both** 1.4.0 and 1.5.0, which looks like a version regression but is not
  (the host-side compaction path is identical between the two versions: same
  `compaction_start` / `session_compact_failed` / `compaction_end` events,
  same RPC response). With a Chinese prompt that says "do not use any tool",
  the probe passes on 1.5.0: compaction happened and the task list was
  injected into the next request.

### Fixed

- **The TUI upgrade notice now dismisses itself as soon as you start typing**
  (pi extension, ADR-0023 widget zone). Since 7.9.2 the notice renders in the
  key-isolated widget above the editor, but nothing ever cleared it, so it
  stayed for the whole session once shown. It now subscribes once to the
  host's raw terminal input and removes itself on the first printable input —
  navigation keys that only emit escape sequences (arrows, Ctrl-chords) do not
  dismiss it — then unsubscribes. Verified by probe: the upgrade-notice suite
  pins show → dismiss-on-input → unsubscribe (15/15), full repo suite green.

## [7.9.3] - 2026-11-02

### Fixed

- **The plugin now hears about a new release within a minute, not a quarter of an
  hour** (ADR-0023): the version check caches GitHub's "latest release" for a
  window that starts at the last check — the longer the window, the likelier a
  release lands right after a check and stays invisible for the whole of it
  (measured on 2026-11-02: 7.8.0 and 7.9.0 were swallowed by a 6-hour window,
  and 7.9.2 — published 26 seconds after a check — by a 15-minute one). The
  window is now 60 seconds, and the fetch timeout went from 3 s to 6 s so a slow
  first connection cannot swallow the notice either.

## [7.9.2] - 2026-11-02

### Fixed

- **The upgrade notice now reaches the screen in the TUI** (pi extension): pi's
  status slot is global, and every status line renders the same
  `lastStatusMessage` field, so any extension that notifies afterwards — the
  ponytail, session-title and tok-speed extensions all do — overwrote the
  notice before it was ever drawn. In a captured terminal byte stream the
  notice text appeared 0 times, while the sentinel recorded the version as
  "seen". The TUI now delivers the notice through the keyed widget area above
  the editor (`ctx.ui.setWidget("ptc-upgrade", …)`, at most 10 lines, pi's
  `MAX_WIDGET_LINES`), which no other extension can overwrite; `notify` is
  kept for the rpc and print modes, where the host renders the event itself.
  Measured on a real pi 1.4.0 TUI: a later notification takes the status slot
  while the widget lines stay on screen.

## [7.9.1] - 2026-11-02

### Fixed

- **The plugin now hears about a new release within minutes, not hours**
  (ADR-0023): the version check cached GitHub's "latest release" for 6 hours, and
  the first check after installing the plugin is the one that opens that window —
  so every release published inside it was silently swallowed (measured on
  2026-11-02: 7.8.0 and 7.9.0 were both missed, the user saw the releases on
  GitHub and heard nothing from the plugin). The cache window is now 15 minutes,
  and two new probes pin it: no request to GitHub inside the window, a fresh
  request once it expires.

## [7.9.0] - 2026-11-02

### Changed

- **The published package no longer bundles typebox** (ADR-0026): the extension
  builds its tool schemas with typebox, which dragged 245 typebox modules into the
  bundle. pi's extension loader resolves `typebox` to its own copy (the same
  version, 1.3.27), so the bundler now treats it as external: `dist/index.js` went
  from 101,999 B to 61,052 B and the tarball from 72.2 kB to 60.2 kB — no new
  dependency, nothing extra to install.

### Fixed

- **The upgrade notice is no longer swallowed by the surface breadcrumb** (pi
  extension): pi's TUI has a single status slot, so a later notification replaces
  an earlier one — the upgrade reminder was pushed out by the `surface=…` line.
  It now goes out as the last notification of `session_start`.
- **A version with nothing to say no longer burns its own reminder**: the seen
  version was written before checking whether there was a section to show, so the
  reminder for that version was lost for good.
- The display layer's build now clears its output directory first (rolldown never
  does), so a renamed chunk can no longer linger as a dead file in the tree.

## [7.8.0] - 2026-11-02

### Changed

- **Published artifacts are minified again** (ADR-0025): the clean-room rewrite had
  dropped the `minify` flag, so the npm package shipped readable source.
  `dist/index.js` went from 245,612 B to 101,999 B and the tarball from 94.1 kB to
  71.8 kB (unpacked 341.5 kB → 188.7 kB, −44.8%). Minification uses rolldown's
  built-in oxc minifier — no new dependency. Source maps are still written next to
  the code for local stack traces, and are not published.

### Fixed

- **The artifact import gate no longer misses imports in minified bundles**
  (ADR-0025): it anchors on statement boundaries instead of line starts, because a
  minified bundle is a single line — with the old anchor the gate saw 1 of the 3 bare
  imports in the published artifact, and could pass a package whose dependency was
  never declared.

## [7.7.1] - 2026-11-02

### Fixed

- **The new-version check now caches what it learned** (Kimi face, ADR-0023): the probe
  state was written only when a newer release was found, so in the common case — the plugin
  being up to date — `checkedAt` never landed on disk and the 6-hour TTL never took effect:
  every single user message re-queried GitHub's `/releases/latest`. It now persists the
  state as soon as it has fetched. Measured on the installed 7.7.0: the cache file was empty
  after a run; it now holds `checkedAt` and `latest`.

## [7.7.0] - 2026-11-02

### Added

- **The plugin now says so when a newer release exists** (Kimi face, ADR-0023): a
  `UserPromptSubmit` hook compares the plugin's own manifest version against the latest
  GitHub Release and, when they differ, attaches the notice to your next message — the
  agent then says so in its reply, with the update command. Nothing to configure, no
  marketplace to point at. Kimi Code has no plugin auto-update path: the update badge
  only exists for plugins a marketplace catalog can match by id, and pointing Kimi Code
  at a custom catalog _replaces_ the default one (measured: the default catalog has 7
  entries — 3 official, 4 curated — a custom one has 1; the official plugins drop out of
  the panel and lose their "update detected" notification, which requires the default
  CDN catalog). The badge is also only visible when you open `/plugins`: the desktop
  "installed" row shows version, toggle and delete, and no update button.
  The check reads the latest release through `/releases/latest` (a redirect, so
  `api.github.com` is never called), accepts plain `x.y.z` only, caches for 6 hours,
  speaks once per version (again after 7 ignored days), and stays silent offline —
  fail-open, it never blocks a turn. Probes: `tests/kimi/version-check.test.mjs`, 7/7 —
  one of them caught a real bug while it was being written (the cache stored a parsed
  array and re-parsed it as a string, so the check exited silently — exactly the failure
  this feature exists to prevent).

- **Artifact import gate** (`scripts/check-artifact-imports.mjs`, wired into `pnpm test`): a
  built artifact's bare imports must be declared by the package that produced them. The rule is
  "the declaration follows the artifact, not just the source" — moving code between packages used
  to carry the dependency declaration along with the source, while the built `dist/index.js` kept
  importing the package: on a clean install the extension could not resolve it (7 probes red, CI
  red too; the local tree only stayed green because a months-old symlink in the root
  `node_modules` happened to cover it). `dependencies` / `peerDependencies` /
  `optionalDependencies` count, `devDependencies` does not (they do not ship), and imports shown
  inside comments or strings are not imports.

### Fixed

- **Marketplace catalog entry** (`plugin-marketplace.json`, ADR-0021): the entry's `tier`
  must be `official` or `curated` — that is the parser's whitelist, which is stricter than
  the response schema's enum. Writing `third-party` (read off the response schema) made the
  whole catalog fail to load, taking the official entries with it. The entry now omits
  `tier`, and `build:kimi` fails the build if a `tier` ever shows up.

## [7.6.0] - 2026-11-02

### Added

- **Persistent subagent status panel** (above the pi TUI editor): the state of dispatched
  subagents moves out of the model context into the human's line of sight. The panel lists every
  in-flight subagent (glyph + status color + start time) under the title
  `Tasks · N running · M succeeded · K failed`, and disappears when nothing is in flight.
  **Panel text is English by default** — the same language as the pi host UI.
  Refresh rides the registry's existing transition callback, so the panel changes exactly when a
  record changes. The guard is `ctx.mode === "tui"` (`hasUI` is also true in RPC mode, so it
  cannot serve as the guard); a plain string array is enough — the host caps widgets at 10 rows,
  and pi-tui's `Text` keeps ANSI, so the colors come straight from the theme.
  Two frozen limits (ADR-0022 §8): the row count is derived from the host cap, and the label
  truncation stays at the 48 chars of the old ADR-0022 §11.
  Panel text (written by the model, often copied verbatim from the user) is stripped of ANSI and
  control characters, then whitespace is collapsed, and only then is it truncated — in the other
  order escape sequences would be cut in half and a newline would split one task into two lines.
  The wiring lives in `packages/tui/pi`'s `createTaskPanel`, which subscribes to the registry
  itself; `entry` only creates and disposes it.
  The panel survives `/reload` with no leftover and no duplicate: the same widget key overwrites,
  and the reloaded instance re-subscribes and follows the state.

### Changed

- **`packages/tui` is now the display layer** (ADR-0022): the root entry is still the
  zero-dependency shared text primitives (`output` / `search` / `task` are unchanged), while the
  pi picture — the collapsible result rendering plus the panel above — moves behind the `./pi`
  subpath. `entry` goes back to assembly only, and the repository's single pi-tui **import site**
  is gone from `entry`'s sources. `entry` keeps declaring `@earendil-works/pi-tui`, though: its
  built `dist/index.js` still imports it, so the declaration follows the artifact, not just the
  source (a clean install that cannot resolve it breaks the extension — caught by the
  pre-release clean-worktree check).
  The root entry **must not** re-export the pi face: `kimi-mcp`'s build alias points at
  `src/index.ts`, so a re-export would bundle pi host code into the Kimi artifact. `build:kimi`
  therefore gained a gate — the artifact throws if `@earendil-works` shows up in it. The
  published shape is unchanged (still only `pi-coding-agent` and `pi-tui` as external imports)
  and the Kimi artifact is byte-identical.

### Verification

- Real pi TUI over a real pty (120×40): the panel draws right above the editor, updates as
  tasks finish (`Tasks · 2 running · 0 succeeded · 0 failed` → `Tasks · 1 running · 1 succeeded
  · 0 failed`), and vanishes when they are all done. Floor 0.86.0 renders it too (`setWidget`
  has the same signature on both — no version gate).
- 16-version real-machine smoke (`scripts/version-smoke.sh`): **16/16, fails=0** — 0.86.0 /
  0.86.1 / 0.87.0 / 0.87.1 / 0.99.0 / 0.99.1 / 0.99.2 / 1.0.0–1.0.4 / 1.1.0 / 1.2.0 / 1.3.0 plus
  1.4.0 on PATH.
- Repository tests: **172 pass, 0 fail** (139 pi / 6 output / 17 Kimi / 10 standalone); the panel
  probe is 12/12 (9 for the pure renderer, 3 for the wiring).

## [7.5.0] - 2026-11-01

### Added

- **Program-internal task output** (`tools.task_output({ taskId })`): a PTC program can now fetch
  the prose answer a dispatched child wrote. Measured gap (real pi 1.4.0): a `wait:false`
  dispatch returns only a handle, and the in-program task records carry metadata only
  (`delivery,finishedAt,id,outputPath,outputTruncated,ownerBootMs,ownerPid,reportChannel,
  startedAt,status,task,whySuppressed` — no `text`, no `output`), so the child's answer was
  unreachable from a program. The new binding uses the same reduction layer as the model-facing
  `ptc_task_output` (the child's prose, not the raw event stream), never throws (unknown id →
  `{error}`), and returns `status` so a program can tell "not finished yet" from "finished
  without an answer". It also finds records that were pushed out of memory into the compressed
  archive (decision 29).

### Changed

- **The route-index token gate now measures the real install path.** It used a short relative
  path, which was green at 555 tokens while the real installed index was 625–632 against a 560
  ceiling — the model saw a `> WARNING: index over token budget` line on every turn. The gate now
  uses a 100-character path (the longest realistic install), route prose was trimmed of text
  duplicated at runtime, and an inaccurate tool list in the index was corrected
  (`tools.read/grep/find/ls/edit/write` → "the same-named tools"; pi 1.4.0's active table has no
  grep/find/ls). The index now measures 558 at the gate path, 552 for an nvm install, 541 in the
  repo.
- **`RouteEntry.fact` removed.** The field was never rendered (dead weight) and it contradicted
  ADR-0015's own decision that the index carries no fact section; facts live in the detail files
  now. ADR-0015's gate table was amended accordingly (gate 5 now guards the `how` section).
- The web-search detail file now says plainly that the `webDsSearch` switch is the user's own
  configuration — don't flip it, say that search is unavailable. Measured (real pi 1.4.0, four
  arms): sessions that read "default off" and went hunting for the switch to change it were 4×
  slower than sessions that simply said it could not be done.

### Fixed

- The program-internal binding accepted only `taskId`, while the model-facing tool spells it
  `task_id`; a model copying the model-facing spelling got an error naming a parameter it never
  used. Both spellings are accepted now.

## [7.4.0] - 2026-11-01

### Added

- **PTC as a standalone, host-neutral package** (`packages/ptc`): the engine — run cell, wire
  protocol, worker pool, compiler, file bindings — now depends on nothing and imports no host.
  The model-facing surface moved out to `packages/entry`, so `packages/ptc` is the engine alone
  (zero dependencies, no `peerDependencies`). It ships as a subpath of the existing root package
  (`pi-ptc-subagents/ptc`) and as a `ptc` binary, so installing it needs no second package and no
  extra dependency — verified by a real `npm pack` into a clean directory: one package, zero
  transitive dependencies, both the subpath import and the binary work.
- **`ptc <program.ts>` CLI**: runs a program file without a model and without pi. The program's
  tool surface is the file four (`read` / `write` / `grep` / `glob` / `edit`), confined to the
  work directory. The published `dist/index.js` stays one self-contained 244 KB file — the
  published shape did not change.
- **Program tools on pi 0.86 / 0.87** (entry): the nested call channel (`ctx.executeTool`) only
  exists from 0.99. On the floor versions the extension now builds pi's own tool definitions
  (its public `create*ToolDefinition` factories) and calls them directly, so the program tool
  set and parameter shapes are byte-identical to 0.99 — including `edit`'s
  `{path, edits:[{oldText,newText}]}`. That path is gated on the pi version: on 0.99+ a missing
  channel is an error, never a silent bypass of pi's tool pipeline (which would hide the call
  from other extensions' `tool_call` hooks and from usage accounting).

### Changed

- **Package layout**: `packages/ptc/src/{tools,render,bindings,task-binding}.ts` moved to
  `packages/entry/src/{ptc-tools,ptc-render,ptc-bindings,task-binding}.ts`; the file bindings
  moved the other way (`packages/kimi-mcp/src/fs-tools.ts` → `packages/ptc/src/fs-bindings.ts`),
  because they are host-neutral. The engine's zero-host-dependency rule is now a test
  (`tests/standalone/standalone-engine.test.mjs`).
- **Kimi bundle**: 785 KB → 592 KB after pi-tui left the engine.

### Fixed

- The floor versions' file-binding fallback was unreachable — all four of them ship the tool
  factories — and its `edit` shape (`{path, old_string, new_string}`) differed from pi's, so a
  program written for 0.99+ would break on the floor. It is gone.
- Two dead exports (`HostToWorkerFrame`, `WorkerToHostFrame`) and a stale
  `external: [/^@earendil-works\//]` in the engine's rolldown config (the engine has no
  dependencies any more).

### Verification

- 16-version real-machine smoke (`scripts/version-smoke.sh`): **16/16, fails=0** — 0.86.0 /
  0.86.1 / 0.87.0 / 0.87.1 / 0.99.0 / 0.99.1 / 0.99.2 / 1.0.0–1.0.4 / 1.1.0 / 1.2.0 / 1.3.0 plus
  1.4.0 on PATH. The floor versions and 0.99+ return the same `READ=2216`.
- Repository tests: **144 pass, 0 fail** (111 pi / 6 output / 17 Kimi / 10 standalone).

## [7.3.0] - 2026-11-01

### Added

- **Task-surface recall** (task + entry + dispatch + routes): the parent can find its old
  tasks again and read what the child actually said. `ptc_task_list` takes `scope`
  (recent / all — "all" lists the compaction archive too), `limit` (default 50, max 200),
  `status` and `session`, and answers `{scope, total, tasks[]}` — `total` is the candidate
  count, so a `total` larger than `tasks.length` means older records exist that were not
  listed. Every field is capped (task 80 chars, summary 100, label 120) and the response is
  trimmed entry by entry against a byte budget, so it is always valid JSON (text-level
  truncation would cut JSON in half and `JSON.parse` would throw). Measured: 520 records
  were 104,781 tokens in the old shape; the capped shape stays under 48 KB. Reading the
  whole archive is not the bottleneck either — 3,000 archived records scan in 57 ms (their
  bulk, 1,137 KB ≈ 291k tokens, is what costs).
- **The child's prose is the deliverable** (`ptc_task_output`): the response now carries
  `text` — the child's own answer, computed from the event stream on the fly — while the
  report is only a summary. With no prose, the raw tail and the layered guidance are
  returned as before, and the full stream stays reachable through `outputPath`.
- **Task blood-line** (dispatch + entry): every task record carries the host session id
  (`TaskRecord.sessionId`, taken from `ctx.sessionManager.getSessionId()` — present since
  floor 0.86.0, so no version gate), so the parent can filter its own tasks by session.
- **Re-injection after compaction** (entry + routes): a compaction drops the messages that
  started the tasks, but the tasks keep running. On `session_compact` the host re-injects the
  in-flight tasks and the five most recently completed ones as a `<compacted-tasks>` block on
  the next LLM call. Verified on real pi at both ends — floor 0.86.0 and 1.4.0 both compact
  successfully and inject the list (28→7 and 13→6 messages). No version gate: the `context`
  event payload is byte-identical on 0.86.0.
- **Stall guard** (dispatch): a child that has produced nothing for the threshold and has
  no tool call in flight is reaped by the host (default 5 minutes — an engine-side constant,
  not a model-facing knob; `timeoutMs` keeps its wall-clock meaning). `stopReason` records
  `stalled: no activity for Nms`, so the parent can see that the child was killed rather
  than finished.
- **`tools.task_records` in-program binding** (ptc + entry): a program can pull the task
  records itself (`{scope: "all"}` includes the compaction archive) — the mechanical scan
  stays on the host, filtering and reduction happen in the program, and only the few
  records the program returns enter the context. Regular expressions run inside the worker
  cell, which terminates a runaway one: a pathological `(a+)+$` really hangs Node v24 for
  over 120 s, but inside a program it is reaped (`canceled: timeout after 1000ms`) while the
  host keeps running and can start another program afterwards.
- **`scripts/compact-inject-smoke.mjs`**: real-machine probe for the compaction
  re-injection. Assertions need no model cooperation — the compaction is triggered by the
  rpc `compact` command while the agent is idle, and the injection is checked by a second
  extension reading the request context. Passes on floor 0.86.0 and 1.4.0.

### Changed

- **Task-surface responses are objects, not arrays**: `ptc_task_list` answers
  `{scope, total, tasks[]}` and `ptc_task_output` answers the record plus the reduced
  `text`. Nothing in this repository parsed the old array shape, and the version smoke's
  task-face leg stays green on 1.4.0, 0.86.0 and the current PATH (`task_face=OK`, no
  `isError`).

### Fixed

- **The child now inherits the parent session's model** (entry): `buildPiArgv` already
  resolved `input.model ?? input.agentModel ?? context.sessionModel`, but the entry never
  passed `sessionModel` — children ran pi's default model instead of the parent's. The
  model is now read at dispatch time through a live getter, so switching models mid
  session switches the child's model too. Verified on eight pi versions 0.86.0–1.4.0, with
  a negative control that goes red when the wiring is removed.

## [7.2.0] - 2026-10-31

### Added

- **`timeoutMs` and `projectContext` knobs on task dispatch** (dispatch). `timeoutMs` arms a
  timer only when given: timeout goes through the normal stop path (SIGTERM → SIGKILL),
  `stopReason` records the timeout, terminal state `canceled` — no host-side default; whether
  to use it is the model's call. `projectContext: "none"` loads no AGENTS.md/CLAUDE.md into
  the child (`--no-context-files`, present since pi 0.86.0, so no version gate; default
  `auto` unchanged). Engine-level real-machine probe `scripts/knobs-smoke.mjs` (assertions
  need no model cooperation — timeout reaping, auto/none A/B, report channel, usage fallback)
  passes on eight pi versions 0.86.0 / 0.87.1 / 0.99.0 / 1.0.0 / 1.1.0 / 1.2.0 / 1.3.0 / 1.4.0.
- **Delivery check** (dispatch + entry + routes): the engine extracts the child's real tool
  trajectory from `tool_execution_start/end` into `ChildDelivery` {tool counts, paths
  touched, tool errors, text chars} — measured from the stream, not model self-report —
  attaches it to the task record alongside the report, and the task surface renders a
  one-line check; when the child delivered nothing, the parent is told to re-dispatch or
  name the gap rather than fill in numbers. Verified against real print-mode streams on pi
  0.86.0 and 1.4.0 (parser on real events yields e.g. `tools={read:1}`,
  `paths=["/etc/hosts"]`).
- **`write` — a fifth fs tool in the Kimi face** (`ptc_run_code`): programs can now create
  files, closing the "can't create a file in-program" capability gap found in A/B. Shape
  `{path, content}`, overwrite allowed, parent directory must already exist (clean error, no
  implicit mkdir), 2MB cap counted in bytes, atomic tmp+rename, same realpath jail.
- **Kimi-face adoption guidance from A/B benching**: SKILL.md gains a two-column "when to
  write a program" checklist (≥5 same-shape calls / ≥20-file read-then-reduce / known-anchor
  batch edits, plus four negative examples); when a fulfilled program made calls, the result
  footer shows "N in-program tool calls reduced to 1"; tool mentions use the full-name
  pattern (`mcp__` prefix + `__ptc_run_code` suffix) after the "skill says write a program
  but the tool isn't in my list" perception break; `ptc_run_code`'s description gains a
  quantified trigger line; `web_ds_search` loses its "in-program" demotion box.

### Changed

- **Env pass-through fix, with measured child cost**: the default spawn dropped `env`, so
  `PI_PTC_DEPTH` / `PI_PTC_TASK_ID` never reached the child — children fully assembled as
  depth 0 (whole route book injected, recursion gate ineffective). After the fix children
  take the depth>0 early exit: per-child input −43% (ptc 2830→1607, both 3121→1766).
  Model-side cost multiple corrected to "about 10×" (measured 9–12×; the old 15–22× was
  from before this fix).
- **Report contract**: the old contract block said `"summary" is your deliverable`, so
  children stuffed facts into self-invented JSON blocks that were then dropped (3/12
  affected; parent recomputed → grader flagged hallucinations). Reworded: the report is the
  summary, the deliverable goes in the task's own format, and the parent-side briefing now
  names the child-report JSON block shape. Measured: named shape → 12/12 reports delivered;
  self-invented formats → 0/4.
- **Usage fallback**: a child self-reporting all-empty/zero usage no longer masks the
  host-observed value (the task surface was permanently showing 0).
- **`projectContext: none` docs corrected by measurement** (2026-10-31): none only removes
  the injection — children still read AGENTS.md on their own and apply its conventions
  (none-vs-auto input diff ≈15%, not the "about half" previously claimed; in 6/6 rounds the
  model chose none unprompted).
- **Parent-side route book**: new first guidance section — dispatch criteria and cost
  ("lots of material / disjoint topics / each piece needs reading ⇒ dispatch; one computable
  job ⇒ don't"); briefing discipline adds "parent writes it wrong → child executes it
  wrong, consistently".

### Fixed

- `scripts/version-smoke.sh` installed the wrong package: npm's `pi` is
  IonicaBizau/pi-number (no `pi` bin exists), so every shim install failed — the real
  package is `@earendil-works/pi-coding-agent`.
- Kimi-face review round: partial run-ab runs no longer wipe `results.jsonl`; arm-restore
  validates its backup (missing or identical-to-arm → refuse to run); the batch-read grader
  verifies per-file line counts; the `write` cap counts `Buffer.byteLength` (1M CJK chars ≈
  3MB slipped through the character count).

## [7.1.0] - 2026-10-29

### Added

- **Kimi Code plugin face (`ptc-tools`, MCP)** (ADR-0020). One repo now ships two install
  faces: the pi extension (this npm package, unchanged name) and a Kimi Code plugin that
  exposes `ptc_run_code` over MCP — the model writes one TypeScript program, batch-calls a
  fixed fs toolset (read/grep/glob/edit) inside a vm cell, and gets one reduced result back
  (measured context economy 1:138 on a 100-file fan-out). `workdir` is a real trust boundary
  (realpath-jailed; symlink escapes rejected). Verified end-to-end in real Kimi Code: skill
  guidance auto-triggers program writing, both Kimi (K2.8) and MiniMax (M3.1-Flash) models
  answered 12/12 deterministic cases with zero unnecessary tool calls and full jail
  compliance. Ships as `release/kimi/` committed at the tag plus `kimi.plugin.json`; update
  detection verified against the official `MoonshotAI/kimi-code` source (GitHub-source-only,
  needs a GitHub Release object per version).
- **`web_ds_search` in the Kimi face** (P2): the DeepSeek-backed search core (search/open/find)
  is now fully host-neutral and exposed as a second MCP tool; per-process quota with
  fail-soft missing-key behavior. DeepSeek API key resolves env-first, then reuses the key
  already configured in Kimi Code's own `config.toml` (commented-out keys are honored as
  disabled).
- **Kimi-face quality gates** (`tests/kimi`): mechanical registry gates (tools/list ↔ route
  registry bidirectional with verbatim description match, description token budget, argument
  matrix), plus `scripts/kimi-bench.mjs` (21-case diversity/stress probe; floor Node 22.21.0
  verified 21/21) and `scripts/kimi-model-ab.sh` (model A/B harness).

### Changed

- **Host-neutral output core** (`@pi-ptc/output`): run-result shaping (model-visible text,
  ADR-0012 layout + ADR-0015 truncation) split out of the ptc package so both faces share it;
  pi-tui rendering stays pi-side. Test suite split three ways: `tests/pi` / `tests/output` /
  `tests/kimi` (87 cases total, all green).
- **Worker `execArgv` is now empty** — worker threads no longer inherit the host's exec
  flags. Found by real-machine testing: the Kimi Code host passes `--max-semi-space-size=16`,
  which Node's worker flag validation rejects, killing every program run. Blacklist
  filtering (pi's eval flags) could never keep up with host-specific flags.
- **Truncation temp files now self-clean**: first truncation in a process sweeps own-prefix
  temp files older than 24h (previously only grew forever).
- SKILL.md documents exact argument/return shapes for the four fs tools (removes the #1
  model-side friction found in A/B testing); README explains the npm-name vs plugin-name
  split.

### Fixed

- `grep` with a file path (`ENOTDIR`), unreadable files killing the whole grep, stale build
  chunks leaking into shipped plugin artifacts, raw `ENOENT` for missing workdir, and
  commented-out DeepSeek keys being picked up as active.

## [7.0.0] - 2026-10-28

### Changed

- **BREAKING: PTC programs run in a dedicated vm cell** (spec 决策 30, ADR-0019). Each run
  now executes inside a fresh `vm.createContext`. The host injects only three thin bridges;
  an **IIFE preamble** builds `tools` / `console` / `args` (frozen) / the four `workflow.*`
  helpers **inside the cell (context realm)** and then drops the bridges — the IIFE matters:
  script-level `var` in a vm context lands on the cell's global, and a leaked bridge name
  (`__bridge`) was empirically reachable and escapable during review (fixed, regression-tested).
  Prototype-chain escapes of the `x.constructor.constructor("return process")()` class find
  no host object, and tool results cross the boundary as JSON strings so no host
  Promise/object is ever exposed. `process`, `fetch`, `require`, dynamic `import()`, and all
  `node:*` modules are unreachable — previously a program could `await import("node:fs")`
  and bypass pi's tool pipeline (permissions/approvals) entirely. Programs that used those
  escape hatches will break; programs that only use `tools.*` and `Date`/`Math` are
  unaffected. Worker reset is now "drop the cell" — the globalThis baseline sweep, its known
  prototype-pollution shortcut, and the console patch/restore dance are all gone.
  Tool-call arguments and results are now pure JSON at the cell boundary: `undefined` values
  in arguments are dropped, a `BigInt` argument rejects the call (old structured-clone
  semantics differed; pinned by tests).
- **Changed: `console.log` of objects prints JSON** (`{"a":1}`) instead of `util.inspect`
  (`{ a: 1 }`) — deterministic, and a side effect of the cell's no-host-object rule.
  Measured cost: none measurable (n=50, fresh-spawn medians ~35–37ms, same as before the
  cell). Accident-surface reduction, **not** a security boundary (trust posture unchanged;
  Node's `vm` is not a sandbox against determined adversaries — see ADR-0019 for the
  residual cosmetic leaks). Deliberately not adopted from the reference designs: determinism
  bans (no replay/journal to serve), process-per-run (warm pool is an asset), QuickJS (WASM
  dependency with no matching gain). 35 new test cases cover visibility, the escape battery
  (13 cases, incl. preamble-internal names), cross-realm semantics, isolation, and protocol
  edges — each proven live by mutation probes (3 mutations, each turning exactly its own
  cases red).

## [6.2.0] - 2026-10-28

### Added

- **Lean child process argv**: children are now spawned with `--no-extensions --no-skills`
  (extension discovery noise — user skills, host-side prose, discovered extensions — no longer
  rides into every child), and `--no-mcp` when the host pi is ≥ 1.1.0 (the flag first appears
  there; `EngineContext.piVersion` is resolved once at session start). Measured on real
  children: worst-case per-child input drops 86% (32524 → 4356 tokens).
- **Cache-aware usage observation**: the JSONL stream parser now carries pi ≥ 1.4.0's
  `usage.cacheRead` / `usage.cacheWrite` into the observed usage (absent on older pi, floor-safe).

### Changed

- **Tighter child report contract prose**: summary is the deliverable, findings carry
  load-bearing evidence only, no recapping read content, no report .md files. JSON shape
  unchanged. Measured output reduction: -57% on recap-prone tasks, -9~23% on mixed tasks.
- `create-a-task.md` gains briefing discipline (exact paths, state what the final message
  must carry, merge same-domain work into one serial child).
- `docs/pi-version-matrix.md`: `--no-mcp` first-appearance (1.1.0) and 1.4.0 usage cache
  fields recorded.

## [6.1.0] - 2026-10-27

### Added

- **Task traces have a capacity boundary and a compressed archive** (spec decision 29).
  Terminal records are capped at the newest 500 (`taskTraceKeep`, evicted oldest-first
  by `(finishedAt, taskId)`; non-terminal records are never evicted). Runtime evictions
  are archived — record and output gzip-compressed (3.4x measured on real child
  streams) on an async event-loop chain the main path never waits on; boot-time
  history is deleted directly. Archived traces stay retrievable by exact id through
  `ptc_task_output` for 30 days from archival (`archiveTtlDays`; archive files are
  purged at boot, 500 per pass). All three knobs live in `~/.pi/agent/ptc.json`;
  `archiveEnabled: false` restores immediate delete.
- **`outputTruncated` on task records and results.** Child stdout now has a 16MB
  tail cap (the stderr cap's long-missing twin), so a runaway child can no longer
  exhaust the host's memory; the record says when the trace is tail-only.

### Fixed

- **The task door no longer advertises a `cwd` parameter nothing consumed** (audit F1).
  It was pre-planted in the shared parameter table, but neither entry point forwarded
  it and no engine layer accepted it; the schema now tells the truth.
- **Search memory keeps pages opened directly** (audit F5). `open` on a URL that
  never appeared in search results previously had its text silently dropped, so a
  later `find` on the same page re-fetched and double-spent quota; a fallback bucket
  (same 400K budget) now holds it.
- **Value-tree rendering enforces the frozen contract** (audit F7, ADR-0016): at most
  6 children per level with an explicit `…（余 N 项）` marker, and line width back to
  the contracted 120 — previously a 100k-element array rendered in full before the
  downstream truncator threw the work away.
- **Pooled workers drop their per-run listeners when returned** (audit F8); dozens of
  programs in one turn no longer pile dead closures on the reused workers.
- **The task face no longer removes user-pinned tools** (audit F9): visibility sweeps
  with zero records now retract only tools the session added itself.
- **Dead code removed** (audit F6): `listAgentNames`, `drainGraceMs`, a duplicated
  `pi-tui` devDependency; three rich-row renderer bounds formally de-registered via
  [ADR-0016](docs/adr/0016-render-bounds-cleanup.md) instead of being deleted as junk.

### Changed

- **Value-tree lines narrow from 200 to the contracted 120 characters** — a
  model-visible shortening of oversized render lines.

## [6.0.3] - 2026-10-26

### Fixed

- **The route index fits its token budget again.** Every route line carried the
  detail file's absolute path; in an installed package that pushed the index to 695
  tokens against the 560 ceiling, so every turn's system prompt ended with a
  `> WARNING: index over token budget` line — and the warning told the model to
  move the details into the directory they were already in. The directory is now
  stated once and each line keeps only the file name: 481 tokens.
- **`/ptc mode` no longer claims it is narrowing.** PTC mode stopped narrowing the
  tool loadout in 6.0.1, but the command's reply still read `mode=on（收窄中）`.
  It now reads `on（引导层）`.
- **A tool result that is an image no longer carries its base64 into the program.**
  pi's `read` returns `{type:"image", data:<base64>}` for image files, so the whole
  image ended up in the program's return value as text — while the image itself was
  already handed to the model as an image block. The bridge now returns the
  readable note instead.
- **The binding scope no longer lists tools the session cannot call.** The fallback
  to "every registered tool" now applies only to the pi versions without a
  nested-call channel (0.86/0.87). On 0.99+ the session's own active set is used,
  so a session that narrowed its tools no longer sees bindings that would be
  rejected on the first call.

### Changed

- The seven route detail files live in one place now
  (`packages/routes/docs/routes/`); the identical copy at the repository root is
  gone, and the copy `prepack` drops there is now git-ignored.
- ADR-0015 records the reversal of its "no absolute path in the index" decision,
  the token ruler it actually uses, and the cost of the PTC-mode switch.

## [6.0.2] - 2026-10-26

### Fixed

- **Program-internal tool calls work across the whole supported range.** The tool
  execution context sits in a different argument slot on older pi releases, so the
  bridge now identifies it by "whoever carries `executeTool`" instead of a fixed position.
- **Tools return text to programs on every version.** pi 0.99–1.0.3 hand back a
  content-block array where 1.0.4+ hands back a string; the bridge normalises both into
  text, so `tools.read` reads the same way everywhere.
- **The binding scope is read from the session's own tool set.** On pi 0.86 and 0.87
  `getActiveTools()` lists only an extension's own tools, so the built-in tools are taken
  from `getAllTools()` there; on 0.99+ the active set is the declared set and is used as is.
- **A clear message where the platform has no channel at all.** pi 0.86 and 0.87 expose no
  nested tool execution API; a program's `tools.*` call now says so — "this pi version has
  no in-program tool channel (needs pi ≥ 0.99)" — instead of failing vaguely.

## [6.0.1] - 2026-10-26

### Fixed

- **Programs can call the session's tools again.** The binding bridge looked for
  `ctx.executeTool` on the session context. pi 1.4.0 exposes it on the **tool execution
  context** — `execute(toolCallId, params, signal, onUpdate, ctx)` — with the signature
  `executeTool(name, args, options)`. Every `tools.*` call inside a program failed with
  "executeTool 不可用". Measured on a real pi: a program that reads `/etc/hosts` now gets
  its length back.
- **Route details ship with the package and resolve.** The seven `docs/routes/*.md` files
  are in the npm tarball now, and the route index points at their absolute path inside the
  installed package, so the model's `read` finds them instead of a path relative to the
  user's project.

### Changed

- **PTC mode no longer narrows the tool loadout.** On pi 1.4.0 a tool is callable from a
  program only while it is active, so narrowing took `tools.read` away from programs too
  ("Tool read not found"). A built-in tool's exposure is not an extension's to set, so the
  two cannot both hold. PTC mode is now a routing lead in the system prompt: the built-in
  tools stay visible and callable, from the model and from programs.

## [6.0.0] - 2026-10-26

### Changed

- **Clean-room rewrite.** The package is rebuilt as seven packages — `entry`, `ptc`,
  `dispatch`, `task`, `tui`, `routes`, `search` — and ships as one self-contained
  artifact. The previous implementation is preserved on `backup/main-legacy-20261026`.
- **Two surfaces, detected.** `full_ptc` keeps the PTC pair model-facing; `codemode_ptc`
  registers underneath pi's codemode and exposes the task door to scripts. There is no
  setting.
- **Subagent dispatch is a task engine.** Every dispatch gets a record, a slot, and its
  own `pi` process. Busy means queue, not reject. Reports arrive through
  `ptc_child_report` first, with the trailing-JSON channel as fallback.
- **The task face** (`ptc_task_list` / `ptc_task_output` / `ptc_task_stop`) appears only
  while there is a task to see.
- **Web search lives in children.** `web_ds_search` registers only inside dispatched
  children and is off by default.

### Compatibility

- pi `>= 0.86.0`. Real-machine smoke tests cover 0.86.0, 0.87, 0.99, 1.0, 1.1, 1.2,
  1.3, and 1.4 — including a program that dispatches a real child process.
