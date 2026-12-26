import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { boot, GUILD, ID, nextId, textOf } from './fake.ts';

const { fake, app, stop } = await boot();
after(stop);
beforeEach(() => void (fake.calls = []));
const inDm = (user: string) => ({ guild_id: undefined, member: undefined, user: fake.members.get(user)!.user });
const now = () => ({ id: String((BigInt(Date.now()) - 1420070400000n) << 22n) });
const lastCase = () => app.db.get('SELECT * FROM cases ORDER BY id DESC')!;

test('a report reaches staff, hides the message and offers actions that check permissions', async () => {
  const bad = { id: nextId(), channel_id: ID.general, content: 'something nasty', author: { id: ID.bob } };
  const form = await fake.menu(ID.ann, 'Report to staff', bad.id, { messages: { [bad.id]: bad } });
  assert.equal(form.kind, 9);
  assert.match(textOf(await fake.submit(ID.ann, 'report', { why: 'insults me' })), /Thank you/);
  const card = fake.posts(ID.staff)[0];
  assert.match(textOf(card), /\|\|something nasty\|\|/);
  assert.match(textOf(await fake.press(ID.ann, card, 'Warn')), /Only staff/);
  const done = await fake.press(ID.mod, card, 'Warn');
  assert.match(textOf(done), /New report[\s\S]*Warned <@300000000000000002>[\s\S]*Handled by/);
  assert.match(textOf(await fake.press(ID.mod2, card, 'Warn')), /expired/, 'two moderators can’t act on it twice');
});

test('a banned member can appeal by direct message, and someone else decides', async () => {
  await fake.command(ID.mod, 'ban', { who: ID.cat, why: 'spamming links' });
  const dm = fake.posts(`dm-${ID.cat}`)[0];
  assert.equal((await fake.press(ID.cat, dm, 'Appeal', inDm(ID.cat))).kind, 9);
  const form = dm.components[0].components[0].custom_id;
  assert.match(textOf(await fake.submit(ID.cat, form, { what: 'unban me' }, inDm(ID.cat))), /full sentence/);
  assert.match(textOf(await fake.submit(ID.bob, form, { what: 'let me appeal this for a friend' }, inDm(ID.bob))), /can’t find that case/);
  await fake.submit(ID.cat, form, { what: 'My account posted the links after I ran a bad file. It is clean now.' }, inDm(ID.cat));
  assert.match(textOf(await fake.press(ID.cat, dm, 'Appeal', inDm(ID.cat))), /already appealed/);

  const card = { ...fake.posts(ID.staff)[0], ...now() };
  assert.match(textOf(card), /Someone other than <@200000000000000003> should decide/);
  assert.match(textOf(await fake.press(ID.mod, card, 'Accept and undo')), /someone else should answer/);
  assert.equal((await fake.press(ID.mod2, card, 'Accept and undo')).kind, 9);
  await fake.submit(ID.mod2, card.components[0].components[0].custom_id, { text: 'Welcome back.' }, { message: card });
  assert.ok(!fake.bans.has(ID.cat));
  assert.equal(lastCase().state, 'undone');
  assert.match(fake.posts(`dm-${ID.cat}`).map(textOf).join('\n'), /accepted[\s\S]*Welcome back/);
});

test('staff can ask a question before deciding, and keep a decision with a reason', async () => {
  await fake.command(ID.mod, 'timeout', { who: ID.dan, for: '1d', why: 'flooding' });
  const dm = fake.posts(`dm-${ID.dan}`)[0];
  await fake.submit(ID.dan, dm.components[0].components[0].custom_id, { what: 'I only posted a few memes in a row.' }, inDm(ID.dan));
  const card = { ...fake.posts(ID.staff)[0], ...now() };
  const [, no, ask] = card.components[0].components.map((b: any) => b.custom_id);
  await fake.submit(ID.mod2, ask, { text: 'How many?' }, { message: card });
  const question = fake.posts(`dm-${ID.dan}`).at(-1);
  await fake.submit(ID.dan, question.components[0].components[0].custom_id, { text: 'About thirty.' }, inDm(ID.dan));
  assert.match(textOf(fake.posts(ID.staff).at(-1)), /About thirty/);
  await fake.submit(ID.mod2, no, { text: 'Thirty is too many.' }, { message: card });
  assert.equal(lastCase().state, 'upheld');
  assert.match(textOf(fake.posts(`dm-${ID.dan}`).at(-1)), /the decision stays[\s\S]*Thirty is too many/);
});

test('tickets open as private threads and are saved when closed', async () => {
  app.set(GUILD, 'tickets.log', ID.trading);
  await fake.command(ID.admin, 'ticket panel');
  const answer = await fake.submit(ID.ann, 'ticket', { about: 'I lost my role' });
  const thread = /<#(\d+)>/.exec(textOf(answer))![1]!;
  assert.equal(fake.find('POST', `/channels/${ID.general}/threads`)[0]!.body.type, 12);
  assert.match(fake.posts(thread)[0].content, new RegExp(`<@${ID.ann}>`));
  assert.match(textOf(await fake.press(ID.bob, fake.posts(thread)[0], 'Close ticket', { channel_id: thread })), /Only staff or the person/);
  await fake.press(ID.ann, fake.posts(thread)[0], 'Close ticket', { channel_id: thread });
  assert.match(fake.posts(ID.trading).at(-1)!.upload, /filename="ticket-1.txt"/);
  assert.equal(app.db.items(GUILD, 'ticket').length, 0);
});

test('accepting a form can’t hand out a role above the person accepting', async () => {
  await fake.command(ID.owner, 'form create', { name: 'Staff application', questions: 'Why you? | How old are you?', to: ID.staff, role: ID.rMod });
  await fake.submit(ID.ann, 'form:1', { q0: 'I am kind', q1: '20' });
  const card = fake.posts(ID.staff)[0];
  assert.match(textOf(await fake.press(ID.mod, card, 'Accept')), /as high as your own role/);
  await fake.press(ID.admin, card, 'Accept');
  assert.deepEqual(fake.members.get(ID.ann)!.roles, [ID.rMod]);
  fake.members.get(ID.ann)!.roles = [];
});

test('suggestions count one vote per person and show the decision', async () => {
  app.set(GUILD, 'suggestions.channel', ID.trading);
  await fake.command(ID.ann, 'suggest', { idea: 'More events' });
  const card = fake.posts(ID.trading)[0];
  await fake.press(ID.bob, card, '👍 0');
  let now = await fake.press(ID.cat, card, '👍 0');
  assert.equal(now.components[0].components[0].label, '👍 2');
  now = await fake.press(ID.cat, card, '👎 0');
  assert.deepEqual(now.components[0].components.map((b: any) => b.label), ['👍 1', '👎 1']);
  await fake.command(ID.mod, 'suggestion', { id: '1', answer: 'accept', why: 'Next month' });
  assert.match(textOf(fake.find('PATCH', /messages/)[0]!.body), /✅ Accepted: Next month/);
});
