# Headed `smoke:m5` — checkpoint gate ① evidence

- **PR**: panyeung/ShinobiSim#5 — head `7da24b68b5d1f62d511224f25bdd743276f6c590` (OPEN, CI run 50035811351 green), branch `wt/t_c7eecd41`
- **Date**: 2026-12-17 (HST) / 11:21Z finished
- **Command**: `M5_HEADLESS=0 CHROME_PATH="$HOME/.hermes/tools/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing" npm run smoke:m5` in `.worktrees/t_c7eecd41`
- **Host**: macOS arm64 (darwin), Node v26.12.1, Chrome for Testing at `~/.hermes/tools/chromium-1254/...` — **headless: false** (real headed window; `observed.environment.headless`)
- **Result**: exit 0 · 19/19 steps · 525/525 assertions · 0 failed · 0 pageErrors (`m5-headed-smoke.log`)
- **World**: `world_be595bbdd948` (seed `m5-campaign-1`), starting profession `shinobi-m5:profession-4` 学者
- **F1 genesis contract**: `contract_f733e09f90f1`, source `fresh-world-genesis-offer`, `stagedImport: false`, `stagedIssuerRewrite: false`, accepted at month 0 / revision 1
- **Pure-UI succession (F1)**: `第1席位持有者` → disciple `马遥` (taught learner `character_598e37c5b4e2`), ranking `继承顺位：1. 马遥（弟子，首选继承人）`, death month 16, `stagedImportUsed: false`, `createBirthUsed: false`
- **Screenshots**: 36 PNG (desktop 1280×900 + mobile 390×844) in this directory (copied from the run's `artifacts/m5-playtest-2026-12-17/`; the log's paths refer to that directory).
- **Log**: `m5-headed-smoke.log` (full output + `M5_SMOKE_SUMMARY_JSON`).
