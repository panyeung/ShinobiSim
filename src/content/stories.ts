// 由 npm run content 从 content/ 生成，不要手改。
import type { StoryDef } from '../engine/story';

export const STORY_DATA: readonly StoryDef[] = [
  {
    "id": "borrowed-blade",
    "title": "借出去的刀",
    "opening": {
      "from": 216,
      "to": 660,
      "chance": 300
    },
    "roles": {
      "friend": {
        "cast": "friend",
        "gone": "relic"
      }
    },
    "first": "knock",
    "steps": {
      "knock": {
        "kind": "choice",
        "text": "{friend}深夜来敲门，想借你的刀，天亮以前就要。问起用处，只说不方便讲。",
        "months": 2,
        "late": {
          "past": "{friend}在门外站了很久，{me}没有应声。",
          "effects": {
            "theirs": {
              "trust": -400
            }
          },
          "next": "cold"
        },
        "options": [
          {
            "id": "lend",
            "label": "把刀递过去",
            "past": "{friend}深夜来借刀，{me}什么也没有问，把刀递了过去。",
            "effects": {
              "temper": {
                "loyalty": 150
              },
              "theirs": {
                "trust": 800,
                "obligation": 1000
              }
            },
            "next": "away"
          },
          {
            "id": "ask",
            "label": "不说清楚就不借",
            "past": "{friend}深夜来借刀，{me}要对方先把话说清楚。",
            "effects": {
              "theirs": {
                "trust": -200
              }
            },
            "next": "reason"
          },
          {
            "id": "refuse",
            "label": "说刀不在手边",
            "past": "{friend}深夜来借刀，{me}说刀不在手边。",
            "effects": {
              "theirs": {
                "trust": -600,
                "affection": -300
              },
              "stress": 60
            },
            "next": "cold"
          }
        ]
      },
      "reason": {
        "kind": "choice",
        "text": "{friend}低着头说，旧日的债主扣下了自己的徒弟，天一亮就要带走。去要人的话，多半说不通道理。",
        "months": 2,
        "options": [
          {
            "id": "together",
            "label": "提上刀，一起去",
            "past": "{me}提上刀，和{friend}一起出了门。",
            "effects": {
              "theirs": {
                "trust": 1000,
                "affection": 600
              }
            },
            "next": "bridge"
          },
          {
            "id": "lend",
            "label": "把刀借出去，自己留下",
            "past": "{me}听完缘由，把刀借给了{friend}，自己留在屋里。",
            "effects": {
              "theirs": {
                "obligation": 600
              },
              "stress": 60
            },
            "next": "away"
          },
          {
            "id": "coins",
            "label": "拿出两枚钱，劝对方去赎人",
            "past": "{me}拿出两枚钱，劝{friend}先去把人赎回来。",
            "effects": {
              "temper": {
                "caution": 150
              },
              "theirs": {
                "trust": 600,
                "obligation": 800
              },
              "coins": {
                "with": "other",
                "pay": 2
              }
            },
            "next": "ransom"
          }
        ]
      },
      "bridge": {
        "kind": "test",
        "text": "三个人守在桥头，徒弟被绑在桥栏上。河水很响，天快亮了。",
        "months": 2,
        "late": {
          "past": "{me}到了桥头，终究没有动手。天亮以后，人被带走了。",
          "effects": {
            "theirs": {
              "trust": -600
            },
            "stress": 100
          },
          "next": "cold"
        },
        "label": "从桥下摸过去",
        "use": "agi",
        "hard": "fair",
        "pass": {
          "past": "{me}和{friend}从桥下摸过去，趁着水声割断绳子，把人带了出来。",
          "effects": {
            "theirs": {
              "affection": 800,
              "obligation": 1000
            },
            "xp": {
              "skill": "taijutsu",
              "amount": 40
            }
          },
          "next": "years"
        },
        "fail": {
          "past": "{me}在桥下踩翻了石头，和{friend}一起挨了一顿打，才把人抢出来。",
          "effects": {
            "theirs": {
              "affection": 1000,
              "obligation": 1200
            },
            "hurt": 200
          },
          "next": "years"
        }
      },
      "away": {
        "kind": "wait",
        "text": "刀架空着。外面有什么动静，你都会先往那边看一眼。",
        "months": 1,
        "then": {
          "past": "{friend}把刀还给了{me}，刀刃上多了一道缺口。",
          "next": "notch"
        }
      },
      "notch": {
        "kind": "choice",
        "text": "缺口磨不平。几天以后有人上门打听：桥头伤了人，那一夜，你的刀在哪里？",
        "options": [
          {
            "id": "shield",
            "label": "说刀一直在自己手里",
            "past": "有人来查桥头伤人的事，{me}说那一夜刀一直在自己手里。",
            "effects": {
              "temper": {
                "loyalty": 250
              },
              "renown": -30,
              "theirs": {
                "trust": 1000,
                "affection": 800,
                "obligation": 1500
              }
            },
            "next": "years"
          },
          {
            "id": "tell",
            "label": "说借给了{friend}",
            "past": "有人来查桥头伤人的事，{me}说那一夜刀借给了{friend}。",
            "effects": {
              "renown": 15,
              "theirs": {
                "trust": -900,
                "affection": -900,
                "rivalry": 800
              },
              "stress": 80
            },
            "next": "exile"
          },
          {
            "id": "silent",
            "label": "什么也不说，关上门",
            "past": "有人来查桥头伤人的事，{me}一句话也没有说，关上了门。",
            "effects": {
              "renown": -10,
              "stress": 60
            },
            "next": "years"
          }
        ]
      },
      "exile": {
        "kind": "wait",
        "text": "{friend}赔光了家当，和你在路上遇见时，会先一步走到对面去。",
        "months": 14,
        "then": {
          "past": "过了一年多，{friend}登门来找{me}，手里拿着两把木刀。",
          "next": "wooden"
        }
      },
      "wooden": {
        "kind": "fight",
        "text": "{friend}把一把木刀放在你脚边，说打一场，打完就算清了。",
        "months": 8,
        "late": {
          "past": "木刀在{me}门口放了几个月，后来不见了。",
          "effects": {
            "stress": 80
          },
          "next": "apart"
        },
        "role": "friend",
        "mode": "sparring",
        "win": {
          "past": "{me}用木刀赢了{friend}。对方坐在地上，忽然笑了出来。",
          "effects": {
            "theirs": {
              "rivalry": -1500,
              "affection": 800,
              "trust": 600
            }
          },
          "next": "even"
        },
        "lose": {
          "past": "{me}被{friend}的木刀打倒在地。对方看了一会儿，伸手来扶。",
          "effects": {
            "theirs": {
              "rivalry": -2000,
              "affection": 1000,
              "trust": 800
            }
          },
          "next": "even"
        },
        "draw": {
          "past": "{me}和{friend}打到谁也抬不起手，木刀断了一把。",
          "effects": {
            "theirs": {
              "rivalry": -1800,
              "affection": 1000,
              "trust": 800
            }
          },
          "next": "even"
        }
      },
      "ransom": {
        "kind": "wait",
        "text": "徒弟赎回来了。{friend}开始替人搬货，说要一枚一枚地还你。",
        "months": 6,
        "then": {
          "past": "{friend}把钱还给了{me}，用旧布包着。",
          "effects": {
            "coins": {
              "with": "other",
              "pay": -2
            }
          },
          "next": "cloth"
        }
      },
      "years": {
        "kind": "wait",
        "text": "那一夜的事，你和{friend}谁也没有再提。",
        "months": 18,
        "then": {
          "past": "{friend}的徒弟出了师，头一件自己打的东西送到了{me}门上。",
          "next": "gift"
        }
      },
      "gift": {
        "kind": "choice",
        "text": "布里包着一把新刀，尺寸和你那把一样。{friend}站在院外，没有进来。",
        "options": [
          {
            "id": "swap",
            "label": "收下，把旧刀送给{friend}",
            "past": "{me}收下新刀，把有缺口的旧刀送给了{friend}。",
            "effects": {
              "mine": {
                "affection": 800,
                "trust": 800
              },
              "theirs": {
                "affection": 1000,
                "trust": 1000
              }
            },
            "next": "brothers"
          },
          {
            "id": "keep",
            "label": "退回去，说旧刀还能用",
            "past": "{me}把新刀退了回去，说旧刀还能用。",
            "effects": {
              "temper": {
                "ambition": -200
              },
              "theirs": {
                "obligation": 500
              }
            },
            "next": "old"
          }
        ]
      },
      "brothers": {
        "kind": "end",
        "title": "两把刀",
        "text": "{me}与{friend}各自挂着对方的一把刀，桥头那一夜的事从此不必再说。",
        "effects": {
          "renown": 10,
          "stress": -120
        },
        "epilogue": "两把刀都很少出鞘。"
      },
      "old": {
        "kind": "end",
        "title": "旧刀",
        "text": "{me}一直用着那把有缺口的刀，有人问起，只说是年轻时不小心。",
        "effects": {
          "stress": -60
        }
      },
      "even": {
        "kind": "end",
        "title": "清了",
        "text": "{me}与{friend}用木刀打了一场，把借刀的旧账算清了。",
        "effects": {
          "stress": -100
        }
      },
      "apart": {
        "kind": "end",
        "title": "对面的路",
        "text": "{me}说出了借刀的人，与{friend}从此各走路的一边。",
        "effects": {
          "theirs": {
            "affection": -500
          }
        }
      },
      "cloth": {
        "kind": "end",
        "title": "旧布",
        "text": "{me}用两枚钱替{friend}了结了一桩旧债，刀始终没有出门。",
        "effects": {
          "theirs": {
            "trust": 600
          },
          "stress": -60
        }
      },
      "cold": {
        "kind": "end",
        "title": "空出来的位子",
        "text": "{me}没有帮上那一夜的{friend}。后来常坐的那张桌子，对面总是空着。",
        "effects": {
          "theirs": {
            "affection": -600
          }
        }
      },
      "relic": {
        "kind": "end",
        "title": "缺了一个人",
        "text": "{friend}走了，那一夜借刀的缘由，从此只剩{me}还记得。",
        "effects": {
          "stress": 80
        }
      }
    }
  },
  {
    "id": "buried-jar",
    "title": "埋下的酒",
    "opening": {
      "from": 216,
      "to": 540,
      "when": {
        "season": {
          "from": 9,
          "to": 11
        }
      },
      "chance": 300
    },
    "roles": {
      "guest": {
        "cast": "neighbour",
        "gone": "alone"
      }
    },
    "heir": true,
    "first": "bury",
    "steps": {
      "bury": {
        "kind": "choice",
        "text": "新酿的酒剩下最后一坛。{guest}路过，帮你在院角挖了坑，两人在封泥上各按了一个手印。约在哪一年开？",
        "options": [
          {
            "id": "three",
            "label": "三年",
            "past": "{me}与{guest}在院角埋下一坛酒，约好三年后开封。",
            "effects": {
              "theirs": {
                "affection": 300,
                "trust": 200
              }
            },
            "next": "short"
          },
          {
            "id": "ten",
            "label": "十年",
            "past": "{me}与{guest}在院角埋下一坛酒，约好十年后开封。",
            "effects": {
              "theirs": {
                "affection": 500,
                "trust": 300
              }
            },
            "next": "long"
          },
          {
            "id": "now",
            "label": "不等了，今晚就喝掉",
            "past": "{me}与{guest}没有等，当晚就把酒喝完了。",
            "effects": {
              "mine": {
                "affection": 400
              },
              "theirs": {
                "affection": 600
              },
              "stress": -120
            },
            "next": "tonight"
          }
        ]
      },
      "short": {
        "kind": "wait",
        "text": "院角的土慢慢平了，长出一小片草。",
        "months": 36,
        "then": {
          "past": "三年到了，{me}挖开院角，封泥上的两个手印还在。",
          "next": "seal"
        }
      },
      "long": {
        "kind": "wait",
        "text": "院角长起一棵小树，根大概已经抱住了坛子。",
        "months": 120,
        "then": {
          "past": "十年到了，{me}挖开院角，树根把酒坛抱得很紧，两个手印还在。",
          "effects": {
            "stress": -40
          },
          "next": "seal"
        }
      },
      "seal": {
        "kind": "choice",
        "text": "酒坛擦干净了，摆在桌上。封泥上一大一小两个手印，另一个是{guest}的。",
        "options": [
          {
            "id": "seek",
            "label": "带上酒去找{guest}",
            "past": "{me}抱着酒坛，出门去找{guest}。",
            "next": "visit"
          },
          {
            "id": "sell",
            "label": "卖给镇上的酒肆",
            "past": "{me}把埋了多年的酒卖给了镇上的酒肆。",
            "effects": {
              "coins": {
                "with": "town",
                "pay": -3
              }
            },
            "next": "sold"
          },
          {
            "id": "rebury",
            "label": "再埋回去",
            "past": "{me}看了看两个手印，把酒坛又埋了回去。",
            "effects": {
              "temper": {
                "caution": 150
              }
            },
            "next": "under"
          }
        ]
      },
      "visit": {
        "kind": "travel",
        "text": "要当面开这坛酒，得先找到{guest}。",
        "months": 12,
        "late": {
          "past": "{me}抱着酒坛走了几趟，总没有遇上{guest}。",
          "next": "under"
        },
        "to": "{guest}",
        "arrive": {
          "past": "{me}把酒坛放在{guest}面前。对方看着封泥，过了一会儿才认出自己的手印。",
          "effects": {
            "theirs": {
              "affection": 800,
              "trust": 500
            }
          },
          "next": "cup"
        }
      },
      "cup": {
        "kind": "choice",
        "text": "酒倒出来只剩半坛，颜色很深。{guest}端起碗，问你这些年过得怎么样。",
        "options": [
          {
            "id": "well",
            "label": "说都好",
            "past": "{guest}问起这些年，{me}说都好。",
            "effects": {
              "stress": -60
            },
            "next": "drunk"
          },
          {
            "id": "all",
            "label": "从头说起",
            "past": "{guest}问起这些年，{me}从头说起，说到了天亮。",
            "effects": {
              "mine": {
                "trust": 800,
                "affection": 800
              },
              "theirs": {
                "trust": 800,
                "affection": 800
              },
              "stress": -200
            },
            "next": "drunk"
          }
        ]
      },
      "alone": {
        "kind": "choice",
        "text": "{guest}过世的消息传来，那坛酒的封泥上，还留着两个人的手印。",
        "options": [
          {
            "id": "pour",
            "label": "开坛，在坟前倒一半",
            "past": "{me}抱着那坛酒，在{guest}坟前倒了一半，自己喝了一半。",
            "effects": {
              "temper": {
                "empathy": 200
              },
              "stress": -80
            },
            "next": "half"
          },
          {
            "id": "leave",
            "label": "让它一直埋着",
            "past": "{me}没有动那坛酒。",
            "effects": {
              "stress": 60
            },
            "next": "under"
          }
        ]
      },
      "tonight": {
        "kind": "end",
        "title": "当晚",
        "text": "{me}与{guest}在院里喝光了最后一坛酒，第二天谁也想不起说过什么。"
      },
      "sold": {
        "kind": "end",
        "title": "三枚钱",
        "text": "{me}卖掉了与{guest}一起埋下的酒，封泥上的手印也跟着去了酒肆。",
        "effects": {
          "stress": 40
        }
      },
      "under": {
        "kind": "end",
        "title": "还在土里",
        "text": "{me}与{guest}埋下的那坛酒，至今还在院角的土里。",
        "epilogue": "后来住进这院子的人，都听说过它，谁也没有去挖。"
      },
      "drunk": {
        "kind": "end",
        "title": "半坛酒",
        "text": "{me}与{guest}喝完了埋下多年的酒，空坛子留着养了一枝花。",
        "effects": {
          "renown": 5
        }
      },
      "half": {
        "kind": "end",
        "title": "一人一半",
        "text": "{me}把与{guest}一起埋下的酒，分了一半给坟前的土。",
        "effects": {
          "stress": -40
        }
      }
    }
  },
  {
    "id": "late-letter",
    "title": "迟到的信",
    "opening": {
      "from": 192,
      "to": 720,
      "when": {
        "not": {
          "in_province": {
            "province": "p4"
          }
        }
      },
      "chance": 300
    },
    "roles": {},
    "first": "find",
    "steps": {
      "find": {
        "kind": "choice",
        "text": "旧货摊上买来的皮囊，夹层里缝着一封信。封口完好，上面写着送往霜岭，落款是三十年前的冬天。",
        "options": [
          {
            "id": "carry",
            "label": "替写信的人送到",
            "past": "{me}在旧皮囊里发现一封三十年前的信，决定替人送到。",
            "effects": {
              "temper": {
                "loyalty": 150
              }
            },
            "next": "road"
          },
          {
            "id": "open",
            "label": "拆开看看",
            "past": "{me}拆开了旧皮囊里那封不属于自己的信。",
            "effects": {
              "temper": {
                "curiosity": 150
              }
            },
            "next": "read"
          },
          {
            "id": "sew",
            "label": "缝回去，当没看见",
            "past": "{me}把一封旧信缝回了皮囊的夹层。",
            "effects": {
              "stress": 40
            },
            "next": "hang"
          }
        ]
      },
      "read": {
        "kind": "choice",
        "text": "信上只有四个字：不必等我。墨迹在最后一笔洇开，像是停了很久。",
        "options": [
          {
            "id": "carry",
            "label": "重新封好，送去霜岭",
            "past": "{me}重新封好那封信，往霜岭去。",
            "next": "road"
          },
          {
            "id": "burn",
            "label": "就着灯火烧掉",
            "past": "{me}把读过的信凑近了灯火。",
            "effects": {
              "stress": -40
            },
            "next": "burnt"
          }
        ]
      },
      "hang": {
        "kind": "wait",
        "text": "皮囊挂在门后。每次出门，手都会碰到夹层里那一点硬的地方。",
        "months": 7,
        "then": {
          "past": "皮囊开了线，那封旧信自己掉了出来，落在{me}脚边。",
          "next": "again"
        }
      },
      "again": {
        "kind": "choice",
        "text": "信封上的字被汗水洇掉了一半，再过一年，恐怕连地名也认不出了。",
        "options": [
          {
            "id": "carry",
            "label": "趁还认得，送到霜岭去",
            "past": "{me}捡起掉出来的旧信，决定送到霜岭去。",
            "next": "road"
          },
          {
            "id": "chest",
            "label": "压到箱底",
            "past": "{me}捡起掉出来的旧信，压到了箱底。",
            "effects": {
              "stress": 40
            },
            "next": "sewn"
          }
        ]
      },
      "road": {
        "kind": "travel",
        "text": "信要送到{place}。三十年过去，不知道那户人家还在不在。",
        "months": 18,
        "late": {
          "past": "{me}始终没有动身，那封信一直压在箱底。",
          "next": "sewn"
        },
        "to": "p4",
        "arrive": {
          "past": "{me}带着旧信走进{place}，逢人便问收信人的名字。",
          "next": "ask"
        }
      },
      "ask": {
        "kind": "test",
        "text": "没有人记得这个名字。主事的屋里堆着雪灾以前的旧户册，虫蛀了一半，字迹也淡了。",
        "label": "一页一页地找",
        "use": "foc",
        "hard": "fair",
        "pass": {
          "past": "{me}在虫蛀的旧户册里找到了收信人的名字。",
          "effects": {
            "xp": {
              "skill": "scholarship",
              "amount": 30
            }
          },
          "next": "lamp"
        },
        "fail": {
          "past": "{me}翻完了{place}的旧户册，没有找到收信人。",
          "effects": {
            "stress": 40
          },
          "next": "snow"
        }
      },
      "snow": {
        "kind": "choice",
        "text": "天气转坏，再不走就要被雪封在山里。有个孩子说，山背后还有一户人家，要等雪化才上得去。",
        "options": [
          {
            "id": "stay",
            "label": "等雪化了再找",
            "past": "{me}决定等到雪化。",
            "effects": {
              "temper": {
                "loyalty": 100
              }
            },
            "next": "thaw"
          },
          {
            "id": "cairn",
            "label": "把信压在村口的石堆下",
            "past": "{me}把信压在{place}村口的石堆下，下了山。",
            "next": "stone"
          }
        ]
      },
      "thaw": {
        "kind": "wait",
        "text": "雪一层一层地落，山背后那点灯火有时看得见，有时看不见。",
        "months": 4,
        "then": {
          "past": "雪化了，{me}沿着露出来的石阶上了山。",
          "next": "lamp"
        }
      },
      "lamp": {
        "kind": "choice",
        "text": "收信的老人还在，眼睛已经看不见了。檐下点着一盏灯，说是给一个人留的。老人把信贴在胸口，请你念出来。信上只有四个字：不必等我。",
        "options": [
          {
            "id": "truth",
            "label": "照着念",
            "past": "{me}把信上的四个字照着念了。",
            "effects": {
              "temper": {
                "loyalty": 100
              },
              "stress": 80
            },
            "next": "dark"
          },
          {
            "id": "lie",
            "label": "念成：等我回来",
            "past": "{me}看着那四个字，念成了另外四个字：等我回来。",
            "effects": {
              "temper": {
                "empathy": 200
              },
              "stress": 120
            },
            "next": "winter"
          },
          {
            "id": "mute",
            "label": "说自己不识字",
            "past": "{me}说自己不识字，把信放在了老人手边。",
            "effects": {
              "temper": {
                "caution": 150
              },
              "stress": 60
            },
            "next": "unread"
          }
        ]
      },
      "winter": {
        "kind": "wait",
        "text": "老人托你带些灯油上山，说今年冬天要把灯点得亮一些。",
        "months": 10,
        "then": {
          "past": "{place}有人捎来口信，说山上的老人过世了。",
          "next": "lit"
        }
      },
      "sewn": {
        "kind": "end",
        "title": "没有寄出的信",
        "text": "那封写给霜岭的信留在{me}手里，再也没有送到。"
      },
      "burnt": {
        "kind": "end",
        "title": "灯下的灰",
        "text": "{me}烧掉了一封别人等了三十年的信，没有对谁提起。",
        "effects": {
          "stress": 60
        }
      },
      "stone": {
        "kind": "end",
        "title": "石堆下",
        "text": "{me}把一封三十年前的信留在霜岭的石堆下，等认得名字的人路过。",
        "effects": {
          "renown": 5
        }
      },
      "dark": {
        "kind": "end",
        "title": "灯灭了",
        "text": "听{me}念完迟到三十年的信，霜岭的老人坐了很久，起身吹灭了檐下的灯。",
        "effects": {
          "renown": 20,
          "stress": -60
        },
        "epilogue": "开春以后，有人看见老人搬到山下，和别人住在了一起。"
      },
      "lit": {
        "kind": "end",
        "title": "灯还亮着",
        "text": "霜岭的老人守着{me}念错的那封信过了最后一个冬天，走的时候檐下的灯还亮着。",
        "effects": {
          "renown": 10,
          "stress": 60
        },
        "epilogue": "那四个字究竟是什么，只有{me}知道。"
      },
      "unread": {
        "kind": "end",
        "title": "不识字的人",
        "text": "{me}把迟到三十年的信送到了霜岭，没有说出信上写了什么。",
        "effects": {
          "renown": 15
        },
        "epilogue": "听说后来凡有过路的人，老人都会请人进屋坐一坐，却再也没有请谁念信。"
      }
    }
  }
];
