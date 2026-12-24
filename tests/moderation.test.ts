import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { ACTIONS } from '../src/actions.ts';
import { runJobs, sweep } from '../src/jobs.ts';
import { parseTime } from '../src/util.ts';
import { boot, GUILD, ID, textOf } from './fake.ts';

const { fake, app, stop } = await boot();
after(stop);
beforeEach(() => void (fake.calls = []));
const cases = () => app.db.all('SELECT * FROM cases ORDER BY id');

test('every action works as a Discord command', () => {
  assert.ok(app.db.item('', 'meta', `commands-${app.appId}`), 'commands were registered');
  const tops = new Map<string, number>();
  for (const a of ACTIONS.values()) {
    const [top, sub, extra] = a.name.split(' ');
    assert.match(a.name, /^[a-z]{1,32}( [a-z]{1,32})?$/, a.name);
    assert.equal(extra, undefined);
    assert.ok(a.about.length <= 100, `${a.name}: description too long`);
    assert.ok(a.options.size <= 24, `${a.name}: too many options`);
    for (const [name, o] of a.options) {
      assert.match(name, /^[a-z_]{1,32}$/, `${a.name} ${name}`);
      assert.ok(o.about.length <= 100, `${a.name} ${name}: description too long`);
      if (o.kind === 'pick') assert.ok(o.limits!.split('|').length <= 25);
    }
    if (!sub) assert.ok(!tops.has(top!), `${top} is both a command and a group`);
    tops.set(top!, (tops.get(top!) ?? 0) + (sub ? 1 : 100));
    assert.ok(tops.get(top!)! <= 100, `${top}: mixes a command with subcommands`);
  }
  for (const [top, n] of tops) assert.ok(n === 100 || n <= 25, `${top} has too many subcommands`);
  assert.ok(tops.size <= 100, 'Discord allows 100 commands');
});

test('times are read the way people write them', () => {
  assert.equal(parseTime('10m'), 600_000);
  assert.equal(parseTime('1h30m'), 5_400_000);
  assert.equal(parseTime('2 weeks'), 14 * 86_400_000);
  assert.equal(parseTime('soon'), undefined);
  assert.equal(parseTime('10'), undefined);
  assert.equal(parseTime('5m please'), undefined);
});

test('a warning makes a case, tells the member and can be undone', async () => {
  const answer = await fake.command(ID.mod, 'warn', { who: ID.ann, why: 'rude to others' });
  assert.match(textOf(answer), /Warned <@300000000000000001> · case 1/);
  const dm = fake.posts(`dm-${ID.ann}`)[0];
  assert.match(textOf(dm), /rude to others/);
  assert.equal(dm.components[0].components[0].label, 'Appeal');
  assert.match(textOf(await fake.press(ID.mod, answer, 'Undo')), /Undid #/);
  assert.equal(cases()[0]!.state, 'undone');
  assert.match(textOf(await fake.press(ID.mod, answer, 'Undo')), /already undone/);
});

test('timeouts are applied and undone on Discord', async () => {
  const answer = await fake.command(ID.mod, 'timeout', { who: ID.ann, for: '2h', why: 'spam' });
  const path = `/guilds/${GUILD}/members/${ID.ann}`;
  const until = Date.parse(fake.find('PATCH', path)[0]!.body.communication_disabled_until);
  assert.ok(Math.abs(until - Date.now() - 7_200_000) < 5000);
  assert.match(fake.find('PATCH', path)[0]!.reason!, new RegExp(`Asked by ${ID.mod}: spam`));
  await fake.press(ID.mod, answer, 'Undo');
  assert.equal(fake.find('PATCH', path)[1]!.body.communication_disabled_until, null);
});

test('nobody can act on someone at or above their own rank', async () => {
  for (const [who, target] of [[ID.mod, ID.admin], [ID.mod, ID.mod2], [ID.mod, ID.owner], [ID.admin, ID.owner], [ID.mod, ID.mod]] as const) {
    const before = cases().length;
    const answer = textOf(await fake.command(who, 'ban', { who: target }));
    assert.match(answer, /as high as yours|server owner|yourself/);
    assert.equal(cases().length, before);
  }
  assert.equal(fake.find('PUT', /bans/).length, 0);
});

test('members can’t run staff commands, and moderators can’t run admin ones', async () => {
  assert.match(textOf(await fake.command(ID.ann, 'ban', { who: ID.bob })), /Only moderators/);
  assert.match(textOf(await fake.command(ID.mod, 'set', { name: 'log.mod', value: 'general' })), /Only admins/);
  assert.match(textOf(await fake.command(ID.admin, 'access set', { command: 'ban', level: 'admin' })), /Only the server owner/);
});

test('an extra moderator role gives no Discord powers its holder lacks', async () => {
  app.set(GUILD, 'staff.mods', [ID.rTrusted]);
  fake.members.get(ID.dan)!.roles = [ID.rTrusted];
  assert.match(textOf(await fake.command(ID.dan, 'ban', { who: ID.bob })), /You need the Ban Members permission/);
  fake.members.get(ID.dan)!.roles = [];
  app.set(GUILD, 'staff.mods', null);
});

test('a temporary ban ends by itself', async () => {
  await fake.command(ID.mod, 'ban', { who: ID.cat, for: '1d', why: 'raid' });
  assert.ok(fake.bans.has(ID.cat));
  app.db.run('UPDATE jobs SET due=0');
  await runJobs(app);
  assert.ok(!fake.bans.has(ID.cat));
});

test('undoing a temporary ban also cancels its end', async () => {
  const answer = await fake.command(ID.mod, 'ban', { who: ID.cat, for: '1d' });
  await fake.press(ID.mod, answer, 'Undo');
  assert.ok(!fake.bans.has(ID.cat));
  assert.equal(app.db.all("SELECT * FROM jobs WHERE kind='unban'").length, 0);
});

test('a moderator can’t undo what an admin did', async () => {
  const answer = await fake.command(ID.admin, 'warn', { who: ID.bob, why: 'x' });
  assert.match(textOf(await fake.press(ID.mod, answer, 'Undo')), /Only admins can undo this/);
});

test('warnings escalate at the number you set', async () => {
  await fake.command(ID.admin, 'escalate add', { warnings: 2, then: 'timeout', for: '1h' });
  await fake.command(ID.mod, 'warn', { who: ID.dan, why: 'one' });
  const second = textOf(await fake.command(ID.mod, 'warn', { who: ID.dan, why: 'two' }));
  assert.match(second, /Timed out <@300000000000000004> for 1h/);
  fake.calls = [];
  await fake.command(ID.mod, 'warn', { who: ID.dan, why: 'three' });
  assert.equal(fake.find('PATCH', /members/).length, 1, 'the last step repeats while warnings keep coming');
  await fake.command(ID.admin, 'escalate remove', { warnings: 2 });
});

test('similar past cases are cited, and very different treatment is flagged to admins', async () => {
  for (const who of [ID.ann, ID.bob, ID.cat]) await fake.command(ID.mod, 'warn', { who, why: 'advertising crypto trading group' });
  fake.calls = [];
  const answer = textOf(await fake.command(ID.mod, 'ban', { who: ID.dan, why: 'advertising a crypto trading group' }));
  assert.match(answer, /Similar: case \d+ \(warn\)/);
  assert.match(textOf(fake.posts(ID.admins)[0]), /Similar cases usually ended differently/);
  fake.bans.clear();
});

test('settings are checked, previewed and undone', async () => {
  assert.match(textOf(await fake.command(ID.admin, 'set', { name: 'log.voice', value: 'nowhere' })), /No channel is called "nowhere"/);
  const preview = await fake.command(ID.admin, 'set', { name: 'log.voice', value: '#log', preview: true });
  assert.equal(app.get(GUILD, 'log.voice'), null);
  assert.match(textOf(await fake.press(ID.mod, preview, 'Apply')), /Only <@200000000000000002> can answer/);
  const done = await fake.press(ID.admin, preview, 'Apply');
  assert.equal(app.get(GUILD, 'log.voice'), ID.log);
  await fake.press(ID.admin, done, 'Undo');
  assert.equal(app.get(GUILD, 'log.voice'), null);
});

test('undo refuses to overwrite a newer change', async () => {
  const first = await fake.command(ID.admin, 'set', { name: 'messages.days', value: '3' });
  await fake.command(ID.admin, 'set', { name: 'messages.days', value: '5' });
  assert.match(textOf(await fake.press(ID.admin, first, 'Undo')), /changed again/);
  assert.equal(app.get(GUILD, 'messages.days'), 5);
});

test('locking a channel can be reversed exactly', async () => {
  const before = JSON.stringify(app.cache.guilds.get(GUILD)!.channels.get(ID.general)!.over);
  await fake.command(ID.mod, 'lock', {});
  const locked = app.cache.guilds.get(GUILD)!.channels.get(ID.general)!.over;
  assert.ok(BigInt(locked.find((o) => o.id === GUILD)!.deny) & (1n << 11n));
  assert.match(textOf(await fake.command(ID.mod, 'lock', {})), /already locked/);
  await fake.command(ID.mod, 'unlock', {});
  assert.equal(JSON.stringify(app.cache.guilds.get(GUILD)!.channels.get(ID.general)!.over), before);
});

test('a lockdown asks first and only touches open channels', async () => {
  const ask = await fake.command(ID.admin, 'lockdown', { state: 'on' });
  assert.match(textOf(ask), /Lock 2 channels/);
  assert.equal(fake.find('PATCH', /channels/).length, 0);
  await fake.press(ID.admin, ask, 'Apply');
  assert.deepEqual(fake.find('PATCH', /channels/).map((c) => c.path).sort(), [`/channels/${ID.general}`, `/channels/${ID.trading}`]);
  await fake.press(ID.admin, await fake.command(ID.admin, 'lockdown', { state: 'off' }), 'Apply');
  assert.equal(app.db.items(GUILD, 'lock').length, 0);
});

test('purge deletes only what matches', async () => {
  const a = fake.say(ID.ann, ID.general, 'buy now');
  fake.say(ID.bob, ID.general, 'hello');
  const b = fake.say(ID.ann, ID.general, 'BUY more');
  await fake.quiet();
  await fake.command(ID.mod, 'purge', { count: 50, contains: 'buy' });
  assert.deepEqual(fake.find('POST', /bulk-delete/)[0]!.body.messages.sort(), [a.id, b.id].sort());
});

test('rate limits are waited out, not lost', async () => {
  let hits = 0;
  fake.intercept = (c) => (c.path.includes('/bans/') && hits++ === 0 ? { status: 429, body: { retry_after: 0.05 } } : undefined);
  await fake.command(ID.mod, 'ban', { who: ID.cat });
  fake.intercept = () => undefined;
  assert.equal(hits, 2);
  assert.ok(fake.bans.has(ID.cat));
});

test('when Discord refuses, no case is recorded', async () => {
  const before = cases().length;
  fake.intercept = (c) => (c.path.includes('/bans/') ? { status: 403, body: { code: 50013, message: 'Missing Permissions' } } : undefined);
  assert.match(textOf(await fake.command(ID.mod, 'ban', { who: ID.bob })), /missing a permission/);
  fake.intercept = () => undefined;
  assert.equal(cases().length, before);
});

test('a dropped connection resumes and misses nothing', async () => {
  for (const s of fake.sockets) s.destroy();
  const until = Date.now() + 5000;
  while (!fake.resumes && Date.now() < until) await fake.quiet(20);
  assert.equal(fake.resumes, 1);
  assert.equal(fake.identifies, 1);
  assert.match(textOf(await fake.command(ID.mod, 'history', { who: ID.ann })), /History of/);
});

test('old evidence is reduced to a short summary', async () => {
  app.db.run("INSERT INTO cases(guild,id,user,staff,action,reason,rule,source,evidence,created) VALUES(?,9001,?,?,'warn','insult','be kind','ai','the full text',?)", GUILD, ID.ann, ID.mod, Date.now() - 31 * 86_400_000);
  app.db.run("INSERT INTO cases_text VALUES('be kind insult the full text',?,9001)", GUILD);
  await sweep(app);
  const row = app.db.get('SELECT * FROM cases WHERE id=9001')!;
  assert.equal(row.evidence, null);
  assert.equal(row.reason, 'insult');
  assert.equal(app.db.get('SELECT text FROM cases_text WHERE id=9001')!.text, 'be kind insult');
});
