import type { Duel, DuelScore } from '@fit/domain';
import { duelOverall, pluralRu } from '@fit/domain';
import win from '../assets/mascot/win.webp';
import tie from '../assets/mascot/tie.webp';
import support from '../assets/mascot/support.webp';
import record from '../assets/mascot/record.webp';
import ghost from '../assets/mascot/ghost.webp';
import first from '../assets/mascot/first.webp';

/*
 * Пунктир — маскот Setly (владелец 13.10.2026: «вчерашний ты выглядит круто и интересно»).
 * Это ты в прошлый раз: тот же человечек, нарисованный меловым пунктиром. Каждое упражнение —
 * маленький забег с ним: обогнал, вровень или сегодня он впереди. Он друг и добрый соперник:
 * никогда не стыдит — в слабый день хлопает по плечу и протягивает воду.
 *
 * Картинки — растры с провенансом (assets/mascot/punktir.json). Пунктир нарисован тёмным,
 * поэтому сцена всегда стоит на светлой меловой плитке — и в тёмной теме тоже.
 */

export type PunktirKind = 'win' | 'tie' | 'support' | 'record' | 'ghost' | 'first';
const SRC: Record<PunktirKind, string> = { win, tie, support, record, ghost, first };
const ALT: Record<PunktirKind, string> = {
  win: 'Ты поднял больше, Пунктир восхищается',
  tie: 'Ты и Пунктир стукаетесь кулаками',
  support: 'Пунктир хлопает по плечу и протягивает воду',
  record: 'Ты рисуешь мелом нового, более сильного Пунктира',
  ghost: 'Пунктир машет рукой',
  first: 'Ты начинаешь рисовать Пунктира',
};

/** Какая сцена у исхода забега. */
export function sceneOf(verdict: Duel | 'first', isRecord = false): PunktirKind {
  if (isRecord) return 'record';
  return verdict === 'win' ? 'win' : verdict === 'tie' ? 'tie' : verdict === 'loss' ? 'support' : 'first';
}

/** Сцена на светлой плитке. decorative — рядом уже есть текст с тем же смыслом. */
export function PunktirScene({ kind, size = 112, decorative = true, pop }: { kind: PunktirKind; size?: number; decorative?: boolean; pop?: boolean }) {
  return (
    <span className={pop ? 'pk-tile pop' : 'pk-tile'} style={{ width: size, height: size }}>
      <img src={SRC[kind]} alt={decorative ? '' : ALT[kind]} loading="lazy" decoding="async" />
    </span>
  );
}

/** Маленькое лицо Пунктира — значком перед «в прошлый раз 42,5 × 8». */
export function PunktirFace({ size = 20 }: { size?: number }) {
  return (
    <span className="pk-face" aria-hidden style={{ width: size, height: size }}>
      <img src={ghost} alt="" loading="lazy" decoding="async" />
    </span>
  );
}

/**
 * Слова исхода. Клиенту — про Пунктира и на «ты», без рода («позади», а не «обогнал»);
 * тренеру — про клиента, обычными словами: Пунктир — соперник самого человека, не тренера.
 */
export function duelWords(verdict: Duel | 'first', isRecord: boolean, forClient: boolean, prevText: string | null): { title: string; sub: string } {
  if (!forClient) {
    if (isRecord) return { title: 'Рекорд', sub: prevText ? `лучший результат за всё время · в прошлый раз ${prevText}` : 'лучший результат за всё время' };
    if (verdict === 'win') return { title: 'Лучше прошлого раза', sub: `в прошлый раз ${prevText}` };
    if (verdict === 'tie') return { title: 'Как в прошлый раз', sub: `те же ${prevText}` };
    if (verdict === 'loss') return { title: 'Слабее прошлого раза', sub: `в прошлый раз ${prevText}` };
    return { title: 'Первый раз', sub: 'это точка отсчёта' };
  }
  if (isRecord) return { title: 'Рекорд — рисуем нового Пунктира', sub: prevText ? `прежний — ты в прошлый раз: ${prevText}` : 'лучший результат за всё время' };
  if (verdict === 'win') return { title: 'Пунктир позади', sub: `Пунктир — ты в прошлый раз: ${prevText}` };
  if (verdict === 'tie') return { title: 'Вровень с Пунктиром', sub: `Пунктир — ты в прошлый раз: те же ${prevText}` };
  if (verdict === 'loss') return { title: 'Сегодня Пунктир впереди', sub: `в прошлый раз ${prevText} — бывает, он подождёт` };
  return { title: 'Здесь появится Пунктир', sub: 'это ты в прошлый раз — с ним и будешь соревноваться' };
}

/** Итог тренировки: сцена и счёт по упражнениям. */
export function PunktirSummary({ score, forClient }: { score: DuelScore; forClient: boolean }) {
  const overall = duelOverall(score);
  const compared = score.win + score.tie + score.loss;
  const ex = (n: number) => pluralRu(n, 'упражнении', 'упражнениях', 'упражнениях');
  const title = forClient
    ? overall === 'win' ? (compared > 1 ? `Пунктир позади в ${score.win} из ${compared}` : 'Пунктир позади')
      : overall === 'tie' ? 'Вровень с Пунктиром'
        : overall === 'loss' ? 'Сегодня Пунктир впереди'
          : 'Пунктир появится в следующий раз'
    : overall === 'win' ? `Лучше прошлого раза в ${ex(score.win)}`
      : overall === 'tie' ? 'Как в прошлый раз'
        : overall === 'loss' ? 'Слабее прошлого раза'
          : 'Первая такая тренировка';
  const parts = [
    score.win ? `${forClient ? 'впереди' : 'лучше'} — ${score.win}` : null,
    score.tie ? `вровень — ${score.tie}` : null,
    score.loss ? `${forClient ? 'позади' : 'слабее'} — ${score.loss}` : null,
    score.first ? `впервые — ${score.first}` : null,
  ].filter(Boolean).join(' · ');
  const sub = overall === 'first'
    ? (forClient ? 'Пунктир — это ты в прошлый раз. Сегодня ты его нарисовал — в следующий раз будет с кем соревноваться.' : 'Сравнивать пока не с чем — это точка отсчёта.')
    // одно упражнение — счёт уже в заголовке, вторую строку отдаём объяснению, кто такой Пунктир
    : compared + score.first <= 1 ? (forClient ? (overall === 'loss' ? 'Пунктир — это ты в прошлый раз. Бывает — он подождёт.' : 'Пунктир — это ты в прошлый раз.') : 'по лучшему подходу упражнения')
      : overall === 'loss' && forClient ? `${parts}. Бывает — он подождёт.` : `${parts}${forClient ? '. Пунктир — это ты в прошлый раз.' : ''}`;
  return (
    <section className="pk-summary" aria-label={forClient ? 'Ты и Пунктир' : 'Сегодня и прошлый раз'}>
      <PunktirScene kind={sceneOf(overall)} size={116} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{title}</b>
        <span>{sub}</span>
      </div>
    </section>
  );
}
