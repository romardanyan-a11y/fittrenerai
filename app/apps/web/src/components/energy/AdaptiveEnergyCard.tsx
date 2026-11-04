import { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { adaptiveEnergy, pluralRu } from '@fit/domain';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { haptics } from '../../platform/telegram.js';
import { useApp } from '../../store/app.js';
import { Icon } from '../Icon.js';
import { Button, Card, LoadError, Skeleton } from '../ui.js';
import { fmtKcal, rescaleMacros, signed, toFormal, useInsights, weighInsOf, type MacroTargets } from './insights.js';

const titleStyle = { fontWeight: 650, fontSize: 16, lineHeight: 1.25 } as const;
const textStyle = { fontSize: 14, color: 'var(--text-dim)', lineHeight: 1.45, marginTop: 4 } as const;

const GOAL_WORDS = { lose: 'Чтобы снижать вес', gain: 'Чтобы набирать', keep: 'Чтобы держать вес' } as const;

/**
 * «Твой расход около N ккал»: сколько человек тратит на самом деле по его записям еды и веса.
 * Норма меняется только по кнопке и только после окна «было и стало». У клиента тренера
 * кнопки нет: нормы задаёт тренер, сервер другого не пропустит.
 */
export function AdaptiveEnergyCard({ clientId, target, forClient, canSet, coachSet, style }: {
  clientId: string;
  target: MacroTargets;
  forClient: boolean;
  /** может менять норму: тренер и занимающийся сам */
  canSet: boolean;
  /** норму уже поставил тренер */
  coachSet: boolean;
  style?: React.CSSProperties;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const insights = useInsights(clientId);
  const measurements = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId) });
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);

  const data = insights.data;
  const list = measurements.data;
  const energy = useMemo(() => (
    data && list ? adaptiveEnergy({ days: data.foodDays, weights: weighInsOf(list), goal: data.goal, today: data.today }) : null
  ), [data, list]);

  const wrap = { marginTop: 12, ...style };
  if (insights.isError || measurements.isError) {
    return (
      <Card style={wrap}>
        <LoadError compact what="расчёт расхода" error={insights.error ?? measurements.error} onRetry={() => { void insights.refetch(); void measurements.refetch(); }} />
      </Card>
    );
  }
  if (!energy || !data) return <Skeleton height={110} radius={22} style={wrap} />;

  if (!energy.ready) {
    const { foodDays, weighIns, spanDays } = energy.missing;
    // цифры не сошлись: считать нечего, а записей хватает — важнее объяснить почему
    const blocked = foodDays === 0 && weighIns === 0 && spanDays === 0;
    return (
      <Card style={wrap}>
        <div style={titleStyle}>{forClient ? 'Твой настоящий расход' : 'Настоящий расход клиента'}</div>
        {energy.note || blocked ? (
          <div style={textStyle}>{note(energy.note ?? 'Пока не получается посчитать: записи еды и вес расходятся.', forClient)}</div>
        ) : (
          <>
            <div style={textStyle}>
              {forClient
                ? 'Посчитаю по твоим записям еды и веса, сколько ты тратишь на самом деле.'
                : 'Посчитаем по записям еды и веса, сколько клиент тратит на самом деле.'}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
              <Need done={foodDays === 0} icon="apple" text={foodDays === 0 ? 'Дней с едой хватает' : `Ещё ${pluralRu(foodDays, 'день', 'дня', 'дней')} с едой`} />
              <Need
                done={weighIns === 0 && spanDays === 0}
                icon="scale"
                text={weighIns === 0 && spanDays === 0
                  ? 'Взвешиваний хватает'
                  : weighIns <= 1 && spanDays > 0
                    ? `Ещё одно взвешивание через ${pluralRu(spanDays, 'день', 'дня', 'дней')}`
                    : `Ещё ${pluralRu(weighIns, 'взвешивание', 'взвешивания', 'взвешиваний')}`}
              />
            </div>
          </>
        )}
      </Card>
    );
  }

  const suggested = energy.suggestedKcal!;
  const same = Math.abs(suggested - target.kcal) < 50;
  const next = rescaleMacros(target, suggested);
  // сервер принимает 800–6000 ккал: дальше расчёту верить нельзя, кнопку не показываем
  const allowed = canSet && !same && suggested >= 800 && suggested <= 6000;

  async function accept() {
    if (lock.current) return;
    lock.current = true;
    try {
      const yes = await confirm({
        title: forClient ? 'Поменять норму?' : 'Поменять норму клиенту?',
        message: `Было ${fmtKcal(target.kcal)} ккал, станет ${fmtKcal(next.kcal)} ккал. Белки ${next.protein} г, жиры ${next.fat} г, углеводы ${next.carbs} г.`,
        confirmLabel: 'Поменять',
        cancelLabel: 'Оставить',
        danger: false,
      });
      if (!yes) return;
      setSaving(true);
      await api.setNutritionTargets(clientId, next);
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      haptics.success();
      toast(`Норма теперь ${fmtKcal(next.kcal)} ккал`);
    } catch (e) {
      toast(errorText(e, 'Не удалось поменять норму'));
    } finally {
      setSaving(false);
      lock.current = false;
    }
  }

  return (
    <Card style={wrap}>
      <div style={titleStyle}>{forClient ? 'Твой расход' : 'Расход клиента'} около {fmtKcal(energy.tdeeKcal!)} ккал</div>
      <div style={textStyle}>
        {energy.weeklyChangeKg != null && <>Вес меняется на {signed(energy.weeklyChangeKg)} кг в неделю. </>}
        {energy.confidence === 'medium' && 'Пока примерно: ещё неделя записей, и будет точнее.'}
      </div>
      {energy.note && <div style={textStyle}>{note(energy.note, forClient)}</div>}
      <div style={{ marginTop: 10, padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)', fontSize: 14, lineHeight: 1.4 }}>
        <span style={{ color: 'var(--text-dim)' }}>{GOAL_WORDS[data.goal]}: </span>
        <b className="mono" style={{ fontWeight: 650 }}>{fmtKcal(suggested)} ккал в день</b>
        <div style={{ color: 'var(--text-dim)', marginTop: 2 }}>
          {same ? 'Это и есть нынешняя норма, менять нечего.' : `Сейчас в норме ${fmtKcal(target.kcal)} ккал.`}
        </div>
      </div>
      {allowed && (
        <Button full disabled={saving} onClick={() => void accept()} style={{ marginTop: 10 }}>
          {saving ? 'Меняю…' : `Поставить ${fmtKcal(suggested)} ккал`}
        </Button>
      )}
      {!same && !canSet && (
        <div style={{ ...textStyle, marginTop: 8 }}>
          {coachSet ? 'Эту норму поставил тренер. Покажи ему расчёт: поменять её может только тренер.' : 'Норма посчитана по твоей анкете. Покажи расчёт тренеру: поменять её может только он.'}
        </div>
      )}
    </Card>
  );
}

const note = (text: string, forClient: boolean) => (forClient ? text : toFormal(text));

function Need({ done, icon, text }: { done: boolean; icon: 'apple' | 'scale'; text: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 36, fontSize: 14, fontWeight: 600, color: done ? 'var(--text-mute)' : 'var(--text)' }}>
      <span style={{ width: 32, height: 32, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: done ? 'var(--c-green)' : 'var(--surface-2)', color: done ? '#fff' : 'var(--text-dim)' }}>
        <Icon name={done ? 'check' : icon} size={16} />
      </span>
      {text}
    </div>
  );
}
