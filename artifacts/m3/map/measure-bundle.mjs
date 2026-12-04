/**
 * Measures the production tree-shaken cost of the map renderer module and the
 * current application bundle. The probe output is deleted after measurement;
 * only bundle-impact.json is retained as evidence.
 *
 * Run from the repository root: node artifacts/m3/map/measure-bundle.mjs
 */
import { gzipSync } from 'node:zlib';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'vite';

const root = process.cwd();
const artifactDir = path.join(root, 'artifacts', 'm3', 'map');
const probeDir = path.join(artifactDir, 'bundle-probe');

async function packageVersion(name) {
  const raw = await readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8');
  return JSON.parse(raw).version;
}

async function describeFile(filePath) {
  const bytes = await readFile(filePath);
  return {
    file: path.relative(root, filePath).replaceAll('\\', '/'),
    bytes: bytes.byteLength,
    gzipBytes: gzipSync(bytes, { level: 9 }).byteLength,
  };
}

async function jsFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => path.join(directory, entry.name))
    .sort();
}

await mkdir(artifactDir, { recursive: true });
await rm(probeDir, { recursive: true, force: true });

await build({
  root,
  configFile: false,
  logLevel: 'silent',
  build: {
    target: 'es2022',
    outDir: probeDir,
    emptyOutDir: true,
    minify: 'esbuild',
    sourcemap: false,
    lib: {
      entry: path.join(root, 'src', 'app', 'mapRenderer.ts'),
      formats: ['es'],
      fileName: 'mapRenderer',
    },
  },
});

const probeFiles = await jsFiles(probeDir);
if (probeFiles.length !== 1) {
  throw new Error(`Expected one probe chunk, found ${probeFiles.length}`);
}
const moduleMeasurement = await describeFile(probeFiles[0]);
await rm(probeDir, { recursive: true, force: true });

const appDir = path.join(root, 'dist', 'assets');
let appBundles = [];
try {
  appBundles = await Promise.all((await jsFiles(appDir)).map(describeFile));
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}

const report = {
  measuredAt: new Date().toISOString(),
  node: process.version,
  versions: {
    three: await packageVersion('three'),
    threeTypes: await packageVersion('@types/three'),
    vite: await packageVersion('vite'),
  },
  moduleProbe: {
    entry: 'src/app/mapRenderer.ts',
    description: 'Vite library build, ES2022, esbuild minified, Three.js tree-shaken, gzip level 9',
    ...moduleMeasurement,
  },
  applicationBuild: {
    description: 'npm run build output already present under dist/assets',
    bundles: appBundles,
    mapRendererImportedByApp: false,
    note: 'mapRenderer.ts is not yet imported by the app; WP-M3-UI-01 wires it through view.ts, so the application chunk is unchanged by this work package.',
  },
};

await writeFile(
  path.join(artifactDir, 'bundle-impact.json'),
  `${JSON.stringify(report, null, 2)}\n`,
  'utf8',
);
console.log(JSON.stringify(report, null, 2));
