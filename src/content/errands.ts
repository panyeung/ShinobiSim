// 由 npm run content 从 content/ 生成，不要手改。
import type { ErrandDef } from '../engine/errand';

export const ERRAND_DATA: readonly ErrandDef[] = [
  {
    "id": "build-wall",
    "title": "砌墙",
    "task": "把{town}一户人家倒了半边的石墙重新砌起来",
    "why": [
      "院子的石墙倒了半边，牲口只能拴在屋檐底下。",
      "石头还堆在墙根，大小都已经挑过了。",
      "主人说，墙要按旧缝垒，不然雨一冲就又歪。"
    ],
    "where": "home",
    "skill": null,
    "need": 0,
    "odds": 8500,
    "months": 1,
    "reward": 2,
    "done": {
      "text": "{me}把石墙砌齐了，主人在墙根种上了一排豆子。",
      "effects": {
        "renown": 5
      }
    },
    "failed": {
      "text": "{me}砌到一半墙又歪了，掉下来的石头砸伤了脚。",
      "effects": {
        "stress": 30,
        "hurt": 50
      }
    }
  },
  {
    "id": "dig-well",
    "title": "打井",
    "task": "在{place}的旱地上挖口能出水的井",
    "why": [
      "{town}的老井去年就干了，挑水的人要走一个时辰。",
      "井位已经用木桩钉好，只差有人下去挖。",
      "附近试过两处，挖到一人深都是干土。"
    ],
    "where": "home",
    "skill": null,
    "need": 0,
    "odds": 8000,
    "months": 2,
    "reward": 3,
    "done": {
      "text": "{me}挖通了井，水从井底慢慢冒上来，{town}的人第二天就排起了队。",
      "effects": {
        "renown": 8,
        "stress": -20
      }
    },
    "failed": {
      "text": "{me}挖到第七尺时井壁塌了下来，腰被压伤，井里还是一滴水也没有。",
      "effects": {
        "stress": 40,
        "hurt": 60
      }
    }
  },
  {
    "id": "mend-bridge",
    "title": "修桥",
    "task": "把{place}那座塌了半边的木桥修好",
    "why": [
      "桥面缺了七块板，赶集的人都在绕远路。",
      "上个月有一辆车卡在桥中间，车主到现在还没来取。",
      "{town}的木匠看过，说光换板子不够，桩子也得重新打。"
    ],
    "where": "home",
    "skill": "craft",
    "need": 60,
    "odds": 6500,
    "months": 2,
    "reward": 4,
    "done": {
      "text": "{me}修好了{place}的木桥，头一个走过去的是一只羊。",
      "effects": {
        "xp": 50,
        "renown": 10
      }
    },
    "failed": {
      "text": "{me}修的桥没有撑过第一场大水，{place}的人又绕起了远路。",
      "effects": {
        "xp": 20,
        "renown": -5,
        "stress": 60
      }
    }
  },
  {
    "id": "mix-medicine",
    "title": "配药",
    "task": "照方子把一剂药配齐，每味的分量要分毫不差",
    "why": [
      "{town}咳嗽的人一直不断，药柜已经见底。",
      "方子是早年一个游医留下的，每味药的分量都写在边上。",
      "药材要先晾干，再用小秤一味一味称出来。"
    ],
    "where": "home",
    "skill": "medicine",
    "need": 80,
    "odds": 6000,
    "months": 2,
    "reward": 4,
    "done": {
      "text": "{me}把药配齐了，药铺包好三十包，当天就分了出去。",
      "effects": {
        "xp": 40,
        "renown": 8
      }
    },
    "failed": {
      "text": "{me}把一味药的分量配错了，药包被退了回来，药铺的人重新称了一遍。",
      "effects": {
        "xp": 12,
        "stress": 20
      }
    }
  },
  {
    "id": "mountain-herbs",
    "title": "采药",
    "task": "到{place}采一批退热的草药",
    "why": [
      "{town}的药柜空了三格，郎中已经在用陈年的渣子。",
      "孩子们咳了一个多月，家里都在问还有没有药。"
    ],
    "where": "near",
    "skill": "medicine",
    "need": 40,
    "odds": 7000,
    "months": 1,
    "reward": 3,
    "done": {
      "text": "{me}从{place}背回两捆草药，{town}的屋檐下晾满了叶子。",
      "effects": {
        "xp": 40,
        "renown": 10
      }
    },
    "failed": {
      "text": "{me}在{place}认错了叶子，背回来的一筐都不能用。",
      "effects": {
        "xp": 20,
        "stress": 50
      }
    }
  },
  {
    "id": "night-granary",
    "title": "守仓",
    "task": "守住{town}的粮仓，直到新粮进门",
    "why": [
      "仓门上的锁换过两回，封条还是有人动过。",
      "剩下的粮食不多，管仓的人不敢合眼。"
    ],
    "where": "home",
    "skill": "combat",
    "need": 120,
    "odds": 6000,
    "months": 2,
    "reward": 4,
    "when": {
      "food": "short"
    },
    "done": {
      "text": "{me}在{town}的粮仓门口守到新粮进门，一袋也没有少。",
      "effects": {
        "xp": 40,
        "renown": 10,
        "stress": 40
      }
    },
    "failed": {
      "text": "{me}在{town}守仓时被人从背后打倒，醒来时少了几袋粮。",
      "effects": {
        "xp": 20,
        "hurt": 150,
        "food": -3
      }
    }
  }
];
