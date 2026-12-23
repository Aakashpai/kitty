import { computeBalances, shareOf, type Id, type Trip, type Tx } from '../../engine/index.ts';
import { useLedger } from '../store.tsx';
import { TxList } from './TxList.tsx';
import { Avatar, MoneyList } from './ui.tsx';

const addTo = (m: Map<string, number>, k: string, v: number) => m.set(k, (m.get(k) ?? 0) + v);

/** What each person on a trip paid, their share of the spending, and where that leaves them. */
export function personTotals(trip: Trip, txs: Tx[]) {
  const net = computeBalances(txs).net;
  const members = [...new Set([...trip.members, ...txs.flatMap((t) => [t.payer_id, t.payee_id, ...t.splits.map((s) => s.person_id)]).filter((x): x is Id => x != null)])];
  return members.map((p) => {
    const paid = new Map<string, number>(), share = new Map<string, number>();
    for (const tx of txs) {
      if (tx.type === 'expense' && tx.payer_id === p) addTo(paid, tx.currency, tx.amount);
      if (tx.type === 'refund' && tx.payer_id === p) addTo(paid, tx.currency, -tx.amount);
      addTo(share, tx.currency, shareOf(tx, p));
    }
    return { p, paid, share, net: net.get(p) ?? new Map<string, number>() };
  });
}

/** The whole group on one page: a row per person, opening to the entries they paid for. */
export function GroupBreakdown({ trip, txs, onSelect }: { trip: Trip; txs: Tx[]; onSelect: (tx: Tx) => void }) {
  const { people, who } = useLedger();
  return (
    <div className="panel" data-testid="group-breakdown">
      {personTotals(trip, txs).map((r) => {
        const paidFor = txs.filter((t) => t.payer_id === r.p && (t.type === 'expense' || t.type === 'refund'));
        return (
          <details key={r.p} className="person-breakdown" data-testid={`breakdown-${r.p}`}>
            <summary>
              <span className="who"><Avatar id={r.p} name={people.get(r.p)?.name ?? '?'} small />{who(r.p)}</span>
              <span className="figures">
                <span><span className="faint small">Paid</span><MoneyList map={r.paid} empty="—" /></span>
                <span><span className="faint small">Share</span><MoneyList map={r.share} empty="—" /></span>
                <span><span className="faint small">Balance</span><MoneyList map={r.net} sign empty="settled" /></span>
              </span>
            </summary>
            {paidFor.length ? <TxList txs={paidFor} showTrip={false} onSelect={onSelect} as={r.p} /> : <div className="simple-row muted">Paid for nothing on this trip.</div>}
          </details>
        );
      })}
      <div className="panel-foot">Tap a name to see what they paid for. Plus is owed money, minus owes it.</div>
    </div>
  );
}
