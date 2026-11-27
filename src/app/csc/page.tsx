import type { Metadata } from 'next';
import { CscForm } from '@/components/declaration/CscForm';

export const metadata: Metadata = { title: 'CSC — print declaration' };

export default function CscPage() {
  return (
    <div className="mx-auto max-w-xl space-y-5">
      <header>
        <h1 className="text-2xl font-extrabold sm:text-3xl">
          CSC / साइबर कैफ़े <span className="font-semibold text-stone-500">/ Print a declaration</span>
        </h1>
        <p className="mt-1 text-stone-700">Enter the code the worker shows you (from the call or SMS). You will see his declaration, ready to print.</p>
      </header>
      <div className="card p-5 sm:p-6">
        <CscForm />
      </div>
      <ul className="card space-y-2 p-5 text-sm text-stone-700">
        <li>
          <b>केवल पढ़ने के लिए / Read-only:</b> the operator cannot edit anything. The record is frozen when the code is issued.
        </li>
        <li>
          <b>सब दर्ज होता है / Every view is logged:</b> who, when and IP for each lookup, view and print (§4.9).
        </li>
        <li>
          <b>Limits:</b> 10 tries per IP every 10 minutes. Codes are valid for 30 days; the worker can get a fresh one by giving a missed call.
        </li>
        <li>
          <b>Next step:</b> worker puts his thumb impression; upload it with the board’s online form (Aadhaar OTP, photo, bank details).
        </li>
      </ul>
    </div>
  );
}
