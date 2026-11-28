'use client';
/**
 * A basic-phone-style frame for the call simulator; children fill the screen.
 *
 * Height: the frame fits the space left below it in the window, so on a 1280×800 or 1440×900 laptop
 * the mic, typed input and hang-up button are visible without scrolling (the demo is recorded on a
 * laptop). Only the transcript inside scrolls. Before hydration a CSS fallback height is used.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';

const MAX_H = 780; // tall screens: a phone-like height, not the whole window
const MIN_H = 520; // below this the controls would be cramped; very small windows scroll instead
const GAP_BELOW = 12; // breathing room under the frame
const FRAME_PAD = 20; // outer frame padding (top + bottom)

export function PhoneFrame({ status, children }: { status?: ReactNode; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const fit = () => {
      const el = outer.current;
      if (!el) return;
      // Document-relative top, so the fit is for the page as first shown (scrollY = 0).
      const top = el.getBoundingClientRect().top + window.scrollY;
      const avail = Math.floor(window.innerHeight - top - GAP_BELOW - FRAME_PAD);
      setHeight(Math.max(MIN_H, Math.min(MAX_H, avail)));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  return (
    <div ref={outer} className="mx-auto w-full max-w-[420px] rounded-[2.4rem] bg-stone-900 p-[7px] shadow-2xl ring-1 ring-black/10 sm:p-2.5">
      <div
        data-testid="phone-screen"
        className={`relative flex flex-col overflow-hidden rounded-[2rem] bg-white ${height === null ? 'phone-screen-fallback' : ''}`}
        style={height === null ? undefined : { height }}
      >
        {/* status bar */}
        <div className="relative flex h-9 shrink-0 items-center justify-between bg-stone-900 px-5 text-[11px] font-semibold text-white">
          <span className="tracking-wide">Hajri Call</span>
          <span className="absolute left-1/2 top-1.5 h-5 w-24 -translate-x-1/2 rounded-full bg-black" aria-hidden />
          <span className="flex items-center gap-2">
            {status}
            <SignalBars />
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

function SignalBars() {
  return (
    <span className="flex items-end gap-[2px]" aria-hidden>
      {[4, 6, 8, 10].map((h) => (
        <span key={h} className="w-[3px] rounded-sm bg-white" style={{ height: h }} />
      ))}
    </span>
  );
}
