import type { SurfaceMode } from "./surface.ts";

// ADR-0013/0061：模型面散文唯一出处。散文只在本文件出现——工具文件里不许有描述字面量（机械点 6）
// 渲染确定性（决策 25，prompt cache）：输入 = 册子 + surface + 详情目录 + 总则句开关
// 总则句随 PTC 模式开关变（会话中途改系统提示词会废掉提示词缓存）——代价记在 ADR-0015

export type ToolName =
  | "ptc_run_code"
  | "ptc_workflow"
  | "pi_task_codemode"
  | "ptc_task_list"
  | "ptc_task_output"
  | "ptc_task_stop"
  | "ptc_progress_update";

export interface ToolEntry {
  name: ToolName;
  /** description 按 surface 参数化——同一句話一个函数，两个面不会分叉 */
  description: (surface: SurfaceMode) => string;
}

export const TOOLS = {
  ptc_run_code: {
    name: "ptc_run_code",
    description: (s) =>
      [
        "写一段 TypeScript 程序批量调用工具：tools.<name>(args)。支持顶层 await、Promise.all 并行、循环与条件；程序返回值是归约后的结果，中间产物不进上下文。",
        "结果默认超 16KB 或 2000 行会被截断：保留头尾、中间省略，文内标记行给省略行范围与全文临时文件路径；要中间段按行范围用 read 回读。",
        s === "codemode_ptc"
          ? "本会话里我从 codemode 脚本可达，模型直走 codemode。"
          : [
              "什么时候写程序而不是逐个调工具，看系统提示词 <ptc> 节的路由表。",
              // 实测（2026-10-30 分档 A/B）：模型因「不确定程序内工具的参数形状」放弃写程序——
              // thinking 原话「It supports tools.<name>(args) presumably … risk of format differences」，
              // 宽题 0/3、窄题 0/2 轮调用 ptc_run_code；对照 pi 自带 codemode 给每个工具完整
              // inputSchema+outputSchema，模型 5/6 轮主动用。故这里把「参数与同名 pi 工具一致」
              // +「返回文本、失败抛异常」写明——不硬编码字段名（pi 的 edit 是 edits[] 数组，
              // 硬编码必错），让模型复用它已经见过的同名工具声明。
              "程序内可调本会话已启用的同名工具（read / write / edit / grep / find / ls；bash 默认不可用），参数与直接调用该工具完全一致；每次调用返回 Promise，要 await，返回文本结果，失败抛异常。",
              '程序内还可调 task_records({ scope: "all" }) 取任务记录（all 含压缩归档）——要挑很多条时在程序里筛完只 return 要的几条。',
              "程序内还可调 task_output({ taskId }) 取孩子交回的正文——返回 {text}（孩子的散文，不是原始事件流）；text 空时看 status：还在跑就等一会儿再取，别当没产出；收多份正文时读完只 return 汇总。",
              '例：const files = await tools.find({ pattern: "*.py" }); for (const f of files) await tools.write({ path: f, content: body });',
            ].join(""),
      ].join(""),
  },
  ptc_workflow: {
    name: "ptc_workflow",
    description: (s) =>
      [
        "结构化的多阶段程序：script 里可用 workflow.log / workflow.phase / workflow.parallel / workflow.pipeline。适合阶段明确的批处理。",
        s === "codemode_ptc"
          ? "本会话里我从 codemode 脚本可达。"
          : "与 ptc_run_code 的取舍看 <ptc> 节的路由表。",
      ].join(""),
  },
  pi_task_codemode: {
    name: "pi_task_codemode",
    description: () =>
      "建一条子代理任务，默认立刻返回 handle（taskId + label）；wait:true 时阻塞到终态再返回结果。任务在任务记录里排队，由派发引擎起独立 pi 进程执行；完成后的报告与产出经 ptc_task_output 读取。",
  },
  ptc_task_list: {
    name: "ptc_task_list",
    description: () =>
      "列出在飞的任务与最近完成的任务（默认最近 50 条已完成）。响应给精简条目（id/status/label/finishedAt/任务摘要）与候选总数——总数比返回条数大，说明还有更早的记录没列出来。scope=all 连压缩归档一起列（更全也更慢），status 与 session 可筛。",
  },
  ptc_task_output: {
    name: "ptc_task_output",
    description: () =>
      "按 task_id 读一条任务记录：状态、报告、孩子的正文（text——那是交付物，报告只是摘要）与实测轨迹。正文超长时按截断契约给尾部与全文路径；记录里的 outputPath 指向原始事件流。",
  },
  ptc_task_stop: {
    name: "ptc_task_stop",
    description: () => "按 task_id 叫停任务：排队中的直接抽掉（canceled），在跑的转 stopping。",
  },
  ptc_progress_update: {
    name: "ptc_progress_update",
    description: () =>
      "给人发一条进展更新：卡片留在对话里（折叠=标题，展开=正文），回合中不打断、跑完仍在。只在有阶段性结论时发——每次调用都留在对话历史和模型上下文里，刷屏是净亏；一句话说得清的进展直接写正文，别发卡片。",
  },
} as Record<ToolName, ToolEntry>;

// 进展更新工具参数说明——文案住本册子（ADR-0013）
export const PROGRESS_PARAM_DESCRIPTIONS = {
  title: "卡片标题：一眼看完的一句话（吃单行截断）",
  message: "展开看的细节：刚完成了什么、接下来干什么（吃行数与单行截断）",
} as const;

// 「别省真跑」模式的 PTC 段落（默认关，由 ptc.json 的 noSkimpPtc 打开）。
// 出处：DeepSeek Harness 的 docs/testing.zh.md「带密钥策略：推理（inference）在这里很便宜」——
// 「不要吝惜真实 API 测试。无密钥测试只能证明底层通路；只有带密钥运行才能证明 agent 能对接真实模型正常工作」。
// 落成**可执行指令**而不是「预算无上限」：跑真的、别用 mock 顶替、别因为慢就跳过。
// 文案用英文——与 dispatch 侧既有的英文模型散文同族（child report 契约）。
export const NO_SKIMP_PTC_NOTE =
  "Do not skimp on the real run: make the real calls, run the end-to-end checks, and verify against the outside world. Don't substitute mocks for the real dependency, and don't skip a slow-but-real check because it is slow — mock-level green proves the wiring, not the product. In a program: read every file that matters, run every check that matters, parallelize what can be parallelized.";

// 派发参数说明（ADR-0008：两扇门共用一份参数表）——文案住本册子，ptc 的 schema 从这里取
// 每个参数都写清代价：宿主不写死默认，用不用由模型自己判断
export const TASK_DOOR_PARAM_DESCRIPTIONS = {
  task: "孩子要干的活（program 给定时退化为记录用描述）",
  program:
    "程序型子代理（issue #293）：给 PTC 程序源码则孩子不是 pi——子进程直接跑这段程序（零模型、零工具表、token 归零、四件套锁 workdir）。判据：解法能在派出前写死成程序才用（机械批量/对账/校验）；要探索或要 bash 的活仍用 task。与 agent/model/thinkingLevel 不并用",
  agent: "已注册的 agent 名字；省略 = 通用孩子",
  agentScope: "agent 定义的查找范围（user / project / both）",
  why: "这一刀为什么切出来（调用方自己的话）——它会进孩子的提示词、多花孩子的 token；孩子从 task 里已经能读懂就别传",
  model: "覆盖孩子跑的模型",
  thinkingLevel: "覆盖孩子的思考档位——孩子的思考 token 是可调的成本项",
  wait: "true = 等这个任务完成再返回结果；false = 立刻返回 handle，结果走任务面/通知",
  label: "后台任务给人看的标签",
  readOnly:
    "strict = 孩子只有读工具（read/grep/find/ls，搜索开启时含 web_ds_search、文档识别开启时含 doc_ds_ocr）；lenient = 默认全工具。只需要读的活别给写权限",
  timeoutMs: "孩子的运行时长上限（毫秒）——超了按超时收尸；不传 = 不限（与不传时同）",
  projectContext:
    "孩子的项目上下文（AGENTS.md/CLAUDE.md）：auto = 照常加载；none = 不加载——注意 none 只关「注入」不关「知识」：文件还在工作目录里，孩子会自己去翻（实测输入只差约 15%，不是省一半）；这活不需要项目约定就传 none，要孩子遵守项目规矩就照常传（auto 也可能把项目里的写码规矩套进答案）",
} as const;

// Kimi 面（MCP，ADR-0018）：ptc_run_code 的宿主中立形态。散文仍住本册子——
// 门禁（双向覆盖/token 预算）扩展随 P2 落地，本块由 tests/kimi 的协议探针守存在性
export const KIMI_MCP_RUN_CODE = {
  name: "ptc_run_code",
  description: (opts?: { noSkimp?: boolean }) =>
    [
      "写一段 TypeScript 程序批量调用工具：tools.<name>(args)。支持顶层 await、Promise.all 并行、循环与条件；程序返回值是归约后的结果，中间产物不进上下文。",
      "结果默认超 16KB 或 2000 行会被截断：保留头尾、中间省略，文内标记行给省略行范围与全文临时文件路径；要中间段按行范围用宿主 Read（line_offset/n_lines）回读。",
      "同一形态的读写预计重复 5 次以上时，写程序一次跑完比逐个调更省。",
      "本会话的 tools 是固定文件五件套：read / write / grep / glob / edit（只作用于 workdir 之内，越界即报错）；没有 bash，也没有 pi_task_ptc——要跑 shell 或派子代理，用宿主自己的工具。",
      opts?.noSkimp ? NO_SKIMP_PTC_NOTE : "",
    ]
      .filter(Boolean)
      .join(""),
  inputSchemaDescriptions: {
    code: "要执行的 TypeScript 程序体，可用顶层 await 和 return",
    description: "这段程序要干什么（给人看的一行）",
    workdir: "程序读写文件的根目录（绝对路径）；五件套只能在这个目录内活动",
    timeoutMs: "覆盖默认 2 分钟超时（毫秒，可选）",
  },
} as const;

// Kimi 面第二件工具（P2 过河）：程序内联网搜索。搜索核宿主中立，散文仍只住本册子
export const KIMI_MCP_WEB_DS_SEARCH = {
  name: "web_ds_search",
  description: () =>
    [
      "联网搜索三动作：search 概览（title/url/snippet，count 1–50 默认 10）· open 抓整页转 markdown · find 页内行匹配（正则）。单次搜索可直调本工具；要批量取证再写进 ptc_run_code 程序。",
      "配额按 MCP server 进程计（默认 30 次/进程，0 = 不限）——不是跨会话的全局限额；open/find 命中本会话记忆不重复消耗。",
      "模型自带联网搜索（DeepSeek 服务端工具）时别用它——会重复检索并重复计费。",
    ].join(""),
  inputSchemaDescriptions: {
    action: "三动作之一：search（搜索）/ open（抓整页）/ find（页内行匹配）",
    query: "search 的搜索词",
    url: "open/find 的目标页面 url",
    pattern: "find 的页内行匹配正则",
    count: "search 条数 1–50，默认 10",
  },
} as const;

// Kimi 面第三件工具（ADR-0028）：本地文档识别。文件会上传到 DeepSeek 侧——文案必须写明
export const KIMI_MCP_DOC_DS_OCR = {
  name: "doc_ds_ocr",
  description: () =>
    [
      "把本地 PDF / Word / PPT / 图片转成文字（DeepSeek OCR，逐页返回；文件会上传到 DeepSeek 侧处理，本机不留副本）。只允许 workdir 内的文件。",
      "配额按 MCP server 进程计（默认 30 次/进程，0 = 不限），与 web_ds_search 共用一份；同一份文件重复识别不重复计费。",
      "模型自带联网搜索（DeepSeek 服务端工具）时别用它——会重复检索并重复计费。",
    ].join(""),
  inputSchemaDescriptions: {
    path: "要识别的文件路径（workdir 内的 PDF / Word / PPT / 图片）",
    workdir: "文件所在目录（绝对路径）；只能读这个目录内的文件",
  },
} as const;

// Kimi 面结果页脚（P2 经济学）：程序成功且确有工具调用时拼在结果尾部——
// 每次「该用而被用」都回一行正强化，纯计算（0 调用）不拼
export const KIMI_MCP_RESULT_FOOTER = (calls: number): string =>
  `程序内 ${calls} 次工具调用，归约成这 1 次结果（逐个调要走 ${calls} 轮）。`;

// Kimi 面工具表：server 从这张表循环出 tools/list——模型可见工具的唯一出处
export const KIMI_MCP_TOOLS = {
  ptc_run_code: KIMI_MCP_RUN_CODE,
  web_ds_search: KIMI_MCP_WEB_DS_SEARCH,
  doc_ds_ocr: KIMI_MCP_DOC_DS_OCR,
} as const;

// 事实类内容不进常驻索引（2026-11-01 实测：状态类的会过期，且会诱导模型去改用户配置）⇒ 没有 fact 段
export interface RouteEntry {
  id: string;
  name: string;
  when: string;
  /** 每个 surface 怎么走；「这一面不适用」也是答案（机械点 3：不留空洞） */
  how: Record<SurfaceMode, string>;
  /** 包内相对路径，必须真实存在（机械点 7） */
  detail: string;
}

// 交付核对（父面）：孩子**实际**干了什么（引擎从事件流抽）vs 它**声称**交了什么（模型自述）
// 散文住本册子（ADR-0013）——父面拿到的每一句引导语都从这里出
export interface DeliveryFacts {
  tools: Record<string, number>;
  paths: string[];
  errors: number;
  textChars: number;
}

export const DELIVERY_CHECK_LEAD = "交付核对（引擎实测）";
export const DELIVERY_CHECK_NOTHING = "这孩子的结论没有依据：重派它，或明说缺口，别替它补数。";
export const DELIVERY_CHECK_UNSUPPORTED_FILES =
  "声称的改动没有实测支撑——核对过再采信（孩子全程 bash 时轨迹不记文件，属盲区不是实锤）";

// 报告 files_touched 与实测 paths 的重叠：报告自报相对路径、实测是绝对路径，必须后缀匹配
// （bench 重放实测：朴素精确匹配误伤 67%，后缀匹配 0 误伤——docs/prototypes 验证记录）
function fileClaimHit(norm: string, paths: readonly string[]): boolean {
  return paths.some((p) => p === norm || p.endsWith(`/${norm}`));
}

/** 父面渲染一行交付核对：工具/路径（实测）· 报错 · 正文长度 · 报告条数（自述）· 声称文件零命中警告 */
export function renderDeliveryCheck(input: {
  delivery?: DeliveryFacts;
  findings?: number;
  channel?: string;
  filesTouched?: string[];
}): string {
  const d = input.delivery;
  if (!d) return "";
  const calls = Object.entries(d.tools);
  const totalCalls = calls.reduce((sum, [, count]) => sum + count, 0);
  const parts: string[] = [];
  if (calls.length > 0) {
    const tools = calls.map(([name, count]) => `${name}×${count}`).join(" ");
    const paths =
      d.paths.length > 0
        ? `（${d.paths.slice(0, 5).join("、")}${d.paths.length > 5 ? ` 等 ${d.paths.length} 条` : ""}）`
        : "";
    parts.push(`工具 ${tools}${paths}`);
  } else {
    parts.push("没调用任何工具");
  }
  parts.push(`报错 ${d.errors}`);
  parts.push(`正文 ${d.textChars} 字`);
  const findings = input.findings ?? 0;
  parts.push(`报告 ${findings} 条（${input.channel ?? "none"}）`);
  // 声称动了文件但实测轨迹零命中（完整 paths 上算，不按展示截断；partial 命中不警告）
  // claimed 先 strip 再滤空：「./」strip 后是空串，endsWith("/") 会把目录尾斜杠误判为命中
  const claimed = (input.filesTouched ?? [])
    .filter((f): f is string => typeof f === "string")
    .map((f) => f.replace(/^\.\//, ""))
    .filter((n) => n.length > 0);
  const unsupported =
    claimed.length > 0 && claimed.every((n) => !fileClaimHit(n, d.paths))
      ? `警告：报告声称动了 ${claimed.length} 个文件（${claimed.slice(0, 3).join("、")}${claimed.length > 3 ? " 等" : ""}），实测轨迹零命中——${DELIVERY_CHECK_UNSUPPORTED_FILES}`
      : "";
  const nothing = totalCalls === 0 && findings === 0 && d.textChars === 0;
  // 分隔符各分支自给：零产出分支前串以「。」收尾直接接；正常分支自己补「。」
  return nothing
    ? `${DELIVERY_CHECK_LEAD}：零产出——${parts.join(" · ")}。${DELIVERY_CHECK_NOTHING}${unsupported}`
    : `${DELIVERY_CHECK_LEAD}：${parts.join(" · ")}${unsupported ? `。${unsupported}` : ""}`;
}

// 路由集完整性（机械点 3）已全量：7 条路在每个 surface 都有交代
export const ROUTES = [
  {
    id: "create-a-task",
    name: "派一个子代理",
    when: "材料多、主题互不相干、每份都要读一堆材料时派——父一个人扛会算错；成本 10 倍上下，一件能算完的活别派",
    how: {
      full_ptc:
        "tools.pi_task_ptc({ task, label? })（程序内）——task 是孩子的唯一规格（写死路径/命令/交付物格式）；要报告就点名 child report 的 JSON 块（summary/findings），别自创报告格式",
      codemode_ptc:
        "tools.pi_task_codemode({ task, label? })（脚本内）——task 是孩子的唯一规格（写死路径/命令/交付物格式）；要报告就点名 child report 的 JSON 块（summary/findings），别自创报告格式；汇总前核对孩子产出（delivery），零产出就重派别补数",
    },
    detail: "docs/routes/create-a-task.md",
  },
  {
    id: "run-one-program",
    name: "批量调工具的一段程序",
    when: "连续多次工具调用、结果要过滤/归约后再看",
    how: {
      full_ptc: "ptc_run_code({ code, description })",
      codemode_ptc:
        "不适用——写程序是 full_ptc 面的编排能力；本面用 codemode 编排、pi_task_codemode 派任务",
    },
    detail: "docs/routes/run-one-program.md",
  },
  {
    id: "run-a-phased-workflow",
    name: "分阶段 workflow",
    when: "批处理有明确阶段",
    how: {
      full_ptc: "ptc_workflow({ meta, script, args? })；阶段进展发 ptc_progress_update",
      codemode_ptc: "不适用——同 run-one-program；阶段进展发 ptc_progress_update",
    },
    detail: "docs/routes/run-a-phased-workflow.md",
  },
  {
    id: "use-the-built-in-tools",
    name: "直接用内置工具",
    when: "单次调用就够，或每步都要模型判断（写操作、审批敏感）",
    how: {
      full_ptc: "程序内可调同名工具；逐个直调走 pi 自己的工具",
      codemode_ptc: "脚本内 tools.<内置名> 直接调",
    },
    detail: "docs/routes/use-the-built-in-tools.md",
  },
  {
    id: "report-what-you-did",
    name: "交报告",
    when: "子代理收工：结论要有证据、副作用与用量要可核对",
    how: {
      full_ptc:
        "孩子的契约：最终消息末尾 fenced JSON（summary/findings/files_touched/usage）；宿主自动解析",
      codemode_ptc: "同左——契约在孩子的追加提示词里，与 surface 无关",
    },
    detail: "docs/routes/report-what-you-did.md",
  },
  {
    id: "reach-the-web",
    name: "上网查资料",
    when: "需要网页搜索、抓页面、页内找内容——判断力在干活的子代理侧",
    how: {
      full_ptc: "派子代理（pi_task_ptc），孩子用 web_ds_search",
      codemode_ptc: "同左——搜索只在子代理进程里注册，父会话没有这个工具",
    },
    detail: "docs/routes/reach-the-web.md",
  },
  {
    id: "manage-a-task",
    name: "管一个任务",
    when: "要知道孩子跑得怎样、读它的产出、或叫停它",
    how: {
      full_ptc:
        "ptc_task_list / ptc_task_output / ptc_task_stop（模型直调）——产出里的 delivery 是引擎实测轨迹",
      codemode_ptc: "同左（模型直调；脚本经结构化返回）——产出里的 delivery 是引擎实测轨迹",
    },
    detail: "docs/routes/manage-a-task.md",
  },
] satisfies RouteEntry[];

// 超长产出的分层引导（ptc_task_output）：报告是归约层（旧 ADR-0032 本意），响应里的 output 是保留头尾、省略中间的原始层（ADR-0027）
export const LONG_OUTPUT_GUIDANCE_WITH_REPORT =
  "产出超过截断阈值（{bytes} 字节）。先看孩子的报告（归约层）：{report}——响应里的 output 保留头尾、省略中间；报告没收录的完整原文用 read 读记录上的 outputPath。";
export const LONG_OUTPUT_GUIDANCE_NO_REPORT =
  "产出超过截断阈值（{bytes} 字节），且孩子未交报告（reportChannel=none，散文可信度存疑）。响应里的 output 保留头尾、省略中间；完整原文用 read 读记录上的 outputPath。";

export function renderLongOutputGuidance(options: {
  bytes: number;
  report?: { summary: string; findings?: Array<{ what: string; evidence?: string }> };
  reportChannel?: string;
}): string {
  if (options.report && options.reportChannel && options.reportChannel !== "none") {
    const findings = (options.report.findings ?? [])
      .slice(0, 5)
      .map((f) => `- ${f.what}${f.evidence ? `（证据：${f.evidence}）` : ""}`)
      .join("\n");
    return LONG_OUTPUT_GUIDANCE_WITH_REPORT.replace("{bytes}", String(options.bytes)).replace(
      "{report}",
      [`summary: ${options.report.summary}`, findings].filter(Boolean).join("\n"),
    );
  }
  return LONG_OUTPUT_GUIDANCE_NO_REPORT.replace("{bytes}", String(options.bytes));
}

// 压缩后重注入的口径（模型面散文住册子，ADR-0013）：压缩把「启动这些任务的消息」压掉了，
// 但任务本身还在——父得知道有哪些、怎么把产出拉回来。
export const COMPACTED_TASK_REMINDER_LEAD =
  "对话刚被压缩——启动这些任务的消息已经不在上下文里了，但任务还在跑或已经跑完。用 ptc_task_list 看全部（scope=all 连压缩归档一起列），用 ptc_task_output 取产出（给的是孩子的正文，不是原始事件流）。";

export function renderCompactedTaskReminder(
  tasks: readonly { id: string; status: string; label?: string }[],
): string {
  const lines = tasks.map((t) => `- ${t.id}${t.label ? ` (${t.label})` : ""}: ${t.status}`);
  return ["<compacted-tasks>", COMPACTED_TASK_REMINDER_LEAD, ...lines, "</compacted-tasks>"].join(
    "\n",
  );
}

// 旧 ADR-0022：后台任务通知的批渲染——模型面文案归本册子（结构化参数：routes 保持叶子，不依赖 dispatch）
export function renderTaskNotifications(
  batch: ReadonlyArray<{ taskId: string; label?: string; status: string; stopReason?: string }>,
): string {
  const lines = batch.map(
    (n) =>
      `- task ${n.taskId}${n.label ? ` (${n.label})` : ""}: ${n.status}${n.stopReason ? ` — ${n.stopReason}` : ""}`,
  );
  return ["<bg-task-notifications>", ...lines, "</bg-task-notifications>"].join("\n");
}

// ADR-0015：索引 token 预算；超了明说（> WARNING:），不静默截断
export const ROUTE_INDEX_TOKEN_CEILING = 560;

// 启发式估 token（中英混排按 2 字符/token）；旧实现同款思路
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2);
}

// 总则句（旧 ADR-0010 的「引导」一半：先给地图再收枪）——按面切换，随索引一起渲染
const ROUTE_INDEX_LEAD: Record<SurfaceMode, string> = {
  full_ptc:
    "批量调工具默认先写程序（ptc_run_code）；单次调用或逐步判断、审批敏感的才直连。派不派子代理自己判断。",
  codemode_ptc:
    "编排写 codemode 脚本；批量派活经脚本内的 pi_task_codemode；要查/停任务用任务面三工具。派不派自己判断。",
};

// 分阶段 workflow 那一路在「进展更新开关 off」时的替代文案：地图不说假话——工具没注册，索引就不提它
// （review finding 1：off 实例的模型照着索引调一个不存在的工具，白烧调用）
const PHASED_PROGRESS_ROUTE_ID = "run-a-phased-workflow";
const PHASED_HOW_PROGRESS_OFF: Record<SurfaceMode, string> = {
  full_ptc: "ptc_workflow({ meta, script, args? })",
  codemode_ptc: "不适用——同 run-one-program：workflow 是 full_ptc 的编排能力",
};

export function renderRouteIndex(
  surface: SurfaceMode,
  detailBase?: string,
  nudge = true,
  progressEnabled = true,
): string {
  const lines = ROUTES.map((route) => {
    const how =
      route.id === PHASED_PROGRESS_ROUTE_ID && !progressEnabled
        ? PHASED_HOW_PROGRESS_OFF[surface]
        : route.how[surface];
    return `- ${route.name} — ${route.when}。这面怎么走：${how}。细节：${
      // 详情目录在索引里只给一次，每行只留文件名——每行再贴一遍绝对路径会把索引顶出 token 预算
      detailBase ? route.detail.split("/").pop()! : route.detail
    }`;
  });
  let index = [
    `<ptc>`,
    ...(nudge ? [ROUTE_INDEX_LEAD[surface]] : []),
    // detailBase = 扩展安装位置下的详情目录；模型把目录与文件名拼起来读（绝对路径只出现一次）
    ...(detailBase ? [`详情目录：${detailBase}`] : []),
    "路由表（一条一行，详情按需 read）：",
    ...lines,
    `</ptc>`,
  ].join("\n");
  const tokens = estimateTokens(index);
  if (tokens > ROUTE_INDEX_TOKEN_CEILING) {
    index += `\n> WARNING: index over token budget (${tokens} > ${ROUTE_INDEX_TOKEN_CEILING}); move detail into docs/routes/*.md`;
  }
  return index;
}
