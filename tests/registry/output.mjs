// output 面能力分片：截断契约 / 文本卫生 / 渲染预算 / 结果文本。
// 「锚点 → 缺陷」对照表：锚点必须在目标文件里恰好出现一次（registry.mjs 与 mutate.mjs 各查一次）。
export default {
  capabilities: [
    {
      id: "truncate",
      face: "output",
      probe: "tests/output/display.test.ts",
      mutants: [
        {
          id: "truncate.head-window-empty",
          file: "packages/tui/src/truncate.ts",
          from: "const head = lines.slice(0, headLines);",
          to: "const head = lines.slice(0, 0);",
          why: "头窗为空 ⇒ 只剩尾窗（真坏过：只留头尾）",
          kills: "截断·纯行溢出",
        },
        {
          id: "truncate.shrink-order-reversed",
          file: "packages/tui/src/truncate.ts",
          from:
            "      if (keptTail.length > 1) keptTail = keptTail.slice(Math.ceil(keptTail.length / 2));\n" +
            '      if (Buffer.byteLength(joined(keptHead, keptTail), "utf8") <= maxBytes) break;\n' +
            "      if (keptHead.length > 1) keptHead = keptHead.slice(0, Math.floor(keptHead.length / 2));",
          to:
            "      if (keptHead.length > 1) keptHead = keptHead.slice(0, Math.floor(keptHead.length / 2));\n" +
            '      if (Buffer.byteLength(joined(keptHead, keptTail), "utf8") <= maxBytes) break;\n' +
            "      if (keptTail.length > 1) keptTail = keptTail.slice(Math.ceil(keptTail.length / 2));",
          why: "交替收缩写反：先砍头窗（真坏过：收缩顺序写反）",
          kills: "截断·参数覆盖：50KB 行为可恢复且窗口与旧契约逐字一致",
        },
        {
          id: "truncate.utf8-boundary-dropped",
          file: "packages/tui/src/truncate.ts",
          from: "while (cut > 0 && ((buf[cut] ?? 0) & 0xc0) === 0x80) cut--;",
          to: "while (cut > 0 && ((buf[cut] ?? 0) & 0xc0) === 0x00) cut--;",
          why: "切点不再对齐 UTF-8 边界 ⇒ 切出半个字符（真坏过）",
          kills: "截断·巨行字节兜底",
        },
        {
          id: "truncate.full-text-not-written",
          file: "packages/tui/src/truncate.ts",
          from: '  writeFileSync(fullOutputPath, text, "utf8");',
          to: "  // 全文写盘被删（变异）",
          why: "截断后不写全文 ⇒ 标记里的路径指向不存在的文件",
          kills: "截断·纯行溢出",
        },
        {
          id: "truncate.marker-drops-path",
          file: "packages/tui/src/truncate.ts",
          from: "…（已截断：省略第 ${elidedStart}–${elidedEnd} 行 / ${bytes - keptBytes} 字节，全文在 ${fullOutputPath}）",
          to: "…（已截断：省略第 ${elidedStart}–${elidedEnd} 行 / ${bytes - keptBytes} 字节）",
          why: "标记行不带全文路径 ⇒ 模型无法回读中间段",
          kills: "截断·标记行",
        },
        {
          id: "truncate.default-cap-back-to-50kb",
          file: "packages/tui/src/truncate.ts",
          from: "export const DEFAULT_TRUNCATION_MAX_BYTES = 16 * 1024;",
          to: "export const DEFAULT_TRUNCATION_MAX_BYTES = 50 * 1024;",
          why: "默认上限退回 50KB ⇒ 实测选定的 16KB 默认值失效",
          kills: "截断·默认字节上限 16KB",
        },
        {
          id: "truncate.env-ignored",
          file: "packages/tui/src/truncate.ts",
          from: "      positiveInt(env[TRUNCATION_MAX_BYTES_ENV]) ??",
          to: "      undefined ??",
          why: "环境变量被忽略 ⇒ 无法一键恢复 50KB",
          kills: "截断·环境变量一键恢复",
        },
        {
          id: "truncate.options-ignored",
          file: "packages/tui/src/truncate.ts",
          from: "      positiveInt(options.maxBytes) ??",
          to: "      undefined ??",
          why: "显式 maxBytes 被忽略 ⇒ 调用方无法覆盖上限",
          kills: "截断·参数覆盖",
        },
        {
          id: "truncate.lines-override-ignored",
          file: "packages/tui/src/truncate.ts",
          from: "      positiveInt(options.maxLines) ??",
          to: "      undefined ??",
          why: "显式 maxLines 被忽略 ⇒ 行预算与头尾窗比例不跟配置走",
          kills: "截断·行上限可配",
        },
      ],
    },
    {
      id: "text-hygiene",
      face: "output",
      probe: "tests/output/display.test.ts",
      mutants: [
        {
          id: "text-hygiene.ansi-kept",
          file: "packages/tui/src/text.ts",
          from: '  return text.replace(ANSI_PATTERN, "");',
          to: "  return text;",
          why: "ANSI 不再剥离 ⇒ 控制符进渲染",
          kills: "文本卫生",
        },
      ],
    },
    {
      id: "bounds",
      face: "output",
      probe: "tests/output/display.test.ts",
      mutants: [
        {
          id: "bounds.children-budget",
          file: "packages/tui/src/bounds.ts",
          from: "  VALUE_TREE_MAX_CHILDREN: 6,",
          to: "  VALUE_TREE_MAX_CHILDREN: 7,",
          why: "渲染预算表被改宽 ⇒ 值树子项上限失守",
          kills: "渲染预算冻结表",
        },
      ],
    },
    {
      id: "result-text",
      face: "output",
      probe: "tests/output/display.test.ts",
      mutants: [
        {
          id: "result-text.marker-bytes-lie",
          file: "packages/tui/src/truncate.ts",
          from: "${bytes - keptBytes} 字节",
          to: "${bytes} 字节",
          why: "标记行字节数撒谎（真坏过：标记数字撒谎）",
          kills: "截断·标记行",
        },
        {
          id: "result-text.tail-anchor-off-by-one",
          file: "packages/tui/src/truncate.ts",
          from: "const tail = lines.slice(lines.length - tailLines);",
          to: "const tail = lines.slice(lines.length - tailLines + 1);",
          why: "尾窗锚定错位 ⇒ 原文最后一行被丢（真坏过）",
          kills: "截断·尾窗锚定",
        },
        {
          id: "result-text.rejected-prefix-dropped",
          file: "packages/output/src/result-text.ts",
          from: "`[rejected] ${outcome.error}`",
          to: "`${outcome.error}`",
          why: "rejected 的标记前缀消失 ⇒ 模型分不出失败态",
          kills: "rejected：错误行带",
        },
      ],
    },
    {
      id: "truncation-docs",
      face: "output",
      probe: "tests/output/truncation-docs.test.ts",
      mutants: [
        {
          id: "truncation-docs.model-cap-drift",
          file: "packages/routes/src/registry.ts",
          from: "结果默认超 16KB 或 2000 行会被截断：保留头尾、中间省略，文内标记行给省略行范围与全文临时文件路径；要中间段按行范围用 read 回读。",
          to: "结果超 50KB 或 2000 行会被截断：保留头尾、中间省略，文内标记行给省略行范围与全文临时文件路径；要中间段按行范围用 read 回读。",
          why: "模型面工具描述的上限与代码默认值脱钩",
          kills: "截断文档·模型面工具描述与代码默认值一致",
        },
        {
          id: "truncation-docs.route-cap-drift",
          file: "packages/routes/docs/routes/run-one-program.md",
          from: "输出默认超 16KB 或 2000 行按 pi 截断契约保留头尾、",
          to: "输出超 50 KB 或 2000 行按 pi 截断契约保留头尾、",
          why: "路由详情文档的上限与代码默认值脱钩",
          kills: "截断文档·路由文档与 Kimi SKILL 引用的默认值一致",
        },
        {
          id: "truncation-docs.task-tail-window-drift",
          file: "packages/routes/docs/routes/manage-a-task.md",
          from: "先读 50KB 窗口",
          to: "先读 16KB 窗口",
          why: "任务面文档把独立的尾部读窗口写成了截断上限",
          kills: "截断文档·任务面文档的尾部窗口与代码常量一致",
        },
      ],
    },
    {
      id: "truncation-sweep",
      face: "output",
      probe: "tests/output/truncation-sweep.test.ts",
      mutants: [
        {
          id: "truncation-sweep.head-window-empty",
          file: "scripts/token-truncation-sweep.mjs",
          from: "  const head = lines.slice(0, headLines);",
          to: "  const head = lines.slice(0, 0);",
          why: "量具头窗与产品截断不一致 ⇒ 量出来的收益不再是产品行为",
          kills: "截断量具·三档上限与产品截断输出逐字一致",
        },
        {
          id: "truncation-sweep.no-ptc-guard",
          file: "scripts/token-truncation-sweep.mjs",
          from: "    if (report.corpus.sessions === 0) {",
          to: "    if (false) {",
          why: "空/非 ptc 语料又产出全 0 的 NaN 报告",
          kills: "截断量具·坏目录、空目录、无 ptc 会话都 exit 2 且不产出 NaN",
        },
        {
          id: "truncation-sweep.home-path-leak",
          file: "scripts/token-truncation-sweep.mjs",
          from: "      sessionsDir: displaySessionDir(sessionDir),",
          to: "      sessionsDir: sessionDir,",
          why: "--json 元数据泄漏家目录绝对路径",
          kills: "截断量具·合成语料可复跑，--json 不泄漏家目录",
        },
        {
          id: "truncation-sweep.space-path-guard",
          file: "scripts/token-truncation-sweep.mjs",
          from: "if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();",
          to: "if (import.meta.url === `file://${process.argv[1]}`) main();",
          why: "脚本路径含空格或非 ASCII 时入口判断失效、静默 exit 0",
          kills: "截断量具·路径带空格的副本也能运行",
        },
      ],
    },
  ],
};
