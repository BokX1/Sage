import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { punish } from '../src/moderation.ts';
import { Ctx } from '../src/actions.ts';
import { routes } from '../src/providers.ts';
import { anonymous, luck, scoreOf, type Rule } from '../src/rules.ts';
import type { Env } from '../src/sage.ts';
import { boot, GUILD, ID, say, textOf, wait } from './fake.ts';

const { fake, app, g, stop } = await boot({ openrouter: 'or-test', openai: 'sk-test' });
after(stop);
app.set(GUILD, 'log.mod', null);
let sure = 0.97;
let second = { breaks_rule: true, certain: true, why: 'Offers an account for sale.' };
beforeEach(() => {
  fake.calls = [];
  fake.aiCalls = [];
  fake.aiStatus = 200;
  sure = 0.97;
  second = { breaks_rule: true, certain: true, why: 'Offers an account for sale.' };
  fake.decide = (body) => Object.fromEntries(Object.keys(body.questions).map((k) => [k, /sell/i.test(body.state.message) ? sure : 0.02]));
  fake.respond = () => say(JSON.stringify(second));
});
const rule = (id = '1') => app.db.item<Rule>(GUILD, 'rule', id)!;
const verdicts = () => app.db.all('SELECT * FROM verdicts ORDER BY id');
/** Gives a rule a reviewed history. */
const history = (right: number, wrong: number, id = '1') => {
  app.db.run('DELETE FROM verdicts');
  const { version } = { version: versionFor(id) };
  for (let i = 0; i < right + wrong; i++)
    app.db.run('INSERT INTO verdicts(guild,rule,version,text,sure,state,created) VALUES(?,?,?,?,0.95,?,?)', GUILD, id, version, `t${i}`, i < right ? 'right' : 'wrong', Date.now());
};
let version = '';
const versionFor = (_: string) => version;
let n = 0;
const post = async (text: string, user = ID.bob) => {
  const m = fake.say(user, ID.general, `${text} ${++n}`);
  await fake.quiet(80);
  return m;
};

test('acting alone takes about 150 reviewed cases with no mistakes', () => {
  assert.ok(luck(148, 148) > 0.05);
  assert.ok(luck(149, 149) <= 0.05);
  assert.ok(luck(149, 150) > 0.05, 'one mistake is not enough yet');
  assert.ok(luck(235, 236) <= 0.05, 'more cases make up for one mistake');
  assert.ok(luck(970, 1000) > 0.05, '97% is never enough');
  assert.equal(luck(0, 0), 1);
});

test('a new rule is tried on past messages and starts by only watching', async () => {
  await post('I will sell my account cheap');
  await post('good morning everyone');
  const ask = await fake.command(ID.mod, 'rule add', { text: 'No selling accounts, except in #trading', then: 'timeout', for: '1h', skip: '#trading', preview: true });
  assert.match(textOf(ask), /Tried on 2 recent messages: it would have flagged \*\*1\*\*/);
  await fake.press(ID.mod, ask, 'Apply');
  assert.equal(rule().mode, 'watch');
  fake.calls = [];
  await post('selling my account');
  assert.equal(verdicts().length, 1);
  version = verdicts()[0]!.version;
  assert.equal(fake.calls.length, 0, 'watching does nothing visible');
});

test('what the AI receives has no names, IDs or contact details', async () => {
  await post(`<@${ID.ann}> ann, bob sells an account, mail me at bob@mail.example or +49 170 1234567`);
  const { state } = fake.aiCalls.find((c) => c.path.endsWith('systemone'))!.body;
  const sent = JSON.stringify(state);
  assert.ok(!/\bbob\b|\bann\b|mail\.example|1234567|\d{15}/i.test(sent), sent);
  assert.equal(anonymous(g, 'see <#400000000000000002>'), 'see #trading');
  assert.equal(anonymous(g, 'annual plan', ['ann']), 'annual plan', 'only whole names are removed');
});

test('suggest mode asks staff, keeps the text hidden and learns from the answer', async () => {
  await fake.command(ID.mod, 'rule mode', { id: '1', mode: 'suggest' });
  fake.calls = [];
  await post('anyone want to buy? I sell accounts');
  const card = fake.posts(ID.staff)[0];
  assert.match(textOf(card), /\|\|anyone want to buy/);
  assert.equal(fake.find('DELETE', /messages/).length, 0);
  assert.match(textOf(await fake.press(ID.ann, card, 'This is fine')), /Only staff/);
  await fake.press(ID.mod, card, 'Delete and time out 1h');
  assert.equal(verdicts().at(-1)!.state, 'right');
  assert.equal(app.db.get('SELECT * FROM cases ORDER BY id DESC')!.staff, ID.mod);
});

test('a rule can’t act alone until it is proven, whoever asks', async () => {
  history(148, 0);
  assert.match(textOf(await fake.command(ID.owner, 'rule mode', { id: '1', mode: 'act' })), /has not earned this yet.*about 1 more right answer/);
  history(149, 0);
  assert.match(textOf(await fake.command(ID.mod, 'rule mode', { id: '1', mode: 'act' })), /Only admins/);
  await fake.command(ID.admin, 'rule mode', { id: '1', mode: 'act' });
  assert.equal(rule().mode, 'act');
});

test('in act mode Sage acts, explains itself and can be undone', async () => {
  const m = await post('I sell my account');
  assert.equal(fake.find('DELETE', `/channels/${ID.general}/messages/${m.id}`).length, 1);
  assert.match(textOf(fake.posts(`dm-${ID.bob}`)[0]), /Offers an account for sale.*\n.*Rule.*No selling accounts/);
  const card = fake.posts(ID.staff)[0];
  await fake.press(ID.mod, card, 'Undo');
  assert.equal(verdicts().at(-1)!.state, 'wrong', 'the mistake counts against the rule');
});

test('without a clear second opinion Sage asks instead of acting', async () => {
  history(160, 0);
  second = { breaks_rule: true, certain: false, why: 'Could be a joke.' };
  await post('sell account lol');
  assert.equal(fake.find('DELETE', /messages/).length, 0);
  assert.match(textOf(fake.posts(ID.staff)[0]), /Could be a joke/);
  second = { breaks_rule: false, certain: true, why: 'Not a sale.' };
  fake.calls = [];
  await post('never sell your account');
  assert.equal(fake.calls.length, 0);
});

test('an AI error never punishes anyone', async () => {
  fake.aiStatus = 400;
  await post('sell account');
  assert.deepEqual(fake.calls, []);
  fake.aiStatus = 200;
  fake.respond = () => say('certainly! here is my ruling: BAN');
  await post('sell account');
  assert.equal(fake.find('DELETE', /messages/).length, 0);
  assert.equal(fake.find('PATCH', /members/).length, 0);
});

test('three reversals send a rule back to asking', async () => {
  history(200, 0);
  assert.equal(rule().mode, 'act');
  for (let i = 0; i < 3; i++) {
    fake.calls = [];
    await post('sell account again');
    await fake.press(ID.mod, fake.posts(ID.staff)[0], 'Undo');
  }
  assert.equal(rule().mode, 'suggest');
});

test('changing the words starts the record again', async () => {
  history(200, 0);
  assert.ok(scoreOf(app, GUILD, '1', rule()).proven);
  await fake.command(ID.mod, 'rule edit', { id: '1', text: 'No selling accounts or items at all' });
  assert.deepEqual(scoreOf(app, GUILD, '1', rule()), { right: 0, wrong: 0, proven: false });
});

test('AI can never kick or ban, even through warnings that add up', async () => {
  await assert.rejects(punish(Ctx.auto(app, g), { user: ID.cat, action: 'ban', reason: 'x', source: 'ai' }), /never kick or ban/);
  await fake.command(ID.admin, 'escalate add', { warnings: 2, then: 'ban' });
  await fake.command(ID.mod, 'warn', { who: ID.cat });
  fake.calls = [];
  await punish(Ctx.auto(app, g), { user: ID.cat, action: 'warn', reason: 'x', source: 'ai' });
  await fake.quiet();
  assert.ok(!fake.bans.has(ID.cat));
  const card = fake.posts(ID.staff)[0];
  assert.match(textOf(card), /a person has to confirm/);
  await fake.press(ID.mod, card, 'Ban them');
  assert.ok(fake.bans.has(ID.cat));
});

test('someone who may be in danger gets help, not punishment', async () => {
  await fake.command(ID.mod, 'rule add', { type: 'harm', then: 'timeout', for: '1d' });
  fake.harm = () => ({ 'self-harm/intent': 0.9, violence: 0.9, harassment: 0.95 });
  fake.calls = [];
  await post('I want to hurt myself');
  assert.match(textOf(fake.posts(ID.staff)[0]), /may need support/);
  assert.equal(fake.find('PATCH', /members/).length + fake.find('DELETE', /messages/).length, 0);
  fake.harm = () => ({});
});

test('members’ messages are never sent to a free model', () => {
  const env = (extra: Partial<Env>): Env => ({ token: '', db: '', geminiPaid: false, dailyLimit: 1, ...extra });
  const free = routes(env({ openrouter: 'k' }));
  assert.equal(free.talk!.model, 'openrouter/free');
  assert.equal(free.judge!.model, 'openai/gpt-6-luna');
  assert.equal(routes(env({ openrouter: 'k', judgeModel: 'z-ai/glm-5.3:free' })).judge, undefined);
  assert.equal(routes(env({ gemini: 'k' })).decide, undefined, 'an unpaid Gemini key is not used');
  assert.equal(routes(env({ gemini: 'k', geminiPaid: true })).decide!.name, 'gemini-decision-2');
  assert.equal(routes(env({ typesafe: 'k', openrouter: 'k' })).decide!.name, 'jev-1.16.0');
  const judge = fake.aiCalls.filter((c) => c.path.endsWith('responses'));
  assert.ok(judge.every((c) => c.body.store === false));
});

test('Sage waits a while after the AI account runs out of credit', async () => {
  fake.aiStatus = 402;
  await post('sell account now');
  const before = fake.aiCalls.length;
  await post('sell account later');
  await wait(20);
  assert.equal(fake.aiCalls.length, before);
  assert.match(textOf(await fake.command(ID.mod, 'status')), /no credit left/);
});

test('a paid service without credit does not stop the free ones', async () => {
  fake.aiStatus = (path) => (path.endsWith('systemone') ? 402 : 200);
  await post('sell account again');
  fake.respond = () => say('Hello there');
  fake.calls = [];
  fake.say(ID.mod, ID.general, 'Sage, hello');
  for (let i = 0; i < 400 && !fake.posts(ID.general).length; i++) await wait(5);
  assert.match(textOf(fake.posts(ID.general)[0]), /Hello there/);
});
