import {
  cleanEmail,
  cleanPhone,
  cleanVenmo,
  groupSummary,
  owesNothing,
  shareMessage,
  smsLink,
  venmoAppLink,
  venmoWebLink,
  zelleMessage,
} from '../core/links';
import { fmt } from '../core/money';
import type { PartyTotals } from '../core/split';
import type { MealPerson } from '../server/records';
import { useServer } from '../server/ServerProvider';
import { draftIsStale, itemLabel, quantityShare, splitSummary } from '../state/selectors';
import { useAppState, useDispatch } from '../state/store';
import type { AppState, Friend } from '../state/types';
import { Avatar } from './Avatar';
import { useCopy } from './Toast';

interface CardProps {
  name: string;
  totals: PartyTotals;
  friend?: Friend;
  note: string;
  state: AppState;
  payment?: MealPerson;
  onRequest?: () => void;
}

function PartyCard({ name, totals, friend, note, state, payment, onRequest }: CardProps) {
  const copy = useCopy();
  const isMe = !friend;
  const extras: [string, number][] = (
    [
      ['Tax', totals.taxC],
      ['Tip', totals.tipC],
      ['Fees', totals.feesC],
      ['Discount', totals.discountC],
    ] as [string, number][]
  ).filter(([, v]) => v);

  let actions = null;
  const paid = payment?.paidAt != null ? (payment.paidC ?? payment.shareC) : 0;
  const due = totals.totalC - paid;
  const requested = payment?.requestedAt != null && payment.shareC === totals.totalC;
  if (paid > 0 && due <= 0) {
    actions = <div className="owes0">{due === 0 ? 'Paid' : `Overpaid by ${fmt(-due)}`}</div>;
  } else if (owesNothing(totals.totalC)) {
    // No Venmo, Apple Cash or Zelle request for a $0 share (and none for yourself).
    actions = (
      <div className="owes0">
        {totals.totalC < 0
          ? `Credit of ${fmt(-totals.totalC)}. No request needed.`
          : isMe
            ? 'You owe nothing.'
            : 'Owes nothing. No request needed.'}
      </div>
    );
  } else if (friend) {
    const { me } = state;
    const msg = shareMessage({ name: friend.name, cents: due, note, me });
    const zelle = zelleMessage({ name: friend.name, cents: due, note, me });
    const link = { username: friend.venmo, cents: due, note };
    const handle = cleanVenmo(friend.venmo);
    const phone = cleanPhone(friend.contact) || cleanEmail(friend.contact);
    const venmo = (
      <a className="btn venmo grow" href={venmoWebLink(link)} rel="noopener" onClick={onRequest}>
        Request on Venmo
      </a>
    );
    const sms = (
      <a className="btn grow" href={smsLink({ to: friend.contact, body: msg })} onClick={onRequest}>
        Text · Apple Cash
      </a>
    );
    const message = (
      <button
        type="button"
        className="grow"
        onClick={() => {
          onRequest?.();
          void copy(msg, 'Message copied');
        }}
      >
        Copy message
      </button>
    );
    actions = (
      <>
        {paid > 0 && <b>{fmt(due)} remaining</b>}
        {requested && <p className="hint">Already requested</p>}
        <div className="request-row">
          {handle ? venmo : phone ? sms : message}
          {(handle || phone) && <small>{handle ? `@${handle}` : phone}</small>}
        </div>
        <details>
          <summary>Other options</summary>
          <div className="btns">
            {!handle && venmo}
            {(handle || !phone) && sms}
            <button
              type="button"
              className="grow"
              onClick={() => {
                onRequest?.();
                void copy(zelle, 'Zelle text copied');
              }}
            >
              Copy · Zelle
            </button>
            {(handle || phone) && message}
          </div>
          <div className="mini">
            {friend.venmo ? '' : 'No Venmo username saved, so you’ll pick the person in Venmo. '}
            <a href={venmoAppLink(link)} onClick={onRequest}>
              Venmo app link
            </a>
          </div>
        </details>
      </>
    );
  }

  return (
    <div className={`card pcard${isMe ? ' me' : ''}`}>
      <h2>
        <Avatar name={name.replace(/ \(me\)$/, '')} />
        {name}
        <span className="big">{fmt(totals.totalC)}</span>
      </h2>
      {actions}
      <details>
        <summary>
          Breakdown · {totals.items.length} {totals.items.length === 1 ? 'row' : 'rows'}
        </summary>
        <div className="lines">
          {totals.items.map((l) => (
            <div key={l.index}>
              <span>
                {itemLabel(state.bill.items[l.index])}
                {l.of > 1 && (
                  <small>
                    {' '}
                    (1/{l.of} of row
                    {state.bill.items[l.index].quantity !== undefined
                      ? ` · ${quantityShare(state.bill.items[l.index].quantity ?? 1, l.of)} units`
                      : ''}
                    )
                  </small>
                )}
              </span>
              <span>{fmt(l.shareC)}</span>
            </div>
          ))}
          {extras.map(([k, v], i) => (
            <div key={k} className={i === 0 ? 'sep' : undefined}>
              <span>{k}</span>
              <span>{fmt(v)}</span>
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

/** The per-person breakdown for a bill. Used for the live bill and, read-only, for past meals. */
export function SplitBody({ state, onFix }: { state: AppState; onFix?: () => void }) {
  const copy = useCopy();
  const { bill } = state;
  const server = useServer();
  const dispatch = useDispatch();
  const saved = server.meals.find((m) => m.id === bill.id);

  if (draftIsStale(bill)) {
    return (
      <div className="banner warn" role="status">
        Input changed. Return to Receipt and parse text before splitting.
      </div>
    );
  }

  if (!bill.items.length) {
    return <div className="empty">Nothing to split yet. Start on the Receipt step.</div>;
  }

  const {
    result: r,
    note,
    meName,
    discountNotice: notice,
    unassigned,
    friends,
    meTotals,
  } = splitSummary(state);
  const snapshot = state.history.find((m) => m.bill.id === bill.id);
  const saveOnRequest =
    onFix && !unassigned && (!snapshot || JSON.stringify(snapshot.bill) !== JSON.stringify(bill))
      ? () => {
          dispatch({ type: 'finishBill', now: Date.now() });
        }
      : undefined;

  const summary = () =>
    groupSummary({
      note,
      totalC: r.expectedTotalC,
      rows: friends.map(({ party, totals }) => ({ name: party.name, ...totals })),
      meRow: meTotals ? { name: meName, totalC: meTotals.totalC } : null,
    }) + (unassigned ? `\nUnassigned: ${fmt(unassigned.totalC)}` : '');

  return (
    <div>
      {notice && <div className="banner warn">{notice}</div>}
      {unassigned && (
        <div className="banner warn" role="alert">
          <span>
            <b>
              {unassigned.count} item{unassigned.count > 1 ? 's' : ''} ({fmt(unassigned.totalC)}){' '}
              still unassigned.
            </b>{' '}
            These rows are excluded from the assigned shares below.
          </span>
          {onFix && (
            <button type="button" className="small" onClick={onFix}>
              Assign {unassigned.count > 1 ? 'them' : 'it'}
            </button>
          )}
        </div>
      )}
      <div className="recon">
        Draft subtotal <b>{fmt(r.totalC)}</b>
        {unassigned ? ' (including unassigned rows)' : ''}. Compare with your receipt; not verified.
      </div>
      <div className="btns" style={{ marginTop: 4 }}>
        <button
          type="button"
          className="ghost grow"
          style={{ flex: 1 }}
          onClick={() => copy(summary(), 'Summary copied')}
        >
          Copy summary for the group
        </button>
      </div>
      {friends.map(({ party, totals, friend }) => (
        <PartyCard
          key={party.id}
          name={party.name}
          totals={totals}
          friend={friend}
          payment={saved?.people.find((p) => p.personId === party.id)}
          onRequest={saveOnRequest}
          note={note}
          state={state}
        />
      ))}
      {meTotals && (
        <PartyCard
          name={meName === 'Me' ? 'Me' : `${meName} (me)`}
          totals={meTotals}
          note={note}
          state={state}
        />
      )}
    </div>
  );
}

export function SplitView({ onFix }: { onFix: () => void }) {
  const state = useAppState();
  return <SplitBody state={state} onFix={onFix} />;
}
