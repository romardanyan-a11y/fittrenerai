import { ProgressPanel } from './panels/ProgressPanel.js';
import { useMyClient } from '../lib/me.js';

/** Вкладка «Прогресс» клиента — та же панель, что у тренера в карточке клиента, но экраном. */
export function MyProgressScreen() {
  const { clientId } = useMyClient();
  return <ProgressPanel asTab clientId={clientId} />;
}
