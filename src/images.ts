// Recognises an image it has seen before without keeping it. Discord shrinks the picture to a thumbnail for us,
// so Sage never downloads or decodes a large file.
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import type { Guild } from './discord.ts';
import type { Sage } from './sage.ts';

export interface Print {
  /** 64 bits that describe light and dark areas; similar pictures have similar bits. */
  look?: string;
  /** Hash of the exact thumbnail, for formats that can't be read. */
  exact: string;
  case?: number;
}

/** Reads a small PNG into brightness values. Returns nothing for anything unusual. */
export function readPng(data: Buffer): { w: number; h: number; light: Uint8Array } | undefined {
  if (data.length < 45 || data.readUInt32BE(0) !== 0x89504e47) return undefined;
  const w = data.readUInt32BE(16);
  const h = data.readUInt32BE(20);
  const [depth, type, , , woven] = data.subarray(24, 29);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type!];
  if (depth !== 8 || !channels || woven || w > 256 || h > 256 || !w || !h) return undefined;
  const parts: Buffer[] = [];
  let palette = Buffer.alloc(0);
  for (let at = 8; at + 12 <= data.length; ) {
    const size = data.readUInt32BE(at);
    const name = data.toString('latin1', at + 4, at + 8);
    const body = data.subarray(at + 8, at + 8 + size);
    if (name === 'IDAT') parts.push(body);
    if (name === 'PLTE') palette = Buffer.from(body);
    at += size + 12;
  }
  const line = w * channels;
  const raw = inflateSync(Buffer.concat(parts), { maxOutputLength: (line + 1) * h + 1 });
  if (raw.length < (line + 1) * h) return undefined;
  const out = new Uint8Array(line * h);
  const light = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (line + 1)]!;
    for (let x = 0; x < line; x++) {
      const a = x >= channels ? out[y * line + x - channels]! : 0;
      const b = y ? out[(y - 1) * line + x]! : 0;
      const c = y && x >= channels ? out[(y - 1) * line + x - channels]! : 0;
      const p = a + b - c;
      const [da, db, dc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const guess = [0, a, b, (a + b) >> 1, da <= db && da <= dc ? a : db <= dc ? b : c][filter] ?? 0;
      out[y * line + x] = raw[y * (line + 1) + 1 + x]! + guess;
    }
    for (let x = 0; x < w; x++) {
      const i = y * line + x * channels;
      const [r, g, b] = type === 3 ? palette.subarray(out[i]! * 3, out[i]! * 3 + 3) : channels < 3 ? [out[i], out[i], out[i]] : out.subarray(i, i + 3);
      light[y * w + x] = (r! * 3 + g! * 6 + b!) / 10;
    }
  }
  return { w, h, light };
}

/** Compares neighbouring areas on a 9 by 8 grid. */
export function look({ w, h, light }: { w: number; h: number; light: Uint8Array }): string | undefined {
  const cell = (cx: number, cy: number) => {
    const [x0, x1] = [Math.floor((cx * w) / 9), Math.max(Math.floor((cx * w) / 9) + 1, Math.floor(((cx + 1) * w) / 9))];
    const [y0, y1] = [Math.floor((cy * h) / 8), Math.max(Math.floor((cy * h) / 8) + 1, Math.floor(((cy + 1) * h) / 8))];
    let sum = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += light[y * w + x]!;
    return sum / ((x1 - x0) * (y1 - y0));
  };
  let bits = 0n;
  let ones = 0;
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const on = cell(x, y) > cell(x + 1, y) + 2;
      bits = (bits << 1n) | (on ? 1n : 0n);
      if (on) ones++;
    }
  // A nearly plain picture has too little detail to tell apart from others.
  return ones < 8 || ones > 56 ? undefined : bits.toString(16).padStart(16, '0');
}

function differences(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  for (; x; x &= x - 1n) n++;
  return n;
}

export async function imagePrint(attachment: any): Promise<Print | undefined> {
  if (!attachment?.width || !attachment.proxy_url) return undefined;
  const url = new URL(attachment.proxy_url);
  if (!/(^|\.)discordapp\.(net|com)$/.test(url.hostname)) return undefined;
  url.searchParams.set('format', 'png');
  url.searchParams.set('width', '36');
  url.searchParams.set('height', '32');
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const size = Number(response.headers.get('content-length') ?? 0);
    if (!response.ok || size > 100_000) return undefined;
    const data = Buffer.from(await response.arrayBuffer());
    const picture = readPng(data);
    return { look: picture && look(picture), exact: createHash('sha256').update(data).digest('hex').slice(0, 32) };
  } catch {
    return undefined;
  }
}

export const samePrint = (a: Print, b: Print) => a.exact === b.exact || (!!a.look && !!b.look && differences(a.look, b.look) <= 5);

/** True when one of these images matches a blocked one. Costs nothing until a server has blocked an image. */
export async function knownPrint(app: Sage, g: Guild, attachments: any[] = []): Promise<boolean> {
  const known = app.db.items<Print>(g.id, 'print');
  if (!known.length) return false;
  for (const attachment of attachments.slice(0, 4)) {
    const print = await imagePrint(attachment);
    if (print && known.some((k) => samePrint(k.data, print))) return true;
  }
  return false;
}
