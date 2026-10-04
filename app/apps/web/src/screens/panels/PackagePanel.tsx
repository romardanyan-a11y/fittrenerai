import type React from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { askPaymentDetails } from '../../lib/coachSettings.js';
import type { PackageInvoice } from '../../api/types.js';
import { fmtDateShort } from '../../lib/dates.js';
import { pluralRu } from '@fit/domain';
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

export function PackagePanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();

  const [sessions, setSessions] = useState(10);
  const [price, setPrice] = useState(25000);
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
      await api.createInvoice(clientId, { totalSessions: sessions, priceRub: price });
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
      message: active
        ? 'Пакет активируется, текущий закроется (остаток не переносится). Клиент получит уведомление.'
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
        title: 'Закрыть текущий пакет?',
        message: left > 0
          ? `В текущем пакете осталось ${pluralRu(left, 'занятие', 'занятия', 'занятий')} — в новый ${left % 10 === 1 && left % 100 !== 11 ? 'оно не перенесётся' : 'они не перенесутся'}.`
          : 'Текущий пакет будет закрыт.',
        confirmLabel: 'Продать новый', cancelLabel: 'Отмена',
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await api.addPackage(clientId, { totalSessions: sessions, priceRub: price, autoDeduct });
      await qc.invalidateQueries({ queryKey: ['packages', clientId] });
      toast(`Пакет на ${pluralRu(sessions, 'занятие', 'занятия', 'занятий')} продан ✓`);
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
    <Panel open onClose={close} title="Пакет тренировок" subtitle="занятия и продления">
      {/* Карточка текущего пакета была в акцентной рамке с подсветкой — и внутри
          неё жила красная строка «пакет заканчивается». Рамка говорила «всё
          хорошо», текст — «пора продлевать»; два сигнала спорили. Рамку убрали:
          состояние показывают полоса и предупреждение, а зелёным на экране
          остаются только кнопки-действия. */}
      {active && (
        <Card style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Текущий пакет</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>
                куплен {fmtDateShort(active.purchasedAt)} · {active.priceRub.toLocaleString('ru-RU')} ₽
              </div>
            </div>
            <div className="display" style={{ fontSize: 'var(--t-xl)', fontWeight: 800, flexShrink: 0 }}>
              {active.totalSessions - active.usedSessions}
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', fontWeight: 600 }}> из {active.totalSessions}</span>
            </div>
          </div>
          <ProgressBar used={active.usedSessions} total={active.totalSessions} />
          <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
            {/* «Отменить отметку» в половину ширины не помещалось и ломалось на две
                строки. Отмена — редкое действие: ей хватает значка с коротким словом,
                а ширину забирает то, что нажимают каждое занятие. */}
            <Button
              variant="surface"
              disabled={active.usedSessions <= 0}
              onClick={() => markSession(-1)}
              style={{ minHeight: 40, fontSize: 'var(--t-sm)', padding: '0 12px', flexShrink: 0 }}
            >
              <Icon name="refresh" size={14} />
              Отменить
            </Button>
            <Button
              full
              disabled={active.usedSessions >= active.totalSessions}
              onClick={() => markSession(1)}
              style={{ minHeight: 40, fontSize: 'var(--t-sm)', minWidth: 0 }}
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

      <SectionTitle>Продать новый пакет</SectionTitle>
      <Card>
        <div style={{ marginBottom: 12 }}>
          <Segmented<'invoice' | 'paid'>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'invoice', label: 'Счёт в Telegram' },
              { value: 'paid', label: 'Уже оплачено' },
            ]}
          />
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            {mode === 'invoice'
              ? 'Клиенту придёт счёт с вашими реквизитами и кнопкой «Я оплатил». Пакет включится, когда вы подтвердите оплату.'
              : 'Деньги уже получены — пакет активируется сразу.'}
          </div>
        </div>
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
              <div className="display" style={{ fontWeight: 800, fontSize: 18 }}>{p.sessions}</div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{(p.price / 1000).toFixed(0)}к ₽</div>
            </button>
          ))}
        </div>
        <label style={{ fontSize: 12, color: 'var(--text-dim)' }}>Занятий в пакете</label>
        <input
          type="number"
          min={1}
          max={200}
          value={sessions}
          onChange={(e) => setSessions(Math.min(200, Math.max(1, Math.round(Number(e.target.value)) || 1)))}
          style={numberInput}
          className="mono"
        />

        <label style={{ fontSize: 12, color: 'var(--text-dim)' }}>Цена пакета, ₽</label>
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
        {mode === 'paid' && (
        <>
        <label style={{ fontSize: 12, color: 'var(--text-dim)' }}>Списывать занятия</label>
        <div style={{ margin: '6px 0 12px' }}>
          <Segmented<'auto' | 'manual'>
            value={autoDeduct ? 'auto' : 'manual'}
            onChange={(v) => setAutoDeduct(v === 'auto')}
            options={[
              { value: 'auto', label: 'Автоматически' },
              { value: 'manual', label: 'Вручную' },
            ]}
          />
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            {autoDeduct
              ? 'Занятие спишется само, когда вы завершите тренировку в приложении.'
              : 'Пакет не будет меняться сам — отмечайте занятия кнопкой «Отметить занятие».'}
          </div>
        </div>
        </>
        )}
        {mode === 'invoice' ? (
          <Button full onClick={sendInvoice} disabled={saving || sessions < 1 || price < 1}>
            {saving ? '…' : (
              <>
                <Icon name="send" size={16} />
                {`Отправить счёт · ${price.toLocaleString('ru-RU')} ₽`}
              </>
            )}
          </Button>
        ) : (
          <Button full onClick={sell} disabled={saving || sessions < 1}>
            {saving ? '…' : `Продать ${pluralRu(sessions, 'занятие', 'занятия', 'занятий')} за ${price.toLocaleString('ru-RU')} ₽`}
          </Button>
        )}
        {mode === 'invoice' && settings?.paymentDetails && (
          <button
            onClick={() => void askPaymentDetails(qc, settings.paymentDetails)}
            style={{ display: 'block', marginTop: 8, padding: 0, background: 'none', border: 'none', textAlign: 'left', fontSize: 11, color: 'var(--text-mute)', lineHeight: 1.45 }}
          >
            Реквизиты: {settings.paymentDetails} · <span style={{ color: 'var(--text)', fontWeight: 700, textDecoration: 'underline', textUnderlineOffset: 3 }}>изменить</span>
          </button>
        )}
        {active && (
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
            {mode === 'invoice'
              ? 'После подтверждения оплаты текущий пакет закроется (остаток не переносится).'
              : 'Текущий пакет будет закрыт (остаток не переносится).'}
          </div>
        )}
      </Card>

      <SectionTitle>История</SectionTitle>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {history.map((p) => (
          <Card key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 700, fontSize: 13 }}>
                {p.totalSessions} занятий · {p.priceRub.toLocaleString('ru-RU')} ₽
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>{fmtDateShort(p.purchasedAt)}</div>
            </div>
            <Pill
              color={p.status === 'active' ? 'var(--ready)' : p.status === 'exhausted' ? 'var(--fatigued)' : 'var(--text-mute)'}
              bg="var(--surface-2)"
            >
              {p.status === 'active' ? `осталось ${p.totalSessions - p.usedSessions}` : p.status === 'exhausted' ? 'исчерпан' : 'закрыт'}
            </Pill>
          </Card>
        ))}
        {history.length === 0 && <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Пакетов ещё не было.</div>}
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
          <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>
            {inv.totalSessions} занятий · {inv.priceRub.toLocaleString('ru-RU')} ₽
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
          <Button variant="ghost" onClick={onCancel} style={{ minHeight: 38, padding: '0 12px', fontSize: 12.5 }}>Отменить</Button>
          <Button variant={claimed ? 'volt' : 'surface'} onClick={onConfirm} style={{ flex: 1, minWidth: 0, minHeight: 38, padding: '0 12px', fontSize: 12.5 }}>
            <Icon name="check" size={14} strokeWidth={2.4} /> Подтвердить оплату
          </Button>
        </div>
      )}
    </ListRow>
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
        <div style={{ fontSize: 11, color: 'var(--fatigued)', marginTop: 6, fontWeight: 700 }}>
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
