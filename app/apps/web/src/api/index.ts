import type { Api } from './types.js';
// @api-base — живой или демо-API по VITE_API_MODE (alias в vite.config.ts): демо-код
// весит ~120 КБ, и в рабочей сборке ему нечего делать в основном куске.
import { baseApi } from '@api-base';

const mode = (import.meta.env.VITE_API_MODE as string) === 'live' ? 'live' : 'mock';

/**
 * Превью «Глазами клиента» у тренера в рабочем приложении. У тренерского аккаунта нет
 * своей клиентской карточки — клиентские экраны были бы пустыми, а превью ради того и
 * нужно, чтобы увидеть привычки, прогресс, чат. На время превью запросы идут в демо-данные
 * (клиентка Анна): всё в памяти, в настоящую базу ничего не пишется. Демо-код грузится
 * отдельным куском по нажатию кнопки.
 */
let demo: Api | null = null;
export async function setDemoPreview(on: boolean): Promise<void> {
  if (mode !== 'live') return; // демо-сборка и так на демо-данных
  demo = on ? (await import('./mock.js')).mockApi : null;
}

export const api: Api = new Proxy(baseApi, { get: (target, key) => Reflect.get(demo ?? target, key) });
export type { Api };
