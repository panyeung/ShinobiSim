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
  ],
  "institutions": [
    {
      "id": "bath-house",
      "name": "汤屋",
      "desc": "竹管把山里的热水引到村口，门帘总是湿的。",
      "posts": [
        "汤主"
      ],
      "career": "healer",
      "food": 10,
      "materials": 3,
      "upkeep": 1,
      "needs": "k-hot-pipe",
      "gives": {
        "vigor": 40,
        "calm": 20
      }
    },
    {
      "id": "night-watch",
      "name": "更楼",
      "desc": "一座木楼立在村口，每更敲一下，听见的人翻个身接着睡。",
      "posts": [
        "更夫"
      ],
      "career": "warrior",
      "food": 8,
      "materials": 2,
      "upkeep": 1,
      "needs": null,
      "gives": {
        "guard": 3,
        "calm": 20
      }
    }
  ],
  "knowledge": [
    {
      "id": "burnt-soil",
      "name": "焙土",
      "desc": "冬天把田里的土堆起来烧过，开春再撒回去，虫子就少了。",
      "needs": [
        "k01"
      ],
      "points": 40,
      "materials": 1,
      "helps": {
        "at": "granary",
        "gives": {
          "food": 1
        }
      }
    },
    {
      "id": "hot-pipe",
      "name": "引汤",
      "desc": "竹节打通，外面裹三层稻草，热水走三里地还烫手。",
      "needs": [
        "k05"
      ],
      "points": 36,
      "materials": 2,
      "helps": null
    }
  ]
};
