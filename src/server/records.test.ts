import { describe, expect, it } from 'vitest';
import { friend, item, makeState } from '../state/testing';
import type { Meal } from '../state/types';
import { balances, mealPeople, type ServerMeal } from './records';

const meal: Meal = {
  savedAt: 1,
  people: [friend('sam', 'Sam'), friend('ana', 'Ana')],
  bill: {
    ...makeState().bill,
    id: 'm1',
    here: ['sam', 'ana'],
    items: [item('a', 1000, ['sam']), item('b', 2000, ['ana'])],
  },
};

describe('server records', () => {
  it("takes each friend's share from the split", () => {
    expect(mealPeople(meal)).toEqual([
      { personId: 'sam', name: 'Sam', shareC: 1000 },
      { personId: 'ana', name: 'Ana', shareC: 2000 },
    ]);
  });

  it('totals what each person still owes across meals', () => {
    const person = (personId: string, shareC: number, paidAt: number | null = null) => ({
      personId,
      name: personId,
      shareC,
      requestedAt: null,
      paidAt,
      paidC: null,
    });
    const meals = [
      { people: [person('sam', 1000, 5), person('ana', 2000)] },
      { people: [person('sam', 700), person('ana', 300)] },
    ] as ServerMeal[];
    expect(balances(meals)).toEqual([
      { personId: 'ana', name: 'ana', owedC: 2300 },
      { personId: 'sam', name: 'sam', owedC: 700 },
    ]);
  });
});
