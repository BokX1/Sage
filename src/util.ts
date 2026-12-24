// Small helpers shared by everything.

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

/** An error whose message is safe and useful to show to the person who asked. */
export class Fail extends Error {}

const UNITS: Record<string, number> = { s: 1000, m: MIN, h: HOUR, d: DAY, w: 7 * DAY, mo: 30 * DAY, y: 365 * DAY };

/** Reads "10m", "1h30m", "2 weeks". Returns undefined when it is not a length of time. */
export function parseTime(text: string): number | undefined {
  let total = 0;
  const rest = text.toLowerCase().replace(/(\d+(?:\.\d+)?)\s*(mo|[smhdwy])[a-z]*/g, (_, n, unit) => {
    total += Number(n) * UNITS[unit]!;
    return '';
  });
  return total > 0 && !rest.replace(/[\s,]|and/g, '') ? Math.round(total) : undefined;
}

export function fmtTime(ms: number): string {
  const parts: string[] = [];
  let left = Math.round(ms / 1000);
  for (const [unit, size] of [['d', 86400], ['h', 3600], ['m', 60], ['s', 1]] as const) {
    const n = Math.floor(left / size);
    if (n) parts.push(`${n}${unit}`);
    left -= n * size;
  }
  return parts.slice(0, 2).join(' ') || '0s';
}

/** A Discord timestamp that every reader sees in their own time zone. */
export const when = (ms: number, style = 'R') => `<t:${Math.floor(ms / 1000)}:${style}>`;

/** Shortens text. If the cut lands inside hidden text, it is closed again so the rest does not show. */
export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 3).replace(/[\\|]+$/, '');
  const open = (cut.replace(/\\./gs, '').match(/\|\|/g)?.length ?? 0) % 2;
  return `${cut}…${open ? '||' : ''}`;
}

/** Stops text from being read as Discord formatting. */
export const plain = (text: string) => text.replace(/[\\`*_~|<>[\]()#@]/g, '\\$&');

/** Text from a member, hidden until the reader clicks it. */
export const hidden = (text: string, max = 900) => `||${plain(clip(text || '(no text)', max))}||`;

export const count = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

/** When a Discord ID was created. */
export const born = (id: string) => Number((BigInt(id) >> 22n) + 1420070400000n);

export const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const LOOKALIKES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's', ԁ: 'd', ɡ: 'g', ո: 'n', α: 'a', ο: 'o', ν: 'v', ı: 'i',
};
const LEET: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };

/** Undoes common tricks for hiding a word: odd fonts, invisible characters, lookalike letters. */
export function normal(text: string, leet = false): string {
  const base = text
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}\u115f\u1160\u3164]/gu, '')
    .toLowerCase()
    .replace(/[\u0370-\u052f\u0131\u0261\u0578]/g, (c) => LOOKALIKES[c] ?? c);
  return leet ? base.replace(/[013457@$]/g, (c) => LEET[c]!) : base;
}

/** Fills {user}, {server} and similar in text written by staff. */
export const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, key) => String(values[key] ?? all));

/** Runs async work a few at a time, dropping the oldest waiting job when too many pile up. */
export class Queue {
  dropped = 0;
  private waiting: (() => Promise<void>)[] = [];
  private running = 0;
  private readonly width: number;
  private readonly max: number;
  constructor(width: number, max: number) {
    this.width = width;
    this.max = max;
  }
  get size() {
    return this.waiting.length + this.running;
  }
  add(job: () => Promise<void>) {
    this.waiting.push(job);
    if (this.waiting.length > this.max) {
      this.waiting.shift();
      this.dropped++;
    }
    this.next();
  }
  private next() {
    while (this.running < this.width && this.waiting.length) {
      const job = this.waiting.shift()!;
      this.running++;
      void job()
        .catch((error) => log('error', 'background job failed', error))
        .finally(() => {
          this.running--;
          this.next();
        });
    }
  }
}

const SECRETS = /\b(Bearer|Bot)\s+[\w.-]+|\b(sk|or|ts|AIza)[-_][\w-]{12,}/g;

/** One line per event. Tokens and keys are removed even if they end up inside an error. */
export function log(level: 'info' | 'warn' | 'error', message: string, detail?: unknown) {
  const extra = detail instanceof Error ? (detail.stack ?? detail.message) : detail === undefined ? '' : String(detail);
  const line = `${level}: ${message}${extra ? ` ${extra}` : ''}`.replace(SECRETS, '[secret]');
  if (level === 'error') console.error(line);
  else console.log(line);
}
