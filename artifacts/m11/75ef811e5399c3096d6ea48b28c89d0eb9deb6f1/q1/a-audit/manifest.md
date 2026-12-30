# Q1 M10 §3 共同断言 A 独立复核（H1=75ef811e5399c3096d6ea48b28c89d0eb9deb6f1）

- 浏览器: /Applications/Brave Browser.app/Contents/MacOS/Brave Browser (headed)
- 样本: 27（PASS 19, FAIL [object Object],[object Object],[object Object],[object Object],[object Object],[object Object],[object Object],[object Object]）

| 截图点 | 视口 | A 结果 | overflow | tap 最小 | contrast 最小 | 失败项 |
|---|---|---|---|---|---|---|
| b01-new-choice | 1280x900 | PASS | 1265<=1265 | 100x44 | 6.47:1 | - |
| b01-new-choice | 390x844 | PASS | 375<=375 | 75x44 | 6.47:1 | - |
| b01-new-choice | 768x1024 | PASS | 753<=753 | 100x44 | 6.47:1 | - |
| b01-world-created | 1280x900 | PASS | 1265<=1265 | 81.33x44 | 6.47:1 | - |
| b01-world-created | 390x844 | PASS | 375<=375 | 75x44 | 6.47:1 | - |
| b01-world-created | 768x1024 | PASS | 753<=753 | 81.33x44 | 6.47:1 | - |
| b03-map-select-unverified | 1280x900 | PASS | 1265<=1265 | 81.33x44 | 5.64:1 | - |
| b03-map-select-unverified | 390x844 | FAIL | 375<=375 | 28.16x28.16 | 5.64:1 | tap-targets: checked=25 过小=[{"label":"隐叶村（已选）","width":28.16,"height":37.44},{"label":"河畔渡口","width":28.16,"height":28.16},{"label":"训练场","width":28.16,"height":28.16},{"label":"第4省","width":28.16,"height":28.16},{"label":"第5省","width":28.16,"height":28.16},{"label":"第6省","width":28.16,"height":28.16}] |
| b03-map-select-unverified | 768x1024 | FAIL | 753<=753 | 27.59x27.59 | 5.64:1 | tap-targets: checked=25 过小=[{"label":"隐叶村（已选）","width":27.59,"height":36.71},{"label":"河畔渡口","width":27.59,"height":27.59},{"label":"训练场","width":27.59,"height":27.59},{"label":"第4省","width":27.59,"height":27.59},{"label":"第5省","width":27.59,"height":27.59},{"label":"第6省","width":27.59,"height":27.59}] |
| b06-combat-month0 | 1280x900 | FAIL | 1265<=1265 | 60x44 | 6.47:1 | disabled-reasons: [{"label":"input[name=combat-objective]","problem":"缺少 aria-describedby 关联"},{"label":"input","problem":"缺少 aria-describedby 关联"}] |
| b06-combat-month0 | 390x844 | FAIL | 375<=375 | 60x44 | 6.47:1 | disabled-reasons: [{"label":"input[name=combat-objective]","problem":"缺少 aria-describedby 关联"},{"label":"input","problem":"缺少 aria-describedby 关联"}] |
| b06-spar-confirm | 1280x900 | FAIL | 1265<=1265 | 60x44 | 5.64:1 | disabled-reasons: [{"label":"input[name=combat-objective]","problem":"缺少 aria-describedby 关联"},{"label":"input","problem":"缺少 aria-describedby 关联"}]; focus-visible: Tab 导航下没有出现 :focus-visible 的可聚焦目标 |
| b06-spar-confirm | 390x844 | FAIL | 375<=375 | 60x44 | 6.47:1 | disabled-reasons: [{"label":"input[name=combat-objective]","problem":"缺少 aria-describedby 关联"},{"label":"input","problem":"缺少 aria-describedby 关联"}]; focus-visible: Tab 导航下没有出现 :focus-visible 的可聚焦目标 |
| b06-sparring-result | 1280x900 | FAIL | 1265<=1265 | 60x44 | 6.47:1 | disabled-reasons: [{"label":"input[name=combat-objective]","problem":"缺少 aria-describedby 关联"},{"label":"input","problem":"缺少 aria-describedby 关联"}] |
| b06-sparring-result | 390x844 | FAIL | 375<=375 | 60x44 | 6.47:1 | disabled-reasons: [{"label":"input[name=combat-objective]","problem":"缺少 aria-describedby 关联"},{"label":"input","problem":"缺少 aria-describedby 关联"}] |
| b08-save-persisted | 1280x900 | PASS | 1265<=1265 | 81.33x44 | 6.47:1 | - |
| b08-save-persisted | 390x844 | PASS | 375<=375 | 75x44 | 6.47:1 | - |
| b08-save-persisted | 768x1024 | PASS | 753<=753 | 81.33x44 | 6.47:1 | - |
| b08-world-reloaded | 1280x900 | PASS | 1265<=1265 | 81.33x44 | 6.47:1 | - |
| b08-world-reloaded | 390x844 | PASS | 375<=375 | 75x44 | 6.47:1 | - |
| b08-world-reloaded | 768x1024 | PASS | 753<=753 | 81.33x44 | 6.47:1 | - |
| b08-exported | 1280x900 | PASS | 1265<=1265 | 81.33x44 | 6.47:1 | - |
| b08-exported | 390x844 | PASS | 375<=375 | 75x44 | 6.47:1 | - |
| b08-exported | 768x1024 | PASS | 753<=753 | 81.33x44 | 6.47:1 | - |
| b08-imported | 1280x900 | PASS | 1265<=1265 | 68x44 | 6.47:1 | - |
| b08-imported | 390x844 | PASS | 375<=375 | 68x44 | 6.47:1 | - |
| b08-imported | 768x1024 | PASS | 753<=753 | 68x44 | 6.47:1 | - |

完整逐项数值与失败元素见 `report.json`。
