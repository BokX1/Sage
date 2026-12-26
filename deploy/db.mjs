// Database work that happens outside Sage.
//   node db.mjs backup <database> <folder> [label]   makes a checked copy while Sage keeps running, and prints its path
//   node db.mjs version <database>                   prints the database version, or fails if the file is damaged
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const KEEP = 10;
const [what, file, dir, label = 'daily'] = process.argv.slice(2);

function check(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const [row] = db.prepare('PRAGMA quick_check(1)').all();
    if (row.quick_check !== 'ok') throw new Error(`${path} is damaged: ${row.quick_check}`);
    return db.prepare('PRAGMA user_version').get().user_version;
  } finally {
    db.close();
  }
}

if (!file || !existsSync(file)) {
  console.error(`There is no database at ${file}.`);
  process.exitCode = 1;
} else if (what === 'version') {
  console.log(check(file));
} else if (what === 'backup' && dir) {
  mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const target = join(dir, `sage-${stamp}-${label}.db`);
  const partial = `${target}.partial`;
  rmSync(partial, { force: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA busy_timeout = 10000');
  db.prepare('VACUUM INTO ?').run(partial);
  db.close();
  check(partial);
  renameSync(partial, target);
  const old = readdirSync(dir).filter((name) => /^sage-\d{8}-\d{6}-[\w-]+\.db$/.test(name)).sort().slice(0, -KEEP);
  for (const name of old) rmSync(join(dir, name));
  console.log(target);
} else {
  console.error('Usage: db.mjs backup <database> <folder> [label] | db.mjs version <database>');
  process.exitCode = 2;
}
