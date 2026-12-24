import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { P } from '../src/discord.ts';
import { look, readPng, samePrint } from '../src/images.ts';
import { scam, Tracker, type Filter } from '../src/filters.ts';
import { broken } from '../src/filters.ts';
import type { Post } from '../src/sage.ts';
import { boot, GUILD, ID, nextId, textOf } from './fake.ts';

const { fake, app, g, stop } = await boot();
after(stop);
beforeEach(() => void (fake.calls = []));

const post = (text: string, extra: Partial<Post> = {}): Post => ({ id: '1', guild: GUILD, channel: ID.general, user: ID.ann, name: 'ann', roles: [], text, meta: {}, at: Date.now(), ...extra });
const filter = (type: Filter['type'], extra: Partial<Filter> = {}): Filter => ({ type, then: 'delete', only: [], skip: [], roles: [], ...extra });
const hit = (f: Filter, p: Post) => broken(g, p, f, new Tracker().add(p));

test('blocked words are found through common disguises, without catching normal words', () => {
  const f = filter('words', { block: ['badword', 'scam*'] });
  for (const text of ['badword', 'BADWORD!', 'b\u200badword', 'ｂａｄｗｏｒｄ', 'b4dw0rd', 'bаdword', 'scammers here']) assert.ok(hit(f, post(text)), text);
  for (const text of ['badwording', 'a scan', 'good words']) assert.equal(hit(f, post(text)), undefined, text);
});

test('scam links are recognised and normal links are not', () => {
  for (const text of [
    'free nitro here https://dlscord.com/gift', 'https://steamcommunlty.com/trade', '[steamcommunity.com/gift](https://evil.example/x)',
    'claim your free nitro https://bit.example/abc', '@everyone look https://thing.example', 'https://discord-nitro-gift.example/claim', 'http://185.22.1.9/login',
  ]) assert.ok(scam(text, {}), text);
  for (const text of [
    'https://discord.com/channels/1/2', 'my guide https://discordjs.guide/intro', 'https://github.com/a/b', 'https://steamcommunity.com/id/me',
    '[docs](https://example.com/docs)', '[example.com](https://www.example.com/docs)', 'free nitro is a scam, be careful', 'I found a free game',
  ]) assert.equal(scam(text, {}), undefined, text);
});

test('each kind of filter triggers at its limit', () => {
  assert.ok(hit(filter('invites'), post('join discord.gg/abc123')));
  assert.equal(hit(filter('invites', { allow: ['abc123'] }), post('join discord.gg/abc123')), undefined);
  assert.ok(hit(filter('links'), post('see https://example.com')));
  assert.equal(hit(filter('links', { allow: ['example.com'] }), post('see https://www.example.com/x')), undefined);
  assert.equal(hit(filter('links', { block: ['bad.example'] }), post('see https://example.com')), undefined);
  assert.ok(hit(filter('mentions', { limit: 3 }), post('', { meta: { m: 3 } })));
  assert.ok(hit(filter('caps'), post('THIS IS VERY LOUD TEXT')));
  assert.equal(hit(filter('caps'), post('OK LOL')), undefined);
  assert.ok(hit(filter('emoji', { limit: 3 }), post('😀😀<:a:123>')));
  assert.ok(hit(filter('files'), post('', { meta: { f: ['game.exe'] } })));
  assert.equal(hit(filter('files'), post('', { meta: { f: ['cat.png'] } })), undefined);
  assert.ok(hit(filter('spoilers', { limit: 2 }), post('||a|| ||b||')));
  assert.ok(hit(filter('unreadable'), post('h̷̢̛e̴̢̛l̵̢̛p̶̢̛')));
  assert.equal(hit(filter('unreadable'), post('café tiếng Việt नमस्ते')), undefined);
  assert.ok(hit(filter('media', { only: [ID.general] }), post('just text')));
  assert.equal(hit(filter('media', { only: [ID.trading] }), post('just text')), undefined);
});

test('exempt roles and channels are respected', () => {
  assert.equal(hit(filter('links', { roles: [ID.rTrusted] }), post('https://a.example', { roles: [ID.rTrusted] })), undefined);
  assert.equal(hit(filter('links', { skip: [ID.general] }), post('https://a.example')), undefined);
});

test('a spam burst is deleted as a whole and punished once', async () => {
  await fake.command(ID.mod, 'filter add', { type: 'spam', limit: 4, then: 'timeout', for: '10m' });
  for (let i = 0; i < 6; i++) fake.say(ID.bob, ID.general, `hello ${i}`);
  await fake.quiet();
  assert.equal(fake.find('PATCH', `/guilds/${GUILD}/members/${ID.bob}`).length, 1);
  const deleted = new Set(fake.calls.filter((c) => c.path.includes('/messages/') && (c.method === 'DELETE' || c.path.endsWith('bulk-delete'))).flatMap((c) => c.body?.messages ?? [c.path.split('/').at(-1)]));
  assert.equal(deleted.size, 6);
  await fake.command(ID.mod, 'filter remove', { id: '1' });
});

test('staff are never filtered, and a new filter previews against past messages', async () => {
  fake.say(ID.cat, ID.general, 'buy my coins at https://coins.example');
  fake.say(ID.mod, ID.general, 'official link https://coins.example');
  await fake.quiet();
  const ask = await fake.command(ID.mod, 'filter add', { type: 'links', then: 'delete', preview: true });
  assert.match(textOf(ask), /would have caught \*\*1\*\* of \d+ messages, from 1 member/);
  await fake.press(ID.mod, ask, 'Apply');
  fake.calls = [];
  fake.say(ID.mod, ID.general, 'https://another.example');
  await fake.quiet();
  assert.equal(fake.find('DELETE', /messages/).length, 0);
  fake.say(ID.cat, ID.general, 'https://another.example');
  await fake.quiet();
  assert.equal(fake.find('DELETE', /messages/).length, 1);
  await fake.command(ID.mod, 'filter remove', { id: '2' });
});

test('editing a clean message into a bad one is still caught', async () => {
  const made = await fake.command(ID.mod, 'filter add', { type: 'words', block: 'badword' });
  const m = fake.say(ID.cat, ID.general, 'hello there');
  await fake.quiet();
  fake.emit('MESSAGE_UPDATE', { ...m, content: 'badword', edited_timestamp: new Date().toISOString() });
  await fake.quiet();
  assert.equal(fake.find('DELETE', `/channels/${ID.general}/messages/${m.id}`).length, 1);
  await fake.press(ID.mod, made, 'Undo');
  assert.equal(app.db.items(GUILD, 'filter').length, 0);
});

test('nobody can make a filter do what they could not do themselves', async () => {
  fake.members.get(ID.dan)!.roles = [ID.rTrusted];
  app.set(GUILD, 'staff.mods', [ID.rTrusted]);
  assert.match(textOf(await fake.command(ID.dan, 'filter add', { type: 'links', then: 'ban' })), /You need permission to ban/);
  app.set(GUILD, 'staff.mods', null);
  fake.members.get(ID.dan)!.roles = [];
});

test('a hacked long-time member is paused, cleaned up and never banned', async () => {
  for (const channel of [ID.general, ID.trading, ID.voice]) fake.say(ID.ann, channel, 'new game I made, try it https://files.example/game');
  await fake.quiet();
  assert.ok(!fake.bans.has(ID.ann));
  const pause = fake.find('PATCH', `/guilds/${GUILD}/members/${ID.ann}`);
  assert.equal(pause.length, 1);
  assert.ok(Date.parse(pause[0]!.body.communication_disabled_until) > Date.now() + 27 * 86_400_000);
  assert.equal(fake.calls.filter((c) => c.method === 'DELETE' && c.path.includes('/messages/')).length, 3);
  const dm = fake.posts(`dm-${ID.ann}`)[0];
  assert.match(textOf(dm), /You are not in trouble/);
  const alert = fake.posts(ID.staff)[0];
  assert.match(textOf(alert), /They were not banned/);

  await fake.press(ID.ann, dm, 'I have secured my account', { guild_id: undefined, member: undefined, user: fake.members.get(ID.ann)!.user });
  assert.match(textOf(fake.posts(ID.staff)[1]), /says their account is secure/);
  assert.match(textOf(await fake.press(ID.bob, alert, 'Restore access')), /Only staff/);
  await fake.press(ID.mod, alert, 'Restore access');
  assert.equal(fake.members.get(ID.ann)!.communication_disabled_until, null);
  assert.match(textOf(fake.posts(`dm-${ID.ann}`).at(-1)), /You have access/);
});

test('hacked staff are cleaned up after but never punished', async () => {
  for (const channel of [ID.general, ID.trading, ID.voice]) fake.say(ID.mod2, channel, 'free nitro https://files.example/nitro');
  await fake.quiet();
  assert.equal(fake.find('PATCH', /members/).length, 0);
  assert.match(textOf(fake.posts(ID.admins)[0]), /never act against staff on my own/);
});

test('a raid pauses invites and can be cleaned up, sparing members who got a role', async () => {
  const raiders: string[] = [];
  for (let i = 0; i < 12; i++) {
    const id = nextId();
    raiders.push(id);
    fake.members.set(id, { user: { id, username: `raid${i}` }, roles: [], joined_at: new Date().toISOString() });
    fake.emit('GUILD_MEMBER_ADD', { guild_id: GUILD, ...fake.members.get(id) });
  }
  await fake.quiet();
  assert.equal(fake.find('PUT', `/guilds/${GUILD}/incident-actions`).length, 1);
  fake.members.get(raiders[0]!)!.roles = [ID.rTrusted];
  const alert = fake.posts(ID.staff).find((m) => /Possible raid/.test(textOf(m)));
  assert.match(textOf(await fake.press(ID.mod, alert, 'Ban everyone who joined')), /Only admins|need the/);
  await fake.press(ID.owner, await fake.command(ID.owner, 'raid ban'), 'Apply');
  assert.equal(fake.bans.size, 11);
  assert.ok(!fake.bans.has(raiders[0]!));
  await fake.command(ID.mod, 'raid end');
  fake.bans.clear();
});

test('rogue staff lose their staff roles, and only the owner can undo that', async () => {
  for (let i = 0; i < 9; i++) fake.emit('GUILD_AUDIT_LOG_ENTRY_CREATE', { guild_id: GUILD, action_type: 12, user_id: ID.admin, target_id: '1' });
  await fake.quiet();
  assert.deepEqual(fake.members.get(ID.admin)!.roles, []);
  const alert = fake.posts(ID.admins)[0];
  assert.match(textOf(alert), /took away their staff roles/);
  assert.match(textOf(await fake.press(ID.mod, alert, 'Undo')), /Only the server owner/);
  await fake.press(ID.owner, alert, 'Undo');
  assert.deepEqual(fake.members.get(ID.admin)!.roles, [ID.rAdmin]);
});

test('giving everyone staff powers is reverted', async () => {
  fake.emit('GUILD_AUDIT_LOG_ENTRY_CREATE', { guild_id: GUILD, action_type: 31, user_id: ID.admin, target_id: GUILD, changes: [{ key: 'permissions', old_value: '1024', new_value: String(1024n | P.Administrator) }] });
  await fake.quiet();
  assert.equal(fake.find('PATCH', `/guilds/${GUILD}/roles/${GUILD}`)[0]!.body.permissions, '1024');
});

test('a snapshot brings back deleted channels, and only the owner can use it', async () => {
  await fake.command(ID.admin, 'snapshot take');
  await app.rest.call('DELETE', `/channels/${ID.trading}`);
  await fake.quiet();
  assert.match(textOf(await fake.command(ID.admin, 'snapshot restore')), /Only the server owner/);
  const ask = await fake.command(ID.owner, 'snapshot restore');
  assert.match(textOf(ask), /Bring back 0 roles and 1 channel.*\n#trading/);
  await fake.press(ID.owner, ask, 'Apply');
  assert.ok(fake.channels.some((c) => c.name === 'trading' && c.id !== ID.trading));
});

test('verification refuses staff roles and checks the answer', async () => {
  assert.match(textOf(await fake.command(ID.admin, 'verify', { role: ID.rMod })), /staff permissions/);
  await fake.command(ID.admin, 'verify', { role: ID.rTrusted, question: 'What is 2+2?', answer: '4, four' });
  const panel = fake.posts(ID.general).at(-1);
  assert.equal((await fake.press(ID.bob, panel, 'Verify')).kind, 9);
  assert.match(textOf(await fake.submit(ID.bob, 'verify', { answer: '5' })), /not the right answer/);
  await fake.submit(ID.bob, 'verify', { answer: ' Four ' });
  assert.deepEqual(fake.members.get(ID.bob)!.roles, [ID.rTrusted]);
});

/** Makes a small PNG from a brightness function. */
function png(w: number, h: number, at: (x: number, y: number) => number): Buffer {
  const chunk = (name: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(name, 4, 'latin1');
    return Buffer.concat([head, body, Buffer.alloc(4)]);
  };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(w);
  size.writeUInt32BE(h, 4);
  size.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 1; // "sub" filter: each pixel is stored as the difference from the one before
    for (let x = 0; x < w; x++) for (let k = 0; k < 3; k++) raw[y * (w * 3 + 1) + 1 + x * 3 + k] = (at(x, y) - (x ? at(x - 1, y) : 0)) & 255;
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', size), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('a resized image is recognised and a different one is not', () => {
  // Soft shapes, like a real picture shrunk to a thumbnail, with some noise from saving it again.
  const wave = (w: number, shift = 0) => (x: number, y: number) =>
    Math.round(127 + 60 * Math.sin((x / w) * 6 + shift) + 50 * Math.cos((y / w) * 5 + (x / w) * 3 + shift) + ((x * 7 + y * 13) % 5));
  let n = 0;
  const print = (w: number, h: number, f: (x: number, y: number) => number) => ({ look: look(readPng(png(w, h, f))!), exact: String(n++) });
  const a = print(36, 32, wave(36));
  assert.ok(a.look);
  assert.ok(samePrint(a, print(72, 64, wave(72))));
  assert.ok(!samePrint(a, print(36, 32, wave(36, 2))));
  assert.equal(look(readPng(png(36, 32, () => 90))!), undefined, 'a plain image is never matched');
  assert.equal(readPng(Buffer.from('not a picture at all, but long enough to try to read it as one')), undefined);
});
