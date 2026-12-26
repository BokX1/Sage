// Keeps the docs and the website true: links, anchors and pictures must lead somewhere, commands and settings must exist, and docs/COMMANDS.md must match the code.
// Usage: npm run check:docs, or node scripts/check-docs.mjs --write to rebuild docs/COMMANDS.md.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

await import('../src/start.ts');
const { ACTIONS, LEVELS, show } = await import('../src/actions.ts');
const { SETTINGS } = await import('../src/sage.ts');
const { INVITE } = await import('../src/discord.ts');
const root = fileURLToPath(new URL('..', import.meta.url));

const cell = (text) => String(text).replaceAll('|', '\\|');
const byName = (a, b) => (a.name < b.name ? -1 : 1);
const lines = [
  '<a id="top"></a>', '',
  '<!-- Made by "node scripts/check-docs.mjs --write". Do not edit by hand. -->', '',
  '<h1 align="center">💬 Commands and settings</h1>', '',
  '<p align="center">',
  '  <img src="art/sprig.svg" alt="" width="240"><br>',
  `  <strong>${ACTIONS.size} commands and ${SETTINGS.size} settings</strong><br>`,
  '  <a href="#everyone">👋 Everyone</a> ·', '  <a href="#moderators">🔨 Moderators</a> ·', '  <a href="#admins">🛠️ Admins</a> ·',
  '  <a href="#owner">👑 Owner</a> ·', '  <a href="#settings">⚙️ Settings</a>',
  '</p>', '',
  '> [!TIP]',
  '> Staff can also ask for any of these in plain words: "Sage, lock this channel".', '',
  'Options in **bold** are required. The owner can change who may use a command with `/access set`.', '',
];
const top = ['<p align="right"><a href="README.md">📚 All docs</a> · <a href="#top">⬆️ Back to top</a></p>', ''];
for (const [n, title] of [[0, '👋 Everyone'], [1, '🔨 Moderators'], [2, '🛠️ Admins'], [3, '👑 Owner']]) {
  lines.push(`<a id="${title.split(' ')[1].toLowerCase()}"></a>`, '', `## ${title}`, '', '| Command | What it does | Options |', '| :--- | :--- | :--- |');
  for (const a of [...ACTIONS.values()].filter((x) => x.level === n).sort(byName))
    lines.push(`| \`/${a.name}\` | ${cell(a.about)} | ${[...a.options].map(([k, o]) => (o.need ? `**${k}**` : k)).join(', ')} |`);
  lines.push('', ...top);
}
lines.push('<a id="settings"></a>', '', '## ⚙️ Settings', '', 'Change them with `/set`, or by asking Sage.', '', '| Setting | What it is | Default |', '| :--- | :--- | :--- |');
for (const s of SETTINGS.values()) {
  const [, kind, about] = /^(\w+)\S* (.+)$/.exec(s.spec);
  lines.push(`| \`${s.key}\` | ${cell(about)}${s.level === 3 ? ' (owner only)' : ''} | ${s.def === null ? '' : cell(show(kind, s.def))} |`);
}
lines.push('', ...top);
const commands = lines.join('\n');

const target = join(root, 'docs/COMMANDS.md');
if (process.argv.includes('--write')) writeFileSync(target, commands);
const problems = [];
if (!existsSync(target) || readFileSync(target, 'utf8').replaceAll('\r\n', '\n') !== commands) problems.push('docs/COMMANDS.md is out of date. Run: node scripts/check-docs.mjs --write');

const groups = new Set([...ACTIONS.keys()].map((name) => name.split(' ')[0]));
const files = [...readdirSync(root), ...readdirSync(join(root, 'docs')).map((f) => `docs/${f}`)].filter((f) => f.endsWith('.md') && f !== 'AGENTS.md');
/** Places a link can jump to: ids written by hand, and the ones GitHub makes from headings. */
const anchors = (text) => new Set([
  ...[...text.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]),
  ...[...text.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')),
]);
for (const file of files) {
  const text = readFileSync(join(root, file), 'utf8');
  for (const [, a, b] of text.matchAll(/\]\(([^)\s]+)|(?:href|src)="([^"]+)"/g)) {
    const link = a ?? b;
    if (/^(https?|mailto):/.test(link)) continue;
    const [path, anchor] = link.split('#');
    const to = path ? join(root, dirname(file), path) : join(root, file);
    if (!existsSync(to) || (anchor && !anchors(readFileSync(to, 'utf8')).has(anchor))) problems.push(`${file} links to ${link}, which does not exist`);
  }
  for (const [, command] of text.matchAll(/`\/([a-z]+(?: [a-z]+)?)[^`/]*`/g))
    if (!ACTIONS.has(command) && !groups.has(command) && !ACTIONS.has(command.split(' ')[0])) problems.push(`${file} mentions /${command}, which does not exist`);
}

const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
// Badge addresses write a dash as two.
if (!readFileSync(join(root, 'README.md'), 'utf8').includes(`/Version-${version.replaceAll('-', '--')}-`)) problems.push(`The version badge in README.md should say ${version}`);

if (!readFileSync(join(root, 'docs/DISCORD-PORTAL.md'), 'utf8').includes(`permissions=${INVITE}\n`)) problems.push(`docs/DISCORD-PORTAL.md should say permissions=${INVITE}`);

const site = join(root, 'site');
const pages = readdirSync(site, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.html'));
const home = readFileSync(join(site, 'index.html'), 'utf8');
if (!home.includes(`<b>${ACTIONS.size}</b><span>commands`) || !home.includes(`>${ACTIONS.size} commands&nbsp;deep.`)) problems.push(`site/index.html should say ${ACTIONS.size} commands`);
const flying = new Set([...home.matchAll(/<li>\/([a-z ]+)<\/li>/g)].map((m) => m[1]));
for (const name of new Set([...ACTIONS.keys(), ...flying])) if (!ACTIONS.has(name) || !flying.has(name)) problems.push(`site/index.html ${flying.has(name) ? 'lists' : 'does not list'} /${name}`);
for (const page of pages) {
  const text = readFileSync(join(site, page), 'utf8');
  for (const [, film] of text.matchAll(/data-film="([^"]+)"/g)) if (!existsSync(join(site, 'art', `${film}.mp4`))) problems.push(`site/art/${film}.mp4 is missing`);
  for (const [, link] of text.matchAll(/(?:href|src)="([^"]+)"/g)) {
    // Our own full addresses are checked as files, too.
    const here = link.replace('https://valkorym.com/sage/', '/').replace('https://github.com/BokX1/Sage/blob/master/', 'REPO/');
    if (/^(https?|mailto):/.test(here)) continue;
    const [path, anchor] = here.replace(/\?v=\d+$/, '').split('#');
    let to = path.startsWith('REPO/') ? join(root, path.slice(5)) : path.startsWith('/') ? join(site, path) : path ? join(site, dirname(page), path) : join(site, page);
    if (path.endsWith('/')) to = join(to, 'index.html');
    if (!existsSync(to) || (anchor && !anchors(readFileSync(to, 'utf8')).has(anchor))) problems.push(`site/${page} links to ${link}, which does not exist`);
  }
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exitCode = 1;
} else console.log(`PASS: ${files.length} documents, ${pages.length} web pages, ${ACTIONS.size} commands, ${SETTINGS.size} settings`);
