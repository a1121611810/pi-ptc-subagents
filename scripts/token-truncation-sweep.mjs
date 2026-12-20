#!/usr/bin/env node
// 截断上限三档量具：在同一份真实语料上模拟 8KB / 16KB / 50KB 三档，
// 输出被截断结果数、存活加权工具字符、折算 prompt 上限与成本上限。
//
// 用法：
//   node scripts/token-truncation-sweep.mjs [--sessions <dir>] [--json]
//
// 口径与 token 分账实测（docs/research/token-accounting-20261220.md，分支
// a1121611810/feat-token-accounting-meter）一致：
//   ① 一轮 = 一条带 usage 的 assistant 消息；prompt = usage.input + usage.cacheRead。
//   ② 上下文链只收 prompt > 0 的轮；增长 Δ 按两轮之间新进上下文的字符数分摊，再乘存活轮数。
//   ③ 截断模拟复刻 packages/tui/src/truncate.ts 的同一算法（头尾窗、2000 行、字节兜底、UTF-8 边界）；
//      与产品实现的一致性由 tests/output/truncation-sweep.test.ts 逐字对拍。
//
// 语料只读；不写回、不拷贝会话原文。
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const LIMITS = [8 * 1024, 16 * 1024, 50 * 1024];
export const MAX_LINES = 2000;
// 本仓 applyAdr0015Truncation 覆盖的工具（packages/output + packages/task）
export const OWNED_TOOLS = new Set(["ptc_run_code", "ptc_workflow", "ptc_task_output"]);

export const FAKE_FULL_PATH = join(
  tmpdir(),
  "pi-ptc-output-00000000-0000-0000-0000-000000000000.txt",
);

export const displaySessionDir = (dir) =>
  dir.startsWith(homedir()) ? `~${dir.slice(homedir().length)}` : dir;

// ── 与 packages/tui/src/truncate.ts 同一算法（可调上限）──────────────────────

function findUtf8BoundaryBackward(buf, cut) {
  while (cut > 0 && ((buf[cut] ?? 0) & 0xc0) === 0x80) cut--;
  return cut;
}

function findUtf8BoundaryForward(buf, pos) {
  while (pos < buf.length && ((buf[pos] ?? 0) & 0xc0) === 0x80) pos++;
  return pos;
}

/** 截断结果（只关心模型可见文本的字符数；路径用等长占位符） */
export function simulateTruncation(text, maxBytes, maxLines = MAX_LINES) {
  const headLines = Math.floor(maxLines / 4);
  const tailLines = maxLines - headLines;
  const lines = text.split("\n");
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= maxBytes && lines.length <= maxLines) {
    return { text, truncated: false };
  }
  let keptBody = text;
  if (lines.length > maxLines) {
    const head = lines.slice(0, headLines);
    const tail = lines.slice(lines.length - tailLines);
    const joined = (h, t) => h.concat(t).join("\n");
    let keptHead = head;
    let keptTail = tail;
    while (
      Buffer.byteLength(joined(keptHead, keptTail), "utf8") > maxBytes &&
      (keptTail.length > 1 || keptHead.length > 1)
    ) {
      if (keptTail.length > 1) keptTail = keptTail.slice(Math.ceil(keptTail.length / 2));
      if (Buffer.byteLength(joined(keptHead, keptTail), "utf8") <= maxBytes) break;
      if (keptHead.length > 1) keptHead = keptHead.slice(0, Math.floor(keptHead.length / 2));
    }
    const keptBytes = Buffer.byteLength(joined(keptHead, keptTail), "utf8");
    if (keptBytes <= maxBytes) {
      const elidedStart = keptHead.length + 1;
      const elidedEnd = lines.length - keptTail.length;
      const marker = `…（已截断：省略第 ${elidedStart}–${elidedEnd} 行 / ${bytes - keptBytes} 字节，全文在 ${FAKE_FULL_PATH}）`;
      return { text: [...keptHead, marker, ...keptTail].join("\n"), truncated: true };
    }
    keptBody = joined(keptHead, keptTail);
  }
  const keptBuffer = Buffer.from(keptBody, "utf8");
  if (keptBuffer.length > maxBytes) {
    const headBudget = Math.floor(maxBytes / 4);
    const headEnd = findUtf8BoundaryBackward(keptBuffer, headBudget);
    const tailStart = findUtf8BoundaryForward(
      keptBuffer,
      keptBuffer.length - (maxBytes - headBudget),
    );
    const omittedBytes = bytes - headEnd - (keptBuffer.length - tailStart);
    const marker = `…（已截断：省略中间 ${omittedBytes} 字节，全文在 ${FAKE_FULL_PATH}）`;
    return {
      text: `${keptBuffer.subarray(0, headEnd).toString("utf8")}${marker}${keptBuffer.subarray(tailStart).toString("utf8")}`,
      truncated: true,
    };
  }
  return { text: keptBody, truncated: true };
}

// ── 解析（与 scripts/token-accounting.mjs 同口径，保留结果原文）──────────────

export function contentChars(content) {
  if (content == null) return 0;
  if (typeof content === "string") return content.length;
  if (Array.isArray(content)) {
    let total = 0;
    for (const block of content) {
      if (typeof block === "string") total += block.length;
      else if (block && block.type === "text") total += (block.text ?? "").length;
    }
    return total;
  }
  return 0;
}

export function contentText(content) {
  if (content == null) return "";
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block;
        if (block && block.type === "text") return block.text ?? "";
        return "";
      })
      .join("");
  }
  return "";
}

function makeTurn(message) {
  const usage = message.usage ?? {};
  const input = usage.input ?? 0;
  const cacheRead = usage.cacheRead ?? 0;
  return {
    input,
    cacheRead,
    prompt: input + cacheRead,
    cost: {
      input: usage.cost?.input ?? 0,
      cacheRead: usage.cost?.cacheRead ?? 0,
      total: usage.cost?.total ?? 0,
    },
    model: message.model ?? "unknown",
    textChars: 0,
    toolCalls: [],
    results: [],
    gapUser: 0,
    gapCustom: 0,
  };
}

export function parseSession(text) {
  const turns = [];
  const callOwner = new Map();
  const toolCalls = [];
  let id = "";
  let startedAt = "";
  let pendingUser = 0;
  let pendingCustom = 0;
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.type === "session") {
      id = event.id ?? "";
      startedAt = event.timestamp ?? "";
      continue;
    }
    if (event.type === "custom_message") {
      pendingCustom += contentChars(event.content);
      continue;
    }
    if (event.type === "custom") continue;
    const message = event.message;
    if (!message) continue;
    const role = message.role;
    if (role === "system") continue;
    if (role === "user") {
      pendingUser += contentChars(message.content);
      continue;
    }
    if (role === "toolResult") {
      const owner = callOwner.get(message.toolCallId);
      if (owner) {
        owner.results.push({
          name: message.toolName ?? "",
          text: contentText(message.content),
          chars: contentChars(message.content),
        });
      }
      continue;
    }
    if (role !== "assistant") continue;
    if (!message.usage) continue;
    const turn = makeTurn(message);
    turn.gapUser = pendingUser;
    turn.gapCustom = pendingCustom;
    pendingUser = 0;
    pendingCustom = 0;
    for (const block of message.content ?? []) {
      if (!block || typeof block !== "object") continue;
      if (block.type === "text") turn.textChars += (block.text ?? "").length;
      else if (block.type === "toolCall") {
        const call = {
          id: block.id,
          name: block.name ?? "",
          args: JSON.stringify(block.arguments ?? ""),
        };
        turn.toolCalls.push(call);
        toolCalls.push(call);
        callOwner.set(block.id, turn);
      }
    }
    turns.push(turn);
  }
  let calledPtc = false;
  for (const turn of turns) {
    for (const call of turn.toolCalls) {
      if (call.name.startsWith("ptc_")) calledPtc = true;
    }
  }
  return { id, startedAt, turns, calledPtc, toolCalls };
}

export function listSessionFiles(dir) {
  const out = [];
  const walk = (current) => {
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith(".jsonl")) out.push(full);
    }
  };
  walk(dir);
  return out;
}

export function loadSessions(dir) {
  const docs = [];
  let skipped = 0;
  for (const file of listSessionFiles(dir)) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      skipped += 1;
      continue;
    }
    const doc = parseSession(text);
    doc.path = file;
    docs.push(doc);
  }
  return { docs, skipped };
}

// ── 逐会话：复刻分账口径，并给每条工具结果记下存活轮数与归因权重 ─────────────

export function sweepSession(doc, limits = LIMITS) {
  const allTurns = doc.turns;
  const chain = [];
  for (let i = 0; i < allTurns.length; i++) {
    if (allTurns[i].prompt > 0) chain.push(i);
  }
  const n = chain.length;
  if (n === 0) return null;
  const prompts = chain.map((i) => allTurns[i].prompt);
  const totalPrompt = prompts.reduce((a, b) => a + b, 0);
  const base = prompts[0] * n;
  const growth = Math.max(0, totalPrompt - base);

  let rawWeightSum = 0;
  const records = [];
  for (let k = 0; k < n - 1; k++) {
    const delta = Math.max(0, prompts[k + 1] - prompts[k]);
    if (delta <= 0) continue;
    const survival = n - 1 - k;
    const from = chain[k];
    const to = chain[k + 1];
    const chars = new Map();
    const bump = (key, value) => chars.set(key, (chars.get(key) ?? 0) + value);
    const intervalResults = [];
    for (let j = from; j < to; j++) {
      const turn = allTurns[j];
      for (const result of turn.results) {
        bump(`tool:${result.name}`, result.chars);
        intervalResults.push(result);
      }
      if (turn.textChars > 0) bump("助手文本", turn.textChars);
    }
    for (let j = from + 1; j <= to; j++) {
      const turn = allTurns[j];
      if (turn.gapUser > 0) bump("用户消息", turn.gapUser);
      if (turn.gapCustom > 0) bump("系统通知", turn.gapCustom);
    }
    let totalChars = 0;
    for (const value of chars.values()) totalChars += value;
    if (totalChars <= 0) totalChars = 1;
    rawWeightSum += delta * survival;
    for (const result of intervalResults) {
      records.push({
        name: result.name,
        text: result.text,
        chars: result.chars,
        survival,
        tokenWeightRaw: (result.chars * delta * survival) / totalChars,
      });
    }
  }

  let sessionCost = 0;
  let promptCost = 0;
  for (const turn of allTurns) {
    sessionCost += turn.cost.total;
    promptCost += turn.cost.input + turn.cost.cacheRead;
  }
  const norm = rawWeightSum > 0 && growth > 0 ? growth / rawWeightSum : 0;

  const tiers = limits.map((limit) => {
    let truncated = 0;
    let netReduced = 0;
    let weightedBefore = 0;
    let weightedAfter = 0;
    let savedChars = 0;
    let savedTokens = 0;
    let savedTokensOwned = 0;
    const byTool = new Map();
    for (const record of records) {
      const kept = simulateTruncation(record.text, limit);
      const keptChars = kept.text.length;
      const saved = record.chars - keptChars;
      const wasTruncated = kept.truncated;
      if (saved > 0) netReduced += 1;
      if (wasTruncated) truncated += 1;
      weightedBefore += record.chars * record.survival;
      weightedAfter += keptChars * record.survival;
      savedChars += saved * record.survival;
      const tokenWeight = record.tokenWeightRaw * norm;
      const savedTokenWeight = record.chars > 0 ? tokenWeight * (saved / record.chars) : 0;
      savedTokens += savedTokenWeight;
      if (OWNED_TOOLS.has(record.name)) savedTokensOwned += savedTokenWeight;
      const entry = byTool.get(record.name) ?? {
        name: record.name,
        results: 0,
        truncated: 0,
        weightedChars: 0,
        tokens: 0,
        savedWeightedChars: 0,
        savedTokens: 0,
      };
      entry.results += 1;
      if (wasTruncated) entry.truncated += 1;
      entry.weightedChars += record.chars * record.survival;
      entry.tokens += tokenWeight;
      entry.savedWeightedChars += saved * record.survival;
      entry.savedTokens += savedTokenWeight;
      byTool.set(record.name, entry);
    }
    return {
      limit,
      truncated,
      netReduced,
      weightedBefore,
      weightedAfter,
      savedWeightedChars: weightedBefore - weightedAfter,
      savedTokens,
      savedTokensOwned,
      byTool,
    };
  });

  return {
    id: doc.id || doc.startedAt || "unknown",
    totalPrompt,
    base,
    growth,
    rawWeightSum,
    promptCost,
    sessionCost,
    records,
    toolCalls: doc.toolCalls,
    tiers,
  };
}

// ── 汇总 ────────────────────────────────────────────────────────────────────

export function sweepCorpus(docs, limits = LIMITS, sessionDir = "") {
  const corpus = docs.filter((doc) => doc.calledPtc);
  const totals = {
    sessions: corpus.length,
    sessionsWithChain: 0,
    turns: 0,
    results: 0,
    prompt: 0,
    base: 0,
    growth: 0,
    promptCost: 0,
    sessionCost: 0,
    pricedSessions: 0,
  };
  const tiers = limits.map((limit) => ({
    limit,
    sessionsWithTruncation: new Set(),
    truncated: 0,
    netReduced: 0,
    weightedBefore: 0,
    weightedAfter: 0,
    savedWeightedChars: 0,
    savedTokens: 0,
    savedTokensOwned: 0,
    savedTokensPriced: 0,
    savedCost: 0,
    savedCostOwned: 0,
    byTool: new Map(),
  }));
  // 超 8KB 的结果里各工具占多少（按存活加权字符）
  const over8k = new Map();
  let over8kCount = 0;
  let over8kWeighted = 0;
  let overLineLimit = 0;

  for (const doc of corpus) {
    totals.turns += doc.turns.length;
    const swept = sweepSession(doc, limits);
    if (!swept) continue;
    totals.sessionsWithChain += 1;
    totals.prompt += swept.totalPrompt;
    totals.base += swept.base;
    totals.growth += swept.growth;
    totals.promptCost += swept.promptCost;
    totals.sessionCost += swept.sessionCost;
    totals.results += swept.records.length;
    const priced = swept.sessionCost > 0 && swept.totalPrompt > 0;
    if (priced) totals.pricedSessions += 1;
    const rate = priced ? swept.promptCost / swept.totalPrompt : 0;
    for (const record of swept.records) {
      if (record.text.split("\n").length > MAX_LINES) overLineLimit += 1;
      if (Buffer.byteLength(record.text, "utf8") <= 8192) continue;
      over8kCount += 1;
      const weighted = record.chars * record.survival;
      over8kWeighted += weighted;
      const entry = over8k.get(record.name) ?? { name: record.name, results: 0, weightedChars: 0 };
      entry.results += 1;
      entry.weightedChars += weighted;
      over8k.set(record.name, entry);
    }
    for (let i = 0; i < limits.length; i++) {
      const tier = tiers[i];
      const sessionTier = swept.tiers[i];
      if (sessionTier.truncated > 0) tier.sessionsWithTruncation.add(swept.id);
      tier.truncated += sessionTier.truncated;
      tier.netReduced += sessionTier.netReduced;
      tier.weightedBefore += sessionTier.weightedBefore;
      tier.weightedAfter += sessionTier.weightedAfter;
      tier.savedWeightedChars += sessionTier.savedWeightedChars;
      tier.savedTokens += sessionTier.savedTokens;
      tier.savedTokensOwned += sessionTier.savedTokensOwned;
      if (priced) {
        tier.savedTokensPriced += sessionTier.savedTokens;
        tier.savedCost += sessionTier.savedTokens * rate;
        tier.savedCostOwned += sessionTier.savedTokensOwned * rate;
      }
      for (const [name, value] of sessionTier.byTool) {
        const entry = tier.byTool.get(name) ?? {
          name,
          results: 0,
          truncated: 0,
          weightedChars: 0,
          tokens: 0,
          savedWeightedChars: 0,
          savedTokens: 0,
        };
        entry.results += value.results;
        entry.truncated += value.truncated;
        entry.weightedChars += value.weightedChars;
        entry.tokens += value.tokens;
        entry.savedWeightedChars += value.savedWeightedChars;
        entry.savedTokens += value.savedTokens;
        tier.byTool.set(name, entry);
      }
    }
  }

  const readbacks = { mentions: 0, byTool: [], realPathHits: 0, readToolHits: 0 };
  const readbackByTool = new Map();
  const realPathRe =
    /pi-ptc-output-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.txt/;
  for (const doc of corpus) {
    for (const call of doc.toolCalls ?? []) {
      if (!call.args.includes("pi-ptc-output-")) continue;
      readbacks.mentions += 1;
      readbackByTool.set(call.name, (readbackByTool.get(call.name) ?? 0) + 1);
      if (realPathRe.test(call.args)) readbacks.realPathHits += 1;
      if (call.name === "read" && realPathRe.test(call.args)) readbacks.readToolHits += 1;
    }
  }
  readbacks.byTool = [...readbackByTool.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const tiersOut = tiers.map((tier) => ({
    limit: tier.limit,
    sessionsWithTruncation: tier.sessionsWithTruncation.size,
    truncated: tier.truncated,
    netReduced: tier.netReduced,
    weightedBefore: tier.weightedBefore,
    weightedAfter: tier.weightedAfter,
    savedWeightedChars: tier.savedWeightedChars,
    savedCharsShare: tier.weightedBefore > 0 ? tier.savedWeightedChars / tier.weightedBefore : 0,
    savedTokens: tier.savedTokens,
    savedPromptShare: totals.prompt > 0 ? tier.savedTokens / totals.prompt : 0,
    savedTokensOwned: tier.savedTokensOwned,
    savedPromptShareOwned: totals.prompt > 0 ? tier.savedTokensOwned / totals.prompt : 0,
    savedTokensPriced: tier.savedTokensPriced,
    savedCost: tier.savedCost,
    savedCostOwned: tier.savedCostOwned,
    byTool: [...tier.byTool.values()].sort((a, b) => b.savedWeightedChars - a.savedWeightedChars),
  }));

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      sessionsDir: displaySessionDir(sessionDir),
      limits,
    },
    corpus: totals,
    tiers: tiersOut,
    over8k: {
      count: over8kCount,
      weightedChars: over8kWeighted,
      byTool: [...over8k.values()].sort((a, b) => b.weightedChars - a.weightedChars),
    },
    lineLimit: { maxLines: MAX_LINES, overLineLimit },
    readbacks,
  };
}

// ── CLI ─────────────────────────────────────────────────────────────────────

let dir = join(homedir(), ".pi/agent/sessions");
const errorLine = (text, color = colorEnabled(process.env, Boolean(process.stderr.isTTY))) => {
  console.error(paint(color, 31, `错误：${text}`));
};

function parseArgs(argv) {
  const options = { sessions: null, json: false, help: false, color: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--sessions") {
      const value = argv[++i];
      if (!value) throw new Error("--sessions 后面缺少目录路径");
      options.sessions = value;
    } else if (arg === "--json") options.json = true;
    else if (arg === "--color") options.color = true;
    else if (arg === "--no-color") options.color = false;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`不认识的参数：${arg}`);
  }
  return options;
}

const num = (value) => Math.round(value).toLocaleString("en-US");
const pct = (value) => {
  const percent = value * 100;
  if (Math.abs(percent) < 0.05) return percent < 0 ? "-0.0%" : "0.0%";
  return `${percent.toFixed(1)}%`;
};
const pctSmall = (value) => (Math.abs(value) < 0.0005 ? "≈ 0" : pct(value));
const moneySmall = (value) => (Math.abs(value) < 0.005 ? "≈ $0" : `$${value.toFixed(4)}`);
const kb = (bytes) => `${(bytes / 1024).toFixed(0)}KB`;
const CJK =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/;
const displayWidth = (text) => {
  let width = 0;
  for (const char of text) width += CJK.test(char) ? 2 : 1;
  return width;
};
const padDisplay = (text, width) => text + " ".repeat(Math.max(0, width - displayWidth(text)));
export const colorEnabled = (
  env = process.env,
  isTTY = Boolean(process.stdout.isTTY),
  force = null,
) => {
  if (!isTTY) return false;
  if (force === true) return true;
  if (force === false) return false;
  return !Object.prototype.hasOwnProperty.call(env, "NO_COLOR") && env.TERM !== "dumb";
};
const paint = (enabled, code, text) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : text);

const formatTimestamp = (iso) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const pad = (value) => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const hours = pad(Math.floor(Math.abs(offset) / 60));
  const minutes = pad(Math.abs(offset) % 60);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())} ${sign}${hours}:${minutes}`;
};

export function formatReport(report, { color = colorEnabled() } = {}) {
  const bold = (text) => paint(color, 1, text);
  const dim = (text) => paint(color, 2, text);
  const green = (text) => paint(color, 32, text);
  const lines = [];
  const c = report.corpus;
  lines.push(bold("══ 截断上限三档扫描 ══"));
  lines.push(dim(`数据快照：${formatTimestamp(report.meta.generatedAt)}`));
  lines.push(
    `语料：${c.sessions} 会话 · ${c.turns} 轮 · ${num(c.results)} 条在链工具结果 · prompt ${num(c.prompt)}`,
  );
  lines.push(
    `底座 ${num(c.base)} · 增长 ${num(c.growth)}（${c.prompt > 0 ? pct(c.growth / c.prompt) : "0.0%"}）· 成本 $${c.sessionCost.toFixed(2)}`,
  );
  lines.push("");
  lines.push(bold("── 三档对比一览 ──"));
  const tier16 = report.tiers.find((tier) => tier.limit === 16 * 1024);
  if (tier16) {
    lines.push(
      `新默认 16KB（原 50KB）：折算 prompt 少 ${pct(tier16.savedPromptShare)}（本仓工具 ${pct(tier16.savedPromptShareOwned)}）、成本上限少 本仓工具 $${tier16.savedCostOwned.toFixed(2)}（全部工具 $${tier16.savedCost.toFixed(2)}）/ 语料总成本 $${c.sessionCost.toFixed(2)}；截断结果仍可按标记路径读回全文`,
    );
  }
  const headers = ["上限", "截断/会话", "字符少", "prompt 全部/本仓", "成本(本仓)"];
  const widths = headers.map((header) => displayWidth(header));
  const rows = report.tiers.map((tier) => [
    tier.limit === 16 * 1024 ? `${kb(tier.limit)}（新默认）` : kb(tier.limit),
    `${num(tier.truncated)} / ${num(tier.sessionsWithTruncation)} 会话`,
    pct(tier.savedCharsShare),
    `${pct(tier.savedPromptShare)} / ${pctSmall(tier.savedPromptShareOwned)}`,
    moneySmall(tier.savedCostOwned),
  ]);
  for (const row of rows) {
    row.forEach((cell, index) => {
      widths[index] = Math.max(widths[index], displayWidth(cell));
    });
  }
  lines.push(bold(headers.map((header, index) => padDisplay(header, widths[index])).join("  ")));
  lines.push(widths.map((width) => "─".repeat(width)).join("  "));
  for (const [index, row] of rows.entries()) {
    const rendered = row
      .map((cell, index) => padDisplay(cell, widths[index]))
      .join("  ")
      .trimEnd();
    lines.push(report.tiers[index].limit === 16 * 1024 ? green(rendered) : rendered);
  }
  lines.push("");
  for (const tier of report.tiers) {
    lines.push(bold(`── ${kb(tier.limit)} 上限 ──`));
    lines.push(
      `  被截断结果：${num(tier.truncated)} 条（${pct(c.results > 0 ? tier.truncated / c.results : 0)}），分布在 ${num(tier.sessionsWithTruncation)} 个会话（${pct(c.sessions > 0 ? tier.sessionsWithTruncation / c.sessions : 0)}）`,
    );
    lines.push(
      `  存活加权工具字符：${num(tier.weightedBefore)} → ${num(tier.weightedAfter)}（少 ${num(tier.savedWeightedChars)}，${pct(tier.savedCharsShare)}）`,
    );
    const ownedDirection = tier.savedTokensOwned < 0 ? "多" : "少";
    lines.push(
      `  折算 prompt：少 ${num(tier.savedTokens)}（上限 ${pctSmall(tier.savedPromptShare)}）；本仓截断覆盖的工具（ptc_run_code / ptc_workflow / ptc_task_output）${ownedDirection} ${num(Math.abs(tier.savedTokensOwned))}（${pctSmall(tier.savedPromptShareOwned)}）`,
    );
    lines.push(
      `  按已计价会话的价格折算：全部工具上限 ${moneySmall(tier.savedCost)} / 本仓工具 ${moneySmall(tier.savedCostOwned)}（${num(c.pricedSessions)} 个会话有价格）`,
    );
    const tools = tier.byTool.filter((tool) => tool.truncated > 0 || tool.savedWeightedChars !== 0);
    for (const tool of tools) {
      lines.push(
        `    · ${tool.name}: 截断 ${num(tool.truncated)} 条 · 加权字符变化 ${num(tool.savedWeightedChars)} · 折合 prompt ${c.prompt > 0 ? pctSmall(tool.savedTokens / c.prompt) : "0.0%"}`,
      );
    }
    lines.push(
      `    合计：截断 ${num(tier.truncated)} 条 · 少 ${num(tier.savedWeightedChars)} 加权字符`,
    );
    lines.push("");
  }
  const o = report.over8k;
  lines.push(bold("── 超 8KB 的结果（存活加权字符）──"));
  const weightedAll = report.tiers.length > 0 ? report.tiers[0].weightedBefore : 0;
  lines.push(
    `  共 ${num(o.count)} 条（${pct(c.results > 0 ? o.count / c.results : 0)}），存活加权字符 ${num(o.weightedChars)}（占全部工具 ${pct(weightedAll > 0 ? o.weightedChars / weightedAll : 0)}）`,
  );
  for (const tool of o.byTool) {
    lines.push(
      `  · ${tool.name}: ${num(tool.results)} 条 · ${num(tool.weightedChars)} 加权字符（占超 8KB ${pct(o.weightedChars > 0 ? tool.weightedChars / o.weightedChars : 0)}）`,
    );
  }
  lines.push(
    `  合计：${num(o.byTool.reduce((sum, tool) => sum + tool.results, 0))} 条 · ${num(o.byTool.reduce((sum, tool) => sum + tool.weightedChars, 0))} 加权字符`,
  );
  const r = report.readbacks;
  lines.push("");
  lines.push(bold("── 截断标记回读 ──"));
  lines.push(
    "  全文临时文件与原文逐字节一致（verify/check.mjs 六类性质全过），标记行给出省略字节与全文路径",
  );
  lines.push(
    `  语料里的截断后回读调用：${num(r.mentions)} 次提到 pi-ptc-output-，其中真实 uuid 路径 ${num(r.realPathHits)} 次、read 工具 ${num(r.readToolHits)} 次${r.realPathHits === 0 && r.readToolHits === 0 ? "（均为开发会话测试字符串）" : ""}`,
  );
  for (const tool of r.byTool) lines.push(`  · ${tool.name}: ${num(tool.count)} 次`);
  lines.push("");
  lines.push(bold("── 行数上限 ──"));
  lines.push(
    `  ${num(report.lineLimit.maxLines)} 行上限触发 ${num(report.lineLimit.overLineLimit)} 条（在链工具结果）`,
  );
  return lines.join("\n");
}

function main() {
  let options = { sessions: null, json: false, help: false, color: null };
  const reportError = (text) =>
    errorLine(text, colorEnabled(process.env, Boolean(process.stderr.isTTY), options.color));
  try {
    options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(`用法：node scripts/token-truncation-sweep.mjs [--sessions <dir>] [--json] [--color|--no-color]

在同一份本机 pi 会话语料上模拟 8KB / 16KB / 50KB 三档截断上限，
输出被截断结果数、存活加权工具字符、折算 prompt 上限与成本上限。

选项：
  --sessions <dir>  会话目录（默认 ~/.pi/agent/sessions）
  --json            输出机器可读 JSON
  --color / --no-color  终端 TTY 下强制上色或纯文本；管道里永远是纯文本（默认 TTY 且未设 NO_COLOR 时上色）
  --help, -h        显示这段帮助

示例：
  node scripts/token-truncation-sweep.mjs
  node scripts/token-truncation-sweep.mjs --json > sweep.json

退出码：0 成功；2 参数或语料目录不可用。`);
      return;
    }
    dir = options.sessions ?? join(homedir(), ".pi/agent/sessions");
    try {
      readdirSync(dir);
    } catch {
      reportError(`读不到语料目录：${dir}`);
      console.error("提示：用 --sessions <dir> 指向含 *.jsonl 的 pi 会话目录。");
      process.exitCode = 2;
      return;
    }
    const { docs, skipped } = loadSessions(dir);
    if (docs.length === 0) {
      reportError(`语料目录里没有 .jsonl 会话文件：${dir}`);
      console.error("提示：确认 --sessions 指向 pi 的 sessions 目录（含子目录也算）。");
      process.exitCode = 2;
      return;
    }
    const report = sweepCorpus(docs, LIMITS, dir);
    if (report.corpus.sessions === 0) {
      reportError(`语料目录里没有调用过 ptc_* 工具的会话：${dir}`);
      console.error("提示：确认 --sessions 指向 pi 的 sessions 目录，或换成调用过 ptc_* 的会话。");
      process.exitCode = 2;
      return;
    }
    report.meta.skipped = skipped;
    if (options.json) console.log(JSON.stringify(report, null, 2));
    else
      console.log(
        formatReport(report, {
          color: colorEnabled(process.env, Boolean(process.stdout.isTTY), options.color),
        }),
      );
  } catch (error) {
    reportError(error instanceof Error ? error.message : String(error));
    console.error("提示：运行 node scripts/token-truncation-sweep.mjs --help 查看用法。");
    process.exitCode = 2;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
