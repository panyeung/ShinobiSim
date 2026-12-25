// 由 npm run content 从 content/ 生成，不要手改。
import type { Additions } from '../engine/additions';

export const ADDITION_DATA: Additions = {
  "techniques": [
    {
      "id": "falling-tile",
      "name": "落瓦",
      "desc": "先响在屋檐上，人已经到了背后。",
      "skill": "taijutsu",
      "minXp": 420,
      "energy": 46,
      "hit": -200,
      "power": 48,
      "distances": [
        1
      ],
      "area": "head",
      "clan": null
    },
    {
      "id": "wet-straw",
      "name": "湿草烟",
      "desc": "点着一把湿草，白烟贴着地面漫过去。",
      "skill": "ninjutsu",
      "minXp": 260,
      "energy": 42,
      "hit": 350,
      "power": 5,
      "distances": [
        1,
        2
      ],
      "area": "torso",
      "clan": null
    }
  ],
  "creatures": [
    {
      "id": "lantern-ox",
      "name": "灯角牛",
      "desc": "两只角尖各亮着一点火，夜里远看像有人提灯赶路。",
      "provinces": [
        "p1",
        "p5",
        "p7"
      ],
      "might": 5200
    }
  ],
  "sites": [
    {
      "id": "eaves-shrine",
      "name": "倒檐祠",
      "desc": "屋檐朝下长进土里，门槛要抬头才看得见。",
      "provinces": [
        "p3",
        "p5"
      ],
      "ward": 4200,
      "held": {
        "name": "空香炉",
        "desc": "没有香，灰却一天比一天满。",
        "capability": "warding"
      },
      "relic": null,
      "realm": {
        "name": "檐下界",
        "desc": "雨从地上往屋檐里落，脚步声总比人先到。",
        "relic": {
          "name": "旧门闩",
          "desc": "插在哪里，哪里就像有一扇门。",
          "capability": "sealing"
        }
      }
    }
  ]
};
