import type { Api } from './types.js';
import { mockApi } from './mock.js';
import { liveApi } from './live.js';

/** Switch backend with VITE_API_MODE=live|mock (default mock for zero-friction demo). */
const mode = (import.meta.env.VITE_API_MODE as string) === 'live' ? 'live' : 'mock';

export const api: Api = mode === 'live' ? liveApi : mockApi;
export type { Api };
