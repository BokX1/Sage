// Fails when the code passes the token limit. Counts tracked files plus new files Git does not ignore, but not the docs.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const LIMIT = 250_000;
const TARGET = 150_000;
// Bytes per token, measured with o200k_base on the first version of this repo and rounded down.
const bytesPerToken = (file) => (/\.(json|svg)$/.test(file) ? 2.6 : 4);

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 26 });
const root = git('rev-parse', '--show-toplevel').trim();
const files = new Set(git('-C', root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0').filter(Boolean));

const areas = new Map();
let total = 0;
for (const file of files) {
  if (/^docs\/|\.md$/.test(file)) continue;
  let data;
  try {
    data = readFileSync(`${root}/${file}`);
  } catch (error) {
    if (error.code === 'ENOENT') continue; // deleted but not committed yet
    throw error;
  }
  if (data.subarray(0, 8000).includes(0)) continue; // binary
  const tokens = data.length / bytesPerToken(file);
  const area = file.includes('/') ? file.slice(0, file.indexOf('/')) : '(root)';
  areas.set(area, (areas.get(area) ?? 0) + tokens);
  total += tokens;
}

const n = (value) => Math.round(value).toLocaleString('en-US').padStart(9);
for (const [area, tokens] of [...areas].sort((a, b) => b[1] - a[1])) console.log(`${n(tokens)}  ${area}`);
console.log(`${n(total)}  total (limit ${n(LIMIT).trim()}, target ${n(TARGET).trim()})`);
if (total > LIMIT) {
  console.error('FAIL: over the token limit');
  process.exitCode = 1;
} else console.log(total > TARGET ? 'PASS, but over the target' : 'PASS');
