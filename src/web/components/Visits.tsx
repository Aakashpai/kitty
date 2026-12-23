import { useEffect, useState } from 'react';
import type { Id, Share, Visit } from '../../engine/index.ts';
import { api, errorText } from '../api.ts';
import { useLedger } from '../store.tsx';
import { DangerButton, ErrorBox, fmtWhen } from './ui.tsx';

const uniq = (xs: (string | null)[]) => [...new Set(xs.filter((x): x is string => !!x))];

/** Who opened each share link, and the site: a switch per link (off to begin with), and under it one entry per person. */
export function Visits({ linkName }: { linkName: (x: Share) => string }) {
  const { state, reload } = useLedger();
  const [list, setList] = useState<Visit[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<Visit[]>('GET', '/api/visits').then((v) => { setList(v); setErr(null); }).catch((e) => setErr(errorText(e)));
  useEffect(() => { void load(); }, []);
  const save = async (fn: () => Promise<unknown>) => { try { await fn(); await load(); } catch (e) { setErr(errorText(e)); } };
  const track = (id: Id | null, on: boolean) => void save(async () => { await (id == null ? api('PUT', '/api/settings', { track_site: on }) : api('PUT', `/api/shares/${id}`, { track: on })); await reload(); });
  // Unnamed devices are numbered in the order they first came, the same number on every link.
  const numbers = uniq([...list].sort((a, b) => a.id - b.id).map((v) => v.visitor));
  const gone = [...new Set(list.map((v) => v.share_id))].filter((id) => id != null && !state.shares.some((s) => s.id === id));
  const links: { id: Id | null; name: string; label?: string | null; on: boolean | null }[] = [
    ...state.shares.map((s) => ({ id: s.id, name: linkName(s), label: s.label, on: !!s.track })),
    { id: null, name: 'The site itself', label: 'The sign-in page, and friends who sign in', on: !!state.settings.track_site },
    ...gone.map((id) => { const v = list.find((x) => x.share_id === id)!; return { id, name: [v.trip, v.share_person && `${v.share_person}’s view`].filter(Boolean).join(' · ') || 'A link', label: 'Link turned off', on: null }; }),
  ];
  return (
    <div className="panel" data-testid="visits-panel">
      <div className="panel-head"><h3>Visits</h3><span className="faint small">Off until you switch a link on</span></div>
      <ErrorBox error={err} />
      {links.map((l) => {
        const visits = list.filter((v) => v.share_id === l.id);
        return (
          <section key={l.id ?? 'site'} className="visit-link" data-testid={`visits-${l.id ?? 'site'}`}>
            <div className="row between">
              <span><span>{l.name}</span>{l.label && <span className="faint small"> · {l.label}</span>}</span>
              {l.on != null && <label className="check"><input type="checkbox" checked={l.on} onChange={(e) => track(l.id, e.target.checked)} data-testid={`track-${l.id ?? 'site'}`} /><span>Record visits</span></label>}
            </div>
            {visits.length ? <Visitors visits={visits} numbers={numbers} save={save} /> : l.on && <div className="faint small visit-none">Nobody yet.</div>}
          </section>
        );
      })}
      <div className="panel-foot">Your own visits while signed in are never recorded. Open a visitor to say who it is: that device keeps the name on every link, and one person’s devices become one entry. Switching a link off keeps what was already recorded.</div>
    </div>
  );
}

/** One link's visitors, latest first: devices given the same name are one person. */
function Visitors({ visits: all, numbers, save }: { visits: Visit[]; numbers: string[]; save: (fn: () => Promise<unknown>) => Promise<void> }) {
  const { state, people } = useLedger();
  const nameOf = (v: Visit) => (v.person_id != null && people.get(v.person_id)?.name) || `Visitor ${numbers.indexOf(v.visitor) + 1}`;
  const groups = new Map<string, Visit[]>();
  for (const v of all) {
    const k = v.person_id != null && people.has(v.person_id) ? `p${v.person_id}` : v.visitor;
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  return (
    <>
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
                    <DangerButton confirm="Remove this device’s visits from every link?" onConfirm={() => save(() => api('DELETE', `/api/visitors/${d}`))}>Remove</DangerButton>
                  </span>
                </div>
                {own.map((v) => (
                  <div key={v.id} className="visit-line small">
                    <span className="muted">{fmtWhen(v.at)}</span>
                    <span>{[v.pages, v.city].filter(Boolean).join(' · ')}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </details>
      ))}
    </>
  );
}
