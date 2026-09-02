import type React from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { fmtDateShort } from '../../lib/dates.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Pill, SectionTitle, Segmented } from '../../components/ui.js';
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

  const { data: history = [] } = useQuery({
    queryKey: ['packages', clientId],
    queryFn: () => api.getPackages(clientId),
  });
  const active = history.find((p) => p.status === 'active');

  async function sell() {
    if (active) {
      const left = active.totalSessions - active.usedSessions;
      const ok = await confirm({
        title: 'Закрыть текущий пакет?',
        message: left > 0
          ? `Останутся неиспользованными ${left} занятий из текущего пакета — они не переносятся в новый.`
          : 'Текущий пакет будет закрыт.',
        confirmLabel: 'Продать новый', cancelLabel: 'Отмена',
      });
      if (!ok) return;
    }
    setSaving(true);
    try {
      await api.addPackage(clientId, { totalSessions: sessions, priceRub: price, autoDeduct });
      await qc.invalidateQueries({ queryKey: ['packages', clientId] });
      toast(`Пакет ${sessions} занятий продан ✓`);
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

      <SectionTitle>Продать новый пакет</SectionTitle>
      <Card>
        <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
          {PRESETS.map((p) => (
            <button
              key={p.sessions}
              onClick={() => { setSessions(p.sessions); setPrice(p.price); }}
              style={{
                flex: 1, padding: '10px 6px', borderRadius: 12,
                border: sessions === p.sessions ? '1.5px solid var(--volt)' : '1px solid var(--line)',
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
            занятий офлайн или продают пакет консультаций, это ломало учёт. */}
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
        <Button full onClick={sell} disabled={saving || sessions < 1}>
          {saving ? '…' : `Продать ${sessions} занятий за ${price.toLocaleString('ru-RU')} ₽`}
        </Button>
        {active && (
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
            Текущий пакет будет закрыт (остаток не переносится).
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

function ProgressBar({ used, total }: { used: number; total: number }) {
  const left = total - used;
  const pct = Math.min(100, Math.round((used / total) * 100));
  return (
    <div style={{ marginTop: 10 }}>
      <div style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden' }}>
        <div style={{
          width: `${pct}%`, height: '100%', borderRadius: 3,
          background: left <= 2 ? 'var(--fatigued)' : 'var(--volt)',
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
