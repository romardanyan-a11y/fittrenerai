import type { Duel, DuelScore } from '@fit/domain';
import { duelOverall, pluralRu } from '@fit/domain';
import win from '../assets/mascot/win.webp';
import tie from '../assets/mascot/tie.webp';
import support from '../assets/mascot/support.webp';
import record from '../assets/mascot/record.webp';
import ghost from '../assets/mascot/ghost.webp';
import first from '../assets/mascot/first.webp';

/*
 * «Ты в прошлый раз» — маскот Setly (владелец 13.10.2026: «вчерашний ты выглядит круто и интересно»).
 * Без имени (владелец 14.10.2026: «лучше не называть его Пунктир… либо вообще не называть»):
 * в словах — «ты в прошлый раз», «себя прошлого».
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
  win: 'Ты поднял больше, прошлый ты восхищается',
  tie: 'Ты и прошлый ты стукаетесь кулаками',
  support: 'Прошлый ты хлопает по плечу и протягивает воду',
  record: 'Рекорд: ты рисуешь нового, более сильного себя',
  ghost: 'Прошлый ты машет рукой',
  first: 'Ты начинаешь рисовать себя прошлого',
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

/** Маленькое лицо «тебя прошлого» — значком перед «в прошлый раз 42,5 × 8». */
export function PunktirFace({ size = 20 }: { size?: number }) {
  return (
    <span className="pk-face" aria-hidden style={{ width: size, height: size }}>
      <img src={ghost} alt="" loading="lazy" decoding="async" />
    </span>
  );
}

/**
 * Слова исхода. Клиенту — про себя прошлого, на «ты» и без рода («впереди», а не «обогнал»);
 * тренеру — про клиента, обычными словами: «прошлый ты» — соперник самого человека, не тренера.
 */
export function duelWords(verdict: Duel | 'first', isRecord: boolean, forClient: boolean, prevText: string | null): { title: string; sub: string } {
  if (!forClient) {
    if (isRecord) return { title: 'Рекорд', sub: prevText ? `лучший результат за всё время · в прошлый раз ${prevText}` : 'лучший результат за всё время' };
    if (verdict === 'win') return { title: 'Лучше прошлого раза', sub: `в прошлый раз ${prevText}` };
    if (verdict === 'tie') return { title: 'Как в прошлый раз', sub: `те же ${prevText}` };
    if (verdict === 'loss') return { title: 'Слабее прошлого раза', sub: `в прошлый раз ${prevText}` };
    return { title: 'Первый раз', sub: 'это точка отсчёта' };
  }
  if (isRecord) return { title: 'Рекорд! Сильнее, чем когда-либо', sub: prevText ? `в прошлый раз ${prevText}` : 'лучший результат за всё время' };
  if (verdict === 'win') return { title: 'Сегодня ты впереди себя прошлого', sub: `в прошлый раз ${prevText}` };
  if (verdict === 'tie') return { title: 'Вровень с собой прошлым', sub: `как в прошлый раз: ${prevText}` };
  if (verdict === 'loss') return { title: 'Прошлый раз был сильнее', sub: `в прошлый раз ${prevText} — бывает, догонишь` };
  return { title: 'Первый раз — точка отсчёта', sub: 'в следующий раз будет с кем соревноваться — с собой' };
}

/** Итог тренировки: сцена и счёт по упражнениям. */
export function PunktirSummary({ score, forClient }: { score: DuelScore; forClient: boolean }) {
  const overall = duelOverall(score);
  const compared = score.win + score.tie + score.loss;
  const ex = (n: number) => pluralRu(n, 'упражнении', 'упражнениях', 'упражнениях');
  const title = forClient
    ? overall === 'win' ? (compared > 1 ? `Впереди себя прошлого в ${score.win} из ${compared}` : 'Впереди себя прошлого')
      : overall === 'tie' ? 'Вровень с собой прошлым'
        : overall === 'loss' ? 'Прошлый раз был сильнее'
          : 'Сегодня — точка отсчёта'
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
    ? (forClient ? 'В следующий раз будет с кем соревноваться — с собой.' : 'Сравнивать пока не с чем — это точка отсчёта.')
    // одно упражнение — счёт уже в заголовке, вторую строку отдаём пояснению
    : compared + score.first <= 1 ? (forClient ? (overall === 'loss' ? 'Бывает — в следующий раз догонишь.' : 'Сравниваем с тобой в прошлый раз.') : 'по лучшему подходу упражнения')
      : overall === 'loss' && forClient ? `${parts}. Бывает — догонишь.` : `${parts}.`;
  return (
    <section className="pk-summary" aria-label={forClient ? 'Ты и ты в прошлый раз' : 'Сегодня и прошлый раз'}>
      <PunktirScene kind={sceneOf(overall)} size={116} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{title}</b>
        <span>{sub}</span>
      </div>
    </section>
  );
}
