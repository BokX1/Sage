import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { runJobs } from '../src/jobs.ts';
import { parseAt } from '../src/tools.ts';
import { DAY } from '../src/util.ts';
import { boot, BOT, GUILD, ID, nextId, textOf } from './fake.ts';

const { fake, app, stop } = await boot();
after(stop);
beforeEach(() => void (fake.calls = []));
const later = async (kind: string) => {
  app.db.run('UPDATE jobs SET due=0 WHERE kind=?', kind);
  await runJobs(app);
  await fake.quiet();
};
const join = async (id: string, name = 'newbie') => {
  fake.members.set(id, { user: { id, username: name, global_name: null, avatar: 'x' }, nick: null, roles: [], joined_at: new Date().toISOString() });
  fake.emit('GUILD_MEMBER_ADD', { guild_id: GUILD, ...fake.members.get(id) });
  await fake.quiet();
};
const rolesOf = (id: string) => fake.members.get(id)!.roles;

test('new members are welcomed and never get a staff role automatically', async () => {
  app.set(GUILD, 'welcome.channel', ID.general);
  app.set(GUILD, 'roles.join', [ID.rTrusted, ID.rMod]);
  await join('310000000000000001');
  assert.match(fake.posts(ID.general)[0].content, /^Welcome <@310000000000000001>! You are member number \d+\.$/);
  assert.deepEqual(rolesOf('310000000000000001'), [ID.rTrusted]);
  app.set(GUILD, 'roles.join', null);
  app.set(GUILD, 'welcome.channel', null);
});

test('returning members get their roles back, except staff roles', async () => {
  app.set(GUILD, 'roles.restore', true);
  const id = '310000000000000002';
  await join(id);
  fake.emit('GUILD_MEMBER_UPDATE', { guild_id: GUILD, ...fake.members.get(id), roles: [ID.rTrusted, ID.rMod] });
  await fake.quiet();
  await join(id);
  assert.deepEqual(rolesOf(id), [ID.rTrusted]);
});

test('a temporary role ends by itself, and nobody can hand out a role above their own', async () => {
  assert.match(textOf(await fake.command(ID.mod, 'role give', { who: ID.ann, role: 'Admin' })), /as high as your own role/);
  await fake.command(ID.mod, 'role give', { who: ID.ann, role: 'Trusted', for: '2d' });
  assert.deepEqual(rolesOf(ID.ann), [ID.rTrusted]);
  await later('unrole');
  assert.deepEqual(rolesOf(ID.ann), []);
});

test('role buttons switch a role on and off, and refuse roles that became dangerous', async () => {
  fake.roles.push({ id: '510000000000000001', name: 'Red', position: 1, permissions: '0' });
  fake.emit('GUILD_ROLE_CREATE', { guild_id: GUILD, role: fake.roles.at(-1) });
  await fake.quiet();
  assert.match(textOf(await fake.command(ID.owner, 'role panel', { roles: 'Moderator' })), /staff permissions/);
  await fake.command(ID.owner, 'role panel', { roles: 'Trusted, Red', one: true });
  const panel = fake.posts(ID.general)[0];
  await fake.press(ID.bob, panel, 'Trusted');
  await fake.press(ID.bob, panel, 'Red');
  assert.deepEqual(rolesOf(ID.bob), ['510000000000000001'], 'only one at a time');
  await fake.press(ID.bob, panel, 'Red');
  assert.deepEqual(rolesOf(ID.bob), []);
  fake.emit('GUILD_ROLE_UPDATE', { guild_id: GUILD, role: { ...fake.roles.at(-1), permissions: '8' } });
  assert.match(textOf(await fake.press(ID.bob, panel, 'Red')), /staff permissions/);
});

test('reaction roles follow the reaction', async () => {
  const m = fake.say(ID.owner, ID.general, 'React for updates');
  await fake.command(ID.owner, 'role reaction', { message: `https://discord.com/channels/${GUILD}/${ID.general}/${m.id}`, emoji: '✅', role: 'Trusted' });
  const event = { guild_id: GUILD, channel_id: ID.general, message_id: m.id, user_id: ID.cat, emoji: { id: null, name: '✅' } };
  fake.emit('MESSAGE_REACTION_ADD', event);
  await fake.quiet();
  assert.deepEqual(rolesOf(ID.cat), [ID.rTrusted]);
  fake.emit('MESSAGE_REACTION_REMOVE', event);
  await fake.quiet();
  assert.deepEqual(rolesOf(ID.cat), []);
});

test('custom commands and automatic replies answer, without notifying anyone', async () => {
  await fake.command(ID.admin, 'reply add', { when: '!rules', text: 'Hi {name}, be kind. @everyone {args}' });
  await fake.command(ID.admin, 'reply add', { when: 'server ip', text: 'play.example.com', match: 'contains' });
  fake.calls = [];
  fake.say(ID.ann, ID.general, '!rules please @here');
  fake.say(ID.ann, ID.trading, 'what is the server ip?');
  fake.say(ID.ann, ID.staff, 'server ipsum');
  await fake.quiet();
  assert.equal(fake.posts(ID.general)[0].content, 'Hi ann, be kind. @everyone please \\@here');
  assert.deepEqual(fake.posts(ID.general)[0].allowed_mentions, { parse: [] });
  assert.equal(fake.posts(ID.trading)[0].content, 'play.example.com');
  assert.equal(fake.posts(ID.staff).length, 0);
});

test('announcements can only notify people if their author could', async () => {
  assert.match(textOf(await fake.command(ID.admin, 'post send', { text: 'Hello', ping: '@everyone' })), /Mention Everyone/);
  await fake.command(ID.owner, 'post send', { text: 'Line one\\nLine two', title: 'News', color: '#ff0000', ping: 'everyone' });
  const sent = fake.posts(ID.general).at(-1);
  assert.deepEqual([sent.content, sent.embeds[0].description, sent.embeds[0].color, sent.allowed_mentions], ['@everyone', 'Line one\nLine two', 0xff0000, { parse: ['everyone'] }]);
});

test('nobody can reach through Sage into a channel they can’t see, or touch someone above them', async () => {
  const hiddenPost = fake.say(ID.owner, ID.staff, 'owner notes');
  await fake.quiet();
  const link = `https://discord.com/channels/${GUILD}/${ID.staff}/${hiddenPost.id}`;
  assert.match(textOf(await fake.command(ID.mod, 'delete', { message: link })), /can’t see/);
  assert.match(textOf(await fake.command(ID.mod, 'purge', { count: 5, channel: 'staff' })), /can’t see/);
  assert.match(textOf(await fake.command(ID.admin, 'set', { name: 'welcome.channel', value: 'staff' })), /can’t see/);
  assert.equal(fake.find('DELETE', /messages/).length, 0);
  assert.match(textOf(await fake.command(ID.mod, 'role give', { who: ID.admin, role: 'Trusted' })), /as high as yours or higher/);
  const entry = { id: nextId(), channel_id: ID.log, author: { id: BOT }, content: '', embeds: [], components: [] };
  fake.messages.set(entry.id, entry);
  assert.match(textOf(await fake.command(ID.admin, 'post edit', { message: `https://discord.com/channels/${GUILD}/${ID.log}/${entry.id}`, text: 'nothing happened' })), /can’t be edited/);
});

test('scheduled posts go out, repeat, and stop when cancelled', async () => {
  await fake.command(ID.admin, 'post schedule', { text: 'Weekly event', in: '1h', every: '7d' });
  fake.calls = [];
  await later('post');
  assert.match(textOf(fake.posts(ID.general)[0]), /Weekly event/);
  const { due } = app.db.get("SELECT due FROM jobs WHERE kind='post'")!;
  assert.ok(Math.abs(due - Date.now() - 7 * DAY) < 5000);
  await fake.command(ID.admin, 'post cancel', { id: '1' });
  assert.equal(app.db.get("SELECT 1 FROM jobs WHERE kind='post'"), undefined);
});

test('times are read in the server’s time zone, also around clock changes', () => {
  const now = Date.UTC(2026, 0, 10, 12);
  assert.equal(parseAt('18:00', 'Europe/Berlin', now), Date.UTC(2026, 0, 10, 17));
  assert.equal(parseAt('08:00', 'Europe/Berlin', now), Date.UTC(2026, 0, 11, 7), 'already past today, so tomorrow');
  assert.equal(parseAt('2026-07-01 18:00', 'Europe/Berlin', now), Date.UTC(2026, 6, 1, 16));
  assert.equal(parseAt('2026-03-29 12:00', 'Europe/Berlin', now), Date.UTC(2026, 2, 29, 10), 'the day the clocks change');
  assert.throws(() => parseAt('25:00', 'UTC', now), /Write the time/);
  assert.throws(() => parseAt('2020-01-01 10:00', 'UTC', now), /already passed/);
});

test('a sticky message moves back to the bottom', async () => {
  await fake.command(ID.admin, 'post sticky', { text: 'Read the rules' }, ID.trading);
  const first = app.db.item(GUILD, 'sticky', ID.trading).last;
  fake.calls = [];
  fake.say(ID.ann, ID.trading, 'hello');
  fake.say(ID.bob, ID.trading, 'hi');
  await fake.quiet();
  await later('stick');
  assert.equal(fake.find('DELETE', `/channels/${ID.trading}/messages/${first}`).length, 1);
  assert.equal(fake.posts(ID.trading).length, 1);
  await fake.command(ID.admin, 'post unstick', {}, ID.trading);
});

test('automatic clean-up deletes old messages and keeps pinned ones', async () => {
  const at = (ms: number) => String((BigInt(Date.now() - ms) - 1420070400000n) << 22n);
  const ids = [at(2 * DAY), at(3 * DAY), at(4 * DAY), at(20 * DAY)];
  fake.messages.clear();
  ids.toReversed().forEach((id, n) => fake.messages.set(id, { id, channel_id: ID.log, pinned: n === 1 }));
  await fake.command(ID.admin, 'clean set', { after: '1d', channel: 'log' });
  await later('clean');
  assert.deepEqual(fake.find('POST', /bulk-delete/)[0]!.body.messages, [ids[0], ids[1]]);
  await fake.command(ID.admin, 'clean stop', { channel: 'log' });
});

test('reminders arrive in private and stay out of the staff log', async () => {
  const before = app.db.get('SELECT count(*) AS n FROM log')!.n;
  await fake.command(ID.mod, 'remind add', { in: '1h', text: 'dentist' });
  assert.equal(app.db.get('SELECT count(*) AS n FROM log')!.n, before);
  assert.match(textOf(await fake.command(ID.mod, 'remind list')), /dentist/);
  await later('remind');
  assert.match(textOf(fake.posts(`dm-${ID.mod}`)[0]), /Reminder\ndentist/);
});

test('changes made outside Sage are logged, its own are not logged twice', async () => {
  app.set(GUILD, 'log.members', ID.log);
  app.set(GUILD, 'log.mod', null);
  fake.emit('GUILD_AUDIT_LOG_ENTRY_CREATE', { guild_id: GUILD, id: nextId(), action_type: 25, user_id: ID.admin, target_id: ID.ann, changes: [{ key: '$add', new_value: [{ id: ID.rTrusted, name: 'Trusted' }] }] });
  fake.emit('GUILD_AUDIT_LOG_ENTRY_CREATE', { guild_id: GUILD, id: nextId(), action_type: 25, user_id: BOT, target_id: ID.bob, changes: [] });
  fake.emit('GUILD_MEMBER_REMOVE', { guild_id: GUILD, user: { id: ID.dan, username: 'dan' } });
  await new Promise((r) => setTimeout(r, 1300));
  await fake.quiet();
  const text = fake.posts(ID.log).map(textOf).join('\n');
  assert.match(text, /changed roles of <@300000000000000001>\n\+<@&500000000000000003>/);
  assert.match(text, /\*\*dan\*\*.* left/);
  assert.doesNotMatch(text, /300000000000000002/);
});
