import { useEffect, useState, type ReactNode } from 'react';
import { useMyClient } from '../lib/me.js';
import { LoadError } from './ui.js';

/** Пока своя карточка едет: сначала тишина, а если долго — говорим, что связь медленная. */
export function SlowLoading() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = window.setTimeout(() => setSlow(true), 5000);
    return () => window.clearTimeout(t);
  }, []);
  if (!slow) return null;
  return (
    <div role="status" style={{ padding: '96px 24px', textAlign: 'center', fontSize: 15, color: 'var(--text-mute)' }}>
      Связь медленная — загружаем
    </div>
  );
}

/**
 * Вкладки клиента строятся только на своей карточке. Не пришла — честный экран с «Повторить»,
 * а не запросы к демо-карточке и «Клиент не найден» (логи 30.10.2026).
 */
export function MyClientGate({ what, children }: { what: string; children: (clientId: string) => ReactNode }) {
  const { clientId, isLoading, isError, error, refetch } = useMyClient();
  if (clientId) return <>{children(clientId)}</>;
  if (isLoading) return <SlowLoading />;
  if (isError) {
    return (
      <div className="screen" style={{ paddingTop: 24 }}>
        <LoadError error={error} what={what} onRetry={() => void refetch()} />
      </div>
    );
  }
  return null;
}
