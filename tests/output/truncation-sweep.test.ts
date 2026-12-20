// 截断量具对拍：scripts/token-truncation-sweep.mjs 的模拟截断必须与产品实现逐字一致。
// 量具独立实现（避免批量写临时文件），靠这条把「量出来的收益」钉在真实产品行为上。
import { expect, it } from "vitest";
import { FAKE_FULL_PATH, simulateTruncation } from "../../scripts/token-truncation-sweep.mjs";
import { applyAdr0015Truncation } from "../../packages/tui/dist/index.js";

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
