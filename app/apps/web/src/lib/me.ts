import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { PREVIEW_CLIENT_ID } from '../components/TabBar.js';

/**
 * Своя карточка клиента. В превью тренера «глазами клиента» её нет (он не клиент) —
 * тогда показываем демо-карточку, как и на главной.
 */
export function useMyClient() {
  const { data: me, isLoading } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  return { me: me ?? null, clientId: me?.id ?? PREVIEW_CLIENT_ID, isLoading };
}
