import { useQuery } from '@tanstack/react-query';
import { loadCorridor, pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { Icon } from './Icon.js';

/**
 * «Коридор нагрузки» (референс — Activity Path у Gentler Streak; владелец 09.10.2026): подходы
 * по неделям линией тушью, обычная нагрузка — зелёным коридором. Одна картинка вместо цифр:
 * ровно, перебор или недобор. Точка недели, о которой говорим, — цветом вывода: в коридоре —
 * зелёный («сделано»), выше — тон «устал», ниже — синий («отдых»). Идущая неделя — пунктиром.
 */
export function LoadCorridorCard({ clientId, forClient }: { clientId: string; forClient: boolean }) {
  const { data } = useQuery({ queryKey: ['load-weeks', clientId], queryFn: () => api.getLoadWeeks(clientId), staleTime: 5 * 60_000 });
  if (!data) return null;
  const r = loadCorridor(data.weeks);
  if (r.verdict === 'none') return null;
  const ws = r.weeks;
  const w = 320;
  const h = 128;
  const padX = 10;
  const top = 12;
  const bottom = 24;
  const max = Math.max(1, ...ws.map((x) => Math.max(x.sets, x.high ?? 0))) * 1.08;
  const x = (i: number) => padX + (i / (ws.length - 1)) * (w - padX * 2);
  const y = (v: number) => top + (1 - v / max) * (h - top - bottom);
  const band = ws.map((wk, i) => ({ i, wk })).filter(({ wk }) => wk.low != null && wk.high != null);
  const bandPath = band.length > 1
    ? `M${band.map(({ i, wk }) => `${x(i).toFixed(1)},${y(wk.high!).toFixed(1)}`).join(' L')} L${[...band].reverse().map(({ i, wk }) => `${x(i).toFixed(1)},${y(wk.low!).toFixed(1)}`).join(' L')} Z`
    : null;
  const solid = ws.slice(0, -1).map((wk, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(wk.sets).toFixed(1)}`).join(' ');
  const lastI = ws.length - 1;
  const focusI = r.week ? ws.findIndex((wk) => wk.start === r.week!.start) : -1;
  const tone = r.verdict === 'above' ? 'var(--fatigued)' : r.verdict === 'below' ? 'var(--plate-blue)' : 'var(--plate-green)';
  const pct = Math.abs(r.pct ?? 0);
  const curWeek = r.week?.start === ws[lastI]?.start;
  const when = curWeek ? 'На этой неделе' : 'На прошлой неделе';
  const text = r.verdict === 'above'
    ? { head: `${when} — выше обычного на ${pct}%`, sub: forClient ? 'Много сразу — следи за сном и восстановлением, следующую можно полегче.' : 'Резкий рост объёма — проверьте восстановление, следующую неделю легче.' }
    : r.verdict === 'below'
      ? { head: `${when} — ниже обычного на ${pct}%`, sub: forClient ? 'Нагрузка просела — можно добавить тренировку или подходы.' : 'Объём просел — можно добавить тренировку или подходы.' }
      : r.verdict === 'in'
        ? { head: `${when} — в коридоре`, sub: forClient ? 'Нагрузка ровная — так и растут без травм.' : 'Ровная нагрузка — так клиент растёт без травм.' }
        : { head: 'Коридор строится', sub: 'Появится после пары недель тренировок — станет видно, где обычная нагрузка.' };
  const fmtDay = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
  return (
    <section className="lc-card" aria-label="Коридор нагрузки">
      <div className="lc-head">
        <span className="lc-kicker"><Icon name="bars" size={14} /> Нагрузка по неделям</span>
        {r.week && <span className="lc-sets">{pluralRu(r.week.sets, 'подход', 'подхода', 'подходов')}</span>}
      </div>
      <h3 className="lc-title">
        <i className="lc-dot" style={{ background: tone }} aria-hidden />
        {text.head}
      </h3>
      <p className="lc-sub">{text.sub}</p>
      <svg className="lc-chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`Подходы по неделям: ${ws.map((wk) => wk.sets).join(', ')}`}>
        {bandPath && <path d={bandPath} className="lc-band" />}
        <path d={solid} className="lc-line" pathLength={1} />
        {/* идущая неделя — пунктиром: ещё не закрыта */}
        <path d={`M${x(lastI - 1).toFixed(1)},${y(ws[lastI - 1]!.sets).toFixed(1)} L${x(lastI).toFixed(1)},${y(ws[lastI]!.sets).toFixed(1)}`} className="lc-line now" />
        {ws.map((wk, i) => (
          <circle key={wk.start} cx={x(i)} cy={y(wk.sets)} r={i === focusI ? 5.5 : 2.6} className={i === focusI ? 'lc-pt focus' : 'lc-pt'} style={i === focusI ? { fill: tone } : undefined} />
        ))}
        <text x={x(0)} y={h - 6} className="lc-tick">{fmtDay(ws[0]!.start)}</text>
        <text x={x(lastI)} y={h - 6} className="lc-tick" textAnchor="end">эта неделя</text>
      </svg>
      <div className="lc-legend" aria-hidden>
        <span><i className="lc-legend-band" /> обычная нагрузка</span>
        <span><i className="lc-legend-line" /> подходы за неделю</span>
      </div>
    </section>
  );
}
