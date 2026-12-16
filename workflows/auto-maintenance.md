# 自动维护（pi 上游跟版规程）

本文件是 pi-ptc-subagents 日常跟版的执行规格：每日定时任务读完本文件即可执行；改流程只改本文件，不改定时任务。**不要把会过期的当前版本号写进本文件**——所有版本一律用 `<ceiling>`（`docs/pi-version-matrix.md` 记录的 ceiling）、`<target>`（大于 ceiling 的最小上游版本，即本轮目标版本）、`<latest>`（上游 npm latest）、`<ver>`（某一版）指代，实际值以仓库文件与 npm 查询为准。**每轮只追当前 ceiling 的下一个版本，不跳版**：有问题的版本停下处理，不跳过它去跟更新的版本。

## 0. 触发与范围

- **定时**：每日 **06:00（Asia/Shanghai）** 由 MiniMax Code 桌面定时任务（Bunny 编排）唤醒一个任务专用对话。定时任务自身由协调者维护，本规程不创建、不修改它；其 prompt 只需写「读 `workflows/auto-maintenance.md` 执行；无新版静默退出；红灯按文档停下通知」。
- **仓库**：`$REPO=/Users/lilianda/develop/pi-ptc-subagents`。所有构建、验证、提交都在自建工作树里做；主工作树里的未提交/未跟踪文件（`.gitignore`、`bench/ab/`、`bench/ab2/`、`docs/proposals/route2-*` 等）一个字不碰。
- **日志与状态**：事项（pi-ptc-subagents 日常维护）的 `artifacts/auto-maint/`（见 §11），不污染仓库。
- **时限与串行**：单次运行总时限 90 分钟；每次运行最多追一个目标版本；重活串行，不并发跑重门禁。
- **逐版追平**：若 ceiling 落后上游多个版本，每日定时每轮只适配并推进到下一个版本（`<ceiling>` 的直接后继），多个缺失版本留待后续轮次逐版处理；不跨版、不跳版。

## 1. 锁与进程预检

每次唤醒先拿锁，再查有没有别的重活在跑；任一不满足就本轮跳过并记日志，不碰仓库。

```bash
LOCK=/tmp/pi-ptc-auto-maint.lock
# 原子拿锁；陈旧锁（owner 文件里的时间超过 3 小时，或 pid 已不在）删掉重拿
mkdir "$LOCK" 2>/dev/null || {
  # 读 $LOCK/owner（第一行 pid、第二行 epoch 秒）；超过 10800s 或 pid 不存在 → rm -rf "$LOCK" 后重试 mkdir 一次
  # 仍拿不到 → 记日志 skipped-locked，静默退出
}
printf '%s\n%s\n' "$$" "$(date +%s)" > "$LOCK/owner"
# 预检：有并发重活（手动发版、真机测试、变异门禁）→ 记 skipped-busy，释放锁并退出
if pgrep -fl 'version-smoke\.sh|mutate\.mjs|vitest|pi -ne' >/dev/null 2>&1; then
  echo "skipped-busy: 检测到并发重活" ; rm -rf "$LOCK" ; exit 0
fi
```

结束或异常退出都必须释放锁（`trap 'rm -rf "$LOCK"' EXIT`）。锁内做任何事之前先把本轮目录 `artifacts/auto-maint/<YYYY-MM-DD>/` 建好。

## 2. 版本发现与 7 处钉子对账

用确定性只读脚本收口，不手工比对：

```bash
cd "$REPO"
node scripts/pi-upstream-check.mjs          # 人读输出
node scripts/pi-upstream-check.mjs --json   # 机器可读（落 run.json 用）
```

- **只读**：不写仓库、不安装包；查询 npm 的 `@earendil-works/pi-coding-agent` 与 `@earendil-works/pi-tui` 的 `dist-tags.latest`（以及 `pi-coding-agent` 的 `versions` 列表），给出 `nextVersion`（大于 ceiling 的最小版本，即 `<target>`；无则 `null`）与 `missing`（全部大于 ceiling 的版本），并对照仓内钉子。
- **退出码**：`0` 无漂移 · `1` 有漂移 · `2` 检查未完成（网络/registry/解析失败，属黄线）。
- `--assume-latest <ver>`：不查 npm、假定两包 latest 为 `<ver>`，仅供离线自检脚本（不列缺失版本；`nextVersion` 在 `<ver>` 大于 ceiling 时取该假定值，否则 `null`）。

脚本对账的 7 类钉子（下表 8 处位置，全部应等于 ceiling）：

| #   | 位置                                                                   | 形态                                                                                         |
| --- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 1   | `package.json` `devDependencies["@earendil-works/pi-coding-agent"]`    | `^<ver>`（dev 依赖）                                                                         |
| 2   | `packages/entry/package.json` `dependencies["@earendil-works/pi-tui"]` | 精确 `<ver>`                                                                                 |
| 3   | `packages/tui/package.json` `dependencies["@earendil-works/pi-tui"]`   | 精确 `<ver>`                                                                                 |
| 4   | `pnpm-lock.yaml`                                                       | `@earendil-works/pi-tui@<ver>` 与 `@earendil-works/pi-coding-agent@<ver>` 各只有一份解析版本 |
| 5   | `tests/helpers/pi-harness.ts`                                          | 顶层 `fakePiOnPath("<ver>")`（假 pi 默认版本）                                               |
| 6   | `tests/live/version-smoke.test.ts`                                     | `SMOKE_VERSIONS ?? "<ver>"` 默认值                                                           |
| 7   | `scripts/version-smoke.sh`                                             | `VERSIONS` 默认清单的最大项 = ceiling，且清单包含 ceiling                                    |
| 8   | `docs/pi-version-matrix.md`                                            | 第 3 行 `ceiling` 的「当前 x.y.z」                                                           |

**硬边界（脚本只展示，绝不自动改）**：`docs/pi-version-matrix.md` 的 floor 与 `package.json` / `packages/entry/package.json` / `packages/tui/package.json` 三处 `peerDependencies`（下限 = 矩阵 floor）保持不动，**暂不加 `<2.0.0` 上限**（等 pi 2.0 出现再议）；若脚本报 floor/peer 契约不一致，属红灯交人工确认，不自动修。

手工补充查询（脚本已覆盖 latest 与 nextVersion，下列用于确认目标版本细节与上游说明）：

```bash
git -C "$REPO" fetch origin main --tags
npm view @earendil-works/pi-coding-agent versions --json     # 升序中 > ceiling 的第一项 = 本轮 <target>；全部为缺失版本
npm view @earendil-works/pi-tui versions --json              # 确认其中也有 <target>
gh api repos/earendil-works/pi/releases/tags/v<ver> --jq '.name + "\n" + .body'   # 上游 GitHub 仓库是 earendil-works/pi
```

## 3. 无漂移：静默退出

脚本退出 `0` → `run.json` 记 `status: "no-drift"` → 释放锁 → 结束。**不提交、不通知、不跑构建/模型测试。** 整个无漂移轮只花两次 npm 查询与一次脚本执行。

## 4. 有漂移：目标版本选择与单版本适配策略

- **目标版本** `<target>` = `@earendil-works/pi-coding-agent` 的 `versions` 中**大于 ceiling 的最小版本**（semver 升序第一项；`--json` 的 `nextVersion`）。**不是**直接取 npm latest；`<latest>` 只用于判断是否还有后续版本（脚本退出码规则仍按漂移判定）。
- **目标版本可用性**：确认 `@earendil-works/pi-tui` 的 `versions` 里也有 `<target>`；没有（或两包 latest 不一致且影响到 `<target>`）视为上游异常/黄线：记 `deferred`，本轮不推进（不猜、不跳版）。
- **缺失版本集合** = `@earendil-works/pi-coding-agent` 的 `versions` 中大于 ceiling 的版本，按 semver 升序（`--json` 的 `missing`，首项即 `<target>`）。本轮只处理 `<target>`；其余留待后续轮次逐版追平（每日定时继续下一个版本）。
- **blocked 不跳版**：`state.json` 中 `blocked:<target>` 未满 7 天则本轮跳过该版本、不重复折腾，**且不跳过它去跟更新的版本**（记 `deferred` 静默退出）；满 7 天后可再试一次，或由用户解除。
- **上游变更取证**：读 `gh api repos/earendil-works/pi/releases/tags/v<target>` 正文，把 Breaking / 相关变更摘到 `report.md`。
- **单版本策略（不跳版）**：
  1. **静态比对**：`npm pack` 当前 ceiling 与 `<target>` 到 `/tmp/pi-inspect-<ver>/` 解包（`tar -xzf *.tgz --strip-components=1`），比较公开导出/类型与 CLI 帮助差异；`@earendil-works/pi-tui` 同样比。**声明路径（2026-12-16 首轮实测确认）**：`@earendil-works/pi-coding-agent` 类型入口 `dist/index.d.ts`（`exports["."].types`；`./rpc-entry` 只有 `import` → `dist/bundle/rpc-entry.js`），`@earendil-works/pi-tui` 类型入口 `dist/index.d.ts`（无 `exports` map，`main: dist/index.js`）；做法 = 比 `package.json` 的 `types`/`exports` + `dist/**/*.d.ts` 清单与内容 diff + `node <包>/dist/bundle/cli.js --help` 输出 diff。
  2. **单版真机**：用现有构建对 `<target>` 跑 `SMOKE_VERSIONS="<target>" bash scripts/version-smoke.sh`（脚本自愈装 shim 到 `/tmp/ptc-smoke-pi-<target>`，一次真模型四腿契约）。**任一层红都算有问题、进 §9 排障路径**——下一个版本有问题就停下处理，不跳过它去跟更新的版本。
  3. 静态 + 真机全绿 → 进正常跟版路径，**ceiling 只升到 `<target>` 这一个版本**；仍有更高版本（`<latest>` > `<target>`）时留待后续轮次按同一流程逐版继续。

## 5. 独立工作树

有漂移且要动手时，从 `origin/main` 另开工作树，不占主工作树：

```bash
git -C "$REPO" worktree add "$REPO/.worktrees/auto-maint-pi-<target>" -b "chore/auto-maint-pi-<target>" origin/main
cd "$REPO/.worktrees/auto-maint-pi-<target>"
pnpm install
```

所有改动、构建、验证、提交都在这个工作树内；主工作树那几项脏/未跟踪文件带不进提交也碰不到。推送成功后移除该工作树并删除临时分支；推送失败则保留并在报告里写明路径与分支。

## 6. 验证分层与绿黄红判定

### L1 静态 API 比对

即 §4 的静态比对（npm pack 解包比导出/类型/CLI 帮助）。发现 breaking 即红线。

### L2 仓内门禁（无模型）

全过才算绿；在独立工作树里逐条串行跑：

```bash
pnpm run check && pnpm run build && pnpm test && pnpm run lint && pnpm run fmt:check
pnpm run test:mutations:full
pnpm run test:site
pnpm run test:bench
pnpm run build:kimi && bash scripts/kimi-smoke.sh
```

`test:site` 需要站点构建与反事实 harness（不并发写同一工作树）；`test:bench` 需要 `uv` + python；缺依赖一律显式失败，不当通过。

### L3 真机冒烟（新 ceiling）

真模型 `magpie/deepseek/deepseek-flash`，前提：magpie 代理 `127.0.0.1:3425` 可用、`~/.pi/agent` 有凭据、已 `pnpm run build`。串行跑：

```bash
SMOKE_VERSIONS="<target>" bash scripts/version-smoke.sh
PATH=/tmp/ptc-smoke-pi-<target>/node_modules/.bin:$PATH node scripts/knobs-smoke.mjs
node scripts/session-model-smoke.mjs
node scripts/compact-inject-smoke.mjs /tmp/ptc-smoke-pi-<target>/node_modules/.bin
node scripts/ocr-smoke.mjs
```

收尾（每轮跟版或发版前）再跑一次全量 `bash scripts/version-smoke.sh`（脚本内置固定版本清单 + PATH 腿），确认 floor 与旧 ceiling 不回归。`publish.yml` 保持不跑真机（CI 无凭据），真机门禁由本流程在打 tag 前跑。

### 判定

- **绿**：静态无 breaking + L2 全退出 0 + L3 全退出 0 → 更新文档并提交。
- **黄线**：仅环境类失败（magpie 代理不可用、npm/GitHub 网络失败、shim 安装超时、`uv` 缺失、脚本退出 2 等），**没有任何不兼容证据** → 网络类自动重试最多 2 次退避；仍不行记 `deferred`，**不提交、不推送**，等下次定时。连续 2 次同一黄线才通知用户。
- **红线**：任何确定性失败（类型检查/构建/测试/lint/格式/变异/site/bench/kimi/smoke 断言失败，或静态比对发现 breaking）→ 不提交，进 §9 有问题路径。

## 7. 文档与钉子更新清单

正常跟版（全绿）后要同步改的（纯文档/钉子改动）：

- 7 处钉子（§2 表）：`package.json` devDep `^<target>`；`packages/entry/package.json`、`packages/tui/package.json` 的 `pi-tui` 精确 `<target>`；`pnpm install` 更新 `pnpm-lock.yaml`；`tests/helpers/pi-harness.ts` 顶层 `fakePiOnPath("<target>")`；`tests/live/version-smoke.test.ts` 默认 `SMOKE_VERSIONS` 改 `<target>`；`scripts/version-smoke.sh` 的 `VERSIONS` 清单；`docs/pi-version-matrix.md` ceiling。
- `scripts/version-smoke.sh` 的 `VERSIONS`：默认只常驻最新 ceiling（控制全量时长），保留跨分水岭版本；逐版追平期的中间版本实测结果记进矩阵，不常驻。
- `docs/pi-version-matrix.md`：更新 ceiling；新增「pi <target> 适配」一节，写清本轮 `<target>` 的实测结果、真机数字、静态比对结论、待测清零（后续轮次逐版追加）。
- `NOTES.md`「pi 版本素材」：更新 PATH 上的 pi 版本与 shim 目录说明。
- 若修了 PTC/dispatch 代码：按 `AGENTS.md` 硬规矩同步两份状态 HTML（`docs/prototypes/ptc-runtime-status.html`、`docs/prototypes/dispatch-engine-status.html` 及站点副本，以 `test:site` 门禁为准）；新增能力同步 `tests/registry/*.mjs` 能力矩阵（否则变异门禁红）；模型面散文中进 `routes`。
- **纯文档/钉子/ceiling 跟版**：不 bump 版本、不写 CHANGELOG、不打 tag，提交：`chore(compat): 跟进 pi <target>（ceiling/pins/matrix）`。

## 8. 提交与推送规则

```bash
git status --short                     # 复核只有预期文件
git add <显式文件列表>                  # 绝不 git add -A
git diff --cached --stat && git diff --cached   # 复核内容
git fetch origin main
git rebase origin/main                 # 仅当 origin/main 前进；有冲突 → 停手通知，不硬推
git push origin HEAD:main              # 从工作树分支 fast-forward 直推 main
```

- **永不 force / force-with-lease / 改写历史 / 删远端 tag / unpublish。**
- 推送成功后：`git -C "$REPO" worktree remove "$REPO/.worktrees/auto-maint-pi-<target>"` 与 `git -C "$REPO" branch -d chore/auto-maint-pi-<target>`；再 `git -C "$REPO" status --short` 确认主工作树仍是原来那几项。
- 推送被拒或冲突 → 停手报告，保留工作树。

## 9. 红线问题路径（mattpocock skills 顺序）

skills 位于 `~/.agents/skills`（用 `skill` 工具按名加载；仓库内的 `docs/agents/{issue-tracker,triage-labels,domain}.md` 是 `mattpocock/skills` 的 setup 产物，先读它们了解 issue 与标签约定）。按顺序：

1. **固化证据**：红灯命令、退出码、日志摘要、版本号记到 `artifacts/auto-maint/<YYYY-MM-DD>-pi-<ver>/`（脱敏，不落凭据）。
2. **`diagnosing-bugs`**：为本 bug 做紧的 pass/fail 反馈环（单腿脚本/单测试）；用中间版本 shim 二分版本区间；对照上游 `earendil-works/pi` 的 Release/源码/类型 diff 归因（是 pi 行为破坏还是我们的假设过时）。
3. **设计/范围（按需）**：涉及模块边界或接口调整用 `codebase-design`（必要时 `domain-modeling`/`grill-with-docs`），以仓内 ADR/spec/`GLOSSARY.md` 为准；破坏面大先用 `to-spec` 写清范围再 `implement-spec`；不需要动结构就跳过。
4. **`tdd` + `implement`**：先加失败测试/探针，再最小修复（遵守 ponytail 与 AGENTS：散文中进 `routes`、同步状态 HTML、新增能力同步 `tests/registry/*.mjs`）。
5. **`code-review` + `ponytail-review`**：提交前独立 review 改动，检查无越界、无秘密、无多余抽象。
6. **重跑验证**：失败项 → L2 全套 → L3 真机 → `<target>` 单版 smoke → 全量 `version-smoke.sh`（含 floor）全绿、矩阵补上实测数字，才算修好 → 回 §8 提交/推送/发版。
7. **修不好 / 超范围（停止升级）**：
   - **每个版本最多自动修 2 轮**；同一失败没有新假设不重复烧。
   - 遇到需要产品决策的事（放弃 floor、改 peer 区间、改公共 API、大重构）或 2 轮仍红 → 立即停手：**不 push**、保留工作树（报告路径+分支）、写本地 issue 草稿 `artifacts/auto-maint/<YYYY-MM-DD>/issue-draft.md`（含证据、复现命令、建议标签——按 `docs/agents/triage-labels.md`：`needs-triage` / `needs-info` / `ready-for-agent` / `ready-for-human` / `wontfix`）、桌面通知并回报用户，等用户决定；`state.json` 记 `blocked:<ver>`（7 天内定时任务跳过）。
   - **不自动开 GitHub issue / PR**（对外动作）；需要拆多张任务可用 `to-tickets` / `wayfinder` 只生成草案留本地，用户点头才 `gh issue create`。

## 10. 发版分层自动规则

两种情况分岔：

- **纯文档 / 钉子 / ceiling 跟版**：只推 `main`，**不发版**（不 bump `package.json`/`kimi.plugin.json`、不写 `CHANGELOG.md`、不打 tag、不建 Release）。
- **含代码/行为修复**：修好且全绿后，按 `workflows/release.md` 全自动走完（本路径下用户已授权：全部门禁与 dry-run 全绿即继续，不再停人工 checkpoint）：
  1. **版本号**：CHANGELOG 新节只有 `### Fixed` → patch；含 `### Added`/`### Changed` → minor；major 只在用户明说时。
  2. **发版提交**：`CHANGELOG.md` 顶部直接插新节（本仓无 `[Unreleased]` 段；英文、Keep a Changelog、带实测数字）；`package.json` 与 `kimi.plugin.json` 同步到 `X.Y.Z`；提交 `chore(release): X.Y.Z——<一句话>` 并推 `main`，记该 commit 为 R。
  3. **发版前验证（detached release worktree @ R）**：`pnpm install` → 全量 L2 门禁 + 全量 `scripts/version-smoke.sh` + `pnpm run build:kimi && bash scripts/kimi-smoke.sh` + `npm publish --dry-run`（抄 shasum）。
  4. **发布（CI，不是本地）**：`git tag -a vX.Y.Z -m "release X.Y.Z: <一句话>" R` → `git push origin vX.Y.Z` → `gh release create vX.Y.Z --generate-notes`（Kimi 更新检测只认 Release 对象）→ `gh run watch <publish run id> --exit-status`。
  5. **核验**：run 绿且日志有 `+ pi-ptc-subagents@X.Y.Z`；等传播（60s–2m30s）；`npm view pi-ptc-subagents dist-tags.latest` = X.Y.Z；`dist.shasum` 与 dry-run 一致；`dist.attestations` 有 SLSA provenance；干净空目录 `npm init -y && npm i pi-ptc-subagents@X.Y.Z` 后 `fs.readFileSync` 直读 `package.json` 校验。
  6. **失败分支**：dry-run shasum 与 CI 不一致 → 中止并调查，不假装没发生；tag 已推但 publish run 红 → 修后打新 tag，**绝不 unpublish**；任何门禁红 → 停手按 §9。
- **绝不本地 `npm publish`**；`publish.yml` 保持只做 tag 校验 + 门禁 + trusted publishing，保持不跑真机测试。

## 11. 反馈与日志

每次运行在事项的 `artifacts/auto-maint/` 下落：

- `<YYYY-MM-DD>/run.json`：检测到的 upstream/ceiling/nextVersion/missing、判定（`no-drift` / `deferred` / `ok` / `blocked` / `red`）、各门禁结果、commit sha、是否发版、耗时。
- `<YYYY-MM-DD>/logs/`：命令输出（脱敏；不落凭据/token）。
- `<YYYY-MM-DD>/report.md`：人读摘要；红灯时另有 `issue-draft.md`。
- `state.json`（跨次状态）：`last-seen-version`、`yellow-streak`、`blocked:<ver>`（含日期，7 天过期）。

| 结果                      | 反馈                                                                    |
| ------------------------- | ----------------------------------------------------------------------- |
| 无漂移                    | 静默，仅 `run.json` 一行 `no-drift`                                     |
| 黄线单次                  | 静默记 `deferred`，下次定时重试                                         |
| 黄线连续 2 次             | 桌面通知 + `report.md`                                                  |
| 正常跟版成功 / 修好后成功 | 一条简报：版本、门禁结果、commit 链接、是否发版；桌面通知               |
| 红线未修好 / 超范围       | 桌面通知 + 报告里列清卡点、工作树路径与分支、issue 草稿路径、不推送声明 |

## 12. 硬边界

- 永不 force push、不改写历史、不删远端 tag、不 unpublish；推送只做 fast-forward `HEAD:main`。
- 只在 `.worktrees/auto-maint-pi-<target>` 工作；主工作树原有脏/未跟踪文件一个字不动；提交只显式 `git add` 路径，绝不 `git add -A`。
- 锁 + 进程预检先于一切；重活串行；单次运行总时限 90 分钟，命令设超时（`version-smoke.sh` 内部每腿 `timeout 300`），超时即停并记 `deferred`。
- 红线每版最多自动修 2 轮；每次运行最多追一个目标版本（当前 ceiling 的下一个版本），不跳版。
- 不改 peer/floor 契约（保持矩阵 floor 与 `peerDependencies` 下限一致，暂不加 `<2.0.0`）。
- 不自动开 GitHub issue/PR；不本地 `npm publish`；不动用户主工作树、别的会话、定时任务自身、本机全局 pi。
- 凭据只在脚本自建的临时隔离目录使用，不写日志、不进仓；无漂移时不发生任何真模型调用。

## 13. 每轮执行清单（定时任务照此顺序）

1. 拿锁 → 进程预检（§1）；拿不到/有并发 → 记日志退出。
2. `node scripts/pi-upstream-check.mjs --json`（§2）：
   - 退出 `0` → 记 `no-drift`，释放锁，结束（§3）。
   - 退出 `2` → 记 `deferred`，按黄线规则处理（§6）。
   - 退出 `1` → 继续。
3. 取 `<target>` = `nextVersion`（大于 ceiling 的最小版本），确认 pi-tui 也有该版本、非 blocked，读 `v<target>` 上游 Release 说明（§4）。
4. 建独立工作树并 `pnpm install`（§5）。
5. 单版本：静态比对 + `<target>` 真机单腿（§4）；红 → §9 停下处理，不跳版。
6. L2 门禁 + L3 真机（§6）；按绿/黄/红判定分流。
7. 绿 → 更新钉子与文档（§7）→ 显式 add/提交 → fetch/rebase → fast-forward 推 `main`（§8）；含代码修复则继续分层发版（§10）。
8. 收尾：移除工作树与分支、核对主工作树状态、写 `run.json`/`report.md`、按 §11 通知、释放锁。
