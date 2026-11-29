import type { Resume, Work } from "./schema";

/**
 * 简历修改操作：模型只能提出这些结构化操作，由代码确定性地应用到简历上，
 * 保证不会顺手改动其他内容。每个新增/改写的文本都必须附带 evidence（用户原话片段）。
 */
export type Op =
  | { op: "add_bullet"; work_id: string; section: string; text: string; evidence: string[] }
  | { op: "replace_bullet"; work_id: string; section: string; index: number; text: string; evidence: string[] }
  | { op: "remove_bullet"; work_id: string; section: string; index: number; reason: string }
  | {
      op: "add_work";
      work: {
        id: string; company: string; project: string; role?: string; start: string; end: string;
        stack?: string[]; intro?: string; sections: { title: string; bullets: string[] }[];
      };
      evidence: string[];
    }
  | { op: "update_work_meta"; work_id: string; fields: { project?: string; role?: string; start?: string; end?: string; stack?: string[] }; evidence: string[] }
  | { op: "add_skill"; category: string; text: string; evidence: string[] }
  | { op: "add_highlight"; value: string; label: string; evidence: string[] }
  | { op: "add_award"; text: string; evidence: string[] };

export class OpError extends Error {}

const findWork = (r: Resume, id: string): Work => {
  const w = r.work.find((x) => x.id === id);
  if (!w) throw new OpError(`不存在的经历：${id}`);
  return w;
};

const findSection = (w: Work, title: string, create: boolean) => {
  let s = w.sections.find((x) => x.title === title);
  if (!s) {
    if (!create) throw new OpError(`经历「${w.project}」下没有分组「${title}」`);
    s = { title, bullets: [] };
    w.sections.push(s);
  }
  return s;
};

/** 把一组操作应用到简历副本上；新文本的来源记为 sourceId */
export function applyOps(resume: Resume, ops: Op[], sourceId: string): Resume {
  const r: Resume = structuredClone(resume);
  const src = [sourceId];
  // 删除按索引从大到小执行，避免索引错位
  const order = ops
    .map((o, i) => ({ o, i }))
    .sort((a, b) => (a.o.op === "remove_bullet" && b.o.op === "remove_bullet" ? b.o.index - a.o.index : 0));

  for (const { o } of order) {
    switch (o.op) {
      case "add_bullet":
        findSection(findWork(r, o.work_id), o.section, true).bullets.push({ text: o.text, sources: src });
        break;
      case "replace_bullet": {
        const s = findSection(findWork(r, o.work_id), o.section, false);
        const old = s.bullets[o.index];
        if (!old) throw new OpError(`「${o.section}」第 ${o.index + 1} 条不存在`);
        s.bullets[o.index] = { text: o.text, sources: [...new Set([...old.sources, sourceId])] };
        break;
      }
      case "remove_bullet": {
        const s = findSection(findWork(r, o.work_id), o.section, false);
        if (!s.bullets[o.index]) throw new OpError(`「${o.section}」第 ${o.index + 1} 条不存在`);
        s.bullets.splice(o.index, 1);
        break;
      }
      case "add_work": {
        if (r.work.some((w) => w.id === o.work.id)) throw new OpError(`经历 id 已存在：${o.work.id}`);
        r.work.unshift({
          id: o.work.id,
          company: o.work.company,
          project: o.work.project,
          role: o.work.role,
          start: o.work.start,
          end: o.work.end,
          stack: o.work.stack ?? [],
          intro: o.work.intro ? { text: o.work.intro, sources: src } : undefined,
          sections: o.work.sections.map((s) => ({ title: s.title, bullets: s.bullets.map((t) => ({ text: t, sources: src })) })),
        });
        break;
      }
      case "update_work_meta":
        Object.assign(findWork(r, o.work_id), Object.fromEntries(Object.entries(o.fields).filter(([, v]) => v !== undefined)));
        break;
      case "add_skill": {
        let g = r.skills.find((x) => x.category === o.category);
        if (!g) r.skills.push((g = { category: o.category, items: [] }));
        g.items.push({ text: o.text, sources: src });
        break;
      }
      case "add_highlight":
        r.basics.highlights.push({ value: o.value, label: o.label, sources: src });
        break;
      case "add_award":
        r.awards.push({ text: o.text, sources: src });
        break;
      default:
        throw new OpError(`未知操作：${(o as { op: string }).op}`);
    }
  }
  return r;
}

/** 操作新增/改写的全部可见文本（用于事实核对） */
export function opTexts(o: Op): string[] {
  switch (o.op) {
    case "add_bullet":
    case "replace_bullet":
    case "add_skill":
    case "add_award":
      return [o.text];
    case "remove_bullet":
      return [];
    case "add_highlight":
      return [o.value, o.label];
    case "update_work_meta":
      return [o.fields.project, o.fields.role, o.fields.start, o.fields.end, ...(o.fields.stack ?? [])].filter((x): x is string => !!x);
    case "add_work":
      return [
        o.work.company, o.work.project, o.work.role ?? "", o.work.start, o.work.end, ...(o.work.stack ?? []), o.work.intro ?? "",
        ...o.work.sections.flatMap((s) => [s.title, ...s.bullets]),
      ].filter(Boolean);
  }
}

/** 一句话描述操作（给确认界面用） */
export function describeOp(o: Op, r: Resume): string {
  const wName = (id: string) => r.work.find((w) => w.id === id)?.project ?? id;
  switch (o.op) {
    case "add_bullet": return `在「${wName(o.work_id)} › ${o.section}」新增一条`;
    case "replace_bullet": return `改写「${wName(o.work_id)} › ${o.section}」第 ${o.index + 1} 条`;
    case "remove_bullet": return `删除「${wName(o.work_id)} › ${o.section}」第 ${o.index + 1} 条`;
    case "add_work": return `新增经历「${o.work.project}」`;
    case "update_work_meta": return `修改「${wName(o.work_id)}」的基本信息`;
    case "add_skill": return `在技能「${o.category}」新增一条`;
    case "add_highlight": return `新增首屏亮点数据`;
    case "add_award": return `新增荣誉`;
  }
}
