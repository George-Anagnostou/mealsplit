import { useEffect, useRef, useState } from 'react';
import { useServer } from '../server/ServerProvider';
import { titleOf } from '../state/flow';
import { freshStamp } from '../state/ids';
import { draftIsStale } from '../state/selectors';
import { useAppState, useDispatch } from '../state/store';
import type { Tab } from '../state/types';
import { AssignView } from './AssignView';
import { FlowBar } from './FlowBar';
import { HistoryView } from './HistoryView';
import { Notices } from './Notices';
import { PeopleView } from './PeopleView';
import { ReceiptView } from './ReceiptView';
import { SplitView } from './SplitView';
import { StepBar } from './StepBar';
import { useToast } from './Toast';

export function App() {
  const { bill, tab } = useAppState();
  const dispatch = useDispatch();
  const toast = useToast();
  const server = useServer();
  const setTab = (t: Tab) => dispatch({ type: 'setTab', tab: t });
  // Bumped on "New bill" so the Receipt view drops its transient notices.
  const [epoch, setEpoch] = useState(0);
  // Where the History button's "back" goes.
  const lastStep = useRef<Tab>('receipt');
  if (tab !== 'history') lastStep.current = tab;
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);

  // On a new tab: start at the top, and move focus to the heading so screen readers (and
  // keyboard users) land on the new step rather than on a button that has since gone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs whenever the tab changes
  useEffect(() => {
    window.scrollTo(0, 0);
    if (first.current) first.current = false;
    else heading.current?.focus({ preventScroll: true });
  }, [tab]);

  const newBill = () => {
    const stale = draftIsStale(bill);
    if (
      stale &&
      !confirm('Discard unparsed changes and start a new bill? This draft will not be saved.')
    )
      return;
    dispatch({ type: 'newBill', stamp: freshStamp() });
    setEpoch((n) => n + 1);
    setTab('receipt');
    if (!stale && bill.items.length)
      toast(
        server.status === 'local' || server.canImport
          ? 'Saved to history. New bill started'
          : 'New bill started',
      );
  };

  const save = () => {
    dispatch({ type: 'finishBill', now: Date.now() });
    toast(server.status === 'local' || server.canImport ? 'Saved to history' : 'Added to history');
  };

  return (
    <>
      <header className="top">
        <div className="bar">
          <div className="brand">
            meal<b>split</b>
          </div>
          <div className="actions">
            <button
              type="button"
              className="ghost small"
              aria-current={tab === 'history' ? 'page' : undefined}
              onClick={() => setTab(tab === 'history' ? lastStep.current : 'history')}
            >
              {tab === 'history' ? '‹ Bill' : 'History'}
            </button>
            <button type="button" className="ghost small" onClick={newBill}>
              New bill
            </button>
          </div>
        </div>
        <StepBar />
      </header>

      <Notices />
      {server.pending && (
        <div className="banner" role="status">
          {!server.durable
            ? 'Changes are only in memory. Keep this tab open.'
            : server.status === 'offline'
              ? 'Changes waiting to sync.'
              : 'Saving changes…'}
          {server.status === 'offline' && tab !== 'history' && (
            <button type="button" className="small" onClick={() => void server.refresh()}>
              Try again
            </button>
          )}
        </div>
      )}

      <main id="main" className={tab}>
        <h1 ref={heading} tabIndex={-1}>
          {titleOf(tab)}
        </h1>
        <section className="tab" hidden={tab !== 'receipt'}>
          <ReceiptView key={epoch} />
        </section>
        {tab === 'people' && (
          <section className="tab">
            <PeopleView />
          </section>
        )}
        {tab === 'assign' && (
          <section className="tab">
            <AssignView />
          </section>
        )}
        {tab === 'split' && (
          <section className="tab">
            <SplitView onFix={() => setTab('assign')} />
          </section>
        )}
        {tab === 'history' && (
          <section className="tab">
            <HistoryView />
          </section>
        )}
      </main>

      <FlowBar onSave={save} />
    </>
  );
}
