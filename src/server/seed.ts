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
  const bank = await acct('HDFC Savings', 'bank', 'INR', 25_000_000);
  const card = await acct('HDFC Credit Card', 'card', 'INR');
  const inrCash = await acct('INR Cash', 'cash', 'INR', 500_000);
  const sgdCash = await acct('SGD Cash', 'cash', 'SGD');
  const goa = (await db.createTrip({ name: 'Goa weekend', start_date: day(95), end_date: day(93), currency: 'INR', notes: null, archived: 0, members: [me, alice, bob], rates: null })).id;
  const sg = (await db.createTrip({ name: `Singapore ${year}`, start_date: day(40), end_date: day(36), currency: 'SGD', notes: 'Marina Bay + Sentosa', archived: 0, members: [me, alice, bob, cara], rates: { SGD: 62.5 } })).id;

  const add = (p: Partial<TxInput>) => db.createTx({ ...emptyTx(), ...p } as TxInput);
  const all4 = [me, alice, bob, cara];

  // Goa (INR)
  await add({ type: 'expense', date: day(95), description: 'Villa rent', category: 'Stay', trip_id: goa, currency: 'INR', amount: 900_000, payer_id: alice, split_method: 'equal', splits: equal(900_000, [me, alice, bob]) });
  await add({ type: 'expense', date: day(94), description: 'Scooter rental', category: 'Travel', trip_id: goa, currency: 'INR', amount: 150_000, payer_id: me, from_account_id: inrCash, split_method: 'equal', splits: equal(150_000, [me, alice, bob]) });
  await add({ type: 'expense', date: day(94), description: 'Beach shack dinner', category: 'Food', trip_id: goa, currency: 'INR', amount: 240_000, payer_id: me, from_account_id: bank, split_method: 'amount', splits: [{ person_id: me, amount: 100_000, input: null }, { person_id: alice, amount: 70_000, input: null }, { person_id: bob, amount: 70_000, input: null }] });
  await add({ type: 'repayment', date: day(92), description: 'Settling Goa', trip_id: goa, currency: 'INR', amount: 300_000, payer_id: me, payee_id: alice, from_account_id: bank, method: 'UPI', reference: 'UPI-220871', full_settlement: 1 });

  // Personal, no trip
  await add({ type: 'income', date: day(60), description: 'Salary', category: 'Salary', currency: 'INR', amount: 15_000_000, payer_id: me, to_account_id: bank });
  await add({ type: 'transfer', date: day(56), description: 'ATM withdrawal', currency: 'INR', amount: 500_000, payer_id: me, from_account_id: bank, to_account_id: inrCash, reference: 'ATM-1182' });
  await add({ type: 'expense', date: day(3), description: 'Coffee beans', category: 'Groceries', currency: 'INR', amount: 89_000, payer_id: me, from_account_id: card, split_method: 'equal', splits: equal(89_000, [me]) });
  await add({ type: 'expense', date: day(9), description: 'Metro top-up', category: 'Travel', currency: 'INR', amount: 50_000, payer_id: me, from_account_id: bank, split_method: 'equal', splits: equal(50_000, [me]) });
  await add({ type: 'expense', date: day(55), description: 'Swiggy order', category: 'Food', currency: 'INR', amount: 64_000, payer_id: me, from_account_id: bank, split_method: 'equal', splits: equal(64_000, [me]) });

  // Singapore (SGD, with INR legs)
  await add({ type: 'expense', date: day(40), description: 'Flights BLR-SIN', category: 'Travel', trip_id: sg, currency: 'INR', amount: 11_200_000, payer_id: me, from_account_id: card, split_method: 'equal', splits: equal(11_200_000, all4) });
  await add({ type: 'withdrawal', date: day(40), description: 'ATM at Changi', trip_id: sg, currency: 'INR', amount: 3_125_000, payer_id: me, from_account_id: bank, to_account_id: sgdCash, to_amount: 50_000, fee_amount: 23_600, reference: 'ATM-7781', notes: 'Rate 62.50 + bank fee' });
  const hotel = await add({ type: 'expense', date: day(40), description: 'Hotel Marina Bay, 3 nights', category: 'Stay', trip_id: sg, currency: 'SGD', amount: 96_000, payer_id: alice, split_method: 'equal', splits: equal(96_000, all4) });
  await add({ type: 'expense', date: day(40), description: 'Dinner at Lau Pa Sat', category: 'Food', trip_id: sg, currency: 'SGD', amount: 12_000, payer_id: me, from_account_id: sgdCash, split_method: 'equal', splits: equal(12_000, all4) });
  await add({ type: 'expense', date: day(39), description: 'Taxi to Sentosa', category: 'Travel', trip_id: sg, currency: 'SGD', amount: 2_850, payer_id: bob, split_method: 'equal', splits: equal(2_850, [me, bob, cara]) });
  await add({ type: 'expense', date: day(39), description: 'Gardens by the Bay tickets', category: 'Activities', trip_id: sg, currency: 'SGD', amount: 21_200, payer_id: me, from_account_id: card, from_amount: 1_346_200, split_method: 'equal', splits: equal(21_200, all4), notes: 'Card charged INR 13,462 incl. markup' });
  await add({ type: 'expense', date: day(39), description: 'Kopi', category: 'Food', trip_id: sg, currency: 'SGD', amount: 680, payer_id: me, from_account_id: sgdCash, split_method: 'equal', splits: equal(680, [me]) });
  await add({ type: 'expense', date: day(38), description: 'Groceries at Mustafa', category: 'Groceries', trip_id: sg, currency: 'SGD', amount: 4_530, payer_id: me, from_account_id: sgdCash, split_method: 'weight', splits: weighted(4_530, [[me, 2], [alice, 1], [bob, 1]]) });
  await add({ type: 'refund', date: day(37), description: 'Hotel: one night cancelled', category: 'Stay', trip_id: sg, currency: 'SGD', amount: 32_000, payer_id: alice, linked_tx_id: hotel.id, split_method: 'equal', splits: allocate(32_000, hotel.splits.map((s) => s.amount)).map((a, i) => ({ person_id: hotel.splits[i]!.person_id, amount: a, input: null })) });
  await add({ type: 'repayment', date: day(37), description: 'Bob paid back dinner', trip_id: sg, currency: 'SGD', amount: 3_000, payer_id: bob, payee_id: me, to_account_id: sgdCash, method: 'cash' });
  await add({ type: 'repayment', date: day(34), description: 'Cara: part of Singapore balance', trip_id: sg, currency: 'INR', amount: 200_000, settled_currency: 'SGD', settled_amount: 3_200, payer_id: cara, payee_id: me, to_account_id: bank, method: 'UPI', reference: 'UPI-447120' });

  // Japan (JPY, on right now): cash from an ATM, a card spend with its real rupee charge, bookings and a plan
  const jpyCash = await acct('JPY Cash', 'cash', 'JPY');
  const jp = (await db.createTrip({ name: `Japan ${year}`, start_date: day(3), end_date: day(-3), currency: 'JPY', notes: 'Kyoto, then Tokyo', archived: 0, members: all4, rates: { JPY: 0.56 }, budget: { total: 30_000_000, categories: { Food: 4_000_000 } } })).id;
  await add({ type: 'expense', date: day(3), description: 'Flights BOM-KIX', category: 'Travel', trip_id: jp, currency: 'INR', amount: 16_800_000, payer_id: me, from_account_id: card, split_method: 'equal', splits: equal(16_800_000, all4) });
  await add({ type: 'withdrawal', date: day(3), description: 'ATM at Kansai airport', trip_id: jp, currency: 'INR', amount: 2_800_000, payer_id: me, from_account_id: bank, to_account_id: jpyCash, to_amount: 50_000, fee_amount: 23_600, notes: 'Rate 0.56 + bank fee' });
  await add({ type: 'expense', date: day(3), description: 'Haruka express to Kyoto', category: 'Travel', trip_id: jp, currency: 'JPY', amount: 7_200, payer_id: bob, split_method: 'equal', splits: equal(7_200, all4) });
  await add({ type: 'expense', date: day(3), description: 'Machiya in Gion, 3 nights', category: 'Stay', trip_id: jp, currency: 'JPY', amount: 96_000, payer_id: alice, split_method: 'equal', splits: equal(96_000, all4) });
  await add({ type: 'expense', date: day(3), description: 'Ramen near the station', category: 'Food', trip_id: jp, currency: 'JPY', amount: 5_200, payer_id: me, from_account_id: jpyCash, split_method: 'equal', splits: equal(5_200, all4) });
  await add({ type: 'expense', date: day(2), description: 'Snacks at Fushimi Inari', category: 'Food', trip_id: jp, currency: 'JPY', amount: 1_800, payer_id: cara, split_method: 'equal', splits: equal(1_800, [me, alice, cara]) });
  await add({ type: 'expense', date: day(2), description: 'Kiyomizu-dera entry', category: 'Activities', trip_id: jp, currency: 'JPY', amount: 2_000, payer_id: me, from_account_id: jpyCash, split_method: 'equal', splits: equal(2_000, all4) });
  await add({ type: 'expense', date: day(2), description: 'Izakaya dinner', category: 'Food', trip_id: jp, currency: 'JPY', amount: 18_400, payer_id: me, from_account_id: card, from_amount: 1_051_300, split_method: 'amount', splits: [{ person_id: me, amount: 5_200, input: null }, { person_id: alice, amount: 4_400, input: null }, { person_id: bob, amount: 4_400, input: null }, { person_id: cara, amount: 4_400, input: null }], notes: 'Card charged INR 10,513 incl. markup' });
  await add({ type: 'expense', date: day(1), description: 'Coffee by the river', category: 'Food', trip_id: jp, currency: 'JPY', amount: 1_300, payer_id: me, from_account_id: jpyCash, split_method: 'equal', splits: equal(1_300, [me, alice]) });
  await add({ type: 'expense', date: day(1), description: 'Lunch at Nishiki market', category: 'Food', trip_id: jp, currency: 'JPY', amount: 6_400, payer_id: bob, split_method: 'equal', splits: equal(6_400, all4) });
  await add({ type: 'repayment', date: day(1), description: 'Cara paid back in cash', trip_id: jp, currency: 'JPY', amount: 3_000, payer_id: cara, payee_id: me, to_account_id: jpyCash, method: 'cash' });

  const plan = (kind: PlanKind, title: string, p: { body?: string; meta?: PlanMeta; day?: string; assignee_id?: Id } = {}) =>
    db.createPlanItem({ trip_id: jp, kind, title, body: p.body ?? null, meta: p.meta ?? null, day: p.day ?? null, assignee_id: p.assignee_id ?? null, created_by: me });
  await plan('booking', 'Mumbai to Osaka Kansai', { day: day(3), meta: { type: 'flight', time: '07:40', ref: 'K7XQ2M', place: 'Mumbai T2' }, body: 'Two checked bags between the four of us.' });
  await plan('booking', 'Machiya in Gion', { day: day(3), meta: { type: 'stay', time: '15:00', ref: 'BK-48210577', place: '445 Kiyomotocho, Higashiyama, Kyoto', local: '京都市東山区清本町445', phone: '+81 75 555 0142' }, body: 'The key box code is in the confirmation mail.' });
  await plan('booking', 'Shinkansen, Kyoto to Tokyo', { day: day(-1), meta: { type: 'ticket', time: '09:12', ref: '2291-0447', place: 'Kyoto Station, platform 12' }, body: 'Car 7, seats 11A to 11D. Bags over 160 cm need the oversized seats; ours are fine.' });
  await plan('booking', 'Hotel in Asakusa', { day: day(-1), meta: { type: 'stay', time: '14:00', ref: 'BK-48233901', place: '1-2-3 Asakusa, Taito, Tokyo', local: '東京都台東区浅草1-2-3', phone: '+81 3 5555 0188' }, body: 'Breakfast included.' });
  await plan('booking', 'teamLab Planets', { day: day(-2), meta: { type: 'ticket', time: '10:30', ref: 'TL-90311', place: 'Toyosu, Tokyo' }, body: 'Entry is by time slot. Wear shorts, the water is knee deep.' });
  await plan('booking', 'Tokyo Narita to Mumbai', { day: day(-3), meta: { type: 'flight', time: '11:05', ref: 'K7XQ2M', place: 'Narita T1' } });
  await plan('booking', 'Emergency numbers', { meta: { type: 'emergency', ref: 'TRV93341' }, body: 'Police 110 · Ambulance and fire 119' });
  const gion = await plan('stay', 'Machiya in Gion', { meta: { price: 1_450_000, distance: '6 min walk to Gion-Shijo' } });
  const station = await plan('stay', 'Hotel by Kyoto Station', { meta: { price: 1_180_000, distance: '2 min to the station' } });
  await plan('stay', 'Ryokan in Arashiyama', { meta: { price: 2_300_000, distance: '35 min from the centre' } });
  for (const p of [me, alice, cara]) await db.toggleVote(gion.id, p);
  await db.toggleVote(station.id, bob);
  await db.chooseStay(gion.id);
  await plan('note', 'Most small places in Kyoto take cash only. Keep the yen for food and use the card for the big things.');
  await plan('day', 'Land at Kansai, Haruka to Kyoto, ramen', { day: day(3) });
  await plan('day', 'Fushimi Inari early, Kiyomizu-dera, Gion in the evening', { day: day(2) });
  await plan('day', 'Nishiki market, Arashiyama bamboo grove', { day: day(1) });
  await plan('day', 'Shinkansen to Tokyo, Asakusa', { day: day(-1) });
  await plan('day', 'teamLab, then Shibuya', { day: day(-2) });
  for (const [title, who, done] of [['Buy IC cards for the trains', bob, 1], ['Book the teamLab slot', alice, 1], ['Change leftover yen back', me, 0]] as const) {
    const it = await plan('task', title, { assignee_id: who });
    if (done) await db.updatePlanItem(it.id, { done: 1 });
  }
  for (const [title, done] of [['Passports', 1], ['Power adapter (type A)', 1], ['Pocket wifi', 0]] as const) {
    const it = await plan('pack', title);
    if (done) await db.updatePlanItem(it.id, { done: 1 });
  }

  const state = await db.loadState(null);
  const expected = computeBalances(state.transactions, state.accounts).accounts.get(sgdCash) ?? 0;
  await db.createReconciliation({ account_id: sgdCash, date: day(36), counted_amount: expected - 350, expected_amount: expected, note: 'Counted wallet at the airport' });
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
