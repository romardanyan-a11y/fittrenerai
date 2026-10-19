import type React from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { askPaymentDetails } from '../../lib/coachSettings.js';
import type { PackageInvoice } from '../../api/types.js';
import { fmtDateShort } from '../../lib/dates.js';
import { pluralRu, isPeriod, periodLabel, periodDaysLeft } from '@fit/domain';
import type { TrainingPackage } from '@fit/shared';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Pill, SectionTitle, Segmented, ListCard, ListRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/**
 * Продажа пакета тренировок «N занятий за X ₽» + история пакетов клиента.
 *
 * Пресеты — быстрый путь, а не единственный: число занятий вводится любое.
 * Раньше выбрать можно было только 5, 10 или 20, и пакет на 8 или 12 занятий
 * продать было нечем, хотя сервер их принимал всегда.
 */
const PRESETS = [
  { sessions: 5, price: 14000 },
  { sessions: 10, price: 25000 },
  { sessions: 20, price: 44000 },
];
/**
 * Абонемент на срок (владелец 08.10.2026: «у меня не пакет занятий, а на срок — платит за
 * месяц, год или другой промежуток»). Месяцы — календарные; «Свой» — любое число дней.
 */
const PERIODS = [
  { months: 1, price: 6000 },
  { months: 3, price: 16000 },
  { months: 12, price: 55000 },
];
type Period = { months?: number; days?: number };
const isPeriodPkg = (p: { periodMonths?: number | null; periodDays?: number | null; endsAt?: string | null }) =>
  !!p.endsAt || isPeriod({ months: p.periodMonths, days: p.periodDays });
/** «10 занятий» или «абонемент на 1 месяц» */
const pkgName = (p: { totalSessions: number; periodMonths?: number | null; periodDays?: number | null; endsAt?: string | null }) =>
  isPeriodPkg(p) ? `абонемент на ${periodLabel({ months: p.periodMonths, days: p.periodDays })}` : pluralRu(p.totalSessions, 'занятие', 'занятия', 'занятий');
const dayMonth = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });

export function PackagePanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();

  const [sessions, setSessions] = useState(10);
  const [price, setPrice] = useState(25000);
  // что продаём: занятия или срок
  const [kind, setKind] = useState<'sessions' | 'period'>('sessions');
  const [period, setPeriod] = useState<Period>({ months: 1 });
  const [customDays, setCustomDays] = useState(30);
  const periodInput = kind === 'period' ? (period.months ? { periodMonths: period.months } : { periodDays: customDays }) : {};
  const total = kind === 'period' ? 0 : sessions;
  const [autoDeduct, setAutoDeduct] = useState(true);
  const [saving, setSaving] = useState(false);
  // Как продаём: счёт уходит клиенту в Telegram и пакет включается после оплаты,
  // или деньги уже получены (наличные, перевод до разговора) — пакет сразу.
  const [mode, setMode] = useState<'invoice' | 'paid'>('invoice');

  const { data: history = [] } = useQuery({
    queryKey: ['packages', clientId],
    queryFn: () => api.getPackages(clientId),
  });
  const active = history.find((p) => p.status === 'active');
  const { data: settings } = useQuery({ queryKey: ['coach-settings'], queryFn: () => api.getCoachSettings() });
  // Пока есть неоплаченные счета, список обновляется сам: «клиент сообщил об
  // оплате» появляется без перезахода в панель.
  const { data: invoices = [] } = useQuery({
    queryKey: ['invoices', clientId],
    queryFn: () => api.getInvoices(clientId),
    refetchInterval: (q) => (q.state.data?.some((i) => i.status === 'sent' || i.status === 'claimed') ? 8000 : false),
  });

  async function sendInvoice() {
    if (!settings?.paymentDetails) {
      // реквизиты спрашиваем прямо здесь — без них счёт не имеет смысла
      const saved = await askPaymentDetails(qc, null);
      if (!saved) return;
    }
    setSaving(true);
    try {
      await api.createInvoice(clientId, { totalSessions: total, priceRub: price, ...periodInput });
      await qc.invalidateQueries({ queryKey: ['invoices', clientId] });
      toast('Счёт отправлен клиенту в Telegram ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось отправить счёт'));
    } finally {
      setSaving(false);
    }
  }

  async function confirmPaid(inv: PackageInvoice) {
    const ok = await confirm({
      title: `Подтвердить оплату ${inv.priceRub.toLocaleString('ru-RU')} ₽?`,
      message: active && !isPeriodPkg(active)
        ? 'Пакет активируется, текущий закроется (остаток не переносится). Клиент получит уведомление.'
        : active
        ? 'Новый срок начнётся сейчас, текущий абонемент закроется. Клиент получит уведомление.'
        : 'Пакет активируется, клиент получит уведомление в Telegram.',
      confirmLabel: 'Подтвердить', cancelLabel: 'Отмена',
    });
    if (!ok) return;
    try {
      await api.confirmInvoice(inv.id);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['invoices', clientId] }),
        qc.invalidateQueries({ queryKey: ['packages', clientId] }),
      ]);
      toast('Оплата подтверждена — пакет активен ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось подтвердить'));
    }
  }

  async function cancelInvoice(inv: PackageInvoice) {
    const ok = await confirm({ title: 'Отменить счёт?', message: 'Кнопка «Я оплатил» у клиента перестанет работать.', confirmLabel: 'Отменить счёт', cancelLabel: 'Оставить', danger: true });
    if (!ok) return;
    try {
      await api.cancelInvoice(inv.id);
      await qc.invalidateQueries({ queryKey: ['invoices', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось отменить'));
    }
  }

  async function sell() {
    if (active) {
      const left = active.totalSessions - active.usedSessions;
      const ok = await confirm({
        title: isPeriodPkg(active) ? 'Закрыть текущий абонемент?' : 'Закрыть текущий пакет?',
        message: isPeriodPkg(active)
          ? `Абонемент действует до ${active.endsAt ? dayMonth(active.endsAt) : '—'} — новый начнётся сегодня, а текущий закроется.`
          : left > 0
          ? `В текущем пакете осталось ${pluralRu(left, 'занятие', 'занятия', 'занятий')} — в новый ${left % 10 === 1 && left % 100 !== 11 ? 'оно не перенесётся' : 'они не перенесутся'}.`
          : 'Текущий пакет будет закрыт.',
        confirmLabel: 'Продать новый', cancelLabel: 'Отмена',
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await api.addPackage(clientId, { totalSessions: total, priceRub: price, autoDeduct: kind === 'period' ? false : autoDeduct, ...periodInput });
      await qc.invalidateQueries({ queryKey: ['packages', clientId] });
      toast(kind === 'period'
        ? `Абонемент на ${periodLabel(period.months ? { months: period.months } : { days: customDays })} продан ✓`
        : `Пакет на ${pluralRu(sessions, 'занятие', 'занятия', 'занятий')} продан ✓`);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить пакет'));
    } finally {
      setSaving(false);
    }
  }

  async function markSession(dir: 1 | -1) {
    if (!active) return;
    try {
      await api.markPackageSession(active.id, dir);
      await qc.invalidateQueries({ queryKey: ['packages', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось обновить'));
    }
  }

  return (
    <Panel open onClose={close} title="Пакет и абонемент" subtitle="занятия, срок и продления">
      {/* Карточка текущего пакета была в акцентной рамке с подсветкой — и внутри
          неё жила красная строка «пакет заканчивается». Рамка говорила «всё
          хорошо», текст — «пора продлевать»; два сигнала спорили. Рамку убрали:
          состояние показывают полоса и предупреждение, а зелёным на экране
          остаются только кнопки-действия. */}
      {active && isPeriodPkg(active) && <PeriodCard pkg={active} onMark={markSession} />}
      {active && !isPeriodPkg(active) && (
        <Card style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Текущий пакет</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
                куплен {fmtDateShort(active.purchasedAt)} · {active.priceRub.toLocaleString('ru-RU')} ₽
              </div>
            </div>
            {/* «осталось» словом: голое «2 из 10» читалось и как «проведено 2» (разбор 12.10.2026) */}
            <div style={{ flexShrink: 0, textAlign: 'right' }}>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>осталось</div>
              <div className="display" style={{ fontSize: 'var(--t-xl)', fontWeight: 650 }}>
                {active.totalSessions - active.usedSessions}
                <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', fontWeight: 600 }}> из {active.totalSessions}</span>
              </div>
            </div>
          </div>
          <ProgressBar used={active.usedSessions} total={active.totalSessions} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            {/* «Отменить отметку» в половину ширины не помещалось и ломалось на две
                строки. Отмена — редкое действие: ей хватает значка с коротким словом,
                а ширину забирает то, что нажимают каждое занятие. */}
            {/* «Снять» — понятнее «Отменить» (что отменить?); красная кнопка на экране одна —
                продать или выставить счёт, отметка — светлой (свежий разбор 08.10.2026) */}
            <Button
              variant="surface"
              disabled={active.usedSessions <= 0}
              onClick={() => markSession(-1)}
              aria-label="Снять последнюю отметку"
              style={{ minHeight: 44, fontSize: 'var(--t-sm)', padding: '0 12px', flexShrink: 0 }}
            >
              <Icon name="refresh" size={14} />
              Снять
            </Button>
            <Button
              variant="surface"
              full
              disabled={active.usedSessions >= active.totalSessions}
              onClick={() => markSession(1)}
              style={{ minHeight: 44, fontSize: 'var(--t-sm)', minWidth: 0 }}
            >
              <Icon name="check" size={16} strokeWidth={2.4} />
              Отметить занятие
            </Button>
          </div>
          <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.4 }}>
            Для занятий вне приложения — обычно пакет списывается сам при завершении тренировки.
          </div>
        </Card>
      )}

      {invoices.length > 0 && (
        <>
          <SectionTitle icon="send">Счета в Telegram</SectionTitle>
          <ListCard style={{ marginBottom: 4 }}>
            {invoices.map((inv, i) => (
              <InvoiceRow key={inv.id} inv={inv} first={i === 0} onConfirm={() => confirmPaid(inv)} onCancel={() => cancelInvoice(inv)} />
            ))}
          </ListCard>
        </>
      )}

      <SectionTitle>Продать</SectionTitle>
      <Card>
        {/* занятия или срок: кто-то продаёт «10 занятий», кто-то — «месяц», «год» */}
        <div style={{ marginBottom: 12 }}>
          <Segmented<'sessions' | 'period'>
            value={kind}
            onChange={(v) => { setKind(v); if (v === 'period') setPrice(PERIODS[0]!.price); else setPrice(25000); }}
            options={[
              { value: 'sessions', label: 'Пакет занятий' },
              { value: 'period', label: 'Абонемент на срок' },
            ]}
          />
        </div>
        <div style={{ marginBottom: 12 }}>
          <Segmented<'invoice' | 'paid'>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'invoice', label: 'Счёт в Telegram' },
              { value: 'paid', label: 'Уже оплачено' },
            ]}
          />
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            {mode === 'invoice'
              ? `Клиенту придёт счёт с вашими реквизитами и кнопкой «Я оплатил». ${kind === 'period' ? 'Абонемент' : 'Пакет'} включится, когда вы подтвердите оплату.`
              : `Деньги уже получены — ${kind === 'period' ? 'абонемент' : 'пакет'} активируется сразу.`}
          </div>
        </div>
        {kind === 'period' ? (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 8, marginBottom: 12 }}>
              {PERIODS.map((p) => {
                const on = period.months === p.months;
                return (
                  <button
                    key={p.months}
                    onClick={() => { setPeriod({ months: p.months }); setPrice(p.price); }}
                    aria-pressed={on}
                    style={{
                      minHeight: 56, padding: '8px 4px', borderRadius: 12, color: 'var(--text)',
                      border: on ? '1.5px solid var(--text)' : '1px solid var(--line)',
                      background: on ? 'var(--volt-soft)' : 'var(--surface-2)',
                    }}
                  >
                    <div className="display" style={{ fontWeight: 650, fontSize: 15 }}>{periodLabel({ months: p.months })}</div>
                    <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>{(p.price / 1000).toFixed(0)}к ₽</div>
                  </button>
                );
              })}
              <button
                onClick={() => setPeriod({})}
                aria-pressed={!period.months}
                style={{
                  minHeight: 56, padding: '8px 4px', borderRadius: 12, color: 'var(--text)',
                  border: !period.months ? '1.5px solid var(--text)' : '1px solid var(--line)',
                  background: !period.months ? 'var(--volt-soft)' : 'var(--surface-2)',
                }}
              >
                <div className="display" style={{ fontWeight: 650, fontSize: 15 }}>Свой</div>
                <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>в днях</div>
              </button>
            </div>
            {!period.months && (
              <>
                <label style={{ fontSize: 13, color: 'var(--text-dim)' }}>Срок, дней</label>
                <input
                  type="number"
                  min={1}
                  max={730}
                  value={customDays}
                  onChange={(e) => setCustomDays(Math.min(730, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
                  style={numberInput}
                  className="mono"
                />
              </>
            )}
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '-4px 0 12px', lineHeight: 1.5 }}>
              Занятия не считаются — абонемент действует до даты. Посещения видны в карточке; продление продолжит срок с конца текущего.
            </div>
          </>
        ) : (
        <>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {PRESETS.map((p) => (
            <button
              key={p.sessions}
              onClick={() => { setSessions(p.sessions); setPrice(p.price); }}
              style={{
                flex: 1, padding: '10px 6px', borderRadius: 12,
                border: sessions === p.sessions ? '1.5px solid var(--text)' : '1px solid var(--line)',
                background: sessions === p.sessions ? 'var(--volt-soft)' : 'var(--surface-2)',
              }}
            >
              <div className="display" style={{ fontWeight: 650, fontSize: 18 }}>{p.sessions}</div>
              <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{(p.price / 1000).toFixed(0)}к ₽</div>
            </button>
          ))}
        </div>
        <label style={{ fontSize: 13, color: 'var(--text-dim)' }}>Занятий в пакете</label>
        <input
          type="number"
          min={1}
          max={200}
          value={sessions}
          onChange={(e) => setSessions(Math.min(200, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
          style={numberInput}
          className="mono"
        />
        </>
        )}

        <label style={{ fontSize: 13, color: 'var(--text-dim)' }}>{kind === 'period' ? 'Цена абонемента, ₽' : 'Цена пакета, ₽'}</label>
        <input
          type="number"
          value={price}
          onChange={(e) => setPrice(Math.max(0, Number(e.target.value)))}
          style={numberInput}
          className="mono"
        />

        {/* Как списывать занятия. Раньше выбора не было: пакет всегда худел сам
            при завершении тренировки в приложении. Тренерам, которые ведут часть
            занятий офлайн или продают пакет консультаций, это ломало учёт.
            У пакета по счёту списание автоматическое — это умолчание для всех. */}
        {mode === 'paid' && kind === 'sessions' && (
        <>
        <label style={{ fontSize: 13, color: 'var(--text-dim)' }}>Списывать занятия</label>
        <div style={{ margin: '6px 0 12px' }}>
          <Segmented<'auto' | 'manual'>
            value={autoDeduct ? 'auto' : 'manual'}
            onChange={(v) => setAutoDeduct(v === 'auto')}
            options={[
              { value: 'auto', label: 'Автоматически' },
              { value: 'manual', label: 'Вручную' },
            ]}
          />
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            {autoDeduct
              ? 'Занятие спишется само, когда вы завершите тренировку в приложении.'
              : 'Пакет не будет меняться сам — отмечайте занятия кнопкой «Отметить занятие».'}
          </div>
        </div>
        </>
        )}
        {mode === 'invoice' ? (
          <Button full onClick={sendInvoice} disabled={saving || (kind === 'sessions' && sessions < 1) || price < 1}>
            {saving ? '…' : (
              <>
                <Icon name="send" size={16} />
                {`Отправить счёт · ${price.toLocaleString('ru-RU')} ₽`}
              </>
            )}
          </Button>
        ) : (
          <Button full onClick={sell} disabled={saving || (kind === 'sessions' && sessions < 1)}>
            {saving ? '…' : kind === 'period'
              ? `Продать абонемент на ${periodLabel(period.months ? { months: period.months } : { days: customDays })} за ${price.toLocaleString('ru-RU')} ₽`
              : `Продать ${pluralRu(sessions, 'занятие', 'занятия', 'занятий')} за ${price.toLocaleString('ru-RU')} ₽`}
          </Button>
        )}
        {mode === 'invoice' && settings?.paymentDetails && (
          <button
            onClick={() => void askPaymentDetails(qc, settings.paymentDetails)}
            style={{ display: 'block', marginTop: 8, padding: 0, background: 'none', border: 'none', textAlign: 'left', fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.45 }}
          >
            Реквизиты: {settings.paymentDetails} · <span style={{ color: 'var(--text)', fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: 3 }}>изменить</span>
          </button>
        )}
        {active && (
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 8 }}>
            {mode === 'invoice'
              ? `После подтверждения оплаты текущий ${isPeriodPkg(active) ? 'абонемент' : 'пакет'} закроется${isPeriodPkg(active) ? '' : ' (остаток не переносится)'}.`
              : `Текущий ${isPeriodPkg(active) ? 'абонемент' : 'пакет'} будет закрыт${isPeriodPkg(active) ? '' : ' (остаток не переносится)'}.`}
          </div>
        )}
      </Card>

      <SectionTitle>История</SectionTitle>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {history.map((p) => (
          <Card key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>
                {pkgName(p)} · {p.priceRub.toLocaleString('ru-RU')} ₽
              </div>
              <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
                {fmtDateShort(p.purchasedAt)}{p.endsAt ? ` — ${fmtDateShort(p.endsAt)}` : ''}
              </div>
            </div>
            <Pill
              color={p.status === 'active' ? 'var(--ready)' : p.status === 'exhausted' ? 'var(--fatigued)' : 'var(--text-mute)'}
              bg="var(--surface-2)"
            >
              {p.status === 'active'
                ? isPeriodPkg(p) ? `до ${p.endsAt ? dayMonth(p.endsAt) : '—'}` : `осталось ${p.totalSessions - p.usedSessions}`
                : p.status === 'exhausted' ? (isPeriodPkg(p) ? 'закончился' : 'исчерпан') : 'закрыт'}
            </Pill>
          </Card>
        ))}
        {history.length === 0 && <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>Пакетов ещё не было.</div>}
      </div>
    </Panel>
  );
}

/** Строка счёта: что продали, где он сейчас и что с ним можно сделать. */
function InvoiceRow({ inv, first, onConfirm, onCancel }: { inv: PackageInvoice; first: boolean; onConfirm: () => void; onCancel: () => void }) {
  const open = inv.status === 'sent' || inv.status === 'claimed';
  const claimed = inv.status === 'claimed';
  const statusText = {
    sent: `отправлен ${fmtDateShort(inv.createdAt)} · ждём оплату`,
    claimed: 'клиент сообщил об оплате — проверьте поступление',
    paid: `оплачен ${inv.paidAt ? fmtDateShort(inv.paidAt) : ''} · пакет активирован`,
    cancelled: 'отменён',
  }[inv.status];
  return (
    <ListRow first={first} style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8, background: claimed ? 'var(--volt-soft)' : undefined }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>
            {pkgName(inv)} · {inv.priceRub.toLocaleString('ru-RU')} ₽
          </div>
          <div style={{ fontSize: 'var(--t-xs)', marginTop: 2, color: claimed ? 'var(--text)' : 'var(--text-mute)', fontWeight: claimed ? 700 : 500 }}>
            {statusText}
          </div>
        </div>
        {!open && (
          <Pill color={inv.status === 'paid' ? 'var(--ready)' : 'var(--text-mute)'} bg="var(--surface-2)">
            {inv.status === 'paid' ? 'оплачен' : 'отменён'}
          </Pill>
        )}
      </div>
      {open && (
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="ghost" onClick={onCancel} style={{ minHeight: 44, padding: '0 12px', fontSize: 13.5 }}>Отменить счёт</Button>
          <Button variant={claimed ? 'volt' : 'surface'} onClick={onConfirm} style={{ flex: 1, minWidth: 0, minHeight: 44, padding: '0 12px', fontSize: 13.5 }}>
            <Icon name="check" size={14} strokeWidth={2.4} /> Подтвердить оплату
          </Button>
        </div>
      )}
    </ListRow>
  );
}

/**
 * Текущий абонемент на срок: до какого числа, сколько дней осталось и полоса прошедшего срока;
 * посещения — отметкой (как «Отметить занятие» у пакета, но без списания).
 */
function PeriodCard({ pkg, onMark }: { pkg: TrainingPackage; onMark: (dir: 1 | -1) => void }) {
  // полных дней после сегодняшнего: 8 окт → 8 нояб = 31; в последний день — 0, потом — меньше нуля
  const left = pkg.endsAt ? periodDaysLeft(`${pkg.endsAt}T23:59:59`) - 1 : -1;
  const start = new Date(`${pkg.purchasedAt}T00:00:00`).getTime();
  const end = pkg.endsAt ? new Date(`${pkg.endsAt}T23:59:59`).getTime() : start;
  const pct = end > start ? Math.min(100, Math.max(0, Math.round(((Date.now() - start) / (end - start)) * 100))) : 100;
  const soon = left <= 5;
  return (
    <Card style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Абонемент на {periodLabel({ months: pkg.periodMonths, days: pkg.periodDays })}</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
            до {pkg.endsAt ? dayMonth(pkg.endsAt) : '—'} · {pkg.priceRub.toLocaleString('ru-RU')} ₽ · посещений {pkg.usedSessions}
          </div>
        </div>
        <div className="display" style={{ fontSize: 'var(--t-xl)', fontWeight: 650, flexShrink: 0, textAlign: 'right' }}>
          {Math.max(0, left)}
          <span style={{ display: 'block', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', fontWeight: 600 }}>{pluralRu(Math.max(0, left), 'день', 'дня', 'дней').replace(/^\d+ /, '')}</span>
        </div>
      </div>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden', marginTop: 10 }}>
        <div style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: soon ? 'var(--fatigued)' : 'var(--text)' }} />
      </div>
      {soon && (
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--fatigued)', marginTop: 6, fontWeight: 600 }}>
          {left < 0 ? 'Абонемент закончился — время продлить' : left === 0 ? 'Сегодня последний день абонемента — время продлить' : 'Абонемент заканчивается — время предложить продление'}
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <Button variant="surface" disabled={pkg.usedSessions <= 0} onClick={() => onMark(-1)} aria-label="Снять последнюю отметку" style={{ minHeight: 44, fontSize: 'var(--t-sm)', padding: '0 12px', flexShrink: 0 }}>
          <Icon name="refresh" size={14} />
          Снять
        </Button>
        <Button variant="surface" full onClick={() => onMark(1)} style={{ minHeight: 44, fontSize: 'var(--t-sm)', minWidth: 0 }}>
          <Icon name="check" size={16} strokeWidth={2.4} />
          Отметить посещение
        </Button>
      </div>
    </Card>
  );
}

function ProgressBar({ used, total }: { used: number; total: number }) {
  const left = total - used;
  const pct = Math.min(100, Math.round((used / total) * 100));
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden' }}>
        <div style={{
          width: `${pct}%`, height: '100%', borderRadius: 3,
          background: left <= 2 ? 'var(--fatigued)' : 'var(--text)',
        }} />
      </div>
      {left <= 2 && (
        <div style={{ fontSize: 12, color: 'var(--fatigued)', marginTop: 6, fontWeight: 600 }}>
          <Icon name="warning" size={14} style={{ flexShrink: 0 }} />
          Пакет заканчивается — время предложить продление
        </div>
      )}
    </div>
  );
}

const numberInput: React.CSSProperties = {
  width: '100%', minHeight: 44, margin: '6px 0 12px', padding: '0 12px',
  borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)',
  color: 'var(--text)', fontSize: 15,
};
