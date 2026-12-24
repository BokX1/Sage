// Runs Sage by itself against a fake Discord with 50 busy servers, and fails if its peak memory passes the limit.
// Usage: npm run memory [seconds]
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LIMIT_MB = 128;
const SERVERS = 50;
const PER_SECOND = 100;
const self = fileURLToPath(import.meta.url);

/** Peak physical memory in MB. Linux keeps the exact number that systemd's limit is about. */
const peak = () => {
  if (process.platform !== 'linux') return process.resourceUsage().maxRSS / 1024;
  return Number(/VmHWM:\s+(\d+)/.exec(readFileSync('/proc/self/status', 'utf8'))[1]) / 1024;
};

if (process.send) {
  const { start } = await import('../src/start.ts');
  const url = process.env.FAKE_URL;
  const { app } = await start({ token: 'test', db: process.env.SAGE_DB, discord: url, ai: url, openrouter: 'x', geminiPaid: false, dailyLimit: 100 });
  const started = peak();
  process.on('message', () => {
    const { n } = app.db.get('SELECT count(*) AS n FROM messages');
    process.send({ started, peak: peak(), now: process.memoryUsage().rss / 1048576, heap: process.memoryUsage().heapUsed / 1048576, servers: app.cache.guilds.size, messages: n });
  });
  process.send('ready');
} else {
  const seconds = Number(process.argv[2] ?? 45);
  const { Fake, GUILD, ID, nextId, wait } = await import('../tests/fake.ts');
  const dir = mkdtempSync(join(tmpdir(), 'sage-memory-'));
  const fake = new Fake();
  await fake.listen();
  fake.decide = (body) => Object.fromEntries(Object.keys(body.questions ?? {}).map((id) => [id, 0.02]));

  // Start it the way the installed service does.
  const unit = readFileSync(new URL('../deploy/sage.service', import.meta.url), 'utf8');
  const service = Object.fromEntries([...unit.matchAll(/^Environment="?(\w+)=(.*?)"?$/gm)].map((m) => [m[1], m[2]]));
  const env = { ...process.env, ...service, NODE_COMPILE_CACHE: join(dir, 'cache'), SAGE_DB: join(dir, 'sage.db'), FAKE_URL: fake.url };
  spawnSync(process.execPath, [fileURLToPath(new URL('../src/main.ts', import.meta.url)), '--check'], { env });
  const child = spawn(process.execPath, [self], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env });
  const next = () => new Promise((done, stop) => {
    child.once('message', done);
    child.once('exit', (code, signal) => stop(new Error(`Sage stopped early (${signal ?? code})`)));
  });
  try {
    await next();
    while (!fake.calls.some((c) => c.method === 'PUT' && c.path.startsWith('/applications'))) await wait(20);

    const servers = Array.from({ length: SERVERS - 1 }, (_, s) => {
      const id = String(110000000000000000n + BigInt(s));
      const roles = Array.from({ length: 100 }, (_, i) => ({ id: i ? nextId() : id, name: i ? `Role ${i}` : '@everyone', position: i, permissions: '3147776' }));
      const channels = Array.from({ length: 150 }, (_, i) => ({ id: nextId(), name: `channel-${i}`, type: 0, position: i, topic: 'x'.repeat(200), permission_overwrites: [1, 2, 3].map((r) => ({ id: roles[r].id, type: 0, allow: '1024', deny: '2048' })) }));
      return { ...fake.guild(), id, name: `Server ${s}`, owner_id: ID.owner, member_count: 5000, roles, channels };
    });
    for (const g of servers) fake.emit('GUILD_CREATE', g);
    await fake.command(ID.owner, 'set', { name: 'levels.on', value: 'yes' });
    await fake.command(ID.owner, 'filter add', { type: 'words', block: 'badword' });
    await fake.command(ID.owner, 'filter add', { type: 'spam', limit: 30, within: '5s' });
    await fake.command(ID.owner, 'rule add', { text: 'No selling accounts' });

    const words = 'the quick brown fox jumps over a lazy dog while everyone in chat talks about games music https://example.com and dinner'.split(' ');
    const until = Date.now() + seconds * 1000;
    let sent = 0;
    while (Date.now() < until) {
      for (let i = 0; i < PER_SECOND / 10; i++) {
        const g = i % 2 ? servers[sent % servers.length] : undefined;
        const text = Array.from({ length: 5 + (sent % 40) }, () => words[Math.floor(Math.random() * words.length)]).join(' ');
        const user = { id: String(330000000000000000n + BigInt(sent % 20_000)), username: `user${sent % 20_000}` };
        fake.emit('MESSAGE_CREATE', {
          id: nextId(), channel_id: g ? g.channels[sent % 150].id : ID.general, guild_id: g?.id ?? GUILD, author: user, member: { roles: [], joined_at: '2024-01-01T00:00:00Z' },
          content: sent % 50 ? text : `${text} badword`, type: 0, mentions: [], attachments: [], embeds: [], timestamp: new Date().toISOString(),
        });
        sent++;
      }
      // The fake's own records are not what is being measured.
      fake.calls.length = fake.aiCalls.length = 0;
      await wait(100);
    }
    await wait(1000);
    child.send('report');
    const r = await next();
    const pass = r.peak <= LIMIT_MB && r.servers === SERVERS && r.messages > sent * 0.8;
    const mb = (n) => `${n.toFixed(0)}MB`;
    console.log(`${r.servers} servers, ${sent.toLocaleString('en-US')} messages in ${seconds}s, ${r.messages.toLocaleString('en-US')} stored`);
    console.log(`after start ${mb(r.started)}, at the end ${mb(r.now)} (heap ${mb(r.heap)})`);
    console.log(`${pass ? 'PASS' : 'FAIL'}: peak ${mb(r.peak)}, limit ${LIMIT_MB}MB`);
    if (!pass) process.exitCode = 1;
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  } finally {
    child.kill();
    await new Promise((done) => (child.exitCode === null && child.signalCode === null ? child.once('exit', done) : done()));
    fake.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
