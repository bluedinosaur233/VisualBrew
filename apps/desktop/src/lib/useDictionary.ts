import React from 'react';
import type { VisualDictionary } from '@visualbrew/core';

export function useDictionary(cardId?: string) {
  const [data, setData] = React.useState<VisualDictionary>();
  const [error, setError] = React.useState('');
  const seq = React.useRef(0);
  const refresh = React.useCallback(async () => {
    const request = ++seq.current;
    try {
      const next = await window.visualbrew.getDictionary(cardId);
      if (request !== seq.current) return;
      setData(next);
      setError('');
      return next;
    } catch (e) {
      if (request === seq.current) setError(e instanceof Error ? e.message : String(e));
    }
  }, [cardId]);
  React.useEffect(() => {
    void refresh();
    return window.visualbrew.onLibraryChanged(() => void refresh());
  }, [refresh]);
  return { data, error, refresh };
}
