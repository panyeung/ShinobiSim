import { existsSync } from 'node:fs';

export const SHARED_BROWSER_CANDIDATES = Object.freeze([
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]);

export function findBrowser(env = process.env, pathExists = existsSync) {
  const chromePath = typeof env.CHROME_PATH === 'string' ? env.CHROME_PATH : '';
  const candidates = [chromePath.trim().length > 0 ? chromePath : '', ...SHARED_BROWSER_CANDIDATES]
    .filter((candidate) => candidate.length > 0);
  return candidates.find((candidate) => pathExists(candidate));
}
