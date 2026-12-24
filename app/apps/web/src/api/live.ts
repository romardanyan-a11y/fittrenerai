import type { Api } from './types.js';
import type { ApiEnvelope, FoodRecognition } from '@fit/shared';
import { getInitData, isTelegram } from '../platform/telegram.js';
import { webToken, saveWebToken, clearWebToken } from '../lib/webSession.js';
import { otherPathAlive, reportUnreachable, switchPath } from '../lib/paths.js';
import { rememberPeople, rememberPerson } from '../lib/privateNames.js';

// PROD: всегда same-origin '/api' — воркер Cloudflare проксирует на бэкенд.
// (Прямые запросы на onrender.com из РФ молча душит DPI; same-origin решает и это, и CORS.)
// DEV: локальный Fastify.
const BASE = import.meta.env.DEV
  ? ((import.meta.env.VITE_API_URL as string) || 'http://localhost:8787')
  : '/api';
let token = '';
/** Новый токен сессии; на сайте (не в Telegram) — ещё и запомнить: там вход через бота один раз. */
function setToken(t: string) {
  token = t;
  if (!isTelegram() && t) saveWebToken(t);
}

/** Часовой пояс телефона: «сегодня» в дневнике питания — по нему, а не по часам сервера. */
function deviceTz(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Moscow';
  } catch {
    return 'Europe/Moscow';
  }
}

// Висящий запрос должен стать видимой ошибкой, а не вечным лоадером. Сервер свой и отвечает
// за доли секунды (с 19.10.2026 не Render, который «просыпался» до минуты): висит — значит,
// застряла сеть телефона (метро, слабый LTE). Чтение — 20 с, дальше react-query повторит сам;
// запись и ИИ — 75 с: модель думает до минуты, а повторять запись вслепую нельзя.
const READ_TIMEOUT_MS = 20_000;
const WRITE_TIMEOUT_MS = 75_000;
const nothingToClear = () => undefined;
function reqDeadline(ms: number): { signal: AbortSignal | undefined; clear: () => void } {
  try {
    return { signal: AbortSignal.timeout(ms), clear: nothingToClear };
  } catch { /* iOS до 16: AbortSignal.timeout нет — заводим таймер сами, иначе зависшее чтение держало бы очередь вечно */ }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return { signal: controller.signal, clear: () => clearTimeout(timer) };
  } catch {
    return { signal: undefined, clear: nothingToClear }; // совсем старый webview: живём без таймаута
  }
}
/** Для загрузок файлов: запасной таймер там сработает вхолостую уже после ответа, снимать незачем. */
function reqTimeout(ms = WRITE_TIMEOUT_MS): AbortSignal | undefined {
  return reqDeadline(ms).signal;
}

/**
 * Вход из Telegram — с повторами (26.10.2026, «у людей бывает, что не грузит»): первый запрос на
 * мобильной сети часто застревает, а одна попытка на 75 с держала заставку минуту, и человек
 * закрывал приложение. Три попытки — 8, 12 и 20 с; повторяем только то, что повтор лечит.
 * Каждую следующую попытку видно на заставке (событие setly:signin-retry, App.tsx).
 */
const SIGN_IN_TIMEOUTS = [8_000, 12_000, 20_000];

/** Данные входа из Telegram старше суток (с запасом на часы телефона): сервер их не примет. */
function initDataExpired(): boolean {
  const at = Number(new URLSearchParams(getInitData()).get('auth_date'));
  return at > 0 && Date.now() / 1000 - at > 24 * 3600 - 300;
}

async function signInTelegram<T>(): Promise<T> {
  let last: unknown = new Error('NETWORK_ERROR');
  for (const [i, ms] of SIGN_IN_TIMEOUTS.entries()) {
    if (i > 0) {
      try { window.dispatchEvent(new CustomEvent('setly:signin-retry', { detail: { attempt: i + 1, of: SIGN_IN_TIMEOUTS.length } })); } catch { /* старый webview */ }
      await new Promise((r) => setTimeout(r, 400 * i));
    }
    try {
      return await req<T>('/auth/telegram', { method: 'POST', body: JSON.stringify({ initData: getInitData() }), timeoutMs: ms });
    } catch (e) {
      last = e;
      // свёрнутое мини-приложение перезагрузилось: Telegram отдаёт прежние данные входа, они живут сутки
      if (e instanceof Error && e.message === 'AUTH_INVALID' && initDataExpired()) throw new Error('AUTH_EXPIRED');
      // неверные данные входа, лимит — повтор не поможет
      if (!(e instanceof Error) || !/^(NETWORK_ERROR|BAD_RESPONSE|HTTP_5\d\d)$/.test(e.message)) throw e;
      // две попытки мимо, а запасной путь на связи: чаще всего VPN не пускает к серверу в Москве.
      // Переходим сами, а не ждём третью попытку и кнопку на экране ошибки (владелец 03.11.2026)
      if (i === 1 && (await otherPathAlive()) && switchPath()) return new Promise<T>(() => undefined);
    }
  }
  // все попытки — мимо: сервер этого не видел; рассказать ему через другой путь (lib/paths.ts)
  reportUnreachable({ attempts: SIGN_IN_TIMEOUTS.length, code: last instanceof Error ? last.message : 'UNKNOWN' }, getInitData());
  throw last;
}

async function reAuth(): Promise<void> {
  // на сайте перевойти без человека нельзя — сессия кончилась: на экран входа через бота
  if (!isTelegram()) {
    clearWebToken();
    window.location.reload();
    return;
  }
  const s = await signInTelegram<{ sessionToken: string }>().catch(() => null);
  if (s?.sessionToken) token = s.sessionToken;
}

/**
 * Для статистики владельца (lib/analytics.ts): отказы и медленные ответы сервера — событием
 * окна, без импорта аналитики сюда (она сама зовёт api — получился бы круг импортов).
 */
function apiSignal(path: string, ms: number, error: string | null) {
  if (path.startsWith('/events') || path.startsWith('/client-errors') || path.includes('?sync=1')) return;
  try {
    window.dispatchEvent(new CustomEvent('setly:api', { detail: { path, ms, error } }));
  } catch { /* старый webview без CustomEvent — без статистики */ }
}

/** timeoutMs — свой таймаут (вход); иначе чтение — 20 с, запись — 75 с. */
type ReqInit = RequestInit & { timeoutMs?: number };

/**
 * Очередь чтений (разбор логов 03.11.2026). Главная просит 16 и больше ответов разом, а браузер
 * ведёт к серверу по HTTP/1.1 около шести соединений: остальные ждут, и таймер 20 с шёл, пока запрос
 * стоял в очереди. На слабой сети запросы падали пачкой, хотя до сервера даже не доходили. Теперь
 * чтение стартует, когда есть место, и таймер идёт только с этого момента. Два места остаются
 * записи: отметка подхода не должна ждать загрузки главной.
 */
const MAX_READS = 4;
/** Без этого экран не построить: их — без очереди по порядку, первыми. */
const FIRST_READS = /^\/(me\/client|me\/active-workout|me\/coach)(\?|$)|^\/clients\/[^/]+\/program(\?|$)/;
let readsNow = 0;
const readsWaiting: Array<() => void> = [];

function takeRead(path: string): Promise<void> {
  if (readsNow < MAX_READS) { readsNow += 1; return Promise.resolve(); }
  return new Promise((go) => {
    if (FIRST_READS.test(path)) readsWaiting.unshift(go); else readsWaiting.push(go);
  });
}
function releaseRead() {
  const next = readsWaiting.shift();
  if (next) next(); else readsNow -= 1;
}

async function req<T>(path: string, init?: ReqInit, retried = false): Promise<T> {
  const read = !init?.method || init.method === 'GET';
  if (read) await takeRead(path);
  const t0 = Date.now();
  try {
    const data = await reqInner<T>(path, init, retried);
    apiSignal(path, Date.now() - t0, null);
    return data;
  } catch (e) {
    apiSignal(path, Date.now() - t0, e instanceof Error ? e.message : 'ERROR');
    throw e;
  } finally {
    if (read) releaseRead();
  }
}

async function reqInner<T>(path: string, reqInit?: ReqInit, retried = false): Promise<T> {
  const { timeoutMs, ...init } = reqInit ?? {};
  const write = !!init.method && init.method !== 'GET';
  const timeout = reqDeadline(timeoutMs ?? (write ? WRITE_TIMEOUT_MS : READ_TIMEOUT_MS));
  let res: Response;
  let body: ApiEnvelope<T>;
  // таймер снимается только после тела: ответ бывает завис и на нём, как с AbortSignal.timeout
  try {
    try {
      res = await fetch(`${BASE}${path}`, {
        ...init,
        headers: {
          // content-type только когда есть тело — иначе Fastify отклоняет пустое JSON-тело (400)
          ...(init.body != null ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.headers ?? {}),
        },
        signal: timeout.signal,
      });
    } catch {
      throw new Error('NETWORK_ERROR'); // сервер недоступен / нет сети / таймаут
    }
    try {
      body = (await res.json()) as ApiEnvelope<T>;
    } catch {
      throw new Error(res.status === 429 ? 'RATE_LIMITED' : 'BAD_RESPONSE');
    }
  } finally {
    timeout.clear();
  }
  // Ошибка не нашего формата ({ statusCode, error: 'Internal Server Error' }) — сервер
  // упал раньше, чем ответил сам (таймаут базы, лимит запросов, прокси). Кода там нет,
  // и раньше человек видел «ошибка .» — теперь хотя бы номер: HTTP_500, HTTP_429…
  if (body.error && typeof body.error !== 'object') {
    throw new Error(res.status === 429 ? 'RATE_LIMITED' : `HTTP_${res.status}`);
  }
  if (!res.ok && !body.error) throw new Error(res.status === 429 ? 'RATE_LIMITED' : `HTTP_${res.status}`);
  if (body.error) {
    // session expired → transparently re-authenticate once and retry
    if (body.error.code === 'AUTH_REQUIRED' && !retried && !path.startsWith('/auth/')) {
      token = '';
      await reAuth();
      if (token) return reqInner<T>(path, init, true);
    }
    throw new Error(body.error.code);
  }
  try { rememberPeople(body.data); } catch { /* только для статистики: ответу не мешает */ }
  return body.data as T;
}

/** Картинка для переноса тренировок — multipart, как фото еды; сессия могла истечь — перелогин и ещё раз. */
async function uploadImportImage(clientId: string, image: Blob, retried = false): Promise<import('@fit/shared').ImportParseResult> {
  const form = new FormData();
  form.append('image', image, image.type === 'image/png' ? 'import.png' : 'import.jpg');
  let res: Response;
  try {
    res = await fetch(`${BASE}/clients/${clientId}/import/parse-image`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
  } catch {
    throw new Error('NETWORK_ERROR');
  }
  let body: ApiEnvelope<import('@fit/shared').ImportParseResult>;
  try {
    body = (await res.json()) as ApiEnvelope<import('@fit/shared').ImportParseResult>;
  } catch {
    throw new Error(res.status === 429 ? 'RATE_LIMITED' : res.status === 413 ? 'FILE_TOO_LARGE' : 'BAD_RESPONSE');
  }
  if (body.error) {
    if (body.error.code === 'AUTH_REQUIRED' && !retried) {
      token = '';
      await reAuth();
      return uploadImportImage(clientId, image, true);
    }
    throw new Error(body.error.code);
  }
  return body.data as import('@fit/shared').ImportParseResult;
}

/** REST client against the Fastify backend. Same contract as the mock. */
/**
 * Фото еды — multipart, мимо req(): тому нужен JSON. Сессия могла истечь, пока
 * человек фотографировал, — тогда перелогиниваемся и шлём ещё раз, как req().
 */
async function uploadFoodPhoto(clientId: string, photo: Blob, retried = false, kind: 'photo' | 'label' = 'photo'): Promise<FoodRecognition> {
  const form = new FormData();
  form.append('photo', photo, 'food.jpg');
  let res: Response;
  try {
    res = await fetch(`${BASE}/clients/${clientId}/nutrition/recognize/${kind}`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
  } catch {
    throw new Error('NETWORK_ERROR');
  }
  let body: ApiEnvelope<FoodRecognition>;
  try {
    body = (await res.json()) as ApiEnvelope<FoodRecognition>;
  } catch {
    throw new Error(res.status === 429 ? 'RATE_LIMITED' : res.status === 413 ? 'FILE_TOO_LARGE' : 'BAD_RESPONSE');
  }
  if (body.error) {
    if (body.error.code === 'AUTH_REQUIRED' && !retried) {
      token = '';
      await reAuth();
      return uploadFoodPhoto(clientId, photo, true, kind);
    }
    throw new Error(body.error.code);
  }
  return body.data as FoodRecognition;
}

export const liveApi: Api = {
  mode: 'live',
  aiLive: true,

  async authenticate() {
    // сайт (браузер или значок на экране телефона): сохранённая сессия, иначе — вход через бота
    if (!isTelegram()) {
      const saved = webToken();
      if (!saved) throw new Error('WEB_LOGIN');
      token = saved;
      try {
        return await req<import('@fit/shared').Session>('/auth/session');
      } catch (e) {
        if (e instanceof Error && e.message === 'AUTH_REQUIRED') { clearWebToken(); token = ''; throw new Error('WEB_LOGIN'); }
        throw e;
      }
    }
    const s = await signInTelegram<import('@fit/shared').Session>();
    setToken(s.sessionToken);
    return s;
  },
  webLoginStart: () => req('/auth/web/start', { method: 'POST', body: '{}' }),
  async webLoginPoll(id, secret) {
    const r = await req<Awaited<ReturnType<Api['webLoginPoll']>>>('/auth/web/poll', { method: 'POST', body: JSON.stringify({ id, secret }) });
    if (r.status === 'ok' && r.session) setToken(r.session.sessionToken);
    return r;
  },
  async logout() {
    try { await req('/auth/logout', { method: 'POST', body: '{}' }); } catch { /* сеть — всё равно забываем токен */ }
    clearWebToken();
    token = '';
  },
  async becomeCoach() {
    const s = await req<import('@fit/shared').Session>('/auth/become-coach', { method: 'POST' });
    setToken(s.sessionToken);
    return s;
  },
  async becomeSelf() {
    const s = await req<import('@fit/shared').Session>('/auth/become-self', { method: 'POST' });
    setToken(s.sessionToken);
    return s;
  },
  getBotPlan: (orderId) => req<import('./types.js').BotPlan | null>(`/me/plan${orderId ? `?order=${encodeURIComponent(orderId)}` : ''}`),
  async installBotPlan(orderId, health) {
    const r = await req<{ session: import('@fit/shared').Session; clientId: string }>('/me/plan/install', { method: 'POST', body: JSON.stringify({ orderId, health }) });
    setToken(r.session.sessionToken);
    return r;
  },
  async removeClient(clientId) {
    await req(`/clients/${clientId}/remove`, { method: 'POST' });
  },
  async leaveCoach() {
    const s = await req<import('@fit/shared').Session>('/me/leave-coach', { method: 'POST' });
    setToken(s.sessionToken);
    return s;
  },
  async redeemInvite(code, opts) {
    const s = await req<import('@fit/shared').Session>('/auth/redeem-invite', { method: 'POST', body: JSON.stringify({ code, ...opts }) });
    setToken(s.sessionToken);
    return s;
  },

  listClients: (search) => req(`/clients${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getClient: (id) => req(`/clients/${id}`),
  createClient: (input) => req('/clients', { method: 'POST', body: JSON.stringify(input) }),
  updateClient: (id, patch) => req(`/clients/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  getConstraints: (id) => req(`/clients/${id}/constraints`),
  createConstraint: (id, input) => req(`/clients/${id}/constraints`, { method: 'POST', body: JSON.stringify(input) }),
  deleteConstraint: async (constraintId) => { await req(`/constraints/${constraintId}`, { method: 'DELETE' }); },
  getReadiness: (id) => req(`/clients/${id}/readiness`),
  getReadinessHistory: (id) => req(`/clients/${id}/readiness-history`),
  getRecentWorkouts: (id, limit) => req(`/clients/${id}/workouts?recent=1${limit ? `&limit=${limit}` : ''}`),

  searchExercises: (q, category) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (category) p.set('category', category);
    return req(`/exercises/search?${p.toString()}`);
  },
  createExercise: (input) => req('/exercises', { method: 'POST', body: JSON.stringify(input) }),
  getExercise: (id) => req(`/exercises/${id}`),
  analyzeWorkout: (clientId, snapshot) =>
    req(`/clients/${clientId}/workout-analysis`, { method: 'POST', body: JSON.stringify(snapshot) }),
  getExerciseHistory: (exerciseId, clientId) =>
    req(`/exercises/${exerciseId}/history?clientId=${clientId}`),
  getFavoriteExerciseIds: () => req('/exercises/favorites'),
  setFavoriteExercise: async (exerciseId, favorite) => {
    await req(`/exercises/${exerciseId}/favorite`, { method: favorite ? 'POST' : 'DELETE' });
  },

  startWorkout: (clientId, opts) =>
    req(`/clients/${clientId}/workouts`, { method: 'POST', body: JSON.stringify({ start: true, ...opts }) }),
  getMuscleWeek: (clientId) => req(`/clients/${clientId}/muscle-week`),
  getAssignedWorkouts: (clientId) => req(`/clients/${clientId}/assigned`),
  assignWorkout: (clientId, opts) =>
    req(`/clients/${clientId}/workouts`, { method: 'POST', body: JSON.stringify({ assign: true, mode: 'online', ...opts }) }),
  startAssignedWorkout: (workoutId) => req(`/workouts/${workoutId}/start`, { method: 'POST' }),
  setLoadAdjust: (workoutId, apply) => req(`/workouts/${workoutId}/load-adjust`, { method: 'POST', body: JSON.stringify({ apply }) }),
  getWorkout: (id) => req(`/workouts/${id}`),
  addExerciseToWorkout: (workoutId, exerciseId) =>
    req(`/workouts/${workoutId}/exercises`, { method: 'POST', body: JSON.stringify({ exerciseId }) }),
  saveWorkout: (w, opts) => req(`/workouts/${w.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ ...w, ...(opts?.touched ? { touched: opts.touched } : {}), ...(opts?.timeBox !== undefined ? { timeBox: opts.timeBox } : {}) }),
  }),
  syncWorkout: (w, opts) => req(`/workouts/${w.id}?sync=1`, {
    method: 'PATCH', timeoutMs: READ_TIMEOUT_MS, keepalive: opts.keepalive,
    body: JSON.stringify({
      ...w,
      ...(opts.lastActiveAtMs ? { lastActiveAt: new Date(opts.lastActiveAtMs).toISOString() } : {}),
      ...(opts.touched ? { touched: opts.touched } : {}),
      ...(opts.timeBox !== undefined ? { timeBox: opts.timeBox } : {}),
    }),
  }),
  completeWorkout: (id, opts) => req(`/workouts/${id}/complete`, { method: 'POST', ...(opts && (opts.carryOver || opts.endedAt || opts.timeBox) ? { body: JSON.stringify({ ...(opts.carryOver ? { carryOver: true } : {}), ...(opts.endedAt ? { endedAt: opts.endedAt, activeSec: opts.activeSec } : {}), ...(opts.timeBox ? { timeBox: opts.timeBox } : {}) }) } : {}) }),
  cancelWorkout: (id) => req(`/workouts/${id}/cancel`, { method: 'POST' }),
  deleteWorkout: (id) => req(`/workouts/${id}`, { method: 'DELETE' }),

  getMeasurements: (id) => req(`/clients/${id}/measurements`),
  getMeasurementZones: (id) => req(`/clients/${id}/measurement-zones`),
  setMeasurementZones: (id, zones) => req(`/clients/${id}/measurement-zones`, { method: 'PUT', body: JSON.stringify({ zones }) }),
  addMeasurement: (id, m) => req(`/clients/${id}/measurements`, { method: 'POST', body: JSON.stringify(m) }),
  deleteMeasurement: async (measurementId) => { await req(`/measurements/${measurementId}`, { method: 'DELETE' }); },
  getNutrition: (id, date) => req(`/clients/${id}/nutrition?tz=${encodeURIComponent(deviceTz())}${date ? `&date=${date}` : ''}`),
  addNutritionEntry: (id, input) => req(`/clients/${id}/nutrition/entries`, { method: 'POST', body: JSON.stringify({ ...input, tz: deviceTz() }) }),
  addNutritionItems: (id, input) => req(`/clients/${id}/nutrition/items`, { method: 'POST', body: JSON.stringify({ ...input, tz: deviceTz() }) }),
  recognizeFoodPhoto: (id, photo) => uploadFoodPhoto(id, photo),
  recognizeFoodLabel: (id, photo) => uploadFoodPhoto(id, photo, false, 'label'),
  getQuickFoods: (id) => req(`/clients/${id}/nutrition/quick?tz=${encodeURIComponent(deviceTz())}`),
  getNutritionAnalytics: () => req('/analytics/nutrition'),
  getCoachDay: () => req(`/analytics/coach-day?tz=${encodeURIComponent(deviceTz())}`),
  ensureSelfClient: () => req('/me/self-client', { method: 'POST' }),
  getExerciseProgress: (clientId) => req(`/clients/${clientId}/exercise-progress`),
  getInsights: (clientId) => req(`/clients/${clientId}/insights?tz=${encodeURIComponent(deviceTz())}`),
  getLoadWeeks: (clientId) => req(`/clients/${clientId}/load-weeks`),
  getExerciseNotes: (clientId, ids, exclude) => req(`/clients/${clientId}/exercise-notes?ids=${encodeURIComponent(ids.join(','))}${exclude ? `&exclude=${encodeURIComponent(exclude)}` : ''}`),
  deleteExerciseNote: (id) => req(`/exercise-notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  recognizeFoodText: (id, text) => req(`/clients/${id}/nutrition/recognize/text`, { method: 'POST', body: JSON.stringify({ text }) }),
  commentMeal: async (id, input) => { await req(`/clients/${id}/nutrition/comment`, { method: 'PUT', body: JSON.stringify(input) }); },
  setWater: (id, glasses, date) => req(`/clients/${id}/water`, { method: 'PUT', body: JSON.stringify({ glasses, date }) }),
  setFoodReminders: async (id, on) => { await req(`/clients/${id}/nutrition/reminders`, { method: 'PUT', body: JSON.stringify({ on }) }); },
  deleteNutritionEntry: async (entryId) => { await req(`/nutrition-entries/${entryId}`, { method: 'DELETE' }); },
  generateNutritionPlan: (id) => req(`/clients/${id}/nutrition/plan`, { method: 'POST' }),
  getSavedNutritionPlan: (id) => req(`/clients/${id}/nutrition/plan`),
  saveNutritionPlan: (id, plan, opts) => req(`/clients/${id}/nutrition/plan`, { method: 'PUT', body: JSON.stringify({ plan, ...(opts?.applyTargets !== undefined ? { applyTargets: opts.applyTargets } : {}) }) }),
  setNutritionTargets: async (id, targets) => { await req(`/clients/${id}/nutrition/targets`, { method: 'PUT', body: JSON.stringify({ targets }) }); },
  sendNutritionPlan: (id) => req(`/clients/${id}/nutrition/plan/send`, { method: 'POST' }),
  sendArticle: (id, articleId, asPdf) => req(`/clients/${id}/articles/send`, { method: 'POST', body: JSON.stringify({ articleId, asPdf: !!asPdf }) }),
  getProgress: (id) => req(`/clients/${id}/progress`),

  parseWorkoutText: (clientId, text) =>
    req('/ai/parse-workout-text', { method: 'POST', body: JSON.stringify({ clientId, text }) }),
  transcribeAudio: async (clientId, audio) => {
    const form = new FormData();
    form.append('audio', audio, 'voice.webm');
    const res = await fetch(`${BASE}/ai/transcribe?clientId=${encodeURIComponent(clientId)}`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<{ text: string | null }>;
    if (body.error) throw new Error(body.error.code);
    return body.data as { text: string | null };
  },
  generateWorkout: (r) => req('/ai/generate-workout', { method: 'POST', body: JSON.stringify(r) }),

  getPlans: () => req('/billing/plans'),
  getSubscription: () => req('/billing/subscription'),
  getFlags: () => req('/me/flags'),
  setFlags: (set) => req('/me/flags', { method: 'PATCH', body: JSON.stringify({ set }), keepalive: true }),
  trackEvents: (events) => req('/events', { method: 'POST', body: JSON.stringify({ events }), keepalive: true }),
  adminWhoami: () => req('/admin/whoami'),
  adminStats: (q) => req(`/admin/stats?days=${q.days}${q.src ? `&src=${encodeURIComponent(q.src)}` : ''}`),
  adminPerson: (userId) => req(`/admin/person/${encodeURIComponent(userId)}`),
  adminFriction: (q) => req(`/admin/friction?days=${q.days}`),
  getWeekReview: (clientId) => req(`/clients/${encodeURIComponent(clientId)}/week-review`),
  adaptProgramPreview: (clientId, body) => req(`/clients/${encodeURIComponent(clientId)}/program/adapt/preview`, { method: 'POST', timeoutMs: READ_TIMEOUT_MS, body: JSON.stringify(body) }),
  adaptProgramApply: (clientId, body) => req(`/clients/${encodeURIComponent(clientId)}/program/adapt/apply`, { method: 'POST', body: JSON.stringify(body) }),
  adaptProgramAi: (clientId, body) => req(`/clients/${encodeURIComponent(clientId)}/program/adapt/ai`, { method: 'POST', body: JSON.stringify(body) }),
  askWeekReviewAI: (clientId, weekStart) => req(`/clients/${encodeURIComponent(clientId)}/week-review/ai`, { method: 'POST', body: JSON.stringify({ weekStart }) }),
  joinProWaitlist: (planCode, period = 'month') => req('/billing/waitlist', { method: 'POST', body: JSON.stringify({ planCode, period }) }),
  createCheckout: (planCode, period = 'month') => req('/billing/create-checkout', { method: 'POST', body: JSON.stringify({ planCode, period }) }),
  confirmStubPayment: (paymentId, planCode, period = 'month') => req('/billing/confirm-stub', { method: 'POST', body: JSON.stringify({ paymentId, planCode, period }) }),
  cancelSubscription: async () => { await req('/billing/cancel', { method: 'POST', body: '{}' }); },
  resumeSubscription: async () => { await req('/billing/resume', { method: 'POST', body: '{}' }); },
  unlinkPaymentMethod: async () => { await req('/billing/payment-method/unlink', { method: 'POST', body: '{}' }); },
  getConsent: () => req('/me/consent'),
  giveHealthConsent: async () => { await req('/me/consent', { method: 'POST', body: JSON.stringify({ health: true }) }); },
  deleteMyData: async (confirm) => { await req('/me/delete', { method: 'POST', body: JSON.stringify({ confirm }) }); },
  requestAccountDeletion: async () => { await req('/me/delete-request', { method: 'POST', body: '{}' }); },
  getClientInvite: (clientId) => req(`/clients/${clientId}/invite`),
  getCoachFirstSteps: () => req('/coach/first-steps'),
  syncBilling: () => req('/billing/sync', { method: 'POST', body: '{}' }),
  // сервер старее приложения — ИИ-тренера просто нет, без тоста ошибки
  getCoachChatAccess: (clientId) => req<{ available: boolean; withCoach: boolean }>(`/clients/${clientId}/coach-chat/access`).catch(() => ({ available: false, withCoach: false })),

  getInvite: () => req('/telegram/invite'),
  rotateInvite: () => req('/telegram/invite/rotate', { method: 'POST' }),
  getFriendLink: () => req('/me/friend-link'),
  getReferral: () => req('/referral'),

  getPackages: (clientId) => req(`/clients/${clientId}/packages`),
  addPackage: (clientId, input) => req(`/clients/${clientId}/packages`, { method: 'POST', body: JSON.stringify(input) }),
  markPackageSession: (packageId, dir) => req(`/packages/${packageId}/mark`, { method: 'POST', body: JSON.stringify({ dir }) }),

  getInvoices: (clientId) => req(`/clients/${clientId}/invoices`),
  createInvoice: (clientId, input) => req(`/clients/${clientId}/invoices`, { method: 'POST', body: JSON.stringify(input) }),
  confirmInvoice: (invoiceId) => req(`/invoices/${invoiceId}/confirm`, { method: 'POST' }),
  cancelInvoice: (invoiceId) => req(`/invoices/${invoiceId}/cancel`, { method: 'POST' }),

  getCoachSettings: () => req('/me/coach-settings'),
  updateCoachSettings: (patch) => req('/me/coach-settings', { method: 'PATCH', body: JSON.stringify(patch) }),
  getCalendarLink: () => req('/me/calendar-link'),

  getTemplates: () => req('/templates'),
  saveTemplate: (title, exercises) => req('/templates', { method: 'POST', body: JSON.stringify({ title, exercises }) }),
  updateTemplate: (id, title, exercises) => req(`/templates/${id}`, { method: 'PUT', body: JSON.stringify({ title, exercises }) }),
  deleteTemplate: async (id) => { await req(`/templates/${id}`, { method: 'DELETE' }); },

  getMyClient: async () => {
    // null — только когда сервер ответил «карточки нет» (превью тренера). Нет связи — ошибка:
    // раньше сюда попадал и обрыв сети, и человек оказывался в чужой демо-карточке (логи 30.10)
    try {
      return await req('/me/client');
    } catch (e) {
      if (e instanceof Error && e.message === 'CLIENT_NOT_FOUND') return null;
      throw e;
    }
  },
  getMyCoach: async () => {
    try {
      const coach = await req<Awaited<ReturnType<Api['getMyCoach']>>>('/me/coach');
      rememberPerson(coach?.name);
      return coach;
    } catch {
      return null;
    }
  },
  updateMyClient: (patch) => req('/me/client', { method: 'PATCH', body: JSON.stringify(patch) }),
  getMyActiveWorkout: () => req('/me/active-workout'),

  getExerciseVideo: (id) => req(`/exercises/${id}/video`),
  uploadExerciseVideo: async (id, file) => {
    const form = new FormData();
    form.append('video', file);
    const res = await fetch(`${BASE}/exercises/${id}/video`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<{ fileId: string }>;
    if (body.error) throw new Error(body.error.code);
    return body.data as { fileId: string };
  },
  deleteExerciseVideo: async (id) => { await req(`/exercises/${id}/video`, { method: 'DELETE' }); },

  uploadMyAvatar: async (file) => {
    const form = new FormData();
    form.append('photo', file);
    const res = await fetch(`${BASE}/me/avatar`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<{ fileId: string }>;
    if (body.error) throw new Error(body.error.code);
    return body.data as { fileId: string };
  },
  deleteMyAvatar: async () => { await req('/me/avatar', { method: 'DELETE' }); },
  uploadClientAvatar: async (clientId, file) => {
    const form = new FormData();
    form.append('photo', file);
    const res = await fetch(`${BASE}/clients/${clientId}/avatar`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<{ fileId: string }>;
    if (body.error) throw new Error(body.error.code);
    return body.data as { fileId: string };
  },
  deleteClientAvatar: async (clientId) => { await req(`/clients/${clientId}/avatar`, { method: 'DELETE' }); },
  shareReportCard: async (image, caption, story) => {
    const form = new FormData();
    form.append('photo', image, 'report.png');
    const qs = story ? '?story=1' : caption ? `?caption=${encodeURIComponent(caption)}` : '';
    const res = await fetch(`${BASE}/me/report-card${qs}`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<{ sent: boolean; fileId?: string }>;
    if (body.error) throw new Error(body.error.code);
    return body.data as { sent: boolean; fileId?: string };
  },
  sendProgressCard: async (clientId, image, caption) => {
    const form = new FormData();
    form.append('photo', image, 'progress.png');
    const qs = caption ? `?caption=${encodeURIComponent(caption)}` : '';
    const res = await fetch(`${BASE}/clients/${clientId}/progress-card${qs}`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<{ sent: boolean }>;
    if (body.error) throw new Error(body.error.code);
    return body.data as { sent: boolean };
  },
  notifyRestOver: () => req('/me/rest-notify', { method: 'POST' }),

  getTodayCheckIn: (clientId) => req(`/clients/${clientId}/checkin/today`),
  getTodayCheckIns: () => req('/checkins/today'),
  submitCheckIn: (clientId, input) => req(`/clients/${clientId}/checkin`, { method: 'POST', body: JSON.stringify(input) }),
  getRecentCheckIns: (clientId) => req(`/clients/${clientId}/checkin/recent`),

  getSetVideos: (setId) => req(`/workout-sets/${setId}/media`),
  uploadSetVideo: async (setId, file) => {
    const form = new FormData();
    form.append('video', file);
    const res = await fetch(`${BASE}/workout-sets/${setId}/media`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<import('./types.js').SetVideo>;
    if (body.error) throw new Error(body.error.code);
    return body.data as import('./types.js').SetVideo;
  },
  deleteSetVideo: async (mediaId) => { await req(`/workout-set-media/${mediaId}`, { method: 'DELETE' }); },

  getProgressPhotos: (clientId) => req(`/clients/${clientId}/photos`),
  uploadProgressPhoto: async (clientId, file, meta) => {
    const form = new FormData();
    form.append('photo', file);
    const qs = new URLSearchParams();
    if (meta?.weightKg != null) qs.set('weightKg', String(meta.weightKg));
    if (meta?.note) qs.set('note', meta.note);
    const res = await fetch(`${BASE}/clients/${clientId}/photos${qs.toString() ? `?${qs}` : ''}`, {
      method: 'POST', body: form,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      signal: reqTimeout(),
    });
    const body = (await res.json()) as ApiEnvelope<import('./types.js').ProgressPhoto>;
    if (body.error) throw new Error(body.error.code);
    return body.data as import('./types.js').ProgressPhoto;
  },
  updateProgressPhoto: (photoId, meta) => req(`/photos/${photoId}`, { method: 'PATCH', body: JSON.stringify(meta) }),
  deleteProgressPhoto: async (photoId) => { await req(`/photos/${photoId}`, { method: 'DELETE' }); },

  getSchedule: (opts) => req(`/schedule?tz=${encodeURIComponent(deviceTz())}${opts?.from ? `&from=${opts.from}` : ''}`),
  scheduleSession: (clientId, input) => req(`/clients/${clientId}/schedule`, { method: 'POST', body: JSON.stringify(input) }),
  rescheduleSession: (workoutId, input) => req(`/schedule/${workoutId}`, { method: 'PATCH', body: JSON.stringify(input) }),
  cancelScheduled: async (workoutId) => { await req(`/schedule/${workoutId}`, { method: 'DELETE' }); },
  resolveMissed: (workoutId, input) => req(`/schedule/${workoutId}/missed`, { method: 'POST', body: JSON.stringify(input) }),

  broadcast: (clientIds, text) => req('/clients/broadcast', { method: 'POST', body: JSON.stringify({ clientIds, text }) }),
  getBroadcastTemplates: () => req('/broadcast-templates'),
  saveBroadcastTemplate: (title, text) => req('/broadcast-templates', { method: 'POST', body: JSON.stringify({ title, text }) }),
  deleteBroadcastTemplate: async (id) => { await req(`/broadcast-templates/${id}`, { method: 'DELETE' }); },

  getMomentum: (clientId) => req(`/clients/${clientId}/momentum`),
  getLifts: (clientId) => req(`/clients/${clientId}/lifts`),
  getSleepInsight: (clientId) => req(`/clients/${clientId}/sleep-insight`),
  getHabits: (clientId) => req(`/clients/${clientId}/habits`),
  toggleHabit: (clientId, habitId, on, date) =>
    req(`/clients/${clientId}/habits/toggle`, { method: 'POST', body: JSON.stringify({ habitId, on, ...(date ? { date } : {}) }) }),
  setHabitsConfig: (clientId, config) => req(`/clients/${clientId}/habits/config`, { method: 'PUT', body: JSON.stringify(config) }),
  getChat: (clientId) => req(`/clients/${clientId}/chat`),
  sendChat: (clientId, text) => req(`/clients/${clientId}/chat`, { method: 'POST', body: JSON.stringify({ text }) }),
  getChatUnread: () => req('/chat/unread'),
  // сервер старее приложения (выкладываются порознь) — залов просто нет, без тоста ошибки
  // на каждом старте тренировки
  // сервер старее приложения — рецептов тренера просто нет
  getCoachRecipes: () => req<{ recipes: import('./types.js').CoachRecipe[]; canEdit: boolean }>('/recipes/coach').catch(() => ({ recipes: [], canEdit: false })),
  saveCoachRecipe: (id, body) => req(id ? `/recipes/coach/${id}` : '/recipes/coach', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) }),
  deleteCoachRecipe: async (id) => { await req(`/recipes/coach/${id}`, { method: 'DELETE' }); },
  getGyms: (clientId) => req<import('./types.js').GymsState>(`/clients/${clientId}/gyms`).catch(() => ({ gyms: [], homeGymId: null, currentGymId: null })),
  addGym: (clientId, name) => req(`/clients/${clientId}/gyms`, { method: 'POST', body: JSON.stringify({ name }) }),
  updateGym: (clientId, gymId, patch) => req(`/clients/${clientId}/gyms/${gymId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  setCurrentGym: (clientId, gymId) => req(`/clients/${clientId}/gyms/current`, { method: 'PUT', body: JSON.stringify({ gymId }) }),
  deleteGym: (clientId, gymId) => req(`/clients/${clientId}/gyms/${gymId}`, { method: 'DELETE' }),
  setWorkoutGym: (workoutId, gymId) => req(`/workouts/${workoutId}/gym`, { method: 'PATCH', body: JSON.stringify({ gymId }) }),
  saveWorkoutNotes: (workoutId, body) => req(`/workouts/${workoutId}/notes`, { method: 'PATCH', body: JSON.stringify(body) }),
  sendJournal: (clientId) => req(`/clients/${clientId}/journal/send`, { method: 'POST', body: '{}' }),
  async downloadJournal(clientId) {
    const res = await fetch(`${BASE}/clients/${clientId}/journal.xlsx`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    // ошибка приходит JSON-ом, как у всех запросов
    if ((res.headers.get('content-type') ?? '').includes('json')) {
      const body = (await res.json().catch(() => ({}))) as { error?: { code?: string } };
      throw new Error(body.error?.code ?? `HTTP_${res.status}`);
    }
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const cd = res.headers.get('content-disposition') ?? '';
    const star = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1];
    return { blob: await res.blob(), fileName: star ? decodeURIComponent(star) : 'Журнал тренировок.xlsx' };
  },
  getCoachChat: (clientId) => req(`/clients/${clientId}/coach-chat`),
  askCoach: (clientId, text) => req(`/clients/${clientId}/coach-chat`, { method: 'POST', body: JSON.stringify({ text }) }),
  async clearCoachChat(clientId) {
    await req(`/clients/${clientId}/coach-chat`, { method: 'DELETE' });
  },
  getNotes: (clientId) => req(`/clients/${clientId}/notes`),
  addNote: (clientId, text, opts) => req(`/clients/${clientId}/notes`, { method: 'POST', body: JSON.stringify({ text, toClient: opts?.toClient }) }),
  updateNote: (noteId, text) => req(`/notes/${noteId}`, { method: 'PATCH', body: JSON.stringify({ text }) }),
  deleteNote: async (noteId) => { await req(`/notes/${noteId}`, { method: 'DELETE' }); },
  sendProgram: (clientId) => req(`/clients/${clientId}/program/send`, { method: 'POST' }),

  getProgram: (clientId) => req(`/clients/${clientId}/program`),
  createProgram: (clientId, templateKey) =>
    req(`/clients/${clientId}/program`, { method: 'POST', body: JSON.stringify({ templateKey }) }),
  draftProgram: (clientId, r) =>
    req(`/clients/${clientId}/program/ai`, { method: 'POST', body: JSON.stringify(r) }),
  saveProgram: (clientId, draft) =>
    req(`/clients/${clientId}/program`, { method: 'PUT', body: JSON.stringify(draft) }),
  bookProgramDraft: (clientId, key, baselines) =>
    req(`/clients/${clientId}/program/book`, { method: 'POST', body: JSON.stringify({ key, ...(baselines ? { baselines } : {}) }) }),
  importParse: (clientId, text) => req(`/clients/${clientId}/import/parse`, { method: 'POST', body: JSON.stringify({ text }) }),
  importParseImage: (clientId, image) => uploadImportImage(clientId, image),
  importProgram: (clientId, body) => req(`/clients/${clientId}/import/program`, { method: 'POST', body: JSON.stringify(body) }),
  importHistory: (clientId, body) => req(`/clients/${clientId}/import/history`, { method: 'POST', body: JSON.stringify(body) }),
  getStrengthIndex: (clientId) => req(`/clients/${clientId}/strength-index`),
  getWeeklyReports: (clientId) => req(`/clients/${clientId}/weekly-reports`),
  submitWeeklyReport: (clientId, body) => req(`/clients/${clientId}/weekly-reports`, { method: 'POST', body: JSON.stringify(body) }),
  getCoachWeeklyReports: () => req('/coach/weekly-reports'),
  getWeeklyReportStats: (clientId, reportId) => req(`/clients/${clientId}/weekly-reports/${reportId}/stats`),
  draftWeeklyReply: (clientId, reportId) => req(`/clients/${clientId}/weekly-reports/${reportId}/draft`, { method: 'POST', body: '{}' }),
  replyWeeklyReport: (clientId, reportId, text) => req(`/clients/${clientId}/weekly-reports/${reportId}/reply`, { method: 'POST', body: JSON.stringify({ text }) }),
  getBot: () => req('/me/bot'),
  getBotPublic: () => req('/telegram/bot'),
  getStrength: (clientId) => req(`/clients/${clientId}/strength`),
  setStrength: (clientId, input) =>
    req(`/clients/${clientId}/strength`, { method: 'PUT', body: JSON.stringify(input) }),
  updateProgram: (clientId, weeks) =>
    req(`/clients/${clientId}/program`, { method: 'PATCH', body: JSON.stringify({ weeks }) }),
  deleteProgram: async (clientId) => { await req(`/clients/${clientId}/program`, { method: 'DELETE' }); },
  listProgramTemplates: () => req('/program-templates'),
  saveProgramTemplate: (clientId, title) => req(`/clients/${clientId}/program/save-template`, { method: 'POST', body: JSON.stringify({ title }) }),
  programFromTemplate: (clientId, templateId) => req(`/clients/${clientId}/program/from-template`, { method: 'POST', body: JSON.stringify({ templateId }) }),
  copyProgramTo: (clientId, targetClientId) => req(`/clients/${clientId}/program/copy-to`, { method: 'POST', body: JSON.stringify({ clientId: targetClientId }) }),
  deleteProgramTemplate: async (id) => { await req(`/program-templates/${id}`, { method: 'DELETE' }); },
  scheduleProgram: (clientId, input) =>
    req(`/clients/${clientId}/program/schedule`, { method: 'PUT', body: JSON.stringify(input) }),
  unscheduleProgram: (clientId) => req(`/clients/${clientId}/program/schedule`, { method: 'DELETE' }),
  getAvailability: () => req('/me/availability'),
  setAvailability: (av) => req('/me/availability', { method: 'PUT', body: JSON.stringify(av) }),
  getBookingSlots: () => req('/me/booking-slots'),
  book: (date, time) => req('/me/bookings', { method: 'POST', body: JSON.stringify({ date, time }) }),
  cancelBooking: async (id) => { await req(`/me/bookings/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  getProgramAlternatives: (clientId, exerciseId, week, day) =>
    req(`/clients/${clientId}/program/alternatives?exerciseId=${encodeURIComponent(exerciseId)}&week=${week}&day=${day}`),
  getWorkoutAlternatives: (clientId, exerciseId, opts) => {
    const q = new URLSearchParams({ exerciseId, exclude: opts.exclude.join(','), reps: String(opts.reps) });
    if (opts.weightKg) q.set('weightKg', String(opts.weightKg));
    return req(`/clients/${clientId}/workout-alternatives?${q.toString()}`);
  },
  getSwapWeight: (clientId, opts) => {
    const q = new URLSearchParams({ to: opts.to, reps: String(opts.reps) });
    if (opts.from) q.set('from', opts.from);
    if (opts.weightKg) q.set('weightKg', String(opts.weightKg));
    return req(`/clients/${clientId}/swap-weight?${q.toString()}`);
  },
  swapProgramExercise: (clientId, body) =>
    req(`/clients/${clientId}/program/swap`, { method: 'POST', body: JSON.stringify(body) }),
  addProgramExercise: (clientId, body) =>
    req(`/clients/${clientId}/program/add-exercise`, { method: 'POST', body: JSON.stringify(body) }),

  getAchievements: (clientId) => req(`/clients/${clientId}/achievements`),
  getGamification: (clientId) => req(`/clients/${clientId}/gamification`),
  getWeeklyDigest: () => req('/analytics/weekly'),

  getCoachAnalytics: () => req('/analytics/coach'),
  nudgeClient: (clientId, text) => req(`/clients/${clientId}/nudge`, { method: 'POST', body: JSON.stringify({ text }) }),
  getCoachFeed: () => req('/coach/feed'),
  setPause: (clientId, reason, days) => req(`/clients/${clientId}/pause`, { method: 'PUT', body: JSON.stringify({ reason, days }) }),
  endPause: async (clientId) => { await req(`/clients/${clientId}/pause`, { method: 'DELETE' }); },
  reactToWorkout: (workoutId, reaction) => req(`/workouts/${workoutId}/react`, { method: 'POST', body: JSON.stringify({ reaction }) }),
  commentOnWorkout: (workoutId, text) => req(`/workouts/${workoutId}/comment`, { method: 'POST', body: JSON.stringify({ text }) }),
};
