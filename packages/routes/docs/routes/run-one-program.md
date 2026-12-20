# 批量调工具的一段程序（ptc_run_code）

`ptc_run_code({ code, description, timeoutMs? })`：code 是 TypeScript 程序体，
支持顶层 await 与 return。程序跑在 **vm 运行格**里：唯一的出口是 `tools.*`（与直调
同一条工具管线），没有 `process` / `fetch` / 动态 `import`（v7.0.0 起，ADR-0019，
用过它们的旧代码会断）。程序内 `tools.<name>(args)` 调工具：

- 绑定表 = 内置名单 ∩ 会话活跃工具（`--tools` 收窄的会话不会拿到被滤掉的绑定）
- `bash` 不在程序绑定表里——旧 ADR-0040 的 opt-in 尚未接线，当前没有任何开关能开它
- 程序内还能调 `task_records({ scope })` 取任务记录、`task_output({ taskId })` 取孩子交回的正文（归约后的散文）——返回 `{text}`；`text` 空时看 `status`：还在跑（`queued`/`running`/`stopping`）就等一会儿再取，别当没产出
- 程序返回值是归约后的结果；undefined 返回标记为「无完成值」

默认 2 分钟超时（可经 timeoutMs 调整）。输出默认超 16KB 或 2000 行按 pi 截断契约保留头尾、
中间省略，标记行写明省略行范围，全文写在临时文件、路径进标记行。上限可用环境变量调整：
`PI_PTC_TRUNCATION_MAX_BYTES=51200` 恢复 50KB（同理 `PI_PTC_TRUNCATION_MAX_LINES`）。
也可写进用户级配置文件（pi 面 `~/.pi/agent/ptc.json`、Kimi 面 `~/.kimi-code/ptc.json`）的两个平铺键：
`truncationMaxBytes` 与 `truncationMaxLines`——两个键各自独立，优先级是「显式参数 > 环境变量 >
ptc.json > 默认值」，非法值（0、负数、小数、字符串）退回默认；启动时读一次，改完重启生效。
