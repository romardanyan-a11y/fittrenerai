import { ProgressPanel } from './panels/ProgressPanel.js';
import { MyClientGate } from '../components/MyClientGate.js';

/** Вкладка «Прогресс» клиента — та же панель, что у тренера в карточке клиента, но экраном. */
export function MyProgressScreen() {
  return <MyClientGate what="прогресс">{(clientId) => <ProgressPanel asTab clientId={clientId} />}</MyClientGate>;
}
