import { useState } from 'react';
import { fmt } from '../core/money';
import { api } from '../server/api';
import { balances, type MealPerson, owedC } from '../server/records';
import { useServer } from '../server/ServerProvider';
import { freshStamp } from '../state/ids';
import { mealState, mealSummary, prettyDate } from '../state/selectors';
import { useAppState, useDispatch } from '../state/store';
import { DataCard } from './DataCard';
import { SplitBody } from './SplitView';
import { useToast } from './Toast';

function Payments({ mealId, people }: { mealId: string; people: MealPerson[] }) {
  const server = useServer();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  const update = async (p: MealPerson, patch: { requested?: boolean; paid?: boolean }) => {
    setSaving(true);
    try {
      server.setMeal(await api.updatePerson(mealId, p.personId, patch));
    } catch {
      toast('Could not confirm payment status. Refresh history before retrying.');
    } finally {
      setSaving(false);
    }
  };
  const payable = people.filter((p) => p.shareC > 0 || p.paidAt !== null);
  if (!payable.length) return null;
  return (
    <div className="card">
      <h2>Paid back</h2>
      <ul className="pays">
        {payable.map((p) => (
          <li key={p.personId}>
            <span className="nm">
              {p.name || '?'} <small>{fmt(p.shareC)}</small>
              {p.paidAt !== null && owedC(p) > 0 && <small> · {fmt(owedC(p))} left</small>}
            </span>
            <label className="check">
              <input
                type="checkbox"
                checked={p.requestedAt !== null}
                disabled={saving || server.pending}
                onChange={(e) => void update(p, { requested: e.target.checked })}
              />
              Requested
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={p.paidAt !== null && owedC(p) <= 0}
                disabled={saving || server.pending}
                onChange={(e) => void update(p, { paid: e.target.checked })}
              />
              Paid
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PastMeal({ id, onBack }: { id: string; onBack: () => void }) {
  const state = useAppState();
  const dispatch = useDispatch();
  const toast = useToast();
  const server = useServer();
  const meal = state.history.find((m) => m.bill.id === id);
  if (!meal) {
    return (
      <div className="card">
        <p className="hint">That meal isn’t in your history any more.</p>
        <button type="button" onClick={onBack}>
          Back
        </button>
      </div>
    );
  }
  const sum = mealSummary(meal, state.me.name);
  const saved = server.meals.find((m) => m.id === id);
  return (
    <>
      <div className="card">
        <div className="btns" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="ghost small" onClick={onBack}>
            ‹ History
          </button>
          <button
            type="button"
            className="primary small"
            onClick={() => {
              dispatch({ type: 'duplicateMeal', billId: id, stamp: freshStamp() });
              toast('Copied into a new bill');
            }}
          >
            Duplicate into new bill
          </button>
        </div>
        <h2 className="mealtitle">{sum.label}</h2>
        <p className="hint">
          {prettyDate(sum.date)} · {sum.people.join(', ')} · read-only
        </p>
      </div>
      {saved && <Payments mealId={id} people={saved.people} />}
      <SplitBody state={mealState(state, meal)} />
      {saved && !server.canImport && (
        <button
          type="button"
          className="ghost danger"
          disabled={server.pending}
          onClick={async () => {
            if (
              !confirm(
                `Delete “${sum.label}” and its payment records from the server? This affects all devices.${state.bill.id === id ? ' The current draft remains open and can be saved again.' : ''}`,
              )
            )
              return;
            try {
              await server.removeMeal(id);
              onBack();
            } catch {
              toast('Could not confirm deletion. Refresh history before retrying.');
            }
          }}
        >
          Delete saved meal
        </button>
      )}
    </>
  );
}

function ImportOffer() {
  const server = useServer();
  const state = useAppState();
  const toast = useToast();
  if (!server.canImport) return null;
  return (
    <div className="card">
      <h2>Import from this phone</h2>
      <p className="hint">
        This phone has {state.people.length} friends and {state.history.length} past{' '}
        {state.history.length === 1 ? 'meal' : 'meals'} saved. Copy them to the server once.
      </p>
      <button
        type="button"
        className="primary small"
        onClick={() =>
          server
            .importLocal()
            .then(() => toast('Imported'))
            .catch(() => toast('Import failed'))
        }
      >
        Import to server
      </button>
    </div>
  );
}

export function HistoryView() {
  const state = useAppState();
  const server = useServer();
  const [open, setOpen] = useState<string | null>(null);

  if (server.status === 'checking' || server.status === 'offline') {
    return (
      <div className="card">
        {server.status === 'checking' ? (
          <p className="hint">Loading…</p>
        ) : (
          <>
            <p className="hint">Can’t reach the server.</p>
            <button type="button" className="small" onClick={() => void server.refresh()}>
              Try again
            </button>
          </>
        )}
      </div>
    );
  }

  if (open) return <PastMeal id={open} onBack={() => setOpen(null)} />;

  const owed = balances(server.meals);
  const byID = new Map(server.meals.map((m) => [m.id, m]));
  return (
    <>
      <ImportOffer />
      {owed.length > 0 && (
        <div className="card">
          <h2>Owed to you</h2>
          <ul className="pays">
            {owed.map((b) => (
              <li key={b.personId}>
                <span className="nm">{b.name || '?'}</span>
                <span className="mp">{fmt(b.owedC)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="card">
        <div className="btns" style={{ justifyContent: 'space-between' }}>
          <h2>Past meals</h2>
          {server.status === 'online' && !server.canImport && (
            <button
              type="button"
              className="small ghost"
              disabled={server.pending}
              onClick={() => void server.refresh()}
            >
              Refresh history
            </button>
          )}
        </div>
        {state.history.length ? (
          <ul className="meals">
            {state.history.map((m) => {
              const s = mealSummary(m, state.me.name);
              const saved = byID.get(s.id);
              const unpaid = saved?.people.filter((p) => owedC(p) > 0).length ?? 0;
              return (
                <li key={s.id}>
                  <button type="button" className="meal" onClick={() => setOpen(s.id)}>
                    <span className="mt">
                      <b>{s.label}</b>
                      <small>
                        {prettyDate(s.date)} · {s.people.join(', ')}
                        {unpaid > 0 && ` · ${unpaid} unpaid`}
                      </small>
                    </span>
                    <span className="mp">{fmt(s.totalC)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="hint">
            Nothing yet. A bill is saved here when you tap “Save to history” on the Split step or
            start a new bill.{server.status === 'local' && ' The last 20 are kept.'}
          </p>
        )}
      </div>
      <DataCard />
    </>
  );
}
