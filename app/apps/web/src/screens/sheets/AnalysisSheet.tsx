import { useQuery } from '@tanstack/react-query';
import type { AnalyzeWorkoutRequest, WorkoutAnalysis } from '@fit/shared';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { Sheet, Skeleton, EmptyState, Button } from '../../components/ui.js';
import { Icon, type IconName } from '../../components/Icon.js';
import { copyText } from '../../lib/clipboard.js';

/**
 * Разбор тренировки.
 *
 * Зачем внутри приложения, если можно скопировать таблицу в чат с ИИ: у чата нет
 * истории по упражнениям, ограничений клиента и недельного перекоса — а вывод
 * держится именно на них. Здесь этот контекст добирается сам.
 *
 * Источник подписан внизу без прикрас. Разбор по правилам — не «ухудшенная
 * версия», а честная арифметика по числам тренировки; выдавать её за ответ
 * модели было бы обманом, а прятать — потерей полезного.
 */
const TREND: Record<string, { icon: IconName; color: string }> = {
  up: { icon: 'up', color: 'var(--ready)' },
  down: { icon: 'down', color: 'var(--fatigued)' },
  flat: { icon: 'chevron', color: 'var(--text-dim)' },
  new: { icon: 'sparkles', color: 'var(--text-mute)' },
};

export function AnalysisSheet() {
  const { ctx, close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const clientId = (ctx.clientId as string) ?? '';
  const snapshot = ctx.snapshot as AnalyzeWorkoutRequest | undefined;

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['workout-analysis', clientId, JSON.stringify(snapshot)],
    queryFn: () => api.analyzeWorkout(clientId, snapshot!),
    enabled: !!clientId && !!snapshot,
    // разбор считается по снимку, который уже не изменится — перезапрашивать нечего
    staleTime: Infinity,
    retry: false,
  });

  return (
    <Sheet open onClose={close} title="Разбор тренировки">
      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton height={54} radius={14} />
          <Skeleton height={120} radius={14} />
          <Skeleton height={90} radius={14} />
        </div>
      )}

      {isError && (
        <EmptyState
          icon="warning"
          title="Разбор не получился"
          description="Не удалось получить ответ. Проверьте связь и попробуйте ещё раз."
          action={<Button onClick={() => void refetch()}>Повторить</Button>}
        />
      )}

      {data && <AnalysisBody a={data} onCopy={() => copyText(asText(data), toast, 'Разбор')} />}
    </Sheet>
  );
}

function AnalysisBody({ a, onCopy }: { a: WorkoutAnalysis; onCopy: () => void }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-4)' }}>
      <div style={{ fontSize: 'var(--t-lg)', fontWeight: 700, lineHeight: 1.3, letterSpacing: 'var(--tr-snug)' }}>
        {a.headline}
      </div>

      {a.progress.length > 0 && (
        <Block title="По упражнениям">
          {a.progress.map((p) => {
            const t = TREND[p.trend] ?? TREND.flat!;
            return (
              <div key={p.exercise} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 0' }}>
                <span style={{ color: t.color, marginTop: 1, flexShrink: 0 }}>
                  <Icon name={t.icon} size={15} strokeWidth={2.2} />
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--t-md)', fontWeight: 700 }}>{p.exercise}</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>{p.comment}</div>
                </div>
              </div>
            );
          })}
        </Block>
      )}

      {a.nextSession.length > 0 && (
        <Block title="На следующую тренировку">
          <Lines items={a.nextSession} icon="target" color="var(--volt-text)" />
        </Block>
      )}

      {a.observations.length > 0 && (
        <Block title="Что видно из чисел">
          <Lines items={a.observations} icon="chart" color="var(--text-dim)" />
        </Block>
      )}

      {a.watch.length > 0 && (
        <Block title="На что обратить внимание">
          <Lines items={a.watch} icon="warning" color="var(--fatigued)" />
        </Block>
      )}

      <Button variant="surface" full onClick={onCopy}>
        <Icon name="note" size={15} strokeWidth={2} />
        Скопировать разбор
      </Button>

      {/* Источник — не мелкий шрифт ради приличия: тренер должен понимать,
          читает он ответ модели или арифметику по своим же числам. */}
      <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.4 }}>
        {a.source === 'ai'
          ? 'Формулировки — ИИ, числа и тренды посчитаны приложением по вашей истории.'
          : 'Посчитано приложением по вашей истории, без ИИ. Разбор моделью — на тарифе Pro.'}
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div
        style={{
          fontSize: 'var(--t-xs)', fontWeight: 700, letterSpacing: '0.06em',
          textTransform: 'uppercase', color: 'var(--text-mute)', marginBottom: 4,
        }}
      >
        {title}
      </div>
      <div
        style={{
          background: 'var(--surface)', border: '1px solid var(--line)',
          borderRadius: 'var(--r-lg)', padding: '4px var(--s-3)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

function Lines({ items, icon, color }: { items: string[]; icon: IconName; color: string }) {
  return (
    <>
      {items.map((text, i) => (
        <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '7px 0' }}>
          <span style={{ color, marginTop: 2, flexShrink: 0 }}>
            <Icon name={icon} size={14} strokeWidth={2} />
          </span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', lineHeight: 1.45 }}>{text}</span>
        </div>
      ))}
    </>
  );
}

/** Разбор текстом — чтобы переслать клиенту или доспросить в своём чате с ИИ. */
function asText(a: WorkoutAnalysis): string {
  const part = (title: string, items: string[]) => (items.length ? [`${title}:`, ...items.map((s) => `— ${s}`), ''] : []);
  return [
    a.headline,
    '',
    ...part('По упражнениям', a.progress.map((p) => `${p.exercise}: ${p.comment}`)),
    ...part('На следующую тренировку', a.nextSession),
    ...part('Что видно из чисел', a.observations),
    ...part('На что обратить внимание', a.watch),
    a.source === 'ai' ? 'Формулировки — ИИ, числа посчитаны приложением.' : 'Посчитано приложением, без ИИ.',
  ].join('\n').trim();
}
