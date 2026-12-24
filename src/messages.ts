// Every message takes the same path: remembered, then checked by each stage in order until one deals with it.
import type { Guild } from './discord.ts';
import { filterPost, Tracker, trusted, type Seen } from './filters.ts';
import type { Post, Sage } from './sage.ts';
import { hidden } from './util.ts';

export interface Incoming {
  app: Sage;
  g: Guild;
  p: Post;
  seen: Seen[];
  raw: any;
  /** Staff are not filtered or judged. */
  staff: boolean;
  edited: boolean;
}
type Stage = (m: Incoming) => Promise<boolean | void> | boolean | void;
const stages: { order: number; run: Stage; edits: boolean }[] = [];

/** Adds a step to the path. Lower numbers go first. Returning true stops the rest. */
export function onPost(order: number, run: Stage, edits = false) {
  stages.push({ order, run, edits });
  stages.sort((a, b) => a.order - b.order);
}

export const toPost = (guild: string, d: any): Post => {
  const meta: Post['meta'] = {};
  if (d.mentions?.length) meta.m = new Set(d.mentions.filter((u: any) => !u.bot).map((u: any) => u.id)).size;
  if (d.mention_everyone || d.mention_roles?.length) meta.e = 1;
  if (d.attachments?.length) meta.f = d.attachments.map((a: any) => a.filename);
  // A forwarded message carries its text in a snapshot.
  const text = [d.content, ...(d.message_snapshots ?? []).map((s: any) => s.message?.content)].filter(Boolean).join('\n');
  return { id: d.id, guild, channel: d.channel_id, user: d.author.id, name: d.author.username, roles: d.member?.roles ?? [], text, meta, at: Date.now() };
};

export function startMessages(app: Sage) {
  const tracker = new Tracker();

  app.on('MESSAGE_CREATE', async (g, d) => {
    if (d.webhook_id || d.author.bot || !d.member || ![0, 19].includes(d.type ?? 0)) return;
    const p = toPost(g.id, d);
    if (app.get<number>(g.id, 'messages.days') > 0)
      app.db.run('INSERT OR REPLACE INTO messages VALUES(?,?,?,?,?,?,?,?)', p.id, g.id, p.channel, p.user, JSON.stringify(p.roles), p.text, JSON.stringify(p.meta), p.at);
    const m: Incoming = { app, g, p, seen: tracker.add(p), raw: d, staff: trusted(app, g, p), edited: false };
    for (const stage of stages) if (await stage.run(m)) return;
  });

  app.on('MESSAGE_UPDATE', async (g, d) => {
    if (!d.edited_timestamp || !d.author || d.webhook_id || d.author.bot || !d.member) return;
    const p = toPost(g.id, d);
    const old = app.db.get('SELECT text FROM messages WHERE id=?', p.id);
    if (old?.text === p.text) return;
    if (old) {
      app.db.run('UPDATE messages SET text=?, meta=? WHERE id=?', p.text, JSON.stringify(p.meta), p.id);
      app.note(g, 'messages', `<@${p.user}> edited a message in <#${p.channel}>\nBefore: ${hidden(old.text, 450)}\nAfter: ${hidden(p.text, 450)}`);
    }
    const m: Incoming = { app, g, p, seen: [{ id: p.id, channel: p.channel, at: p.at, key: '' }], raw: d, staff: trusted(app, g, p), edited: true };
    for (const stage of stages) if (stage.edits && (await stage.run(m))) return;
  });

  app.on('MESSAGE_DELETE MESSAGE_DELETE_BULK', (g, d) => {
    const ids: string[] = d.ids ?? [d.id];
    for (const id of ids) {
      const old = app.db.get('SELECT * FROM messages WHERE id=?', id);
      if (!old) continue;
      if (ids.length <= 10) app.note(g, 'messages', `A message from <@${old.user}> was deleted in <#${old.channel}>\n${hidden(old.text)}`, 'warn');
      app.db.run('DELETE FROM messages WHERE id=?', id);
    }
    if (ids.length > 10) app.note(g, 'messages', `${ids.length} messages were deleted in <#${d.channel_id}>`, 'warn');
  });

  onPost(20, (m) => (m.staff ? false : filterPost(app, m.g, m.p, m.seen, m.edited)), true);
}
