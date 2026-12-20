// 用户级截断上限（ptc.json 的两个键）：优先级表 + 非法值逐级退回 + 坏 JSON 不炸。
// 判据是纯函数本身（resolveTruncationLimits / parseTruncationConfig）——面级接线另有行为探针。
// 「配置值被采纳」的所有断言都收在第一条用例里：变异门禁按「红的就是 kills 那条」核对归属。
import { expect, it } from "vitest";
import { renderToolResult } from "../../packages/output/dist/index.js";
import {
  DEFAULT_TRUNCATION_MAX_BYTES,
  DEFAULT_TRUNCATION_MAX_LINES,
  parseTruncationConfig,
  resolveTruncationLimits,
} from "../../packages/tui/dist/index.js";

const ENV_BYTES = "PI_PTC_TRUNCATION_MAX_BYTES";
const ENV_LINES = "PI_PTC_TRUNCATION_MAX_LINES";

it("优先级与两个键的独立性：显式参数 > 环境变量 > ptc.json > 默认值", () => {
  expect(
    resolveTruncationLimits({ maxBytes: 1 }, { [ENV_BYTES]: "2" }, { truncationMaxBytes: 3 }),
  ).toEqual({ maxBytes: 1, maxLines: DEFAULT_TRUNCATION_MAX_LINES });
  expect(
    resolveTruncationLimits({}, { [ENV_BYTES]: "2" }, { truncationMaxBytes: 3 }).maxBytes,
  ).toBe(2);
  expect(resolveTruncationLimits({}, {}, { truncationMaxBytes: 3 }).maxBytes).toBe(3);
  expect(resolveTruncationLimits({}, {}, {}).maxBytes).toBe(DEFAULT_TRUNCATION_MAX_BYTES);
  expect(resolveTruncationLimits({}, {}, {}).maxLines).toBe(DEFAULT_TRUNCATION_MAX_LINES);

  // 两个键各自独立：只给一个，另一个走默认
  const onlyBytes = resolveTruncationLimits({}, {}, { truncationMaxBytes: 4096 });
  expect(onlyBytes.maxBytes).toBe(4096);
  expect(onlyBytes.maxLines).toBe(DEFAULT_TRUNCATION_MAX_LINES);
  const onlyLines = resolveTruncationLimits({}, {}, { truncationMaxLines: 40 });
  expect(onlyLines.maxBytes).toBe(DEFAULT_TRUNCATION_MAX_BYTES);
  expect(onlyLines.maxLines).toBe(40);

  // ptc.json 文本 → 配置层：两个键平铺取出
  expect(
    parseTruncationConfig(JSON.stringify({ truncationMaxBytes: 4096, truncationMaxLines: 40 })),
  ).toEqual({ truncationMaxBytes: 4096, truncationMaxLines: 40 });
  expect(
    resolveTruncationLimits(
      {},
      {},
      parseTruncationConfig(JSON.stringify({ truncationMaxBytes: 4096, truncationMaxLines: 40 })),
    ),
  ).toEqual({ maxBytes: 4096, maxLines: 40 });
});

it("环境变量压过 ptc.json，显式参数压过环境变量", () => {
  expect(
    resolveTruncationLimits({ maxBytes: 111 }, { [ENV_BYTES]: "222" }, { truncationMaxBytes: 333 })
      .maxBytes,
  ).toBe(111);
  expect(
    resolveTruncationLimits({}, { [ENV_BYTES]: "222" }, { truncationMaxBytes: 333 }).maxBytes,
  ).toBe(222);
  expect(
    resolveTruncationLimits({ maxLines: 111 }, { [ENV_LINES]: "222" }, { truncationMaxLines: 333 })
      .maxLines,
  ).toBe(111);
});

it("ptc.json 的非法值逐级退回（0/负数/小数/字符串/缺键）", () => {
  for (const bad of [0, -1, 1.5, "abc", "4096", "", true, null, {}]) {
    expect(
      resolveTruncationLimits({}, {}, { truncationMaxBytes: bad }).maxBytes,
      `bad=${JSON.stringify(bad)}`,
    ).toBe(DEFAULT_TRUNCATION_MAX_BYTES);
    expect(
      resolveTruncationLimits({}, {}, { truncationMaxLines: bad }).maxLines,
      `bad=${JSON.stringify(bad)}`,
    ).toBe(DEFAULT_TRUNCATION_MAX_LINES);
  }
  // 缺键：配置层给 undefined ⇒ 走默认
  expect(resolveTruncationLimits({}, {}, {}).maxBytes).toBe(DEFAULT_TRUNCATION_MAX_BYTES);
});

it("坏 JSON / 非对象 ptc.json 都按缺省处理，不抛", () => {
  expect(parseTruncationConfig("{ not json")).toEqual({});
  expect(parseTruncationConfig("[]")).toEqual({});
  expect(parseTruncationConfig("5")).toEqual({});
  expect(parseTruncationConfig(JSON.stringify({ defaultMode: true }))).toEqual({
    truncationMaxBytes: undefined,
    truncationMaxLines: undefined,
  });
  expect(resolveTruncationLimits({}, {}, parseTruncationConfig("{ not json")).maxBytes).toBe(
    DEFAULT_TRUNCATION_MAX_BYTES,
  );
});

it("renderToolResult 吃显式上限：超限截断、未超原样", () => {
  const big = "x".repeat(5000);
  const outcome = { status: "fulfilled", value: big, logs: [] } as never;
  expect(renderToolResult(outcome).truncated).toBe(false);
  const limited = renderToolResult(outcome, { maxBytes: 500 });
  expect(limited.truncated).toBe(true);
  expect(limited.text).toContain("已截断");
  expect(limited.text.length).toBeLessThan(big.length);
});
