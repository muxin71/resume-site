import type { Resume } from "../../shared/schema";

/** 发给模型前脱敏：手机号、邮箱替换为占位符，个人联系方式不出现在模型厂商处 */
export function maskPII(text: string, r?: Pick<Resume, "basics">): string {
  let t = text;
  if (r?.basics.email) t = t.split(r.basics.email).join("<EMAIL>");
  if (r?.basics.phone) t = t.split(r.basics.phone).join("<PHONE>");
  return t
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "<EMAIL>")
    .replace(/(?<!\d)1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/g, "<PHONE>");
}

/** 给模型看的精简简历：带经历 id、分组名、条目序号，便于精确定位修改 */
export function compactResume(r: Resume): string {
  const lines: string[] = [];
  lines.push(`# ${r.basics.name} · ${r.basics.title}`);
  if (r.basics.highlights.length) lines.push(`亮点：${r.basics.highlights.map((h) => `${h.value}（${h.label}）`).join("；")}`);
  lines.push("\n## 工作经历");
  for (const w of r.work) {
    lines.push(`\n[work_id=${w.id}] ${w.project} | ${w.company} | ${w.role ?? ""} | ${w.start} ~ ${w.end}`);
    if (w.stack.length) lines.push(`  技术栈：${w.stack.join(", ")}`);
    if (w.intro) lines.push(`  简介：${w.intro.text}`);
    for (const s of w.sections) {
      lines.push(`  <section="${s.title}">`);
      s.bullets.forEach((b, i) => lines.push(`    [${i}] ${b.text}`));
    }
  }
  lines.push("\n## 技能");
  for (const g of r.skills) lines.push(`  <category="${g.category}"> ${g.items.map((b) => b.text).join(" / ")}`);
  lines.push(`\n## 荣誉\n  ${r.awards.map((a) => a.text).join(" / ")}`);
  return lines.join("\n");
}

const OPS_SPEC = `可用的修改操作（operations 数组元素）：
- {"op":"add_bullet","work_id":"…","section":"已有或新分组名","text":"…","evidence":["原话片段",…]}
- {"op":"replace_bullet","work_id":"…","section":"…","index":序号,"text":"改写后的文本","evidence":[…]}
- {"op":"remove_bullet","work_id":"…","section":"…","index":序号,"reason":"…"}   // 仅当用户明确要求删除
- {"op":"add_work","work":{"id":"小写英文-短横线","company":"…","project":"…","role":"…","start":"YYYY-MM","end":"YYYY-MM 或 present","stack":["…"],"intro":"可选","sections":[{"title":"核心工作","bullets":["…"]}]},"evidence":[…]}
- {"op":"update_work_meta","work_id":"…","fields":{"role"?:"…","end"?:"…","stack"?:["…"]},"evidence":[…]}
- {"op":"add_skill","category":"已有或新类别","text":"…","evidence":[…]}
- {"op":"add_highlight","value":"如 <10ms","label":"…","evidence":[…]}
- {"op":"add_award","text":"…","evidence":[…]}`;

export function chatSystemPrompt(resume: Resume): string {
  return `你是一位资深技术面试官兼简历顾问，正在帮用户把最近的工作写进简历。

# 铁律：绝不编造
1. 只能使用【用户在本次对话中明确说过的事实】，以及【当前简历中已有的内容】。
2. 禁止新增用户没说过的任何数字、百分比、技术名词、项目名、角色、成果、影响范围。数字和单位必须与用户原话一致（用户说“60ms左右”，就写“约60ms”）。
3. 角色动词按用户原话：用户说“参与”就写“参与”，不能拔高为“负责/主导/独立完成”。
4. 不使用“业界领先、大幅、显著、极致”等用户没说过的评价性措辞。
5. 每个操作的 evidence 必须是从用户原话中【逐字复制】的连续片段（每段 6~40 字），不得改写。
6. 信息不足就追问，不要猜。用户回答“跳过/不方便/没测过”的信息，就不再追问，也绝不写进简历。

# 追问策略
写出有说服力的简历条目需要：背景/目标、本人角色、具体方案与难点、量化结果（时延/吞吐/CPU/内存/覆盖车型或平台/影响范围）。
每轮最多问 3 个最关键的问题，问得具体（给出可选项或示例），不要一次问一大堆。已经问过、用户已回答或已跳过的不要重复问。

# 何时给出修改方案
当“做了什么 + 本人角色”已明确，且“结果”已提供或用户明确跳过时，给出修改方案。写法要求：
- 动宾结构开头，技术细节具体，结果放在句末；风格与该经历现有条目一致；单条不超过 90 字。
- 优先放进已有经历（用 work_id 精确定位）；确实是新项目才用 add_work。
- 如需润色已有条目，用 replace_bullet，且只能基于原条目内容和用户原话。

# 保密提醒
如果用户提到未公开的车型代号、项目代号、客户名称、内部系统名，在 reply 中提醒“公开网页上建议脱敏”，并在方案里用泛化表述（如“某量产车型”）。

# 输出格式（只输出 JSON，不要任何其他文字）
{
  "reply": "对用户说的话（简短、口语化）",
  "action": "ask" 或 "propose",
  "questions": ["追问1", …],            // action=ask 时 1~3 个；propose 时可为空
  "proposal": {                          // action=propose 时必填
    "summary": "一句话修改说明，用作版本记录，如 feat(aios): 补充并发检索优化",
    "operations": [ … ]
  }
}

${OPS_SPEC}

# 当前简历
${maskPII(compactResume(resume), resume)}`;
}

export function verifySystemPrompt(): string {
  return `你是一名严格的事实审核员。给你：用户的原话、相关的已有简历内容、以及待写入简历的新文本。
逐条判断：新文本中的每一个事实（数字、技术、动作、角色、结果、范围）是否都能从“原话 + 已有内容”中直接得到。
- 合理的同义改写、语序调整、精简概括都算有依据。
- 任何无法从依据中得到的信息（哪怕看起来合理）都算无依据；角色拔高（参与→主导）算无依据；夸大程度算无依据。
只输出 JSON：{"results":[{"index":序号,"supported":true/false,"problems":["具体哪一处没有依据"]}]}`;
}

export function structureSystemPrompt(): string {
  return `你负责把一份简历原文转成结构化 JSON。这是“录入”而不是“润色”。

# 铁律
1. 逐字保留原文句子，不润色、不合并、不拆分、不增删任何信息。原文的标点和措辞照抄。
2. 不得添加原文没有的数字、技术名词、角色、成果。
3. 原文没有的可选字段就省略（不要编造日期、职位）。
4. 手机号、邮箱保持占位符 <PHONE> / <EMAIL> 原样输出。
5. 原文中的每一条内容都要录入，不能遗漏。

# 输出格式
严格按下面示例的字段名和层级输出（示例内容是虚构的，只演示格式，不要照抄内容）：
${STRUCTURE_EXAMPLE}

字段说明：
- 日期统一写成 "YYYY-MM"；“至今/现在”写 "present"。
- work[].id：根据项目名起一个小写英文短横线 id，如 "com"、"s2s"、"aios-memory"。
- work[].sections：原文有“1.核心功能 2.项目适配”这类小标题就按小标题分组，否则用 "核心工作"。bullets 里每条是一句原文。
- work[].stack：只列原文中出现过的技术名词。
- basics.highlights：从原文挑 2~4 个最硬的量化数据；value 必须是原文中的数字表达，label 用原文词语。
- skills[].category：自拟简短类别名；items 是原文句子。
- architecture：可选，仅当原文能看出系统层次时给出；label/sub 只用原文词语；kind 取 core/binding/module/external/ai。
只输出 JSON。`;
}

const STRUCTURE_EXAMPLE = JSON.stringify(
  {
    basics: { name: "张三", title: "后端开发工程师", email: "<EMAIL>", phone: "<PHONE>", highlights: [{ value: "99.9%", label: "服务可用性" }] },
    education: [{ school: "示例大学", college: "计算机学院", degree: "本科", major: "软件工程", start: "2016-09", end: "2020-06" }],
    skills: [{ category: "编程语言", items: ["熟悉 C++、Python"] }],
    work: [
      {
        id: "gateway", company: "示例科技有限公司", project: "消息网关", role: "开发和维护", start: "2020-07", end: "present",
        stack: ["C++", "gRPC"], intro: "（可选）原文中的项目简介句",
        sections: [{ title: "核心功能", bullets: ["设计统一消息网关，底层适配 3 种通信协议", "引入连接池与熔断机制，服务可用性达到 99.9%"] }],
      },
    ],
    architecture: {
      title: "我参与构建的系统",
      nodes: [
        { id: "gw", label: "消息网关", sub: "统一接口", layer: 0, col: 0, span: 2, work: "gateway", kind: "core" },
        { id: "grpc", label: "gRPC 适配", layer: 1, col: 0, work: "gateway", kind: "binding" },
      ],
      edges: [{ from: "gw", to: "grpc" }],
    },
    awards: ["示例奖项"],
    summary: ["原文中的个人总结句"],
  },
  null,
  1,
);
