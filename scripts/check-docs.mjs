// Keeps the docs true: links must lead somewhere, commands and settings must exist, and docs/COMMANDS.md must match the code.
// Usage: npm run check:docs, or node scripts/check-docs.mjs --write to rebuild docs/COMMANDS.md.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

await import('../src/start.ts');
const { ACTIONS, LEVELS, show } = await import('../src/actions.ts');
const { SETTINGS } = await import('../src/sage.ts');
const root = fileURLToPath(new URL('..', import.meta.url));

const cell = (text) => String(text).replaceAll('|', '\\|');
const byName = (a, b) => (a.name < b.name ? -1 : 1);
const lines = [
  '# Commands and settings', '',
  '<!-- Made by "node scripts/check-docs.mjs --write". Do not edit by hand. -->', '',
  'Staff can also ask for any of these in plain words: "Sage, lock this channel". Options in **bold** are required.',
  'The owner can change who may use a command with `/access set`.', '',
];
for (const [n, title] of [[0, 'Everyone'], [1, 'Moderators'], [2, 'Admins'], [3, 'Owner']]) {
  lines.push(`## ${title}`, '', '| Command | What it does | Options |', '| --- | --- | --- |');
  for (const a of [...ACTIONS.values()].filter((x) => x.level === n).sort(byName))
    lines.push(`| \`/${a.name}\` | ${cell(a.about)} | ${[...a.options].map(([k, o]) => (o.need ? `**${k}**` : k)).join(', ')} |`);
  lines.push('');
}
lines.push('## Settings', '', 'Change them with `/set`, or by asking Sage.', '', '| Setting | What it is | Default |', '| --- | --- | --- |');
for (const s of SETTINGS.values()) {
  const [, kind, about] = /^(\w+)\S* (.+)$/.exec(s.spec);
  lines.push(`| \`${s.key}\` | ${cell(about)}${s.level === 3 ? ' (owner only)' : ''} | ${s.def === null ? '' : cell(show(kind, s.def))} |`);
}
const commands = `${lines.join('\n')}\n`;

const target = join(root, 'docs/COMMANDS.md');
if (process.argv.includes('--write')) writeFileSync(target, commands);
const problems = [];
if (!existsSync(target) || readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== commands) problems.push('docs/COMMANDS.md is out of date. Run: node scripts/check-docs.mjs --write');

const groups = new Set([...ACTIONS.keys()].map((name) => name.split(' ')[0]));
const files = [...readdirSync(root), ...readdirSync(join(root, 'docs')).map((f) => `docs/${f}`)].filter((f) => f.endsWith('.md') && f !== 'AGENTS.md');
for (const file of files) {
  const text = readFileSync(join(root, file), 'utf8');
  for (const [, link] of text.matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)/g))
    if (!existsSync(join(root, dirname(file), link))) problems.push(`${file} links to ${link}, which does not exist`);
  for (const [, command] of text.matchAll(/`\/([a-z]+(?: [a-z]+)?)[^`/]*`/g))
    if (!ACTIONS.has(command) && !groups.has(command) && !ACTIONS.has(command.split(' ')[0])) problems.push(`${file} mentions /${command}, which does not exist`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else console.log(`PASS: ${files.length} documents, ${ACTIONS.size} commands, ${SETTINGS.size} settings`);
