import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { NATIONAL_DEX_FORMAT_ID, type FormatSummary } from '@sablemetrics/shared';
import { clearApiCache, useApi, type ApiState } from './api';
import { load, save } from './storage';

interface FormatContextValue {
  formats: ApiState<FormatSummary[]>;
  /** The selected format, or undefined while formats load. */
  format: FormatSummary | undefined;
  setFormatId: (id: number) => void;
  /** Reload the format list (after adding or deleting one). Clears the API cache. */
  refresh: () => void;
}

const FormatContext = createContext<FormatContextValue | null>(null);
const KEY = 'sablemetrics.format';

/** The selected format: remembered per browser, National Dex by default. */
export function FormatProvider({ children }: { children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const formats = useApi<FormatSummary[]>('/api/formats', version);
  const [id, setId] = useState(() => Number(load(KEY)) || NATIONAL_DEX_FORMAT_ID);
  const value = useMemo(() => {
    const list = formats.data ?? [];
    const format =
      list.find((f) => f.id === id) ?? list.find((f) => f.id === NATIONAL_DEX_FORMAT_ID) ?? list[0];
    return {
      formats,
      format,
      setFormatId: (next: number) => {
        setId(next);
        save(KEY, String(next));
      },
      refresh: () => {
        clearApiCache();
        setVersion((v) => v + 1);
      },
    };
  }, [formats, id]);
  return <FormatContext.Provider value={value}>{children}</FormatContext.Provider>;
}

export function useFormat(): FormatContextValue {
  const ctx = useContext(FormatContext);
  if (!ctx) throw new Error('useFormat outside FormatProvider');
  return ctx;
}
