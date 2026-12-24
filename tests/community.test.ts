import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { levelAt, pointsFor } from '../src/community.ts';
import { fetchPublic, isPrivate, readFeed } from '../src/feeds.ts';
import { runJobs } from '../src/jobs.ts';
import { boot, GUILD, ID, nextId, textOf } from './fake.ts';

const { fake, app, stop } = await boot({ twitchId: 'id', twitchSecret: 'secret' });
after(stop);
beforeEach(() => void (fake.calls = []));
const later = async (kind: string) => {
  app.db.run('UPDATE jobs SET due=0 WHERE kind=?', kind);
  await runJobs(app);
  await fake.quiet();
};
const post = async (user: string, channel: string, text: string) => {
  const m = fake.say(user, channel, text);
  await fake.quiet();
  return m;
};

test('talking earns levels and roles, at most once a minute', async () => {
  for (const n of [0, 1, 5, 40]) assert.deepEqual([levelAt(pointsFor(n)), levelAt(pointsFor(n) - 1)], [n, Math.max(0, n - 1)]);
  app.set(GUILD, 'levels.on', true);
  await fake.command(ID.owner, 'level reward', { level: 1, role: 'Trusted' });
  await post(ID.ann, ID.general, 'hello');
  await post(ID.ann, ID.general, 'hello again');
  const { xp } = app.db.get('SELECT xp FROM xp WHERE user=?', ID.ann)!;
  assert.ok(xp >= 15 && xp <= 25);
  app.db.run('UPDATE xp SET xp=99, last=0 WHERE user=?', ID.ann);
  await post(ID.ann, ID.general, 'level up');
  assert.match(fake.posts(ID.general).at(-1).content, /reached level \*\*1\*\*/);
  assert.deepEqual(fake.members.get(ID.ann)!.roles, [ID.rTrusted]);
  const set = await fake.command(ID.admin, 'level set', { who: ID.ann, level: 10 });
  assert.match(textOf(await fake.command(ID.bob, 'level show', { who: ID.ann })), /level \*\*10\*\*/);
  await fake.press(ID.admin, set, 'Undo');
  assert.match(textOf(await fake.command(ID.bob, 'level show', { who: ID.ann })), /level \*\*1\*\*/);
});

test('the starboard copies popular messages once, but never from hidden channels', async () => {
  app.set(GUILD, 'stars.channel', ID.log);
  const star = async (m: any, count: number) => {
    fake.messages.get(m.id).reactions = [{ emoji: { name: '⭐' }, count }];
    fake.emit('MESSAGE_REACTION_ADD', { guild_id: GUILD, channel_id: m.channel_id, message_id: m.id, user_id: ID.cat, emoji: { id: null, name: '⭐' } });
  };
  const m = await post(ID.bob, ID.general, 'a great joke');
  const secret = await post(ID.mod, ID.staff, 'staff only');
  await star(m, 2);
  await fake.quiet();
  assert.equal(fake.posts(ID.log).length, 0);
  await Promise.all([star(m, 3), star(m, 3), star(secret, 9)]);
  await fake.quiet();
  assert.equal(fake.posts(ID.log).filter((x) => x.content).length, 1);
  assert.match(textOf(fake.posts(ID.log).find((x) => x.content)), /⭐ \*\*3\*\*[\s\S]*a great joke/);
  fake.emit('MESSAGE_DELETE', { guild_id: GUILD, channel_id: ID.general, id: m.id });
  await fake.quiet();
  assert.equal(fake.find('DELETE', new RegExp(`/channels/${ID.log}/messages/`)).length, 1);
});

test('polls use Discord’s own polls', async () => {
  await fake.command(ID.mod, 'poll', { question: 'Movie night?', answers: 'Friday | Saturday', hours: 48 });
  const { poll } = fake.posts(ID.general)[0];
  assert.deepEqual([poll.answers.map((x: any) => x.poll_media.text), poll.duration], [['Friday', 'Saturday'], 48]);
  assert.match(textOf(await fake.command(ID.mod, 'poll', { question: 'x', answers: 'one' })), /2 to 10 answers/);
});

test('giveaways draw only from people who joined and are still here', async () => {
  await fake.command(ID.mod, 'giveaway start', { prize: 'Nitro', for: '1h' });
  const card = fake.posts(ID.general)[0];
  await fake.press(ID.bob, card, 'Join (0)');
  await fake.press(ID.cat, card, 'Join (0)');
  await fake.press(ID.dan, card, 'Join (0)');
  assert.equal((await fake.press(ID.dan, card, 'Join (0)')).components[0].components[0].label, 'Join (2)', 'pressing again leaves');
  const bob = fake.members.get(ID.bob);
  fake.members.delete(ID.bob);
  await later('giveaway');
  assert.match(fake.posts(ID.general).at(-1).content, /Congratulations <@300000000000000003>! You won \*\*Nitro/);
  fake.members.set(ID.bob, bob);
  assert.match(textOf(await fake.press(ID.dan, card, 'Join (0)')), /has ended/);
  await fake.command(ID.mod, 'giveaway end', { id: '1' });
  assert.match(fake.posts(ID.general).at(-1).content, /<@300000000000000002>/, 'a new draw skips the first winner');
});

test('birthdays are announced on the day', async () => {
  app.set(GUILD, 'birthdays.channel', ID.general);
  const today = new Date();
  assert.match(textOf(await fake.command(ID.cat, 'birthday set', { day: 31, month: 2 })), /does not exist/);
  await fake.command(ID.cat, 'birthday set', { day: today.getUTCDate(), month: today.getUTCMonth() + 1 });
  await later('birthday');
  assert.match(fake.posts(ID.general).at(-1).content, /Happy birthday, <@300000000000000003>/);
  const { due } = app.db.get("SELECT due FROM jobs WHERE kind='birthday'")!;
  assert.ok(due > Date.now() + 60_000, 'not again today');
});

test('highlights never reveal a channel the person can’t see', async () => {
  await fake.command(ID.dan, 'highlight add', { word: 'pizza' });
  await post(ID.mod, ID.staff, 'secret pizza plans');
  assert.equal(fake.posts(`dm-${ID.dan}`).length, 0);
  await post(ID.bob, ID.general, 'Who wants PIZZA?');
  assert.match(textOf(fake.posts(`dm-${ID.dan}`)[0]), /"pizza" was mentioned/);
});

test('people who are away are announced until they return', async () => {
  await fake.command(ID.dan, 'afk', { why: 'back at six' });
  await post(ID.bob, ID.trading, `hey <@${ID.dan}>`);
  assert.match(textOf(fake.posts(ID.trading)[0]), /is away: back at six/);
  app.db.put(GUILD, 'afk', ID.dan, { why: '', since: Date.now() - 60_000 });
  await post(ID.dan, ID.trading, 'I am here');
  assert.match(textOf(fake.posts(ID.trading).at(-1)), /Welcome back/);
});

test('Sage works out which invite someone used', async () => {
  let uses = 4;
  fake.intercept = (c) => (c.path.endsWith('/invites') ? { status: 200, body: [{ code: 'abc', uses, inviter: { id: ID.bob } }] } : undefined);
  fake.emit('GUILD_CREATE', fake.guild());
  await fake.quiet();
  uses = 5;
  fake.emit('GUILD_MEMBER_ADD', { guild_id: GUILD, user: { id: '320000000000000001', username: 'eve' }, roles: [], joined_at: new Date().toISOString() });
  await fake.quiet();
  fake.intercept = () => undefined;
  assert.match(textOf(await fake.command(ID.bob, 'invites')), /has invited 1 member\./);
});

test('temporary voice channels appear and disappear', async () => {
  app.set(GUILD, 'voice.create', ID.voice);
  const move = async (channel_id: string | null) => {
    fake.emit('VOICE_STATE_UPDATE', { guild_id: GUILD, user_id: ID.bob, channel_id, member: fake.members.get(ID.bob) });
    await fake.quiet();
  };
  await move(ID.voice);
  const room = fake.channels.at(-1);
  assert.equal(room.name, 'bob’s room');
  assert.equal(fake.members.get(ID.bob)!.channel_id, room.id);
  await move(room.id);
  await move(null);
  assert.ok(!fake.channels.some((c) => c.id === room.id));
});

test('counters show a live number', async () => {
  await fake.command(ID.owner, 'counter add', { what: 'members', name: 'People: {count}' });
  const id = fake.channels.at(-1).id;
  app.cache.guilds.get(GUILD)!.count = 1234;
  await later('counter');
  assert.equal(fake.channels.find((c) => c.id === id).name, 'People: 1,234');
});

test('feeds are read whatever their format, and only from public addresses', async () => {
  const rss = readFeed('<rss><channel><title>Blog</title><item><title><![CDATA[Tom &amp; Jerry]]></title><link>https://example.com/1</link><guid>1</guid></item><item><title>bad</title><link>javascript:alert(1)</link></item></channel></rss>');
  assert.deepEqual(rss, { title: 'Blog', entries: [{ id: '1', title: 'Tom & Jerry', link: 'https://example.com/1' }] });
  const atom = readFeed('<feed><title>Videos</title><entry><id>yt:1</id><title>New &#39;one&#39;</title><link rel="alternate" href="https://youtu.be/1"/></entry></feed>');
  assert.deepEqual(atom.entries[0], { id: 'yt:1', title: "New 'one'", link: 'https://youtu.be/1' });
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1', '::ffff:10.0.0.1', '100.100.1.1', 'nonsense']) assert.ok(isPrivate(ip), ip);
  for (const ip of ['1.1.1.1', '2606:4700::1111']) assert.ok(!isPrivate(ip), ip);
  for (const url of ['http://example.com/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/', 'https://169.254.169.254/latest', 'https://2130706433/']) await assert.rejects(fetchPublic(url), /public/, url);
});

test('a stream is announced once, and a broken feed does no harm', async (t) => {
  let live: any[] = [];
  let status = 200;
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (url: any, init: any) => {
    if (!String(url).includes('twitch.tv')) return real(url, init);
    return Promise.resolve(String(url).includes('oauth2') ? Response.json({ access_token: 'x', expires_in: 9999 }) : status === 200 ? Response.json({ data: live }) : new Response('', { status }));
  });
  assert.match(textOf(await fake.command(ID.admin, 'feed add', { kind: 'twitch', source: 'https://twitch.tv/Someone' })), /Added feed 1/);
  live = [{ id: nextId(), title: 'Playing chess' }];
  fake.calls = [];
  await later('feeds');
  await later('feeds');
  assert.deepEqual(fake.posts(ID.general).map((x) => x.content), ['**someone** is live: Playing chess\nhttps://www.twitch.tv/someone']);
  status = 500;
  await later('feeds');
  assert.equal(app.db.item(GUILD, 'feed', '1').bad, 1);
  assert.equal(fake.posts(ID.general).length, 1);
});
