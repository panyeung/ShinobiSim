# Dependency decisions

`package.json` and `package-lock.json` are the source of truth for installed packages and exact versions. This file records only decisions that package metadata cannot explain.

## Simulation core

Command envelopes, revision checks, canonical hashing, and random-stream rules are small product contracts. Keeping them local makes ordering and serialization explicit. The simulation does not depend on the DOM, network, wall clock, or a language model.

IndexedDB uses the platform API directly. Add a wrapper only when a concrete query or migration need justifies its maintenance cost. The browser map uses the pinned Three.js package through Vite; keep it local to presentation rather than simulation.

## Dependency changes

Before adding a runtime package, compare reuse with the existing platform and project code, then record the reason and license source in the change. Test-only dependencies belong in `devDependencies` and must stay out of production imports. CI verifies lockfile reproducibility with `npm ci` and the production build.
