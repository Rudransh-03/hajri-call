import './globals.css';
import type { ReactNode } from 'react';

export const metadata = { title: 'Hajri Call', description: 'Bolo, aur aapka kaam darj ho jaaye.' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="hi">
      <body>{children}</body>
    </html>
  );
}
