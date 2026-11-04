import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Achievement } from '@fit/shared';
import { achievementFamily, type AchievementFamily } from '@fit/domain';
import { api } from '../api/index.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Icon, ACHIEVEMENT_ICON } from './Icon.js';

/**
 * Медали достижений в «Монохроме» (04.11.2026): тушь на серой подложке, тот же вид у всех
 * семейств. Жёлтый — только у рекордов. Цвета блинов на медалях были случайными вперемешку
 * (красный стал серым, остальные остались яркими), поэтому по семействам медали не красятся:
 * семейство видно по значку и подписи.
 */
type MedalTone = { bg: string; ink: string; ring: string };
const INK_TONE: MedalTone = { bg: 'var(--surface-2)', ink: 'var(--text)', ring: 'var(--text)' };
const RECORD_TONE: MedalTone = { bg: 'var(--plate-yellow)', ink: 'var(--yellow-ink)', ring: 'var(--tint-yellow)' };
const FAMILY_TONE: Record<AchievementFamily, MedalTone> = {
  workouts: INK_TONE,
  sets: INK_TONE,
  tonnage: INK_TONE,
  records: RECORD_TONE,
  streak: INK_TONE,
  special: INK_TONE,
};
export const medalTone = (key: string) => FAMILY_TONE[achievementFamily(key)];

/** Название без восклицания на конце: в интерфейсе их нет (BRAND.md), а в данных достижений одно осталось. */
export const plainTitle = (title: string) => title.replace(/!+$/, '');

/** Круглая медаль: серая подложка, значок и кольцо тушью (рекорд — жёлтая). Закрытая — подложка без кольца. */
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
        boxShadow: locked ? 'inset 0 0 0 1.5px var(--line)' : `0 0 0 ${Math.max(1.5, Math.round(size / 28))}px ${tone.ring}`,
      }}
    >
      <Icon name={ACHIEVEMENT_ICON[achievement.key] ?? 'trophy'} size={Math.round(size * 0.44)} strokeWidth={2.2} />
    </span>
  );
}

/**
 * Уровень — число на круге тушью: уровни различает число, а не цвет блина (10 → 25 кг на
 * зелёном, жёлтом, синем и красном были четырьмя случайными цветами рядом с медалями).
 * Вес блина остаётся словами: чем выше уровень, тем тяжелее («10 → 15 → 20 → 25 кг»).
 */
const LEVEL_KG = [10, 15, 20, 25] as const;
export function levelPlate(level: number) {
  return { kg: LEVEL_KG[Math.min(LEVEL_KG.length - 1, Math.floor(Math.max(0, level - 1) / 2))]!, bg: 'var(--text)', ink: 'var(--bg)' };
}
export function LevelPlate({ level, size = 64 }: { level: number; size?: number }) {
  const p = levelPlate(level);
  return (
    <span
      aria-hidden
      style={{
        width: size, height: size, flexShrink: 0, borderRadius: '50%', display: 'grid', placeItems: 'center',
        background: p.bg, color: p.ink, fontWeight: 650, fontSize: Math.round(size * 0.36), fontVariantNumeric: 'tabular-nums',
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

/** «Новое достижение» в «Итоге»: медаль хлопком, название и за что. */
export function NewAchievements({ list }: { list: Achievement[] }) {
  if (!list.length) return null;
  const [first, ...rest] = list;
  return (
    <section className="ach-new" aria-live="polite">
      <Medal achievement={first!} size={76} pop />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="ach-new-kicker">{list.length > 1 ? `Новые достижения · ${list.length}` : 'Новое достижение'}</div>
        <div className="ach-new-title">{plainTitle(first!.title)}</div>
        <div className="ach-new-desc">{first!.description}</div>
        {rest.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            {rest.map((a) => (
              <span key={a.key} className="ach-new-chip">
                <Medal achievement={a} size={20} />
                {plainTitle(a.title)}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
