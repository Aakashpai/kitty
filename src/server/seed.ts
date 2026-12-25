import { pathToFileURL } from 'node:url';
import { allocate, computeBalances, emptyTx, type Id, type PlanKind, type PlanMeta, type Split, type TxInput } from '../engine/index.ts';
import { openDb, type Db } from './db.ts';

const equal = (amount: number, ids: Id[]): Split[] => allocate(amount, ids.map(() => 1)).map((a, i) => ({ person_id: ids[i]!, amount: a, input: null }));
const weighted = (amount: number, w: [Id, number][]): Split[] => allocate(amount, w.map(([, x]) => x)).map((a, i) => ({ person_id: w[i]![0], amount: a, input: w[i]![1] }));

/** Loads a realistic sample ledger: three trips (one of them on right now), four friends, every transaction type, bookings and a plan. */
const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);

export async function seed(db: Db) {
  const year = new Date().getFullYear(); // read at each seeding: a server that runs across New Year names new copies right
  const me = (await db.loadState(null)).people.find((p) => p.is_me)!.id;
  const alice = (await db.createPerson('Alice')).id;
  const bob = (await db.createPerson('Bob')).id;
  const cara = (await db.createPerson('Cara')).id;
  const acct = async (name: string, type: 'cash' | 'bank' | 'card', currency: string, opening_balance = 0) =>
    (await db.createAccount({ person_id: me, name, type, currency, opening_balance, archived: 0 })).id;
  const bank = await acct('Savings account', 'bank', 'INR', 25_000_000);
  const card = await acct('Credit card', 'card', 'INR');
  const inrCash = await acct('INR Cash', 'cash', 'INR', 500_000);
  const lkrCash = await acct('LKR Cash', 'cash', 'LKR');
  const coorg = (await db.createTrip({ name: 'Coorg weekend', start_date: day(95), end_date: day(93), currency: 'INR', notes: null, archived: 0, members: [me, alice, bob], rates: null })).id;
  const lk = (await db.createTrip({ name: `Sri Lanka ${year}`, start_date: day(40), end_date: day(36), currency: 'LKR', notes: 'Colombo + Galle', archived: 0, members: [me, alice, bob, cara], rates: { LKR: 0.28 } })).id;

  const add = (p: Partial<TxInput>) => db.createTx({ ...emptyTx(), ...p } as TxInput);
  const all4 = [me, alice, bob, cara];

  // Coorg (INR)
  await add({ type: 'expense', date: day(95), description: 'Homestay rent', category: 'Stay', trip_id: coorg, currency: 'INR', amount: 900_000, payer_id: alice, split_method: 'equal', splits: equal(900_000, [me, alice, bob]) });
  await add({ type: 'expense', date: day(94), description: 'Jeep hire', category: 'Travel', trip_id: coorg, currency: 'INR', amount: 150_000, payer_id: me, from_account_id: inrCash, split_method: 'equal', splits: equal(150_000, [me, alice, bob]) });
  await add({ type: 'expense', date: day(94), description: 'Dinner at the estate', category: 'Food', trip_id: coorg, currency: 'INR', amount: 240_000, payer_id: me, from_account_id: bank, split_method: 'amount', splits: [{ person_id: me, amount: 100_000, input: null }, { person_id: alice, amount: 70_000, input: null }, { person_id: bob, amount: 70_000, input: null }] });
  await add({ type: 'repayment', date: day(92), description: 'Settling Coorg', trip_id: coorg, currency: 'INR', amount: 300_000, payer_id: me, payee_id: alice, from_account_id: bank, method: 'UPI', reference: 'UPI-000456', full_settlement: 1 });

  // Personal, no trip
  await add({ type: 'income', date: day(60), description: 'Salary', category: 'Salary', currency: 'INR', amount: 15_000_000, payer_id: me, to_account_id: bank });
  await add({ type: 'transfer', date: day(56), description: 'ATM withdrawal', currency: 'INR', amount: 500_000, payer_id: me, from_account_id: bank, to_account_id: inrCash, reference: 'ATM-0001' });
  await add({ type: 'expense', date: day(3), description: 'Coffee beans', category: 'Groceries', currency: 'INR', amount: 89_000, payer_id: me, from_account_id: card, split_method: 'equal', splits: equal(89_000, [me]) });
  await add({ type: 'expense', date: day(9), description: 'Metro top-up', category: 'Travel', currency: 'INR', amount: 50_000, payer_id: me, from_account_id: bank, split_method: 'equal', splits: equal(50_000, [me]) });
  await add({ type: 'expense', date: day(55), description: 'Takeaway dinner', category: 'Food', currency: 'INR', amount: 64_000, payer_id: me, from_account_id: bank, split_method: 'equal', splits: equal(64_000, [me]) });

  // Sri Lanka (LKR, with INR legs)
  await add({ type: 'expense', date: day(40), description: 'Flights BLR-CMB', category: 'Travel', trip_id: lk, currency: 'INR', amount: 8_400_000, payer_id: me, from_account_id: card, split_method: 'equal', splits: equal(8_400_000, all4) });
  await add({ type: 'withdrawal', date: day(40), description: 'ATM at Colombo airport', trip_id: lk, currency: 'INR', amount: 2_800_000, payer_id: me, from_account_id: bank, to_account_id: lkrCash, to_amount: 10_000_000, fee_amount: 23_600, reference: 'ATM-0002', notes: 'Rate 0.28 + bank fee' });
  const hotel = await add({ type: 'expense', date: day(40), description: 'Hotel in Galle Fort, 3 nights', category: 'Stay', trip_id: lk, currency: 'LKR', amount: 18_000_000, payer_id: alice, split_method: 'equal', splits: equal(18_000_000, all4) });
  await add({ type: 'expense', date: day(40), description: 'Dinner at Galle Face Green', category: 'Food', trip_id: lk, currency: 'LKR', amount: 2_400_000, payer_id: me, from_account_id: lkrCash, split_method: 'equal', splits: equal(2_400_000, all4) });
  await add({ type: 'expense', date: day(39), description: 'Tuk-tuk to the fort', category: 'Travel', trip_id: lk, currency: 'LKR', amount: 285_000, payer_id: bob, split_method: 'equal', splits: equal(285_000, [me, bob, cara]) });
  await add({ type: 'expense', date: day(39), description: 'Galle Fort walking tour', category: 'Activities', trip_id: lk, currency: 'LKR', amount: 4_200_000, payer_id: me, from_account_id: card, from_amount: 1_217_200, split_method: 'equal', splits: equal(4_200_000, all4), notes: 'Card charged INR 12,172 incl. markup' });
  await add({ type: 'expense', date: day(39), description: 'Ceylon tea', category: 'Food', trip_id: lk, currency: 'LKR', amount: 68_000, payer_id: me, from_account_id: lkrCash, split_method: 'equal', splits: equal(68_000, [me]) });
  await add({ type: 'expense', date: day(38), description: 'Groceries at the corner shop', category: 'Groceries', trip_id: lk, currency: 'LKR', amount: 906_000, payer_id: me, from_account_id: lkrCash, split_method: 'weight', splits: weighted(906_000, [[me, 2], [alice, 1], [bob, 1]]) });
  await add({ type: 'refund', date: day(37), description: 'Hotel: one night cancelled', category: 'Stay', trip_id: lk, currency: 'LKR', amount: 6_000_000, payer_id: alice, linked_tx_id: hotel.id, split_method: 'equal', splits: allocate(6_000_000, hotel.splits.map((s) => s.amount)).map((a, i) => ({ person_id: hotel.splits[i]!.person_id, amount: a, input: null })) });
  await add({ type: 'repayment', date: day(37), description: 'Bob paid back dinner', trip_id: lk, currency: 'LKR', amount: 600_000, payer_id: bob, payee_id: me, to_account_id: lkrCash, method: 'cash' });
  await add({ type: 'repayment', date: day(34), description: 'Cara: part of Sri Lanka balance', trip_id: lk, currency: 'INR', amount: 200_000, settled_currency: 'LKR', settled_amount: 700_000, payer_id: cara, payee_id: me, to_account_id: bank, method: 'UPI', reference: 'UPI-000123' });

  // South Korea (KRW, on right now): cash from an ATM, a card spend with its real rupee charge, bookings and a plan
  const krwCash = await acct('KRW Cash', 'cash', 'KRW');
  const kr = (await db.createTrip({ name: `South Korea ${year}`, start_date: day(3), end_date: day(-3), currency: 'KRW', notes: 'Seoul, then Busan', archived: 0, members: all4, rates: { KRW: 0.062 }, budget: { total: 30_000_000, categories: { Food: 4_000_000 } } })).id;
  await add({ type: 'expense', date: day(3), description: 'Flights BLR-ICN', category: 'Travel', trip_id: kr, currency: 'INR', amount: 16_800_000, payer_id: me, from_account_id: card, split_method: 'equal', splits: equal(16_800_000, all4) });
  await add({ type: 'withdrawal', date: day(3), description: 'ATM at Incheon airport', trip_id: kr, currency: 'INR', amount: 3_100_000, payer_id: me, from_account_id: bank, to_account_id: krwCash, to_amount: 500_000, fee_amount: 23_600, notes: 'Rate 0.062 + bank fee' });
  await add({ type: 'expense', date: day(3), description: 'Airport express to Seoul', category: 'Travel', trip_id: kr, currency: 'KRW', amount: 44_000, payer_id: bob, split_method: 'equal', splits: equal(44_000, all4) });
  await add({ type: 'expense', date: day(3), description: 'Hanok stay in Bukchon, 3 nights', category: 'Stay', trip_id: kr, currency: 'KRW', amount: 840_000, payer_id: alice, split_method: 'equal', splits: equal(840_000, all4) });
  await add({ type: 'expense', date: day(3), description: 'Noodles near the station', category: 'Food', trip_id: kr, currency: 'KRW', amount: 44_000, payer_id: me, from_account_id: krwCash, split_method: 'equal', splits: equal(44_000, all4) });
  await add({ type: 'expense', date: day(2), description: 'Snacks at Gwangjang market', category: 'Food', trip_id: kr, currency: 'KRW', amount: 15_000, payer_id: cara, split_method: 'equal', splits: equal(15_000, [me, alice, cara]) });
  await add({ type: 'expense', date: day(2), description: 'Gyeongbokgung entry', category: 'Activities', trip_id: kr, currency: 'KRW', amount: 12_000, payer_id: me, from_account_id: krwCash, split_method: 'equal', splits: equal(12_000, all4) });
  await add({ type: 'expense', date: day(2), description: 'Barbecue dinner', category: 'Food', trip_id: kr, currency: 'KRW', amount: 164_000, payer_id: me, from_account_id: card, from_amount: 1_052_400, split_method: 'amount', splits: [{ person_id: me, amount: 47_000, input: null }, { person_id: alice, amount: 39_000, input: null }, { person_id: bob, amount: 39_000, input: null }, { person_id: cara, amount: 39_000, input: null }], notes: 'Card charged INR 10,524 incl. markup' });
  await add({ type: 'expense', date: day(1), description: 'Coffee by the stream', category: 'Food', trip_id: kr, currency: 'KRW', amount: 11_000, payer_id: me, from_account_id: krwCash, split_method: 'equal', splits: equal(11_000, [me, alice]) });
  await add({ type: 'expense', date: day(1), description: 'Lunch at Tongin market', category: 'Food', trip_id: kr, currency: 'KRW', amount: 56_000, payer_id: bob, split_method: 'equal', splits: equal(56_000, all4) });
  await add({ type: 'repayment', date: day(1), description: 'Cara paid back in cash', trip_id: kr, currency: 'KRW', amount: 30_000, payer_id: cara, payee_id: me, to_account_id: krwCash, method: 'cash' });

  const plan = (kind: PlanKind, title: string, p: { body?: string; meta?: PlanMeta; day?: string; assignee_id?: Id } = {}) =>
    db.createPlanItem({ trip_id: kr, kind, title, body: p.body ?? null, meta: p.meta ?? null, day: p.day ?? null, assignee_id: p.assignee_id ?? null, created_by: me });
  // Addresses, phone numbers and references are invented: "예시길" is "Example street", the 555 01xx numbers are not in use.
  await plan('booking', 'Bengaluru to Seoul Incheon', { day: day(3), meta: { type: 'flight', time: '07:40', ref: 'DEMO42', place: 'Bengaluru T2' }, body: 'Two checked bags between the four of us.' });
  await plan('booking', 'Hanok stay in Bukchon', { day: day(3), meta: { type: 'stay', time: '15:00', ref: 'BK-00012345', place: '12 Yesi-gil, Jongno-gu, Seoul', local: '서울특별시 종로구 예시길 12', phone: '+82 2 555 0142' }, body: 'The door code is in the confirmation mail.' });
  await plan('booking', 'KTX, Seoul to Busan', { day: day(-1), meta: { type: 'ticket', time: '09:12', ref: 'KTX-0000-1234', place: 'Seoul Station, platform 5' }, body: 'Car 7, seats 11A to 11D. Big bags go on the rack at the end of the car.' });
  await plan('booking', 'Hotel in Haeundae', { day: day(-1), meta: { type: 'stay', time: '14:00', ref: 'BK-00067890', place: '34 Saempeul-ro, Haeundae-gu, Busan', local: '부산광역시 해운대구 샘플로 34', phone: '+82 51 555 0188' }, body: 'Breakfast included.' });
  await plan('booking', 'Sky capsule ride, Haeundae', { day: day(-2), meta: { type: 'ticket', time: '10:30', ref: 'SC-000111', place: 'Mipo stop, Haeundae, Busan' }, body: 'Entry is by time slot. Be at the platform ten minutes early.' });
  await plan('booking', 'Busan Gimhae to Bengaluru', { day: day(-3), meta: { type: 'flight', time: '11:05', ref: 'DEMO42', place: 'Gimhae International' } });
  await plan('booking', 'Emergency numbers', { meta: { type: 'emergency', ref: 'POLICY-000000' }, body: 'Police 112 · Ambulance and fire 119' });
  const hanok = await plan('stay', 'Hanok stay in Bukchon', { meta: { price: 1_736_000, distance: '6 min walk to Anguk station' } });
  const station = await plan('stay', 'Hotel by Seoul Station', { meta: { price: 1_180_000, distance: '2 min to the station' } });
  await plan('stay', 'Guesthouse in the hills', { meta: { price: 2_300_000, distance: '35 min from the centre' } });
  for (const p of [me, alice, cara]) await db.toggleVote(hanok.id, p);
  await db.toggleVote(station.id, bob);
  await db.chooseStay(hanok.id);
  await plan('note', 'Market stalls and small places want cash. Keep the won for street food and use the card for the big things.');
  await plan('day', 'Land at Incheon, airport express to Seoul, noodles', { day: day(3) });
  await plan('day', 'Gyeongbokgung early, Gwangjang market, Bukchon in the evening', { day: day(2) });
  await plan('day', 'Tongin market, a walk along Cheonggyecheon stream', { day: day(1) });
  await plan('day', 'KTX to Busan, Haeundae beach', { day: day(-1) });
  await plan('day', 'Sky capsule, then Gamcheon village', { day: day(-2) });
  for (const [title, who, done] of [['Buy T-money cards for the metro', bob, 1], ['Book the sky capsule slot', alice, 1], ['Change leftover won back', me, 0]] as const) {
    const it = await plan('task', title, { assignee_id: who });
    if (done) await db.updatePlanItem(it.id, { done: 1 });
  }
  for (const [title, done] of [['Passports', 1], ['Power adapter (type C/F)', 1], ['Pocket wifi', 0]] as const) {
    const it = await plan('pack', title);
    if (done) await db.updatePlanItem(it.id, { done: 1 });
  }

  const state = await db.loadState(null);
  const expected = computeBalances(state.transactions, state.accounts).accounts.get(lkrCash) ?? 0;
  await db.createReconciliation({ account_id: lkrCash, date: day(36), counted_amount: expected - 35_000, expected_amount: expected, note: 'Counted wallet at the airport' });
  await db.log('seed', 'ledger', null, 'Loaded sample data');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = await openDb(process.env.TURSO_DATABASE_URL ?? process.env.LEDGER_DB ?? 'file:data/ledger.db', process.env.TURSO_AUTH_TOKEN);
  if (!(await db.isEmpty())) {
    console.error('Ledger already has transactions; sample data is only loaded into an empty ledger.');
    process.exit(1);
  }
  await seed(db);
  console.log('Sample data loaded.');
}
