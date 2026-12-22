import { useEffect, useState } from 'react';
import { readStorage, writeStorageSilently } from '../services/storage';

export function useCachedDashboardData<T>(key: string, load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(() => readStorage<T | null>(key, null));
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    let requestId = 0;

    const refresh = async () => {
      const currentRequest = ++requestId;
      setStatus('loading');
      try {
        const nextData = await load();
        if (!active || currentRequest !== requestId) return;
        try {
          writeStorageSilently(key, nextData);
        } catch (error) {
          console.warn('Não foi possível salvar o cache do dashboard:', error);
        }
        setData(nextData);
        setStatus('ready');
      } catch (error) {
        if (!active || currentRequest !== requestId) return;
        console.error('Não foi possível atualizar o dashboard:', error);
        setStatus('error');
      }
    };

    void refresh();
    window.addEventListener('nexvg-storage-update', refresh);
    window.addEventListener('nexvg-expenses-update', refresh);
    return () => {
      active = false;
      window.removeEventListener('nexvg-storage-update', refresh);
      window.removeEventListener('nexvg-expenses-update', refresh);
    };
  }, [key, load, retry]);

  return { data, status, retry: () => setRetry((current) => current + 1) };
}
