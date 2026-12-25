import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ArrowRightLeft, Banknote, BedDouble, Gift, HandCoins, HeartPulse, Plane, Receipt, ShoppingBag, ShoppingCart, Tag, Ticket, TrainFront, TrendingUp, Undo2, Utensils, Wine, X, Zap, createLucideIcon, type LucideIcon } from 'lucide-react';
import { formatAmount, type TxType } from '../../engine/index.ts';

/** Kitty's mark: a coin with ears. Inherits currentColor; eyes use --logo-eye (defaults to the primary surface). */
export const Logo = ({ size = 22 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false">
    <path d="M7 12 L9 3 L15 9 Q16 8.6 17 9 L23 3 L25 12 A10 10 0 1 1 7 12 Z" fill="currentColor" />
    <circle cx="12.5" cy="17.5" r="1.7" fill="var(--logo-eye, var(--primary))" />
    <circle cx="19.5" cy="17.5" r="1.7" fill="var(--logo-eye, var(--primary))" />
  </svg>
);
export const APP_NAME = 'Kitty';

export const Spinner = () => <span className="spinner" aria-hidden />;

/**
 * Guards an async action: while it runs, `busy` is true and further calls are ignored,
 * so a double tap can never submit twice.
 */
export function useBusy(): [boolean, <T>(fn: () => Promise<T>) => Promise<T | undefined>] {
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined;
    lock.current = true;
    setBusy(true);
    try {
      return await fn();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
}

export const TYPE_LABEL: Record<TxType, string> = { expense: 'Expense', transfer: 'Transfer', withdrawal: 'Cash withdrawal', repayment: 'Repayment', income: 'Income', refund: 'Refund' };
export const TYPE_ICON: Record<TxType, LucideIcon> = { expense: Receipt, transfer: ArrowRightLeft, withdrawal: Banknote, repayment: HandCoins, income: TrendingUp, refund: Undo2 };

// Icon and fixed hue per category, so Food is always the same orange fork and knife; Expenses and custom ones stay neutral.
const CATEGORY_LOOK: Record<string, [LucideIcon, number | null]> = {
  Food: [Utensils, 24], Drinks: [Wine, 330], Groceries: [ShoppingCart, 95], Travel: [Plane, 205], Stay: [BedDouble, 250],
  Shopping: [ShoppingBag, 285], Activities: [Ticket, 160], Health: [HeartPulse, 355], Bills: [Zap, 45], Gifts: [Gift, 310], Expenses: [Receipt, null],
};
// Lucide has no auto rickshaw, so this one is drawn on its 24px grid.
const TukTuk = createLucideIcon('tuk-tuk', [
  ['path', { d: 'M2.5 5H13a2 2 0 0 1 1.7 1l3.5 6H19a2 2 0 0 1 2 2v4h-1', key: 'front' }],
  ['path', { d: 'M4 5v13h1', key: 'back' }],
  ['path', { d: 'M4 12h6v6', key: 'seat' }],
  ['path', { d: 'M9 18h7', key: 'floor' }],
  ['path', { d: 'M14 12h4.2', key: 'dash' }],
  ['circle', { cx: 7, cy: 18, r: 2, key: 'rear-wheel' }],
  ['circle', { cx: 18, cy: 18, r: 2, key: 'front-wheel' }],
]);
// Not every trip is a flight: the entry's own words pick a closer Travel icon.
const RIDES: [RegExp, LucideIcon][] = [[/\b(autos?|auto ?rickshaw|rickshaw|tuk[- ]?tuk)\b/i, TukTuk], [/\b(trains?|metro|mrt|railway)\b/i, TrainFront]];
const lookOf = (category: string | null | undefined, description = ''): [LucideIcon, number | null] => {
  const [I, h] = CATEGORY_LOOK[category || 'Expenses'] ?? [Tag, null];
  return [(category === 'Travel' && RIDES.find(([re]) => re.test(description))?.[1]) || I, h];
};
const hue = (h: number | null) => (h == null ? undefined : ({ '--h': h }) as CSSProperties);

/** Inline category glyph, tinted with the category's hue (for chips and table rows). */
export const CategoryGlyph = ({ category }: { category: string | null | undefined }) => {
  const [I, h] = lookOf(category);
  return <I className={`cat-glyph${h == null ? '' : ' tint'}`} style={hue(h)} aria-hidden />;
};

/** Square tile for a row: expenses show their category, everything else its type. */
export const TypeIcon = ({ type, category, description, small = false }: { type: TxType; category?: string | null; description?: string; small?: boolean }) => {
  const [I, h] = type === 'expense' ? lookOf(category, description) : [TYPE_ICON[type], null];
  return <span className={`ticon ${h == null ? type : 'cat'} ${small ? 'sm' : ''}`} style={hue(h)} aria-hidden><I /></span>;
};
export const TypeBadge = ({ type }: { type: TxType }) => {
  const I = TYPE_ICON[type];
  return <span className={`badge type-${type}`}><I />{TYPE_LABEL[type]}</span>;
};

// Country names come from the browser (Intl), so there is no list to keep; only short forms people type are added here.
const ALIASES: Record<string, string> = { usa: 'US', uk: 'GB', uae: 'AE', england: 'GB', scotland: 'GB', wales: 'GB', turkey: 'TR', 'czech republic': 'CZ', holland: 'NL', macau: 'MO', 'ivory coast': 'CI' };
let countries: { re: RegExp; codes: Map<string, string> } | null = null;
const countryIndex = () => {
  const dn = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
  const codes = new Map(Object.entries(ALIASES));
  for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
    const code = String.fromCharCode(a, b), name = dn.of(code);
    if (!name || name === code || /unknown|world|europe|nations|outlying|pseudo/i.test(name)) continue;
    for (const n of [name, name.replace(/\s*\(.*\)|\s+SAR China/g, ''), /\((.*)\)/.exec(name)?.[1]]) if (n) codes.set(n.toLowerCase(), code);
  }
  // Longest first so "South Sudan" beats "Sudan"; letters on either side rule out "Oman" inside "Romania".
  const alts = [...codes.keys()].sort((x, y) => y.length - x.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return { re: new RegExp(`(?<!\\p{L})(${alts.join('|')})(?!\\p{L})`, 'iu'), codes };
};
/** "Sri Lanka 2026" -> 🇱🇰; null when the name has no country in it. */
/** Every country a name mentions, as ISO codes, in order and without repeats. */
const countriesIn = (name: string): string[] => {
  countries ??= countryIndex();
  const { re, codes } = countries;
  return [...new Set([...name.matchAll(new RegExp(re.source, 'giu'))].map((m) => codes.get(m[1]!.toLowerCase())!).filter(Boolean))];
};
const flag = (code: string) => String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0)));
// Names that say what kind of trip it is, checked in order; places are the usual Indian getaways.
const THEMES: [RegExp, string][] = [
  [/\b(flights?|package|airport)\b/i, '✈️'],
  [/\b(beach|island|coast|goa|gokarna|bali|phuket|andaman|pondicherry|puducherry|varkala|alibaug|lakshadweep)\b/i, '🏖️'],
  [/\b(trek|hike|hills?|mountains?|snow|ski|manali|shimla|ladakh|leh|kashmir|ooty|munnar|darjeeling|coorg|kodaikanal|mussoorie|rishikesh|spiti|kasol|sikkim)\b/i, '🏔️'],
  [/\b(road ?trip|drive)\b/i, '🚗'],
  [/\b(camp|camping)\b/i, '⛺'],
  [/\b(cruise|boat)\b/i, '🛳️'],
  [/\b(wedding)\b/i, '💍'],
  [/\b(birthday|party)\b/i, '🎉'],
  [/\b(flat|flatmates|home|house|rent)\b/i, '🏠'],
  [/\b(city|dubai|mumbai|bangalore|bengaluru|delhi|hyderabad|chennai|kolkata|tokyo|paris|london)\b/i, '🏙️'],
];
const PICKS = ['🏝️', '🗼', '🌅', '🎡', '🗺️', '🎒', '🏞️', '⛵', '🚆', '🏕️'];
/**
 * A trip's icon: the flag when its name mentions exactly one country ("Sri Lanka 2026" → 🇱🇰); otherwise an emoji
 * for the kind of trip ("… package (flights + land)" → ✈️, "Goa" → 🏖️), 🌏 for several countries, else one picked
 * by the trip's id so each trip keeps the same icon.
 */
export const tripIcon = (name: string, id: number): string => {
  const codes = countriesIn(name);
  if (codes.length === 1) return flag(codes[0]!);
  return THEMES.find(([re]) => re.test(name))?.[1] ?? (codes.length ? '🌏' : PICKS[Math.abs(id) % PICKS.length]!);
};
export const TripMark = ({ name, id }: { name: string; id: number }) => <span className="flag" aria-hidden>{tripIcon(name, id)}</span>;

/** Spent against a budget: a bar that turns red past 100%, then what is left (or how far over). */
export const BudgetBar = ({ spent, limit, currency }: { spent: number; limit: number; currency: string }) => (
  <span className="budget" data-testid="budget-bar">
    <span className={`meter${spent > limit ? ' over' : ''}`}><i style={{ width: `${Math.min(100, (Math.max(spent, 0) / limit) * 100)}%` }} /></span>
    <span className={`small ${spent > limit ? 'neg' : 'faint'}`}>{spent > limit ? `${formatAmount(spent - limit, currency)} over` : `${formatAmount(limit - spent, currency)} left`} · budget {formatAmount(limit, currency)}</span>
  </span>
);

/** Stable hue per entity id, so a person or trip keeps its colour everywhere. */
export const hueOf = (id: number) => Math.round((id * 137.508) % 360);
export const hueStyle = (id: number) => ({ '--h': hueOf(id) }) as CSSProperties;
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
export const Avatar = ({ id, name, small = false }: { id: number; name: string; small?: boolean }) => (
  <span className={`avatar ${small ? 'sm' : ''}`} style={hueStyle(id)} title={name} aria-hidden>{initials(name)}</span>
);

export const Money = ({ amount, currency, sign = false }: { amount: number; currency: string; sign?: boolean }) => (
  <span className={`money ${amount < 0 ? 'neg' : amount > 0 && sign ? 'pos' : ''}`}>{(sign && amount > 0 ? '+' : '') + formatAmount(amount, currency)}</span>
);

/** Renders a per-currency map as a compact list. */
export const MoneyList = ({ map, sign = false, empty = '—' }: { map: Map<string, number> | [string, number][]; sign?: boolean; empty?: string }) => {
  const entries = (map instanceof Map ? [...map] : map).filter(([, v]) => v !== 0).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) return <span className="faint">{empty}</span>;
  return (
    <span className="money-list">
      {entries.map(([c, v]) => <Money key={c} amount={v} currency={c} sign={sign} />)}
    </span>
  );
};

export const Stat = ({ label, icon: I, children, foot, testId }: { label: string; icon?: LucideIcon; children: ReactNode; foot?: ReactNode; testId?: string }) => (
  <div className="stat" data-testid={testId}>
    <span className="label">{I && <I />}{label}</span>
    <span className="value">{children}</span>
    {foot && <span className="foot">{foot}</span>}
  </div>
);

export function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="ghost icon" onClick={onClose} aria-label="Close"><X /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export const Field = ({ label, children, hint, className = '' }: { label: string; children: ReactNode; hint?: string; className?: string }) => (
  <label className={`field ${className}`}>
    <span className="field-label">{label}</span>
    {children}
    {hint && <span className="hint">{hint}</span>}
  </label>
);

export const ErrorBox = ({ error }: { error: string | null }) => (error ? <div className="error-box" role="alert">{error}</div> : null);

export const Empty = ({ title, children }: { title?: string; children?: ReactNode }) => (
  <div className="empty">{title && <strong>{title}</strong>}{children}</div>
);

/** Confirm-then-run button; shows the error inline if the action fails. */
export function DangerButton({ onConfirm, confirm, children, small = true }: { onConfirm: () => Promise<void>; confirm: string; children: ReactNode; small?: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, run] = useBusy();
  return (
    <span className="danger-wrap">
      <button
        className={`danger ${small ? 'small' : ''}`}
        disabled={busy}
        onClick={() => {
          if (busy || !window.confirm(confirm)) return;
          void run(async () => {
            try {
              await onConfirm();
            } catch (e) {
              setErr(e instanceof Error ? e.message : String(e));
            }
          });
        }}
      >
        {busy && <Spinner />}{children}
      </button>
      <ErrorBox error={err} />
    </span>
  );
}

export const fmtDate = (d: string | null | undefined) => (d ? new Date(d + (d.length === 10 ? 'T00:00:00' : '')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtShort = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
export const fmtWhen = (iso: string) => new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
