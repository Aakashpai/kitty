import { useEffect, useState } from 'react';
import type { Visit } from '../../engine/index.ts';
import { api, errorText } from '../api.ts';
import { useLedger } from '../store.tsx';
import { ErrorBox, fmtWhen } from './ui.tsx';

/** Who opened a share link or the site, newest first. A device starts as "Visitor 3" until the owner says whose it is. */
export function Visits() {
  const { state } = useLedger();
  const [list, setList] = useState<Visit[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<Visit[]>('GET', '/api/visits').then((v) => { setList(v); setErr(null); }).catch((e) => setErr(errorText(e)));
  useEffect(() => { void load(); }, []);
  const devices = [...new Set([...(list ?? [])].reverse().map((v) => v.visitor))]; // numbered in the order they first came
  const name = async (visitor: string, person: string) => {
    try { await api('PUT', `/api/visitors/${visitor}`, { person_id: person ? Number(person) : null }); await load(); } catch (e) { setErr(errorText(e)); }
  };
  return (
    <div className="panel" data-testid="visits-panel">
      <div className="panel-head"><h3>Visits</h3><span className="faint small">{list?.length ? `${list.length} visit${list.length === 1 ? '' : 's'} from ${devices.length} device${devices.length === 1 ? '' : 's'}` : 'Who opened your links and the site'}</span></div>
      <ErrorBox error={err} />
      {list && !list.length && <div className="panel-body faint small">Nobody yet. Your own visits while signed in are not counted.</div>}
      {!!list?.length && (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Who</th><th>Opened</th><th>Looked at</th><th>From</th><th>When</th></tr></thead>
            <tbody>
              {list.map((v) => (
                <tr key={v.id} data-testid={`visit-${v.id}`}>
                  <td>
                    <select value={v.person_id ?? ''} onChange={(e) => void name(v.visitor, e.target.value)} aria-label="Whose device is this?">
                      <option value="">Visitor {devices.indexOf(v.visitor) + 1}</option>
                      {state.people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </td>
                  <td>{[v.trip, v.share_person && `${v.share_person}’s view`].filter(Boolean).join(' · ') || 'The site'}</td>
                  <td className="muted">{v.pages}</td>
                  <td className="muted">{[v.device, v.city].filter(Boolean).join(' · ')}</td>
                  <td className="muted">{fmtWhen(v.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="panel-foot">Pick a name once and that device keeps it, past visits included. The city is a guess from the connection and can be off.</div>
    </div>
  );
}
