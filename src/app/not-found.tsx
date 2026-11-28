import Link from 'next/link';

const LINKS = [
  { href: '/call', label: 'कॉल / Call' },
  { href: '/dashboard', label: 'डैशबोर्ड / Dashboard' },
  { href: '/csc', label: 'CSC / Print' },
  { href: '/verify', label: 'जाँच / Verify' },
];

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl space-y-5 py-10 text-center">
      <h1 className="text-2xl font-extrabold sm:text-3xl">
        पेज नहीं मिला <span className="font-semibold text-stone-500">/ Page not found</span>
      </h1>
      <p className="text-stone-700">This address doesn’t exist. Pick where you want to go:</p>
      <div className="flex flex-wrap justify-center gap-2">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} className="btn btn-secondary">
            {l.label}
          </Link>
        ))}
      </div>
    </div>
  );
}
