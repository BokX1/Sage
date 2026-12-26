import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { Ai } from '../src/ai.ts';
import type { Filter } from '../src/filters.ts';
import { routes, toClaude } from '../src/providers.ts';
import type { Env } from '../src/sage.ts';
import { forget } from '../src/talk.ts';
import { boot, BOT, GUILD, ID, say, textOf, use, wait } from './fake.ts';

// Sage with nothing but a Claude key.
const { fake, app, g, stop } = await boot({ anthropic: 'claude-test' });
after(stop);
beforeEach(() => {
  forget();
  fake.calls = [];
  fake.aiCalls = [];
  fake.aiStatus = 200;
  fake.aiError = 'scripted failure';
  fake.respond = () => claude([{ type: 'text', text: 'ok' }]);
  app.db.run('DELETE FROM spend');
});
const claude = (content: any[], stop_reason = 'end_turn') => ({ content, stop_reason });
const tool = (id: string, name: string, input: unknown) => ({ type: 'tool_use', id, name, input });
const ask = async (text: string) => {
  const before = fake.posts(ID.general).length;
  fake.say(ID.owner, ID.general, `<@${BOT}> ${text}`);
  for (let i = 0; i < 1000 && fake.posts(ID.general).length === before; i++) await wait(5);
  return fake.posts(ID.general).at(-1);
};
const env = (extra: Partial<Env>): Env => ({ token: '', db: '', geminiPaid: false, dailyLimit: 1, ...extra });
/** The same Sage, talking to other providers. */
const using = (extra: Partial<Env>) => new Ai(Object.create(app, { env: { value: env({ ai: fake.url, ...extra }) } }));
const filters = () => app.db.items<Filter>(GUILD, 'filter');
const hello = { instructions: 'Be brief.', input: [{ role: 'user', content: 'hi' }] };

test('each key reaches its own provider, in the format that provider speaks', () => {
  const seen = (extra: Partial<Env>) => {
    const { talk } = routes(env(extra));
    return talk && [talk.url, talk.model, talk.claude];
  };
  assert.deepEqual(seen({ openai: 'k' }), ['https://api.openai.com/v1/responses', 'gpt-6-luna', false]);
  assert.deepEqual(seen({ anthropic: 'k' }), ['https://api.anthropic.com/v1/messages', 'claude-haiku-5-5', true]);
  assert.deepEqual(seen({ deepseek: 'k' }), ['https://api.deepseek.com/responses', 'deepseek-flash', false]);
  assert.deepEqual(seen({ kimi: 'k' }), ['https://api.moonshot.ai/v1/responses', 'kimi-k3.1-pro', false]);
  assert.deepEqual(seen({ openrouter: 'k' }), ['https://openrouter.ai/api/v1/responses', 'openrouter/free', false]);
  assert.equal(seen({}), undefined);
  // The model's name picks the provider when there are several keys.
  const all = { openai: 'k', anthropic: 'k', deepseek: 'k', kimi: 'k', openrouter: 'k' };
  for (const [model, host] of [['claude-opus-5-6', 'api.anthropic.com'], ['kimi-k3', 'api.moonshot.ai'], ['deepseek-v4-pro', 'api.deepseek.com'], ['gpt-6.2-sol', 'api.openai.com'], ['z-ai/glm-5.3', 'openrouter.ai']])
    assert.deepEqual([new URL(routes(env({ ...all, model })).talk!.url).host, routes(env({ ...all, model })).talk!.model], [host, model]);
  assert.match(routes(env({ openai: 'k', model: 'claude-opus-5-6' })).problems[0]!, /no key for its provider/);
});

test('any other provider works from its address', () => {
  const url = (aiUrl: string) => routes(env({ aiUrl, model: 'm' })).talk?.url;
  assert.equal(url('https://ai.example/v1/'), 'https://ai.example/v1/responses');
  assert.equal(url('https://ai.example/v1/chat/completions'), 'https://ai.example/v1/responses');
  assert.equal(url('https://ai.example/api/anthropic'), 'https://ai.example/api/anthropic/v1/messages');
  assert.equal(url('http://localhost:11434/v1'), 'http://localhost:11434/v1/responses');
  assert.equal(url('localhost:11434/v1'), undefined);
  assert.match(routes(env({ aiUrl: 'localhost:11434/v1', model: 'm' })).problems[0]!, /https/);
  assert.match(routes(env({ aiUrl: 'https://ai.example/v1' })).problems[0]!, /AI_MODEL/);
  assert.deepEqual(routes(env({ aiUrl: 'https://ai.example/v1', model: 'm' })).talk!.price, [5, 25], 'an unknown price counts as a high one');
  assert.deepEqual(routes(env({ aiUrl: 'https://ai.example/v1', model: 'm', aiPrice: '0.5/2' })).talk!.price, [0.5, 2]);
  assert.deepEqual(routes(env({ aiUrl: 'http://localhost:1/v1', model: 'm' })).talk!.headers, {}, 'a local server may need no key');
});

test('members’ messages only go to providers that promise not to train on them', () => {
  for (const extra of [{ deepseek: 'k' }, { kimi: 'k' }, { aiUrl: 'https://ai.example/v1', model: 'm' }] as Partial<Env>[]) {
    const r = routes(env(extra));
    assert.ok(r.talk && !r.judge && !r.decide, JSON.stringify(extra));
    const confirmed = routes(env({ ...extra, aiPrivate: true }));
    assert.ok(confirmed.judge && confirmed.decide, 'the person who runs Sage can confirm it');
    const mixed = routes(env({ ...extra, anthropic: 'k' }));
    assert.deepEqual([mixed.judge!.url, mixed.decide!.route.url], Array(2).fill('https://api.anthropic.com/v1/messages'));
  }
  for (const model of ['deepseek-flash', 'kimi-k3.1-pro']) {
    const r = routes(env({ openai: 'k', deepseek: 'k', kimi: 'k', judgeModel: model, rulesModel: model }));
    assert.deepEqual([r.judge, r.decide, r.problems.length], [undefined, undefined, 2]);
  }
});

test('talking works with Claude, with several look-ups in one step', async () => {
  const secret = { type: 'thinking', thinking: '', signature: 'keep-me' };
  const bodies: any[] = [];
  fake.respond = (body) => {
    bodies.push(body);
    if (bodies.length === 1) return claude([secret, { type: 'text', text: 'Looking.' }, tool('a', 'look', { command: 'filter list', args: {} }), tool('b', 'look', { command: 'rule list', args: {} })], 'tool_use');
    return claude([tool('c', 'change', { changes: [{ command: 'filter add', args: { type: 'invites' } }] })], 'tool_use');
  };
  const card = await ask('block invites please');
  assert.match(textOf(card), /invites/);
  assert.equal(filters().length, 0, 'nothing happens before Apply');
  const [first, second] = bodies;
  const { path, headers } = fake.aiCalls[0]!;
  assert.deepEqual([path, headers['x-api-key'], headers['anthropic-version'], headers.authorization], ['/v1/messages', 'claude-test', '2026-10-21', undefined]);
  assert.deepEqual(first.tools.map((t: any) => [t.name, t.input_schema.type]), [['look', 'object'], ['change', 'object']]);
  assert.ok(!('store' in first || 'input' in first || 'instructions' in first));
  // Claude refuses its reasoning if anything before it changed.
  assert.deepEqual(second.system, first.system);
  assert.deepEqual(second.messages.slice(0, 1), first.messages);
  assert.deepEqual(second.messages[1].content[0], secret);
  assert.deepEqual(second.messages.map((m: any) => [m.role, ...m.content.map((b: any) => b.type)]), [
    ['user', 'text'], ['assistant', 'thinking', 'text', 'tool_use', 'tool_use'], ['user', 'tool_result', 'tool_result'],
  ]);

  fake.respond = (body) => (bodies.push(body), claude([{ type: 'text', text: 'Sure.' }]));
  assert.match(textOf(await ask('thanks')), /Sure/);
  const later = bodies.at(-1).messages;
  assert.ok(!JSON.stringify(later).includes('keep-me'), 'reasoning from an earlier message is left out');
  assert.deepEqual(later.at(-1).content.map((b: any) => b.type), ['tool_result', 'text']);
  await fake.press(ID.owner, card, 'Apply');
  assert.equal(filters().length, 1);
});

test('half an answer or a refusal changes nothing', async () => {
  const before = filters().length;
  const half = [tool('x', 'change', { changes: [{ command: 'filter add', args: { type: 'caps' } }] })];
  for (const [reason, words] of [['max_tokens', /did not finish/], ['schema_enforcement_failed', /did not finish/], ['refusal', /refused/]] as const) {
    forget();
    fake.respond = () => claude(half, reason);
    const card = await ask('block shouting');
    assert.match(textOf(card), words);
    assert.ok(!card.components?.length, `${reason} offers nothing to apply`);
  }
  assert.equal(filters().length, before);
  fake.respond = () => ({ status: 'incomplete', output: use('change', {}) });
  await assert.rejects(using({ openai: 'k' }).respond(g, 'talk', hello, 100), /did not finish/);
});

test('rules in plain words work with only a Claude key', async () => {
  let chance = 97;
  fake.respond = (body) => {
    const { required } = body.output_config.format.schema;
    return claude([{ type: 'text', text: JSON.stringify(required.includes('certain') ? { why: 'Offers an account.', breaks_rule: true, certain: true } : Object.fromEntries(required.map((k: string) => [k, chance]))) }]);
  };
  await fake.command(ID.mod, 'rule add', { text: 'No selling accounts' });
  await fake.command(ID.mod, 'rule mode', { id: '1', mode: 'suggest' });
  fake.aiCalls = [];
  fake.say(ID.bob, ID.general, `selling my account, ask <@${ID.ann}> or bob`);
  await fake.quiet(100);
  assert.equal(fake.posts(ID.staff).length, 1);
  const sent = JSON.stringify(fake.aiCalls[0]!.body);
  assert.match(sent, /No selling accounts/);
  assert.ok(!sent.includes(ID.ann) && !sent.includes(ID.bob), 'no IDs');
  for (const odd of [5, 'nonsense']) {
    chance = odd as number;
    fake.calls = [];
    fake.say(ID.bob, ID.general, `selling another account ${odd}`);
    await fake.quiet(100);
    assert.equal(fake.posts(ID.staff).length, 0, 'an answer that makes no sense accuses nobody');
  }
  assert.match(textOf(await fake.command(ID.mod, 'status')), /claude-haiku-5-5/);
});

test('OpenAI’s decision service answers rules with only an OpenAI key', async () => {
  fake.decide = (body) => Object.fromEntries(body.questions.map((q: any) => [q.name, 0.8]));
  const ai = using({ openai: 'k' });
  assert.deepEqual(await ai.decide(g, { message: 'hi' }, { r1: { instructions: 'Rude?', yes: 'It is', no: 'It is not' } }), { r1: 0.8 });
  const { path, body } = fake.aiCalls[0]!;
  assert.equal(path, '/v1/decisions');
  assert.deepEqual(body.input[0].content, [{ type: 'input_json', data: { message: 'hi' } }]);
  assert.deepEqual(body.questions, [{ type: 'predicate', name: 'r1', instructions: 'Rude?\nYes: It is\nNo: It is not' }]);
});

test('the model that checks rules can be chosen, and is always told not to collect data', async () => {
  fake.decide = () => ({ r1: 0.9 });
  const ai = using({ openrouter: 'k', rulesModel: 'perplexity/pplx-decider-v1.3:free' });
  await ai.decide(g, { message: 'hi' }, { r1: { instructions: 'Rude?' } });
  assert.equal(fake.aiCalls[0]!.body.model, 'perplexity/pplx-decider-v1.3:free');
  assert.deepEqual(fake.aiCalls[0]!.body.provider, { data_collection: 'deny' });
  assert.equal(using({ openrouter: 'k' }).routes.decide!.name, 'typesafe/jev-1.16');
});

test('DeepSeek and Kimi get back their own reasoning and no fields they don’t know', async () => {
  const thought = { type: 'reasoning', id: 'r', content: [{ type: 'reasoning_text', text: 'hm' }] };
  for (const extra of [{ deepseek: 'k' }, { kimi: 'k', aiPrivate: true }] as Partial<Env>[]) {
    fake.aiCalls = [];
    fake.respond = () => [thought, ...say('hi')];
    const output = await using(extra).respond(g, 'talk', hello, 100);
    await using(extra).respond(g, 'talk', { ...hello, input: [...hello.input, ...output] }, 100);
    assert.deepEqual(fake.aiCalls[1]!.body.input[1], thought);
    assert.deepEqual(Object.keys(fake.aiCalls[0]!.body).sort(), ['input', 'instructions', 'max_output_tokens', 'model']);
  }
});

test('only an unknown provider may skip the request to store nothing', async () => {
  fake.aiStatus = (_, body) => ('store' in body ? 400 : 200);
  fake.aiError = 'Unknown parameter: store';
  fake.respond = () => say('hi');
  const other = using({ aiUrl: 'https://ai.example/v1', model: 'm', aiPrice: '0/0' });
  await other.respond(g, 'talk', hello, 100);
  await other.respond(g, 'talk', hello, 100);
  assert.deepEqual(fake.aiCalls.map((c) => c.body.store), [false, undefined, undefined], 'it asks once, then remembers');
  fake.aiCalls = [];
  for (const extra of [{ openai: 'k' }, { openrouter: 'k', model: 'openai/gpt-6-luna' }] as Partial<Env>[]) await assert.rejects(using(extra).respond(g, 'talk', hello, 100), /refused the request/);
  assert.ok(fake.aiCalls.length === 2 && fake.aiCalls.every((c) => c.body.store === false));
});

test('what Claude reuses is counted at its own price', async () => {
  fake.respond = () => ({ ...claude([{ type: 'text', text: 'ok' }]), usage: { input_tokens: 1000, cache_creation_input_tokens: 1000, cache_read_input_tokens: 10_000, output_tokens: 1000 } });
  const ai = using({ anthropic: 'k' });
  await ai.respond(g, 'talk', hello, 100);
  assert.ok(Math.abs(ai.spent(GUILD) - (3250 * 0.1 + 1000 * 0.5) / 1e6) < 1e-12);
  assert.deepEqual(toClaude('m', { ...hello, text: { format: { schema: { type: 'object' } } } }, 5).output_config, { format: { type: 'json_schema', schema: { type: 'object' } } });
});
