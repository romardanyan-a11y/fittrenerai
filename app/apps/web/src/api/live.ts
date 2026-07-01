import type { Api } from './types.js';
import type { ApiEnvelope } from '@fit/shared';
import { getInitData } from '../platform/telegram.js';

const BASE = (import.meta.env.VITE_API_URL as string) || 'http://localhost:8787';
let token = '';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const body = (await res.json()) as ApiEnvelope<T>;
  if (body.error) throw new Error(body.error.code);
  return body.data as T;
}

/** REST client against the Fastify backend. Same contract as the mock. */
export const liveApi: Api = {
  mode: 'live',
  aiLive: true,

  async authenticate() {
    const s = await req<import('@fit/shared').Session>('/auth/telegram', {
      method: 'POST',
      body: JSON.stringify({ initData: getInitData() }),
    });
    token = s.sessionToken;
    return s;
  },

  listClients: (search) => req(`/clients${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  getClient: (id) => req(`/clients/${id}`),
  createClient: (input) => req('/clients', { method: 'POST', body: JSON.stringify(input) }),
  updateClient: (id, patch) => req(`/clients/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  getConstraints: (id) => req(`/clients/${id}/constraints`),
  getReadiness: (id) => req(`/clients/${id}/readiness`),
  getRecentWorkouts: (id) => req(`/clients/${id}/workouts?recent=1`),

  searchExercises: (q, category) => {
    const p = new URLSearchParams();
    if (q) p.set('q', q);
    if (category) p.set('category', category);
    return req(`/exercises/search?${p.toString()}`);
  },
  getExerciseHistory: (exerciseId, clientId) =>
    req(`/exercises/${exerciseId}/history?clientId=${clientId}`),

  startWorkout: (clientId) => req(`/clients/${clientId}/workouts`, { method: 'POST', body: JSON.stringify({ start: true }) }),
  getWorkout: (id) => req(`/workouts/${id}`),
  addExerciseToWorkout: (workoutId, exerciseId) =>
    req(`/workouts/${workoutId}/exercises`, { method: 'POST', body: JSON.stringify({ exerciseId }) }),
  saveWorkout: (w) => req(`/workouts/${w.id}`, { method: 'PATCH', body: JSON.stringify(w) }),
  completeWorkout: (id) => req(`/workouts/${id}/complete`, { method: 'POST' }),

  getMeasurements: (id) => req(`/clients/${id}/measurements`),
  addMeasurement: (id, m) => req(`/clients/${id}/measurements`, { method: 'POST', body: JSON.stringify(m) }),
  getNutrition: (id) => req(`/clients/${id}/nutrition`),
  getProgress: (id) => req(`/clients/${id}/progress`),

  parseWorkoutText: (clientId, text) =>
    req('/ai/parse-workout-text', { method: 'POST', body: JSON.stringify({ clientId, text }) }),
  generateWorkout: (r) => req('/ai/generate-workout', { method: 'POST', body: JSON.stringify(r) }),

  getPlans: () => req('/billing/plans'),
  getSubscription: () => req('/billing/subscription'),
  createCheckout: (planCode) => req('/billing/create-checkout', { method: 'POST', body: JSON.stringify({ planCode }) }),

  getInvite: () => req('/telegram/invite'),
};
