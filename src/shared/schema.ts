import { z } from "zod";

/**
 * 简历数据结构。
 * 核心约定：每一条可见内容（Bullet）都必须带 sources，指向 `sources` 表里的一条事实来源
 * （上传的原始文档 / 你的工作日志原话 / 你手动编辑）。没有来源的内容不允许发布。
 */

export const SourceRef = z.string().min(1);

export const Bullet = z.object({
  text: z.string().min(1),
  sources: z.array(SourceRef).min(1, "每条内容必须至少有一个来源"),
});
export type Bullet = z.infer<typeof Bullet>;

/** YYYY-MM 或 present */
const YM = z.string().regex(/^(\d{4}-\d{2}|present)$/, "日期格式应为 YYYY-MM 或 present");

export const Highlight = z.object({
  value: z.string(),
  label: z.string(),
  sources: z.array(SourceRef).min(1),
});

export const Education = z.object({
  school: z.string(),
  college: z.string().optional(),
  degree: z.string(),
  major: z.string(),
  start: YM,
  end: YM,
  sources: z.array(SourceRef).min(1),
});

export const SkillGroup = z.object({
  category: z.string(),
  items: z.array(Bullet),
});

export const WorkSection = z.object({
  title: z.string(),
  bullets: z.array(Bullet),
});

export const Work = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/, "id 只能用小写字母、数字和 -"),
  company: z.string(),
  project: z.string(),
  role: z.string().optional(),
  start: YM,
  end: YM,
  intro: Bullet.optional(),
  sections: z.array(WorkSection),
  stack: z.array(z.string()).default([]),
});
export type Work = z.infer<typeof Work>;

export const ArchNode = z.object({
  id: z.string(),
  label: z.string(),
  sub: z.string().optional(),
  layer: z.number().int().min(0),
  col: z.number().min(0),
  span: z.number().min(1).default(1),
  work: z.string().optional(), // 关联的 work.id
  kind: z.enum(["core", "binding", "module", "external", "ai"]).default("module"),
});

export const ArchEdge = z.object({
  from: z.string(),
  to: z.string(),
  label: z.string().optional(),
});

export const Source = z.object({
  type: z.enum(["upload", "journal", "manual"]),
  title: z.string(),
  date: z.string(),
  file: z.string().optional(),
});

export const Resume = z
  .object({
    basics: z.object({
      name: z.string(),
      title: z.string(),
      email: z.string().email(),
      phone: z.string().optional(), // 私密字段：只有密钥允许时才下发
      tagline: Bullet.optional(),
      highlights: z.array(Highlight).default([]),
    }),
    education: z.array(Education).default([]),
    skills: z.array(SkillGroup).default([]),
    work: z.array(Work).default([]),
    architecture: z
      .object({
        title: z.string().default("我参与构建的系统"),
        nodes: z.array(ArchNode),
        edges: z.array(ArchEdge).default([]),
      })
      .optional(),
    awards: z.array(Bullet).default([]),
    summary: z.array(Bullet).default([]),
    sources: z.record(z.string(), Source),
  })
  .superRefine((r, ctx) => {
    // 所有引用的来源必须存在
    const known = new Set(Object.keys(r.sources));
    const check = (refs: string[], path: (string | number)[]) => {
      for (const s of refs)
        if (!known.has(s)) ctx.addIssue({ code: "custom", path, message: `未知来源: ${s}` });
    };
    if (r.basics.tagline) check(r.basics.tagline.sources, ["basics", "tagline"]);
    r.basics.highlights.forEach((h, i) => check(h.sources, ["basics", "highlights", i]));
    r.education.forEach((e, i) => check(e.sources, ["education", i]));
    r.skills.forEach((g, i) => g.items.forEach((b, j) => check(b.sources, ["skills", i, "items", j])));
    r.work.forEach((w, i) => {
      if (w.intro) check(w.intro.sources, ["work", i, "intro"]);
      w.sections.forEach((s, j) =>
        s.bullets.forEach((b, k) => check(b.sources, ["work", i, "sections", j, "bullets", k])),
      );
    });
    r.awards.forEach((b, i) => check(b.sources, ["awards", i]));
    r.summary.forEach((b, i) => check(b.sources, ["summary", i]));
    // 架构图节点引用的经历必须存在
    const workIds = new Set(r.work.map((w) => w.id));
    r.architecture?.nodes.forEach((n, i) => {
      if (n.work && !workIds.has(n.work))
        ctx.addIssue({ code: "custom", path: ["architecture", "nodes", i], message: `未知经历 id: ${n.work}` });
    });
    const nodeIds = new Set(r.architecture?.nodes.map((n) => n.id));
    r.architecture?.edges.forEach((e, i) => {
      if (!nodeIds.has(e.from) || !nodeIds.has(e.to))
        ctx.addIssue({ code: "custom", path: ["architecture", "edges", i], message: `连线端点不存在` });
    });
    // 待补充占位符不允许发布
    const json = JSON.stringify(r);
    if (json.includes("【待补充")) ctx.addIssue({ code: "custom", path: [], message: "存在未填写的【待补充】占位符" });
  });
export type Resume = z.infer<typeof Resume>;

/** 公开视图（无密钥）：只有邮箱 */
export type PublicProfile = { email: string };

/** 访客视图：去掉私密字段与来源细节 */
export type VisitorView = { resume: Resume; version: { ref: string; date: string } };
