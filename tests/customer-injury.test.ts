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
    ["前保险杠刮伤了，车漆面也划破了", "none"],
    ["侧面漆面被树枝划伤，车头大灯撞破了", "none"],
    ["车门被碎玻璃划破了", "none"],
    ["不用司机叫救护车，大家都没有受伤。", "none"],
    ["别让乘客打120，只是蹭了点漆。", "none"],
    ["不需要工作人员喊救护车，没人伤。", "none"],
    ["别给我叫救护车，只是蹭到保险杠。", "none"],
    ["不用帮对方打120，大家都没事。", "none"],
    ["不是没有人受伤，后排乘客流血了", "affirmed"],
    ["去年那次事故有人受伤，这次没人伤。", "none"],
    ["上次追尾叫过120，今天这起小刮擦无人受伤。", "none"],
    ["以前骨折过，今天一点没伤到。", "none"],
    ["如果以后发生追尾，对方说头晕怎么办？", "none"],
    ["如果以后发生事故，对方住院怎么报销？", "none"],
    ["假如以后坐了救护车，能报销吗？", "none"],
    ["万一车辆翻车，副驾驶胸闷、呼吸困难怎么处理？", "none"],
    ["万一车辆翻车，副驾驶胸闷，手脚发麻，保险管不管？", "none"],
    ["如果以后发生事故，但现在后排乘客腰部疼痛。", "possible"],
    ["司机胸部有点闷，腰部疼痛", "possible"],
    ["乘客说腰部隐隐胀痛，肩部微微发疼", "possible"],
    ["背部酸痛，昨天刚把腰部扭到了", "affirmed"],
    ["刚刚把脚扭到了", "affirmed"],
  ])("按局部人物、条件和否定判定：%s", (message, injury) => {
    expect(classifyCustomerInjury(message)).toBe(injury);
  });

  it("合成办理副驾按伤情线索保留人工接管边界", () => {
    expect(senseCustomerMessage("如果真有人受伤再联系医院，现在车里车外都没伤。").forceTakeover).toBe(false);
    expect(senseCustomerMessage("如果撞到人怎么办").forceTakeover).toBe(false);
    expect(senseCustomerMessage("万一碰撞导致有人受伤怎么赔？").forceTakeover).toBe(false);
    expect(senseCustomerMessage("如果以后发生追尾，对方说头晕怎么办？").forceTakeover).toBe(false);
    expect(senseCustomerMessage("前保险杠刮伤了，车漆面也划破了").forceTakeover).toBe(false);
    expect(senseCustomerMessage("不用司机叫救护车，大家都没有受伤。").forceTakeover).toBe(false);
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
