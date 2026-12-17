# Shinobi Chronicles

Single-player browser ninja-life simulator. M0–M3 are accepted; M4 development is authorized and underway. Current integration and acceptance status is in [STATUS.md](STATUS.md).

## Run

Requires Node 22.12 or newer.

```sh
npm ci
npm run dev
npm run docs:check
npm test
npm run build
npm run check
npm run smoke:browser
npm run evidence:manifest -- <milestone>
npm run gate:merge -- <milestone> <pr>
```

`npm run dev` starts the local diagnostic interface. Browser smoke uses an installed Chrome or Edge; set `CHROME_PATH` to select the executable.

## Canonical documents

- Product and approved direction: [GAME_DESIGN.md](GAME_DESIGN.md), [DECISIONS.md](DECISIONS.md)
- Architecture, stages, and open choices: [ARCHITECTURE.md](ARCHITECTURE.md), [ROADMAP.md](ROADMAP.md), [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md)
- Data and milestone contracts: [DATA_SCHEMA.md](DATA_SCHEMA.md), [docs/](docs/)
- Agent policy: [AGENTS.md](AGENTS.md)
- Changes: [CHANGELOG.md](CHANGELOG.md)
