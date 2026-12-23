import { useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { computeBalances, computeHomeBalances, currencySymbol, formatAmount, negligible, pairwiseDebts, simplifiedDebts, type Id, type Tx } from '../../engine/index.ts';
import { featureOn, useLedger } from '../store.tsx';
import { ExportButton, TxList } from '../components/TxList.tsx';
import { SquareButton } from '../components/BalancesView.tsx';
import { TxDetail } from '../components/TxDetail.tsx';
import { GroupBreakdown } from '../components/GroupBreakdown.tsx';
import { CategorySpend, type CategoryPick } from '../components/CategorySpend.tsx';
import { Avatar, Money, MoneyList } from '../components/ui.tsx';
import { ScopeSeg, inScope } from './Transactions.tsx';

const RECENT = 8;
const readSettleMode = (simple: boolean) => { try { const m = localStorage.getItem('settle-mode'); return m ? m === 'simple' : simple; } catch { return simple; } };

/** Phone-first summary: your position, who pays whom, what was spent, latest entries. Used by the in-app "Simple view" and by simple share links. */
export function SimpleView({ scope, onScope, focus: focusProp }: { scope: string; onScope?: (s: string) => void; focus?: Id }) {
  const { state, me, who, people, readOnly, rateCtx } = useLedger();
  const [showAll, setShowAll] = useState(false);
  const [selected, setSelected] = useState<Tx | null>(null);
  const [cat, setCat] = useState<CategoryPick | null>(null);
  const [simplifyPref, setSimplifyState] = useState(() => readSettleMode(readOnly)); // links open on Simplified until the visitor picks Exact
  // The owner can switch the option off for everyone. A person link holds only that person's entries, so a plan made from it could name other payees than the trip's.
  const canSimplify = featureOn(state, 'simplified') && state.shared_person_id == null;
  const simplify = simplifyPref && canSimplify;
  const setSimplify = (v: boolean) => { setSimplifyState(v); try { localStorage.setItem('settle-mode', v ? 'simple' : 'exact'); } catch { /* private mode */ } };
  // A person share link, or the admin opening someone from People: the page speaks about that person and shows only their entries.
  const focus = focusProp ?? (readOnly && state.shared_person_id != null ? me.id : null);
  const subject = focus ?? me.id;
  const involves = (t: Tx, p: Id) => t.payer_id === p || t.payee_id === p || t.splits.some((s) => s.person_id === p);
  const scopeTxs = useMemo(() => state.transactions.filter((t) => inScope(t, scope)), [state.transactions, scope]);
  const txs = useMemo(() => scopeTxs.filter((t) => focus == null || involves(t, focus)), [scopeTxs, focus]);
  const b = useMemo(() => computeBalances(scopeTxs), [scopeTxs]);
  const h = useMemo(() => computeHomeBalances(scopeTxs, rateCtx), [scopeTxs, rateCtx]);
  const home = rateCtx.home;
  const trip = /^\d+$/.test(scope) ? rateCtx.trips.find((t) => t.id === Number(scope)) : undefined;
  const myNet = b.net.get(subject) ?? new Map<string, number>();
  const myHome = h.net.get(subject)?.get(home) ?? 0;
  const foreign = txs.some((t) => t.currency !== home);
  const exact = !h.unconverted.size;
  // Under ₹10 left over from exchange rates and rounding counts as settled; the hero still says how much it is.
  const settled = (myHome === 0 || (exact && negligible(myHome, home, rateCtx.small))) && ![...myNet].some(([c, v]) => v !== 0 && !(c === home && negligible(v, home, rateCtx.small)));
  const tiny = (amount: number | null) => amount != null && negligible(amount, home, rateCtx.small);
  const under = `${currencySymbol(home)}${(rateCtx.small ?? 10).toLocaleString('en-IN')}`;
  const isYou = subject === me.id;
  const name = isYou ? 'You' : who(subject);
  const own = isYou ? 'Your' : `${who(subject)}’s`;
  // Exact: who owes whom from what was actually paid. Simplified: the fewest payments that leave everyone
  // in the same position, which can pair people who did not deal with each other. The home-currency figure comes
  // from the same calculation as the headline, so the two always agree; the per-currency pieces sit underneath.
  const mine = (d: { from: Id; to: Id }) => focus == null || d.from === focus || d.to === focus;
  const rows: { from: Id; to: Id; home: number | null; parts: Map<string, number> }[] = [];
  const addPart = (parts: Map<string, number>, cur: string, v: number) => parts.set(cur, (parts.get(cur) ?? 0) + v);
  if (exact) {
    const main = simplify ? simplifiedDebts(h) : pairwiseDebts(h);
    const pieces = simplify ? [] : pairwiseDebts(b); // simplified rows are one home-currency figure each; per-currency routes would differ
    for (const d of main.filter(mine)) {
      const parts = new Map<string, number>();
      for (const x of pieces) {
        if (x.from === d.from && x.to === d.to) addPart(parts, x.currency, x.amount);
        else if (!simplify && x.from === d.to && x.to === d.from) addPart(parts, x.currency, -x.amount);
      }
      rows.push({ from: d.from, to: d.to, home: d.amount, parts });
    }
  } else {
    for (const x of (simplify ? simplifiedDebts(b) : pairwiseDebts(b)).filter(mine)) {
      let row = rows.find((r) => r.from === x.from && r.to === x.to);
      if (!row) rows.push((row = { from: x.from, to: x.to, home: null, parts: new Map() }));
      addPart(row.parts, x.currency, x.amount);
    }
  }
  const Person = ({ id }: { id: Id }) => <span className="who"><Avatar id={id} name={people.get(id)?.name ?? '?'} small />{who(id)}</span>;
  const listed = cat ? txs.filter(cat.match) : txs;
  const recent = showAll ? listed : listed.slice(0, RECENT);
  return (
    <div className="simple stack">
      {onScope && state.trips.length > 0 && <ScopeSeg value={scope} onChange={(s) => { setCat(null); onScope(s); }} testId="simple-scope" />}
      {(!readOnly || focus != null) && (
        <div className={`simple-hero ${settled ? '' : myHome > 0 ? 'pos' : myHome < 0 ? 'neg' : ''}`} data-testid="simple-hero">
          <div className="label">{settled ? `${name} ${isYou ? 'are' : 'is'} settled up` : myHome > 0 ? `${name} ${isYou ? 'are' : 'is'} owed` : myHome < 0 ? `${name} ${isYou ? 'owe' : 'owes'}` : `${own} position`}</div>
          {!settled && myHome !== 0 && exact && <div className="big">{formatAmount(Math.abs(myHome), home)}</div>}
          {settled && myHome !== 0 && <div className="muted small">{formatAmount(Math.abs(myHome), home)} left over from exchange rates, too small to settle</div>}
          {foreign && !settled && <div className={exact ? 'muted small' : 'big'}><MoneyList map={myNet} sign /></div>}
        </div>
      )}
      <section>
        <div className="settle-head">
          <h2>Settle up</h2>
          {canSimplify && (
            <div className="seg" data-testid="settle-mode">
              <button className={!simplify ? 'on' : ''} onClick={() => setSimplify(false)}>Exact</button>
              <button className={simplify ? 'on' : ''} onClick={() => setSimplify(true)}>Simplified</button>
            </div>
          )}
        </div>
        <div className="panel" data-testid="simple-settle">
          {rows.length === 0 && <div className="simple-row muted">Nobody owes anyone anything.</div>}
          {rows.map((p) => (
            <div className={`simple-row ${tiny(p.home) ? 'faint' : ''}`} key={`${p.from}-${p.to}`}>
              <span className="pair"><Person id={p.from} /><span className="arrow"><ArrowRight /></span><Person id={p.to} /></span>
              <span className="amt">
                {p.home != null ? <Money amount={p.home} currency={home} /> : <MoneyList map={p.parts} />}
                {p.home != null && [...p.parts.keys()].some((c) => c !== home) ? <span className="faint small"><MoneyList map={p.parts} /></span> : null}
              </span>
              {tiny(p.home) && (
                <span className="simple-row-note">
                  <span>Negligible · under {under}</span>
                  {!simplify && <SquareButton txs={scopeTxs} from={p.from} to={p.to} />}
                </span>
              )}
            </div>
          ))}
          {rows.some((r) => tiny(r.home)) && <div className="panel-foot" data-testid="negligible-note">Under {under} is left over from exchange rates and rounding: shown so nothing is hidden, but nobody needs to pay it.{featureOn(state, 'square') ? ' Call it square clears it for good if you both agree.' : ''}</div>}
          {rows.length > 0 && simplify && <div className="panel-foot">Fewer payments, same totals: everyone still pays or gets back the same amount overall, though who they pay can differ from Exact.</div>}
        </div>
      </section>
      {trip && focus == null && (
        <section>
          <h2>Who paid what</h2>
          <GroupBreakdown trip={trip} txs={txs} onSelect={setSelected} />
        </section>
      )}
      <section>
        <h2>{focus != null ? `${own} share of spending` : `Spent${trip ? ` on ${trip.name}` : ''}`}</h2>
        <CategorySpend txs={txs} budget={focus == null ? trip?.budget : null} person={readOnly && focus == null ? undefined : subject} label={isYou ? 'You' : who(subject)} everyone={focus == null} compact selected={cat?.label ?? null} onSelect={setCat} />
      </section>
      <section>
        <div className="row between"><h2>{cat ? cat.label : showAll ? 'All entries' : 'Latest'}</h2><span className="row">{listed.length > RECENT && <button className="ghost small" onClick={() => setShowAll((v) => !v)} data-testid="simple-more">{showAll ? 'Show fewer' : `Show all ${listed.length}`}</button>}<ExportButton txs={listed} title={[focus != null ? who(subject) : '', trip?.name ?? '', cat?.label ?? ''].filter(Boolean).join(' ') || 'Kitty'} /></span></div>
        <div className="panel"><TxList txs={recent} showTrip={!trip} onSelect={setSelected} as={subject} /></div>
      </section>
      {selected && <TxDetail tx={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
