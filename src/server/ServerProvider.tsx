import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useAppState, useDispatch } from '../state/store';
import { api } from './api';
import { isImported, localSaved, markImported } from './local';
import { Outbox } from './outbox';
import { importPayload, type ServerMeal } from './records';

export type ServerStatus = 'checking' | 'local' | 'online' | 'offline';

interface ServerApi {
  status: ServerStatus;
  meals: ServerMeal[];
  /** Old data on this phone that can be imported once. */
  canImport: boolean;
  pending: boolean;
  durable: boolean;
  importLocal: () => Promise<void>;
  refresh: () => Promise<void>;
  setMeal: (m: ServerMeal) => void;
  removeMeal: (id: string) => Promise<void>;
}

const Ctx = createContext<ServerApi | null>(null);

export function ServerProvider({ children }: { children: ReactNode }) {
  const state = useAppState();
  const dispatch = useDispatch();
  const [status, setStatus] = useState<ServerStatus>('checking');
  const [meals, setMeals] = useState<ServerMeal[]>([]);
  const [canImport, setCanImport] = useState(false);
  const [outbox] = useState(() => new Outbox());
  const [pending, setPending] = useState(outbox.pending);
  const previous = useRef(state);
  const local = useRef(state);
  local.current = state;
  const running = useRef<Promise<void> | null>(null);
  const connected = useRef(isImported());

  const sync = useCallback(async () => {
    try {
      if (!navigator.onLine || (!outbox.pending && !(await api.health()))) {
        setStatus(connected.current ? 'offline' : 'local');
        return;
      }
      // One writer; discard any read overtaken by another edit.
      do {
        await outbox.flush();
        const [contacts, list] = await Promise.all([api.contacts(), api.meals()]);
        if (outbox.pending) continue;
        const offer = !connected.current && localSaved(local.current);
        setCanImport(offer);
        if (!offer) {
          connected.current = true;
          markImported();
          // Keep the user's order while editing a bill. A server sort must
          // not move a friend's button under a finger after an async save.
          const order = new Map(local.current.people.map((p, i) => [p.id, i]));
          contacts.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
          const history = list.map((m) => m.data);
          previous.current = { ...local.current, people: contacts, history };
          dispatch({ type: 'loadServer', people: contacts, history });
        }
        setMeals(list);
      } while (outbox.pending);
      setPending(false);
      setStatus('online');
    } catch {
      setPending(outbox.pending);
      setStatus('offline');
    }
  }, [dispatch, outbox]);

  const refresh = useCallback(() => {
    if (!running.current)
      running.current = sync().finally(() => {
        running.current = null;
      });
    return running.current;
  }, [sync]);

  useEffect(() => {
    void refresh();
    const retry = () => void refresh();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [refresh]);

  const importLocal = useCallback(async () => {
    const s = local.current;
    await api.importData(importPayload(s.people, s.history));
    connected.current = true;
    markImported();
    await refresh();
  }, [refresh]);

  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (!connected.current || (before.people === state.people && before.history === state.history))
      return;
    outbox.collect(before, state);
    if (outbox.pending) {
      setPending(true);
      void refresh();
    }
  }, [state, outbox, refresh]);

  const value = useMemo<ServerApi>(
    () => ({
      status,
      meals,
      canImport,
      pending,
      durable: outbox.durable,
      importLocal,
      refresh,
      setMeal: (m) => setMeals((cur) => cur.map((x) => (x.id === m.id ? m : x))),
      removeMeal: async (id) => {
        await api.deleteMeal(id);
        await refresh();
      },
    }),
    [status, meals, canImport, importLocal, refresh, pending, outbox.durable],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useServer(): ServerApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useServer outside ServerProvider');
  return v;
}
