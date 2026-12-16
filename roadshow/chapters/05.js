// 示例 / 合成。时间为四角色原速配音中的秒数，字幕与消息共用同一份台词。
const scene05 = (() => {
  const speed = 1.5;
  const duration = 46.5;
  const timeline = [
    [0.0, "narrator", "修还是换谈不拢，客户急得要投诉。"],
    [3.25, "customer", "一直没人回话，再不管我就直接投诉了！"],
    [6.5, "ai", "已为您请求人工理赔顾问，正在等待接手。"],
    [11.368, "staff", "您好，我已接手。让您久等了，能跟我说说哪儿没谈拢吗？"],
    [16.288, "customer", "维修厂原先说换保险杠，怎么又只给修了？"],
    [19.708, "staff", "明白，我先调取定损单和照片核对受损位置，再安排复核。"],
    [24.878, "customer", "外面刚下起雨，照片不用我再跑去重拍吧？"],
    [28.878, "staff", "下着雨您别来回跑，我先核对旧照，缺哪张再补哪张。"],
    [33.188, "customer", "行，那我等复核，结果出来我去哪儿看？"],
    [37.108, "staff", "不用换地方，复核后我就在本群给您解释依据和结果。"],
    [41.738, "narrator", "演练中，顾问已经接手，修换争议还在复核。"]
  ];
  const names = { narrator: "解说", customer: "客户", ai: "精灵 AI", staff: "理赔顾问" };
  const captions = timeline.map(([at, role, line]) => [at, line, names[role]]);
  // 在上一句尾声快速输入，开口时消息已发出。接手是单独的按钮动作。
  const actions = timeline
    .filter(([, role]) => role === "customer" || role === "staff")
    .map(([at, role, line]) => [at - .2 * speed, at, role, line]);
  const claimAt = 10.778;
  actions.push([claimAt - .15, claimAt, "claim"]);
  actions.sort((a, b) => a[1] - b[1]);
  // 保留合成案原有事件时间，避免将剪辑速度解释为业务响应速度。
  const eventTimes = [10, 18, 30, 40, 54, 64, 77, 87, 101];
  return { duration, speed, captions, actions, eventTimes };
})();
