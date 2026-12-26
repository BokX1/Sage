// Slash commands, right-click commands, buttons and pop-up forms.
import { createHash } from 'node:crypto';
import { P, type Guild } from './discord.ts';
import {
  ACTIONS, asMsg, blocked, coerce, Ctx, explain, propose, readArgs, run, undo,
  type Action, type Option, type Proposal, type Result,
} from './actions.ts';
import { card, type Msg, type Sage } from './sage.ts';
import { clip, Fail, log } from './util.ts';

const EPHEMERAL = 64;

/** One click, command or form from Discord, and the ways to answer it. */
export class Press {
  private state: 'new' | 'waiting' | 'done' = 'new';
  private pending: Promise<unknown> = Promise.resolve();
  private timer: NodeJS.Timeout | undefined;
  readonly app: Sage;
  readonly raw: any;
  readonly g: Guild | undefined;
  readonly user: string;

  constructor(app: Sage, raw: any) {
    this.app = app;
    this.raw = raw;
    this.g = app.cache.guilds.get(raw.guild_id);
    this.user = (raw.member?.user ?? raw.user).id;
  }

  /** Who pressed it and where. Only works inside a server. */
  ctx(): Ctx {
    if (!this.g) throw new Fail('This only works inside a server.');
    const roles: string[] = this.raw.member?.roles ?? [];
    return new Ctx(this.app, this.g, { id: this.user, roles, level: this.app.level(this.g, this.user, roles) }, this.raw.channel_id);
  }

  /** What was typed into a form. */
  field(id: string): string {
    const all = this.raw.data.components.flatMap((row: any) => row.components ?? [row.component]);
    return all.find((x: any) => x.custom_id === id)?.value?.trim() ?? '';
  }

  private callback(type: number, data?: unknown) {
    this.state = type === 5 || type === 6 ? 'waiting' : 'done';
    clearTimeout(this.timer);
    return (this.pending = this.app.rest.call('POST', `/interactions/${this.raw.id}/${this.raw.token}/callback`, { type, data }));
  }
  private hook(method: string, path: string, msg: Msg & { flags?: number }) {
    const { files, ...body } = msg;
    return this.app.rest.call(method, `/webhooks/${this.app.appId}/${this.raw.token}${path}`, { allowed_mentions: { parse: [] }, ...body }, undefined, files);
  }

  /** Discord gives up after three seconds, so slow work asks for more time. */
  patient(open = false, update = false) {
    this.timer = setTimeout(() => {
      if (this.state === 'new') this.wait(open, update).catch(() => {});
    }, 1500);
  }
  wait(open = false, update = false) {
    return this.callback(update ? 6 : 5, update ? undefined : { flags: open ? 0 : EPHEMERAL });
  }

  /** Answers with a message, by default one that only this person sees. */
  async say(msg: Msg | string, open = false) {
    const body = { allowed_mentions: { parse: [] }, ...(typeof msg === 'string' ? card(msg) : msg), flags: open ? 0 : EPHEMERAL };
    if (this.state === 'new' && !body.files) return this.callback(4, body);
    if (this.state === 'new') await this.wait(open);
    await this.pending;
    const first = this.state === 'waiting';
    this.state = 'done';
    return this.hook(first ? 'PATCH' : 'POST', first ? '/messages/@original' : '', body);
  }
  /** Changes the message the button is on. */
  async update(msg: Msg) {
    const body = { allowed_mentions: { parse: [] }, content: '', embeds: [], components: [], ...msg };
    if (this.state === 'new') return this.callback(7, body);
    await this.pending;
    return this.hook('PATCH', '/messages/@original', body);
  }
  form(id: string, title: string, fields: { id: string; label: string; long?: boolean; value?: string; optional?: boolean; max?: number }[]) {
    return this.callback(9, {
      custom_id: id, title: clip(title, 45),
      components: fields.map((f) => ({
        type: 1,
        components: [{
          type: 4, custom_id: f.id, label: clip(f.label, 45), style: f.long ? 2 : 1, required: !f.optional,
          max_length: f.max ?? (f.long ? 1000 : 100), value: f.value ? clip(f.value, f.max ?? 1000) : undefined,
        }],
      })),
    });
  }
}

type PressHandler = (i: Press, ...args: string[]) => unknown;
const buttons = new Map<string, PressHandler>();
const forms = new Map<string, PressHandler>();
/** Button and form IDs look like "name:first:second". */
export const onButton = (name: string, handler: PressHandler) => void buttons.set(name, handler);
export const onForm = (name: string, handler: PressHandler) => void forms.set(name, handler);

interface Menu {
  type: 2 | 3;
  level: number;
  handler: (i: Press, target: string) => unknown;
}
const menus = new Map<string, Menu>();
/** Adds a right-click command on a message or a member. */
export const onMenu = (name: string, on: 'user' | 'message', level: number, handler: Menu['handler']) =>
  void menus.set(name, { type: on === 'user' ? 2 : 3, level, handler });

const KINDS: Record<string, number> = { int: 4, bool: 5, user: 6, channel: 7, role: 8 };

function toOption(a: Action, name: string, o: Option) {
  const [low, high] = o.kind === 'int' ? (o.limits ?? '0-1000000000').split('-').map(Number) : [];
  return {
    name, type: KINDS[o.kind] ?? 3, description: clip(o.about, 100), required: o.need,
    choices: o.kind === 'pick' ? o.limits!.split('|').map((v) => ({ name: v, value: v })) : undefined,
    min_value: low, max_value: high,
    max_length: o.kind === 'text' && o.limits ? Number(o.limits) : undefined,
    autocomplete: a.suggest?.[name] ? true : undefined,
  };
}
const optionsOf = (a: Action) => {
  const all = [...a.options].map(([name, o]) => toOption(a, name, o)).sort((x, y) => Number(y.required) - Number(x.required));
  if (!a.read && a.level > 0 && !a.confirm && all.length < 25)
    all.push({ ...toOption(a, 'preview', { kind: 'bool', need: false, about: 'Show what this will do before doing it' }) });
  return all;
};

/** Builds the command list Discord shows, straight from the action definitions. */
export function commandList(): any[] {
  const groups = new Map<string, Action[]>();
  for (const a of ACTIONS.values()) {
    const top = a.name.split(' ')[0]!;
    groups.set(top, [...(groups.get(top) ?? []), a]);
  }
  const visible = (level: number) => (level === 0 ? undefined : String(level === 1 ? P.Moderate : P.ManageGuild));
  const out: any[] = [...groups].map(([name, actions]) => {
    const alone = actions.length === 1 && actions[0]!.name === name;
    return {
      name, type: 1, contexts: [0],
      description: clip(alone ? actions[0]!.about : `${actions.map((a) => a.name.split(' ')[1]).join(', ')}`, 100),
      default_member_permissions: visible(Math.min(...actions.map((a) => a.level))),
      options: alone
        ? optionsOf(actions[0]!)
        : actions.map((a) => ({ type: 1, name: a.name.split(' ')[1], description: clip(a.about, 100), options: optionsOf(a) })),
    };
  });
  for (const [name, m] of menus) out.push({ name, type: m.type, contexts: [0], default_member_permissions: visible(m.level) });
  return out;
}

/** Tells Discord about the commands, only when they have changed. */
export async function register(app: Sage) {
  const list = commandList();
  const hash = createHash('sha256').update(JSON.stringify(list)).digest('hex');
  if (app.db.item('', 'meta', `commands-${app.appId}`) === hash) return;
  await app.rest.call('PUT', `/applications/${app.appId}/commands`, list);
  app.db.put('', 'meta', `commands-${app.appId}`, hash);
  log('info', `registered ${list.length} commands`);
}

async function onCommand(i: Press) {
  const { data } = i.raw;
  const menu = menus.get(data.name);
  if (menu && data.type !== 1) {
    if (i.ctx().me.level < menu.level) throw new Fail('Only staff can do this.');
    return menu.handler(i, data.target_id);
  }
  const sub = data.options?.[0]?.type === 1 ? data.options[0] : undefined;
  const a = ACTIONS.get(sub ? `${data.name} ${sub.name}` : data.name);
  if (!a) throw new Fail('This command has changed. Try again in a minute.');
  const raw: Record<string, unknown> = Object.fromEntries(((sub ?? data).options ?? []).map((o: any) => [o.name, o.value]));
  const preview = raw.preview === true;
  if (!a.options.has('preview')) delete raw.preview;
  i.patient(!!a.open);
  const c = i.ctx();
  const args = await readArgs(c, a, raw);
  if (!a.read && (a.confirm || preview)) {
    const no = blocked(c, a);
    if (no) throw new Fail(no);
    return i.say(await propose(c, [{ name: a.name, args }]));
  }
  return i.say(asMsg(await run(c, a, args)), !!a.open);
}

async function onType(i: Press) {
  const { data } = i.raw;
  const sub = data.options?.[0]?.type === 1 ? data.options[0] : undefined;
  const a = ACTIONS.get(sub ? `${data.name} ${sub.name}` : data.name);
  const field = ((sub ?? data).options ?? []).find((o: any) => o.focused);
  const c = i.ctx();
  const typed = String(field?.value ?? '').toLowerCase();
  const found = a && c.me.level >= a.level ? (a.suggest?.[field?.name]?.(c, typed) ?? []) : [];
  const choices = found.filter((x) => x.toLowerCase().includes(typed)).slice(0, 25).map((x) => ({ name: clip(x, 100), value: clip(x.split(' · ')[0]!, 100) }));
  await i.app.rest.call('POST', `/interactions/${i.raw.id}/${i.raw.token}/callback`, { type: 8, data: { choices } });
}

export async function handleInteraction(app: Sage, raw: any) {
  const i = new Press(app, raw);
  try {
    if (raw.type === 2) await onCommand(i);
    else if (raw.type === 4) await onType(i);
    else {
      const [name, ...args] = String(raw.data.custom_id).split(':');
      const handler = (raw.type === 3 ? buttons : forms).get(name!);
      if (!handler) throw new Fail('This button no longer does anything.');
      await handler(i, ...args);
    }
  } catch (error) {
    await i.say(card(explain(error), 'bad')).catch((e) => log('warn', `could not answer: ${e.message}`));
  }
}

/** Runs approved steps in order and stops at the first problem. */
export async function apply(c: Ctx, steps: Proposal['steps']): Promise<Result> {
  const done: Result = { text: '', buttons: [], color: 'ok' };
  const lines: string[] = [];
  for (const step of steps) {
    const each = new Ctx(c.app, c.g, c.me, c.channel);
    try {
      const a = ACTIONS.get(step.name);
      if (!a) throw new Fail('This is no longer available.');
      // Look everything up again: roles and channels may have changed since the preview.
      for (const [name, o] of a.options) if (step.args[name] !== undefined && o.kind !== 'message') await coerce(each, o, step.args[name], name);
      const result = await run(each, a, step.args);
      lines.push(result.text);
      done.buttons!.push(...(result.buttons ?? []));
      if (result.color === 'warn') done.color = 'warn';
    } catch (error) {
      lines.push(`❌ ${explain(error)}${steps.length > lines.length + 1 ? ' I stopped there.' : ''}`);
      done.color = 'warn';
      break;
    }
  }
  if (done.buttons!.length > 1) done.buttons = done.buttons!.map((b, n) => (b.label === 'Undo' ? { ...b, label: `Undo ${n + 1}` } : b));
  done.text = lines.join('\n\n');
  return done;
}

export function claim(c: Ctx, id: string): Proposal {
  const p = c.item<Proposal>('pending', id);
  if (!p || p.until < Date.now()) throw new Fail('This request has expired. Ask again.');
  if (!p.staff && c.me.level < 1) throw new Fail('Only staff can answer this.');
  if (p.staff && p.staff !== c.me.id) throw new Fail(`Only <@${p.staff}> can answer this.`);
  return p;
}

onButton('ok', async (i, id) => {
  const c = i.ctx();
  const p = claim(c, id!);
  // Checked before the request is used up, so the wrong person pressing it does not take it from the right one.
  for (const step of p.steps) {
    const no = blocked(c, ACTIONS.get(step.name)!);
    if (no) throw new Fail(no);
  }
  if (!c.db.drop(c.g.id, 'pending', id!)) return;
  await i.wait(false, true);
  const result = asMsg(await apply(c, p.steps));
  // A card that waited for any staff member keeps its story and shows who dealt with it.
  if (!p.staff) result.embeds = [...i.raw.message.embeds, ...result.embeds!, { description: `Handled by <@${c.me.id}>` }];
  await i.update(result);
});

onButton('no', async (i, id) => {
  const c = i.ctx();
  const p = claim(c, id!);
  c.db.drop(c.g.id, 'pending', id!);
  if (p.staff) await i.update(card('Cancelled. Nothing was changed.'));
  else await i.update({ embeds: [...i.raw.message.embeds, { description: `Dismissed by <@${c.me.id}>` }] });
});

onButton('undo', async (i, id) => {
  i.patient();
  await i.say(card(await undo(i.ctx(), Number(id)), 'ok'));
});
