import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Plan } from '@fit/shared';
import { planByCode, planPrice } from '@fit/shared/data';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateLong, fmtDayMonth } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { isTelegram, openExternal, haptics } from '../../platform/telegram.js';
import { Panel, Card, Button, Segmented, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { LegalLink } from '../../components/LegalLink.js';

/**
 * Тарифы — решение владельца 07.10.2026: тренер платит по числу клиентов (бесплатно до 3,
 * Pro 10 / 25 / 50 — 990 / 1 990 / 2 990 ₽, за год −20 %, первым 50 тренерам −50 % навсегда),
 * занимающийся сам — Setly Pro 299 ₽/мес или 1 990 ₽/год. Оплата — на сайте (ЮKassa): внутри
 * Telegram цифровое продают только за Stars, поэтому из мини-приложения «Оформить»
 * открывает сайт в браузере.
 */
type Period = 'month' | 'year';
const rub = (n: number) => `${n.toLocaleString('ru-RU')} ₽`;

export function BillingPanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const [period, setPeriod] = useState<Period>('year');
  const [busy, setBusy] = useState<string | null>(null);
  // тариф, который выбрали в Telegram, — на сайте он подсвечен и прокручен к глазам
  const [picked] = useState<string | null>(() => new URLSearchParams(window.location.search).get('plan'));
  // ?card_preview=1 — как выглядит сохранённая карта с «Отвязать» (снимки для ЮКассы до того, как
  // она включит автоплатежи: до этого сохранить карту нельзя). Только показ, без запросов.
  const [cardPreview] = useState(() => new URLSearchParams(window.location.search).has('card_preview'));

  const { data: plans = [], isLoading: plansLoading } = useQuery({ queryKey: ['plans'], queryFn: () => api.getPlans() });
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });
  const self = sub?.audience === 'self';
  const live = sub?.billingLive ?? false;
  const discount = sub?.discountPct ?? 0;
  const current = plans.find((p) => p.code === sub?.planCode);

  // пришли из Telegram (?billing=1&plan=…&period=…) — сразу к этому тарифу и периоду
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const p = q.get('period');
    if (p === 'month' || p === 'year') setPeriod(p);
  }, []);

  // вернулись со страницы ЮKassa (?paid=1): сверяем платёж сами — уведомление ЮKassa может опоздать
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('paid')) return;
    url.searchParams.delete('paid');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    void api.syncBilling().then(async (r) => {
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      if (r.status === 'succeeded') { haptics.success(); toast(`Оплата прошла — ${planByCode(r.planCode)?.name ?? 'тариф'} подключён`); }
      else if (r.status === 'pending') toast('Банк ещё подтверждает платёж — тариф включится сам, бот напишет');
      else if (r.status === 'canceled') toast('Платёж не прошёл — попробуйте ещё раз или другой картой');
    }).catch(() => undefined);
  }, [qc, toast]);

  async function subscribe(plan: Plan) {
    if (busy) return; // двойной тап — двойной платёж
    haptics.impact('light');
    // в Telegram оплачиваем на сайте: откроется браузер, вход — через бота одним касанием
    if (isTelegram() && live) {
      openExternal(`${window.location.origin}${self ? '/me/profile' : '/profile'}?billing=1&plan=${plan.code}&period=${period}`);
      toast('Оплата откроется в браузере — войди через Telegram и оплати картой или СБП');
      return;
    }
    setBusy(plan.code);
    try {
      const { checkoutUrl, paymentId, provider } = await api.createCheckout(plan.code, period);
      if (provider === 'yookassa' && checkoutUrl) {
        window.location.href = checkoutUrl;
        return; // уходим к ЮKassa — busy не сбрасываем
      }
      // нет реального провайдера (разработка) — тестовое подтверждение, а не притворство
      await api.confirmStubPayment(paymentId, plan.code, period);
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      toast(`${plan.name} подключён ✓`);
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      toast(code === 'NOT_AVAILABLE' ? 'Онлайн-оплата ещё не подключена — скоро'
        : code === 'TOO_MANY_CLIENTS' ? 'Клиентов уже больше, чем в этом тарифе — выбери тариф побольше'
        : errorText(e, 'Не удалось оформить тариф'));
    } finally {
      setBusy(null);
    }
  }

  // оплата ещё не подключена: «хочу» — в лист ожидания, бот напишет, когда откроется
  async function want(plan: Plan) {
    if (busy) return;
    haptics.impact('light');
    setBusy(plan.code);
    try {
      await api.joinProWaitlist(plan.code, period);
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      haptics.success();
      toast(self ? 'Записал — бот напишет, как только оплата откроется' : 'Записали — бот напишет, как только оплата откроется');
    } catch (e) {
      toast(errorText(e, 'Не получилось записать — попробуй ещё раз'));
    } finally {
      setBusy(null);
    }
  }

  async function resume() {
    try {
      await api.resumeSubscription();
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      toast('Автопродление снова включено');
    } catch (e) {
      toast(errorText(e));
    }
  }

  async function cancel() {
    const ok = await confirm({
      title: 'Отключить автопродление?',
      message: `Тариф доработает до ${sub?.currentPeriodEnd && sub.currentPeriodEnd !== '—' ? fmtDateLong(sub.currentPeriodEnd) : 'конца оплаченного'}, дальше — бесплатный. Включить снова можно в любой момент.`,
      confirmLabel: 'Отключить',
    });
    if (!ok) return;
    try {
      await api.cancelSubscription();
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      toast('Автопродление отключено');
    } catch (e) {
      toast(errorText(e));
    }
  }

  // отвязать карту (требование ЮKassa к автоплатежам): списаний больше не будет
  async function unlink() {
    const ok = await confirm({
      title: 'Отвязать карту?',
      message: `Карта удалится из Setly, автопродление выключится. Тариф доработает до ${sub?.currentPeriodEnd && sub.currentPeriodEnd !== '—' ? fmtDateLong(sub.currentPeriodEnd) : 'конца оплаченного'}, продлить можно будет новой оплатой.`,
      confirmLabel: 'Отвязать',
    });
    if (!ok) return;
    if (cardPreview) { toast('Это пример — карта не сохранена'); return; }
    try {
      await api.unlinkPaymentMethod();
      await qc.invalidateQueries({ queryKey: ['subscription'] });
      toast('Карта отвязана');
    } catch (e) {
      toast(errorText(e));
    }
  }

  const status = sub?.status;
  return (
    <Panel open onClose={close} title={self ? 'Setly Pro' : 'Тарифы'} subtitle={self ? 'ИИ-тренер, программы и еда по фото' : 'платите по числу клиентов, клиентам — бесплатно'}>
      {/* что сейчас: тариф, пробный период, клиенты */}
      {sub && (
        <Card className="bill-now">
          <div className="bill-now-row">
            <span className="bill-now-icon"><Icon name={self ? 'sparkles' : 'users'} size={20} /></span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{status === 'grace' ? 'Сейчас всё открыто' : current?.name ?? (self ? 'Бесплатно' : 'Бесплатный')}</b>
              <small>
                {[
                  status === 'trialing' && sub.trialEndsAt ? `пробный Pro до ${fmtDayMonth(sub.trialEndsAt)}` : '',
                  status === 'active' && sub.currentPeriodEnd !== '—' ? `${sub.cancelAtPeriodEnd ? 'до' : 'продлится'} ${fmtDayMonth(sub.currentPeriodEnd)}` : '',
                  status === 'grace' ? 'онлайн-оплату подключаем — пока ограничений нет'
                    : self ? (status === 'free' ? 'основа бесплатно навсегда' : '') : `клиентов ${sub.currentClients} из ${sub.maxClients}`,
                ].filter(Boolean).join(' · ')}
              </small>
            </span>
          </div>
          {!self && status !== 'grace' && sub.maxClients > 0 && (
            <div className="bill-meter" aria-hidden><i style={{ width: `${Math.min(100, (sub.currentClients / sub.maxClients) * 100)}%` }} /></div>
          )}
        </Card>
      )}

      {/* способ оплаты для автопродления — видно, какая карта, и отвязать одним касанием */}
      {(sub?.savedMethod || cardPreview) && (
        <Card style={{ marginTop: 10, display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="bill-now-icon"><Icon name="card" size={20} /></span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{sub?.savedMethod ?? 'Карта •• 4242'}</b>
            <small style={{ display: 'block', fontSize: 14, color: 'var(--text-mute)', marginTop: 1 }}>для автопродления</small>
          </span>
          <Button variant="surface" onClick={() => void unlink()} style={{ minHeight: 44, padding: '0 16px', flexShrink: 0 }}>Отвязать</Button>
        </Card>
      )}

      {/* первые 50 тренеров — −50 % навсегда */}
      {!self && discount > 0 && (
        <div className="bill-founding">
          <Icon name="trophy" size={18} />
          <span>Первым 50 тренерам — <b>−{discount} % навсегда</b>{sub?.foundingLeft ? `, осталось ${sub.foundingLeft} мест` : ''}. Цены ниже — уже со скидкой.</span>
        </div>
      )}

      <div style={{ margin: '14px 0 12px' }}>
        <Segmented
          options={[{ value: 'month', label: 'Помесячно' }, { value: 'year', label: self ? 'За год −45 %' : 'За год −20 %' }]}
          value={period}
          onChange={(v) => { haptics.selection(); setPeriod(v); }}
        />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {plansLoading && [1, 2, 3].map((i) => <Skeleton key={i} height={150} radius={16} />)}
        {!plansLoading && plans.map((plan) => {
          const isCurrent = sub?.planCode === plan.code && status !== 'trialing' && status !== 'grace';
          const tooSmall = !self && (sub?.currentClients ?? 0) > plan.maxClients;
          return (
            <PlanCard
              key={plan.code}
              picked={picked === plan.code && !isCurrent}
              plan={plan}
              period={period}
              discount={plan.priceMonthlyRub > 0 ? discount : 0}
              current={isCurrent}
              tooSmall={tooSmall}
              live={live}
              self={self}
              waitlisted={sub?.waitlisted ?? false}
              busy={busy === plan.code}
              onSubscribe={() => void (live ? subscribe(plan) : want(plan))}
            />
          );
        })}
      </div>

      <div className="bill-foot">
        {self
          ? 'Основа — бесплатно навсегда: журнал, программа, режим зала, привычки, восстановление. Pro добавляет ИИ.'
          : 'Клиентам ничего покупать не нужно.'}
        {' '}Оплата — картой или СБП через ЮKassa. Карта сохраняется для автопродления: тариф продлится сам, за 3 дня до годового бот напомнит. Отключить автопродление или отвязать карту можно здесь в любой момент.
        <span className="bill-docs">
          <LegalLink path="/legal">Условия и возврат</LegalLink> · <LegalLink path="/legal/oferta">Оферта</LegalLink> · <LegalLink path="/legal/privacy">Политика</LegalLink>
        </span>
      </div>
      {status === 'active' && !sub?.cancelAtPeriodEnd && (
        <Button variant="ghost" full onClick={() => void cancel()} style={{ marginTop: 8 }}>Отключить автопродление</Button>
      )}
      {status === 'active' && sub?.cancelAtPeriodEnd && sub?.savedMethod && (
        <Button variant="surface" full onClick={() => void resume()} style={{ marginTop: 8 }}>Включить автопродление</Button>
      )}
    </Panel>
  );
}

function PlanCard({ plan, picked, period, discount, current, tooSmall, live, self, waitlisted, busy, onSubscribe }: {
  plan: Plan; picked: boolean; period: Period; discount: number; current: boolean; tooSmall: boolean; live: boolean;
  self: boolean; waitlisted: boolean; busy: boolean; onSubscribe: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picked) return;
    // после того как панель выехала: во время въезда прокрутка не доезжает
    const t = window.setTimeout(() => ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 450);
    return () => window.clearTimeout(t);
  }, [picked]);
  const free = plan.priceMonthlyRub === 0;
  const price = planPrice(plan, period, discount);
  const full = planPrice(plan, period, 0);
  const perMonth = period === 'year' ? Math.round(price / 12) : price;
  const fullPerMonth = period === 'year' ? Math.round(full / 12) : full;
  return (
    <div ref={ref}>
    <Card className={current || picked ? 'bill-plan on' : 'bill-plan'}>
      {picked && <div className="bill-picked">Выбран в Telegram — осталось оплатить</div>}
      <div className="bill-plan-head">
        <span style={{ minWidth: 0 }}>
          <b className="bill-plan-name">{plan.name}</b>
          <small>{plan.audience === 'self' ? 'для себя' : `до ${plan.maxClients} клиентов`}</small>
        </span>
        <span className="bill-plan-price">
          {free ? <span className="bill-plan-sum"><b>Бесплатно</b></span> : (
            <>
              <span className="bill-plan-sum">
                {discount > 0 && <s aria-label={`без скидки ${rub(fullPerMonth)}`}>{rub(fullPerMonth)}</s>}
                <b>{rub(perMonth)}</b>
              </span>
              <small>в месяц{period === 'year' ? ` · ${rub(price)} за год` : ''}</small>
            </>
          )}
        </span>
      </div>
      <ul className="bill-features">
        {plan.features.map((f) => (
          <li key={f}><Icon name="check" size={14} strokeWidth={2.4} />{f}</li>
        ))}
      </ul>
      {current ? (
        <div className="bill-current"><Icon name="check" size={15} strokeWidth={2.6} />Ваш тариф</div>
      ) : free ? null : !live && waitlisted ? (
        // в листе ожидания — вместо кнопки отметка, как «Ваш тариф»
        <div className="bill-current"><Icon name="check" size={15} strokeWidth={2.6} />{self ? 'Ты в списке — бот напишет первым' : 'Вы в списке — бот напишет первым'}</div>
      ) : (
        <>
          <Button full onClick={onSubscribe} disabled={busy || tooSmall} variant={tooSmall ? 'surface' : undefined}>
            {busy ? (live ? 'Оформляю…' : 'Записываю…') : tooSmall ? 'Клиентов уже больше' : !live ? (self ? 'Хочу Pro' : 'Хочу этот тариф') : `Оформить · ${rub(price)}`}
          </Button>
          {!live && !tooSmall && <div className="bill-wait-note">Оплату подключаем — бот напишет, когда откроется</div>}
        </>
      )}
    </Card>
    </div>
  );
}
