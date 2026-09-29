import { NutritionPanel } from './panels/NutritionPanel.js';
import { useMyClient } from '../lib/me.js';

/** Вкладка «Питание» клиента — та же панель, что у тренера в карточке клиента, но экраном. */
export function MyNutritionScreen() {
  const { clientId } = useMyClient();
  return <NutritionPanel asTab clientId={clientId} />;
}
