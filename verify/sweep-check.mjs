// 24h 清扫的 liveness 检查：首次截断时删掉超过 24h 的 pi-ptc-output-*.txt，
// 留下 24h 内的、不动别家前缀的。用真实临时文件与 mtime，单例（sampled）。
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyAdr0015Truncation } from "../packages/tui/src/truncate.ts";

// 并行变异副本各用自己的临时目录，互不清扫对方的探针文件。
const dir = mkdtempSync(join(tmpdir(), "ptc-sweep-verify-"));
process.env.TMPDIR = dir;
process.once("exit", () => rmSync(dir, { recursive: true, force: true }));

const tag = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
const old = join(dir, `pi-ptc-output-old-${tag}.txt`);
const justOver = join(dir, `pi-ptc-output-just-over-${tag}.txt`);
const justUnder = join(dir, `pi-ptc-output-just-under-${tag}.txt`);
const fresh = join(dir, `pi-ptc-output-fresh-${tag}.txt`);
const foreign = join(dir, `other-prefix-${tag}.txt`);
const created = [old, justOver, justUnder, fresh, foreign];

const age = (file, hours) => {
  const when = new Date(Date.now() - hours * 60 * 60 * 1000);
  utimesSync(file, when, when);
};

const failures = [];
const expect = (condition, message) => {
  if (!condition) failures.push(message);
};

try {
  for (const file of created) writeFileSync(file, "x", "utf8");
  age(old, 25);
  age(justOver, 24.1);
  age(justUnder, 23.9);

  const result = applyAdr0015Truncation("x".repeat(20 * 1024), { maxBytes: 16 * 1024 });
  if (result.fullOutputPath) rmSync(result.fullOutputPath, { force: true });

  expect(!existsSync(old), "25h 的旧件应被清扫");
  expect(!existsSync(justOver), "24.1h 的旧件应被清扫（阈值 24h）");
  expect(existsSync(justUnder), "23.9h 的件不应被清扫");
  expect(existsSync(fresh), "新件不应被清扫");
  expect(existsSync(foreign), "别家前缀的文件不应被碰");
} finally {
  for (const file of created) rmSync(file, { force: true });
}

if (failures.length) {
  console.error("FAIL liveness-24h-sweep");
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log("PASS liveness-24h-sweep: 25h/24.1h 过期件删除，23.9h/新件/别家前缀保留（5 个探针）");
