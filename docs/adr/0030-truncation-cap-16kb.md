# 截断字节上限：50KB → 16KB（可配置、可恢复）

Status: accepted (2026-12-20)。修订 [ADR-0027](./0027-middle-elision-truncation.md) 的决策 4（上限值不动）；保留策略与恢复协议不变。

## Context

ADR-0027 把 50KB / 2000 行当作 pi 的截断契约值，一个数不动。但 2026-12-20 的 token 分账实测（`scripts/token-accounting.mjs`，分支 `a1121611810/feat-token-accounting-meter`）显示：

- prompt 973.8M 里 96.7% 是 cacheRead，钱在每轮重发上下文；
- 增长占 prompt 81.6%；
- 50KB 上限在本机 1,151 会话 / 9,830 轮语料里只截断 14 条结果（0.1%），几乎不起作用。

用 `scripts/token-truncation-sweep.mjs` 在同一份语料上对比 8KB / 16KB / 50KB 三档后：

|     上限 |      被截断结果 |       涉及会话 | 本仓三工具 prompt 上限 | 本仓三工具折合成本 |
| -------: | --------------: | -------------: | ---------------------: | -----------------: |
|      8KB |     598（5.1%） |   345（30.0%） |                  −3.8% |            $1.9095 |
| **16KB** | **101（0.9%）** | **55（4.8%）** |              **−1.5%** |        **$0.8813** |
|     50KB |      14（0.1%） |     12（1.0%） |                  −0.0% |           −$0.0002 |

8KB 要动 30% 的会话、171 条本仓结果；语料里没有截断后回读的证据（0 次 `read` 命中真实输出路径），回读代价无法估计。16KB 是第一个既能量出收益、又把触及面压在 5% 会话以内的档位。

## Decision

**1. 默认字节上限改为 16KB，行上限保持 2000。** `DEFAULT_TRUNCATION_MAX_BYTES = 16 * 1024`。头窗 1/4、尾窗 3/4 的行预算比例与 ADR-0027 相同，只是随可配置的 `maxLines` 计算。

**2. 上限可配置，优先级固定。** `applyAdr0015Truncation(text, { maxBytes?, maxLines? })`：显式参数 > 环境变量（`PI_PTC_TRUNCATION_MAX_BYTES` / `PI_PTC_TRUNCATION_MAX_LINES`）> 用户级配置（`ptc.json` 的 `truncationMaxBytes` / `truncationMaxLines`）> 默认值。非法值（0、负数、小数、非数字）忽略并逐级退回，不抛异常、不改变截断行为。

**2b. 用户级配置层（2026-12-20 追加）。** 两个平铺键 `truncationMaxBytes` / `truncationMaxLines` 写在 `~/.pi/agent/ptc.json`（pi 面）与 `~/.kimi-code/ptc.json`（Kimi 面），两个键各自独立。配置文件层只认 JSON number（正安全整数）；字符串、0、负数、小数一律逐级退回默认（环境变量层仍按字符串口径解析）。解析与优先级只有一份实现（`packages/tui/src/truncate.ts` 的 `parseTruncationConfig` / `resolveTruncationLimits`），两个面共用；启动时解析一次，改完重启生效（与现有 `ptc.json` 开关同款，不做热重载）。

**3. 一键恢复 50KB。** `PI_PTC_TRUNCATION_MAX_BYTES=51200`。恢复后头 500 / 尾 1500、标记行与收缩顺序与 ADR-0027 的实现逐字节一致（120B/行 × 2001 行的形状断言头 125 / 尾 187）。

**4. 尾部读窗口与截断上限解耦。** `packages/task/src/output.ts` 的 `TASK_OUTPUT_TAIL_BYTES = 50 * 1024` 只决定从事件流尾部读多少内容来解析孩子正文；不随 16KB 的上下文上限缩小，避免 16–50KB 的正文被切成半行后多读一次全文。

**5. 恢复协议不变。** 全文先写临时文件、标记行给省略行范围与全文路径、UTF-8 边界对齐、24h 清扫，均按 ADR-0027 执行。

**6. 模型面与文档的数字有机械检查。** 工具描述、路由文档与 Kimi SKILL 写「默认 16KB」并给出环境变量名；`tests/output/truncation-docs.test.ts` 断言文档里的数与代码常量一致，改默认值而文档不跟就红。

## Consequences

- 默认会少把 16–50KB 的工具结果整段留在上下文里；被截断的中间段需按标记行回读。
- 三条模型面散文中「超 50KB」改为「默认超 16KB」；恢复 50KB 时模型看到的仍是默认值而非生效值（需要精确值就改 `PI_PTC_TRUNCATION_MAX_BYTES` 的文档说明）。
- 量具的模拟截断与产品实现由 `tests/output/truncation-sweep.test.ts` 逐字对拍，防止量出来的收益与产品行为脱钩。

## See also

- [ADR-0027](./0027-middle-elision-truncation.md) —— 保留策略与恢复协议；本篇只改决策 4 的上限值。
- [token-governance spec](../spec/token-governance.md) —— 四条杠杆的取舍、三档实测与之前/之后表。
