import { useQuery } from '@tanstack/react-query';
import { APP_NAME } from '@fit/shared';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { haptics, shareToTelegram } from '../platform/telegram.js';
import { Button } from './ui.js';
import { Icon } from './Icon.js';

/**
 * Клиент заведён вручную и ещё не в Setly: программу, напоминания и отчёты он не видит. Ссылка —
 * на эту карточку: по ней человек привязывается к ней (с анкетой, травмами и программой), а не
 * появляется у тренера второй карточкой, как по общей ссылке-приглашению.
 */
export function ClientConnectCard({ clientId, name }: { clientId: string; name: string }) {
  const toast = useApp((s) => s.toast);
  const { data } = useQuery({ queryKey: ['client-invite', clientId], queryFn: () => api.getClientInvite(clientId), staleTime: 60_000 });
  if (!data || data.connected || !data.deeplink) return null;
  const first = name.split(' ')[0] || name;
  const link = data.deeplink;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      haptics.success();
      toast('Ссылка скопирована');
    } catch {
      toast(link);
    }
  }

  return (
    <div className="client-connect">
      <div className="client-connect-head">
        <span className="client-connect-icon" aria-hidden><Icon name="link" size={18} /></span>
        <span style={{ minWidth: 0 }}>
          <b>{first} ещё не в {APP_NAME}</b>
          <small>Пришлите ссылку — программа, напоминания и отчёты появятся у клиента в Telegram. Привяжется эта же карточка, со всем, что вы внесли.</small>
        </span>
      </div>
      <div className="client-connect-actions">
        {/* как подсказка (DESIGN.md, Cards → Hint): кнопки второстепенные — главное действие экрана своё */}
        <Button full variant="surface" onClick={() => shareToTelegram(link, `${first}, это ваша ссылка в ${APP_NAME}: программа и тренировки — здесь`)}>Отправить ссылку</Button>
        <Button variant="surface" onClick={() => void copy()} aria-label="Скопировать ссылку"><Icon name="copy" size={18} /></Button>
      </div>
    </div>
  );
}
