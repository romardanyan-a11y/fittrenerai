import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { PREVIEW_CLIENT_ID } from '../components/TabBar.js';

/**
 * Своя карточка клиента. В превью тренера «глазами клиента» её нет (он не клиент) —
 * тогда показываем демо-карточку, как и на главной.
 */
export function useMyClient() {
  const { data: me, isLoading, isError, error, refetch } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  // демо-карточка — только когда сервер ответил «карточки нет»; пока грузится или нет связи — пусто
  return { me: me ?? null, clientId: me?.id ?? (me === null ? PREVIEW_CLIENT_ID : ''), isLoading, isError, error, refetch };
}
