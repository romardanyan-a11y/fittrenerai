import type React from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import type { Sex, ExperienceLevel, Environment } from '@fit/shared';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram } from '../../platform/telegram.js';
import { copyLink } from '../../lib/clipboard.js';
import { Panel, Card, Button, Segmented, SectionTitle, ListCard, ListRow } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { APP_NAME } from '@fit/shared';

const STEPS = [
  'Отправьте клиенту ссылку-приглашение.',
  'Он откроет саму ссылку из переписки и нажмёт «Запустить» — привязка произойдёт сама. Если он просто напишет боту, приглашение не подхватится — пришлите ссылку ещё раз.',
  'Клиент нажмёт «Открыть» и попадёт в своё приложение. Он уже в вашем списке.',
];

export function InvitePanel() {
  const { close } = useOverlay();
  const [mode, setMode] = useState<'invite' | 'manual'>('invite');

  return (
    <Panel open onClose={close} title="Добавить клиента" subtitle="по ссылке или вручную">
      <Segmented<'invite' | 'manual'>
        value={mode}
        onChange={setMode}
        options={[
          { value: 'invite', label: 'По ссылке' },
          { value: 'manual', label: 'Вручную' },
        ]}
      />
      <div style={{ marginTop: 14 }}>
        {mode === 'invite' ? <InviteTab /> : <ManualTab onDone={close} />}
      </div>
    </Panel>
  );
}

/* ------------------------------- приглашение по ссылке ------------------------------- */
function InviteTab() {
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const [rotating, setRotating] = useState(false);
  const { data: invite, isLoading } = useQuery({ queryKey: ['invite'], queryFn: () => api.getInvite() });
  // deeplink (?start=) вместо ?startapp=: открывает чат с ботом → «Запустить» → привязка
  // на сервере. Надёжнее Main Mini App, который у части клиентов даёт «Произошла ошибка».
  const link = invite?.deeplink ?? invite?.miniAppLink ?? '…';

  // ссылка утекла или ушла не тому: по старой больше никто не подключится
  async function rotate() {
    const ok = await confirm({
      title: 'Сменить ссылку?',
      message: 'Общая ссылка и код перестанут работать: по ним никто больше не подключится. Клиенты, которые уже у вас, останутся. Тем, кого ещё ждёте, отправьте новую. Личные ссылки из карточек клиентов, которых вы завели сами, продолжат работать.',
      confirmLabel: 'Сменить',
      cancelLabel: 'Оставить',
      danger: false,
    });
    if (!ok) return;
    setRotating(true);
    try {
      qc.setQueryData(['invite'], await api.rotateInvite());
      toast('Ссылка сменена, старая общая больше не работает');
    } catch {
      toast('Не удалось сменить ссылку');
    } finally {
      setRotating(false);
    }
  }

  return (
    <>
      <SectionTitle icon="link">Ссылка-приглашение</SectionTitle>
      <div
        className="mono"
        style={{
          padding: '12px 14px', borderRadius: 12, border: '1px solid var(--line)',
          background: 'var(--surface-2)', fontSize: 13, wordBreak: 'break-all', color: 'var(--text-dim)',
        }}
      >
        {link}
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="surface" full disabled={isLoading} onClick={() => copyLink(link, toast)}>
          <Icon name="copy" size={15} />
          Копировать
        </Button>
        <Button full disabled={isLoading} onClick={() => shareToTelegram(link, `Приглашение в ${APP_NAME}`)}>
          <Icon name="send" size={15} />
          Отправить
        </Button>
      </div>

      {/* короткий код — продиктовать голосом или на тренировке: клиент вводит его сам */}
      {invite?.spokenCode && (
        <>
          <SectionTitle>Или код</SectionTitle>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              className="mono"
              aria-label="Код приглашения"
              style={{ flex: 1, minWidth: 0, padding: '12px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 18, fontWeight: 650, letterSpacing: 1, overflowWrap: 'anywhere' }}
            >
              {invite.spokenCode.replace(/^(...)(...)$/, '$1 $2')}
            </div>
            <Button variant="surface" onClick={() => copyLink(invite.spokenCode!, toast)} aria-label="Копировать код">
              <Icon name="copy" size={15} />
            </Button>
          </div>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.45 }}>
            Клиент вводит его в приложении: «Я → Появился тренер?», а если у него уже есть тренер — «Я → Сменить тренера».
          </div>
        </>
      )}

      <Button variant="surface" full disabled={isLoading || rotating} onClick={() => void rotate()} style={{ marginTop: 14 }}>
        <Icon name="refresh" size={15} />
        {rotating ? 'Меняю…' : 'Сменить ссылку'}
      </Button>
      <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.45 }}>
        Если ссылка попала не к тем людям. Старая перестанет работать, клиенты останутся.
      </div>

      {/* Код доезжает до нас, только когда клиент открывает ИМЕННО эту ссылку.
          Если он уже запускал бота раньше и просто нажал «Начать» в чате — код
          не передаётся, и человек попадает в приложение как незнакомец: у него
          спрашивают, тренер он или клиент. Предупреждаем об этом заранее — это
          дешевле, чем разбираться потом. */}
      {/* «важно: открыть саму ссылку» — теперь во втором шаге «Как это работает»: одно объяснение, а не два подряд */}

      <SectionTitle>Как это работает</SectionTitle>
      {/* Инструкция была тремя карточками с тремя акцентными номерами. Это
          нумерованный список, а не три отдельные сущности: одна поверхность,
          номера нейтральные — акцент на экране уже занят кнопкой «Отправить». */}
      <ListCard>
        {STEPS.map((s, i) => (
          <ListRow key={i} first={i === 0} style={{ alignItems: 'flex-start' }}>
            <span
              className="mono"
              style={{
                width: 26, height: 26, borderRadius: 8, display: 'grid', placeItems: 'center',
                fontWeight: 650, fontSize: 'var(--t-sm)', flexShrink: 0,
                background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
              }}
            >
              {i + 1}
            </span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', lineHeight: 1.45 }}>{s}</span>
          </ListRow>
        ))}
      </ListCard>
    </>
  );
}

/* ------------------------------- ручное добавление ------------------------------- */
function ManualTab({ onDone }: { onDone: () => void }) {
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const { show } = useOverlay();
  const qc = useQueryClient();
  const nav = useNavigate();

  const [fullName, setFullName] = useState('');
  const [sex, setSex] = useState<Sex>('male');
  const [goal, setGoal] = useState('');
  const [level, setLevel] = useState<ExperienceLevel>('beginner');
  const [environment, setEnvironment] = useState<Environment>('gym');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  async function create() {
    if (!fullName.trim()) { toast('Укажите имя клиента'); return; }
    setSaving(true);
    try {
      const c = await api.createClient({
        fullName: fullName.trim(),
        sex, experienceLevel: level, environment,
        primaryGoal: goal.trim() || undefined,
      });
      // Травмы — не в текстовое поле карточки (его не читает ИИ), а в ограничения:
      // по строке на запись, как их потом показывает и правит карточка клиента.
      const lines = notes.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        try {
          await api.createConstraint(c.id, { type: 'note', description: line.slice(0, 300) });
        } catch { /* клиент уже создан — ограничение тренер допишет в карточке */ }
      }
      await qc.invalidateQueries({ queryKey: ['clients'] });
      toast(`${c.fullName} добавлен ✓`);
      onDone();
      nav(`/clients/${c.id}`);
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      if (code === 'LIMIT_REACHED') {
        // места кончились — сразу к тарифам, а не тупик «достигнут лимит»
        const go = await confirm({ title: 'Места на тарифе заняты', message: 'Чтобы добавить ещё клиента, перейдите на тариф побольше.', confirmLabel: 'Тарифы', cancelLabel: 'Не сейчас', danger: false });
        if (go) show('billing');
      } else toast('Не удалось добавить клиента');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <SectionTitle icon="user">Имя клиента</SectionTitle>
      <input
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        placeholder="Например: Анна Соколова"
        autoFocus
        style={inputStyle}
      />

      <SectionTitle>Пол</SectionTitle>
      <Segmented<Sex>
        value={sex}
        onChange={setSex}
        options={[{ value: 'male', label: 'Мужчина' }, { value: 'female', label: 'Женщина' }]}
      />

      <SectionTitle icon="target">Цель</SectionTitle>
      <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Похудение, набор массы, рельеф…" style={inputStyle} />

      <SectionTitle icon="chart">Уровень</SectionTitle>
      <Segmented<ExperienceLevel>
        value={level}
        onChange={setLevel}
        options={[
          { value: 'beginner', label: 'Новичок' },
          { value: 'intermediate', label: 'Средний' },
          { value: 'advanced', label: 'Опытный' },
        ]}
      />

      <SectionTitle icon="pin">Где тренируется</SectionTitle>
      <Segmented<Environment>
        value={environment}
        onChange={setEnvironment}
        options={[
          { value: 'home', label: 'Дом' },
          { value: 'studio', label: 'Студия' },
          { value: 'gym', label: 'Зал' },
        ]}
      />

      <SectionTitle icon="warning">Травмы и ограничения</SectionTitle>
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        placeholder={'Каждое с новой строки, например:\nболит правое плечо\nне делать становую'}
        rows={3}
        style={{ ...inputStyle, resize: 'vertical', minHeight: 74 }}
      />

      <Button full disabled={saving || !fullName.trim()} onClick={create} style={{ marginTop: 16, minHeight: 50 }}>
        {saving ? 'Добавляю…' : (
          <>
            <Icon name="plus" size={16} strokeWidth={2.2} />
            Добавить клиента
          </>
        )}
      </Button>
      <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.5 }}>
        Клиент без Telegram: вы ведёте его карточку сами. Позже сможете отправить приглашение из этой же панели, чтобы он получил доступ к своему кабинету.
      </div>
    </>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '11px 14px',
  borderRadius: 12,
  border: '1px solid var(--line)',
  background: 'var(--surface)',
  color: 'var(--text)',
  fontSize: 14,
  fontFamily: 'inherit',
};
