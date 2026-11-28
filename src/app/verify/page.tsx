import type { Metadata } from 'next';
import { VerifyForm } from '@/components/verify/VerifyForm';

export const metadata: Metadata = { title: 'Verify a record' };

export default function VerifyIndexPage() {
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold sm:text-3xl">
          रिकॉर्ड जाँचें <span className="font-semibold text-stone-500">/ Verify a record</span>
        </h1>
        <p className="mt-1 text-stone-700">
          Scan the QR code on a worker’s declaration, or type its 6-character code, to see the call record behind it: weeks, sites and how each week was confirmed.
        </p>
      </header>
      <div className="card p-5 sm:p-6">
        <VerifyForm />
      </div>
      <p className="text-sm text-stone-600">
        सार्वजनिक रिकॉर्ड में पूरा नाम या फ़ोन नंबर नहीं दिखता / The public record shows initials and the last 4 phone digits only.
      </p>
    </div>
  );
}
