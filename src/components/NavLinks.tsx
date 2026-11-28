'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

const LINKS = [
  { href: '/call', hi: 'कॉल', en: 'Call' },
  { href: '/dashboard', hi: 'डैशबोर्ड', en: 'Dashboard' },
  { href: '/csc', hi: 'CSC', en: 'Print' },
  { href: '/verify', hi: 'जाँच', en: 'Verify' },
];

export function NavLinks() {
  const path = usePathname() ?? '/';
  return (
    <nav aria-label="Main" className="flex items-center gap-0.5 sm:gap-2">
      {LINKS.map((l) => {
        const active = path === l.href || path.startsWith(`${l.href}/`) || (l.href === '/dashboard' && path.startsWith('/worker')) || (l.href === '/csc' && path.startsWith('/declaration'));
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-[44px] items-center rounded-xl px-2 text-[15px] font-semibold transition sm:px-4 ${
              active ? 'bg-stone-900 text-white' : 'text-stone-800 hover:bg-stone-100'
            }`}
          >
            {l.hi}
            <span className={`ml-1 hidden font-normal sm:inline ${active ? 'text-stone-300' : 'text-stone-500'}`}>/ {l.en}</span>
          </Link>
        );
      })}
    </nav>
  );
}
