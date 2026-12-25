// 由 npm run content 从 content/ 生成，不要手改。
import type { Sound } from '../ui/cue-schema';
import type { Cue } from '../ui/cues';

export const SOUND_DATA: Record<Cue, Sound> = {
  "birth": {
    "id": "birth",
    "note": "孩子出生：三声清亮的小铃，往上走",
    "layers": [
      {
        "wave": "sine",
        "at": 0,
        "length": 900,
        "pitch": 587.3,
        "gain": 0.2,
        "attack": 5
      },
      {
        "wave": "sine",
        "at": 160,
        "length": 900,
        "pitch": 740,
        "gain": 0.18,
        "attack": 5
      },
      {
        "wave": "sine",
        "at": 320,
        "length": 1400,
        "pitch": 880,
        "gain": 0.2,
        "attack": 5
      },
      {
        "wave": "sine",
        "at": 320,
        "length": 700,
        "pitch": 1760,
        "gain": 0.05,
        "attack": 5
      }
    ]
  },
  "choice": {
    "id": "choice",
    "note": "人生岔路出现：两声琴弦，停在悬着的音上",
    "layers": [
      {
        "wave": "triangle",
        "at": 0,
        "length": 900,
        "pitch": 293.7,
        "gain": 0.26,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 1800
        }
      },
      {
        "wave": "sine",
        "at": 0,
        "length": 500,
        "pitch": 587.3,
        "gain": 0.08,
        "attack": 3
      },
      {
        "wave": "triangle",
        "at": 220,
        "length": 1200,
        "pitch": 440,
        "gain": 0.24,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 2000
        }
      },
      {
        "wave": "sine",
        "at": 220,
        "length": 600,
        "pitch": 880,
        "gain": 0.07,
        "attack": 3
      }
    ]
  },
  "coin": {
    "id": "coin",
    "note": "完成合约：两枚铜钱轻轻相碰",
    "layers": [
      {
        "wave": "sine",
        "at": 0,
        "length": 260,
        "pitch": 1568,
        "gain": 0.12,
        "attack": 2
      },
      {
        "wave": "sine",
        "at": 0,
        "length": 120,
        "pitch": 3730,
        "gain": 0.03,
        "attack": 2
      },
      {
        "wave": "sine",
        "at": 90,
        "length": 520,
        "pitch": 2093,
        "gain": 0.13,
        "attack": 2
      },
      {
        "wave": "sine",
        "at": 90,
        "length": 200,
        "pitch": 4980,
        "gain": 0.03,
        "attack": 2
      }
    ]
  },
  "death": {
    "id": "death",
    "note": "有人去世：一声低沉的寺钟",
    "layers": [
      {
        "wave": "sine",
        "at": 0,
        "length": 2900,
        "pitch": 110,
        "gain": 0.34,
        "attack": 12
      },
      {
        "wave": "sine",
        "at": 0,
        "length": 2000,
        "pitch": 264,
        "gain": 0.12,
        "attack": 10
      },
      {
        "wave": "sine",
        "at": 0,
        "length": 1200,
        "pitch": 455,
        "gain": 0.05,
        "attack": 8
      },
      {
        "wave": "noise",
        "at": 0,
        "length": 160,
        "gain": 0.1,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 500
        }
      }
    ]
  },
  "defeat": {
    "id": "defeat",
    "note": "落败：琴弦三声往下，最后一声松下去",
    "layers": [
      {
        "wave": "triangle",
        "at": 0,
        "length": 600,
        "pitch": 220,
        "gain": 0.24,
        "attack": 5,
        "filter": {
          "kind": "lowpass",
          "at": 1100
        }
      },
      {
        "wave": "triangle",
        "at": 220,
        "length": 700,
        "pitch": 174.6,
        "gain": 0.24,
        "attack": 5,
        "filter": {
          "kind": "lowpass",
          "at": 1000
        }
      },
      {
        "wave": "triangle",
        "at": 480,
        "length": 1400,
        "pitch": [
          146.8,
          138
        ],
        "gain": 0.28,
        "attack": 6,
        "filter": {
          "kind": "lowpass",
          "at": 900
        }
      }
    ]
  },
  "echo": {
    "id": "echo",
    "note": "往事重来：远处一声钟，慢慢散去",
    "layers": [
      {
        "wave": "sine",
        "at": 0,
        "length": 2600,
        "pitch": 392,
        "gain": 0.2,
        "attack": 30
      },
      {
        "wave": "sine",
        "at": 0,
        "length": 1500,
        "pitch": 1081,
        "gain": 0.06,
        "attack": 20
      },
      {
        "wave": "sine",
        "at": 60,
        "length": 2400,
        "pitch": 196,
        "gain": 0.14,
        "attack": 120
      },
      {
        "wave": "sine",
        "at": 700,
        "length": 1800,
        "pitch": 587.3,
        "gain": 0.06,
        "attack": 200
      }
    ]
  },
  "learn": {
    "id": "learn",
    "note": "学会招式：一声琴弦，接一声泛音",
    "layers": [
      {
        "wave": "triangle",
        "at": 0,
        "length": 700,
        "pitch": 329.6,
        "gain": 0.24,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 1900
        }
      },
      {
        "wave": "sine",
        "at": 180,
        "length": 1300,
        "pitch": 659.3,
        "gain": 0.16,
        "attack": 8
      },
      {
        "wave": "sine",
        "at": 300,
        "length": 1300,
        "pitch": 987.8,
        "gain": 0.1,
        "attack": 10
      }
    ]
  },
  "month": {
    "id": "month",
    "note": "过一个月：轻敲两下木鱼，一重一轻",
    "layers": [
      {
        "wave": "sine",
        "at": 0,
        "length": 120,
        "pitch": [
          520,
          430
        ],
        "gain": 0.24,
        "attack": 2
      },
      {
        "wave": "noise",
        "at": 0,
        "length": 40,
        "gain": 0.1,
        "attack": 2,
        "filter": {
          "kind": "bandpass",
          "at": 1500
        }
      },
      {
        "wave": "sine",
        "at": 150,
        "length": 110,
        "pitch": [
          430,
          370
        ],
        "gain": 0.13,
        "attack": 2
      }
    ]
  },
  "page": {
    "id": "page",
    "note": "换页：指尖翻过一张纸，几乎听不见",
    "layers": [
      {
        "wave": "noise",
        "at": 0,
        "length": 150,
        "gain": 0.08,
        "attack": 45,
        "filter": {
          "kind": "bandpass",
          "at": 2600
        }
      }
    ]
  },
  "refuse": {
    "id": "refuse",
    "note": "做不到：闷闷两下木头声",
    "layers": [
      {
        "wave": "triangle",
        "at": 0,
        "length": 100,
        "pitch": [
          190,
          150
        ],
        "gain": 0.24,
        "attack": 3,
        "filter": {
          "kind": "lowpass",
          "at": 700
        }
      },
      {
        "wave": "triangle",
        "at": 130,
        "length": 130,
        "pitch": [
          165,
          125
        ],
        "gain": 0.24,
        "attack": 3,
        "filter": {
          "kind": "lowpass",
          "at": 600
        }
      }
    ]
  },
  "victory": {
    "id": "victory",
    "note": "得胜：琴弦四声连上，末一声留长",
    "layers": [
      {
        "wave": "triangle",
        "at": 0,
        "length": 360,
        "pitch": 293.7,
        "gain": 0.2,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 2200
        }
      },
      {
        "wave": "triangle",
        "at": 120,
        "length": 420,
        "pitch": 392,
        "gain": 0.2,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 2200
        }
      },
      {
        "wave": "triangle",
        "at": 240,
        "length": 600,
        "pitch": 440,
        "gain": 0.2,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 2400
        }
      },
      {
        "wave": "triangle",
        "at": 380,
        "length": 1500,
        "pitch": 587.3,
        "gain": 0.26,
        "attack": 4,
        "filter": {
          "kind": "lowpass",
          "at": 2600
        }
      },
      {
        "wave": "sine",
        "at": 380,
        "length": 900,
        "pitch": 1174.7,
        "gain": 0.06,
        "attack": 4
      }
    ]
  },
  "war": {
    "id": "war",
    "note": "两国开战：三下太鼓，越来越重",
    "layers": [
      {
        "wave": "sine",
        "at": 0,
        "length": 340,
        "pitch": [
          125,
          62
        ],
        "gain": 0.32,
        "attack": 3
      },
      {
        "wave": "noise",
        "at": 0,
        "length": 70,
        "gain": 0.08,
        "attack": 2,
        "filter": {
          "kind": "lowpass",
          "at": 420
        }
      },
      {
        "wave": "sine",
        "at": 360,
        "length": 340,
        "pitch": [
          125,
          62
        ],
        "gain": 0.38,
        "attack": 3
      },
      {
        "wave": "noise",
        "at": 360,
        "length": 70,
        "gain": 0.1,
        "attack": 2,
        "filter": {
          "kind": "lowpass",
          "at": 420
        }
      },
      {
        "wave": "sine",
        "at": 720,
        "length": 1100,
        "pitch": [
          115,
          50
        ],
        "gain": 0.5,
        "attack": 3
      },
      {
        "wave": "noise",
        "at": 720,
        "length": 110,
        "gain": 0.14,
        "attack": 2,
        "filter": {
          "kind": "lowpass",
          "at": 420
        }
      }
    ]
  }
};
