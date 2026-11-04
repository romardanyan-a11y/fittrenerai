import { NutritionPanel } from './panels/NutritionPanel.js';
import { MyClientGate } from '../components/MyClientGate.js';

/** Вкладка «Питание» клиента — та же панель, что у тренера в карточке клиента, но экраном. */
export function MyNutritionScreen() {
  return <MyClientGate what="питание">{(clientId) => <NutritionPanel asTab clientId={clientId} />}</MyClientGate>;
}
