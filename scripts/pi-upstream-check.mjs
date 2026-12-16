#!/usr/bin/env node
// 只读漂移检查：查询 npm 上 @earendil-works/pi-coding-agent / pi-tui 的 latest，
// 对照仓内 7 处版本钉子（见 workflows/auto-maintenance.md「版本发现」）。
// 输出 nextVersion = 大于 ceiling 的最小版本（本轮目标版本）与 missing = 全部大于 ceiling 的版本。
// 用法：node scripts/pi-upstream-check.mjs [--json] [--assume-latest <ver>]
//   --json                机器可读输出（stdout 单个 JSON）
//   --assume-latest <ver> 不查 npm，假定 pi 与 pi-tui 的 latest 都是 <ver>（离线自检用）
// 退出码：0 无漂移 · 1 有漂移 · 2 检查未完成（依赖/网络/解析失败，黄线）
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PI = "@earendil-works/pi-coding-agent";
const TUI = "@earendil-works/pi-tui";
const SEMVER = /^\d+\.\d+\.\d+$/;

const args = process.argv.slice(2);
const asJson = args.includes("--json");
const assumeIdx = args.indexOf("--assume-latest");
const assumedLatest = assumeIdx >= 0 ? args[assumeIdx + 1] : null;
if (assumeIdx >= 0 && !SEMVER.test(assumedLatest ?? "")) {
  fail("--assume-latest 需要一个 x.y.z 版本号");
}

function fail(message) {
  if (asJson) {
    process.stdout.write(
      JSON.stringify({ status: "error", ok: false, problems: [message] }, null, 2) + "\n",
    );
  } else {
    process.stderr.write("ERROR: " + message + "\n");
  }
  process.exit(2);
}

function read(rel) {
  try {
    return readFileSync(join(ROOT, rel), "utf8");
  } catch (e) {
    fail("读不到 " + rel + "：" + (e && e.message ? e.message : String(e)));
  }
}

function cmp(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

function npmLatest(pkg) {
  try {
    const out = execFileSync("npm", ["view", pkg, "dist-tags.latest"], {
      encoding: "utf8",
      timeout: 60_000,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    if (!SEMVER.test(out)) throw new Error("非 x.y.z 的 latest：" + JSON.stringify(out));
    return out;
  } catch (e) {
    const detail = e && e.stderr ? String(e.stderr).trim().split("\n").slice(-1)[0] : "";
    fail(
      "npm view " +
        pkg +
        " dist-tags.latest 失败（黄线：网络/registry）：" +
        (detail || (e && e.message) || String(e)),
    );
  }
}

function npmVersionsAbove(pkg, ceiling) {
  try {
    const out = execFileSync("npm", ["view", pkg, "versions", "--json"], {
      encoding: "utf8",
      timeout: 60_000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const list = JSON.parse(out);
    if (!Array.isArray(list)) throw new Error("versions 不是数组");
    return list.filter((v) => SEMVER.test(v) && cmp(v, ceiling) > 0).sort(cmp);
  } catch (e) {
    fail(
      "npm view " +
        pkg +
        " versions 失败（黄线：网络/registry）：" +
        ((e && e.message) || String(e)),
    );
  }
}

function matchOne(rel, re, what) {
  const m = read(rel).match(re);
  if (!m) fail(rel + " 里找不到" + what);
  return m[1];
}

const latestPi = assumedLatest ?? npmLatest(PI);
const latestTui = assumedLatest ?? npmLatest(TUI);

const rootPkg = JSON.parse(read("package.json"));
const entryPkg = JSON.parse(read("packages/entry/package.json"));
const tuiPkg = JSON.parse(read("packages/tui/package.json"));
const lock = read("pnpm-lock.yaml");

const ceiling = matchOne(
  "docs/pi-version-matrix.md",
  /ceiling[^\n]*?当前\s*\**(\d+\.\d+\.\d+)/,
  " ceiling（当前 x.y.z）",
);
const floor = matchOne(
  "docs/pi-version-matrix.md",
  /floor\s*=\s*\*\*(\d+\.\d+\.\d+)\*\*/,
  " floor（**x.y.z**）",
);

function lockVersions(name) {
  const re = new RegExp("^\\s{2,}'?" + name.replace("/", "\\/") + "@(\\d+\\.\\d+\\.\\d+)", "gm");
  const set = new Set();
  for (const m of lock.matchAll(re)) set.add(m[1]);
  return [...set].sort(cmp);
}

function versionFromSpec(spec) {
  if (typeof spec !== "string") return null;
  const m = spec.match(/(\d+\.\d+\.\d+)/);
  return m ? m[1] : null;
}

const harnessVer = matchOne(
  "tests/helpers/pi-harness.ts",
  /^fakePiOnPath\(\s*["']([^"']+)["']\s*\)/m,
  '顶层 fakePiOnPath("x.y.z")',
);
const liveVer = matchOne(
  "tests/live/version-smoke.test.ts",
  /SMOKE_VERSIONS\s*\?\?\s*["']([^"']+)["']/,
  ' SMOKE_VERSIONS ?? "x.y.z" 默认值',
);
const smokeListRaw = matchOne(
  "scripts/version-smoke.sh",
  /VERSIONS="\$\{SMOKE_VERSIONS:-([^}]*)\}"/,
  " VERSIONS 默认清单",
);
const smokeVersions = smokeListRaw.trim().split(/\s+/).filter(Boolean);
const smokeMax = [...smokeVersions].sort(cmp).slice(-1)[0];

const lockPi = lockVersions(PI);
const lockTui = lockVersions(TUI);

const pins = [
  {
    id: "package.json devDependencies pi-coding-agent",
    file: "package.json",
    raw: rootPkg.devDependencies?.[PI] ?? null,
    version: versionFromSpec(rootPkg.devDependencies?.[PI]),
  },
  {
    id: "packages/entry/package.json dependencies pi-tui",
    file: "packages/entry/package.json",
    raw: entryPkg.dependencies?.[TUI] ?? null,
    version: versionFromSpec(entryPkg.dependencies?.[TUI]),
  },
  {
    id: "packages/tui/package.json dependencies pi-tui",
    file: "packages/tui/package.json",
    raw: tuiPkg.dependencies?.[TUI] ?? null,
    version: versionFromSpec(tuiPkg.dependencies?.[TUI]),
  },
  {
    id: "pnpm-lock pi-tui",
    file: "pnpm-lock.yaml",
    raw: lockTui.join(", "),
    version: lockTui.length === 1 ? lockTui[0] : null,
  },
  {
    id: "pnpm-lock pi-coding-agent",
    file: "pnpm-lock.yaml",
    raw: lockPi.join(", "),
    version: lockPi.length === 1 ? lockPi[0] : null,
  },
  {
    id: "tests/helpers/pi-harness.ts fakePiOnPath",
    file: "tests/helpers/pi-harness.ts",
    raw: harnessVer,
    version: harnessVer,
  },
  {
    id: "tests/live/version-smoke.test.ts SMOKE_VERSIONS 默认值",
    file: "tests/live/version-smoke.test.ts",
    raw: liveVer,
    version: liveVer,
  },
  {
    id: "scripts/version-smoke.sh VERSIONS 最大值",
    file: "scripts/version-smoke.sh",
    raw: smokeVersions.length + " 项，最大 " + smokeMax,
    version: smokeMax,
  },
  {
    id: "docs/pi-version-matrix.md ceiling",
    file: "docs/pi-version-matrix.md",
    raw: ceiling,
    version: ceiling,
  },
];
for (const p of pins) p.ok = p.version === ceiling;

const peers = {
  "package.json": rootPkg.peerDependencies?.[PI] ?? null,
  "packages/entry/package.json": entryPkg.peerDependencies?.[PI] ?? null,
  "packages/tui/package.json": tuiPkg.peerDependencies?.[PI] ?? null,
};
const peerExpected = ">=" + floor;
const frozenOk = Object.values(peers).every((v) => v === peerExpected);

const problems = [];
for (const p of pins) {
  if (!p.ok)
    problems.push(
      "钉子不一致：" +
        p.file +
        " " +
        p.id +
        " = " +
        (p.version ?? "缺失") +
        "（ceiling " +
        ceiling +
        "）",
    );
}
if (latestPi !== latestTui)
  problems.push("上游两个包 latest 不一致：" + PI + "=" + latestPi + "，" + TUI + "=" + latestTui);
if (latestPi !== ceiling) problems.push("上游漂移：ceiling " + ceiling + " → latest " + latestPi);
if (!smokeVersions.includes(ceiling))
  problems.push("scripts/version-smoke.sh VERSIONS 未包含 ceiling " + ceiling);
if (!frozenOk)
  problems.push(
    "floor/peer 契约出现不一致（不自动改，需人工确认）：floor=" +
      floor +
      "，peer=" +
      JSON.stringify(peers),
  );

let missing = [];
let nextVersion = null;
if (SEMVER.test(latestPi) && cmp(latestPi, ceiling) > 0) {
  if (assumedLatest) {
    nextVersion = assumedLatest;
  } else {
    missing = npmVersionsAbove(PI, ceiling);
    nextVersion = missing[0] ?? null;
    if (!missing.includes(latestPi)) problems.push("npm versions 清单里没有 latest " + latestPi);
  }
}

const drifted =
  latestPi !== ceiling ||
  latestTui !== ceiling ||
  pins.some((p) => !p.ok) ||
  !smokeVersions.includes(ceiling);
const status = drifted ? "drift" : "no-drift";

const result = {
  status,
  ok: status === "no-drift",
  upstream: { [PI]: latestPi, [TUI]: latestTui },
  ceiling,
  nextVersion,
  missing,
  pins,
  frozen: { floor, peers, expectedPeerRange: peerExpected, ok: frozenOk },
  problems,
};

if (asJson) {
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
} else {
  const lines = [];
  lines.push("pi-upstream-check（只读）");
  lines.push("");
  lines.push("上游 latest：" + PI + "=" + latestPi + "  " + TUI + "=" + latestTui);
  lines.push(
    "仓内 ceiling：" + ceiling + "（floor " + floor + "，peer 期望 " + peerExpected + "）",
  );
  lines.push("");
  lines.push("钉子对账：");
  for (const p of pins) {
    lines.push(
      "  " +
        (p.ok ? "ok  " : "DIFF") +
        "  " +
        p.id.padEnd(52) +
        " " +
        String(p.raw ?? "缺失").padEnd(18) +
        (p.ok ? "" : "≠ " + ceiling),
    );
  }
  lines.push("");
  lines.push(
    "硬边界（仅展示，不自动改）：peer " + JSON.stringify(peers) + (frozenOk ? "  ok" : "  DIFF"),
  );
  if (nextVersion) lines.push("下一目标版本（大于 ceiling 的最小版本）：" + nextVersion);
  if (missing.length > 0) lines.push("缺失版本（" + missing.length + "）：" + missing.join(" "));
  if (drifted) {
    lines.push("");
    lines.push("DRIFT: " + problems.join("；"));
    lines.push("下一步：按 workflows/auto-maintenance.md「有漂移」路径处理。");
  } else {
    lines.push("");
    lines.push("NO-DRIFT: 钉子与上游 latest 一致。");
  }
  process.stdout.write(lines.join("\n") + "\n");
}

process.exit(status === "drift" ? 1 : 0);
