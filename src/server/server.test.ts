import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { computeBalances, pairwiseDebts, type LedgerState, type Tx } from '../engine/index.ts';
import { createApp, sampleOn } from './app.ts';
import { seed } from './seed.ts';

const SECRET = 'test-secret';
const boot = async () => {
  const app = await createApp({ url: ':memory:', staticDir: null, secret: SECRET });
  await new Promise<void>((r) => app.server.listen(0, r));
  const base = `http://localhost:${(app.server.address() as { port: number }).port}`;
  return { ...app, base };
};
const app = await boot();
after(() => { app.server.close(); app.db.close(); });

type Json = Record<string, unknown> & { error?: string; details?: string[] };
/** A tiny browser: remembers the session cookie between calls. */
const jar = (base = app.base, from: Record<string, string> = {}) => {
  let cookie = '';
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', cookie, ...from }, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0]!;
    return { status: res.status, json: (await res.json().catch(() => ({}))) as Json };
  };
  const raw = (method: string, path: string, body?: BodyInit) => fetch(base + path, { method, headers: { cookie, 'content-type': 'application/octet-stream' }, body });
  const ok = async (method: string, path: string, body?: unknown) => {
    const r = await call(method, path, body);
    assert.equal(r.status, 200, `${method} ${path}: ${JSON.stringify(r.json)}`);
    return r.json;
  };
  return { call, ok, raw, state: async () => (await ok('GET', '/api/state')) as unknown as LedgerState };
};
const owner = jar();
const anon = jar();

test('fresh ledger: setup required, nothing readable before sign-in', async () => {
  assert.deepEqual((await anon.ok('GET', '/api/auth/status')), { needsSetup: true, user: null });
  assert.equal((await anon.call('GET', '/api/state')).status, 401);
  assert.equal((await anon.call('POST', '/api/transactions', {})).status, 401);
  assert.equal((await anon.call('POST', '/api/auth/setup', { email: 'me@example.com', name: 'Aakash', password: 'short' })).status, 400);
  assert.equal((await anon.call('POST', '/api/auth/setup', { email: 'not-an-email', name: 'Aakash', password: 'longenough' })).status, 400);
  const setup = await owner.ok('POST', '/api/auth/setup', { email: 'Me@Example.com', name: 'Aakash', password: 'correct horse battery' });
  assert.equal((setup.user as { role: string }).role, 'owner');
  assert.equal((await anon.call('POST', '/api/auth/setup', { email: 'x@example.com', name: 'X', password: 'longenough' })).status, 409, 'setup is one-time');
  const status = await owner.ok('GET', '/api/auth/status');
  assert.equal(status.needsSetup, false);
  assert.equal((status.user as { email: string }).email, 'me@example.com');
  const s = await owner.state();
  assert.equal(s.user?.role, 'owner');
  assert.equal(s.people.find((p) => p.is_me)?.name, 'Aakash', 'owner name replaces the placeholder "Me"');
  assert.ok(Array.isArray(s.users) && s.users.length === 1);
});

test('login and logout', async () => {
  const j = jar();
  assert.equal((await j.call('POST', '/api/auth/login', { email: 'me@example.com', password: 'wrong password' })).status, 401);
  assert.equal((await j.call('GET', '/api/state')).status, 401);
  await j.ok('POST', '/api/auth/login', { email: 'ME@example.com', password: 'correct horse battery' });
  assert.equal((await j.call('GET', '/api/state')).status, 200);
  await j.ok('POST', '/api/auth/logout');
  assert.equal((await j.call('GET', '/api/state')).status, 401);
  // a forged cookie is rejected
  const forged = await fetch(app.base + '/api/state', { headers: { cookie: 'ledger_session=eyJ1aWQiOjEsImV4cCI6OTk5OTk5OTk5OTk5OX0.bad' } });
  assert.equal(forged.status, 401);
});

test('ledger end to end: people, accounts, trip, every transaction type, balances, guards', async () => {
  const s0 = await owner.state();
  const me = s0.people.find((p) => p.is_me)!.id;
  const alice = (await owner.ok('POST', '/api/people', { name: 'Alice' })).id as number;
  const bob = (await owner.ok('POST', '/api/people', { name: 'Bob' })).id as number;
  assert.equal((await owner.call('POST', '/api/people', { name: '  ' })).status, 400);

  const bank = (await owner.ok('POST', '/api/accounts', { name: 'Bank', type: 'bank', currency: 'inr', opening_balance: 10_000_000 })).id as number;
  const cash = (await owner.ok('POST', '/api/accounts', { name: 'SGD cash', type: 'cash', currency: 'SGD' })).id as number;
  assert.equal((await owner.call('POST', '/api/accounts', { name: 'X', type: 'piggy', currency: 'SGD' })).status, 400);

  const trip = (await owner.ok('POST', '/api/trips', { name: 'SG', currency: 'SGD', start_date: '2026-03-12', end_date: '2026-03-16', members: [me, alice, bob] })).id as number;
  assert.equal((await owner.call('POST', '/api/trips', { name: 'Bad', currency: 'SGD', start_date: '2026-03-12', end_date: '2026-03-01' })).status, 400);

  await owner.ok('POST', '/api/transactions', { type: 'withdrawal', date: '2026-03-12', currency: 'INR', amount: 3_100_000, payer_id: me, from_account_id: bank, to_account_id: cash, to_amount: 50_000, fee_amount: 20_000, trip_id: trip, description: 'ATM' });
  const dinner = await owner.ok('POST', '/api/transactions', { type: 'expense', date: '2026-03-12', description: 'Dinner', currency: 'SGD', amount: 12_000, payer_id: me, from_account_id: cash, trip_id: trip, split_method: 'equal', splits: [{ person_id: me, amount: 4_000 }, { person_id: alice, amount: 4_000 }, { person_id: bob, amount: 4_000 }] });
  const bad = await owner.call('POST', '/api/transactions', { type: 'expense', date: '2026-03-12', description: 'Bad', currency: 'SGD', amount: 12_000, payer_id: me, splits: [{ person_id: me, amount: 1 }] });
  assert.equal(bad.status, 422);
  assert.ok(bad.json.details!.some((d) => /add up/.test(d)));
  await owner.ok('POST', '/api/transactions', { type: 'repayment', date: '2026-03-13', currency: 'SGD', amount: 4_000, payer_id: bob, payee_id: me, to_account_id: cash, trip_id: trip, method: 'cash' });
  const refund = await owner.ok('POST', '/api/transactions', { type: 'refund', date: '2026-03-14', description: 'Dinner overcharge', currency: 'SGD', amount: 3_000, payer_id: me, to_account_id: cash, trip_id: trip, linked_tx_id: dinner.id, splits: [{ person_id: me, amount: 1_000 }, { person_id: alice, amount: 1_000 }, { person_id: bob, amount: 1_000 }] });
  await owner.ok('POST', '/api/transactions', { type: 'income', date: '2026-03-01', description: 'Salary', currency: 'INR', amount: 5_000_000, payer_id: me, to_account_id: bank });
  assert.equal((await owner.call('POST', '/api/transactions', { type: 'transfer', date: '2026-03-01', currency: 'INR', amount: 100, payer_id: me, from_account_id: bank, to_account_id: bank })).status, 422);
  assert.equal((await owner.call('POST', '/api/transactions', { type: 'expense', date: '2026-03-12', description: 'Nope', currency: 'SGD', amount: 100, payer_id: me, trip_id: 9999, splits: [{ person_id: me, amount: 100 }] })).status, 422, 'unknown trip');

  const s1 = await owner.state();
  assert.equal(s1.transactions.length, 5);
  const b = computeBalances(s1.transactions, s1.accounts);
  assert.equal(b.accounts.get(bank), 10_000_000 - 3_100_000 - 20_000 + 5_000_000);
  assert.equal(b.accounts.get(cash), 50_000 - 12_000 + 4_000 + 3_000);
  assert.deepEqual(pairwiseDebts(b), [{ from: me, to: bob, currency: 'SGD', amount: 1_000 }, { from: alice, to: me, currency: 'SGD', amount: 3_000 }]);

  assert.equal((await owner.call('DELETE', `/api/transactions/${dinner.id}`)).status, 409, 'expense with a refund cannot be deleted');
  assert.equal((await owner.call('DELETE', `/api/accounts/${cash}`)).status, 409, 'referenced account cannot be deleted');
  assert.equal((await owner.call('DELETE', `/api/trips/${trip}`)).status, 409, 'trip with transactions cannot be deleted');
  assert.equal((await owner.call('DELETE', `/api/people/${alice}`)).status, 409, 'person in splits cannot be deleted');
  assert.equal((await owner.call('DELETE', `/api/people/${me}`)).status, 400);
  assert.equal((await owner.call('POST', '/api/seed')).status, 409);
  assert.equal((await owner.call('GET', '/api/transactions/424242')).status, 404);

  const edited = await owner.ok('PUT', `/api/transactions/${refund.id}`, { ...refund, amount: 6_000, splits: [{ person_id: me, amount: 2_000 }, { person_id: alice, amount: 2_000 }, { person_id: bob, amount: 2_000 }] });
  assert.equal(edited.amount, 6_000);
  assert.equal((await owner.call('PUT', `/api/transactions/${refund.id}`, { ...refund, amount: 20_000, splits: [{ person_id: me, amount: 20_000 }] })).status, 422);
  await owner.ok('DELETE', `/api/transactions/${refund.id}`);
  await owner.ok('DELETE', `/api/transactions/${dinner.id}`);
  const s2 = await owner.state();
  assert.equal(s2.transactions.length, 3);
  assert.ok(s2.activity.some((a) => a.action === 'delete' && a.entity_id === dinner.id && JSON.parse(a.payload!).description === 'Dinner'));
  // a person without transactions can be deleted; archived people stay
  await owner.ok('PUT', `/api/people/${alice}`, { name: 'Alice', archived: 0, upi_id: ' alice@okaxis ' });
  assert.equal((await owner.state()).people.find((p) => p.id === alice)!.upi_id, 'alice@okaxis');
  assert.equal((await owner.call('PUT', `/api/people/${alice}`, { name: 'Alice', archived: 0, upi_id: 'not a vpa' })).status, 400);
  const temp = (await owner.ok('POST', '/api/people', { name: 'Temp' })).id as number;
  await owner.ok('PUT', `/api/people/${temp}`, { name: 'Temp', archived: 1 });
  await owner.ok('DELETE', `/api/people/${temp}`);
  const recon = await owner.ok('POST', '/api/reconciliations', { account_id: cash, date: '2026-03-16', counted_amount: 40_000, expected_amount: 45_000, note: 'short' });
  await owner.ok('DELETE', `/api/reconciliations/${recon.id}`);
  await owner.ok('PUT', '/api/settings', { home_currency: 'sgd' });
  assert.equal((await owner.state()).settings.home_currency, 'SGD');
  // exchange rates: global and per trip
  await owner.ok('PUT', '/api/settings', { rates: { inr: '0.0133', MYR: 0.31 } });
  assert.deepEqual((await owner.state()).settings.rates, { INR: 0.0133, MYR: 0.31 });
  assert.equal((await owner.call('PUT', '/api/settings', { rates: { SGD: -1 } })).status, 400);
  assert.equal((await owner.call('PUT', '/api/settings', { rates: { Rupee: 1 } })).status, 400);
  const tripRow = (await owner.state()).trips[0]!;
  await owner.ok('PUT', `/api/trips/${tripRow.id}`, { ...tripRow, rates: { INR: 0.0125 } });
  assert.deepEqual((await owner.state()).trips[0]!.rates, { INR: 0.0125 });
  await owner.ok('PUT', `/api/trips/${tripRow.id}`, { ...tripRow, rates: {} });
  assert.equal((await owner.state()).trips[0]!.rates, null);
});

test('invites: owner invites a person, invitee signs up as that person, access can be removed', async () => {
  const s = await owner.state();
  const alice = s.people.find((p) => p.name === 'Alice')!.id;
  const member = jar();
  assert.equal((await member.call('POST', '/api/invites', { person_id: alice })).status, 401);
  const inv = await owner.ok('POST', '/api/invites', { person_id: alice });
  assert.ok(typeof inv.token === 'string' && (inv.token as string).length > 20);
  assert.equal((await anon.call('GET', '/api/invites/not-a-real-token')).status, 410);
  const info = await anon.ok('GET', `/api/invites/${inv.token}`);
  assert.equal(info.person_name, 'Alice');
  assert.equal(info.owner_name, 'Aakash');
  assert.equal((await member.call('POST', `/api/invites/${inv.token}/accept`, { email: 'alice@example.com', password: 'tiny' })).status, 400);
  assert.equal((await member.call('POST', `/api/invites/${inv.token}/accept`, { email: 'me@example.com', password: 'alice is here' })).status, 409, 'email already used');
  const accepted = await member.ok('POST', `/api/invites/${inv.token}/accept`, { email: 'alice@example.com', name: 'Alice K', password: 'alice is here' });
  assert.equal((accepted.user as { role: string }).role, 'member');
  assert.equal((await anon.call('GET', `/api/invites/${inv.token}`)).status, 410, 'single use');
  const ms = await member.state();
  assert.equal(ms.user?.person_id, alice, 'member is linked to Alice');
  assert.equal(ms.users, undefined, 'members do not see the user list');
  assert.equal((await member.call('POST', '/api/invites', { person_id: alice })).status, 403);
  assert.equal((await member.call('GET', '/api/backup')).status, 403);
  assert.equal((await member.call('POST', '/api/seed')).status, 403);
  // members can still record transactions
  await member.ok('POST', '/api/transactions', { type: 'expense', date: '2026-03-15', description: 'Alice coffee', currency: 'SGD', amount: 500, payer_id: alice, splits: [{ person_id: alice, amount: 500 }] });
  assert.equal((await owner.call('POST', '/api/invites', { person_id: alice })).status, 409, 'already has a login');
  const os = await owner.state();
  assert.equal(os.users!.length, 2);
  assert.equal((await owner.call('DELETE', `/api/people/${alice}`)).status, 409, 'person with a login cannot be deleted');
  const aliceUser = os.users!.find((u) => u.email === 'alice@example.com')!;
  assert.equal((await owner.call('DELETE', `/api/users/${os.user!.id}`)).status, 400, 'owner cannot remove themselves');
  await owner.ok('DELETE', `/api/users/${aliceUser.id}`);
  assert.equal((await member.call('GET', '/api/state')).status, 401, 'removed user is signed out everywhere');
  // pending invites can be cancelled
  const inv2 = await owner.ok('POST', '/api/invites', { person_id: alice });
  assert.equal((await owner.state()).invites!.length, 1);
  await owner.ok('DELETE', `/api/invites/${inv2.id}`);
  assert.equal((await owner.state()).invites!.length, 0);
  assert.equal((await anon.call('GET', `/api/invites/${inv2.token}`)).status, 410);
});

test('share links: anyone with the link sees one trip, read-only, without account balances', async () => {
  const s = await owner.state();
  const trip = s.trips[0]!;
  assert.equal((await owner.call('POST', '/api/shares', { trip_id: 9999 })).status, 404);
  const share = await owner.ok('POST', '/api/shares', { trip_id: trip.id, label: 'For the group' });
  assert.equal((await anon.call('GET', '/api/shared/nope')).status, 404);
  const view = (await anon.ok('GET', `/api/shared/${share.token}`)) as unknown as LedgerState;
  assert.equal(view.user, null);
  assert.deepEqual(view.trips.map((t) => t.id), [trip.id]);
  assert.ok(view.accounts.length > 0 && view.accounts.every((a) => a.opening_balance === 0), 'account names travel for valuing card charges, balances do not');
  assert.ok(view.transactions.length > 0);
  for (const tx of view.transactions) {
    assert.equal(tx.trip_id, trip.id);
    assert.ok(['expense', 'refund', 'repayment'].includes(tx.type), 'withdrawals and income are private');
  }
  assert.ok(!view.transactions.some((t) => t.description === 'ATM'));
  assert.equal((await anon.call('POST', '/api/transactions', {})).status, 401, 'a link never grants write access');
  assert.ok((await owner.state()).shares.some((x) => x.id === share.id));
  await owner.ok('DELETE', `/api/shares/${share.id}`);
  assert.equal((await anon.call('GET', `/api/shared/${share.token}`)).status, 404, 'revoked');
  assert.ok(!(await owner.state()).shares.some((x) => x.id === share.id));
});

test('health, unknown routes, bad JSON', async () => {
  assert.equal((await anon.ok('GET', '/api/health')).ok, true);
  assert.equal((await anon.call('GET', '/api/nope')).status, 404);
  const res = await fetch(app.base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{not json' });
  assert.equal(res.status, 400);
});

test('backup and restore into a fresh deployment keeps data and logins', async () => {
  const backup = await owner.ok('GET', '/api/backup');
  const other = await boot();
  try {
    const o = jar(other.base);
    await o.ok('POST', '/api/auth/setup', { email: 'temp@example.com', name: 'Temp', password: 'temporary pass' });
    await o.ok('POST', '/api/restore', backup);
    // the backup carried the original users, so the original owner can sign in on the new deployment
    const back = jar(other.base);
    await back.ok('POST', '/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' });
    const s3 = await back.state();
    const s2 = await owner.state();
    assert.deepEqual(s3.transactions, s2.transactions);
    assert.deepEqual(s3.accounts, s2.accounts);
    assert.equal(s3.settings.home_currency, 'SGD');
    assert.equal((await o.call('GET', '/api/state')).status, 401, 'the pre-restore owner session is gone with its user row');
    assert.equal((await back.call('POST', '/api/restore', { nope: 1 })).status, 400);
  } finally {
    other.server.close();
    other.db.close();
  }
});

test('sample data is internally consistent', async () => {
  const fresh = await createApp({ url: ':memory:', staticDir: null, secret: SECRET });
  try {
    await seed(fresh.db);
    const s = await fresh.db.loadState(null);
    assert.ok(s.transactions.length >= 15);
    const b = computeBalances(s.transactions, s.accounts);
    for (const tx of s.transactions as Tx[]) {
      if (tx.type === 'expense' || tx.type === 'refund') assert.equal(tx.splits.reduce((a, x) => a + x.amount, 0), tx.amount, tx.description);
    }
    const totals = new Map<string, number>();
    for (const m of b.net.values()) for (const [cur, v] of m) totals.set(cur, (totals.get(cur) ?? 0) + v);
    for (const [cur, v] of totals) assert.equal(v, 0, cur);
    assert.equal(s.reconciliations.length, 1);
    assert.ok(s.transactions.every((t) => t.date <= new Date().toISOString().slice(0, 10)), 'sample dates are in the past');
  } finally {
    fresh.db.close();
  }
});

test('owner can be provisioned from configuration and can change their password', async () => {
  const pre = await createApp({ url: ':memory:', staticDir: null, secret: SECRET, owner: { email: 'Aakash@Example.com', name: 'Aakash', password: 'kitty-pass' } });
  await new Promise<void>((r) => pre.server.listen(0, r));
  const base = `http://localhost:${(pre.server.address() as { port: number }).port}`;
  try {
    const j = jar(base);
    assert.deepEqual(await j.ok('GET', '/api/auth/status'), { needsSetup: false, user: null });
    assert.equal((await j.call('POST', '/api/auth/setup', { email: 'x@example.com', name: 'X', password: 'longenough' })).status, 409);
    await j.ok('POST', '/api/auth/login', { email: 'aakash@example.com', password: 'kitty-pass' });
    const s = await j.state();
    assert.equal(s.user?.role, 'owner');
    assert.equal(s.people.find((p) => p.is_me)?.name, 'Aakash');
    assert.equal((await j.call('POST', '/api/auth/password', { current: 'wrong', next: 'brand-new-pass' })).status, 400);
    assert.equal((await j.call('POST', '/api/auth/password', { current: 'kitty-pass', next: 'short' })).status, 400);
    const other = jar(base);
    await other.ok('POST', '/api/auth/login', { email: 'aakash@example.com', password: 'kitty-pass' });
    await j.ok('POST', '/api/auth/password', { current: 'kitty-pass', next: 'brand-new-pass' });
    assert.equal((await j.call('GET', '/api/state')).status, 200, 'the device that changed the password stays signed in');
    assert.equal((await other.call('GET', '/api/state')).status, 401, 'every other session is signed out by a password change');
    await j.ok('POST', '/api/auth/logout');
    assert.equal((await j.call('POST', '/api/auth/login', { email: 'aakash@example.com', password: 'kitty-pass' })).status, 401);
    await j.ok('POST', '/api/auth/login', { email: 'aakash@example.com', password: 'brand-new-pass' });
    // a second boot against the same database must not create a second owner
    assert.equal((await pre.db.userCount()), 1);
  } finally {
    pre.server.close();
    pre.db.close();
  }
});

test('documents: vault, folders, ciphertext in chunks, share links, cleanup', async () => {
  const b64 = (n: number) => Buffer.from(Array.from({ length: n }, (_, i) => i % 251)).toString('base64url');
  assert.equal((await anon.call('GET', '/api/docs')).status, 401);
  const empty = (await owner.ok('GET', '/api/docs')) as unknown as { storage: string; vault: unknown };
  assert.equal(empty.storage, 'db');
  assert.equal(empty.vault, null);
  await owner.ok('POST', '/api/docs/vault', { salt: b64(16), check_iv: b64(12), check_ct: b64(32) });
  assert.equal((await owner.call('POST', '/api/docs/vault', { salt: b64(16), check_iv: b64(12), check_ct: b64(32) })).status, 409, 'vault is created once');
  assert.equal((await owner.call('POST', '/api/docs/folders', { name: 'Personal' })).status, 400, 'a top-level folder needs its wrapped key');
  const personal = (await owner.ok('POST', '/api/docs/folders', { name: 'Personal', key_iv: b64(12), key_ct: b64(40) })) as unknown as { id: number };
  const sub = (await owner.ok('POST', '/api/docs/folders', { name: 'Visa', parent_id: personal.id })) as unknown as { id: number; key_ct: string | null };
  assert.equal(sub.key_ct, null, 'subfolders inherit the top-level key');
  // upload: the ciphertext goes up in chunks, then the document is registered
  assert.equal((await owner.call('POST', '/api/docs/upload', { folder_id: sub.id, name: 'passport.pdf', mime: 'application/pdf', size: 0 })).status, 400);
  const slot = (await owner.ok('POST', '/api/docs/upload', { folder_id: sub.id, name: 'passport.pdf', mime: 'application/pdf', size: 5 })) as unknown as { storage_key: string; url: string; chunk: number };
  assert.ok(slot.chunk > 0 && slot.url.endsWith(slot.storage_key));
  assert.equal((await owner.call('POST', '/api/docs', { folder_id: sub.id, name: 'passport.pdf', mime: 'application/pdf', size: 5, storage_key: slot.storage_key, iv: b64(12) })).status, 400, 'nothing uploaded yet');
  assert.equal((await owner.raw('PUT', `${slot.url}?n=0`, Buffer.from('hel'))).status, 200);
  assert.equal((await owner.raw('PUT', `${slot.url}?n=1`, Buffer.from('lo'))).status, 200);
  assert.equal((await anon.raw('PUT', `${slot.url}?n=2`, Buffer.from('x'))).status, 401, 'only the owner uploads');
  assert.equal((await owner.raw('PUT', `/api/docs/blob/..?n=0`, Buffer.from('x'))).status, 404);
  const doc = (await owner.ok('POST', '/api/docs', { folder_id: sub.id, name: 'passport.pdf', mime: 'application/pdf', size: 5, storage_key: slot.storage_key, iv: b64(12) })) as unknown as { id: number };
  assert.equal((await owner.call('POST', '/api/docs', { folder_id: sub.id, name: 'x', mime: 'text/plain', size: 1, storage_key: 'etc_passwd', iv: b64(12) })).status, 400);
  const loc = (await owner.ok('GET', `/api/docs/${doc.id}/url`)) as unknown as { url: string; chunks: number };
  assert.equal(loc.chunks, 2);
  const back = Buffer.concat(await Promise.all([0, 1].map(async (n) => Buffer.from(await (await owner.raw('GET', `${loc.url}?n=${n}`)).arrayBuffer()))));
  assert.equal(back.toString(), 'hello', 'the chunks come back untouched and in order');
  assert.equal((await anon.raw('GET', `${loc.url}?n=0`)).status, 401, 'private unless shared');
  const listed = (await owner.ok('GET', '/api/docs')) as unknown as { folders: unknown[]; documents: { id: number }[] };
  assert.equal(listed.folders.length, 2);
  assert.deepEqual(listed.documents.map((d) => d.id), [doc.id]);
  // share the top-level folder: its subfolders and files come with it, storage keys do not
  assert.equal((await owner.call('POST', '/api/docs/shares', { folder_id: sub.id })).status, 400, 'only top-level folders are shared');
  const share = (await owner.ok('POST', '/api/docs/shares', { folder_id: personal.id, label: 'Trip mates' })) as unknown as { id: number; token: string };
  const view = (await anon.ok('GET', `/api/docs/shared/${share.token}`)) as unknown as { folder: { id: number }; folders: { id: number }[]; documents: Record<string, unknown>[] };
  assert.equal(view.folder.id, personal.id);
  assert.deepEqual(view.folders.map((f) => f.id), [sub.id]);
  assert.equal(view.documents.length, 1);
  assert.ok(!('storage_key' in view.documents[0]!), 'storage keys stay private');
  const shared = (await anon.ok('GET', `/api/docs/shared/${share.token}/${doc.id}/url`)) as unknown as { url: string; chunks: number };
  assert.equal(shared.chunks, 2);
  assert.equal(Buffer.from(await (await anon.raw('GET', `${shared.url}?n=1`)).arrayBuffer()).toString(), 'lo');
  assert.equal((await anon.call('GET', `/api/docs/shared/${share.token}/999/url`)).status, 404);
  assert.equal((await anon.call('POST', '/api/docs/folders', { name: 'x' })).status, 401, 'a link never grants write access');
  await owner.ok('DELETE', `/api/docs/shares/${share.id}`);
  assert.equal((await anon.call('GET', `/api/docs/shared/${share.token}`)).status, 404, 'revoked');
  // password change re-wraps the top-level keys
  await owner.ok('PUT', '/api/docs/vault', { salt: b64(16), check_iv: b64(12), check_ct: b64(32), folders: [{ id: personal.id, key_iv: b64(12), key_ct: b64(48) }] });
  // deleting the top-level folder removes the tree, the rows and the chunks
  await owner.ok('DELETE', `/api/docs/folders/${personal.id}`);
  assert.equal((await owner.raw('GET', `${loc.url}?n=0`)).status, 404, 'chunks gone');
  const after = (await owner.ok('GET', '/api/docs')) as unknown as { folders: unknown[]; documents: unknown[] };
  assert.deepEqual([after.folders.length, after.documents.length], [0, 0]);
});

test('trip plan: members edit, stays take votes, a trip link can vote and tick but not edit', async () => {
  const st = await owner.state();
  const me = st.people.find((p) => p.is_me)!;
  const friend = (await owner.ok('POST', '/api/people', { name: 'Planner Pal' })) as unknown as { id: number };
  const trip = (await owner.ok('POST', '/api/trips', { name: 'Villa weekend', currency: 'INR', start_date: '2026-11-07', end_date: '2026-11-08', members: [me.id, friend.id], budget: { total: 1200000, categories: {} } })) as unknown as { id: number };
  assert.equal((await anon.call('POST', `/api/trips/${trip.id}/plan`, { kind: 'task', title: 'x' })).status, 401);
  assert.equal((await owner.call('POST', `/api/trips/${trip.id}/plan`, { kind: 'wish', title: 'x' })).status, 400, 'unknown kind');
  assert.equal((await owner.call('POST', `/api/trips/${trip.id}/plan`, { kind: 'stay', title: 'Villa A', body: 'not a url' })).status, 400, 'links must be urls');
  const villaA = (await owner.ok('POST', `/api/trips/${trip.id}/plan`, { kind: 'stay', title: 'Villa A', body: 'https://example.com/a', meta: { price: 1500000, distance: '2h' } })) as unknown as { id: number; meta: { price: number } };
  assert.equal(villaA.meta.price, 1500000);
  const villaB = (await owner.ok('POST', `/api/trips/${trip.id}/plan`, { kind: 'stay', title: 'Villa B' })) as unknown as { id: number };
  const task = (await owner.ok('POST', `/api/trips/${trip.id}/plan`, { kind: 'task', title: 'Book the stay', assignee_id: friend.id })) as unknown as { id: number; assignee_id: number; done: number };
  assert.deepEqual([task.assignee_id, task.done], [friend.id, 0]);
  const day = (await owner.ok('POST', `/api/trips/${trip.id}/plan`, { kind: 'day', title: 'Drive up, lunch on the way', day: '2026-11-07' })) as unknown as { id: number; day: string };
  assert.equal(day.day, '2026-11-07');
  // votes: the owner votes as themself, toggling
  assert.deepEqual(await owner.ok('POST', `/api/plan/${villaA.id}/vote`, {}), { voted: true });
  assert.deepEqual(await owner.ok('POST', `/api/plan/${villaA.id}/vote`, {}), { voted: false });
  await owner.ok('POST', `/api/plan/${villaA.id}/vote`, {});
  // a trip link: the plan travels with it; voting and ticking need a member's name, nothing else is allowed
  const share = (await owner.ok('POST', '/api/shares', { trip_id: trip.id })) as unknown as { token: string };
  const view = (await anon.ok('GET', `/api/shared/${share.token}`)) as unknown as LedgerState;
  assert.equal(view.plan?.length, 4);
  assert.deepEqual(view.votes, [{ item_id: villaA.id, person_id: me.id }]);
  assert.equal((await anon.call('POST', `/api/shared/${share.token}/plan/${villaB.id}/vote`, { person_id: 9999 })).status, 400, 'not a member');
  assert.deepEqual(await anon.ok('POST', `/api/shared/${share.token}/plan/${villaB.id}/vote`, { person_id: friend.id }), { voted: true });
  assert.equal((await anon.call('POST', `/api/shared/${share.token}/plan/${task.id}/vote`, { person_id: friend.id })).status, 400, 'only stays take votes');
  await anon.ok('PUT', `/api/shared/${share.token}/plan/${task.id}/done`, { person_id: friend.id, done: 1 });
  assert.equal((await anon.call('PUT', `/api/shared/${share.token}/plan/${villaB.id}/done`, { person_id: friend.id, done: 1 })).status, 400, 'only checklist items tick');
  assert.equal((await anon.call('PUT', `/api/plan/${task.id}`, { title: 'hacked' })).status, 401);
  assert.equal((await anon.call('DELETE', `/api/plan/${task.id}`)).status, 401);
  // pick a stay: one chosen, the other cleared
  await owner.ok('POST', `/api/plan/${villaB.id}/choose`, {});
  const after = (await owner.state()).plan!.filter((p) => p.trip_id === trip.id);
  assert.deepEqual(after.filter((p) => p.kind === 'stay').map((p) => [p.title, !!p.meta?.chosen]), [['Villa A', false], ['Villa B', true]]);
  assert.equal(after.find((p) => p.id === task.id)?.done, 1);
  await owner.ok('DELETE', `/api/plan/${villaA.id}`);
  assert.ok(!(await owner.state()).votes!.some((v) => v.item_id === villaA.id), 'votes go with the item');
});

test('feature flags: known keys and booleans only, carried in settings and on share links', async () => {
  assert.equal((await owner.call('PUT', '/api/settings', { flags: { nope: true } })).status, 400);
  assert.equal((await owner.call('PUT', '/api/settings', { flags: { plan: 'yes' } })).status, 400);
  await owner.ok('PUT', '/api/settings', { flags: { simplified: false, plan: true } });
  assert.deepEqual((await owner.state()).settings.flags, { simplified: false, plan: true });
  const trip = (await owner.state()).trips[0]!;
  const share = (await owner.ok('POST', '/api/shares', { trip_id: trip.id })) as unknown as { token: string };
  assert.deepEqual(((await anon.ok('GET', `/api/shared/${share.token}`)) as unknown as LedgerState).settings.flags, { simplified: false, plan: true }, 'links see the same switches');
  await owner.ok('PUT', '/api/settings', { flags: {} });
});

test('sample ledger: a way in with no account, kept apart from the real ledger, refusing everything but ledger edits', async () => {
  const real = await createApp({ url: ':memory:', staticDir: null, secret: SECRET, sample: true, owner: { email: 'real@example.com', name: 'Real', password: 'kitty-pass' } });
  await new Promise<void>((r) => real.server.listen(0, r));
  const base = `http://localhost:${(real.server.address() as { port: number }).port}`;
  // as deployed: the owner comes from the environment, and the sample must not pick that up
  Object.assign(process.env, { OWNER_EMAIL: 'env@example.com', OWNER_PASSWORD: 'env-password' });
  try {
    // off unless asked for: no entry point, and the cookie alone opens nothing
    assert.equal((await anon.call('POST', '/api/auth/sample')).status, 404);
    assert.equal((await fetch(app.base + '/api/state', { headers: { cookie: 'kitty_sample=abcdefgh12345678' } })).status, 401);
    assert.equal((await fetch(base + '/api/state', { headers: { cookie: 'kitty_sample=1' } })).status, 401, 'a cookie that is not an id opens nothing');
    for (const path of ['/api/state', '/api/nowhere']) assert.notEqual((await fetch(base + path, { headers: { cookie: 'kitty_sample=%' } })).status, 500, 'a cookie that is not percent-encoding is not a server error');
    // the switch: anything that reads as off turns it off
    assert.deepEqual(['off', 'OFF', ' off ', 'false', 'False', '0'].map(sampleOn), [false, false, false, false, false, false]);
    assert.deepEqual([undefined, '', 'on', '1', 'true'].map(sampleOn), [true, true, true, true, true]);
    // another website cannot send a browser into the sample; the page itself can
    const host = new URL(base).host;
    for (const from of [{ 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { origin: 'https://evil.example' }, { origin: 'null' }, { origin: `http://${host}`, 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) {
      const r = await fetch(base + '/api/auth/sample', { method: 'POST', headers: from });
      assert.equal(r.status, 403, JSON.stringify(from));
      assert.equal(r.headers.get('set-cookie'), null);
    }
    assert.equal((await fetch(base + '/api/auth/sample', { method: 'POST', headers: { origin: `http://${host}`, 'sec-fetch-site': 'same-origin' } })).status, 200);

    const me = jar(base);
    await me.ok('POST', '/api/auth/login', { email: 'real@example.com', password: 'kitty-pass' });
    const myTrip = (await me.ok('POST', '/api/trips', { name: 'Real trip', currency: 'INR', members: [(await me.state()).people[0]!.id] })).id as number;
    const myLink = (await me.ok('POST', '/api/shares', { trip_id: myTrip })).token as string;
    assert.ok(!myLink.startsWith('sample_'));

    const v = jar(base);
    assert.equal((await v.ok('GET', '/api/auth/status')).sample, true);
    assert.equal((await v.call('GET', '/api/state')).status, 401);
    const trip = (await v.ok('POST', '/api/auth/sample')).trip as number;
    const s = await v.state();
    assert.equal(s.sample, true);
    assert.equal((await v.ok('GET', '/api/auth/status')).sample, true, 'the sign-in page still offers the sample if this browser lands there');
    // the owner-only reads the pages make stay in the sample (People asks for visits): none may fall through to the real ledger's 401
    assert.deepEqual(await v.ok('GET', '/api/visits'), []);
    assert.equal((await v.call('DELETE', '/api/invites/1')).status, 403);
    assert.equal((await v.call('PUT', '/api/visitors/abcdefgh12345678', {})).status, 403);
    assert.equal(s.user?.email, 'sam@example.com');
    assert.deepEqual(s.users?.map((u) => u.email), ['sam@example.com']);
    assert.ok(s.people.some((p) => p.name === 'Alice') && !s.people.some((p) => p.name === 'Real'));
    assert.ok(!s.trips.some((t) => t.name === 'Real trip'));
    const live = s.trips.find((t) => t.id === trip)!;
    const today = new Date().toISOString().slice(0, 10);
    assert.ok(live.start_date! <= today && today <= live.end_date!, 'lands on a trip that is on today');
    assert.ok(s.plan!.some((p) => p.trip_id === trip && p.kind === 'booking'));
    // nothing real comes out of a backup taken in the sample
    assert.ok(!JSON.stringify(await v.ok('GET', '/api/backup')).includes('real@example.com'));

    // ledger edits work, and land only in the sample
    const sam = s.people.find((p) => p.is_me)!.id;
    const tea = await v.ok('POST', '/api/transactions', { type: 'expense', date: today, description: 'Tea', currency: 'JPY', amount: 400, payer_id: sam, trip_id: trip, split_method: 'equal', splits: [{ person_id: sam, amount: 400 }] });
    assert.ok((await v.state()).transactions.some((t) => t.id === tea.id));
    assert.equal((await me.state()).transactions.length, 0);
    await v.ok('POST', `/api/trips/${trip}/plan`, { kind: 'pack', title: 'Umbrella' });
    await v.ok('POST', '/api/people', { name: 'Dev' });
    assert.ok(!(await me.state()).people.some((p) => p.name === 'Dev'));

    // everything that could fill storage, reach outside or change who can get in is refused
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const refused: [string, string, unknown?][] = [
      ['POST', `/api/transactions/${tea.id}/receipts`, { data: png }],
      ['POST', `/api/plan/${s.plan![0]!.id}/image`, { data: png }],
      ['POST', '/api/docs/vault', { salt: 'c2FsdHNhbHQ', check_iv: 'aXZpdml2aXY', check_ct: 'Y3RjdGN0Y3Q' }],
      ['POST', '/api/docs/folders', { name: 'Passports' }],
      ['POST', '/api/docs/upload', { folder_id: 1, size: 10 }],
      ['POST', '/api/docs', { folder_id: 1, name: 'x', mime: 'text/plain', size: 1, storage_key: 'd1_abcdefgh12345678', iv: 'aXZpdml2aXY' }],
      ['POST', '/api/push', { endpoint: 'https://push.example.com/x', keys: { p256dh: 'k', auth: 'a' } }],
      ['POST', '/api/keys'],
      ['POST', '/api/shortcut', { amount: '100' }],
      ['POST', '/api/invites', { person_id: sam }],
      ['POST', '/api/auth/password', { current: '-', next: 'something-long' }],
      ['POST', '/api/auth/login', { email: 'real@example.com', password: 'kitty-pass' }],
      ['POST', '/api/auth/setup', { email: 'x@example.com', name: 'X', password: 'longenough' }],
      ['PUT', '/api/settings', { home_currency: 'USD' }],
      ['POST', '/api/restore', {}],
      ['POST', '/api/snapshot'],
      ['POST', '/api/seed'],
      ['DELETE', '/api/activity'],
      ['DELETE', '/api/users/1'],
    ];
    for (const [method, path, body] of refused) {
      const r = await v.call(method, path, body);
      assert.equal(r.status, 403, `${method} ${path}`);
      assert.match(r.json.error!, /switched off in the sample/);
    }
    assert.equal((await v.raw('PUT', '/api/docs/blob/d1_abcdefgh12345678?n=0', new Uint8Array(16))).status, 403);
    assert.equal((await v.call('POST', '/api/people', { name: 'x'.repeat(40_000) })).status, 413, 'no large bodies');
    assert.equal(((await v.ok('GET', '/api/docs')) as { storage?: string }).storage, 'db', 'the sample never gets the bucket');

    // every visitor has a copy of their own: nobody sees what somebody else typed, and coming in again starts clean
    await v.ok('PUT', `/api/trips/${trip}`, { ...live, name: 'Scribbled on' });
    const w = jar(base);
    await w.ok('POST', '/api/auth/sample');
    const theirs = await w.state();
    assert.ok(!theirs.trips.some((t) => t.name === 'Scribbled on') && !theirs.transactions.some((t) => t.description === 'Tea'));
    assert.ok((await v.state()).trips.some((t) => t.name === 'Scribbled on'));
    // a cookie this server holds no copy for (a restart) gets a fresh one, not the sign-in page
    const cold = (await (await fetch(base + '/api/state', { headers: { cookie: 'kitty_sample=abcdefgh12345678' } })).json()) as LedgerState;
    assert.ok(cold.sample && !cold.trips.some((t) => t.name === 'Scribbled on'));

    // a share link made in the sample says it is sample data and opens only in the browser that made it;
    // real links still open from a browser that is in the sample
    const link = (await v.ok('POST', '/api/shares', { trip_id: trip })).token as string;
    assert.ok(link.startsWith('sample_'));
    const shared = (await v.ok('GET', `/api/shared/${link}`)) as unknown as LedgerState;
    assert.equal(shared.trips[0]!.id, trip);
    assert.equal(shared.sample, true);
    assert.equal((await jar(base).call('GET', `/api/shared/${link}`)).status, 404);
    assert.equal((await w.call('GET', `/api/shared/${link}`)).status, 404);
    assert.equal((await me.call('GET', `/api/shared/${link}`)).status, 404);
    const realShared = (await v.ok('GET', `/api/shared/${myLink}`)) as unknown as LedgerState;
    assert.equal(realShared.trips[0]!.name, 'Real trip');
    assert.equal(realShared.sample, undefined);

    // in a browser that is also signed in for real: the sample shows while its cookie is there, and leaving it keeps the real session
    const session = (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'real@example.com', password: 'kitty-pass' }) })).headers.get('set-cookie')!.split(';')[0]!;
    const both = { cookie: `${session}; kitty_sample=abcdefgh12345678` };
    assert.equal(((await (await fetch(base + '/api/state', { headers: both })).json()) as LedgerState).sample, true);
    const out = await fetch(base + '/api/auth/logout', { method: 'POST', headers: both });
    assert.match(out.headers.get('set-cookie')!, /^kitty_sample=;.*Max-Age=0/);
    const mine = (await (await fetch(base + '/api/state', { headers: { cookie: session } })).json()) as LedgerState;
    assert.equal(mine.user?.email, 'real@example.com');
    assert.equal(mine.sample, undefined);

    // accepting a real invite from a browser that had looked at the sample drops the sample's cookie with it
    const guest = (await me.ok('POST', '/api/people', { name: 'Guest' })).id as number;
    const invite = (await me.ok('POST', '/api/invites', { person_id: guest })).token as string;
    const joined = await fetch(base + `/api/invites/${invite}/accept`, { method: 'POST', headers: { cookie: 'kitty_sample=abcdefgh12345678', 'content-type': 'application/json' }, body: JSON.stringify({ email: 'guest@example.com', password: 'guest-password' }) });
    assert.equal(joined.status, 200);
    assert.match(joined.headers.get('set-cookie')!, /ledger_session=[^;]+;.*kitty_sample=;.*Max-Age=0/);

    // it starts over after enough writes, so it cannot grow
    for (let i = 0; i < 300; i++) await v.call('POST', '/api/seen');
    const again = await v.state();
    assert.ok(!again.transactions.some((t) => t.description === 'Tea') && !again.people.some((p) => p.name === 'Dev'));
    assert.equal(again.transactions.length, s.transactions.length);

    // only a dozen copies are kept. One address opening many pushes out only its own;
    // many addresses push out whoever used theirs longest ago, so a visitor who is in the middle of something keeps it
    const at = (ip: string) => jar(base, { 'x-forwarded-for': ip });
    await w.ok('POST', '/api/people', { name: 'Wren' });
    const busy = at('20.0.0.1');
    await busy.ok('POST', '/api/auth/sample');
    await busy.ok('POST', '/api/people', { name: 'Finch' });
    for (let i = 0; i < 12; i++) await at('30.0.0.1').ok('POST', '/api/auth/sample');
    assert.ok((await w.state()).people.some((p) => p.name === 'Wren'), 'one address cannot empty the rest');
    for (let i = 0; i < 12; i++) {
      await at(`40.0.0.${i}`).ok('POST', '/api/auth/sample');
      if (i < 11) assert.ok((await busy.state()).people.some((p) => p.name === 'Finch'));
    }
    assert.ok((await busy.state()).people.some((p) => p.name === 'Finch'), 'the copy in use outlives a dozen newer ones');
    assert.ok(!(await w.state()).people.some((p) => p.name === 'Wren'), 'the idle one went');

    // one address cannot keep opening new ones
    let opened = 0;
    while ((await jar(base).call('POST', '/api/auth/sample')).status === 200 && opened < 100) opened += 1;
    assert.ok(opened < 30, `stopped after ${opened}`);
    assert.equal((await jar(base).call('POST', '/api/auth/sample')).status, 429);
    assert.equal((await me.state()).user?.email, 'real@example.com', 'the real ledger is not locked with it');
    // a browser at that address still holding a cookie for a copy that is gone is not stuck: the cookie goes and the sign-in page works
    const gone = { cookie: 'kitty_sample=zyxwvuts87654321' };
    const stale = await fetch(base + '/api/state', { headers: gone });
    assert.equal(stale.status, 401);
    assert.match(stale.headers.get('set-cookie')!, /^kitty_sample=;.*Max-Age=0/);
    assert.equal((await fetch(base + '/api/auth/status', { headers: gone })).status, 200);
    const signIn = await fetch(base + '/api/auth/login', { method: 'POST', headers: { ...gone, 'content-type': 'application/json' }, body: JSON.stringify({ email: 'real@example.com', password: 'kitty-pass' }) });
    assert.equal(signIn.status, 200);
    assert.match(signIn.headers.get('set-cookie')!, /ledger_session=[^;]+;/);
    const leave = await fetch(base + '/api/auth/logout', { method: 'POST', headers: gone });
    assert.equal(leave.status, 200);
    assert.match(leave.headers.get('set-cookie')!, /^kitty_sample=;.*Max-Age=0/);

    // and all addresses together cannot open more than sixty a minute
    let everywhere = 0;
    while ((await at(`60.0.${everywhere}.1`).call('POST', '/api/auth/sample')).status === 200 && everywhere < 100) everywhere += 1;
    assert.ok(everywhere <= 60, `stopped after ${everywhere}`);
    assert.equal((await at('70.0.0.1').call('POST', '/api/auth/sample')).status, 429);
    assert.equal((await me.state()).user?.email, 'real@example.com');
  } finally {
    delete process.env.OWNER_EMAIL;
    delete process.env.OWNER_PASSWORD;
    real.server.close();
    real.db.close();
  }
});

test('login lockout after repeated failures (runs last: it locks this IP)', async () => {
  const j = jar();
  for (let i = 0; i < 10; i++) assert.equal((await j.call('POST', '/api/auth/login', { email: 'me@example.com', password: 'nope' })).status, 401);
  assert.equal((await j.call('POST', '/api/auth/login', { email: 'me@example.com', password: 'correct horse battery' })).status, 429);
});
