#!/usr/bin/env node
// 中英文更新日志的一致性检查。
//
// 纯函数 + CLI：坏夹具（删版本 / 改正文 / 改代码 token / 顶节版本漂移）能被抓住并点名，
// 不靠人眼比对两份文件。跑法：node scripts/changelog-check.mjs
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** 把 changelog 切成版本 → 正文（去掉标题行后 trim）。 */
export function splitSections(text) {
  const sections = new Map();
  let version;
  let body = [];
  const flush = () => {
    if (version !== undefined) sections.set(version, body.join("\n").trim());
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) {
      flush();
      const m = /(\d+)\.(\d+)\.(\d+)/.exec(line);
      version = m ? `${m[1]}.${m[2]}.${m[3]}` : undefined;
      body = [];
    } else if (version !== undefined) {
      body.push(line);
    }
  }
  flush();
  return sections;
}

/** C1 EN 每个版本 ZH 都要有同版本段，且正文非空。 */
export function checkVersionCoverage(en, zh) {
  const problems = [];
  for (const [version, body] of en) {
    if (!zh.has(version)) problems.push({ version, problem: "missing-in-zh" });
    else if (zh.get(version) === "") problems.push({ version, problem: "empty-in-zh" });
    if (body === "") problems.push({ version, problem: "empty-in-en" });
  }
  for (const version of zh.keys()) {
    if (!en.has(version)) problems.push({ version, problem: "missing-in-en" });
  }
  return problems;
}

/** C2 package.json.version 必须作为 EN 的版本标题出现（正文提及不算）。 */
export function checkPackageVersion(enText, pkgVersion) {
  return enText.split("\n").some((line) => {
    if (!line.startsWith("## ")) return false;
    const m = /^## \[?\d+\.\d+\.\d+\]?/.exec(line);
    return m !== null && line.includes(pkgVersion);
  });
}

/** 行内代码 token 集合。代码不翻译，逐字比对；不比普通数字。 */
function inlineTokens(text) {
  const tokens = new Set();
  const re = /`([^`]+)`/g;
  let match;
  while ((match = re.exec(text)) !== null) tokens.add(match[1]);
  return tokens;
}

/** C3 同版本 EN/ZH 行内代码集合双向相等。 */
export function checkTokenParity(en, zh) {
  const problems = [];
  for (const version of en.keys()) {
    if (!zh.has(version)) continue;
    const a = inlineTokens(en.get(version));
    const b = inlineTokens(zh.get(version));
    for (const token of a) {
      if (!b.has(token)) problems.push({ version, problem: `missing-in-zh:${token}` });
    }
    for (const token of b) {
      if (!a.has(token)) problems.push({ version, problem: `extra-in-zh:${token}` });
    }
  }
  return problems;
}

/** C4 章节标题必须是五个中文小节之一（新增/变更/修复/验证/兼容）。 */
const ZH_SECTIONS = ["新增", "变更", "修复", "验证", "兼容"];
export function findBadZhHeadings(zhText) {
  return zhText
    .split("\n")
    .filter((line) => line.startsWith("### ") && !ZH_SECTIONS.includes(line.slice(4).trim()));
}

/** Markdown 链接目标集合。链接文字可译，目标（URL / 路径）原样保留。 */
function linkTargets(text) {
  const targets = new Set();
  const re = /\]\(([^)]+)\)/g;
  let match;
  while ((match = re.exec(text)) !== null) targets.add(match[1]);
  return targets;
}

/** C4 两份文件的链接目标双向相等（含文件头——那段不在任何版本段里）。 */
export function checkLinkParity(enText, zhText) {
  const problems = [];
  const a = linkTargets(enText);
  const b = linkTargets(zhText);
  for (const target of a) {
    if (!b.has(target)) problems.push({ version: "-", problem: `missing-link-in-zh:${target}` });
  }
  for (const target of b) {
    if (!a.has(target)) problems.push({ version: "-", problem: `extra-link-in-zh:${target}` });
  }
  return problems;
}

/** 一次性跑完所有检查，返回问题清单（空 = 全绿）。 */
export function checkChangelogs({ enText, zhText, pkgVersion }) {
  const en = splitSections(enText);
  const zh = splitSections(zhText);
  const problems = [
    ...checkVersionCoverage(en, zh),
    ...checkTokenParity(en, zh),
    ...checkLinkParity(enText, zhText),
  ];
  if (!checkPackageVersion(enText, pkgVersion)) {
    problems.push({ version: pkgVersion, problem: "package-version-not-a-top-section" });
  }
  for (const heading of findBadZhHeadings(zhText)) {
    problems.push({ version: "-", problem: `bad-zh-heading:${heading}` });
  }
  return problems;
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFileSync(join(root, relative), "utf8");

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const pkg = JSON.parse(read("package.json"));
  const problems = checkChangelogs({
    enText: read("CHANGELOG.md"),
    zhText: read("CHANGELOG.zh-CN.md"),
    pkgVersion: pkg.version,
  });
  if (problems.length > 0) {
    console.error("更新日志一致性检查不通过：");
    for (const problem of problems) {
      console.error(`  - [${problem.version}] ${problem.problem}`);
    }
    process.exit(1);
  }
  console.log(
    `更新日志一致性检查通过（版本集合、正文非空、顶节版本、行内代码 token 与链接目标对齐）`,
  );
}
