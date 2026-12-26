// Server settings, who may do what, and first-time setup.
import { ACTIONS, action, coerce, Ctx, LEVELS, readSpec, show } from './actions.ts';
import { P } from './discord.ts';
import type { Filter } from './filters.ts';
import { SETTINGS } from './sage.ts';
import { DAY, Fail, HOUR, plain } from './util.ts';

const names = { name: () => [...SETTINGS.values()].map((s) => `${s.key} · ${readSpec(s.spec).about}`) };

function find(c: Ctx, name: string) {
  const s = SETTINGS.get(name.toLowerCase());
  if (!s) throw new Fail(`There is no setting called "${plain(name.slice(0, 60))}". Use /settings to see them all.`);
  if (c.me.level < s.level) throw new Fail(`Only ${s.level === 3 ? 'the server owner' : 'admins'} can change **${s.key}**.`);
  return { ...s, option: readSpec(s.spec) };
}
async function value(c: Ctx, name: string, raw?: string) {
  const s = find(c, name);
  if (!raw || /^(none|default|reset|unset)$/i.test(raw)) return { s, v: null };
  const v = await coerce(c, s.option, raw, s.key);
  // Roles that Sage hands out by itself must be safe. Staff roles are the owner's own choice.
  if (s.option.kind.startsWith('role') && !s.key.startsWith('staff.')) for (const id of [v].flat()) c.role(id, true);
  return { s, v };
}

action('set', 'admin', 'Change a server setting', { name: 'text! Which setting', value: 'text New value; leave empty for the default' }, async (c, a) => {
  const { s, v } = await value(c, a.name, a.value);
  c.set(s.key, v);
  return `**${s.key}** is now ${plainShow(s.option.kind, v ?? s.def)}`;
}, {
  suggest: names,
  preview: async (c, a) => {
    const { s, v } = await value(c, a.name, a.value);
    return `**${s.option.about}** (${s.key})\nNow: ${plainShow(s.option.kind, c.get(s.key))}\nNew: ${plainShow(s.option.kind, v ?? s.def)}`;
  },
});
const plainShow = (kind: string, v: unknown) => (kind === 'text' && v ? plain(show(kind, v)) : show(kind, v));

action('settings', 'moderator', 'Show the server settings', { group: 'text Only settings starting with this, like "log" or "welcome"' }, (c, a) => {
  const found = [...SETTINGS.values()].filter((s) => s.key.startsWith(a.group?.toLowerCase() ?? ''));
  if (!found.length) throw new Fail('No setting starts with that.');
  return found.map((s) => `**${s.key}**: ${plainShow(readSpec(s.spec).kind, c.get(s.key))}`).join('\n');
}, { read: true });

const commands = { command: () => [...ACTIONS.keys()] };
const known = (name: string) => {
  const a = ACTIONS.get(name.toLowerCase().replace(/^\//, ''));
  if (!a) throw new Fail(`There is no command called "${plain(name.slice(0, 40))}".`);
  if (a.name.startsWith('access')) throw new Fail('Only the server owner can ever change access.');
  return a;
};
action('access set', 'owner', 'Choose who can use a command', {
  command: 'text! Command, like "ban" or "filter add"', level: 'pick:member|moderator|admin|owner Lowest level that can use it', role: 'role Also let this role use it',
}, (c, a) => {
  const target = known(a.command);
  if (!a.level && !a.role) throw new Fail('Choose a level, a role, or both.');
  if (a.level === 'member' && target.level > 0) throw new Fail('Staff commands can’t be opened to everyone. Choose a role instead.');
  c.put('access', target.name, { level: a.level ? LEVELS.indexOf(a.level) : undefined, role: a.role });
  return `/${target.name} can now be used by ${a.level ? `${a.level}s and above` : `${LEVELS[target.level]}s and above`}${a.role ? ` and <@&${a.role}>` : ''}. They still need the matching Discord permission.`;
}, { suggest: commands });
action('access reset', 'owner', 'Put a command’s access back to normal', { command: 'text! Command' }, (c, a) => {
  const target = known(a.command);
  c.drop('access', target.name);
  return `/${target.name} is back to ${LEVELS[target.level]}s and above`;
}, { suggest: commands });
action('access list', 'admin', 'Show commands with changed access', {}, (c) =>
  c.items<{ level?: number; role?: string }>('access').map((x) => `/${x.key}: ${x.data.level === undefined ? '' : `${LEVELS[x.data.level]}s and above`} ${x.data.role ? `<@&${x.data.role}>` : ''}`).join('\n') || 'Every command has its normal access.', { read: true });

const START: Filter[] = [
  { type: 'scam', then: 'timeout', for: DAY, only: [], skip: [], roles: [] },
  { type: 'spam', then: 'timeout', for: HOUR / 6, only: [], skip: [], roles: [] },
  { type: 'repeats', limit: 4, then: 'delete', only: [], skip: [], roles: [] },
  { type: 'mentions', limit: 8, then: 'delete', only: [], skip: [], roles: [] },
  { type: 'files', then: 'delete', only: [], skip: [], roles: [] },
];
action('setup', 'admin', 'Set up private staff channels and sensible filters', {}, async (c) => {
  const staff = [...c.g.roles.values()].filter((r) => r.id !== c.g.id && !r.managed && r.perms & (P.Moderate | P.ManageGuild)).map((r) => r.id);
  const view = String(P.ViewChannel);
  const made: string[] = [];
  for (const [key, name, topic] of [['staff.channel', 'sage-staff', 'Reports, appeals and alerts'], ['log.mod', 'sage-log', 'Everything Sage and staff change']] as const) {
    if (c.get(key)) continue;
    const channel = await c.call('POST', `/guilds/${c.g.id}/channels`, {
      name, topic, type: 0,
      permission_overwrites: [
        { id: c.g.id, type: 0, deny: view },
        { id: c.app.cache.me, type: 1, allow: String(P.ViewChannel | P.SendMessages) },
        ...staff.map((id) => ({ id, type: 0, allow: view })),
      ],
    });
    c.undo.push({ t: 'rest', m: 'DELETE', p: `/channels/${channel.id}` });
    c.set(key, channel.id);
    made.push(`<#${channel.id}>`);
  }
  const have = new Set(c.items<Filter>('filter').map((x) => x.data.type));
  const added = START.filter((f) => !have.has(f.type));
  for (const f of added) c.put('filter', String(c.db.next(c.g.id, 'filter')), f);
  return `${made.length ? `Created ${made.join(' and ')}. ` : ''}${added.length ? `Added filters for ${added.map((f) => f.type).join(', ')}. ` : ''}${made.length || added.length ? 'Raid and rogue staff protection are on.' : 'Everything was already set up.'}`;
}, {
  needs: P.ManageChannels | P.ManageRoles, confirm: true,
  preview: () => '**Set up Sage**\nCreate two private staff channels, #sage-staff and #sage-log.\nAdd filters for scam links (1 day timeout), spam (10 minute timeout), repeated messages, mass mentions and risky files.\nFilters you already have stay as they are.',
});
