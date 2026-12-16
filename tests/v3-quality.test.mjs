import { describe, expect, it, vi } from "vitest";
import { measureCases } from "../web/chat/v3-quality.js";

// 仅测计量逻辑，不加载浏览器的触摸处理器。
vi.mock("../web/chat/client.js", () => ({ el: vi.fn() }));

const make = (events, extra={}) => ({
  events: events.map(([key,at,simulatedBy])=>({key,at,simulatedBy})),
  escalations: [], answerStats:{delivered:0,draft:0,fallback:0,expired:0}, ...extra,
});
const metric = (cases, at, key) => measureCases(cases,at).metrics.find(([name])=>name.startsWith(key))[1];

describe("演练服务质量", () => {
  it("无分母不报达标，已超时未答计入未达标，恰好 60 秒有效", () => {
    const wait=make([["human",0]]);
    expect(metric([wait],59999,"60 秒")).toBe("暂无样本");
    expect(metric([wait],60000,"60 秒")).toBe("0 / 1 · 0.0%");
    const reply=make([["human",0],["humanClaim",30000],["humanReply",60000]]);
    const standIn=make([["human",0],["humanReply",100,"顾问代演"]]);
    expect(metric([wait,reply,standIn],120000,"60 秒")).toBe("1 / 2 · 50.0%");
    expect(metric([wait,reply,standIn],120000,"有效回复用时")).toContain("60.0 秒 · 1 件");
  });
  it("逐级核对交接时间，未到期和已及时认领不应催办", () => {
    const s=make([["human",0],["humanClaim",1000]],{escalations:[{seconds:60,at:61000}]});
    expect(metric([s],59999,"交接升级")).toBe("暂无样本");
    expect(metric([s],61000,"交接升级")).toBe("1 / 1 · 100.0%");
    expect(metric([s],121001,"交接升级")).toBe("1 / 2 · 50.0%");
  });
  it("到期仍未反馈和逾期补发计未达标，未评分不能计零分", () => {
    const s=make([["low",1]],{ratings:[4,3,2,5],promises:[
      {dueAt:200,sentAt:200},{dueAt:300,sentAt:301},{dueAt:400},{dueAt:501},
    ]});
    const cases=[s,make([["good",5]])];
    expect(metric(cases,500,"按约")).toBe("1 / 3 · 33.3%");
    expect(metric(cases,500,"自愿评分")).toBe("1 / 2 · 50.0%");
    expect(measureCases(cases).scores[2][1]).toBe("2.00 / 5 · 1 份");
  });
});
