import { computeBill, mealSummary } from '../state/selectors';
import type { Friend, Meal } from '../state/types';

/** One friend's share of a saved meal, and whether they were asked and paid you back. */
export interface MealPerson {
  personId: string;
  name: string;
  shareC: number;
  requestedAt: number | null;
  paidAt: number | null;
  paidC: number | null;
}

/** A meal as the server stores it. `data` is the app's own saved meal. */
export interface ServerMeal {
  id: string;
  savedAt: number;
  title: string;
  date: string;
  data: Meal;
  people: MealPerson[];
}

type Contact = Pick<Friend, 'id' | 'name' | 'venmo' | 'contact'>;

/** Each friend's share of a meal, from the same split math as the Split step. */
export function mealPeople(m: Meal): Pick<MealPerson, 'personId' | 'name' | 'shareC'>[] {
  const { parties } = computeBill(m.bill);
  return m.people
    .filter((p) => m.bill.here.includes(p.id))
    .map((p) => ({ personId: p.id, name: p.name, shareC: parties[p.id]?.totalC ?? 0 }));
}

export function toServerMeal(m: Meal): Omit<ServerMeal, 'people'> & {
  people: Pick<MealPerson, 'personId' | 'name' | 'shareC'>[];
} {
  const s = mealSummary(m, '');
  return {
    id: m.bill.id,
    savedAt: m.savedAt,
    title: s.label,
    date: m.bill.date,
    data: m,
    people: mealPeople(m),
  };
}

/** What is still owed on one person's share. */
export const owedC = (p: MealPerson): number =>
  p.shareC - (p.paidAt === null ? 0 : (p.paidC ?? p.shareC));

export interface Balance {
  personId: string;
  name: string;
  owedC: number;
}

/** Who still owes you, across all meals, largest first. */
export function balances(meals: ServerMeal[]): Balance[] {
  const by = new Map<string, Balance>();
  for (const m of meals) {
    for (const p of m.people) {
      const b = by.get(p.personId) ?? { personId: p.personId, name: p.name, owedC: 0 };
      b.owedC += owedC(p);
      by.set(p.personId, b);
    }
  }
  return [...by.values()].filter((b) => b.owedC > 0).sort((a, b) => b.owedC - a.owedC);
}

/** The phone's saved friends and history, in the shape the import endpoint takes. */
export const importPayload = (people: Friend[], history: Meal[]) => ({
  contacts: people.map(
    (p): Contact => ({ id: p.id, name: p.name, venmo: p.venmo, contact: p.contact }),
  ),
  meals: history.map(toServerMeal),
});
