// Kimi 面：~/.kimi-code/ptc.json 的两个截断键真的接到 ptc_run_code 的结果截断上（行为级）。
// server 是真 spawn 的子进程：KIMI_CODE_HOME 指临时目录，配置在启动时读一次。
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { startMcpClient, type McpClient } from "../helpers/mcp-client.ts";

const SERVER = fileURLToPath(new URL("../../packages/kimi-mcp/dist/server.js", import.meta.url));

interface ToolResult {
  isError?: boolean;
  content?: { type: string; text: string }[];
}

const textOf = (r: ToolResult) => r.content?.[0]?.text ?? "";

/** 起一个隔离配置的 server：KIMI_CODE_HOME 指临时目录，ptc.json 按需写入 */
async function withServer(
  config: unknown,
  fn: (client: McpClient) => Promise<void>,
): Promise<void> {
  const home = mkdtempSync(join(tmpdir(), "ptc-kimi-trunc-home-"));
  if (config !== undefined) {
    writeFileSync(
      join(home, "ptc.json"),
      typeof config === "string" ? config : JSON.stringify(config),
    );
  }
  const saved = process.env.KIMI_CODE_HOME;
  process.env.KIMI_CODE_HOME = home;
  const client = startMcpClient(SERVER);
  try {
    await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "probe", version: "0" },
    });
    client.notify("notifications/initialized");
    await fn(client);
  } finally {
    client.stop();
    if (saved === undefined) delete process.env.KIMI_CODE_HOME;
    else process.env.KIMI_CODE_HOME = saved;
  }
}

const BIG = "x".repeat(5000);

it("ptc.json 的 truncationMaxBytes 生效：结果按该上限截断", async () => {
  await withServer({ truncationMaxBytes: 500 }, async (client) => {
    const result = (await client.request("tools/call", {
      name: "ptc_run_code",
      arguments: {
        code: `return "${"x".repeat(5000)}";`,
        description: "截断配置探针",
        workdir: mkdtempSync(join(tmpdir(), "ptc-kimi-trunc-wd-")),
      },
    })) as ToolResult;
    expect(result.isError).toBe(false);
    expect(textOf(result)).toContain("已截断");
    expect(textOf(result).length).toBeLessThan(BIG.length);
  });
});

it("缺文件 / 坏 JSON ⇒ 走默认 16KB，5000 字节不截断", async () => {
  for (const config of [undefined, "{ not json"]) {
    await withServer(config, async (client) => {
      const result = (await client.request("tools/call", {
        name: "ptc_run_code",
        arguments: {
          code: `return "${"x".repeat(5000)}";`,
          description: "截断配置探针",
          workdir: mkdtempSync(join(tmpdir(), "ptc-kimi-trunc-wd-")),
        },
      })) as ToolResult;
      expect(result.isError).toBe(false);
      expect(textOf(result)).not.toContain("已截断");
    });
  }
});
