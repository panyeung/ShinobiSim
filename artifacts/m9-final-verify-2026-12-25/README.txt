M9-FINAL-VERIFY 原始日志归档（历史 head，非最终 head）
============================================================

- 绑定历史 head：8cc18316cd11862fa957eddcecd2e2aefc60af5a（wt/m9-integration，2026-12-25 17:34-18:39 HST；当时 origin 同 SHA）。
- 来源卡：t_d4fa452e（M9-FINAL-VERIFY）。原始位置：/Users/panyeung/.hermes/profiles/orchestrator/cache/scratch/。
- 归档卡：t_52e837d9（M9-B3-LEDGER，2026-12-25/26）。逐字节复制（cmp 一致，sha256 见下）。
- 本目录是历史 head 8cc1831 的完整 check / smoke:m9 / smoke:browser 输出，**不是** base head 9f59b60 或任何最终 head 的验收通过证据；不得当作最终 head 结果引用。其记录的旧缺口（D33 3.4426× 线索、fixture 恒选 defer 等）随后由 B1/B2 修复链处理，最终 head 重跑由 M9-REVERIFY（t_469641ff）负责。
- 只归档三个 .log 原文，未编辑内容、未造日志；不含 3.4426× 等未落库数字（该数字仅在 t_d4fa452e/t_ee72bc72 卡记录，非本目录原件）。

SHA-256：
e89621af9f9f7719a7dab800e29cea5ffe78766969db31a64f05c233f17ef145  m9-final-check.log
1bd5dc95bcfa78a87aac03811a7727846005996c4a42f1a0273a52c50a26a4e8  m9-smoke-m9.log
13aa83d33128232a427b7a2b69e42c26d665aa68b8f9e6e0c74ec3bede5b4634  m9-smoke-browser.log

（README 用 .txt 而非 .md：Manager t_7893f457 评论 #790 规定归档日志用 .log/.txt，避免 .md 进入 docs 统计；本目录位于 artifacts/ 下，docs:check 不计入校验清单。）
