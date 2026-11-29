import type { Resume } from "./schema";
import { opTexts, type Op } from "./ops";

/**
 * 确定性事实核对（不依赖模型）：
 *  - 新文本里的每个数字，必须在依据文本中出现过
 *  - 每个英文/技术名词（vsomeip、P99、SQLite-VSS…），必须在依据文本中出现过
 *  - 角色动词不能拔高：依据里没说“主导/牵头”，就不能写“主导”；没说“独立”就不能写“独立”
 *  - evidence 引用的原话必须逐字存在
 *  - 不允许残留【待补充】占位符
 * 依据文本 = 本次对话中用户的原话 +（改写时）原条目 + 目标经历已有内容。
 */

export type Issue = { op: number; level: "error" | "warn"; message: string };

export function normalize(s: string): string {
  return s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
}

const CN_DIGIT: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

/** 抽取数字（含简单中文数字“三种”“十二个”），统一成字符串集合 */
export function extractNumbers(s: string): string[] {
  const n = s.normalize("NFKC");
  const out = (n.match(/\d+(?:\.\d+)?/g) ?? []).map((x) => String(Number(x)));
  for (const m of n.matchAll(/([一二两三四五六七八九]?)(十?)([一二三四五六七八九]?)(?=[个种类项条次倍名位人年月天周台辆款套])/g)) {
    const [, a, ten, b] = m;
    if (!a && !ten && !b) continue;
    const v = ten ? (a ? CN_DIGIT[a] : 1) * 10 + (b ? CN_DIGIT[b] : 0) : CN_DIGIT[a || b];
    if (v !== undefined) out.push(String(v));
  }
  return out;
}

/** 抽取英文/技术词：字母开头，允许数字和 + # . / - _ */
export function extractTerms(s: string): string[] {
  const n = s.normalize("NFKC").toLowerCase();
  return [...new Set((n.match(/[a-z][a-z0-9+#]*(?:[./_-][a-z0-9+#]+)*/g) ?? []).filter((t) => t.length >= 2))];
}

const LEAD = ["主导", "牵头", "带领", "领导", "负责人", "从0到1", "从零到一"];
const OWN = ["负责", "独立", ...LEAD];
const BRAG = ["业界领先", "行业领先", "国内首创", "首创", "首个", "第一个", "顶尖", "极致", "大幅"];

/** roleCorpus：角色动词的依据（默认同 corpus）。新增内容的角色只能来自用户本次原话，不能借用该经历已有的措辞 */
function checkText(text: string, corpus: string, op: number, issues: Issue[], roleCorpus = corpus) {
  const nText = normalize(text);
  const nCorpus = normalize(corpus);
  const nRole = normalize(roleCorpus);

  if (text.includes("【待补充")) issues.push({ op, level: "error", message: `仍有待补充的占位符：${text.match(/【待补充[^】]*】/)?.[0]}` });

  const corpusNums = new Set(extractNumbers(corpus));
  for (const num of new Set(extractNumbers(text)))
    if (!corpusNums.has(num)) issues.push({ op, level: "error", message: `数字「${num}」在你的原话中找不到` });

  for (const term of extractTerms(text))
    if (!nCorpus.includes(term)) issues.push({ op, level: "error", message: `名词「${term}」在你的原话中找不到` });

  const has = (words: string[], s: string) => words.some((w) => s.includes(normalize(w)));
  if (has(LEAD, nText) && !has(LEAD, nRole))
    issues.push({ op, level: "error", message: "写了“主导/牵头”等，但你的原话中没有这样描述自己的角色" });
  else if (nText.includes("独立") && !nRole.includes("独立"))
    issues.push({ op, level: "error", message: "写了“独立”，但你的原话中没有提到独立完成" });
  else if (nText.includes("负责") && !has(OWN, nRole))
    issues.push({ op, level: "error", message: "写了“负责”，但你的原话中没有提到由你负责" });

  for (const w of BRAG)
    if (nText.includes(normalize(w)) && !nCorpus.includes(normalize(w)))
      issues.push({ op, level: "warn", message: `「${w}」属于评价性措辞，你的原话中没有，建议删除` });
}

/** 某个操作可以引用的依据文本 */
function corpusFor(o: Op, userText: string, r: Resume): string {
  const workText = (id: string) => {
    const w = r.work.find((x) => x.id === id);
    if (!w) return "";
    return [w.project, w.role, w.intro?.text, ...w.stack, ...w.sections.flatMap((s) => [s.title, ...s.bullets.map((b) => b.text)])].join("\n");
  };
  switch (o.op) {
    case "add_bullet":
    case "replace_bullet":
    case "update_work_meta":
      return `${userText}\n${workText(o.work_id)}`;
    case "add_skill":
      return `${userText}\n${r.skills.flatMap((g) => g.items.map((b) => b.text)).join("\n")}`;
    case "add_highlight":
      // 亮点数据通常是对已有事实的提炼，允许引用整份简历
      return `${userText}\n${JSON.stringify(r)}`;
    default:
      return userText;
  }
}

export function checkOps(ops: Op[], userText: string, resume: Resume): Issue[] {
  const issues: Issue[] = [];
  const nUser = normalize(userText);
  ops.forEach((o, i) => {
    if (o.op === "remove_bullet") {
      issues.push({ op: i, level: "warn", message: `将删除一条已有内容（理由：${o.reason || "未说明"}），请确认` });
      return;
    }
    const corpus = corpusFor(o, userText, resume);
    const nCorpus = normalize(corpus);
    if (!o.evidence?.length) issues.push({ op: i, level: "error", message: "缺少原话依据（evidence）" });
    for (const ev of o.evidence ?? []) {
      const n = normalize(ev);
      if (n && !nCorpus.includes(n)) issues.push({ op: i, level: "error", message: `引用的原话不存在：「${ev.slice(0, 40)}」` });
    }
    // 至少要有一条依据来自用户本次的原话（改写已有条目除外）
    if (o.op !== "replace_bullet" && o.op !== "add_highlight" && !(o.evidence ?? []).some((ev) => normalize(ev) && nUser.includes(normalize(ev))))
      issues.push({ op: i, level: "error", message: "依据没有来自你本次提供的原话" });
    const oldText = o.op === "replace_bullet"
      ? resume.work.find((w) => w.id === o.work_id)?.sections.find((x) => x.title === o.section)?.bullets[o.index]?.text ?? ""
      : "";
    const roleCorpus = `${userText}\n${oldText}`;
    for (const t of opTexts(o)) if (t !== "present") checkText(t, corpus, i, issues, roleCorpus);
  });
  return issues;
}

export const hasBlocking = (issues: Issue[]) => issues.some((i) => i.level === "error");

/**
 * 上传文档场景：整份简历与原文逐条核对。
 * 除数字/名词/角色检查外，每条经历和技能都应能在原文中逐字找到（措辞不同给出提醒）。
 */
export function checkResumeAgainst(r: Resume, docText: string): Issue[] {
  const issues: Issue[] = [];
  const nDoc = normalize(docText);
  const at = (where: string, text: string, verbatim = false) => {
    if (!text || text === "present") return;
    const local: Issue[] = [];
    checkText(text, docText, -1, local);
    for (const i of local) issues.push({ ...i, message: `${where}：${i.message}` });
    if (verbatim && !nDoc.includes(normalize(text)))
      issues.push({ op: -1, level: "warn", message: `${where}：措辞与原文不完全一致「${text.slice(0, 30)}…」` });
  };
  at("姓名", r.basics.name);
  at("职位", r.basics.title);
  r.basics.highlights.forEach((h, i) => { at(`亮点${i + 1}`, h.value); at(`亮点${i + 1}说明`, h.label); });
  r.education.forEach((e) => [e.school, e.college ?? "", e.degree, e.major, e.start, e.end].forEach((t) => at(`教育「${e.school}」`, t)));
  r.skills.forEach((g) => g.items.forEach((b) => at(`技能「${g.category}」`, b.text, true)));
  r.work.forEach((w) => {
    const where = `经历「${w.project}」`;
    [w.company, w.project, w.role ?? "", w.start, w.end, ...w.stack].forEach((t) => at(where, t));
    if (w.intro) at(where, w.intro.text, true);
    w.sections.forEach((s) => s.bullets.forEach((b) => at(where, b.text, true)));
  });
  r.architecture?.nodes.forEach((n) => { at(`架构图「${n.label}」`, n.label); at(`架构图「${n.label}」`, n.sub ?? ""); });
  r.awards.forEach((b) => at("荣誉", b.text, true));
  r.summary.forEach((b) => at("个人总结", b.text, true));
  return issues;
}
