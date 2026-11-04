/**
 * Хранилище в памяти вместо базы — для проверок без Postgres (check-security-flows, check-server).
 * Импортировать ДО @fit/db: тот берёт клиента из globalThis.prisma. Понимает только то, что нужно
 * этим проверкам; ограничений и каскадов базы здесь нет.
 */
export type Row = Record<string, any>;
const tables = new Map<string, Row[]>();
export const rowsOf = (model: string) => { let t = tables.get(model); if (!t) { t = []; tables.set(model, t); } return t; };
let nextId = 1;

function matches(row: Row, where: Row | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === 'NOT') return !matches(row, v);
    if (k === 'OR') return (v as Row[]).some((w) => matches(row, w));
    if (k === 'AND') return (v as Row[]).every((w) => matches(row, w));
    if (k.includes('_') && v && typeof v === 'object' && !(v instanceof Date)) return matches(row, v); // составной ключ tenantId_userId
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return (v.in as unknown[]).includes(row[k]);
      if ('notIn' in v) return !(v.notIn as unknown[]).includes(row[k]);
      if ('not' in v) return v.not && typeof v.not === 'object' ? !matches({ [k]: row[k] }, { [k]: v.not }) : row[k] !== v.not;
      if ('startsWith' in v) return String(row[k] ?? '').startsWith(v.startsWith);
      if ('gt' in v) return row[k] > v.gt;
      if ('lt' in v) return row[k] < v.lt;
      if ('gte' in v) return row[k] >= v.gte;
      if ('lte' in v) return row[k] <= v.lte;
      // условие по связи: смотрим, только если связь положили в саму строку
      return row[k] && typeof row[k] === 'object' && !(row[k] instanceof Date) ? matches(row[k], v) : true;
    }
    return (row[k] ?? null) === v;
  });
}
/** Связи подставляем всегда: логике важно, что в них, а не то, как их попросили. */
function withRelations(model: string, row: Row | undefined) {
  if (!row) return null;
  const out: Row = { ...row };
  if ('tenantId' in row) out.tenant = rowsOf('tenant').find((t) => t.id === row.tenantId) ?? null;
  if ('userId' in row && model !== 'session') out.user = rowsOf('user').find((u) => u.id === row.userId) ?? null;
  return out;
}
const applyData = (row: Row, data: Row) => {
  for (const [k, v] of Object.entries(data)) {
    if (v && typeof v === 'object' && 'increment' in v) row[k] = (row[k] ?? 0) + v.increment;
    else if (v !== undefined) row[k] = v;
  }
};
/** Значения по умолчанию из schema.prisma — те, на которые логика опирается. */
const DEFAULTS: Record<string, Row> = {
  webLogin: { status: 'pending' }, client: { status: 'active' }, coachProfile: { inviteVersion: 0 },
};
const fakeModel = (model: string) => ({
  findUnique: async (a: Row) => withRelations(model, rowsOf(model).find((r) => matches(r, a.where))),
  findUniqueOrThrow: async (a: Row) => withRelations(model, rowsOf(model).find((r) => matches(r, a.where))),
  findFirst: async (a: Row = {}) => withRelations(model, rowsOf(model).find((r) => matches(r, a.where))),
  findMany: async (a: Row = {}) => rowsOf(model).filter((r) => matches(r, a.where)).map((r) => withRelations(model, r)),
  count: async (a: Row = {}) => rowsOf(model).filter((r) => matches(r, a.where)).length,
  create: async (a: Row) => {
    const row = { id: `${model}_${nextId++}`, createdAt: new Date(), updatedAt: new Date(), ...DEFAULTS[model], ...a.data };
    rowsOf(model).push(row);
    return withRelations(model, row);
  },
  createMany: async (a: Row) => {
    const list = a.data as Row[];
    for (const data of list) await fakeModel(model).create({ data });
    return { count: list.length };
  },
  update: async (a: Row) => {
    const row = rowsOf(model).find((r) => matches(r, a.where));
    if (!row) throw new Error(`${model}.update: нет записи`);
    applyData(row, a.data);
    return withRelations(model, row);
  },
  updateMany: async (a: Row) => {
    const hit = rowsOf(model).filter((r) => matches(r, a.where));
    hit.forEach((r) => applyData(r, a.data));
    return { count: hit.length };
  },
  upsert: async (a: Row) => {
    const row = rowsOf(model).find((r) => matches(r, a.where));
    if (row) { applyData(row, a.update); return withRelations(model, row); }
    return fakeModel(model).create({ data: a.create });
  },
  delete: async (a: Row) => {
    const t = rowsOf(model);
    const i = t.findIndex((r) => matches(r, a.where));
    if (i < 0) throw new Error(`${model}.delete: нет записи`);
    return t.splice(i, 1)[0];
  },
  deleteMany: async (a: Row = {}) => {
    const t = rowsOf(model);
    const keep = t.filter((r) => !matches(r, a.where));
    const count = t.length - keep.length;
    t.length = 0;
    t.push(...keep);
    return { count };
  },
});
(globalThis as Row).prisma = new Proxy({}, {
  get(_t, prop: string) {
    if (prop === '$transaction') return async (ops: unknown) => (typeof ops === 'function' ? (ops as (tx: unknown) => unknown)((globalThis as Row).prisma) : Promise.all(ops as unknown[]));
    if (prop === '$executeRaw') return async () => 0;
    return fakeModel(prop);
  },
});

