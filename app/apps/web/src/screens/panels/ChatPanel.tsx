import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel } from '../../components/ui.js';
import { ChatThread } from '../../components/ChatThread.js';
import { Icon } from '../../components/Icon.js';

/** Переписка с тренером панелью: у клиента — с главной и по кнопке «Ответить» из Telegram. */
export function ChatPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const viewer = useApp((s) => (s.viewRole === 'client' ? 'client' : 'coach'));
  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach(), enabled: viewer === 'client' });
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId), enabled: viewer === 'coach' && !!clientId });
  const other = viewer === 'client' ? coach?.name ?? 'Тренер' : client?.fullName ?? 'Клиент';
  // ИИ-тренер рядом с живым — у клиента на платном тарифе тренера (решение владельца 07.10.2026)
  const { data: ai } = useQuery({ queryKey: ['coach-chat-access', clientId], queryFn: () => api.getCoachChatAccess(clientId), enabled: viewer === 'client' && !!clientId, staleTime: 5 * 60_000 });
  const show = useOverlay((s) => s.show);
  return (
    <Panel
      open
      onClose={close}
      title={other}
      subtitle={viewer === 'client' ? 'твой тренер · ответ придёт сюда и в Telegram' : 'переписка с клиентом'}
      right={ai?.available ? (
        <button onClick={() => show('coach', { clientId })} aria-label="ИИ-тренер — ответит сразу" className="chat-ai-btn">
          <Icon name="sparkles" size={18} />
          ИИ
        </button>
      ) : undefined}
    >
      <ChatThread clientId={clientId} viewer={viewer} otherName={other} />
    </Panel>
  );
}
