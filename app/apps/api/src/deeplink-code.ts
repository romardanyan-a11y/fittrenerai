import crypto from 'node:crypto';

/**
 * Коды для ссылок t.me/<bot>?start=<код> (приглашение клиента, реферал тренера).
 *
 * Telegram передаёт боту параметр start, только если в нём не больше 64 символов
 * base64url (A-Z a-z 0-9 _ -). Прежний код — «inv_<base64(uuid:uuid)>.<подпись>» —
 * был ~120 символов и с точкой: Telegram молча его отбрасывал, бот получал пустой
 * /start, и приглашённый попадал в приложение как незнакомец. Выбирал «Я тренер» —
 * и оказывался в чужом для себя кабинете тренера вместо клиентского.
 *
 * Теперь в коде один id (UUID — 16 байт) и короткая HMAC-подпись: «inv_u…» ≈ 43 символа.
 */
if (process.env.NODE_ENV === 'production' && !process.env.INVITE_SECRET) {
  throw new Error('INVITE_SECRET must be set in production');
}
const SECRET = process.env.INVITE_SECRET ?? 'dev-invite-secret';
const SIG_LEN = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const b64url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function packId(id: string): string {
  // «u» — UUID в 16 байтах; «s» — любая другая строка (демо-данные вроде coach_demo)
  return UUID.test(id) ? `u${b64url(Buffer.from(id.replace(/-/g, ''), 'hex'))}` : `s${b64url(Buffer.from(id, 'utf8'))}`;
}

function unpackId(s: string): string | null {
  if (s.startsWith('u') && s.length === 23) {
    const hex = fromB64url(s.slice(1)).toString('hex');
    return hex.length === 32 ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : null;
  }
  if (s.startsWith('s') && s.length > 1) return fromB64url(s.slice(1)).toString('utf8') || null;
  return null;
}

function sign(kind: string, id: string): string {
  return b64url(crypto.createHmac('sha256', SECRET).update(`${kind}:${id}`).digest()).slice(0, SIG_LEN);
}

/**
 * Приглашение конкретной карточки клиента (тренер завёл клиента вручную): «inv_c<id><подпись>».
 * Начинается с «inv_», как общее приглашение, — бот и вход ведут его тем же путём; буква «c»
 * и своя подпись отличают его от «inv_u…/inv_s…». ≈ 43 символа — в лимит Telegram (64).
 */
export function makeClientInviteCode(clientId: string): string {
  return `inv_c${packId(clientId)}${sign('invc', clientId)}`;
}

/** id карточки из кода «inv_c…» или null (не тот вид, битая подпись). */
export function readClientInviteCode(code: string): string | null {
  if (!code.startsWith('inv_c')) return null;
  const body = code.slice(5);
  if (body.length <= SIG_LEN) return null;
  const id = unpackId(body.slice(0, -SIG_LEN));
  if (!id) return null;
  const got = Buffer.from(body.slice(-SIG_LEN));
  const want = Buffer.from(sign('invc', id));
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? id : null;
}

/** Подпись с учётом версии: версия 0 — та же, что раньше, поэтому разосланные ссылки продолжают работать. */
const signVersion = (kind: string, id: string, version: number) => sign(kind, version > 0 ? `${id}#${version}` : id);

/**
 * inv — клиентский инвайт тренера, ref — «приведи тренера», fr — «позови друга» у занимающегося сам.
 * version — версия приглашения в кабинете тренера: «Сменить ссылку» её увеличивает, и старые коды
 * больше ни к чему не подходят. Сама версия в код не кладётся: длина прежняя, в лимит Telegram.
 */
export function makeShortCode(kind: 'inv' | 'ref' | 'fr', id: string, version = 0): string {
  return `${kind}_${packId(id)}${signVersion(kind, id, version)}`;
}

/** Кто в коде и подходит ли подпись к версии, которая сейчас записана у тренера. */
export function readVersionedCode(kind: 'inv', code: string): { id: string; signedFor(version: number): boolean } | null {
  if (!code.startsWith(`${kind}_`) || code.includes('.')) return null;
  const body = code.slice(kind.length + 1);
  if (body.length <= SIG_LEN) return null;
  const id = unpackId(body.slice(0, -SIG_LEN));
  if (!id) return null;
  const got = Buffer.from(body.slice(-SIG_LEN));
  return {
    id,
    signedFor(version) {
      const want = Buffer.from(signVersion(kind, id, version));
      return got.length === want.length && crypto.timingSafeEqual(got, want);
    },
  };
}

/** id из короткого кода или null (чужой вид кода, битая подпись, старый длинный формат). */
export function readShortCode(kind: 'inv' | 'ref' | 'fr', code: string): string | null {
  if (!code.startsWith(`${kind}_`) || code.includes('.')) return null;
  const body = code.slice(kind.length + 1);
  if (body.length <= SIG_LEN) return null;
  const id = unpackId(body.slice(0, -SIG_LEN));
  if (!id) return null;
  const got = Buffer.from(body.slice(-SIG_LEN));
  const want = Buffer.from(sign(kind, id));
  return got.length === want.length && crypto.timingSafeEqual(got, want) ? id : null;
}

/** Старый длинный формат «<kind>_<base64(a:b)>.<подпись>» — ссылки, уже разосланные раньше. */
export function readLegacyCode(kind: 'inv' | 'ref', code: string): [string, string] | null {
  if (!code.startsWith(`${kind}_`)) return null;
  const [dataB64, sig] = code.slice(kind.length + 1).split('.');
  if (!dataB64 || !sig) return null;
  const payload = fromB64url(dataB64).toString('utf8');
  const expected = b64url(crypto.createHmac('sha256', SECRET).update(payload).digest()).slice(0, 16);
  if (expected !== sig) return null;
  const [a, b] = payload.split(':');
  return a && b ? [a, b] : null;
}
