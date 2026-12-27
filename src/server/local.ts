import { browserStorage, type KV } from '../storage/storage';

/** Marks that this phone's old history and friends were imported to the server. */
const IMPORTED = 'mealsplit.imported';

const kv = (): KV | null => browserStorage();

export function isImported(): boolean {
  try {
    return kv()?.getItem(IMPORTED) === '1';
  } catch {
    return false;
  }
}

export function markImported(): void {
  try {
    kv()?.setItem(IMPORTED, '1');
  } catch {
    // ignore
  }
}

/** The old history and friends still saved on this phone, if they weren't imported yet. */
export function localSaved<T>(state: { people: T[]; history: unknown[] }): boolean {
  return !isImported() && (state.people.length > 0 || state.history.length > 0);
}
