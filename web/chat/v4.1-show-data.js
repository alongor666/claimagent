// 车险理赔管家 V4.1 路演数据正本（全部业务数据均为示例/合成，零敏感词）
export const HEAD_SILENCE_SEC = 0.4;
export const BASE_CPS = 4.0;
export const CORE_SLOGAN = "让理赔服务有速度、更有温度";

export const ROLE_META = {
  n: { label: "解说", short: "解说", tone: "n" },
  c: { label: "客户", short: "客户", tone: "c" },
  w: { label: "专属管家", short: "管家", tone: "w" },
  a: { label: "安安（智能管家）", short: "安安", tone: "a" },
};

export const TEAM_MEMBERS = [
  "乐曼", "贺常红", "张旭", "刘晓茹",
  "薛成龙", "戴鼎", "韩沛", "李麟君",
];

// 对齐桌面交互演示原型 1..26 步短标签
export const STEP_SHORT = {"1": "报案", "2": "建群", "3": "欢迎", "4": "自助", "5": "指引", "6": "直答", "7": "传照", "8": "补拍", "9": "重拍", "10": "过检", "11": "双证", "12": "材料", "13": "锁额", "14": "提案", "15": "改写", "16": "选店", "17": "施工", "18": "凭证", "19": "核验", "20": "核损", "21": "发单", "22": "账单", "23": "付款", "24": "到账", "25": "邀评", "26": "评价"};

// 三角色 AI 生成头像（128×128 离线内嵌 · 仅供演示）
export const AVATARS = {"ai": "data:image/jpeg;base64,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", "customer": "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQABLAEsAAD/4QCARXhpZgAATU0AKgAAAAgABAEaAAUAAAABAAAAPgEbAAUAAAABAAAARgEoAAMAAAABAAIAAIdpAAQAAAABAAAATgAAAAAAAAEsAAAAAQAAASwAAAABAAOgAQADAAAAAQABAACgAgAEAAAAAQAAAICgAwAEAAAAAQAAAIAAAAAA/+0AOFBob3Rvc2hvcCAzLjAAOEJJTQQEAAAAAAAAOEJJTQQlAAAAAAAQ1B2M2Y8AsgTpgAmY7PhCfv/AABEIAIAAgAMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgv/xAC1EAACAQMDAgQDBQUEBAAAAX0BAgMABBEFEiExQQYTUWEHInEUMoGRoQgjQrHBFVLR8CQzYnKCCQoWFxgZGiUmJygpKjQ1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4eLj5OXm5+jp6vHy8/T19vf4+fr/xAAfAQADAQEBAQEBAQEBAAAAAAAAAQIDBAUGBwgJCgv/xAC1EQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2wBDAAICAgICAgMCAgMEAwMDBAUEBAQEBQYFBQUFBQYIBgYGBgYGCAgICAgICAgJCQkJCQkLCwsLCwwMDAwMDAwMDAz/2wBDAQICAgMDAwUDAwUMCAcIDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAz/3QAEAAj/2gAMAwEAAhEDEQA/AP3gooorM8sKT2oz2pCccd6AFJxUZOKCaYT3oE2BPrTScUE0wmgzbEY0wntSk03NBDdhtNJ7UpNNJpNmEpCE0wmjPrTCagzbBjUZJpx96jY8U7ktn//Q/eCkz2paaTgYFZnlgSBwOtMJxSdPrTSaYmwJ9ahmljhjaaZ1SONSzsxwqqBkkk8AAdTTyc1+af7fX7Rdj4U8P3HwZ0TZNqOr26NqsuSfs9vIcx26oDzJKBufd92MjAJcMmcpWVy6NJ1Z8qOx+Mf/AAUE+F3w7nudI8HW0ni7UYCUMsUy2+nhxwQtwVdpcdcxxlGHSSvz08f/ALfXx48cX8U+gX8HhC1jO0RWOAsmf773G4lvowH+zXxTNLLp0sbSyWU11IN0UUryO2Bz92IptH5jvmsXW/GOsXyb4omgHKSKjedbSY67dwOPoDn3rndXo2e3TwUErxiffvh3/goD+0T4Ddf+Evkg8TaXINrtPbwQXESNxvhnhjGGB5DTRTL6qRiv0v8A2Sv2rNJ/aR0LVLee3Fl4g0B0W6jVfLjubeUsIbqKMvIUztIkj3uEOMOQwx/NXFda2tu4+zymxYEKm1iiE9Qp7KSckdPbmpvClx4t0m/kXQby+093YKxtJpIWIDZUMUK9Dj7xABqoVVsncxxWXqUfhsf2GFhUZIHNfnF+wb+0bcePdOvPhR451G6ufFWjxC4tpLydrg3Vmu1X2yy5lMkZZS6yO+QSyEICkf6NZ71qfM1qbhNxYEimn1NH1qMtQYOQE1G54oJqJmoMmz//0f3eLccUw8fWgnFMPHNZnlNgT3qMnuaUnuajJzQZNik5r+XL9rq78R3f7Q/jOPUZvtGoza3cJ+6JKogfy4YVLdfKjCxg45xxxjH9RBNfzy/tB+AL3xZ+3L4h8C6cPLuL3WLO7aRhxHbyWcV9NJ77UJIGeWwMiuXGVPZ0pTfQ9fJKbqYhU11sfS3wI/Y48HeGJdP1vxHFHql/Dao0jTDfm8lJaV8NkbVARYh1XDE5Yhh90z/DbwbdWf2W90uzniIGVkgjcHHTOQc/jXzxeftD+FvCGp3Oi2mg+IfEc1lIY7ltEsTdJHIOGQsWUErjDcgZ4ycGvZ/Anxc8M/EKyluNLtdS06W3IE1rqlsbadN3Q7dzKR/usa/O5qpJe1rO7Z+t80VL2WHVkuxYuPAPhaztxbWel2ccK8CNbeMKMdMADFfEX7R/7O3hTXtHvdb8MWUWkeI4IpLi0vLRBCzyxLu8ubaAHV8bfmyR1HofsL4k/F7wr8PbWGTVLXVNSnud3lWulWpupm29SRuVQP8AeYV84XXx38O+Nb+20iXQtd0CW5cpD/bNl9mEjtwEBDMAW/h5wTxnOMxRVWnJVqT0RvelVTw9dbrqfmb+yF4n8Q2/7Sfgi90vcNRl1i1guFDBd9vcN5F2BnA5gdyF9eB2r+oL61/Oj+yr8PbvQP22fDvhTUod8mlaheSsV6FILG4u4Jc+jARtj3x1r+iljX6ZCalCMl1R+E5wnCu4S3QMc8UwmkJqNjimeM2BNMPSj3pjGgls/9L92Ce9MJ9aViKjJrJeZ4zYhNRk5oJzTTTM27asCa/KDxPosmvftf8Ahj4lT2klrNqNnq1pcE7TFIllZn7Ky7VBDhXKPuJ3BFIPUL+rpNfH3j7woui/Ei11yQp5aPK9tGRyVvw8TMnvHNLtYDOEKk4yK+d4hdRUlKG2qfzPsuCZUJ16lOp8eji/R6r5nn/j/SvjUbCdfhjrOm+HZAoMDy2bXbzyMw3CYtbzpEirkgLGzMf4lHTpfAHhzxbb6dYXPjy4t7rVXRI7me1he2WdygLsYnA24k3BSANy4O1TlR6vba1p1vpoluGClRnP9K5DUvHGh2OsQWet3A0+RzuhjmzvkTaDvXtgE4PoQa+LlUTgo9j9OpUqntJSind/1see+KNK8WXbatN4LuLW21SAtHbXF1C1yLfEZKFIgrglpMAsVYIuTsc4WuG8L6T8am0qOL4n6tp3iKfazzXFvZPZGF1dtqxjyYklQx7ScorK2eWGK9I0Pxzokvi24tdLuVvJJJCJI4uWjCpuLt/s5GPXJFeh+JNesW0iSaJlOUOPc46VKq/u+Q6ZUZRxCnbp/Wh8DfDm3uvCn7WHiX4hWlu1zLAul2arhfLWK7s4hctypO8qgRCpGNzE54B/YxjXwD8H/BP/AAkHxRn8RLtEMUiS3KY5AsisaFv9p5owqg/wK3XFffTNjgV93kkqkqLnPbp8lY/GuO3h442NKildK8n3bd/wELUyikJxXsnwrkBNRseKCcUw0rmTkf/T/dMmoic0E9qbWZ4TdhOaQmgmmE4qWznlK4ZrlfGOhRa9oNzbi2invYY2msWkVWMd1GN8LKW+6d4GSMcV1OaYTWVWmpwcJdS8PXlRqxqw3TufIK2X9oQ+bYSL5gHn2xlB2b9h27164yQ2Ov5Vz1lqGt+IbO40vxhbaBpN3EzxS2upXNw0Lqudssd0YBHtcYK5AYd1rofiJdXXg/xnqF/FDu0ZnjllWJSXgllQPJJtHVHYsWA5DEkZB415LfQfGFhFfW98qb0BSaFhkqecbu4r81lBUKsqbV7M/oChX+sYeniLtcyT01seQ6mNQ8OeXY+C7bQNUv53SNINMuLgRIpxmSS78kx7EHLBcsey+lrxQv2COK1uZhJKw8658oEqG2jdsXrjIZsdfxNdbex6H4MtJ7+4vA5RSWkkYZwOcZrifhFqB8c/E+1urmESabD5twnmA5kmiXdEwU9FjYBlzyWAPGOaw1L6ziIU0rK5eYYv6ngquKTcuVPfqz7F8DeG7fwt4ZsbBbaG3vGgjkv3iRVMt0y7pncqPmJctgnPFdaTmgmmE44r9JjFRSij+b61WU5OcndsCfSmE4oJxUZP4mmcrkGe9ITxRmo2NQQf/9T9zM00mgmmVg2fNSlcM00kUjMFBPp1Ncrd+KbRE/4lq/bT08wNstwf+u2Du7/6tXIPBApDhSlN2ijqdwrjfEXjGx0Szup7eM301qju8cbBVBQElWk5AbttALDIJAHNc9eajd3wIvJjKh/5YxAwwf8AAgCXk9CGbYf7grmdS8pyILqNfss0RgKqNqKSCu3A6B1OOO49SKGehSy+2szl4NUuPGM95quq2aWhunKC23+bsjiRYtrthRuLKxIxxnHUV4Z4q+Fur2cst94Pu7i2VmLNbwyYCknJKxvlDnuQAfrXucMNzplz8wDvKQCrERrOegkjZsIsrfxxsVDHLKc7gbV7PBgiffbEjB85Wh59mYAH/gJNfn2YZdiIVZTcW7vdH61kmfYT2MKakotJJxfkfD8vhnXr69EOu3F3dNE3KTkqoIPdAAuR2yuRXr/g/XLjwBqNtq+m2aXzwt5TwGTytyTKY/lbDchipxjkZr0LUdNjmVk0y3ku3k6vEpkA/wB5wNq5/wBogVxbaLdPOBs+eNiAsX7xI26FmkGVaQfwqpKqfmJPGNMoy7FSxMKnLZLqy+JuIcDLA1MNFqcpKyS/N9j608JfEjRPE8UMcw/s+9lVSLeZgQxYAgRyDAY89OG4JC45rv2NfDlrEbdmi24Cjyyp5BI4Iwc9MYP5dRXo/h/xd4k0kLHA7zW4/wCWM4aSMD/ZOQ6ccABto/umv0KVLqj8Rr4B7xPpikzXD6V480q9Aj1BTp8x6mQ7oCfabAA7D94EJPABrtN4IBByO1YSTW55U4OLtJCk1GTQT600kYqTNs//1f3HNNz2ornPE900GmG3iYpLeOLdWBwQr5MrKezLEHYH1Fc581CLnJRXU5TWdT/tUls77MEiKE/clA486QdHUn/Vqflxhzkkbcku8rF5G3H3NULy4VHWcAJHvWPaBgBWwiqB0AB2/lRbXImBb+6xUj6U7H0VOnGC5YmlgYzUcsMcyGN1DIwwysMgilU56nFSM3FIsw5bKeNGjjYTRsCu2Q/MAe27nPpyPqTWc0CQKqCK4hQHlYZJY1A9QsD4HvgV07Nx1rPlbBwP500rkyinujm5YYJl2tBdXanqk7zOmc9xcPt4FNOmXVyggnYW9soAEcRzIR6F+Agx2Xp2Nb2CT14+lP24x1rZRSIslsUobK3t41igjSNEGAFXHFONmhGT0q0emec+9GRjmtEiGYFzpn8cJ2N6irPhjxE+i3Y0+dsWWQJEz8sO44Eif3Vz99R8oGWGDndau7hItmesjqi/jXDagTul1BQCkkzJjGRtj+TB9iQfzqZQvocOKw0ZxZ9NGmHpXMeDtSOo6FAZGLS2xNvIScsfLxsZj3LxlGPua6c9K42raHy0lZ8rP//W/cMmvN/HF3subWDOQkUsh/2XcqkZ/FPNA/GvRC1eM+K52u9VvlHJieKBcdNscQk/PfK4P09qxpq7PBwKbq37HMa3MTaPb7trXEMgjPpIo3LWJ4T1cX1leXTHB88MV/ul4kOPwNWNZWW70WQw5FzaESr/AMA5/l+ZFeYeC9SME2vWB4Z5orgD+6JM7h9NynHtit1C6PZc7M+gIp8qGPcA1bE3A5rltPufMtwMksvH9RV0zH/9dZOBakjWklX161RZ8nAGKqeaSOPx60GTpzTURNlkHBx0pxPYnAqssgz1zUu4Hg/yqxDt3Ug1RvroRQMx6/8A16sM3rXG+ItQUIsQPJOfyqk+hMkZ3jDXGsV0yeM5JlLhfUiMlR+dWZJV/sSW2J4t0iUt6yHlx+BryjxbqU91qWkRr/ywdm2nofLHGfoWGfpXoEvm2mgQ25yXmfzJSepdvmP5d/etGtjG97nqvwyvN322zJwGSGZR/ecbo5D+CiIH8K9ZPSvnL4dagbfxHbQk/wDHx5sBz0CvGZc/XdCoH1r6MPSuGqrSZ8tjYctZn//Z", "staff": "data:image/jpeg;base64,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"};

export const PROPOSAL_STYLES = [
  {
    key: "orig",
    label: "原稿",
    prefix: "根据已核实的倒车碰柱案情，为您推荐 2 家合作直赔网点（免垫付、原厂配件质保）。",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
  {
    key: "warm",
    label: "更温和",
    prefix: "您别着急，车子修起来很省心。这边整理了 2 家口碑很好的合作直赔网点，支持免垫付和原厂质保。",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
  {
    key: "pro",
    label: "更专业",
    prefix: "经四层事实与推修备料核验，现提供 2 家合作直赔机构供参考（享免垫付及质保服务）。",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
  {
    key: "brief",
    label: "精简",
    prefix: "推荐 2 家合作直赔网点（免垫付/质保），",
    lockedClause: "您可自主选择维修机构，权益不变。",
  },
];

export const SYNTH_BILL = {
  caseId: "SIM-02",
  repairVoucher: "REP-2026-02",
  total: 3000,
  deductible: 150,
  payable: 2850,
  payFlow: "PAY-SYNTH-8841",
  receiptId: "RCP-SYNTH-0092",
  items: [
    { name: "后尾灯总成更换（示例）", amount: 1800, note: "原厂件参考" },
    { name: "后保险杠修复喷漆（示例）", amount: 1200, note: "含基础工时" },
  ],
  verifyJson: JSON.stringify({
    caseId: "SIM-02",
    synthetic: true,
    approvedAmount: 3000,
    deductible: 150,
    payoutAmount: 2850,
    clauseRef: "示范条款 A-04（示例）",
    repairChoice: "自主选择权保留",
    settlement: {
      payoutId: "PAY-SYNTH-8841",
      receiptId: "RCP-SYNTH-0092",
    },
  }, null, 2),
};

export const SCENES = [
  {
    "id": "s00",
    "no": "00",
    "part": 0,
    "partLabel": "开场",
    "title": "黑客松第二组亮相",
    "badge": "开场封面",
    "lines": [
      {
        "id": "A01",
        "role": "n",
        "pause": 0.5,
        "beat": "members",
        "text": "接下来是黑客松第二组作品汇报。我们组由乐曼、贺常红、张旭、刘晓茹、薛成龙、戴鼎、韩沛、李麟君组成。"
      },
      {
        "id": "A02",
        "role": "n",
        "pause": 1.1,
        "beat": "tagline",
        "text": "作品是一套基于人工智能的理赔服务管家，让理赔服务有速度、更有温度。"
      }
    ]
  },
  {
    "id": "s01",
    "no": "01",
    "part": 1,
    "partLabel": "痛点与共创",
    "title": "客户在等什么",
    "badge": "业务痛点",
    "lines": [
      {
        "id": "B01",
        "role": "n",
        "pause": 0.4,
        "beat": "anxious",
        "text": "小刮擦修车半天，车主最煎熬的是干等：照片清不清、谁来办、明天能不能用车。"
      },
      {
        "id": "B02",
        "role": "n",
        "pause": 0.9,
        "beat": "vision",
        "text": "换人还得重讲。我们的愿景，是让理赔服务有速度、更有温度，每一步都有人回应。"
      }
    ]
  },
  {
    "id": "s02",
    "no": "02",
    "part": 1,
    "partLabel": "痛点与共创",
    "title": "一张照片背后的共创",
    "badge": "五岗走查",
    "lines": [
      {
        "id": "B03",
        "role": "n",
        "pause": 0.4,
        "beat": "walkthrough",
        "text": "一张反光近照，五个岗位对照同一案例两端走查，把客户和内部补件清单拆清。"
      },
      {
        "id": "B04",
        "role": "n",
        "pause": 0.4,
        "beat": "mission",
        "text": "使命是让理赔从客户催着办，变成公司主动办。"
      },
      {
        "id": "B05",
        "role": "n",
        "pause": 0.9,
        "beat": "boundary",
        "text": "智能体把信息、任务与责任传给各岗位，相应岗位对专业判断和对客承诺负责。"
      }
    ]
  },
  {
    "id": "s03",
    "no": "03",
    "part": 1,
    "partLabel": "痛点与共创",
    "title": "怎么衡量变好了",
    "badge": "评价体系",
    "lines": [
      {
        "id": "B06",
        "role": "n",
        "pause": 0.4,
        "beat": "dualview",
        "text": "怎么衡量变好了？看客户少重复、进度可查，看专属管家一单看全。"
      },
      {
        "id": "B07",
        "role": "n",
        "pause": 1.2,
        "beat": "metrics",
        "text": "记下请求、认领、首次说清安排三个时间点，由客户为关怀、掌控、速度、便捷打分。"
      }
    ]
  },
  {
    "id": "s04",
    "no": "04",
    "part": 2,
    "partLabel": "AI 原生复盘",
    "title": "从一线痛点到双引擎方案",
    "badge": "方案收敛",
    "lines": [
      {
        "id": "C01",
        "role": "n",
        "pause": 0.4,
        "beat": "pains",
        "text": "开工前，我们瞄准三大痛点：自助错位、时效两头紧中间空，以及风控渗漏。"
      },
      {
        "id": "C02",
        "role": "n",
        "pause": 0.4,
        "beat": "interviews",
        "text": "团队把访谈做成技能，快速收回三十份一线需求与十份原型，经聚类收敛出克制方案。"
      },
      {
        "id": "C03",
        "role": "n",
        "pause": 0.9,
        "beat": "dualengine",
        "text": "确定性规则引擎守底线，国产大模型补温度；客户只对一个界面、一位真人。"
      }
    ]
  },
  {
    "id": "s05",
    "no": "05",
    "part": 2,
    "partLabel": "AI 原生复盘",
    "title": "人定方向，模型分工",
    "badge": "协作机制",
    "lines": [
      {
        "id": "C04",
        "role": "n",
        "pause": 0.4,
        "beat": "matrix",
        "text": "想法变系统，靠人管定义、拍板与验收，多工具、多模型按长板并行协作。"
      },
      {
        "id": "C05",
        "role": "n",
        "pause": 0.4,
        "beat": "pipeline",
        "text": "线上业务推理锁定国产大模型，无任务卡不开工，全部走独立分支评审合并。"
      },
      {
        "id": "C06",
        "role": "n",
        "pause": 0.9,
        "beat": "lock",
        "text": "严禁直接覆盖主干，高速迭代同时守住工程秩序。"
      }
    ]
  },
  {
    "id": "s06",
    "no": "06",
    "part": 2,
    "partLabel": "AI 原生复盘",
    "title": "手机调度多台电脑",
    "badge": "多机协同",
    "lines": [
      {
        "id": "C07",
        "role": "n",
        "pause": 0.4,
        "beat": "topology",
        "text": "手机和平板就是随身派工台，经加密组网协同调度多台开发机、测试机与云端主机。"
      },
      {
        "id": "C08",
        "role": "n",
        "pause": 0.9,
        "beat": "protocol",
        "text": "每条派单写清目标机器、操作边界和验收条件，结果原路回传、无缝接棒。"
      }
    ]
  },
  {
    "id": "s07",
    "no": "07",
    "part": 2,
    "partLabel": "AI 原生复盘",
    "title": "四道质量闸与合成边界",
    "badge": "质量护盾",
    "lines": [
      {
        "id": "C09",
        "role": "n",
        "pause": 0.4,
        "beat": "gates12",
        "text": "四道质量闸保底：自动化单测与架构决策记录把关，回答前由规则引擎硬过闸。"
      },
      {
        "id": "C10",
        "role": "n",
        "pause": 0.4,
        "beat": "gates34",
        "text": "敏感密钥隔离、脱敏扫描零命中，同核异壳架构经审批后可平滑对接企业微信。"
      },
      {
        "id": "C11",
        "role": "n",
        "pause": 0.4,
        "beat": "stats",
        "text": "首轮七十九小时四十二笔提交约三万行代码，现已验证同服十群与全流程闭环。"
      },
      {
        "id": "C12",
        "role": "n",
        "pause": 1.4,
        "beat": "boundary",
        "text": "以下为线上合成演练，效能靠试点验证。下面看三层创新实战！"
      }
    ]
  },
  {
    "id": "s08",
    "no": "08",
    "part": 3,
    "partLabel": "三端实战",
    "title": "客户侧：报案智能建群与自主拍照指引",
    "badge": "客户侧创新 · 上",
    "lines": [
      {
        "id": "D01",
        "role": "n",
        "pause": 0.4,
        "beat": "intro3",
        "text": "三端同屏：左看客户，中看专属管家，右看看板。先看客户侧。"
      },
      {
        "id": "D02",
        "role": "c",
        "pause": 0.4,
        "beat": "report",
        "text": "地库倒车蹭到柱子，尾灯刮了，人没事、车能开。"
      },
      {
        "id": "D03",
        "role": "a",
        "pause": 0.4,
        "beat": "greet",
        "text": "您好，我是安安。已确认安全智能建群并带入案情，进度实时通知。"
      },
      {
        "id": "D04",
        "role": "c",
        "pause": 0.4,
        "beat": "askPhoto",
        "text": "我选自助拍照。尾灯被撞了怎么拍，还要准备什么材料？"
      },
      {
        "id": "D05",
        "role": "a",
        "pause": 0.9,
        "beat": "photoGuide",
        "text": "安全位置拍一张全景和一两张近照，避开反光；再分步传驾驶证、行驶证就行。"
      }
    ]
  },
  {
    "id": "s09",
    "no": "09",
    "part": 3,
    "partLabel": "三端实战",
    "title": "客户侧：照片质量智能检测与单张补拍",
    "badge": "客户侧创新 · 下",
    "lines": [
      {
        "id": "D06",
        "role": "n",
        "pause": 0.4,
        "beat": "upload",
        "text": "客户传完两张示例照，视觉模型立刻检测质量并实时反馈。"
      },
      {
        "id": "D07",
        "role": "a",
        "pause": 0.4,
        "beat": "glare",
        "text": "全景合格已保留。尾灯近照反光强，避开反光只补这一张即可。"
      },
      {
        "id": "D08",
        "role": "c",
        "pause": 0.4,
        "beat": "rephoto",
        "text": "确实反光了，侧一点重拍了一张，清楚吗？"
      },
      {
        "id": "D09",
        "role": "a",
        "pause": 0.4,
        "beat": "passPhoto",
        "text": "过检！裂纹擦痕清晰，材料齐备，进度已更新，马上转定损。"
      },
      {
        "id": "D10",
        "role": "n",
        "pause": 0.9,
        "beat": "latency",
        "text": "检反光六百二十毫秒，复检五百四十毫秒。留住合格的，不折腾整套重拍。"
      }
    ]
  },
  {
    "id": "s10",
    "no": "10",
    "part": 3,
    "partLabel": "三端实战",
    "title": "管理侧：人工作业智能辅助与推修实演",
    "badge": "管理侧与推修",
    "lines": [
      {
        "id": "D11",
        "role": "n",
        "pause": 0.4,
        "beat": "focusStaff",
        "text": "切到管理侧，看智能如何辅助人工作业、稳住效率与合规。"
      },
      {
        "id": "D12",
        "role": "n",
        "pause": 0.4,
        "beat": "inbox",
        "text": "待办收件箱按紧迫度排序：投诉急单置顶，右栏实时秒表紧盯六十秒首次回应。"
      },
      {
        "id": "D13",
        "role": "w",
        "pause": 0.4,
        "beat": "atMenu",
        "text": "切回本案，查勘助手核对双证，维修助手匹配直赔网点。"
      },
      {
        "id": "D14",
        "role": "n",
        "pause": 0.4,
        "beat": "internalCard",
        "text": "关心、统筹、查勘、维修四位助手装进琥珀色内部卡，与客户群物理隔离、零泄漏。"
      },
      {
        "id": "D15",
        "role": "n",
        "pause": 0.4,
        "beat": "proposalSheet",
        "text": "能力先落推修场景：吸底提案打开毛玻璃抽屉，支持四档表达风格一键改写。"
      },
      {
        "id": "D16",
        "role": "n",
        "pause": 0.4,
        "beat": "complianceLock",
        "text": "无论怎么换语气，自主选择维修机构权益不变的合规底线自动锁死，一字不许删。"
      },
      {
        "id": "D17",
        "role": "w",
        "pause": 0.9,
        "beat": "proposalSent",
        "text": "为您整理了两家合作网点参考，含质保接车。您可自主选择维修机构，权益不变。"
      }
    ]
  },
  {
    "id": "s11",
    "no": "11",
    "part": 3,
    "partLabel": "三端实战",
    "title": "情绪转人工、分级督办、场景延展与闭环",
    "badge": "兜底与场景延展",
    "lines": [
      {
        "id": "D18",
        "role": "c",
        "pause": 0.4,
        "beat": "dispute",
        "text": "等半天了，到底赔多少、为啥扣免赔？我要找人工！"
      },
      {
        "id": "D19",
        "role": "n",
        "pause": 0.4,
        "beat": "r4Lock",
        "text": "自动识别异常与情绪，预警变红、安安静音转人工；核损前门禁锁死金额承诺。"
      },
      {
        "id": "D20",
        "role": "w",
        "pause": 0.4,
        "beat": "takeover",
        "text": "由我专人跟进。核损前不预估金额，我沿同一工单追查，核准立刻同步您。"
      },
      {
        "id": "D21",
        "role": "n",
        "pause": 0.4,
        "beat": "clock",
        "text": "超时分级预警升级：三小时到岗位、十八小时到经理、超二十四小时报分公司，督办可追溯。"
      },
      {
        "id": "D22",
        "role": "n",
        "pause": 0.4,
        "beat": "bill",
        "text": "核损后解锁透明示例账单：三千减免赔一百五，应赔两千八百五，附验真数据。"
      },
      {
        "id": "D23",
        "role": "n",
        "pause": 0.4,
        "beat": "triState",
        "text": "核赔、付款、回执三态分离，见合成到账回执才解锁报喜。"
      },
      {
        "id": "D24",
        "role": "w",
        "pause": 0.4,
        "beat": "paid",
        "text": "您的两千八百五十元赔款已到账，回执已发群内，祝出行平安。"
      },
      {
        "id": "D25",
        "role": "n",
        "pause": 0.8,
        "beat": "rating",
        "text": "依托规则引擎与知识库沉淀，能力可平滑延伸至推修、返修等更多车险服务场景。"
      },
      {
        "id": "D26",
        "role": "n",
        "pause": 1.2,
        "beat": "credits",
        "text": "车险理赔管家，让理赔服务有速度、更有温度！本演示由人工智能协作制成，感谢聆听。"
      }
    ]
  }
];

export function countSpokenUnits(text) {
  return (String(text).match(/[\u4e00-\u9fff0-9]/g) || []).length;
}

export function buildDefaultTimeline(scenesList = SCENES, cps = BASE_CPS) {
  const cues = [];
  let cursor = HEAD_SILENCE_SEC;
  scenesList.forEach((scene, sceneIndex) => {
    scene.lines.forEach((line, sceneCueIndex) => {
      const units = countSpokenUnits(line.text);
      const speech = Math.max(1.2, units / cps);
      const start = Math.round(cursor * 1000) / 1000;
      const speechEnd = Math.round((cursor + speech) * 1000) / 1000;
      const end = Math.round((cursor + speech + line.pause) * 1000) / 1000;
      cues.push({
        ...line,
        sceneId: scene.id,
        sceneIndex,
        sceneCueIndex,
        units,
        start,
        speechEnd,
        end,
      });
      cursor = end;
    });
  });
  return {
    source: "default",
    totalDuration: Math.round(cursor * 1000) / 1000,
    cues,
  };
}

export function resolveStatusUrl(pathname = "") {
  if (/^\/demos\/claimagent(?:-v4-(?:single|injury))?\/chat(?:\/|$)/.test(pathname)) {
    return "../status/status.json";
  }
  if (/^\/demos\/chat(?:-v4-(?:single|injury))?(?:\/|$)/.test(pathname)) {
    return "../claimagent/status/status.json";
  }
  return "../status/status.json";
}
