# pi-ptc-subagents

Programmable tool calling and subagent dispatch for [pi](https://pi.dev) — and a
[Kimi Code](https://www.kimi.com/code) plugin (`ptc-tools`, MCP) that brings the same
"write one program, batch-call your tools" to Kimi sessions. The npm package covers pi;
the Kimi Code plugin ships from this repo's GitHub Releases.

pi calls tools one at a time. On pi, the model writes a program that calls them in one
go — and can spawn pi subagents from inside it. On Kimi Code, the plugin gives the model
one program tool over a fixed file-tool set.

**One program, fifty tool calls — your context sees only the result.**

<video src="https://cdn.jsdelivr.net/gh/a1121611810/pi-ptc-subagents@main/docs/assets/ptc-demo.mp4" autoplay muted loop playsinline><img src="docs/assets/ptc-demo.gif" alt="pi-ptc-subagents: 16 read calls one by one vs one ptc_run_code call; a subagent dispatched from inside the program as a zero-model child process; and the engine running the same program with no pi and no model"/></video>

```
on pi
  full_ptc      model ──▶ ptc_run_code ──▶ program ──┬──▶ tools.read · grep · edit · …   (session tools)
                                                     └──▶ pi_task_ptc ──▶ pi child · program child ──▶ report · envelope

  codemode_ptc  model ──▶ codemode script ───────────┬──▶ tools.read · grep · edit · …   (session tools)
                                                     └──▶ pi_task_codemode ──▶ pi child ──▶ report

on kimi (MCP)
                model ──▶ ptc_run_code ──▶ program ──────▶ tools.read · grep · glob · edit   (fs 四件套, workdir-locked)

                                          one call in, one result back — never the calls in between.
```

## On pi

- **One program, many tool calls.** `ptc_run_code` and `ptc_workflow` run TypeScript in a
  worker. The program uses the session's tools as `tools.read(...)`, `tools.grep(...)`.
  Only the result, the logs, and truncated output come back. On a codemode session, pi's
  own codemode runs the script; this package supplies the task door underneath it.
- **Real subagents.** `pi_task_ptc` inside a program, `pi_task_codemode` inside a codemode
  script. Every task gets its own pi process and its own report. Busy means wait, not reject.
  Pass `program` (PTC source) instead of a natural-language task and the child is the engine
  CLI, not a pi session — no model, zero tokens, workdir-jailed; for mechanical work whose
  solution can be fully written down before dispatch.
- **Visibility.** `ptc_task_list`, `ptc_task_output`, `ptc_task_stop` appear when there is
  a task to look at.
- **Search, where it belongs.** `web_ds_search` registers only inside dispatched children.
  Off by default.
- **Documents, same channel.** `doc_ds_ocr` turns local PDF / Word / PPT / images into
  text. It also registers only inside dispatched children, behind its own `webDsOcr`
  switch (off by default) — the file leaves your machine, so it can be closed on its own.

```ts
// full_ptc, inside ptc_run_code
const r = await tools.pi_task_ptc({ task: "audit the auth code", wait: true });

// codemode_ptc, inside a codemode script
const r = await tools.pi_task_codemode({ task: "audit the auth code", wait: true });

return r.report?.summary ?? r.text;
```

### Surfaces

- **`full_ptc`** — the PTC pair is model-facing. Programs reach tasks with `pi_task_ptc`.
- **`codemode_ptc`** — pi's codemode orchestrates. Scripts reach tasks with
  `pi_task_codemode`; the PTC pair is not registered at all.

Which one you get depends on whether `codemode` is loaded and callable. Nothing to configure.

### PTC mode

On a `full_ptc` session, PTC mode adds a routing lead to the system prompt: batch your
tool calls into one program. `/ptc off` drops the lead.

It does not hide the built-in tools from the model. pi keeps a tool callable from a
program only while it is active, so narrowing the loadout would take `tools.read` away
from the program too — the two cannot both hold on pi 1.4.0–1.5.2.

## The Kimi Code plugin (`ptc-tools`)

Two MCP tools; the host's own tools remain the orchestrator (no subagent door here —
Kimi Code ships its own Agent tool, so this plugin doesn't duplicate one):

- **`ptc_run_code({ code, description, workdir, timeoutMs? })`** — a TypeScript program in
  the same vm cell as on pi, over a fixed tool set: `read` / `grep` / `glob` / `edit`.
  Every path is realpath-checked and confined to `workdir`; `edit` lands atomically and
  requires a unique `old_string`. No `bash`, no task dispatch inside the program.
- **`web_ds_search`** — search / open / find, callable directly (no child process needed).
  Quota is per MCP server process (default 30 calls, `0` = unlimited); the DeepSeek key
  resolves from env, then Kimi Code's `config.toml`.
- **`doc_ds_ocr`** — local PDF / Word / PPT / image to text, callable directly. The file
  is uploaded to DeepSeek for recognition, so only paths inside `workdir` are accepted.
  Shares the quota above with `web_ds_search`.

Install with `/plugins install https://github.com/a1121611810/pi-ptc-subagents` — the bare repo
URL tracks the latest GitHub Release (pinned URLs get no update checks); run `/reload` to
activate. A bundled `ptc` skill teaches the model when to write a program instead of
fanning out tool calls one by one.

**You get told when a new version lands.** The plugin ships a `UserPromptSubmit` hook that
compares its own version against the latest GitHub Release; when they differ, the notice is
attached to your next message and the agent says so in its reply. No marketplace setup, no
config, nothing to click. Update with
`/plugins install https://github.com/a1121611810/pi-ptc-subagents` — the bare repo URL
installs the latest release.

**Optional: the marketplace badge.** Kimi Code also shows "update 7.1.0 → 7.5.0" in `/plugins`
for plugins a marketplace catalog can match by id, and this repo ships such a catalog
(`plugin-marketplace.json`). But pointing Kimi Code at it _replaces_ the default catalog, so
the official plugins drop out of the panel and lose their update notifications. Treat it as
opt-in, not as a setup step.

## The engine on its own (no model, no pi)

The PTC runtime is a zero-dependency engine inside this package. Install it and run programs
with no model in the loop — a batch job, a CI step, or a script you wrote yourself.

```bash
npm i pi-ptc-subagents
```

```ts
import { createFsBindings, runPtcProgram } from "pi-ptc-subagents/ptc";

const outcome = await runPtcProgram({
  code: `const files = await tools.glob({ pattern: "*.md" });
         return { files, hits: await tools.grep({ pattern: "TODO", path: "." }) };`,
  bindings: createFsBindings(process.cwd()),
  cwd: process.cwd(),
});
```

Or from the shell:

```bash
ptc prog.ts --workdir .
```

The program sees the same vm cell as on pi: `tools.*` is the only door out, and the file tool
set is confined to `workdir`. The engine pulls in nothing — no pi, no dependencies at all.

## Install (pi)

```bash
pi install npm:pi-ptc-subagents
```

From a local checkout:

```bash
pnpm install && pnpm run build && pi install /abs/path/to/this/repo
```

To run one build without touching your settings:

```bash
pi -ne -e packages/entry/dist/index.js
```

Requires Node ≥ 22.19.

## Configuration (pi)

`~/.pi/agent/ptc.json` — all optional:

- `defaultMode` — enter PTC mode on `full_ptc` sessions. Default `true`.
- `whyEnabled` — carry the caller's reason into the child. Default `true`.
- `webDsSearch` / `searchMaxCalls` — web search in children; off by default, 30 calls per
  child when on (`0` means unlimited).
- `truncationMaxBytes` / `truncationMaxLines` — the cap on tool results entering the
  model's context (default 16KB / 2000 lines). Priority is fixed: explicit arguments > environment
  variables (`PI_PTC_TRUNCATION_MAX_BYTES` / `PI_PTC_TRUNCATION_MAX_LINES`) > these two keys >
  the defaults. The two keys work independently; an illegal value (0, negative, fractional, string)
  falls back to the default. Read once at startup — edit the file and restart to take effect.
- `taskTraceKeep` / `archiveEnabled` / `archiveTtlDays` — task trace retention (decision 29):
  terminal records kept in the hot store (default 500); evicted traces go to a compressed
  archive unless `archiveEnabled: false` (immediate delete); archive lives `archiveTtlDays`
  days (default 30) and stays retrievable by exact id via `ptc_task_output`.
- `noSkimpPtc` / `noSkimpSub` — "no skimped runs" mode, both default `false` (only an
  explicit `true` turns one on). When on, one extra paragraph goes into the parent's prompt
  (`noSkimpPtc`) and into every child's system prompt (`noSkimpSub`): run the real thing —
  make real calls, run the end-to-end checks, don't substitute mocks, don't skip a
  slow-but-real check because it is slow. It is a double-edged sword: slower, costlier
  runs. Nothing else changes — no gate, no tool narrowing, and **no budget is actually
  raised**: it is a prompt instruction, not a capacity switch (the name says what it does,
  not what it promises). In a pi session you can flip either switch without editing the
  file: `/ptc noskimp on|off|reset` and `/ptc noskimp-sub on|off|reset` (`reset` falls back
  to the file value). The pi TUI shows a standing banner while a switch is on. The Kimi
  edition has `noSkimpPtc` plus the same two truncation keys
  (`truncationMaxBytes` / `truncationMaxLines`), in `~/.kimi-code/ptc.json` (no command, no
  banner).
  Provenance: the wording comes from DeepSeek Harness's `docs/testing.zh.md`
  §带密钥策略 — "不要吝惜真实 API 测试；无密钥测试只能证明底层通路" — i.e. don't skimp on
  _real_ (with-credentials) runs, because mock-level green proves the wiring, not the
  product. It used to be called `maxTokenToPTC` / `maxTokenToSub` and say "your token
  budget is unlimited"; that name claimed a cap was lifted (none was) and the wording named
  an amount instead of an action.
  **No measured benefit — keep both off by default.** Attempts to measure one on this
  repo's own harnesses (closed-book fact extraction, multi-industry web research, and
  real-issue SWE-bench fixing; two models) found **no quality difference** — the only
  consistent effect was more output tokens and more spend. Those attempts were also not
  rigorous enough to publish an effect size from (small samples, grader bugs found
  mid-flight, part of the sample destroyed by provider rate limits), so treat this as
  "no evidence of benefit", not as a measured zero. If you need a number, build your own
  harness — the paragraph is one prompt section and changes nothing else.
  Use them as a one-shot switch for a task where mocked runs have actually misled you,
  and watch the token bill rather than expecting a quality jump.

### Changelog language

The changelog and the "what's new" notice follow the user's language: a `zh*` locale
(zh, zh-TW, zh-HK, …) shows Chinese, everything else shows English. Set
`PI_PTC_LANG=zh` or `PI_PTC_LANG=en` to override it; otherwise the locale is taken
from `LC_ALL` → `LC_MESSAGES` → `LANG` (empty and `C`/`POSIX`/`C.UTF-8` are
skipped) and finally the host's `Intl` locale. The Chinese text ships as
`CHANGELOG.zh-CN.md` inside the installed package — if that file or a version
section is missing, the English changelog is shown instead.

### Truncation budget

Tool results are truncated before they enter the model's context: **default 16KB or
2000 lines** (was 50KB). The head and tail are kept, the middle is elided, and the marker
line gives the elided line range plus the path of a temp file holding the full output.
16KB was chosen from a 1,151-session / 9,830-turn corpus: it touches 4.8% of sessions and
an estimated 1.5% of prompt on the tools this package truncates; 50KB truncated 0.1% of
results and saved ≈0 (`docs/spec/token-governance.md`).

Restore the old 50KB cap with `PI_PTC_TRUNCATION_MAX_BYTES=51200` (and optionally
`PI_PTC_TRUNCATION_MAX_LINES`); the trade-off is fewer bytes saved and more long results
left in context. Both editions share this setting. From a repository checkout, recompute
the 8KB / 16KB / 50KB comparison on your own session corpus with
`node scripts/token-truncation-sweep.mjs` (`--help` lists options; `--json` prints the
same numbers as data). Neither the script nor `docs/spec/token-governance.md` is part of
the published npm package.

## Trust posture

Programs run in a vm cell on both editions (ADR-0019, v7.0.0): the only door out is
`tools.*`, which goes through the same tool pipeline as a direct call. Programs do not
see `process`, `fetch`, or dynamic `import` — code that used them broke in v7.0.0.

That is an alignment of power paths, not a security boundary. There is still no OS
sandbox: whatever the bound tools can do, a program can do, and a dispatched child is a
full pi process running as you. `bash` is not in the program binding table on either edition.

## Compatibility

pi `>= 0.86.0`, tracked against latest (currently 1.5.2). Two version facts matter:

- **In-program session tools need pi ≥ 0.99 for the nested call channel.** On 0.86/0.87 a
  program still evaluates, still dispatches tasks, and still calls `read` / `write` / `edit` /
  `grep` / `ls` / `find` — pi has no nested tool-call channel there, so the extension builds
  pi's own tool definitions (its public `create*ToolDefinition` factories) and calls them
  directly. Same tools, same parameter shapes as 0.99; only the call path differs. The
  codemode surface itself still only exists from 0.99. That fallback is gated on the pi
  version: on 0.99+ a missing call channel is an error, not a silent bypass of pi's tool
  pipeline.
- Everything else in the 0.86–1.5 range is covered by real-machine smoke tests, including
  a program that dispatches a real child process. Per-version details:
  [docs/pi-version-matrix.md](./docs/pi-version-matrix.md).

## Documentation

- [AGENTS.md](./AGENTS.md) — how this repository is built and guarded
- [docs/adr/](./docs/adr/) — decisions, 0001–0020
- [docs/prototypes/](./docs/prototypes/) — spec and status pages
- [docs/research/](./docs/research/) — evidence notes

## License

Apache-2.0. See [LICENSE](./LICENSE).
