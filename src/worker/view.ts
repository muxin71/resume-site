import { parse } from "yaml";
import { Resume } from "../shared/schema";

export function parseResume(yaml: string): Resume {
  return Resume.parse(parse(yaml));
}

/** 访客视图：按密钥权限隐藏私密字段；来源仅保留 id（不暴露文件名等内部信息） */
export function toVisitorResume(r: Resume, opts: { showPhone: boolean }): Resume {
  const copy: Resume = structuredClone(r);
  if (!opts.showPhone) delete copy.basics.phone;
  copy.sources = Object.fromEntries(
    Object.entries(copy.sources).map(([id, s]) => [id, { type: s.type, title: s.title, date: s.date }]),
  );
  return copy;
}
