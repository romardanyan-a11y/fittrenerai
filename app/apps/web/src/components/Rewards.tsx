import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Achievement } from '@fit/shared';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import { Card, ProgressBar, SectionTitle, ScrollRow, Switch } from './ui.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { Icon, ACHIEVEMENT_ICON } from './Icon.js';
import { MonthRecapCard } from './MonthRecap.js';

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
function nearestLocked(list: Achievement[]): (Achievement & { progress: { current: number; target: number } }) | null {
  const open = list.filter((a): a is Achievement & { progress: { current: number; target: number } } =>
    !a.unlocked && a.progress != null && a.progress.target > 0);
  // sort стабильный: при равной доле (у новичка у всех 0) выигрывает первое по списку — «Первый шаг»
  return [...open].sort((a, b) => b.progress.current / b.progress.target - a.progress.current / a.progress.target)[0] ?? null;
}

/** «ещё 2 тренировки», «ещё 3,5 т», «ещё 1 неделя подряд» — сколько осталось до достижения. */
function achievementLeft(a: Achievement & { progress: { current: number; target: number } }): string {
  const left = Math.max(0, a.progress.target - a.progress.current);
  if (a.key === 'first' || /^w\d+$/.test(a.key)) return `ещё ${pluralRu(left, 'тренировка', 'тренировки', 'тренировок')}`;
  if (/^t\d+$/.test(a.key)) return left >= 1000 ? `ещё ${String(Math.round(left / 100) / 10).replace('.', ',')} т` : `ещё ${left} кг`;
  if (a.key.startsWith('streak')) return `ещё ${pluralRu(left, 'неделя', 'недели', 'недель')} подряд`;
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
  const nextAchievement = nearestLocked(achievements);
  const empty = !momentum?.month && !(game && game.xp > 0) && !(game && game.league.length > 1) && !unlocked.length && !nextAchievement;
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
      {/* уровень, серия недель и мини-лига — ради возвращаемости, а не ради цифр.
          Уровень — только когда есть опыт: «уровень 1, 0 XP» новичку ни о чём не говорит. */}
      {game && game.xp > 0 && (
        <>
          <SectionTitle>Уровень</SectionTitle>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div
                style={{
                  width: 46, height: 46, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--text)', color: 'var(--bg)', fontWeight: 900, fontSize: 18,
                }}
              >
                {game.level}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 15 }}>{game.title}</div>
                <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
                  {/* очки, а не XP: аббревиатура из игр ничего не говорит тому, кто пришёл тренироваться */}
                  {game.xpToNext != null ? `до следующего уровня — ${pluralRu(game.xpToNext, 'очко', 'очка', 'очков')}` : 'максимальный уровень'}
                </div>
              </div>
              {/* серия недель — в карточке «Эта неделя» наверху, здесь не дублируем */}
            </div>
            {game.xpForLevel != null && (
              <div style={{ marginTop: 10 }}>
                <ProgressBar value={game.xpInLevel} max={game.xpForLevel} />
                <div className="mono" style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 4, textAlign: 'right' }}>
                  {game.xpInLevel} из {game.xpForLevel}
                </div>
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

      {/* Достижения: открытые — значками, из закрытых — одно ближайшее с тем, сколько
          до него осталось. Ряд серых «ещё не открыто» раньше был просто стеной. */}
      {(unlocked.length > 0 || nextAchievement) && (
        <>
          <SectionTitle icon="trophy">Достижения</SectionTitle>
          {unlocked.length > 0 && (
            <ScrollRow gap={8}>
              {unlocked.map((a) => (
                <div
                  key={a.key}
                  title={a.description}
                  style={{
                    flexShrink: 0, width: 92, padding: '10px 8px', borderRadius: 13, textAlign: 'center',
                    border: 0, background: 'var(--surface-2)',
                  }}
                >
                  <span
                    style={{
                      width: 34, height: 34, margin: '0 auto', borderRadius: 999, display: 'grid', placeItems: 'center',
                      background: 'var(--volt-soft)', color: 'var(--text-dim)',
                    }}
                  >
                    <Icon name={ACHIEVEMENT_ICON[a.key] ?? 'trophy'} size={17} />
                  </span>
                  <div style={{ fontSize: 11, fontWeight: 700, marginTop: 4, lineHeight: 1.25 }}>{a.title}</div>
                </div>
              ))}
            </ScrollRow>
          )}
          {nextAchievement && (
            <Card style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12, marginTop: unlocked.length > 0 ? 8 : 0 }}>
              <span
                style={{
                  width: 38, height: 38, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-mute)',
                }}
              >
                <Icon name={ACHIEVEMENT_ICON[nextAchievement.key] ?? 'trophy'} size={17} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.35 }}>
                  {achievementLeft(nextAchievement)} до «{nextAchievement.title}»
                </div>
                <div style={{ marginTop: 6 }}>
                  <ProgressBar value={nextAchievement.progress.current} max={nextAchievement.progress.target} />
                </div>
              </div>
            </Card>
          )}
        </>
      )}
    </>
  );
}
