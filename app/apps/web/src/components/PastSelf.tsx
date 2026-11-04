import type { Duel, DuelScore } from '@fit/domain';
import { duelOverall, pluralRu } from '@fit/domain';
import { Icon } from './Icon.js';

/*
 * «Сегодня против прошлого раза»: лучший подход упражнения против прошлой тренировки и счёт
 * в итоге. Был с маскотом («ты в прошлый раз», 13.10.2026); 14.10.2026 владелец решил
 * «пока без маскота обойдёмся» — слова и счёт остались, картинок нет.
 */

/**
 * Слова исхода. Клиенту — про себя прошлого, на «ты» и без рода («впереди», а не «обогнал»);
 * тренеру — про клиента, обычными словами: «прошлый ты» — соперник самого человека, не тренера.
 */
export function duelWords(verdict: Duel | 'first', isRecord: boolean, forClient: boolean, prevText: string | null): { title: string; sub: string } {
  // прошлый раз бывает неизвестен (в тренировке его нет, а сравнили с историей): не печатаем «null»
  const was = prevText ? `в прошлый раз ${prevText}` : null;
  if (!forClient) {
    if (isRecord) return { title: 'Рекорд', sub: was ? `лучший результат за всё время · ${was}` : 'лучший результат за всё время' };
    if (verdict === 'win') return { title: 'Лучше прошлого раза', sub: was ?? 'по истории упражнения' };
    if (verdict === 'tie') return { title: 'Как в прошлый раз', sub: prevText ? `те же ${prevText}` : 'по истории упражнения' };
    if (verdict === 'loss') return { title: 'Слабее прошлого раза', sub: was ?? 'по истории упражнения' };
    return { title: 'Первый раз', sub: 'это точка отсчёта' };
  }
  if (isRecord) return { title: 'Рекорд: сильнее, чем когда-либо', sub: was ?? 'лучший результат за всё время' };
  if (verdict === 'win') return { title: 'Сегодня ты впереди себя прошлого', sub: was ?? 'по твоей истории упражнения' };
  if (verdict === 'tie') return { title: 'Вровень с собой прошлым', sub: prevText ? `как в прошлый раз: ${prevText}` : 'как в прошлый раз' };
  if (verdict === 'loss') return { title: 'Прошлый раз был сильнее', sub: was ? `${was} — бывает, догонишь` : 'бывает, догонишь' };
  return { title: 'Первый раз — точка отсчёта', sub: 'в следующий раз будет с кем соревноваться — с собой' };
}

/** Итог тренировки: значок исхода и счёт по упражнениям. */
export function PastSelfSummary({ score, forClient }: { score: DuelScore; forClient: boolean }) {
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
      {/* исход — значком в круге цвета смысла: впереди — зелёный («сделано»), вровень — тушь,
          позади — синий («отдых», без упрёка), впервые — жёлтый (отметка, как рекорд) */}
      <span className={`pk-mark ${overall}`} aria-hidden style={overall === 'loss' ? { background: 'var(--surface-2)', color: 'var(--text-dim)' } : undefined}>
        <Icon name={overall === 'win' ? 'up' : overall === 'tie' ? 'check' : overall === 'loss' ? 'moon' : 'sparkles'} size={22} strokeWidth={2.4} />
      </span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <b>{title}</b>
        <span>{sub}</span>
      </div>
    </section>
  );
}
