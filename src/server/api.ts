import type { Friend } from '../state/types';
import type { MealPerson, ServerMeal } from './records';

export type Contact = Pick<Friend, 'id' | 'name' | 'venmo' | 'contact'>;

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`./api/${path}`, {
    signal: AbortSignal.timeout(15000),
    cache: 'no-store',
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status}`);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export const api = {
  async health(): Promise<boolean> {
    try {
      return (await call<{ ok: boolean }>('GET', 'health')).ok === true;
    } catch {
      return false;
    }
  },
  contacts: () => call<Contact[]>('GET', 'contacts'),
  saveContact: (c: Contact) => call<Contact>('PUT', `contacts/${encodeURIComponent(c.id)}`, c),
  deleteContact: (id: string) => call<void>('DELETE', `contacts/${encodeURIComponent(id)}`),
  meals: () => call<ServerMeal[]>('GET', 'meals'),
  saveMeal: (m: { id: string }) => call<ServerMeal>('PUT', `meals/${encodeURIComponent(m.id)}`, m),
  deleteMeal: (id: string) => call<void>('DELETE', `meals/${encodeURIComponent(id)}`),
  updatePerson: (
    mealId: string,
    personId: string,
    patch: { requested?: boolean; paid?: boolean; paidC?: number },
  ) =>
    call<ServerMeal>(
      'PATCH',
      `meals/${encodeURIComponent(mealId)}/people/${encodeURIComponent(personId)}`,
      patch,
    ),
  importData: (data: unknown) => call<{ contacts: number; meals: number }>('POST', 'import', data),
};

export type { MealPerson };
