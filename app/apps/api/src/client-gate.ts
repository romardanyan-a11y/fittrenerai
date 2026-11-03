import type { FastifyInstance, FastifyRequest } from 'fastify';

/**
 * Клиент видит только СВОИ данные.
 *
 * Все ручки /clients/:id/* проверяют только тенант. Клиент состоит в тенанте своего тренера:
 * подставив чужой id, он прочитал бы замеры, фото, заметки и прогресс других клиентов этого
 * же тренера. Тенант защищает от чужих тренеров, но не от соседа по залу.
 *
 * Заслон один на все маршруты, а не проверка в каждом обработчике: их больше сотни, и забыть в
 * одном — вопрос времени. Новые маршруты закрыты автоматически.
 *
 * Смотрим на шаблон маршрута и params.id, а не на адрес (аудит 03.11.2026): маршрутизатор сам
 * раскодирует путь, и «/%63lients/сосед/…» попадал в ту же ручку, а проверка адреса его не узнавала.
 * Шаблон и params — ровно то, что получит обработчик, поэтому расхождения быть не может.
 *
 * Тренеров (owner/coach) хук не трогает: у них доступ ко всем клиентам тенанта законный, и лишнего
 * запроса в базу на каждый вызов не появляется.
 */
export interface GateSession { userId: string; tenantId: string; role: string }

export interface ClientGateDeps {
  session(req: FastifyRequest): Promise<GateSession | null>;
  ownClientId(c: GateSession): Promise<string | null>;
}

const forbidden = (message: string) => ({ data: null, error: { code: 'FORBIDDEN', message } });

export function installClientGate(app: FastifyInstance, deps: ClientGateDeps) {
  app.addHook('preHandler', async (req, reply) => {
    const route = req.routeOptions.url;
    if (route !== '/clients' && !route?.startsWith('/clients/')) return;
    const c = await deps.session(req);
    if (!c || c.role !== 'client') return;

    // список тенанта, рассылка, новая карточка — это хозяйство тренера; клиенту туда незачем
    if (!route.startsWith('/clients/:id')) return reply.code(403).send(forbidden('нет доступа к списку клиентов'));
    const own = await deps.ownClientId(c);
    if (!own || own !== (req.params as { id?: string }).id) {
      return reply.code(403).send(forbidden('нет доступа к данным другого клиента'));
    }
  });
}
