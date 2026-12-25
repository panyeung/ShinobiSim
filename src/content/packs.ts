// 由 npm run content 从 content/ 生成，不要手改。
import type { Mod } from '../mods/schema';

export const PACKS: readonly Mod[] = [
  {
    "format": "shinobi-mod",
    "formatVersion": 1,
    "manifest": {
      "id": "mod-far-seasons",
      "version": "1.0.0",
      "title": "四方岁时",
      "summary": "各地有各地的时节：渡津的河灯、霜岭的封山雪、赤沙的风暴、风见原的纸鸢，还有钟泽夜里的钟声。走到那里，赶上那个季节，才会遇到。",
      "author": "忍者编年史",
      "license": "CC-BY-4.0",
      "kind": "addon",
      "engine": {
        "min": "1.3.0",
        "below": "2.0.0"
      },
      "dependencies": [],
      "conflicts": [],
      "loadAfter": [],
      "permissions": [
        "change-life"
      ]
    },
    "definitions": [
      {
        "type": "life",
        "id": "lantern",
        "title": "渡津河灯",
        "body": "入秋后的头一个晴夜，渡津的人都到河边放灯。摊主递来一盏空白的，问你要写谁的名字。",
        "from": 120,
        "to": 9999,
        "every": 96,
        "cast": null,
        "when": {
          "all": [
            {
              "in_province": {
                "province": "p2"
              }
            },
            {
              "season": {
                "from": 7,
                "to": 11
              }
            }
          ]
        },
        "kind": "stage",
        "options": [
          {
            "id": "name",
            "label": "写上已经不在的人",
            "past": "{me}在渡津的河灯上写了一个很久没人提起的名字。",
            "lean": {
              "loyalty": 1000,
              "empathy": 600
            },
            "effects": {
              "temper": {
                "loyalty": 200
              },
              "stress": -120
            },
            "echo": {
              "after": 36,
              "spread": 48,
              "text": "{me}在下游的芦苇里看见一盏旧河灯，上面的字已经化开了，还认得出是自己的笔迹。",
              "effects": {
                "temper": {
                  "empathy": 200
                },
                "stress": -100
              }
            }
          },
          {
            "id": "write",
            "label": "坐下来，替不识字的人写",
            "past": "{me}在渡津河边替人写了一夜的灯。",
            "lean": {
              "empathy": 1000,
              "curiosity": 400
            },
            "effects": {
              "renown": 10,
              "energy": 100,
              "xp": {
                "skill": "scholarship",
                "amount": 50
              }
            },
            "echo": {
              "after": 24,
              "spread": 60,
              "text": "渡口有人认出{me}，说当年那盏灯上的字，家里人一直记着。",
              "effects": {
                "renown": 15,
                "stress": -80
              }
            }
          },
          {
            "id": "self",
            "label": "写上自己的名字",
            "past": "{me}放了一盏写着自己名字的河灯，看着它漂远。",
            "lean": {
              "ambition": 1100
            },
            "effects": {
              "temper": {
                "ambition": 250
              },
              "stress": 30
            }
          }
        ]
      },
      {
        "type": "life",
        "id": "snow",
        "title": "霜岭封山",
        "body": "雪下了三天，山路断了。{other}家的烟囱早上没有冒烟。",
        "from": 180,
        "to": 9999,
        "every": 96,
        "cast": "neighbour",
        "when": {
          "all": [
            {
              "in_province": {
                "province": "p4"
              }
            },
            {
              "season": {
                "from": 10,
                "to": 3
              }
            }
          ]
        },
        "kind": "stage",
        "options": [
          {
            "id": "dig",
            "label": "铲开雪，过去看看",
            "past": "大雪封山，{me}铲开一条路，去看{other}是否平安。",
            "lean": {
              "empathy": 1100
            },
            "effects": {
              "renown": 10,
              "mine": {
                "affection": 300
              },
              "theirs": {
                "trust": 900,
                "affection": 700,
                "obligation": 500
              },
              "energy": 200
            },
            "echo": {
              "after": 12,
              "spread": 36,
              "text": "又一年封山，{other}一早就把{me}门前的雪铲净了。",
              "effects": {
                "mine": {
                  "trust": 600,
                  "affection": 400
                },
                "stress": -120
              },
              "alone": {
                "text": "又一年封山，{me}望着{other}那间空屋，烟囱上积了厚厚的雪。",
                "effects": {
                  "temper": {
                    "empathy": 200
                  },
                  "stress": 60
                }
              }
            }
          },
          {
            "id": "shout",
            "label": "隔着雪喊几声",
            "past": "{me}隔着大雪喊{other}，听到回应才放下心。",
            "lean": {
              "caution": 900
            },
            "effects": {
              "theirs": {
                "affection": 200
              }
            }
          },
          {
            "id": "shut",
            "label": "先顾好自己的柴火",
            "past": "大雪封山，{me}守着自己的柴火，没有去管{other}。",
            "lean": {
              "ambition": 700,
              "caution": 400
            },
            "effects": {
              "theirs": {
                "trust": -500,
                "rivalry": 300
              },
              "stress": 60
            }
          }
        ]
      },
      {
        "type": "life",
        "id": "sandstorm",
        "title": "赤沙风暴",
        "body": "天边立起一道赭红的墙，镇上的人纷纷关门。有人说，{other}还在外头。",
        "from": 192,
        "to": 780,
        "every": 96,
        "cast": "neighbour",
        "when": {
          "all": [
            {
              "in_province": {
                "province": "p6"
              }
            },
            {
              "season": {
                "from": 2,
                "to": 7
              }
            }
          ]
        },
        "kind": "stage",
        "options": [
          {
            "id": "search",
            "label": "蒙上脸，出去找",
            "past": "{me}顶着风沙出镇，把{other}领了回来。",
            "lean": {
              "empathy": 700,
              "ambition": 600
            },
            "effects": {
              "renown": 25,
              "theirs": {
                "trust": 1500,
                "affection": 900,
                "obligation": 1200
              },
              "energy": 200,
              "hurt": 80
            },
            "echo": {
              "after": 18,
              "spread": 48,
              "text": "{other}说起那场风沙，把{me}拉到桌边，非要再敬一碗。",
              "effects": {
                "renown": 10,
                "mine": {
                  "affection": 600
                },
                "stress": -100
              },
              "legacy": "有人登门，说{from}当年顶着风沙救过{other}，这份情要还给{me}。"
            }
          },
          {
            "id": "gong",
            "label": "在镇口敲锣引路",
            "past": "风沙里，{me}在镇口敲了半天的锣，{other}循着声音走了回来。",
            "lean": {
              "caution": 900,
              "empathy": 500
            },
            "effects": {
              "renown": 10,
              "theirs": {
                "trust": 700,
                "obligation": 400
              },
              "energy": 80
            }
          },
          {
            "id": "wait",
            "label": "关门，等风停",
            "past": "{me}关上门等风停。{other}自己摸了回来，一句话也没说。",
            "lean": {
              "caution": 700
            },
            "effects": {
              "theirs": {
                "trust": -600,
                "rivalry": 400
              },
              "stress": 90
            }
          }
        ]
      },
      {
        "type": "life",
        "id": "kite",
        "title": "风见原的纸鸢",
        "body": "春风起了，草原上满是纸鸢。{other}扎了一只大的，说一个人放不起来。",
        "from": 96,
        "to": 9999,
        "every": 96,
        "cast": "friend",
        "when": {
          "all": [
            {
              "in_province": {
                "province": "p1"
              }
            },
            {
              "season": {
                "from": 1,
                "to": 5
              }
            }
          ]
        },
        "kind": "stage",
        "options": [
          {
            "id": "fly",
            "label": "一起放上去",
            "past": "{me}和{other}在风见原放了一下午的纸鸢。",
            "lean": {
              "empathy": 700,
              "curiosity": 700
            },
            "effects": {
              "mine": {
                "affection": 600
              },
              "theirs": {
                "affection": 800
              },
              "stress": -150
            }
          },
          {
            "id": "race",
            "label": "自己也扎一只，比比谁高",
            "past": "{me}和{other}比谁的纸鸢飞得高，绳子缠在了一起。",
            "lean": {
              "ambition": 1100
            },
            "effects": {
              "mine": {
                "rivalry": 200
              },
              "theirs": {
                "affection": 300,
                "rivalry": 200
              },
              "stress": -60,
              "xp": {
                "skill": "craft",
                "amount": 40
              }
            }
          },
          {
            "id": "cut",
            "label": "劝{other}放开手里的线",
            "past": "{me}劝{other}松了手，两个人看着纸鸢飞出了草原。",
            "lean": {
              "loyalty": 500,
              "curiosity": 600
            },
            "effects": {
              "temper": {
                "curiosity": 200
              },
              "theirs": {
                "trust": 400
              },
              "stress": -80
            }
          }
        ]
      },
      {
        "type": "life",
        "id": "bell",
        "title": "钟泽夜钟",
        "body": "雾里传来一声钟响。这片沼泽里没有寺，也没有人家。",
        "from": 168,
        "to": 9999,
        "every": null,
        "cast": null,
        "when": {
          "in_province": {
            "province": "p7"
          }
        },
        "kind": "stage",
        "options": [
          {
            "id": "follow",
            "label": "循着钟声走进雾里",
            "past": "{me}循着钟声走进了钟泽的雾里。",
            "lean": {
              "curiosity": 1200
            },
            "effects": {
              "temper": {
                "curiosity": 200
              },
              "energy": 150,
              "hurt": 60
            },
            "echo": {
              "after": 2,
              "spread": 6,
              "text": "",
              "effects": {},
              "next": "bronze"
            }
          },
          {
            "id": "count",
            "label": "记下时辰，数它响几声",
            "past": "{me}在钟泽守了一夜，记下钟响的时辰。",
            "lean": {
              "caution": 700,
              "curiosity": 400
            },
            "effects": {
              "xp": {
                "skill": "scholarship",
                "amount": 60
              }
            },
            "echo": {
              "after": 12,
              "spread": 24,
              "text": "{me}翻出旧日的记录，发现钟声总在大雾散去的前一夜响起。",
              "effects": {
                "renown": 10,
                "xp": {
                  "skill": "scholarship",
                  "amount": 60
                }
              }
            }
          },
          {
            "id": "sleep",
            "label": "捂住耳朵睡觉",
            "past": "{me}捂着耳朵，在钟泽熬到了天亮。",
            "lean": {
              "caution": 900
            },
            "effects": {
              "stress": 60
            }
          }
        ]
      },
      {
        "type": "life",
        "id": "bronze",
        "title": "泥里的铜钟",
        "body": "你想起那夜在雾里摸到的东西：一口半埋在泥里的铜钟，钟口朝天，盛着雨水。如今你又打听到了它的来历。",
        "from": 0,
        "to": 9999,
        "every": null,
        "cast": null,
        "kind": "chain",
        "options": [
          {
            "id": "tell",
            "label": "把它的来历讲给众人听",
            "past": "{me}把钟泽铜钟的来历讲了出去，从此有人专程去听。",
            "lean": {
              "empathy": 700,
              "ambition": 500
            },
            "effects": {
              "renown": 40,
              "stress": -40
            }
          },
          {
            "id": "study",
            "label": "照着钟上的字，学那门手艺",
            "past": "{me}照着铜钟上的铭文，琢磨出了铸钟的手艺。",
            "lean": {
              "curiosity": 1100
            },
            "effects": {
              "energy": 100,
              "xp": {
                "skill": "craft",
                "amount": 120
              }
            }
          },
          {
            "id": "keep",
            "label": "谁也不告诉",
            "past": "{me}没有对任何人说起那口铜钟。",
            "lean": {
              "loyalty": 600,
              "caution": 600
            },
            "effects": {
              "temper": {
                "loyalty": 200
              },
              "stress": -120
            },
            "echo": {
              "after": 60,
              "spread": 60,
              "text": "大雾的夜里，{me}又听见了钟声，这一次睡得很安稳。",
              "effects": {
                "stress": -150
              }
            }
          }
        ]
      }
    ],
    "contentHash": "sha256:f10ddd0e803de8929c2ba6eead381c36dd058869180555d5067eb7a87dbe2688"
  },
  {
    "format": "shinobi-mod",
    "formatVersion": 1,
    "manifest": {
      "id": "mod-last-well",
      "version": "1.0.0",
      "title": "赤沙的最后一口井",
      "summary": "赤沙镇只剩一口井还有水。把它挖深，养活镇上的人，再看看你能不能在荒漠里站住脚。",
      "author": "忍者编年史",
      "license": "CC-BY-4.0",
      "kind": "scenario",
      "engine": {
        "min": "1.3.0",
        "below": "2.0.0"
      },
      "dependencies": [],
      "conflicts": [],
      "loadAfter": [],
      "permissions": [
        "change-counter",
        "change-health",
        "change-skill",
        "change-stock"
      ]
    },
    "definitions": [
      {
        "type": "scenario",
        "id": "last-well",
        "title": "赤沙的最后一口井",
        "intro": "赤沙镇从前有七口井，如今六口都填了沙。剩下的那口每年都要往下再挖几尺，才够得着水。\n\n老一辈说，挖到第六回就能碰到石头底下的活水。也有人说，那只是哄人下井的话。\n\n你在这里长大。粮食一天比一天紧，过路的商人已经不肯在镇上过夜了。",
        "seed": null,
        "start": 60,
        "clan": "c4",
        "objectives": [
          {
            "id": "dig",
            "label": "把老井往下挖六回",
            "when": {
              "counter": {
                "counter": "mod-last-well:depth",
                "op": "gte",
                "value": 6
              }
            }
          },
          {
            "id": "food",
            "label": "活水灌田之后，赤沙的存粮满六十",
            "when": {
              "all": [
                {
                  "counter": {
                    "counter": "mod-last-well:depth",
                    "op": "gte",
                    "value": 6
                  }
                },
                {
                  "province_stock": {
                    "province": "p6",
                    "resource": "food",
                    "op": "gte",
                    "value": 60
                  }
                }
              ]
            }
          },
          {
            "id": "name",
            "label": "名声满八十，让过路的人记得赤沙",
            "when": {
              "renown": {
                "op": "gte",
                "value": 80
              }
            }
          },
          {
            "id": "root",
            "label": "成了家，把日子过在赤沙",
            "when": {
              "all": [
                {
                  "has_partner": {}
                },
                {
                  "in_province": {
                    "province": "p6"
                  }
                }
              ]
            }
          }
        ]
      },
      {
        "type": "rule",
        "id": "dig",
        "title": "下井",
        "body": "井底又见了沙。镇上的人聚在井口，等着看谁肯下去。",
        "trigger": {
          "kind": "monthly",
          "every": 4,
          "offset": 1
        },
        "subject": "controlled",
        "when": {
          "all": [
            {
              "in_province": {
                "province": "p6"
              }
            },
            {
              "energy": {
                "op": "gte",
                "value": 300
              }
            },
            {
              "counter": {
                "counter": "mod-last-well:depth",
                "op": "lt",
                "value": 6
              }
            }
          ]
        },
        "chanceBP": 10000,
        "cooldown": 4,
        "maxFirings": 60,
        "effects": null,
        "choices": [
          {
            "id": "down",
            "label": "系上绳子，自己下去",
            "weight": 60,
            "effects": [
              {
                "adjust_energy": {
                  "amount": -250
                }
              },
              {
                "adjust_vitality": {
                  "amount": -60
                }
              },
              {
                "grant_skill_xp": {
                  "skill": "craft",
                  "amount": 20
                }
              },
              {
                "add_counter": {
                  "counter": "mod-last-well:depth",
                  "amount": 1
                }
              }
            ]
          },
          {
            "id": "rope",
            "label": "留在井口，安排人手和绳索",
            "weight": 40,
            "effects": [
              {
                "adjust_energy": {
                  "amount": -80
                }
              },
              {
                "grant_skill_xp": {
                  "skill": "administration",
                  "amount": 25
                }
              }
            ]
          },
          {
            "id": "leave",
            "label": "今天不去",
            "weight": 10,
            "effects": []
          }
        ]
      },
      {
        "type": "rule",
        "id": "harvest",
        "title": "活水灌田",
        "body": "井底的石头裂开，活水涌了上来。镇外的田一季一季地绿了。",
        "trigger": {
          "kind": "monthly",
          "every": 3,
          "offset": 2
        },
        "subject": "world",
        "when": {
          "counter": {
            "counter": "mod-last-well:depth",
            "op": "gte",
            "value": 6
          }
        },
        "chanceBP": 10000,
        "cooldown": 0,
        "maxFirings": 200,
        "effects": [
          {
            "adjust_stock": {
              "resource": "food",
              "amount": 20,
              "settlement": "s6"
            }
          }
        ],
        "choices": null
      }
    ],
    "contentHash": "sha256:e56fd7b629236a2be990783d74899d539c6d1dcd72727efc1a8e3c6a53b386f4"
  }
];
