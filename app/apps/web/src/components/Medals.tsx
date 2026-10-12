import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Achievement } from '@fit/shared';
import { achievementFamily, type AchievementFamily } from '@fit/domain';
import { api } from '../api/index.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Icon, ACHIEVEMENT_ICON } from './Icon.js';

/**
 * Медали достижений цветом блина (владелец 06.10.2026: «достижения сделать более
 * дофаминовыми»). Цвет — по семейству: тренировки и подходы — красный (тренировка),
 * тонны и рост силы — жёлтый (рекорды), недели подряд — зелёный (сделано), особые случаи —
 * синий. Жёлтый блин под белым значком не держит контраст — на нём значок тёмный.
 */
const FAMILY_TONE: Record<AchievementFamily, { bg: string; ink: string; tint: string }> = {
  workouts: { bg: 'var(--plate-red)', ink: '#fff', tint: 'var(--tint-red)' },
  sets: { bg: 'var(--plate-red)', ink: '#fff', tint: 'var(--tint-red)' },
  tonnage: { bg: 'var(--plate-yellow)', ink: 'var(--yellow-ink)', tint: 'var(--tint-yellow)' },
  records: { bg: 'var(--plate-yellow)', ink: 'var(--yellow-ink)', tint: 'var(--tint-yellow)' },
  streak: { bg: 'var(--plate-green)', ink: '#fff', tint: 'var(--tint-green)' },
  special: { bg: 'var(--plate-blue)', ink: '#fff', tint: 'var(--tint-blue)' },
};
export const medalTone = (key: string) => FAMILY_TONE[achievementFamily(key)];

/** Круглая медаль: заливка цветом семейства, кольцо подложкой, значок. Закрытая — лунка. */
export function Medal({ achievement, size = 56, locked = false, pop = false }: {
  achievement: Pick<Achievement, 'key'>;
  size?: number;
  locked?: boolean;
  /** появиться с «хлопком» — только что открытая */
  pop?: boolean;
}) {
  const tone = medalTone(achievement.key);
  return (
    <span
      aria-hidden
      className={pop ? 'medal medal-pop' : 'medal'}
      style={{
        width: size, height: size,
        background: locked ? 'var(--surface-2)' : tone.bg,
        color: locked ? 'var(--text-mute)' : tone.ink,
        boxShadow: locked ? 'inset 0 0 0 1.5px var(--line)' : `0 0 0 ${Math.round(size / 14)}px ${tone.tint}`,
      }}
    >
      <Icon name={ACHIEVEMENT_ICON[achievement.key] ?? 'trophy'} size={Math.round(size * 0.44)} strokeWidth={2.2} />
    </span>
  );
}

/**
 * Уровень — блин: чем выше уровень, тем тяжелее блин (10 → 15 → 20 → 25 кг, как цвета
 * соревновательных блинов). Число уровня — в середине, кольцо — край блина.
 */
const LEVEL_PLATES = [
  { kg: 10, bg: 'var(--plate-green)', ink: '#fff', name: 'зелёный блин' },
  { kg: 15, bg: 'var(--plate-yellow)', ink: 'var(--yellow-ink)', name: 'жёлтый блин' },
  { kg: 20, bg: 'var(--plate-blue)', ink: '#fff', name: 'синий блин' },
  { kg: 25, bg: 'var(--plate-red)', ink: '#fff', name: 'красный блин' },
] as const;
export function levelPlate(level: number) {
  return LEVEL_PLATES[Math.min(LEVEL_PLATES.length - 1, Math.floor(Math.max(0, level - 1) / 2))]!;
}
export function LevelPlate({ level, size = 64 }: { level: number; size?: number }) {
  const p = levelPlate(level);
  return (
    <span
      aria-hidden
      style={{
        width: size, height: size, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center',
        background: p.bg, color: p.ink, fontWeight: 900, fontSize: Math.round(size * 0.36), fontVariantNumeric: 'tabular-nums',
        // край блина — кольцо чуть темнее, середина — «втулка»
        boxShadow: `inset 0 0 0 ${Math.round(size * 0.1)}px rgba(0, 0, 0, 0.12)`,
      }}
    >
      {level}
    </span>
  );
}

/**
 * Новые достижения с прошлого раза. Что уже видели — в хранилище по клиенту; в первый раз
 * запоминаем всё открытое молча, иначе после обновления каждого засыпало бы старыми медалями.
 */
const seenKey = (clientId: string) => `fit.ach.seen.${clientId}`;
function readSeen(clientId: string): string[] | null {
  const raw = storageGet(seenKey(clientId));
  if (raw == null) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
export function rememberAchievements(clientId: string, list: Achievement[]) {
  storageSet(seenKey(clientId), JSON.stringify(list.filter((a) => a.unlocked).map((a) => a.key)));
}

/** На главной: только запомнить, что уже открыто (без праздника) — чтобы «Итог» знал, что новое. */
export function useAchievementsBaseline(clientId: string | null) {
  const { data } = useQuery({ queryKey: ['achievements', clientId], queryFn: () => api.getAchievements(clientId!), enabled: !!clientId });
  useEffect(() => {
    if (clientId && data && readSeen(clientId) == null) rememberAchievements(clientId, data);
  }, [clientId, data]);
}

/** В «Итоге»: свежие достижения (запрос заново — тренировка только что засчитана). */
export function useFreshAchievements(clientId: string | null): Achievement[] {
  const { data } = useQuery({
    queryKey: ['achievements', clientId],
    queryFn: () => api.getAchievements(clientId!),
    enabled: !!clientId,
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const [fresh, setFresh] = useState<Achievement[]>([]);
  const done = useRef(false);
  useEffect(() => {
    if (!clientId || !data || done.current) return;
    const seen = readSeen(clientId);
    const news = seen == null ? [] : data.filter((a) => a.unlocked && !seen.includes(a.key));
    rememberAchievements(clientId, data);
    done.current = true;
    if (news.length) {
      setFresh(news);
      haptics.success();
    }
  }, [clientId, data]);
  return fresh;
}

/** «Новое достижение!» в «Итоге»: медаль хлопком, название и за что. */
export function NewAchievements({ list }: { list: Achievement[] }) {
  if (!list.length) return null;
  const [first, ...rest] = list;
  return (
    <section className="ach-new" aria-live="polite">
      <Medal achievement={first!} size={76} pop />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="ach-new-kicker">{list.length > 1 ? `Новые достижения · ${list.length}` : 'Новое достижение!'}</div>
        <div className="ach-new-title">{first!.title}</div>
        <div className="ach-new-desc">{first!.description}</div>
        {rest.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {rest.map((a) => (
              <span key={a.key} className="ach-new-chip">
                <Medal achievement={a} size={20} />
                {a.title}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
