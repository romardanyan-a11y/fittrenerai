import crypto from 'node:crypto';
import { z } from 'zod';
import { prisma } from '@fit/db';
import { canAccessClient, type Ctx } from './http.js';
import { localDate, localInstant, localTime } from './time.js';

/** Общее для инструментов Setly в Claude (mcp.ts, mcp-tools-*.ts). */
export class ToolError extends Error {}

export type Api = <T = unknown>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown) => Promise<T>;
export type Cx = { c: Ctx; api: Api; tz: string };
export type Tool = {
  name: string;
  title: string;
  description: string;
  input: z.ZodObject<z.ZodRawShape>;
  readOnly?: boolean;
  destructive?: boolean;
  run: (args: never, cx: Cx) => Promise<unknown>;
};

export const tool = <S extends z.ZodRawShape>(t: Omit<Tool, 'input' | 'run'> & { input: z.ZodObject<S>; run: (args: z.infer<z.ZodObject<S>>, cx: Cx) => Promise<unknown> }) => t as unknown as Tool;

export const clientId = z.string().min(1).max(64).describe('id клиента из clients_list');
export const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const LOCAL_DT = z.string().regex(/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/).describe('местное время тренера: 2026-11-14T19:00');

export const num = (v: unknown) => (v == null ? null : Number(v));
export const qs = (o: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};
export const localStamp = (d: Date | string | null | undefined, tz: string) => {
  if (!d) return null;
  const x = typeof d === 'string' ? new Date(d) : d;
  return `${localDate(x, tz)} ${localTime(x, tz)}`;
};
export const toInstant = (s: string, tz: string) => {
  const [date, time] = s.replace(' ', 'T').split('T') as [string, string];
  return localInstant(date, time, tz);
};

/** Ответ без картинок, служебных ссылок и пустых полей — Claude не нужно читать мусор. */
export const DROP = new Set(['mediaId', 'media', 'avatarFileId', 'telegramPhotoUrl', 'photoUrl', 'techniqueJson', 'techniqueRu', 'print', 'muscles', 'thumbUrl', 'url']);
export function compact(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(compact);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (DROP.has(k) || x === null || x === undefined || (Array.isArray(x) && x.length === 0)) continue;
      out[k] = compact(x);
    }
    return out;
  }
  return v;
}

export async function ensureAccess(c: Ctx, id: string) {
  if (!(await canAccessClient(c, id))) throw new ToolError('Нет доступа к этому клиенту');
  const cl = await prisma.client.findFirst({ where: { id, tenantId: c.tenantId }, select: { id: true, fullName: true } });
  if (!cl) throw new ToolError('Клиент не найден — возьми id из clients_list');
  return cl;
}

/** 42,5 — с запятой, как везде в Setly. */
export const kg = (n: number) => String(n).replace('.', ',');

/**
 * Внутренние вызовы инструментов (app.inject) идут с адреса самого сервера и иначе делили бы общий
 * потолок 300 запросов в минуту на адрес с будильником уведомлений и друг с другом: длинная сессия в
 * Claude задушила бы их. Метка — случайная на каждый запуск сервера, снаружи её не подделать.
 * Потолок самого /mcp (по адресу Claude) остаётся.
 */
export const INTERNAL_HEADER = 'x-setly-mcp-internal';
export const INTERNAL_KEY = crypto.randomBytes(24).toString('hex');
export const isMcpInternal = (req: { headers: Record<string, unknown> }) => req.headers[INTERNAL_HEADER] === INTERNAL_KEY;
