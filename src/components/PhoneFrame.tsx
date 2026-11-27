/** A basic-phone-style frame for the call simulator. Server-safe; children fill the screen. */
import type { ReactNode } from 'react';

export function PhoneFrame({ status, children }: { status?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[420px] rounded-[2.4rem] bg-stone-900 p-[7px] shadow-2xl ring-1 ring-black/10 sm:p-2.5">
      <div className="relative flex h-[min(780px,calc(100dvh-6rem))] min-h-[600px] flex-col overflow-hidden rounded-[2rem] bg-white">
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
