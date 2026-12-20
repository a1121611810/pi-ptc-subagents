// 更新说明按会话语言显示。
//
// 三件事：判语言、把中文文件切成版本段、把 pi 面板里属于我们的那一段换成中文正文。
// 不 import pi 的内部模块——pi 重排 dist 时会让扩展加载即抛，一个显示功能不该拖垮派发。
// 中文文件读一次并缓存（成功的才缓存）：transformer 会在流式渲染、改宽度、恢复会话时反复跑。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** 更新说明用的语言。繁体 zh* 也落简体中文，仓库里只有这一份中文。 */
export type ChangelogLang = "zh" | "en";

/** 本扩展在 pi 面板里的包名前缀。与 package.json 的 name 由测试钉死，改名时不会静默失配。 */
export const OWN_PACKAGE_NAME = "pi-ptc-subagents";

/** 包根候选：发布形态 <pkg>/dist/index.js、开发形态 packages/entry/src/changelog.ts、构建中间形态 packages/entry/dist/index.js。 */
const PACKAGE_ROOT_CANDIDATES = ["..", "../../.."] as const;

/** 标题里的版本号。pi 的面板标题是 `## pi-ptc-subagents [x.y.z] - date`，不能锚定行首。 */
function versionOf(heading: string): string | undefined {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(heading);
  return m ? `${m[1]}.${m[2]}.${m[3]}` : undefined;
}

/**
 * 语言判定。显式开关优先；否则按 env 顺序找第一个真正命名了 locale 的值；
 * POSIX/C 语系表示「没意见」，不能盖住后面的 LANG。最后才是宿主 Intl。
 * `intlLocale` 可注入：测试环境把 LC_ALL/LANG 钉成 C.UTF-8，不注入就测不到分支。
 */
export function resolveLang(
  env: NodeJS.ProcessEnv = process.env,
  intlLocale?: string,
): ChangelogLang {
  const explicit = (env.PI_PTC_LANG ?? "").trim().toLowerCase();
  if (explicit.startsWith("zh")) return "zh";
  if (explicit.startsWith("en")) return "en";
  for (const key of ["LC_ALL", "LC_MESSAGES", "LANG"] as const) {
    const raw = (env[key] ?? "").trim().toLowerCase();
    if (!raw || /^(?:c|posix)(?:\.utf-?8)?$/.test(raw)) continue;
    return raw.startsWith("zh") ? "zh" : "en";
  }
  let locale = intlLocale;
  if (locale === undefined) {
    try {
      locale = new Intl.DateTimeFormat().resolvedOptions().locale;
    } catch {
      locale = undefined;
    }
  }
  return locale?.toLowerCase().startsWith("zh") ? "zh" : "en";
}

/** 中文 changelog 的版本段。三种标题形态都认：`## [x.y.z]`、`## x.y.z - date`、面板形态。 */
export function parseZhSections(text: string): Map<string, string> {
  const sections = new Map<string, string>();
  let version: string | undefined;
  let body: string[] = [];
  const flush = (): void => {
    if (version !== undefined) sections.set(version, body.join("\n").trim());
  };
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) {
      flush();
      version = versionOf(line);
      body = [];
    } else if (version !== undefined) {
      body.push(line);
    }
  }
  flush();
  return sections;
}

/**
 * 只替换自己的段。面板把所有扩展的段拼成一块，别的扩展原样；标题行保留 pi 原文，
 * 版本/日期永远和 pi 校验过的一致。中文缺版本 ⇒ 原样留英文，不抛。
 */
export function localizeChangelogMarkdown(
  markdown: string,
  zhMap: Map<string, string>,
  ownPrefix: string = OWN_PACKAGE_NAME,
): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!lines[i]!.startsWith("## ")) {
      out.push(lines[i]!);
      i++;
      continue;
    }
    const start = i;
    i++;
    while (i < lines.length && !lines[i]!.startsWith("## ")) i++;
    const title = lines[start]!;
    if (title.startsWith(`## ${ownPrefix} `)) {
      const version = versionOf(title);
      const zh = version !== undefined ? zhMap.get(version) : undefined;
      if (zh !== undefined && zh !== "") {
        out.push(title, "", zh, "");
        continue;
      }
    }
    out.push(...lines.slice(start, i));
  }
  return out.join("\n");
}

/**
 * 读中文 changelog 的缓存工厂。读盘失败或读到空正文时降级留英文，但都不写缓存——
 * 文件晚一点就位、权限临时不对、或文件当时还是空的时候，下一次调用要能重试；
 * 缓存的只是「真读到了内容」的成功结果。
 */
export function makeZhReader(read: () => string): () => Map<string, string> {
  let cache: Map<string, string> | undefined;
  return () => {
    if (cache !== undefined) return cache;
    let text: string;
    try {
      text = read();
    } catch {
      return new Map();
    }
    // 读到的东西里没有一段带正文（空文件、纯空白、解析不出任何版本段）⇒ 不算「读成功」，
    // 不写缓存：这种空表一旦被缓存住，文件随后恢复也读不到（中文面板永远回不来）。
    // 本次回退英文，下一次调用重新读。
    const sections = parseZhSections(text);
    const usable = [...sections.values()].some((body) => body.trim() !== "");
    if (!usable) return new Map();
    cache = sections;
    return cache;
  };
}

/** 已装包的 package.json（认得出来才算候选包根）。 */
export interface PackageManifest {
  name?: string;
  version?: string;
  repository?: string | { url?: string };
}

export function readPackageManifest(dir: string): PackageManifest | undefined {
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as PackageManifest;
  } catch {
    return undefined;
  }
}

/**
 * 包根定位：候选 `../` 与 `../../..`，认 package.json 的 name === 本包名。
 * 三种形态都落同一个包根（发布 <pkg>/、开发仓库根、构建中间 packages/entry/dist → 仓库根）。
 */
export function findPackageRoot(bundleUrl: string = import.meta.url): string | undefined {
  for (const relative of PACKAGE_ROOT_CANDIDATES) {
    try {
      const dir = fileURLToPath(new URL(`${relative}/`, bundleUrl)).replace(/[\\/]+$/, "");
      if (readPackageManifest(dir)?.name === OWN_PACKAGE_NAME) return dir;
    } catch {
      // 下一个候选
    }
  }
  return undefined;
}

/**
 * 本包的中文更新日志正文。
 * 找不到包根就抛错——返回空串会被 makeZhReader 当成「读成功」缓存成空表，
 * 目录恢复后也不再重试（失败不写缓存这条性质就破了）。
 * 抛错由 makeZhReader 接住：本次回退英文，下一次重新找。
 */
export function readOwnZhChangelog(bundleUrl: string = import.meta.url): string {
  const root = findPackageRoot(bundleUrl);
  if (!root) {
    throw new Error(`pi-ptc-subagents 包根未找到，读不到 CHANGELOG.zh-CN.md（${bundleUrl}）`);
  }
  return readFileSync(join(root, "CHANGELOG.zh-CN.md"), "utf8");
}

const zhSections = makeZhReader(readOwnZhChangelog);

/** 传给 pi 的 transformer。旧 pi 忽略 messageTypes，所以守卫放在第一行。 */
export function changelogTransformer(markdown: string, ctx?: { messageType?: string }): string {
  if (ctx?.messageType !== "changelog") return markdown;
  if (resolveLang() !== "zh") return markdown;
  return localizeChangelogMarkdown(markdown, zhSections(), OWN_PACKAGE_NAME);
}
