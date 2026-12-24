// Which AI service does what, chosen from the keys in the settings file.
// Inside, Sage uses one format: Open Responses, which most providers share. Claude has its own, so it is translated here.
import type { Env } from './sage.ts';

type Price = [number, number];

export interface Route {
  url: string;
  headers: Record<string, string>;
  model: string;
  price: Price;
  /** Free tiers may train on what they receive, so they never see members' messages. */
  free: boolean;
  /** Uses Claude's Messages format. */
  claude: boolean;
  /** A provider Sage does not know, set with AI_URL. */
  own: boolean;
  /** Fields only this provider knows. */
  extra: Record<string, unknown>;
}

/** Answers yes/no questions with a chance. "chat" means an ordinary model is asked to estimate it. */
export interface Decider {
  kind: 'jev' | 'gemini' | 'openai' | 'chat';
  name: string;
  route: Route;
}

/** US dollars per million tokens, in and out, at each provider's highest normal rate. */
const PRICES: Record<string, Price> = {
  'gpt-6-luna': [0.1, 0.5], 'claude-haiku-5-5': [0.1, 0.5], 'claude-sonnet-5-6': [2, 10], 'claude-opus-5-6': [4, 20],
  'deepseek-flash': [0.3, 1.2], 'deepseek-v4-pro': [1.32, 3.96], 'kimi-k3-1-pro': [2, 10], 'kimi-k3': [3, 15],
};
const FREE: Price = [0, 0];
const isFree = (model: string) => model === 'openrouter/free' || model.endsWith(':free');
/** Tells OpenRouter to use only hosts that do not collect what they receive. */
const DENY = { provider: { data_collection: 'deny' } };
/** Nothing is stored, so the model's hidden reasoning has to travel with us. */
const KEEP_NOTHING = { store: false, include: ['reasoning.encrypted_content'] };

interface Provider {
  key?: string;
  url: string;
  names: RegExp;
  model?: string;
  judge?: string;
  /** Has promised not to train on what it receives, so it may see members' messages. */
  safe: boolean;
  extra?: Record<string, unknown>;
}

/** Accepts a base address or a full one, also of the older chat format that most providers list first. */
const endpoint = (address: string) => {
  const url = address.replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
  if (/\/(responses|messages)$/.test(url)) return url;
  return /anthropic/i.test(url) ? `${url.replace(/\/v1$/, '')}/v1/messages` : `${url}/responses`;
};

export function routes(env: Env) {
  const at = (real: string) => (env.ai ? env.ai + new URL(real).pathname : real);
  const own = env.aiUrl && /^https?:\/\//.test(env.aiUrl) && URL.canParse(env.aiUrl) ? env.aiUrl : undefined;
  const safe = env.aiPrivate === true;
  // The first one with a key is used, unless a model name points to another.
  const providers = ([
    { key: own && (env.aiKey ?? 'none'), url: endpoint(own ?? ''), names: /./, model: env.model, safe, extra: { store: false } },
    { key: env.openai, url: 'https://api.openai.com/v1/responses', names: /^(?!claude|deepseek|kimi)[^/]+$/, model: 'gpt-6-luna', safe: true, extra: KEEP_NOTHING },
    { key: env.anthropic, url: 'https://api.anthropic.com/v1/messages', names: /^claude/, model: 'claude-haiku-5-5', safe: true },
    { key: env.deepseek, url: 'https://api.deepseek.com/responses', names: /^deepseek[^/]*$/, model: 'deepseek-flash', safe },
    { key: env.kimi, url: 'https://api.moonshot.ai/v1/responses', names: /^kimi[^/]*$/, model: 'kimi-k3.1-pro', safe },
    { key: env.openrouter, url: 'https://openrouter.ai/api/v1/responses', names: /\//, model: 'openrouter/free', judge: 'openai/gpt-6-luna', safe: true, extra: KEEP_NOTHING },
  ] satisfies Provider[] as Provider[]).filter((p) => p.key);

  const set = /^([\d.]+)[\s,/]+([\d.]+)$/.exec(env.aiPrice ?? '');
  // A model without a known price is assumed to be expensive, so the daily limit holds.
  const other: Price = set ? [Number(set[1]), Number(set[2])] : [5, 25];
  const priceOf = (model: string, mine = false) => (isFree(model) ? FREE : mine && set ? other : (PRICES[model.replace(/^.*\//, '').replaceAll('.', '-')] ?? other));

  const route = (wanted: string | undefined, forMembers: boolean): Route | undefined => {
    const able = providers.filter((p) => !forMembers || p.safe);
    const p = wanted ? able.find((x) => x.names.test(wanted)) : able[0];
    const model = wanted ?? (forMembers ? p?.judge : undefined) ?? p?.model;
    if (!p || !model || (forMembers && isFree(model))) return undefined;
    const claude = p.url.endsWith('/messages');
    const mine = p === providers[0] && own !== undefined;
    const bearer: Record<string, string> = p.key === 'none' ? {} : { Authorization: `Bearer ${p.key}` };
    const official = p.url.startsWith('https://api.anthropic.com/');
    return {
      url: at(p.url), model, claude, own: mine, free: isFree(model), price: priceOf(model, mine),
      headers: claude ? { ...(official ? {} : bearer), 'x-api-key': p.key!, 'anthropic-version': '2026-10-21' } : bearer,
      extra: { ...p.extra, ...(p.key === env.openrouter && !isFree(model) ? DENY : {}) },
    };
  };

  const plain = (url: string, headers: Record<string, string>, model: string, price: Price, extra = {}): Route =>
    ({ url: at(url), headers, model, price, extra, free: isFree(model), claude: false, own: false });
  const rules = env.rulesModel;
  const deciders: (Decider & { names: RegExp })[] = [];
  const offer = (kind: Decider['kind'], names: RegExp, model: string, make: (model: string) => Route) => {
    const name = rules && names.test(rules) ? rules : model;
    deciders.push({ kind, names, name, route: make(name) });
  };
  if (env.typesafe) offer('jev', /^jev/, 'jev-1.16.0', (m) => plain('https://api.typesafe.ai/v1/systemone', { Authorization: `Bearer ${env.typesafe}` }, m, [0.042, 0]));
  if (env.openrouter) offer('jev', /\//, 'typesafe/jev-1.16', (m) => plain('https://openrouter.ai/api/v1/systemone', { Authorization: `Bearer ${env.openrouter}` }, m, isFree(m) ? FREE : m.includes('/jev') ? [0.042, 0] : [0.25, 0], DENY));
  if (env.gemini && env.geminiPaid) offer('gemini', /^gemini/, 'gemini-decision-2', (m) => plain('https://generativelanguage.googleapis.com/v1beta/decisions', { 'x-goog-api-key': env.gemini! }, m, [0.1, 0]));
  if (env.openai) offer('openai', /^gpt-6-luna$/, 'gpt-6-luna', (m) => plain('https://api.openai.com/v1/decisions', { Authorization: `Bearer ${env.openai}` }, m, [0.1, 0]));
  let decide: Decider | undefined = rules ? deciders.find((d) => d.names.test(rules)) : deciders[0];
  const chat = decide ? undefined : route(rules, true);
  if (chat) decide = { kind: 'chat', name: chat.model, route: chat };

  const talk = route(env.model, false);
  const judge = route(env.judgeModel, true);
  const harm = env.openai ? plain('https://api.openai.com/v1/moderations', { Authorization: `Bearer ${env.openai}` }, 'omni-moderation-latest', FREE) : undefined;
  const problems = [
    env.aiUrl && !own && 'AI_URL should be a web address that starts with https://.',
    own && !env.model && 'AI_URL also needs AI_MODEL, the name of the model to use there.',
    env.model && !talk && `AI_MODEL is ${env.model}, but there is no key for its provider.`,
    env.judgeModel && !judge && `AI_JUDGE_MODEL is ${env.judgeModel}, which has no key or may train on members’ messages.`,
    rules && !decide && `AI_RULES_MODEL is ${rules}, which has no key or may train on members’ messages.`,
    env.aiPrice && !set && 'AI_PRICE should look like 0.5/2: dollars per million tokens in, then out.',
  ].filter((x) => typeof x === 'string' && x !== '') as string[];
  return { talk, judge, decide, harm, problems };
}

export interface Ask {
  instructions: string;
  input: any[];
  tools?: any[];
  text?: any;
}

/** Writes a request the way Claude expects it. */
export function toClaude(model: string, ask: Ask, max: number) {
  // Claude rejects its old reasoning if the talk before it was shortened, so only the current turn's is sent back.
  const now = ask.input.findLastIndex((x) => x.role === 'user');
  const messages: { role: string; content: any[] }[] = [];
  const add = (role: string, block: any) => {
    const last = messages.at(-1);
    if (last?.role === role) last.content.push(block);
    else messages.push({ role, content: [block] });
  };
  for (const [i, x] of ask.input.entries()) {
    if (x.role === 'user') add('user', { type: 'text', text: x.content });
    else if (x.type === 'function_call') add('assistant', { type: 'tool_use', id: x.call_id, name: x.name, input: JSON.parse(x.arguments) });
    else if (x.type === 'function_call_output') add('user', { type: 'tool_result', tool_use_id: x.call_id, content: x.output });
    else if (x.type === 'message') for (const part of x.content) add('assistant', { type: 'text', text: part.text });
    else if (x.claude && i > now) add('assistant', x.claude);
  }
  return {
    model, max_tokens: max, messages,
    // The long list of commands is the same every time, so Claude may reuse it for less.
    system: [{ type: 'text', text: ask.instructions, cache_control: { type: 'ephemeral' } }],
    ...(ask.tools ? { tools: ask.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) } : {}),
    ...(ask.text ? { output_config: { format: { type: 'json_schema', schema: ask.text.format.schema } } } : {}),
  };
}

/** Reads Claude's answer into the shared format. Anything unknown is kept as it is, to be sent back unchanged. */
export const fromClaude = (content: any[]): any[] =>
  content.filter((b) => b.type !== 'text' || b.text).map((b) =>
    b.type === 'text' ? { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: b.text }] }
    : b.type === 'tool_use' ? { type: 'function_call', call_id: b.id, name: b.name, arguments: JSON.stringify(b.input ?? {}) }
    : { type: 'reasoning', claude: b });
