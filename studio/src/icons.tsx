/** Inline stroke icons (no icon dependency). */
const P = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" } as const;
export const Icon = {
  play: () => (<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>),
  pause: () => (<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><rect x="6.5" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" /><rect x="13.7" y="5" width="3.8" height="14" rx="1.2" fill="currentColor" /></svg>),
  prev: () => (<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden {...P}><path d="M15 6l-6 6 6 6" /></svg>),
  next: () => (<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden {...P}><path d="M9 6l6 6-6 6" /></svg>),
  start: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M17 6l-6 6 6 6M7 6v12" /></svg>),
  end: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M7 6l6 6-6 6M17 6v12" /></svg>),
  chevron: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M6 9l6 6 6-6" /></svg>),
  sun: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" /></svg>),
  moon: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" /></svg>),
  open: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M4 20h16V8H4z" /><path d="M8 8V4h8v4" /></svg>),
  export: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M12 3v12" /><path d="M8 7l4-4 4 4" /><path d="M5 21h14" /></svg>),
  expand: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M9 3H3v6M15 3h6v6M9 21H3v-6M21 15v6h-6" /></svg>),
  collapse: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><path d="M9 9L3 9 3 3M15 9h6V3M9 15H3v6M21 15v6h-6" /></svg>),
  close: () => (<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden {...P}><path d="M6 6l12 12M18 6L6 18" /></svg>),
  keyboard: () => (<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden {...P}><rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10" /></svg>),
};
