---
name: ptc
description: 批量调工具时把循环写进程序（ptc_run_code），别看一堆原始工具输出
---

# PTC：程序批量调工具

宿主是 Kimi Code 时，重复性的机械扇出（读几十个文件再汇总、批量改写同类代码）不要逐个调工具——把循环写进一段 TypeScript 程序，一次 `ptc_run_code` 跑完，上下文里只回一份归约结果。

## 什么时候写程序（动手前先勾这条）

**命中任一，就该写程序：**

- 同一形态的读写预计 **≥5 处**（多文件同一刀法的改、同一 pattern 的查）
- 同一形态的读 **≥5 连击**——包括在 Bash 里做 grep/cat/head/ls/wc/sed -n 这类纯读扇出（那是借 shell 当手指，五件套的 grep/read/glob 照单全收，该进程序）
- 要读 **≥20 个文件**再把结果归约汇总（统计、出清单、对账）
- 批量小改且锚点已知（old_string 能精确写出）

**都不命中，就别写：**

- 探索期的头几个探测调用——先逐个摸清结构，形态确定了再说批量化
- 要 shell 的**真语义**（管道加工、git、跑构建/测试、二进制与格式工具——五件套没有 bash，这些判不动就别硬塞）；只是借 shell 做纯读不算，那命中上面的「该写程序」
- 总共 ≤3 次调用——写程序、想 workdir、担超时的成本不划算
- 单步要判断/审批敏感的（写生产数据、删文件）——逐步来，别把批准权交给循环

**连续单步会被拦（这是路由提醒，不是错误）：**

同一形态连打到第 5 次，ptc-tools 插件的 PreToolUse 闸门会拦下该次调用，错误信息里提示把这批活写成一次 `ptc_run_code` 程序（每会话最多提醒 4 次）。被拦后两条路：判断当前确需单步（真探索、审批敏感）——原样重试即可通过；判断该批量化——把循环写进程序，别继续逐个打。

## 工具形态

- **工具全名带宿主前缀**：`mcp__` 开头、以 `__ptc_run_code` 结尾的那件就是它（`__web_ds_search` 同理）——枚举工具表时按后缀认
- `ptc_run_code({ code, description, workdir })`：程序体内 `await tools.<name>(args)`，支持顶层 await / Promise.all 并行 / 循环与条件；程序 `return` 的值是唯一回到上下文的结果
- 程序里的 `tools` 是**固定文件五件套**（以下返回形态都实测，照抄即可，不用猜）：

```ts
// read：返回整个文件内容的纯字符串（不是对象；没有行号参数）
const text = await tools.read({ path: "src/a.ts" }); // → string

// write：写入/覆写文件（父目录须已存在，不隐式建目录）；返回 { written: "相对路径" }
await tools.write({ path: "out/summary.md", content: text }); // → { written: "out/summary.md" }

// glob：返回相对路径字符串数组（相对 workdir）
const files = await tools.glob({ pattern: "src/**/*.ts" }); // → string[]

// grep：返回 "相对路径:行号: 行内容" 字符串数组；无命中是空数组（不报错）
const hits = await tools.grep({ pattern: "TODO", path: "src" }); // → string[]；path 可省略（搜整个 workdir）或给单个文件

// edit：old_string 必须在文件中唯一匹配，原子落盘；返回 { edited: "相对路径" }
await tools.edit({ path: "src/a.ts", old_string: "foo", new_string: "bar" });
```

- 五件套只在 `workdir` 内活动（越界即报错，可用 try/catch 捕获）；没有 bash，也没有子代理派发——要跑 shell 或派子代理，用宿主自己的工具
- `workdir` 传用户工作区的绝对路径——插件按用户安装、对所有项目生效，不主动限定项目是你替用户做的安全决定

## 联网搜索（三动作）

- `web_ds_search({ action, query?, url?, pattern?, count? })`：三动作——`search` 搜索概览（title/url/snippet）· `open` 抓整页 · `find` 页内行匹配。单查一次可直调本工具；需要批量取证时把它写进 `ptc_run_code` 的程序里，证据和其它结果一起归约回来
- 配额按插件进程计（默认 30 次/进程，open/find 命中本会话记忆不重复消耗）——**不是跨会话的全局限额**；需要更多时模型应在程序里合并查询而不是反复调用

## 文档识别（PDF / Word / PPT / 图片）

- `doc_ds_ocr({ path, workdir })`：把本地文档或图片转成文字——**文件会上传到 DeepSeek 侧处理**（本机不留副本），只允许 `workdir` 内的文件
- 逐页返回；同一份文件重复识别不重复计费；配额与 `web_ds_search` 共用一份（默认 30 次/进程）
- 页数多时超预算会**整页丢弃**并告知省略了哪些

## 结果与错误

程序日志随结果一起回来；结果默认超 16KB/2000 行会截断——**保留头尾、中间省略**：文内标记行写明省略的行范围（如「省略第 501–1600 行」）与全文临时文件路径（上限可用环境变量 `PI_PTC_TRUNCATION_MAX_BYTES` 调整，设为 `51200` 恢复 50KB）。① 先看返回的头尾，大部分情况不用回读；② 真要中间段，按标记行的行范围用宿主 Read（line_offset/n_lines）精准回读，别整文件读；③ 写程序时能归约先归约，别把原始大段文本 return 出来。工具报错程序内可见（读返回的 `status`），不捕获就会让整个程序以 `[rejected]` 收场——预期内的失败自己 try/catch。

程序跑完后用一句话告诉用户你批量了什么（例：「已把 12 次逐个读取合并成一次 ptc_run_code」）——在 Kimi Code 里这是用户感知 PTC 价值的主要通道，别沉默。

## 有新版时（别装没看见）

上下文里出现 `<hook_result hook_event="UserPromptSubmit">` 且含「ptc-tools 有新版本」时，**在这轮回复的结尾补一句**（照 KimiCU 的样式）：顺带一提：**ptc-tools 有新版 X**（当前 Y），想升级在 `/plugins` 面板选中 ptc-tools 按 Enter，或跑 `/plugins install https://github.com/a1121611810/pi-ptc-subagents`。用户不会自己知道有新版——这句是唯一的机会，每版只说一次，不要展开成教程。

## Unlimited token budget (a double-edged sword)

This face has a `noSkimpPtc` switch in `~/.kimi-code/ptc.json` (off by default; only an explicit `true` turns it on). With it on, the `ptc_run_code` tool description gains one paragraph: run the real thing — real calls, end-to-end checks, no mock substitutes, no skipping a slow-but-real check. Measured on this repo's harness: it does **not** improve answer quality, it only spends more tokens — so leave it off unless you have a task where mocked runs have actually misled you.

The same file also holds the truncation caps `truncationMaxBytes` / `truncationMaxLines` (default 16KB / 2000 lines; priority: explicit arguments > environment variables `PI_PTC_TRUNCATION_MAX_BYTES` / `PI_PTC_TRUNCATION_MAX_LINES` > these two keys > the default; invalid values are ignored and resolution falls through by that priority; read once at server start). There is no `/ptc` command on this face: edit the file and restart the MCP server.
