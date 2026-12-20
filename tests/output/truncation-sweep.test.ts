// 截断量具对拍：scripts/token-truncation-sweep.mjs 的模拟截断必须与产品实现逐字一致。
// 量具独立实现（避免批量写临时文件），靠这条把「量出来的收益」钉在真实产品行为上。
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import {
  FAKE_FULL_PATH,
  LIMITS,
  colorEnabled,
  displaySessionDir,
  formatReport,
  parseSession,
  simulateTruncation,
  sweepCorpus,
} from "../../scripts/token-truncation-sweep.mjs";
import { applyAdr0015Truncation } from "../../packages/tui/dist/index.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const script = join(repoRoot, "scripts/token-truncation-sweep.mjs");
const runCli = (args: string[], cwd = repoRoot) =>
  spawnSync(process.execPath, args, { cwd, encoding: "utf8" });

it("截断量具·三档上限与产品截断输出逐字一致", () => {
  const inputs = [
    "x".repeat(20 * 1024),
    "中".repeat(20000),
    Array.from({ length: 2100 }, (_, i) => `L${String(i).padStart(4, "0")}|${"x".repeat(14)}`).join(
      "\n",
    ),
    Array.from({ length: 2001 }, (_, i) => `L${i}|${"y".repeat(118)}`).join("\n"),
    `${"a".repeat(9000)}\n${"b".repeat(9000)}`,
  ];
  for (const limit of [8 * 1024, 16 * 1024, 50 * 1024]) {
    for (const [index, input] of inputs.entries()) {
      const actual = applyAdr0015Truncation(input, { maxBytes: limit });
      const simulated = simulateTruncation(input, limit);
      const label = `limit=${limit} input=${index}`;
      expect(actual.truncated, label).toBe(simulated.truncated);
      const normalized = actual.fullOutputPath
        ? actual.text.split(actual.fullOutputPath).join(FAKE_FULL_PATH)
        : actual.text;
      expect(normalized, label).toBe(simulated.text);
    }
  }
});

const sessionFixture = [
  JSON.stringify({ type: "session", id: "s1", timestamp: "2026-12-20T00:00:00Z" }),
  JSON.stringify({ message: { role: "user", content: "hi" } }),
  JSON.stringify({
    message: {
      role: "assistant",
      usage: { input: 10, cacheRead: 90, cost: { input: 0.001, cacheRead: 0.002, total: 0.003 } },
      content: [{ type: "toolCall", id: "t1", name: "ptc_run_code", arguments: {} }],
    },
  }),
  JSON.stringify({
    message: {
      role: "toolResult",
      toolCallId: "t1",
      toolName: "ptc_run_code",
      content: [{ type: "text", text: "x".repeat(20000) }],
    },
  }),
  JSON.stringify({
    message: {
      role: "assistant",
      usage: { input: 20, cacheRead: 100, cost: { input: 0.001, cacheRead: 0.002, total: 0.003 } },
      content: [{ type: "text", text: "done" }],
    },
  }),
].join("\n");

const withTempDir = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), "ptc-sweep-test-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

it("截断量具·CLI 帮助与参数错误给出动作、退出码 2", () => {
  const help = runCli([script, "--help"]);
  expect(help.status).toBe(0);
  expect(help.stdout).toContain("用法：node scripts/token-truncation-sweep.mjs");
  const bogus = runCli([script, "--bogus"]);
  expect(bogus.status).toBe(2);
  expect(bogus.stderr).toContain("不认识的参数：--bogus");
  expect(bogus.stderr).toContain("--help");
});

it("截断量具·坏目录、空目录、无 ptc 会话都 exit 2 且不产出 NaN", () => {
  const missing = runCli([script, "--sessions", join(tmpdir(), "ptc-missing-xyz")]);
  expect(missing.status).toBe(2);
  expect(missing.stderr).toContain("读不到语料目录");
  withTempDir((dir) => {
    const empty = runCli([script, "--sessions", dir]);
    expect(empty.status).toBe(2);
    expect(empty.stderr).toContain("没有 .jsonl 会话文件");
    writeFileSync(join(dir, "plain.jsonl"), '{"type":"session","id":"s0"}\n');
    const noPtc = runCli([script, "--sessions", dir]);
    expect(noPtc.status).toBe(2);
    expect(noPtc.stderr).toContain("没有调用过 ptc_* 工具");
    expect(noPtc.stdout).not.toContain("NaN");
  });
});

it("截断量具·合成语料可复跑，--json 不泄漏家目录", () => {
  expect(displaySessionDir(join(homedir(), ".pi/agent/sessions"))).toBe("~/.pi/agent/sessions");
  withTempDir((dir) => {
    writeFileSync(join(dir, "s1.jsonl"), sessionFixture);
    const fakeHome = join(dir, "home");
    mkdirSync(fakeHome);
    const sessions = join(fakeHome, ".pi/agent/sessions");
    mkdirSync(sessions, { recursive: true });
    writeFileSync(join(sessions, "s1.jsonl"), sessionFixture);
    const run = spawnSync(process.execPath, [script, "--sessions", sessions, "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, HOME: fakeHome },
    });
    expect(run.status).toBe(0);
    expect(run.stdout).not.toContain(fakeHome);
    const report = JSON.parse(run.stdout);
    expect(report.corpus.sessions).toBe(1);
    expect(report.meta.sessionsDir).toBe("~/.pi/agent/sessions");
    expect(runCli([script, "--sessions", dir, "--color"]).stdout).not.toContain("\x1b[");
    expect(runCli([script, "--sessions", dir, "--no-color"]).stdout).not.toContain("\x1b[");
  });
});

it("截断量具·路径带空格的副本也能运行", () => {
  withTempDir((dir) => {
    const spaced = join(dir, "with space");
    mkdirSync(spaced);
    const copy = join(spaced, "sweep.mjs");
    copyFileSync(script, copy);
    const run = runCli([copy, "--help"]);
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("用法：");
  });
});

it("截断量具·终端上色、管道与 NO_COLOR 下降级为纯文本", () => {
  expect(colorEnabled({}, true)).toBe(true);
  expect(colorEnabled({ NO_COLOR: "" }, true, true)).toBe(true);
  expect(colorEnabled({}, true, false)).toBe(false);
  expect(colorEnabled({}, false, true)).toBe(false);
  expect(colorEnabled({ NO_COLOR: "" }, true)).toBe(false);
  expect(colorEnabled({ TERM: "dumb" }, true)).toBe(false);
  expect(colorEnabled({}, false)).toBe(false);
  const report = sweepCorpus([parseSession(sessionFixture)], LIMITS, "/tmp/sessions");
  const plain = formatReport(report, { color: false });
  expect(plain).not.toContain("\x1b[");
  expect(plain).toContain("三档对比一览");
  expect(plain).toContain("新默认 16KB（原 50KB）");
  expect(plain).toContain("16KB（新默认）");
  const colored = formatReport(report, { color: true });
  expect(colored).toContain("\x1b[1m");
  expect(colored).toContain("\x1b[32m");
});

it("截断量具·回读行只在没有真实路径时才说开发测试字符串", () => {
  const realReadback = [
    JSON.stringify({ type: "session", id: "s2", timestamp: "2026-12-20T00:00:00Z" }),
    JSON.stringify({
      message: {
        role: "assistant",
        usage: { input: 10, cacheRead: 90 },
        content: [
          { type: "toolCall", id: "t1", name: "ptc_run_code", arguments: {} },
          {
            type: "toolCall",
            id: "t2",
            name: "read",
            arguments: {
              path: "/tmp/pi-ptc-output-11111111-2222-3333-4444-555555555555.txt",
            },
          },
        ],
      },
    }),
    JSON.stringify({
      message: {
        role: "toolResult",
        toolCallId: "t1",
        toolName: "ptc_run_code",
        content: [{ type: "text", text: "x".repeat(20000) }],
      },
    }),
  ].join("\n");
  const real = sweepCorpus([parseSession(realReadback)], LIMITS, "/tmp/sessions");
  expect(real.readbacks.realPathHits).toBe(1);
  expect(real.readbacks.readToolHits).toBe(1);
  const realReport = formatReport(real, { color: false });
  expect(realReport).toContain("真实 uuid 路径 1 次、read 工具 1 次");
  expect(realReport).not.toContain("均为开发会话测试字符串");
  const clean = sweepCorpus([parseSession(sessionFixture)], LIMITS, "/tmp/sessions");
  expect(formatReport(clean, { color: false })).toContain("均为开发会话测试字符串");
});
