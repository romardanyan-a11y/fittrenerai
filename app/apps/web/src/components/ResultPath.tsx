import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { haptics } from '../platform/telegram.js';
import { Icon } from './Icon.js';

/**
 * «Путь к результату» — сколько тренировок до того, как результат станет видно
 * (владелец 15.10.2026, по образцу hh.ru: «Откликнитесь ещё 9 раз — по статистике для
 * приглашения нужно ~10 откликов»). Человек бросает, когда «ничего не меняется», —
 * а меняется, просто не сразу. Карточка называет ближайший рубеж числом и обещает
 * только то, что подтверждают исследования:
 *
 *  - 6 тренировок (~2 недели при 3 в неделю): сила в базовых растёт заметно — сначала
 *    за счёт того, что нервная система учится работать с весом (Moritani, deVries 1979).
 *  - 12 тренировок (~4 недели): в «Прогрессе» видна линия роста силы за месяц; рост
 *    мышц уже можно измерить приборами (DeFreitas 2011 — с 3–4-й недели).
 *  - 24 тренировки (~8 недель): изменения в теле обычно видно на фото — тут и нужно
 *    фото «до». Дальше карточки нет: результат уже виден в «Прогрессе».
 */
const STAGES = [
  { at: 6, text: 'Обычно к 6-й тренировке веса в базовых упражнениях заметно растут.' },
  { at: 12, text: 'К 12-й тренировке в «Прогрессе» видна линия роста силы за месяц.' },
  { at: 24, text: 'Примерно через 24 тренировки — 8 недель — изменения обычно видно на фото.' },
] as const;

const times = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'раз' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'раза' : 'раз');

export function ResultPathCard({ clientId, workouts, style }: { clientId: string; workouts: number; style?: React.CSSProperties }) {
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const { data: photos } = useQuery({ queryKey: ['photos', clientId], queryFn: () => api.getProgressPhotos(clientId) });
  const i = STAGES.findIndex((s) => workouts < s.at);
  if (workouts < 1 || i < 0) return null;
  const stage = STAGES[i]!;
  const from = i === 0 ? 0 : STAGES[i - 1]!.at;
  const left = stage.at - workouts;
  const pct = Math.max(6, Math.round(((workouts - from) / (stage.at - from)) * 100));
  // фото «до» — пока его нет: без него через 8 недель не с чем сравнить
  const noPhoto = photos !== undefined && photos.length === 0;

  return (
    <section className="hc-card result-path" style={style}>
      <button
        type="button"
        className="result-path-main"
        onClick={() => { haptics.selection(); go('/me/progress', 'tab'); }}
        aria-label={`Потренируйся ещё ${left} ${times(left)}. ${stage.text} Открыть прогресс`}
      >
        <span className="result-path-title">
          Потренируйся ещё <b>{left} {times(left)}</b>
          <Icon name="dumbbell" size={17} strokeWidth={2.2} />
        </span>
        <Icon name="chevron" size={18} color="var(--text-mute)" />
      </button>
      <p className="result-path-text">{stage.text}</p>
      <div className="result-path-bar" role="progressbar" aria-valuemin={from} aria-valuemax={stage.at} aria-valuenow={workouts} aria-label={`${workouts} из ${stage.at} тренировок`}>
        <i style={{ width: `${pct}%` }} />
      </div>
      <div className="result-path-foot">
        <span>{workouts} из {stage.at}</span>
        {noPhoto && (
          <button type="button" className="result-path-photo" onClick={() => { haptics.selection(); show('photos', { clientId }); }}>
            <Icon name="camera" size={15} />
            Фото «до» — будет с чем сравнить
          </button>
        )}
      </div>
    </section>
  );
}

/** То же, но число тренировок берёт сам — для «Прогресса» (с главной карточка ушла 19.10.2026). */
export function ResultPathAuto({ clientId }: { clientId: string }) {
  const { data: momentum } = useQuery({ queryKey: ['momentum', clientId], queryFn: () => api.getMomentum(clientId) });
  if (!momentum) return null;
  return <ResultPathCard clientId={clientId} workouts={(momentum.history ?? []).reduce((n, h) => n + h.count, 0)} />;
}
