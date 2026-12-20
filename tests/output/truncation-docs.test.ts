// 截断上限的文档一致性：模型面工具描述、路由文档、Kimi SKILL 里的默认上限必须与代码常量一致。
// 数字不靠人抄——改了默认值而文档没跟，这条红。
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { KIMI_MCP_RUN_CODE, TOOLS } from "../../packages/routes/dist/index.js";
import { TASK_OUTPUT_TAIL_BYTES } from "../../packages/task/dist/index.js";
import {
  DEFAULT_TRUNCATION_MAX_BYTES,
  DEFAULT_TRUNCATION_MAX_LINES,
} from "../../packages/tui/dist/index.js";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel: string) => readFileSync(join(repoRoot, rel), "utf8");
const kb = (bytes: number) => `${bytes / 1024}KB`;

it("截断文档·模型面工具描述与代码默认值一致", () => {
  const expected = kb(DEFAULT_TRUNCATION_MAX_BYTES);
  const descriptions: Array<[string, string]> = [
    ["pi ptc_run_code", TOOLS.ptc_run_code.description("full_ptc")],
    ["kimi ptc_run_code", KIMI_MCP_RUN_CODE.description()],
  ];
  for (const [name, text] of descriptions) {
    expect(text, name).toContain(`默认超 ${expected}`);
    expect(text, name).toContain(`${DEFAULT_TRUNCATION_MAX_LINES} 行`);
    expect(text, name).not.toContain("50KB");
  }
});

it("截断文档·路由文档与 Kimi SKILL 引用的默认值一致", () => {
  const expected = kb(DEFAULT_TRUNCATION_MAX_BYTES);
  for (const rel of [
    "packages/routes/docs/routes/run-one-program.md",
    "packages/routes/docs/kimi-ptc/SKILL.md",
  ]) {
    const text = read(rel);
    expect(text, rel).toContain(`默认超 ${expected}`);
    expect(text, rel).toContain(`${DEFAULT_TRUNCATION_MAX_LINES} 行`);
    expect(text, rel).not.toMatch(/超 50\s?KB/);
    expect(text, rel).toContain("PI_PTC_TRUNCATION_MAX_BYTES");
    expect(text, rel).toContain("51200");
  }
});

it("截断文档·用户级配置层的两个键名与口径一致", () => {
  for (const rel of [
    "README.md",
    "packages/routes/docs/routes/run-one-program.md",
    "packages/routes/docs/kimi-ptc/SKILL.md",
    "docs/adr/0030-truncation-cap-16kb.md",
    "docs/spec/token-governance.md",
  ]) {
    const text = read(rel);
    expect(text, rel).toContain("truncationMaxBytes");
    expect(text, rel).toContain("truncationMaxLines");
  }
  // Kimi 面不再是「只有一个开关」；优先级口径两处一致
  expect(read("packages/routes/docs/kimi-ptc/SKILL.md")).not.toContain("This face has one switch");
  expect(read("packages/routes/docs/routes/run-one-program.md")).toContain("显式参数 > 环境变量 >");
  expect(read("docs/adr/0030-truncation-cap-16kb.md")).toContain("显式参数 > 环境变量");
});

it("截断文档·Kimi 发布产物与源文档逐字节一致", () => {
  const sourceRel = "packages/routes/docs/kimi-ptc/SKILL.md";
  const artifactRel = "release/kimi/skills/ptc/SKILL.md";
  const artifactPath = join(repoRoot, artifactRel);
  expect(existsSync(artifactPath), artifactRel + " 不存在：跑 pnpm build:kimi 重新装配").toBe(true);
  const source = readFileSync(join(repoRoot, sourceRel));
  const artifact = readFileSync(artifactPath);
  expect(
    artifact.equals(source),
    artifactRel + " 与 " + sourceRel + " 不一致：跑 pnpm build:kimi 重新装配",
  ).toBe(true);
});

it("截断文档·任务面文档的尾部窗口与代码常量一致", () => {
  const taskDoc = read("packages/routes/docs/routes/manage-a-task.md");
  expect(taskDoc).toContain(`${TASK_OUTPUT_TAIL_BYTES / 1024}KB 窗口`);
});
