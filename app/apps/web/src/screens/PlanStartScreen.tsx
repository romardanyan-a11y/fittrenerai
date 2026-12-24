import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { APP_NAME } from '@fit/shared';
import { api } from '../api/index.js';
import type { BotPlan } from '../api/types.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { repsLabel } from '../lib/program.js';
import { track } from '../lib/analytics.js';
import { haptics } from '../platform/telegram.js';
import { Icon } from '../components/Icon.js';
import { LoadError, Skeleton } from '../components/ui.js';
import { ConsentCheck } from '../components/HealthConsent.js';
import { TechniqueThumb } from '../components/TechniqueThumb.js';

const kg = (n: number) => `${String(n).replace('.', ',')} кг`;

/**
 * Первый экран того, кто пришёл из бота «БАЗА» по кнопке «Начать тренировку» (24.12.2026): анкету человек
 * уже прошёл там, поэтому ни роли, ни вопросов. Одна тренировка, одно согласие, одна кнопка — и сразу подходы.
 */
export function PlanStartScreen({ orderId, onLeave }: { orderId: string; onLeave: () => void }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const setSession = useApp((s) => s.setSession);
  const toast = useApp((s) => s.toast);
  const { data: plan, isLoading, isError, error, refetch } = useQuery({ queryKey: ['bot-plan', orderId], queryFn: () => api.getBotPlan(orderId), staleTime: 0 });
  const [agreed, setAgreed] = useState(false);
  const [needConsent, setNeedConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const consentRef = useRef<HTMLDivElement>(null);

  async function install(p: BotPlan, start: boolean) {
    if (busy) return;
    if (!p.consent && !agreed) {
      haptics.medium();
      setNeedConsent(true);
      consentRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setBusy(true);
    try {
      const { session, clientId } = await api.installBotPlan(p.orderId, agreed);
      qc.clear();
      setSession(session);
      nav(start ? `/clients/${clientId}/workout?pw=1&pd=1` : '/me', { replace: true });
      onLeave();
    } catch (e) {
      toast(errorText(e, 'Не получилось поставить план, попробуй ещё раз'));
      setBusy(false);
    }
  }

  // план уже стоит (кнопку в боте нажали второй раз) — сразу на главную, без повторного экрана
  const again = plan?.installed ? plan : null;
  useEffect(() => { if (again) void install({ ...again, consent: true }, false); /* один раз, когда ответ пришёл */ // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again?.orderId]);
  // номер не подошёл: приложение открывается как обычно
  const missing = !isLoading && !isError && !plan;
  useEffect(() => {
    if (!missing) return;
    toast('План не нашёлся. Открой его ещё раз кнопкой в боте');
    onLeave();
  }, [missing, onLeave, toast]);

  if (isError) {
    return <div className="screen" style={{ paddingTop: 24 }}><LoadError error={error} what="твой план" onRetry={() => void refetch()} /></div>;
  }
  if (!plan || again) {
    return (
      <div className="screen" style={{ paddingTop: 24, display: 'grid', gap: 12 }} aria-busy>
        <Skeleton height={64} radius={18} />
        <Skeleton height={380} radius={22} />
      </div>
    );
  }

  const first = plan.week.days[0]!;
  const rest = plan.week.days.slice(1);
  return (
    <>
    <div className="screen plan-start stagger-in">
      <div className="plan-start-brand"><img src="/icon-192.png" alt="" width={28} height={28} />{APP_NAME}</div>
      <h1>{plan.name ? `${plan.name.split(' ')[0]}, тренировка готова` : 'Тренировка готова'}</h1>
      <p className="plan-start-lead">Это первый день плана «{plan.title}». Веса посчитаны по твоим ответам в боте.</p>

      <section className="gym-card" style={{ cursor: 'default' }} aria-label="Первая тренировка">
        <div className="gym-card-tag"><span>{`Неделя 1 · тренировка 1 из ${plan.week.days.length}`}</span></div>
        <h2 className="gym-card-title">{first.title}</h2>
        <ul className="plan-start-list">
          {first.exercises.map((e, i) => (
            <li key={i}>
              <TechniqueThumb mediaId={e.mediaId} exerciseId={e.exerciseId} size={44} radius={999} bordered={false} icon="dumbbell" />
              <span className="plan-start-name"><b>{e.name}</b><span>{e.sets} × {repsLabel(e)}</span></span>
              {e.weightKg ? <span className="plan-start-kg">{kg(e.weightKg)}</span> : null}
            </li>
          ))}
        </ul>
      </section>

      {!plan.consent && (
        <div ref={consentRef} className={needConsent && !agreed ? 'plan-start-consent miss' : 'plan-start-consent'}>
          <ConsentCheck forSelf checked={agreed} onChange={(v) => { setAgreed(v); if (v) setNeedConsent(false); }} />
          {needConsent && !agreed && <div role="alert" className="plan-start-miss">Поставь отметку, без неё закон не даёт хранить вес</div>}
        </div>
      )}

      <ul className="plan-start-how">
        <li><Icon name="check" size={18} strokeWidth={2.4} />Записываешь вес и повторы прямо по ходу</li>
        <li><Icon name="timer" size={18} />Отдых между подходами считается сам</li>
        <li><Icon name="chart" size={18} />В следующий раз видно, что было в прошлый</li>
      </ul>
      {rest.length > 0 && <p className="plan-start-more">На этой неделе ещё {pluralRu(rest.length, 'тренировка', 'тренировки', 'тренировок')}. Вся неделя бесплатная.</p>}
      {plan.replaces && (
        <p className="plan-start-more">Сейчас у тебя стоит «{plan.replaces}». Этот план встанет вместо неё, сделанные тренировки останутся.</p>
      )}

      {plan.replaces && <button type="button" className="plan-start-later" disabled={busy} onClick={onLeave}>Оставить мою программу</button>}
    </div>
      <div className="plan-start-actions">
        <button type="button" className="gym-btn" disabled={busy} onClick={() => { track('baza_plan_start', { goal: plan.goal }); void install(plan, true); }}>
          <Icon name="play" size={17} strokeWidth={2.4} />
          {busy ? 'Открываю…' : 'Начать тренировку'}
        </button>
        <button type="button" className="plan-start-later" disabled={busy} onClick={() => { track('baza_plan_later', { goal: plan.goal }); void install(plan, false); }}>Поставить план и начать позже</button>
      </div>
    </>
  );
}
