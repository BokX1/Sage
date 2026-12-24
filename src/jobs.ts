// Work that happens later: ending bans, reminders, daily clean-up. Kept in the database, so restarts lose nothing.
import type { Guild } from './discord.ts';
import type { Sage } from './sage.ts';
import { DAY, HOUR, log } from './util.ts';

/** Returns when to run again, or nothing when the job is finished. */
type JobHandler = (app: Sage, g: Guild, key: string, data: any) => Promise<number | void> | number | void;
const handlers = new Map<string, JobHandler>();
export const onJob = (kind: string, handler: JobHandler) => void handlers.set(kind, handler);

type Sweep = (app: Sage) => unknown;
const hourly: Sweep[] = [];
export const everyHour = (work: Sweep) => void hourly.push(work);

export async function runJobs(app: Sage) {
  const due = app.db.all('SELECT * FROM jobs WHERE due<=? ORDER BY due LIMIT 25', Date.now());
  for (const job of due) {
    const g = app.cache.guilds.get(job.guild);
    if (!g) {
      // The server is unreachable or gone. Wait, and give up after a month.
      if (job.due < Date.now() - 30 * DAY) app.db.run('DELETE FROM jobs WHERE id=?', job.id);
      else app.db.run('UPDATE jobs SET due=? WHERE id=?', Date.now() + HOUR, job.id);
      continue;
    }
    // Removed first, so a job that crashes Sage can't do so forever.
    app.db.run('DELETE FROM jobs WHERE id=?', job.id);
    const data = JSON.parse(job.data);
    try {
      const again = await handlers.get(job.kind)?.(app, g, job.key, data);
      if (again) app.db.job(job.guild, job.kind, job.key, again, data);
    } catch (error) {
      const tries = (data.tries ?? 0) + 1;
      log('warn', `job ${job.kind} failed (try ${tries}): ${(error as Error).message}`);
      if (tries < 5) app.db.job(job.guild, job.kind, job.key, Date.now() + 60_000 * 4 ** tries, { ...data, tries });
    }
  }
}

export async function sweep(app: Sage) {
  for (const work of hourly) {
    try {
      await work(app);
    } catch (error) {
      log('error', 'hourly work failed', error);
    }
  }
}

export function startJobs(app: Sage) {
  let busy = false;
  const tick = setInterval(async () => {
    if (busy) return;
    busy = true;
    await runJobs(app).catch((error) => log('error', 'jobs', error));
    busy = false;
  }, 5000);
  const hour = setInterval(() => sweep(app), HOUR);
  setTimeout(() => sweep(app), 60_000).unref();
  return () => {
    clearInterval(tick);
    clearInterval(hour);
  };
}

everyHour((app) => {
  const now = Date.now();
  app.db.run("DELETE FROM items WHERE kind='pending' AND created<?", now - 7 * DAY);
  app.db.run('DELETE FROM messages WHERE created<?', now - 14 * DAY);
  for (const g of app.cache.guilds.values())
    app.db.run('DELETE FROM messages WHERE guild=? AND created<?', g.id, now - app.get<number>(g.id, 'messages.days') * DAY);
  // Undo stays possible for 90 days. After that only the summary is kept.
  app.db.run('UPDATE log SET undo=NULL WHERE undo IS NOT NULL AND created<?', now - 90 * DAY);
  app.db.run('DELETE FROM log WHERE created<?', now - 365 * DAY);
  app.db.run('DELETE FROM spend WHERE day<?', new Date(now - 90 * DAY).toISOString().slice(0, 10));
  // After 30 days the message itself is forgotten. What stays says what kind of case it was.
  const old = app.db.all('SELECT guild, id, action, reason, rule, source FROM cases WHERE evidence IS NOT NULL AND created<? LIMIT 500', now - 30 * DAY);
  app.db.tx(() => {
    for (const row of old) {
      app.db.run('UPDATE cases SET evidence=NULL, appeal=NULL WHERE guild=? AND id=?', row.guild, row.id);
      app.db.run('UPDATE cases_text SET text=? WHERE guild=? AND id=?', `${row.rule ?? ''} ${row.reason}`, row.guild, row.id);
    }
    app.db.run('UPDATE verdicts SET text=NULL, user=NULL, why=NULL, message=NULL WHERE text IS NOT NULL AND created<?', now - 30 * DAY);
  });
});
