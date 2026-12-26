// 由 npm run content 从 content/ 生成，不要手改。
import type { Additions } from '../engine/additions';

export const ADDITION_DATA: Additions = {
  "techniques": [
    {
      "id": "door-knock",
      "name": "叩门",
      "desc": "背后响起三下敲门声，忍不住要回头。",
      "skill": "genjutsu",
      "minXp": 280,
      "energy": 40,
      "hit": 400,
      "power": -10,
      "distances": [
        0,
        1,
        2
      ],
      "area": "torso",
      "clan": null
    },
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
      "id": "ramming-stake",
      "name": "夯桩",
      "desc": "肩先沉下去，整个人像夯锤一样落下。",
      "skill": "taijutsu",
      "minXp": 850,
      "energy": 68,
      "hit": -200,
      "power": 68,
      "distances": [
        0
      ],
      "area": "torso",
      "clan": null
    },
    {
      "id": "spilled-lamp",
      "name": "泼灯",
      "desc": "灯油泼成一道弧，火星紧追着落下。",
      "skill": "ninjutsu",
      "minXp": 850,
      "energy": 72,
      "hit": 100,
      "power": 40,
      "distances": [
        1,
        2
      ],
      "area": "arm",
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
  ],
  "places": [
    {
      "id": "bald-ridge",
      "name": "秃岭",
      "desc": "山上的树砍光了，只剩一地树桩，下雨时整面坡往下淌泥。",
      "terrain": "荒山",
      "roads": [
        {
          "to": "p1",
          "months": 2
        },
        {
          "to": "p4",
          "months": 2
        }
      ],
      "town": null
    },
    {
      "id": "reed-isle",
      "name": "苇洲",
      "desc": "江心一片沙洲，芦苇高过人头，涨水时只剩屋顶。",
      "terrain": "沙洲",
      "roads": [
        {
          "to": "p2",
          "months": 1
        },
        {
          "to": "p8",
          "months": 3
        }
      ],
      "town": {
        "name": "苇洲渡",
        "nation": "own",
        "clan": "c-reed",
        "food": 36,
        "materials": 10,
        "foodMade": 9,
        "foodUsed": 7,
        "materialsMade": 3,
        "materialsUsed": 3
      }
    }
  ],
  "clans": [
    {
      "id": "reed",
      "name": "苇原氏",
      "desc": "撑船为生，小孩先会游水，后会走路。",
      "home": "s-reed-isle",
      "bloodline": {
        "name": "潮息",
        "desc": "能在水下闭气一炷香。训练幻术时经验多一成。",
        "skill": "genjutsu"
      },
      "art": {
        "name": "没篙",
        "desc": "竹篙没进水里，再从对手脚边冒出来。",
        "skill": "taijutsu",
        "minXp": 400,
        "energy": 50,
        "hit": 200,
        "power": 35,
        "distances": [
          1
        ],
        "area": "leg"
      }
    }
  ],
  "pacts": [
    {
      "id": "night-bowl",
      "name": "守夜约",
      "desc": "入夜前把一碗热饭放在村口的石头上，天亮时碗空了，那一夜就没有东西进过村。",
      "patron": "creature",
      "with": null,
      "resource": "food",
      "tithe": 2,
      "term": 18,
      "power": 200,
      "gives": {
        "guard": 4
      }
    }
  ],
  "paths": [
    {
      "id": "unmelted-snow",
      "name": "不化雪",
      "desc": "雪落在肩上不化，赤脚走过冰河，脚趾也不红。",
      "asks": [
        {
          "holds": "warding"
        },
        {
          "skill": {
            "skill": "taijutsu",
            "xp": 600
          }
        }
      ],
      "grants": {
        "power": 300,
        "vigor": 40
      },
      "prime": 84
    }
  ]
};
