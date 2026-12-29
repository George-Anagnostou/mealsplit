import type { AppState } from '../state/types';
import { browserStorage } from '../storage/storage';
import { api, type Contact } from './api';
import { toServerMeal } from './records';

type Change =
  | { kind: 'contact'; contact: Contact }
  | { kind: 'remove'; id: string }
  | { kind: 'meal'; meal: ReturnType<typeof toServerMeal> };

const key = 'mealsplit.pending.v1';
const changeKey = (c: Change) =>
  c.kind === 'meal' ? `meal:${c.meal.id}` : `contact:${c.kind === 'contact' ? c.contact.id : c.id}`;

/** Persist only unacknowledged local edits. Never infer writes from server hydration. */
export class Outbox {
  private changes = new Map<string, Change>();
  private storage = browserStorage();
  durable = true;

  constructor() {
    try {
      const saved = this.storage?.getItem(key);
      if (saved)
        for (const change of JSON.parse(saved)) this.changes.set(changeKey(change), change);
    } catch {
      this.durable = false;
    }
  }

  get pending() {
    return this.changes.size > 0;
  }

  private persist() {
    try {
      if (!this.storage) throw new Error('storage unavailable');
      if (this.pending) this.storage.setItem(key, JSON.stringify([...this.changes.values()]));
      else this.storage.removeItem(key);
      this.durable = true;
    } catch {
      this.durable = false;
    }
  }

  collect(before: AppState, after: AppState) {
    const put = (change: Change) => this.changes.set(changeKey(change), change);
    if (before.people !== after.people) {
      const previous = new Map(before.people.map((p) => [p.id, p]));
      for (const contact of after.people) {
        if (contact !== previous.get(contact.id)) put({ kind: 'contact', contact });
        previous.delete(contact.id);
      }
      for (const id of previous.keys()) put({ kind: 'remove', id });
    }
    if (before.history !== after.history) {
      const existing = new Set(before.history);
      for (const meal of after.history) {
        if (!existing.has(meal)) put({ kind: 'meal', meal: toServerMeal(meal) });
      }
    }
    if (this.pending) this.persist();
  }

  async flush() {
    while (this.pending) {
      const entry = this.changes.entries().next();
      if (entry.done) break;
      const [id, change] = entry.value;
      switch (change.kind) {
        case 'meal':
          await api.saveMeal(change.meal);
          break;
        case 'remove':
          await api.deleteContact(change.id);
          break;
        case 'contact':
          await api.saveContact(change.contact);
          break;
      }
      // A later edit can supersede a request in flight.
      if (this.changes.get(id) === change) this.changes.delete(id);
      this.persist();
    }
  }
}
