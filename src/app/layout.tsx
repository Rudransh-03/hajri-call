import './globals.css';
import Link from 'next/link';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { LogoMark } from '@/components/icons';
import { NavLinks } from '@/components/NavLinks';

export const metadata: Metadata = {
  title: { default: 'Hajri Call — हाजरी कॉल', template: '%s · Hajri Call' },
  description: 'Bolo, aur aapka kaam darj ho jaaye. A weekly Hindi call that builds a 90-day work record for the labour card.',
};

export const viewport: Viewport = { themeColor: '#065f46', width: 'device-width', initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="hi">
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2">
          Skip to content
        </a>
        <header className="sticky top-0 z-30 print:hidden border-b border-stone-200 bg-white/95 backdrop-blur">
          <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4">
            <Link href="/" className="flex min-h-[44px] items-center gap-2.5" aria-label="Hajri Call home">
              <LogoMark />
              <span className="leading-tight">
                <span className="block text-lg font-extrabold">हाजरी कॉल</span>
                <span className="block text-xs font-semibold uppercase tracking-wider text-stone-500">Hajri Call</span>
              </span>
            </Link>
            <NavLinks />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:py-8 print:max-w-none print:p-0">
          {children}
        </main>
        <footer className="print:hidden border-t border-stone-200 bg-white">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-1 px-4 py-5 text-sm sm:flex-row sm:items-center sm:justify-between">
            <p className="font-semibold">
              बोलो, और आपका काम दर्ज हो जाए। <span className="en">/ Bolo, aur aapka kaam darj ho jaaye.</span>
            </p>
            <p className="text-stone-500">Hajri Call · prototype · 90-day work record for BOCW labour cards</p>
          </div>
        </footer>
      </body>
    </html>
  );
}
