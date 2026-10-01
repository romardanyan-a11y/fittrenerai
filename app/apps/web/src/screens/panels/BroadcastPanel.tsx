import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { errorText } from '../../lib/errors.js';
import { pluralRu } from '@fit/domain';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, SectionTitle, Skeleton, TextField, ListCard, ListRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

const CONFIRM_THRESHOLD = 5; // рассылку от 5 получателей подтверждаем — случайный «выбрать всех» не должен уйти молча

/** Массовая рассылка: одно сообщение выбранным клиентам через Telegram. */
export function BroadcastPanel() {
  const { close, ctx } = useOverlay();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const prompt = useApp((s) => s.prompt);
  const qc = useQueryClient();

  const { data: clients = [], isLoading } = useQuery({ queryKey: ['clients', ''], queryFn: () => api.listClients() });
  const { data: templates = [] } = useQuery({ queryKey: ['broadcast-templates'], queryFn: () => api.getBroadcastTemplates() });
  const [search, setSearch] = useState('');
  // открыли с готовым адресатом и текстом (например, поздравление с днём рождения)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(Array.isArray(ctx.clientIds) ? (ctx.clientIds as string[]) : []));
  const [text, setText] = useState(typeof ctx.text === 'string' ? ctx.text : '');
  const [sending, setSending] = useState(false);

  async function saveTemplate() {
    if (!text.trim()) { toast('Сначала напишите сообщение'); return; }
    const title = await prompt({ title: 'Название шаблона', placeholder: 'Напоминание об оплате', confirmLabel: 'Сохранить' });
    if (!title || !title.trim()) return;
    try {
      await api.saveBroadcastTemplate(title.trim(), text.trim());
      await qc.invalidateQueries({ queryKey: ['broadcast-templates'] });
      toast('Шаблон сохранён ✓');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить шаблон'));
    }
  }

  async function removeTemplate(id: string) {
    const ok = await confirm({ title: 'Удалить шаблон?', danger: true, confirmLabel: 'Удалить' });
    if (!ok) return;
    try {
      await api.deleteBroadcastTemplate(id);
      await qc.invalidateQueries({ queryKey: ['broadcast-templates'] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  const filtered = search.trim()
    ? clients.filter((c) => c.fullName.toLowerCase().includes(search.trim().toLowerCase()))
    : clients;
  const allSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  function toggle(id: string) {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }
  function toggleAll() {
    setSelected((prev) => {
      if (allSelected) {
        const n = new Set(prev);
        filtered.forEach((c) => n.delete(c.id));
        return n;
      }
      return new Set([...prev, ...filtered.map((c) => c.id)]);
    });
  }

  async function send() {
    if (selected.size === 0) { toast('Выберите хотя бы одного клиента'); return; }
    if (!text.trim()) { toast('Напишите сообщение'); return; }
    if (selected.size >= CONFIRM_THRESHOLD) {
      const ok = await confirm({
        title: `Отправить ${pluralRu(selected.size, 'клиенту', 'клиентам', 'клиентам')}?`,
        message: 'Сообщение уйдёт всем выбранным в Telegram прямо сейчас.',
        confirmLabel: 'Отправить', cancelLabel: 'Отмена', danger: false,
      });
      if (!ok) return;
    }
    setSending(true);
    try {
      const r = await api.broadcast([...selected], text.trim());
      const tail = r.noTelegram > 0 ? ` · ${r.noTelegram} без Telegram` : '';
      toast(`Отправлено ${r.sent} из ${r.total}${tail} ✓`);
      setText('');
      setSelected(new Set());
      close();
    } catch (e) {
      toast(errorText(e, 'Не удалось отправить рассылку'));
    } finally {
      setSending(false);
    }
  }

  return (
    <Panel open onClose={close} title="Рассылка клиентам" subtitle="одно сообщение — всем выбранным">
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder="Например: Друзья, завтра зал работает до 20:00 — планируйте тренировки заранее 💪"
        rows={4}
        maxLength={2000}
        style={{
          width: '100%', padding: '11px 14px', borderRadius: 12, border: '1px solid var(--line)',
          background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontFamily: 'inherit',
          resize: 'vertical', minHeight: 90,
        }}
      />

      {/* сохранённые заготовки: тап — подставить в поле, ✕ — удалить */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 10 }}>
        {templates.map((t) => (
          <span
            key={t.id}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 10px', borderRadius: 999,
              background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 12, fontWeight: 700,
            }}
          >
            <button
              onClick={() => setText(t.text)}
              style={{ background: 'none', border: 'none', color: 'var(--text)', fontWeight: 700, fontSize: 12, padding: 0 }}
            >
              {t.title}
            </button>
            <button
              onClick={() => removeTemplate(t.id)}
              aria-label="Удалить шаблон"
              style={{ background: 'none', border: 'none', color: 'var(--text-mute)', display: 'grid', placeItems: 'center', padding: 0, lineHeight: 1 }}
            >
              <Icon name="close" size={15} strokeWidth={2.2} />
            </button>
          </span>
        ))}
        <button
          onClick={saveTemplate}
          style={{ padding: '6px 10px', borderRadius: 999, background: 'none', border: '1px dashed var(--line)', color: 'var(--volt-text)', fontSize: 12, fontWeight: 700 }}
        >
          + Сохранить шаблон
        </button>
      </div>

      {clients.length > 5 && (
        <TextField
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Поиск по имени"
          style={{ marginTop: 12 }}
        />
      )}

      <SectionTitle
        action={filtered.length > 0 ? (
          <button onClick={toggleAll} style={{ fontSize: 13, fontWeight: 700, color: 'var(--volt-text)', background: 'none', border: 'none' }}>
            {allSelected ? 'Снять всех' : 'Выбрать всех'}
          </button>
        ) : undefined}
      >
        Кому ({selected.size})
      </SectionTitle>

      {isLoading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {[1, 2, 3].map((i) => <Skeleton key={i} height={58} radius={16} />)}
        </div>
      )}

      {/* Список получателей был стопкой карточек, у выбранных загоралась ещё и
          акцентная рамка вокруг всей карточки. Отметка — это галочка; рамка
          вокруг строки добавляла второй сигнал о том же и рябила при выборе
          нескольких. Один список, выделение — заливкой строки. */}
      {!isLoading && (
        <ListCard>
          {filtered.map((c, i) => {
            const on = selected.has(c.id);
            return (
              <ListRow
                key={c.id}
                first={i === 0}
                onClick={() => toggle(c.id)}
                style={{ background: on ? 'var(--volt-soft)' : undefined }}
              >
                <span style={{
                  width: 22, height: 22, borderRadius: 6, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: on ? 'var(--volt)' : 'var(--surface-2)', color: 'var(--volt-ink)',
                  border: on ? 'none' : '1px solid var(--line)',
                }}>
                  {on && <Icon name="check" size={14} strokeWidth={2.6} />}
                </span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{c.fullName}</div>
                  <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 1 }}>{c.primaryGoal ?? '—'}</div>
                </div>
              </ListRow>
            );
          })}
          {filtered.length === 0 && (
            <ListRow first>
              <span style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
                {search ? 'Никого не нашлось.' : 'Нет клиентов для рассылки.'}
              </span>
            </ListRow>
          )}
        </ListCard>
      )}

      <div style={{ fontSize: 11, color: 'var(--text-mute)', margin: '12px 0', lineHeight: 1.5 }}>
        Сообщение придёт в Telegram только тем клиентам, кто зашёл в приложение по вашей ссылке-приглашению.
      </div>
      {/* Пока никто не выбран, отправлять нечего — кнопка гаснет. Раньше она
          горела зелёным при «Отправить (0)» и обещала действие, которого нет. */}
      <Button full disabled={sending || selected.size === 0} onClick={send} style={{ minHeight: 50 }}>
        {sending ? 'Отправляю…' : (
          <>
            <Icon name="send" size={16} />
            {`Отправить (${selected.size})`}
          </>
        )}
      </Button>
    </Panel>
  );
}
