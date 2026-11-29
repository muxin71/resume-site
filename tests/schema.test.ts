import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { parse } from "yaml";
import { Resume } from "../src/shared/schema";

const files = ["data-seed/resume.example.yaml", "data-seed/resume.local.yaml"].filter(existsSync);

describe.each(files)("%s", (file) => {
  it("passes schema validation", () => {
    const r = Resume.safeParse(parse(readFileSync(file, "utf8")));
    if (!r.success) console.error(r.error.issues);
    expect(r.success).toBe(true);
  });
});

describe("schema guards", () => {
  it("rejects unknown source and placeholders", () => {
    const base = parse(readFileSync("data-seed/resume.example.yaml", "utf8"));
    base.awards.push({ text: "x", sources: ["nope"] });
    base.summary.push({ text: "【待补充：时延】", sources: ["example"] });
    const r = Resume.safeParse(base);
    expect(r.success).toBe(false);
    const msgs = r.error!.issues.map((i) => i.message).join("|");
    expect(msgs).toContain("未知来源");
    expect(msgs).toContain("待补充");
  });
});
