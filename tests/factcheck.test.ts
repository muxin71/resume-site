import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { Resume } from "../src/shared/schema";
import { checkOps, extractNumbers, extractTerms, hasBlocking } from "../src/shared/factcheck";
import { applyOps, type Op } from "../src/shared/ops";

const resume = Resume.parse(parse(readFileSync("data-seed/resume.example.yaml", "utf8")));
const user = "我主导了网关的限流改造，把全局锁改成读写锁，加了本地缓存。5 个服务并发时 P99 从 180ms 降到 60ms 左右。";
const add = (text: string, evidence = ["把全局锁改成读写锁"]): Op => ({ op: "add_bullet", work_id: "gateway", section: "核心工作", text, evidence });
const errs = (ops: Op[], u = user) => checkOps(ops, u, resume).filter((i) => i.level === "error").map((i) => i.message);

describe("extractors", () => {
  it("numbers incl. chinese", () => {
    expect(extractNumbers("P99 从 180ms 降到 60ms，三种协议，十二个服务")).toEqual(expect.arrayContaining(["99", "180", "60", "3", "12"]));
  });
  it("terms", () => {
    expect(extractTerms("基于 SQLite-VSS 和 vsomeip，P99<50ms")).toEqual(expect.arrayContaining(["sqlite-vss", "vsomeip", "p99"]));
  });
});

describe("checkOps", () => {
  it("passes faithful rewrite", () => {
    expect(errs([add("主导网关限流改造：将全局锁重构为读写锁并引入本地缓存，5 个服务并发时 P99 由 180ms 降至约 60ms")])).toEqual([]);
  });
  it("flags fabricated number", () => {
    expect(errs([add("P99 由 180ms 降至 40ms")]).join()).toContain("40");
  });
  it("flags fabricated tech term", () => {
    expect(errs([add("引入 Kafka 消息队列")]).join()).toContain("kafka");
  });
  it("flags role inflation", () => {
    const u = "我参与了网关的限流改造，把全局锁改成读写锁";
    expect(errs([add("主导网关限流改造", ["参与了网关的限流改造"])], u).join()).toContain("主导");
    expect(errs([add("独立完成限流改造", ["参与了网关的限流改造"])], u).join()).toContain("独立");
  });
  it("flags missing / invented evidence", () => {
    expect(errs([add("改为读写锁", [])]).join()).toContain("缺少原话依据");
    expect(errs([add("改为读写锁", ["我把系统重构成了微服务"])]).join()).toContain("引用的原话不存在");
  });
  it("flags placeholder", () => {
    expect(errs([add("P99 降至【待补充：优化后时延】")]).join()).toContain("占位符");
  });
  it("warns on bragging words", () => {
    const issues = checkOps([add("实现业界领先的读写锁方案")], user, resume);
    expect(hasBlocking(issues)).toBe(false);
    expect(issues.some((i) => i.message.includes("业界领先"))).toBe(true);
  });
  it("accepts dates and present for new work", () => {
    const op: Op = {
      op: "add_work", evidence: ["2025年5月开始做网关监控平台"],
      work: { id: "monitor", company: "示例科技有限公司", project: "网关监控平台", start: "2025-05", end: "present", sections: [{ title: "核心工作", bullets: ["搭建网关监控平台"] }] },
    };
    expect(errs([op], "2025年5月开始做网关监控平台，还在示例科技有限公司")).toEqual([]);
  });
});

describe("applyOps", () => {
  it("adds bullet with session source, leaves rest untouched", () => {
    const out = applyOps(resume, [add("改为读写锁")], "j-test");
    const s = out.work.find((w) => w.id === "gateway")!.sections[0];
    expect(s.bullets.at(-1)).toEqual({ text: "改为读写锁", sources: ["j-test"] });
    expect(out.work[1]).toEqual(resume.work[1]);
  });
  it("replace keeps old sources", () => {
    const out = applyOps(resume, [{ op: "replace_bullet", work_id: "gateway", section: "核心工作", index: 0, text: "x", evidence: [] }], "j-1");
    expect(out.work[0].sections[0].bullets[0].sources).toEqual(["example", "j-1"]);
  });
  it("rejects bad target", () => {
    expect(() => applyOps(resume, [add("x")].map((o) => ({ ...o, work_id: "nope" })), "j")).toThrow("不存在的经历");
  });
});

import { checkResumeAgainst } from "../src/shared/factcheck";
import { existsSync } from "node:fs";

describe("checkResumeAgainst", () => {
  const doc = readFileSync("data-seed/resume.example.yaml", "utf8");
  it("example resume passes against its own text", () => {
    expect(checkResumeAgainst(resume, doc).filter((i) => i.level === "error")).toEqual([]);
  });
  it("flags tampered number and term", () => {
    const bad = structuredClone(resume);
    bad.work[0].sections[0].bullets[1].text = "引入连接池与熔断机制，服务可用性达到 99.99%，基于 Envoy";
    const msgs = checkResumeAgainst(bad, doc).map((i) => i.message).join("\n");
    expect(msgs).toContain("99.99");
    expect(msgs).toContain("envoy");
  });
  it.runIf(existsSync("data-seed/resume.local.yaml"))("real resume: no number/term errors vs its own yaml", () => {
    const local = Resume.parse(parse(readFileSync("data-seed/resume.local.yaml", "utf8")));
    const errors = checkResumeAgainst(local, readFileSync("data-seed/resume.local.yaml", "utf8")).filter((i) => i.level === "error");
    expect(errors).toEqual([]);
  });
});

describe("role words come only from the user", () => {
  it("cannot borrow 主导 from existing work text", () => {
    const r2 = structuredClone(resume);
    r2.work[0].intro = { text: "从0到1主导了消息网关的建设", sources: ["example"] };
    const u = "我参与了网关的限流改造，把全局锁改成读写锁";
    const e = checkOps([add("主导限流改造：把全局锁改成读写锁", ["参与了网关的限流改造"])], u, r2).filter((i) => i.level === "error");
    expect(e.map((i) => i.message).join()).toContain("主导");
  });
  it("replace may keep role from the original bullet", () => {
    const r2 = structuredClone(resume);
    r2.work[0].sections[0].bullets[0].text = "主导设计统一消息网关，底层适配 3 种通信协议";
    const op: Op = { op: "replace_bullet", work_id: "gateway", section: "核心工作", index: 0, text: "主导设计统一消息网关，上层统一接口，底层适配 3 种通信协议", evidence: ["主导设计统一消息网关"] };
    expect(checkOps([op], "帮我润色一下网关那条", r2).filter((i) => i.level === "error")).toEqual([]);
  });
});
