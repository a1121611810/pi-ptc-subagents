// pi 面：~/.pi/agent/ptc.json 的两个截断键真的接到 ptc_run_code 的结果截断上（行为级）。
// 隔离：PI_CODING_AGENT_DIR 指临时目录（getAgentDir() 每次调用现读，不吃模块缓存），cwd 也挪走。
// 「配置值被采纳」的断言收在第一条用例里：变异门禁按「红的就是 kills 那条」核对归属。
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import entryDefault from "../../packages/entry/dist/index.js";
import { createFakePi } from "../helpers/pi-harness.ts";

type ToolDef = {
  execute?: (...a: unknown[]) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;
};

/** 起一次会话，跑一段程序，返回模型看到的文本 */
const runProgram = async (
  config: unknown,
  code: string,
  env: Record<string, string | undefined> = {},
): Promise<string> => {
  const agentDir = mkdtempSync(join(tmpdir(), "ptc-trunc-agent-"));
  if (config !== undefined) {
    writeFileSync(
      join(agentDir, "ptc.json"),
      typeof config === "string" ? config : JSON.stringify(config),
    );
  }
  const cwd = process.cwd();
  const saved = {
    dir: process.env.PI_CODING_AGENT_DIR,
    bytes: process.env.PI_PTC_TRUNCATION_MAX_BYTES,
  };
  process.env.PI_CODING_AGENT_DIR = agentDir;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  process.chdir(mkdtempSync(join(tmpdir(), "ptc-trunc-ws-")));
  const fake = createFakePi();
  try {
    entryDefault(fake as never);
    await fake.handlers.session_start?.[0]?.({}, { ui: { notify: () => {} } });
    const tool = fake.registered["ptc_run_code"] as ToolDef | undefined;
    if (!tool?.execute) throw new Error("ptc_run_code 没注册");
    const result = await tool.execute("call-1", { code, description: "截断配置探针" });
    return result.content[0]?.text ?? "";
  } finally {
    // entry 注册了两个 turn_end：投递通知 + 退役池里的 worker——不排空会拖住进程退出
    fake.handlers.turn_end?.forEach((cb) => cb());
    process.chdir(cwd);
    if (saved.dir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = saved.dir;
    if (saved.bytes === undefined) delete process.env.PI_PTC_TRUNCATION_MAX_BYTES;
    else process.env.PI_PTC_TRUNCATION_MAX_BYTES = saved.bytes;
  }
};

it("ptc.json 的两个键生效：结果按该上限截断", async () => {
  const bytes = await runProgram({ truncationMaxBytes: 500 }, 'return "x".repeat(5000);');
  expect(bytes).toContain("已截断");
  expect(bytes.length).toBeLessThan(5000);
  const lines = await runProgram(
    { truncationMaxLines: 3 },
    'return ["a", "b", "c", "d", "e", "f", "g"].join("\\n");',
  );
  expect(lines).toContain("已截断");
});

it("缺文件 / 坏 JSON ⇒ 走默认 16KB，5000 字节不截断", async () => {
  expect(await runProgram(undefined, 'return "x".repeat(5000);')).not.toContain("已截断");
  expect(await runProgram("{ not json", 'return "x".repeat(5000);')).not.toContain("已截断");
});

it("环境变量压过 ptc.json", async () => {
  const text = await runProgram({ truncationMaxBytes: 500 }, 'return "x".repeat(5000);', {
    PI_PTC_TRUNCATION_MAX_BYTES: "51200",
  });
  expect(text).not.toContain("已截断");
});
