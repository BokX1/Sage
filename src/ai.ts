// The AI services, and the budget that every call must fit inside.
import { action } from './actions.ts';
import type { Guild } from './discord.ts';
import { setting, type Env, type Sage } from './sage.ts';
import { count, Fail, fmtTime, log, pause } from './util.ts';

setting('ai.daily_cents', 'int:0-100000 Most US cents this server may spend on AI per day', 50, 3);

/** AI is off, out of budget or not answering. Nothing is ever punished because of this. */
export class NoAi extends Fail {}

interface Route {
  url: string;
  key: string;
  model: string;
  openrouter: boolean;
  /** Free tiers may train on what they receive, so they never see members' messages. */
  free: boolean;
}

/** US dollars per million tokens, in and out. An unknown model is assumed to be expensive until its cost is reported. */
const PRICES: Record<string, [number, number]> = { 'gpt-6-luna': [0.1, 0.5], jev: [0.042, 0], gemini: [0.1, 0] };
const UNKNOWN: [number, number] = [5, 25];
const isFree = (model: string) => model === 'openrouter/free' || model.endsWith(':free');

export function routes(env: Env) {
  const at = (real: string) => (env.ai ? env.ai + new URL(real).pathname : real);
  const route = (model: string | undefined, openaiDefault: string, routerDefault: string): Route | undefined => {
    // A name with a slash is an OpenRouter model.
    const openai = env.openai && !(model?.includes('/') && env.openrouter);
    if (openai) return { url: at('https://api.openai.com/v1/responses'), key: env.openai!, model: model ?? openaiDefault, openrouter: false, free: false };
    if (!env.openrouter) return undefined;
    const name = model ?? routerDefault;
    return { url: at('https://openrouter.ai/api/v1/responses'), key: env.openrouter, model: name, openrouter: true, free: isFree(name) };
  };
  const talk = route(env.model, 'gpt-6-luna', 'openrouter/free');
  const judge = route(env.judgeModel, 'gpt-6-luna', 'openai/gpt-6-luna');
  const decide = env.typesafe
    ? { name: 'jev-1.16.0', url: at('https://api.typesafe.ai/v1/systemone'), key: env.typesafe, gemini: false }
    : env.openrouter
      ? { name: 'typesafe/jev-1.16', url: at('https://openrouter.ai/api/v1/systemone'), key: env.openrouter, gemini: false }
      : env.gemini && env.geminiPaid
        ? { name: 'gemini-decision-2', url: at('https://generativelanguage.googleapis.com/v1beta/decisions'), key: env.gemini, gemini: true }
        : undefined;
  const harm = env.openai ? { url: at('https://api.openai.com/v1/moderations'), key: env.openai } : undefined;
  return { talk, judge: judge?.free ? undefined : judge, decide, harm };
}

export interface Question {
  instructions: string;
  yes?: string;
  no?: string;
}

const today = () => new Date().toISOString().slice(0, 10);

export class Ai {
  readonly routes: ReturnType<typeof routes>;
  /** Services that fail are left alone for a while, each on its own: one without credit must not stop a free one. */
  private readonly trouble = new Map<string, { failures: number; until: number; why: string }>();
  private reserved = 0;
  private readonly app: Sage;
  constructor(app: Sage) {
    this.app = app;
    this.routes = routes(app.env);
  }

  get problem() {
    return [...this.trouble.values()].find((t) => t.until)?.why;
  }
  spent(guild?: string): number {
    const row = guild === undefined
      ? this.app.db.get('SELECT total(usd) AS usd FROM spend WHERE day=?', today())
      : this.app.db.get('SELECT usd FROM spend WHERE day=? AND guild=?', today(), guild);
    return row?.usd ?? 0;
  }
  limit(guild: string) {
    return this.app.get<number>(guild, 'ai.daily_cents') / 100;
  }

  /** Makes one call. The most it could cost is held back first, so parallel calls can't overshoot the limit. */
  private async pay(g: Guild, url: string, headers: Record<string, string>, body: unknown, price: [number, number], maxOut: number, tries: number): Promise<any> {
    const trouble = this.trouble.get(url);
    if (trouble && Date.now() < trouble.until) throw new NoAi(`This part of the AI is paused: ${trouble.why}.`);
    const json = JSON.stringify(body);
    const most = ((json.length / 3) * price[0] + maxOut * price[1]) / 1e6;
    if (most > 0 && this.spent(g.id) + this.reserved + most > this.limit(g.id)) throw new NoAi('This server’s AI budget for today is used up. Commands and filters still work.');
    if (most > 0 && this.spent() + this.reserved + most > this.app.env.dailyLimit) throw new NoAi('The AI budget for today is used up. Commands and filters still work.');
    this.reserved += most;
    try {
      for (let attempt = 1; ; attempt++) {
        let response: Response;
        try {
          response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: json, signal: AbortSignal.timeout(maxOut ? 60_000 : 12_000) });
        } catch (error) {
          this.failed(url, `no answer (${(error as Error).name})`);
          throw new NoAi('The AI service did not answer. Nothing was changed.');
        }
        if (response.ok) {
          const data: any = await response.json();
          this.trouble.delete(url);
          const u = data.usage ?? {};
          const tokens = u.input_tokens ?? u.total_input_tokens ?? json.length / 4;
          const usd = typeof u.cost === 'number' ? u.cost : (tokens * price[0] + (u.output_tokens ?? 0) * price[1]) / 1e6;
          this.app.db.run(
            'INSERT INTO spend VALUES(?,?,?,1) ON CONFLICT DO UPDATE SET usd = usd + excluded.usd, calls = calls + 1', today(), g.id, usd,
          );
          return data;
        }
        const text = (await response.text().catch(() => '')).slice(0, 300);
        if ((response.status === 429 || response.status >= 500) && attempt < tries) {
          await pause(700 * 2 ** attempt * (0.5 + Math.random()));
          continue;
        }
        log('warn', `AI service returned ${response.status}: ${text}`);
        if (response.status === 401 || response.status === 402 || response.status === 403) {
          this.trouble.set(url, { failures: 0, until: Date.now() + 10 * 60_000, why: response.status === 402 ? 'the AI account has no credit left' : 'the AI key was refused' });
        } else this.failed(url, `error ${response.status}`);
        throw new NoAi(response.status === 429 ? 'The AI service says I reached its limit for now. Try again later, or use a command.' : 'The AI service refused the request. Nothing was changed.');
      }
    } finally {
      this.reserved -= most;
    }
  }
  private failed(url: string, why: string) {
    const failures = (this.trouble.get(url)?.failures ?? 0) + 1;
    this.trouble.set(url, { failures: failures % 5, until: failures === 5 ? Date.now() + 60_000 : 0, why });
    if (failures === 5) log('warn', `AI keeps failing (${why}); pausing ${new URL(url).pathname} for a minute`);
  }

  /** Asks a reasoning model through the Responses API. Nothing is stored by the provider's side of the conversation. */
  async respond(g: Guild, who: 'talk' | 'judge', body: { instructions: string; input: any[]; tools?: any[]; text?: any }, maxOut: number): Promise<any[]> {
    const r = this.routes[who];
    if (!r) throw new NoAi('AI is off. Add a key to use this.');
    const price: [number, number] = r.free ? [0, 0] : (PRICES[r.model.replace(/^openai\//, '')] ?? UNKNOWN);
    const data = await this.pay(g, r.url, { Authorization: `Bearer ${r.key}` }, {
      model: r.model, store: false, max_output_tokens: maxOut, include: ['reasoning.encrypted_content'], ...body,
      ...(r.openrouter && !r.free ? { provider: { data_collection: 'deny' } } : {}),
    }, price, maxOut, 2);
    return data.output ?? [];
  }

  /** Asks yes/no questions about one piece of content. Each answer is the chance that it is a yes. */
  async decide(g: Guild, state: unknown, questions: Record<string, Question>): Promise<Record<string, number>> {
    const r = this.routes.decide;
    if (!r) throw new NoAi('Checking messages against your own rules needs an OpenRouter, TypeSafe or paid Gemini key.');
    const asked = Object.fromEntries(Object.entries(questions).map(([id, q]) => [
      id, { type: 'noul', instructions: q.instructions, ...(q.yes && q.no ? { criteria: { true: q.yes, false: q.no } } : {}) },
    ]));
    const data = await this.pay(
      g, r.url, r.gemini ? { 'x-goog-api-key': r.key } : { Authorization: `Bearer ${r.key}` },
      r.gemini ? { model: r.name, input: JSON.stringify(state), questions: asked } : { model: r.name, state, questions: asked },
      r.gemini ? PRICES.gemini! : PRICES.jev!, 0, 3,
    );
    return Object.fromEntries(Object.entries(data.answers ?? {}).map(([id, a]: [string, any]) => [id, Number(a.noul)]));
  }

  /** OpenAI's free moderation model: general harm only, not a server's own rules. */
  async harm(g: Guild, text: string): Promise<Record<string, number>> {
    const r = this.routes.harm;
    if (!r) throw new NoAi('Harm detection needs an OpenAI key. Using it is free.');
    const data = await this.pay(g, r.url, { Authorization: `Bearer ${r.key}` }, { model: 'omni-moderation-latest', input: text }, [0, 0], 0, 3);
    return data.results?.[0]?.category_scores ?? {};
  }
}

const running = new WeakMap<Sage, Ai>();
export function aiOf(app: Sage): Ai {
  let ai = running.get(app);
  if (!ai) running.set(app, (ai = new Ai(app)));
  return ai;
}

action('status', 'moderator', 'Show how Sage is doing and what AI costs today', {}, (c) => {
  const ai = aiOf(c.app);
  const { talk, decide, harm, judge } = ai.routes;
  const n = (table: string) => Number(c.db.get(`SELECT count(*) AS n FROM ${table} WHERE guild=?`, c.g.id)!.n);
  return [
    `**Running for** ${fmtTime(Date.now() - c.app.started)} · **memory** ${Math.round(process.memoryUsage.rss() / 1048576)}MB`,
    `**Remembering** ${count(n('messages'), 'recent message')} and ${count(n('cases'), 'case')}`,
    `**Talking to me:** ${talk ? `on, using ${talk.model}` : 'off (no key)'}`,
    `**Your own rules:** ${decide ? `on, using ${decide.name}` : 'off (no key)'}${decide && !judge ? '; unclear messages go to staff' : ''}`,
    `**Harm detection:** ${harm ? 'on, free' : 'off (needs an OpenAI key)'}`,
    `**AI spending today:** $${ai.spent(c.g.id).toFixed(3)} of $${ai.limit(c.g.id).toFixed(2)}${ai.problem ? `\n⚠️ Last AI problem: ${ai.problem}` : ''}`,
  ].join('\n');
}, { read: true });
