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
import type { Friend } from '../state/types';
import { api, type Contact } from './api';
import { isImported, localSaved, markImported } from './local';
import { importPayload, type ServerMeal, toServerMeal } from './records';

export type ServerStatus = 'checking' | 'local' | 'online' | 'offline';

interface ServerApi {
  status: ServerStatus;
  meals: ServerMeal[];
  /** Old data on this phone that can be imported once. */
  canImport: boolean;
  importLocal: () => Promise<void>;
  refresh: () => Promise<void>;
  setMeal: (m: ServerMeal) => void;
  removeMeal: (id: string) => Promise<void>;
}

const Ctx = createContext<ServerApi | null>(null);

const contactOf = (f: Friend): Contact => ({
  id: f.id,
  name: f.name,
  venmo: f.venmo,
  contact: f.contact,
});

export function ServerProvider({ children }: { children: ReactNode }) {
  const state = useAppState();
  const dispatch = useDispatch();
  const [status, setStatus] = useState<ServerStatus>('checking');
  const [meals, setMeals] = useState<ServerMeal[]>([]);
  const [canImport, setCanImport] = useState(false);
  // What the server last had, so local edits can be sent as changes.
  const synced = useRef<Friend[] | null>(null);
  const local = useRef(state);
  local.current = state;

  const load = useCallback(async () => {
    const [contacts, list] = await Promise.all([api.contacts(), api.meals()]);
    synced.current = contacts;
    setMeals(list);
    dispatch({ type: 'loadServer', people: contacts, history: list.map((m) => m.data) });
  }, [dispatch]);

  const refresh = useCallback(async () => {
    try {
      if (!navigator.onLine || !(await api.health())) {
        // Static hosts have no API. Only an imported device depends on a server for history.
        setStatus(isImported() ? 'offline' : 'local');
        return;
      }
      const offer = localSaved(local.current);
      if (!offer) {
        // Nothing to import: the phone's old copy is no longer needed.
        if (!isImported()) markImported();
        await load();
      } else {
        const [contacts, list] = await Promise.all([api.contacts(), api.meals()]);
        synced.current = contacts;
        setMeals(list);
      }
      setCanImport(offer);
      setStatus('online');
    } catch {
      setStatus('offline');
    }
  }, [load]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const importLocal = useCallback(async () => {
    const s = local.current;
    await api.importData(importPayload(s.people, s.history));
    markImported();
    await load();
    setCanImport(false);
  }, [load]);

  // Send friend changes to the server.
  const { people } = state;
  useEffect(() => {
    if (status !== 'online' || canImport || !synced.current) return;
    const before = synced.current;
    if (before === people) return;
    synced.current = people;
    const changed = people.filter((p) => {
      const b = before.find((q) => q.id === p.id);
      return !b || b.name !== p.name || b.venmo !== p.venmo || b.contact !== p.contact;
    });
    const removed = before.filter((b) => !people.some((p) => p.id === b.id));
    Promise.all([
      ...changed.map((p) => api.saveContact(contactOf(p))),
      ...removed.map((p) => api.deleteContact(p.id)),
    ]).catch(() => setStatus('offline'));
  }, [people, status, canImport]);

  // Send newly saved meals to the server.
  const { history } = state;
  const sentHistory = useRef(history);
  useEffect(() => {
    const before = sentHistory.current;
    sentHistory.current = history;
    if (status !== 'online' || canImport || before === history) return;
    const saved = history.filter(
      (m) => !before.some((b) => b.bill.id === m.bill.id && b.savedAt === m.savedAt),
    );
    if (!saved.length) return;
    // Reload afterwards so history shows every meal on the server, not the phone's last 20.
    Promise.all(saved.map((m) => api.saveMeal(toServerMeal(m))))
      .then(() => load())
      .catch(() => setStatus('offline'));
  }, [history, status, canImport, load]);

  const value = useMemo<ServerApi>(
    () => ({
      status,
      meals,
      canImport,
      importLocal,
      refresh,
      setMeal: (m) => setMeals((cur) => cur.map((x) => (x.id === m.id ? m : x))),
      removeMeal: async (id) => {
        await api.deleteMeal(id);
        setMeals((cur) => cur.filter((m) => m.id !== id));
        dispatch({
          type: 'loadServer',
          people: local.current.people,
          history: local.current.history.filter((m) => m.bill.id !== id),
        });
      },
    }),
    [status, meals, canImport, importLocal, refresh, dispatch],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useServer(): ServerApi {
  const v = useContext(Ctx);
  if (!v) throw new Error('useServer outside ServerProvider');
  return v;
}
