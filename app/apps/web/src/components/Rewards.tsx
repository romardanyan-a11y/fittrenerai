import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Achievement } from '@fit/shared';
import { pluralRu, achievementFamily, tonnageNext } from '@fit/domain';
import { Icon } from './Icon.js';
import { api } from '../api/index.js';
import { Card, SectionTitle, Switch } from './ui.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { MonthRecapCard } from './MonthRecap.js';
import { Medal, LevelPlate, levelPlate, medalTone } from './Medals.js';

/**
 * «Награды» — вкладка «Прогресса»: итоги месяца, уровень, лига недели и достижения.
 * Жили на главной клиента, и главная выходила лентой из 16 карточек, где тренировка дня
 * тонула (разбор Impeccable, 01.10.2026). Здесь они — по запросу, а главная — про сегодня.
 */
/**
 * Ближайшее закрытое достижение — то, до которого меньше всего осталось (по доле
 * пути). Показываем одно: ряд серых значков «ещё не открыто» у новичка был просто
 * стеной недоступного, а одна цель с «ещё 2 тренировки» — повод прийти.
 */
type Locked = Achievement & { progress: { current: number; target: number } };
function nearestLocked(list: Achievement[], count = 3): Locked[] {
  const open = list.filter((a): a is Locked => !a.unlocked && a.progress != null && a.progress.target > 0);
  // sort стабильный: при равной доле (у новичка у всех 0) выигрывает первое по списку — «Первый шаг»
  const sorted = [...open].sort((a, b) => b.progress.current / b.progress.target - a.progress.current / a.progress.target);
  // из семейства — только ближайшая ступень: «ещё 3 до 50» и «ещё 53 до 100» рядом — шум
  const fams = new Set<string>();
  const out: Locked[] = [];
  for (const a of sorted) {
    const f = achievementFamily(a.key);
    if (fams.has(f)) continue;
    fams.add(f);
    out.push(a);
    if (out.length >= count) break;
  }
  return out;
}

/** «ещё 2 тренировки», «ещё 3,5 т», «ещё 1 неделя подряд» — сколько осталось до достижения. */
function achievementLeft(a: Locked): string {
  const left = Math.max(0, a.progress.target - a.progress.current);
  if (a.key === 'first' || /^w\d+$/.test(a.key)) return `ещё ${pluralRu(left, 'тренировка', 'тренировки', 'тренировок')}`;
  if (/^t\d+$/.test(a.key)) return left >= 1000 ? `ещё ${String(Math.round(left / 100) / 10).replace('.', ',')} т` : `ещё ${left} кг`;
  if (a.key.startsWith('streak')) return `ещё ${pluralRu(left, 'неделя', 'недели', 'недель')} подряд`;
  if (/^s\d+$/.test(a.key)) return `ещё ${pluralRu(left, 'подход', 'подхода', 'подходов')}`;
  if (/^pr\d*$/.test(a.key)) return `ещё ${pluralRu(left, 'упражнение', 'упражнения', 'упражнений')} с ростом`;
  if (a.key === 'week4') return `ещё ${pluralRu(left, 'тренировка', 'тренировки', 'тренировок')} за неделю`;
  return `${a.progress.current} из ${a.progress.target}`;
}

export function RewardsSection({ clientId }: { clientId: string }) {
  const { data: game } = useQuery({ queryKey: ['gamification', clientId], queryFn: () => api.getGamification(clientId) });
  const { data: achievements = [] } = useQuery({ queryKey: ['achievements', clientId], queryFn: () => api.getAchievements(clientId) });
  const { data: momentum } = useQuery({ queryKey: ['momentum', clientId], queryFn: () => api.getMomentum(clientId) });
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  // клиент тренера сам решает, видно ли его имя другим в лиге (решение владельца 05.10.2026)
  const isClient = useApp((s) => s.viewRole === 'client');
  async function setLeagueVisible(v: boolean) {
    try {
      await api.updateMyClient({ leagueVisible: v });
      await qc.invalidateQueries({ queryKey: ['gamification', clientId] });
      toast(v ? 'Теперь другие видят твоё имя в лиге' : 'Имя скрыто: в лиге ты «Участник»');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }
  const unlocked = achievements.filter((a) => a.unlocked);
  const upcoming = nearestLocked(achievements);
  const empty = !momentum?.month && !(game && game.xp > 0) && !(game && game.league.length > 1) && !unlocked.length && !upcoming.length;
  if (empty) {
    return (
      <Card style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.5 }}>
        Здесь появятся уровень, лига недели и достижения — после первых тренировок.
      </Card>
    );
  }
  return (
    <>
      {/* первые 7 дней месяца — итоги прошлого (тренировки, тоннаж, рост) */}
      {momentum?.month && <MonthRecapCard clientId={clientId} recap={momentum.month} />}
      {/* «ещё 1,2 т — до веса синего кита»: близкая цель в тоннах (15.10.2026) */}
      {game && game.tonnage > 0 && (() => {
        const t = tonnageNext(game.tonnage);
        if (!t) return null;
        const ton = (kg: number) => String(Math.round(kg / 100) / 10).replace('.', ',');
        const pct = Math.max(4, Math.round((game.tonnage / t.targetKg) * 100));
        return (
          <Card style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span aria-hidden style={{ width: 40, height: 40, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--tint-yellow)', color: 'var(--plate-yellow-text)' }}>
                <Icon name="dumbbell" size={19} strokeWidth={2.2} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 15, lineHeight: 1.3 }}>Ещё {ton(t.leftKg)} т — до веса {t.next}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 2 }}>поднято за всё время — {ton(game.tonnage)} т{t.done ? ` · вес ${t.done} уже позади` : ''}</div>
              </div>
            </div>
            <div style={{ height: 8, borderRadius: 4, background: 'var(--surface-2)', marginTop: 10, overflow: 'hidden' }}>
              <i style={{ display: 'block', height: '100%', width: `${pct}%`, borderRadius: 4, background: 'var(--plate-yellow)' }} />
            </div>
          </Card>
        );
      })()}
      {/* уровень, серия недель и мини-лига — ради возвращаемости, а не ради цифр.
          Уровень — только когда есть опыт: «уровень 1, 0 XP» новичку ни о чём не говорит. */}
      {game && game.xp > 0 && (
        <>
          <SectionTitle>Уровень</SectionTitle>
          {/* уровень — блин: чем выше, тем тяжелее (10 → 15 → 20 → 25 кг), полоса — цветом блина */}
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <LevelPlate level={game.level} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 12.5, fontWeight: 700, color: 'var(--text-mute)' }}>
                  уровень {game.level} · {levelPlate(game.level).name} {levelPlate(game.level).kg} кг
                </div>
                <div style={{ fontWeight: 800, fontSize: 18, marginTop: 2, overflowWrap: 'break-word' }}>{game.title}</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginTop: 2 }}>
                  {/* очки, а не XP: аббревиатура из игр ничего не говорит тому, кто пришёл тренироваться */}
                  {game.xpToNext != null ? `до следующего — ${pluralRu(game.xpToNext, 'очко', 'очка', 'очков')}` : 'максимальный уровень'}
                </div>
              </div>
            </div>
            {game.xpForLevel != null && (
              <div className="ach-bar" style={{ marginTop: 12 }} aria-label={`${game.xpInLevel} из ${game.xpForLevel} очков уровня`}>
                <i style={{ width: `${Math.min(100, Math.round((game.xpInLevel / Math.max(1, game.xpForLevel)) * 100))}%`, background: levelPlate(game.level).bg }} />
              </div>
            )}
          </Card>
        </>
      )}

      {game && game.league.length > 1 && (
        <>
          <SectionTitle icon="trophy">
            Лига недели
            {game.myPlace ? <span style={{ fontWeight: 400, textTransform: 'none' }}> · твоё место {game.myPlace}</span> : null}
          </SectionTitle>
          <Card style={{ padding: 10 }}>
            {game.league.slice(0, 5).map((row) => (
              <div
                key={row.clientId}
                style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '7px 4px',
                  borderRadius: 10, background: row.isMe ? 'var(--volt-soft)' : 'transparent',
                }}
              >
                <span
                  className="mono"
                  style={{ width: 20, textAlign: 'center', fontWeight: 800, fontSize: 13, color: row.place <= 3 ? 'var(--text)' : 'var(--text-mute)' }}
                >
                  {row.place}
                </span>
                <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: row.isMe ? 800 : 600 }}>
                  {/* клиенту сервер чужих имён не отдаёт: кто ещё ходит к тренеру — не его дело */}
                  {row.isMe ? 'Ты' : row.name ?? 'Участник'}
                </span>
                <span className="mono" style={{ fontSize: 12, color: 'var(--text-mute)' }}>
                  {row.tonnage >= 1000 ? `${(row.tonnage / 1000).toFixed(1).replace('.', ',')} т` : `${row.tonnage} кг`}
                </span>
              </div>
            ))}
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6, textAlign: 'center' }}>
              по поднятому весу за эту неделю · обновляется после тренировки
            </div>
            {/* имя видно другим клиентам тренера, только если включить самому: согласие — его */}
            {isClient && (
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, padding: '10px 4px 2px', borderTop: '1px solid var(--line-2)' }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Показывать моё имя</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.35 }}>
                    другие клиенты тренера увидят его в лиге; выключено — ты «Участник»
                  </div>
                </div>
                <Switch stretch on={!!game.meVisible} onChange={(v) => void setLeagueVisible(v)} label="Показывать моё имя в лиге" />
              </div>
            )}
          </Card>
        </>
      )}

      {/* Достижения: открытые — цветными медалями сеткой; из закрытых — до трёх ближайших
          ступеней разных семейств, с тем, сколько осталось. Стена серых «ещё не открыто» —
          нет: новичку она говорит только «ты ничего не сделал». */}
      {(unlocked.length > 0 || upcoming.length > 0) && (
        <>
          <SectionTitle icon="trophy">
            Достижения
            <span style={{ fontWeight: 600, color: 'var(--text-mute)' }}> · {unlocked.length} из {achievements.length}</span>
          </SectionTitle>
          {unlocked.length > 0 && (
            <div className="ach-grid">
              {unlocked.map((a) => (
                <div key={a.key} className="ach-cell" role="img" aria-label={`${a.title}: ${a.description}`}>
                  <Medal achievement={a} />
                  <div className="ach-cell-title">{a.title}</div>
                  <div className="ach-cell-desc">{a.description}</div>
                </div>
              ))}
            </div>
          )}
          {upcoming.length > 0 && (
            <Card style={{ padding: '4px 14px', marginTop: unlocked.length > 0 ? 10 : 0 }}>
              {upcoming.map((a, i) => (
                <div key={a.key} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0', borderTop: i ? '1px solid var(--line)' : undefined }}>
                  <Medal achievement={a} size={40} locked />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, lineHeight: 1.3 }}>{a.title}</div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-dim)', marginTop: 1 }}>{achievementLeft(a)}</div>
                    <div className="ach-bar" style={{ marginTop: 6 }}>
                      <i style={{ width: `${Math.round((a.progress.current / a.progress.target) * 100)}%`, background: medalTone(a.key).bg }} />
                    </div>
                  </div>
                </div>
              ))}
            </Card>
          )}
        </>
      )}
    </>
  );
}
