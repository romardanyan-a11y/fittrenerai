import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { Panel } from '../../components/ui.js';
import { BodyRecoveryView } from '../../components/BodyRecovery.js';

/** «Тело» — большая карта восстановления (с главной клиента, по мини-карте). */
export function BodyPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const { data: client } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  return (
    <Panel open onClose={close} title="Тело" subtitle="карта восстановления">
      <BodyRecoveryView clientId={clientId} sex={client?.sex ?? null} />
    </Panel>
  );
}
