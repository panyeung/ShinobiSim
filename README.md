# 忍者编年史

在浏览器里过完一个忍者的一生，再看它之后的许多代。单人、离线、存档只在本机。

每回合是一个月。你可以修习、拜师、接合约、切磋或结仇、成家、治理村庄与国家、探索遗迹。其余的人也在过自己的日子，无论你做什么，历史都会继续。角色去世后，由继承人接着走下去。

## 运行

需要 Node 22.12 或更新的版本。

```sh
npm ci
npm run dev
```

## 检查

```sh
npm run check
npm run smoke:browser
npm run sim:report -- 3 1200
```

`smoke:browser` 需要 Chromium。找不到时，用环境变量 `CHROMIUM_PATH` 指定位置。

## 文档

- [交接说明](docs/HANDOFF.md)：接手开发先读这里
- [重做说明](docs/REBUILD.md)：结构，以及与设计不同之处和原因
- [人生事件](docs/LIFE_EVENTS.md)：一生中的选择、多年后的回响与名声
- [写内容](docs/CONTENT.md)：用 JSON 增加事件和文字，可以交给模型批量写
- [连环故事](docs/STORIES.md)、[差事](docs/ERRANDS.md)、[招式、异兽与秘境](docs/WONDERS.md)、[制度与学问](docs/CIVICS.md)、[地方与家族](docs/PLACES.md)、[契约与觉醒之路](docs/PACTS.md)、[风物志](docs/LORE.md)、[剧本包](docs/PACKS.md)：各类内容的写法
- [短句](docs/LINES.md)：人物说的话与此时此地的情景
- [图像](docs/IMAGES.md)：给图像模型的提示词，以及怎样收进画好的图
- [木偶像](docs/PORTRAITS.md)：怎样添加发型、眉眼、衣纹
- [声音](docs/SOUNDS.md)：怎样修改提示声，怎样收进音乐和声音文件
- [生计与压力](docs/LIVELIHOOD.md)：钱从哪里来、往哪里去，压力怎样升降
- [合约](docs/CONTRACTS.md)：八种差事的起因、门槛与做法
- [查克拉](docs/CHAKRA.md)：查克拉量与控制的规则
- [状态](STATUS.md)：已完成和未验证的部分
- [模组](MODDING.md)、[存档](PERSISTENCE.md)、[架构](ARCHITECTURE.md)、[测试](TESTING.md)
- [决定](DECISIONS.md)、[路线图](ROADMAP.md) 与 `docs/` 下各里程碑的设计

许可：MIT。
