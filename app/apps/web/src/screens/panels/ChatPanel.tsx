import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel } from '../../components/ui.js';
import { ChatThread } from '../../components/ChatThread.js';

/** Переписка с тренером панелью: у клиента — с главной и по кнопке «Ответить» из Telegram. */
export function ChatPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const viewer = useApp((s) => (s.viewRole === 'client' ? 'client' : 'coach'));
  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach(), enabled: viewer === 'client' });
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId), enabled: viewer === 'coach' && !!clientId });
  const other = viewer === 'client' ? coach?.name ?? 'Тренер' : client?.fullName ?? 'Клиент';
  return (
    <Panel open onClose={close} title={other} subtitle={viewer === 'client' ? 'твой тренер · ответ придёт сюда и в Telegram' : 'переписка с клиентом'}>
      <ChatThread clientId={clientId} viewer={viewer} otherName={other} />
    </Panel>
  );
}
