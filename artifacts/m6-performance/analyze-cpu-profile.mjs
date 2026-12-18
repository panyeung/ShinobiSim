// Summarizes a V8 .cpuprofile file (node --cpu-prof) into self/inclusive
// hotspots by function and by source category. Usage:
//   node artifacts/m6-performance/analyze-cpu-profile.mjs <profile.cpuprofile> [out.json]
import { readFileSync, writeFileSync } from 'node:fs';

const [profilePath, outPath] = process.argv.slice(2);
if (!profilePath) {
  process.stderr.write('usage: node analyze-cpu-profile.mjs <profile.cpuprofile> [out.json]\n');
  process.exit(2);
}

const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
const parentById = new Map();
for (const node of profile.nodes) {
  for (const child of node.children ?? []) parentById.set(child, node.id);
}

const selfMicros = new Map();
let totalMicros = 0;
let sampleCount = 0;
const samples = profile.samples ?? [];
const deltas = profile.timeDeltas ?? [];
for (let index = 0; index < samples.length; index += 1) {
  const delta = deltas[index] ?? 0;
  if (delta < 0) continue;
  const id = samples[index];
  selfMicros.set(id, (selfMicros.get(id) ?? 0) + delta);
  totalMicros += delta;
  sampleCount += 1;
}

const inclusiveMicros = new Map();
for (const [id, micros] of selfMicros) {
  let cursor = id;
  const seen = new Set();
  while (cursor !== undefined && !seen.has(cursor)) {
    seen.add(cursor);
    inclusiveMicros.set(cursor, (inclusiveMicros.get(cursor) ?? 0) + micros);
    cursor = parentById.get(cursor);
  }
}

function frameOf(node) {
  return node?.callFrame ?? { functionName: '', url: '', lineNumber: -1, columnNumber: -1 };
}

function categoryOf(url) {
  if (url === '') return 'unknown';
  if (url.startsWith('node:')) return 'node-internal';
  if (url.includes('/node_modules/zod/')) return 'zod';
  if (url.includes('/node_modules/typescript/')) return 'typescript';
  if (url.includes('/node_modules/tsx/') || url.includes('/node_modules/esbuild/') || url.includes('/node_modules/@esbuild/')) return 'tsx-esbuild';
  if (url.includes('/src/simulation/core/')) return 'engine-core';
  if (url.includes('/src/simulation/civics/')) return 'civics';
  if (url.includes('/src/')) return 'src-other';
  if (url.includes('/tools/')) return 'tools';
  if (url.includes('/node_modules/')) return 'other-node-modules';
  return 'other';
}

function shortUrl(url) {
  const marker = '/ShinobiSim/';
  const index = url.lastIndexOf(marker);
  return index >= 0 ? url.slice(index + marker.length) : url.replace(/^file:\/\//, '');
}

function round(value) {
  return Math.round(value * 100) / 100;
}

const selfByKey = new Map();
const inclusiveByKey = new Map();
const selfByCategory = new Map();
const inclusiveByCategory = new Map();
const directNodes = [];
for (const node of profile.nodes) {
  const self = selfMicros.get(node.id) ?? 0;
  const inclusive = inclusiveMicros.get(node.id) ?? 0;
  const frame = frameOf(node);
  const key = `${frame.functionName || '(anonymous)'} @ ${shortUrl(frame.url)}:${frame.lineNumber + 1}`;
  const category = categoryOf(frame.url);
  selfByKey.set(key, (selfByKey.get(key) ?? 0) + self);
  inclusiveByKey.set(key, (inclusiveByKey.get(key) ?? 0) + inclusive);
  selfByCategory.set(category, (selfByCategory.get(category) ?? 0) + self);
  inclusiveByCategory.set(category, (inclusiveByCategory.get(category) ?? 0) + inclusive);
  if (self > 0 || inclusive > totalMicros * 0.25) {
    directNodes.push({ key, category, selfMicros: self, inclusiveMicros: inclusive, line: frame.lineNumber + 1, url: shortUrl(frame.url) });
  }
}

function pct(value) {
  return totalMicros === 0 ? 0 : round((value / totalMicros) * 100);
}

function topRows(map, limit) {
  return [...map.entries()]
    .map(([key, micros]) => ({ key, totalMs: round(micros / 1000), pct: pct(micros) }))
    .sort((left, right) => right.totalMs - left.totalMs)
    .slice(0, limit);
}

const result = {
  profileFile: profilePath,
  totalSampledMs: round(totalMicros / 1000),
  sampleCount,
  nodes: profile.nodes.length,
  categories: [...selfByCategory.entries()]
    .map(([category, self]) => ({
      category,
      selfMs: round(self / 1000),
      selfPct: pct(self),
      inclusiveMs: round((inclusiveByCategory.get(category) ?? 0) / 1000),
    }))
    .sort((left, right) => right.selfMs - left.selfMs),
  topSelf: topRows(selfByKey, 40),
  topInclusive: topRows(inclusiveByKey, 40),
};

const text = `${JSON.stringify(result, null, 2)}\n`;
if (outPath) writeFileSync(outPath, text);
process.stdout.write(text);
