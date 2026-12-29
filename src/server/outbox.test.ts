import { afterEach, expect, test, vi } from 'vitest';
import { friend, makeState } from '../state/testing';
import { api } from './api';
import { Outbox } from './outbox';

afterEach(() => {
  vi.restoreAllMocks();
});

test('an old acknowledgement cannot drop a later edit or deletion', async () => {
  const q = new Outbox();
  const empty = { ...makeState(), people: [] };
  const first = { ...empty, people: [friend('a', 'Sam')] };
  const last = { ...empty, people: [friend('a', 'Samuel')] };
  const save = vi.spyOn(api, 'saveContact').mockImplementation(async (c) => c);
  const remove = vi.spyOn(api, 'deleteContact').mockResolvedValue(undefined);
  q.collect(empty, first);
  const saving = q.flush();
  q.collect(first, last);
  await saving;
  expect(save.mock.calls.map(([c]) => c.name)).toEqual(['Sam', 'Samuel']);
  q.collect(last, first);
  q.collect(first, empty);
  await q.flush();
  expect(remove).toHaveBeenCalledWith('a');
  expect(save).toHaveBeenCalledTimes(2);
  expect(q.pending).toBe(false);
});
