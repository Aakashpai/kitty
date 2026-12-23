import { useEffect } from 'react';
import type { VisitPage } from '../engine/index.ts';

const id = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
const key = id(); // this opening of the page
/** This device, so repeat visits read as one visitor. A random number: it says nothing about them. */
const visitor = () => {
  try {
    const v = localStorage.getItem('kitty-visitor') ?? id();
    localStorage.setItem('kitty-visitor', v);
    return v;
  } catch {
    return key;
  }
};

/** Tells the owner this page was looked at. Quiet: it asks nothing and a failure never shows. */
export function useVisit(page: VisitPage | null, token?: string) {
  useEffect(() => {
    if (page && !navigator.webdriver) void fetch('/api/visits', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, visitor: visitor(), token, page }), keepalive: true }).catch(() => undefined);
  }, [page, token]);
}
