import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram } from '../../platform/telegram.js';
import { Panel, Card, Button, SectionTitle } from '../../components/ui.js';

const STEPS = [
  'Отправьте клиенту ссылку-приглашение.',
  'Он откроет её — приложение запустится и привяжет его к вам автоматически.',
  'Клиент появится в вашем списке — можно вести тренировки.',
];

export function InvitePanel() {
  const { close } = useOverlay();
  const toast = useApp((s) => s.toast);

  const { data: invite } = useQuery({ queryKey: ['invite'], queryFn: () => api.getInvite() });
  // miniAppLink надёжнее deeplink: инвайт-код доезжает до initData.start_param
  // и привязка происходит прямо при входе (не зависит от webhook бота)
  const link = invite?.miniAppLink ?? invite?.deeplink ?? '…';

  function copy() {
    navigator.clipboard.writeText(link).then(
      () => toast('Ссылка скопирована ✓'),
      () => toast('Не удалось скопировать'),
    );
  }

  return (
    <Panel open onClose={close} title="Пригласить клиента" subtitle="ссылка на бота">
      <SectionTitle>🔗 Ссылка-приглашение</SectionTitle>
      <div
        className="mono"
        style={{
          padding: '12px 14px',
          borderRadius: 12,
          border: '1px solid var(--line)',
          background: 'var(--surface-2)',
          fontSize: 12,
          wordBreak: 'break-all',
          color: 'var(--text-dim)',
        }}
      >
        {link}
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button variant="surface" full onClick={copy}>
          ⧉ Копировать
        </Button>
        <Button full onClick={() => shareToTelegram(link, 'Приглашение в FitTrenerAI')}>
          ✈ Отправить в Telegram
        </Button>
      </div>

      <SectionTitle>Как это работает</SectionTitle>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {STEPS.map((s, i) => (
          <Card key={i} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 12 }}>
            <span
              style={{
                width: 28,
                height: 28,
                borderRadius: 8,
                display: 'grid',
                placeItems: 'center',
                fontWeight: 800,
                fontSize: 14,
                background: 'var(--volt-soft)',
                color: 'var(--volt)',
                flexShrink: 0,
              }}
            >
              {i + 1}
            </span>
            <span style={{ fontSize: 13, lineHeight: 1.4 }}>{s}</span>
          </Card>
        ))}
      </div>
    </Panel>
  );
}
