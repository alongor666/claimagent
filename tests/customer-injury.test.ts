import { describe, expect, it } from "vitest";
import { classifyCustomerInjury } from "../src/core/customer-injury";
import { senseCustomerMessage } from "../src/core/proposal-engine";

describe("合成消息中的伤情线索", () => {
  it.each([
    ["行人脚踝肿了站不住，车里的小孩一点伤也没有。", "possible"],
    ["坐后排的人嘴角已经裂了，能不能转人工？", "affirmed"],
    ["如果真有人受伤再联系医院，现在车里车外都没伤。", "none"],
    ["乘客说头有点发晕，可能撞到了，我也说不好。", "possible"],
    ["我这边没受伤，电动车那位说胸口闷，不确定有没有内伤。", "possible"],
    ["我没说清楚自己的情况电动车那位嘴角裂了。", "affirmed"],
    ["如果乘客受伤就叫救护车，现在确认乘客没受伤。", "none"],
    ["如果有人伤就先拨打120，现在没人受伤。", "none"],
    ["如果真有人受伤再联系医院，但现在后排的人嘴角已经裂了。", "affirmed"],
    ["司机没有头晕、胸口也没发闷，车门裂了。", "none"],
    ["如果撞到人怎么办", "none"],
    ["万一碰撞导致有人受伤怎么赔？", "none"],
    ["要是之后发现对方受伤了怎么办？", "none"],
    ["假如这起事故里有人伤亡的话，保险怎么报销？", "none"],
    ["我是说如果撞到人，不是说这次撞到人。", "none"],
    ["撞到人的话怎么办？", "none"],
    ["如果以后有人受伤，就赶紧打120送医，现在大家都没事。", "none"],
    ["举个例子，有人受伤怎么赔？", "none"],
    ["手被玻璃割伤了", "affirmed"],
    ["碎玻璃割伤了手指", "affirmed"],
    ["后排乘客被碎玻璃划伤", "affirmed"],
    ["脸被车窗玻璃划破了", "affirmed"],
    ["前保险杠被刮擦了，车门划伤了", "none"],
    ["不排除有乘客受伤", "possible"],
    ["对方说肩膀一直痛，准备去医院拍片", "possible"],
    ["这事真让人头疼，帮我查下进度", "none"],
    ["没有任何人员需要120", "none"],
    ["未见人员受伤", "none"],
  ])("按局部人物、条件和否定判定：%s", (message, injury) => {
    expect(classifyCustomerInjury(message)).toBe(injury);
  });

  it("合成办理副驾按伤情线索保留人工接管边界", () => {
    expect(senseCustomerMessage("如果真有人受伤再联系医院，现在车里车外都没伤。").forceTakeover).toBe(false);
    expect(senseCustomerMessage("如果撞到人怎么办").forceTakeover).toBe(false);
    expect(senseCustomerMessage("万一碰撞导致有人受伤怎么赔？").forceTakeover).toBe(false);
    expect(senseCustomerMessage("我这边没受伤，电动车那位说胸口闷，不确定有没有内伤。")).toMatchObject({
      category: "handover",
      forceTakeover: true,
    });
    expect(senseCustomerMessage("后排乘客手指被碎玻璃割伤了")).toMatchObject({
      category: "handover",
      forceTakeover: true,
    });
  });
});
