#!/usr/bin/env node
// 变异登记表自检：快腿每条变异的锚点唯一、探针存在、能力完整。
// 放进 pnpm test 前置，锚点漂了当场红，不等变异门禁跑起来才发现。
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { problemsFor } = await import(join(root, "tests", "registry.mjs"));
const problems = problemsFor("fast");
if (problems.length) {
  console.error("变异登记表自检不通过（快腿）：");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log("变异登记表自检通过（快腿：锚点唯一、探针存在）");
