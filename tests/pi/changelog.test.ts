// 更新日志本地化面（pi）：语言判定 · 中文段解析 · 只替换本包段 · 缓存与重试 · transformer 守卫。
// 探针直接打产物（packages/entry/dist）——仓规：验的是发布物形态。
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  OWN_PACKAGE_NAME,
  changelogTransformer,
  findPackageRoot,
  localizeChangelogMarkdown,
  makeZhReader,
  parseZhSections,
  readOwnZhChangelog,
  resolveLang,
} from "../../packages/entry/dist/index.js";

const savedLang = process.env.PI_PTC_LANG;
afterEach(() => {
  if (savedLang === undefined) delete process.env.PI_PTC_LANG;
  else process.env.PI_PTC_LANG = savedLang;
});

const ZH_TEXT = `# 变更记录

## [7.15.1] - 2026-11-15

### 修复

- **官方 OCR 不再把没识别出来当成功。** 端点有时回 HTTP 200 却一个字都没认出来。

## [7.15.0] - 2026-11-15

### 新增

- **整层测试重建了。** 探针按面分组。
`;

const EN_MARKDOWN = `# Changelog

## pi-ptc-subagents [7.15.1] - 2026-11-15

### Fixed

- **The official OCR tool no longer reports "nothing was recognised" as a success.**
  The official endpoint sometimes answers HTTP 200 while recognising no text at all.

## other-package [7.15.1] - 2026-10-01

### Fixed

- **Some other package change.** Nothing to do with us.
`;

it("语言判定：显式开关最高，其余值忽略", () => {
  expect(resolveLang({ PI_PTC_LANG: "zh" }, "en-US")).toBe("zh");
  expect(resolveLang({ PI_PTC_LANG: "ZH-Hans" }, "en-US")).toBe("zh");
  expect(resolveLang({ PI_PTC_LANG: "en" }, "zh-CN")).toBe("en");
  // 不认识的显式值当没写 ⇒ 落到后面的判定
  expect(resolveLang({ PI_PTC_LANG: "fr" }, "zh-CN")).toBe("zh");
  expect(resolveLang({ PI_PTC_LANG: "  " }, "zh-CN")).toBe("zh");
});

it("语言判定：LC_ALL > LC_MESSAGES > LANG，空值与 POSIX/C 跳过", () => {
  expect(resolveLang({ LC_ALL: "zh_CN.UTF-8" }, "en-US")).toBe("zh");
  expect(resolveLang({ LC_MESSAGES: "zh_TW.UTF-8" }, "en-US")).toBe("zh");
  expect(resolveLang({ LANG: "zh-HK" }, "en-US")).toBe("zh");
  // LC_ALL 说了算
  expect(resolveLang({ LC_ALL: "en_US.UTF-8", LANG: "zh_CN.UTF-8" }, "en-US")).toBe("en");
  // 空值与 POSIX/C 表示「没意见」，不能盖住后面的
  expect(resolveLang({ LC_ALL: "", LC_MESSAGES: "C", LANG: "zh_CN.UTF-8" }, "en-US")).toBe("zh");
  expect(resolveLang({ LANG: "POSIX" }, "en-US")).toBe("en");
  expect(resolveLang({ LANG: "C.UTF-8" }, "zh-CN")).toBe("zh");
});

it("语言判定：Intl 抛错不往外抛，回退 en", () => {
  const original = Intl.DateTimeFormat;
  try {
    (Intl as { DateTimeFormat: unknown }).DateTimeFormat = () => {
      throw new Error("no intl here");
    };
    expect(resolveLang({}, undefined)).toBe("en");
  } finally {
    (Intl as { DateTimeFormat: unknown }).DateTimeFormat = original;
  }
});

it("中文段解析：三种标题形态都认，正文去掉标题行", () => {
  const map = parseZhSections(ZH_TEXT);
  expect(map.get("7.15.1")).toContain("### 修复");
  expect(map.get("7.15.1")).toContain("官方 OCR 不再把没识别出来当成功");
  expect(map.get("7.15.0")).toContain("### 新增");
  const forms = parseZhSections(
    [
      "## Unreleased",
      "- 未发布",
      "## [7.1.0] - x",
      "## 7.2.0 - y",
      "## pi-ptc-subagents [7.3.0] - z",
      "正文",
    ].join("\n"),
  );
  expect([...forms.keys()].sort(), "没有版本号的段不能进映射").toEqual(["7.1.0", "7.2.0", "7.3.0"]);
});

it("替换只动本包段：保留标题行与日期，其他包段一字不动", () => {
  const zhMap = parseZhSections(ZH_TEXT);
  const out = localizeChangelogMarkdown(EN_MARKDOWN, zhMap, "pi-ptc-subagents");
  // 标题行（包名/版本/日期）逐字保留
  expect(out.includes("## pi-ptc-subagents [7.15.1] - 2026-11-15")).toBe(true);
  // 本包正文换成中文
  expect(out).toContain("官方 OCR 不再把没识别出来当成功");
  expect(out.includes("The official endpoint sometimes answers HTTP 200")).toBe(false);
  // 其他包的段原样
  expect(out.includes("## other-package [7.15.1] - 2026-10-01")).toBe(true);
  expect(out.includes("**Some other package change.** Nothing to do with us.")).toBe(true);
});

it("中文缺版本（或正文为空）⇒ 原样留英文", () => {
  const zhMap = parseZhSections(ZH_TEXT);
  const missing = localizeChangelogMarkdown(EN_MARKDOWN, zhMap, "pi-ptc-subagents-typo");
  expect(missing, "本包名不匹配 ⇒ 什么都不改").toBe(EN_MARKDOWN);
  const empty = new Map([["7.15.1", ""]]);
  expect(localizeChangelogMarkdown(EN_MARKDOWN, empty, "pi-ptc-subagents")).toBe(EN_MARKDOWN);
});

it("缓存：读成功才缓存，读失败返回空表且下次能重试", () => {
  let calls = 0;
  let fail = true;
  const reader = makeZhReader(() => {
    calls++;
    if (fail) throw new Error("not there yet");
    return ZH_TEXT;
  });
  expect(reader().size, "读失败返回空表").toBe(0);
  fail = false;
  expect(reader().get("7.15.1"), "文件恢复后下一次要能读到").toContain("### 修复");
  expect(calls).toBe(2);
  reader();
  expect(calls, "成功的结果进缓存，不再读盘").toBe(2);
});

it("缓存：读到空正文不算成功，不写缓存，下次能重试", () => {
  let calls = 0;
  let empty = true;
  const reader = makeZhReader(() => {
    calls++;
    // 第一次读到 0 字节/纯空白：返回空表，但不许写缓存
    if (empty) return "   \n\t ";
    return ZH_TEXT;
  });
  expect(reader().size, "空正文回退空表（留英文）").toBe(0);
  empty = false;
  expect(reader().get("7.15.1"), "文件恢复后下一次要能读到").toContain("### 修复");
  expect(calls, "空正文那次没被缓存住 ⇒ 读了两次").toBe(2);
  reader();
  expect(calls, "成功的结果进缓存，不再读盘").toBe(2);
});

it("找不到包根时抛错且不缓存空表（包根恢复后下一次能重试）", () => {
  // 找不到包根 ⇒ 抛错；返回空串会被 makeZhReader 当成「读成功」缓存成空表，之后不再重试
  expect(() => readOwnZhChangelog("file:///nonexistent/pkg/dist/index.js")).toThrow();
  // makeZhReader 接住抛错：本次回退空表（留英文），但不写缓存——包根恢复后下一次能读到
  let attempts = 0;
  let broken = true;
  const reader = makeZhReader(() => {
    attempts++;
    if (broken) throw new Error("找不到包根");
    return ZH_TEXT;
  });
  expect(reader().size, "读失败回退空表").toBe(0);
  broken = false;
  expect(reader().get("7.15.1"), "包根恢复后下一次要能重试").toContain("### 修复");
  expect(attempts, "失败不该被缓存住").toBe(2);
});

it("transformer：非 changelog 面原样返回；英文 locale 逐字节不变", () => {
  process.env.PI_PTC_LANG = "en";
  expect(changelogTransformer(EN_MARKDOWN, { messageType: "user" })).toBe(EN_MARKDOWN);
  expect(changelogTransformer(EN_MARKDOWN, { messageType: "changelog" })).toBe(EN_MARKDOWN);
  expect(changelogTransformer(EN_MARKDOWN)).toBe(EN_MARKDOWN);
});

it("transformer：中文 locale 下只换本包段", () => {
  process.env.PI_PTC_LANG = "zh";
  const out = changelogTransformer(EN_MARKDOWN, { messageType: "changelog" });
  expect(out.includes("## pi-ptc-subagents [7.15.1] - 2026-11-15")).toBe(true);
  expect(out.includes("## other-package [7.15.1] - 2026-10-01")).toBe(true);
  expect(out.includes("**Some other package change.** Nothing to do with us.")).toBe(true);
  // 真的换成了仓库里那份中文正文
  const zh = readFileSync(new URL("../../CHANGELOG.zh-CN.md", import.meta.url), "utf8");
  expect(out).toContain(parseZhSections(zh).get("7.15.1")!.split("\n")[2]!);
});

it("entry 接线：transformer 挂到 changelog 面，其它面原样", async () => {
  const { default: entryDefault } = await import("../../packages/entry/dist/index.js");
  // 旧 pi 忽略 options ⇒ 回调自己看 messageType；这里钉住「挂上了」与「只挂 changelog 面」。
  const calls: Array<{
    transformer: (markdown: string, ctx?: { messageType?: string }) => string;
    options: unknown;
  }> = [];
  const noop = (): void => {};
  const fakePi = {
    on: noop,
    registerTool: noop,
    registerCommand: noop,
    registerMarkdownTransformer: (
      transformer: (markdown: string, ctx?: { messageType?: string }) => string,
      options: unknown,
    ) => calls.push({ transformer, options }),
    getActiveTools: () => [],
    setActiveTools: noop,
    getAllTools: () => [],
    sendMessage: noop,
  };
  entryDefault(fakePi as never);
  expect(calls.length, "entry 没把 transformer 挂到 pi").toBe(1);
  expect(calls[0]!.options, "只该挂 changelog 面").toEqual({ messageTypes: ["changelog"] });
  process.env.PI_PTC_LANG = "zh";
  const transform = calls[0]!.transformer;
  expect(transform(EN_MARKDOWN, { messageType: "changelog" })).toContain(
    "官方 DeepSeek OCR 工具不再把",
  );
  expect(transform(EN_MARKDOWN, { messageType: "user" }), "别的面原样").toBe(EN_MARKDOWN);
});

it("一致性检查脚本：坏夹具能报红并点名", async () => {
  const mod = (await import("../../scripts/changelog-check.mjs")) as {
    checkChangelogs: (input: {
      enText: string;
      zhText: string;
      pkgVersion: string;
    }) => { version: string; problem: string }[];
  };
  const enText =
    "# Changelog\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- 用了 `foo` 与 [链接](https://example.com/a)\n";
  const good = mod.checkChangelogs({
    enText,
    zhText:
      "# 变更记录\n\n## [1.0.0] - 2026-01-01\n\n### 新增\n\n- 用了 `foo` 与 [链接](https://example.com/a)\n",
    pkgVersion: "1.0.0",
  });
  expect(good, "好夹具不许报错").toEqual([]);
  // 中文缺一段
  const missing = mod.checkChangelogs({
    enText,
    zhText: "# 变更记录\n\n## [0.9.0] - 2025-12-31\n\n### 新增\n\n- 别的\n",
    pkgVersion: "1.0.0",
  });
  expect(missing.some((p) => p.problem === "missing-in-zh")).toBe(true);
  // 行内代码 token 不一致
  const token = mod.checkChangelogs({
    enText,
    zhText: "# 变更记录\n\n## [1.0.0] - 2026-01-01\n\n### 新增\n\n- 用了 `bar`\n",
    pkgVersion: "1.0.0",
  });
  expect(token.some((p) => p.problem === "missing-in-zh:foo")).toBe(true);
  // 顶节版本漂移
  const drift = mod.checkChangelogs({
    enText,
    zhText: enText.replace("### Added", "### 新增"),
    pkgVersion: "9.9.9",
  });
  expect(drift.some((p) => p.problem === "package-version-not-a-top-section")).toBe(true);
  // 链接目标漂移（中文站的链接也算漂移——URL 原样保留）
  const link = mod.checkChangelogs({
    enText,
    zhText: enText.replace("https://example.com/a", "https://example.com/zh/a"),
    pkgVersion: "1.0.0",
  });
  expect(link.some((p) => p.problem.startsWith("missing-link-in-zh:"))).toBe(true);
  expect(
    link.find((p) => p.problem.startsWith("missing-link-in-zh:"))!.version,
    "链接漂移的版本列写 -",
  ).toBe("-");
  // 空正文：中文段、英文段两个方向各自点名
  const emptyZh = mod.checkChangelogs({
    enText,
    zhText: "# 变更记录\n\n## [1.0.0] - 2026-01-01\n",
    pkgVersion: "1.0.0",
  });
  expect(
    emptyZh.some((p) => p.problem === "empty-in-zh"),
    "中文段正文为空",
  ).toBe(true);
  expect(emptyZh.find((p) => p.problem === "empty-in-zh")!.version).toBe("1.0.0");
  const emptyEn = mod.checkChangelogs({
    enText: "# Changelog\n\n## [1.0.0] - 2026-01-01\n",
    zhText: "# 变更记录\n\n## [1.0.0] - 2026-01-01\n\n### 新增\n\n- 有正文\n",
    pkgVersion: "1.0.0",
  });
  expect(
    emptyEn.some((p) => p.problem === "empty-in-en"),
    "英文段正文为空",
  ).toBe(true);
  // 反方向：中文多出来的链接
  const extraLink = mod.checkChangelogs({
    enText,
    zhText: `${enText.replace("### Added", "### 新增")}\n[额外](https://example.com/b)\n`,
    pkgVersion: "1.0.0",
  });
  expect(extraLink.some((p) => p.problem === "extra-link-in-zh:https://example.com/b")).toBe(true);
  expect(
    extraLink.find((p) => p.problem.startsWith("extra-link-in-zh:"))!.version,
    "链接漂移的版本列写 -",
  ).toBe("-");
  // 非中文小节标题
  const badHeading = mod.checkChangelogs({
    enText,
    zhText: enText.replace("### Added", "### 乱七八糟"),
    pkgVersion: "1.0.0",
  });
  expect(badHeading.some((p) => p.problem === "bad-zh-heading:### 乱七八糟")).toBe(true);
  expect(badHeading.find((p) => p.problem.startsWith("bad-zh-heading:"))!.version).toBe("-");
});

it("一致性检查脚本 CLI：坏输入退出码 1 并点名，干净输入退出码 0", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ptc-changelog-cli-")));
  mkdirSync(join(dir, "scripts"), { recursive: true });
  copyFileSync(
    new URL("../../scripts/changelog-check.mjs", import.meta.url),
    join(dir, "scripts", "changelog-check.mjs"),
  );
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: "1.0.0" }), "utf8");
  writeFileSync(
    join(dir, "CHANGELOG.md"),
    "# Changelog\n\n## [1.0.0] - 2026-01-01\n\n### Added\n\n- 用了 `foo`\n",
    "utf8",
  );
  const goodZh = "# 变更记录\n\n## [1.0.0] - 2026-01-01\n\n### 新增\n\n- 用了 `foo`\n";
  writeFileSync(join(dir, "CHANGELOG.zh-CN.md"), goodZh, "utf8");
  const script = join(dir, "scripts", "changelog-check.mjs");
  const good = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(good.status, good.stderr).toBe(0);
  expect(good.stdout).toContain("更新日志一致性检查通过");
  // 只差一项：缺 foo token（bad 分支能测出「只要有问题就退 1」）
  writeFileSync(join(dir, "CHANGELOG.zh-CN.md"), goodZh.replace("`foo`", "它"), "utf8");
  const bad = spawnSync(process.execPath, [script], { encoding: "utf8" });
  expect(bad.status, "坏输入的退出码必须是 1").toBe(1);
  expect(bad.stderr).toContain("更新日志一致性检查不通过");
  expect(bad.stderr).toContain("missing-in-zh:foo");
});

it("包名与 package.json 一致；包根在三种形态下都找得到", () => {
  const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
  expect(OWN_PACKAGE_NAME, "包名变了但面板前缀没跟上 ⇒ 自己的段永远不会被换").toBe(pkg.name);
  const root = findPackageRoot();
  expect(root, "认不出包根 ⇒ 读不到中文更新日志").toBeDefined();
  expect(
    readFileSync(new URL("../../CHANGELOG.zh-CN.md", import.meta.url), "utf8").length,
  ).toBeGreaterThan(0);
});
