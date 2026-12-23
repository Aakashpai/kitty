import { useEffect, useState } from 'react';
import type { Visit } from '../../engine/index.ts';
import { api, errorText } from '../api.ts';
import { useLedger } from '../store.tsx';
import { DangerButton, ErrorBox, fmtWhen } from './ui.tsx';

const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];

/** Who opened a share link or the site: one entry per person, latest first, opening to their devices and history. */
export function Visits() {
  const { state, people } = useLedger();
  const [list, setList] = useState<Visit[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<Visit[]>('GET', '/api/visits').then((v) => { setList(v); setErr(null); }).catch((e) => setErr(errorText(e)));
  useEffect(() => { void load(); }, []);
  const save = async (fn: () => Promise<unknown>) => { try { await fn(); await load(); } catch (e) { setErr(errorText(e)); } };
  // Unnamed devices are numbered in the order they first came; devices given the same name are one person.
  const numbers = uniq([...(list ?? [])].sort((a, b) => a.id - b.id).map((v) => v.visitor));
  const nameOf = (v: Visit) => (v.person_id != null && people.get(v.person_id)?.name) || `Visitor ${numbers.indexOf(v.visitor) + 1}`;
  const groups = new Map<string, Visit[]>();
  for (const v of list ?? []) {
    const k = v.person_id != null && people.has(v.person_id) ? `p${v.person_id}` : v.visitor;
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  return (
    <div className="panel" data-testid="visits-panel">
      <div className="panel-head"><h3>Visits</h3><span className="faint small">{groups.size ? `${groups.size} ${groups.size === 1 ? 'person' : 'people'}, ${list!.length} visit${list!.length === 1 ? '' : 's'}` : 'Who opened your links and the site'}</span></div>
      <ErrorBox error={err} />
      {list && !list.length && <div className="panel-body faint small">Nobody yet. Your own visits while signed in are not counted.</div>}
      {[...groups].map(([k, visits]) => (
        <details key={k} className="person-breakdown" data-testid={`visitor-${k}`}>
          <summary>
            <span className="grow">{nameOf(visits[0]!)}</span>
            <span className="faint small">{visits.length} visit{visits.length === 1 ? '' : 's'} · last {fmtWhen(visits[0]!.last_at)}</span>
            <span className="visit-from muted small">{[...uniq(visits.map((v) => v.device)), ...uniq(visits.map((v) => v.city))].join(' · ')}</span>
          </summary>
          {uniq(visits.map((v) => v.visitor)).map((d) => {
            const own = visits.filter((v) => v.visitor === d);
            return (
              <div key={d} className="visit-device">
                <div className="row between">
                  <span className="small">{own[0]!.device} · IP {uniq(own.map((v) => v.ip)).join(', ') || 'not recorded'}</span>
                  <span className="row">
                    <select value={own[0]!.person_id ?? ''} onChange={(e) => { const p = e.target.value; void save(() => api('PUT', `/api/visitors/${d}`, { person_id: p ? Number(p) : null })); }} aria-label="Whose device is this?">
                      <option value="">Who is this?</option>
                      {state.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                    <DangerButton confirm="Remove this device’s visits from the list?" onConfirm={() => save(() => api('DELETE', `/api/visitors/${d}`))}>Remove</DangerButton>
                  </span>
                </div>
                {own.map((v) => (
                  <div key={v.id} className="visit-line small">
                    <span className="muted">{fmtWhen(v.at)}</span>
                    <span>{[v.trip, v.share_person && `${v.share_person}’s view`].filter(Boolean).join(' · ') || 'The site'}<span className="faint"> · {[v.pages, v.city].filter(Boolean).join(' · ')}</span></span>
                  </div>
                ))}
              </div>
            );
          })}
        </details>
      ))}
      <div className="panel-foot">Open a visitor to say who it is: that device keeps the name, and all of one person’s devices become one entry. The city is a guess from the IP address and can be off.</div>
    </div>
  );
}
