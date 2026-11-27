'use client';
import { TID } from '@/contracts';

/** Logs the print (§4.9 step 4), then opens the browser print dialog (print-to-PDF keeps Devanagari correct). */
export function PrintButton({ code }: { code: string }) {
  const onPrint = () => {
    void fetch(`/api/declaration/${encodeURIComponent(code)}/log`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'print' }),
      keepalive: true,
    }).catch(() => undefined);
    window.print();
  };
  return (
    <button type="button" onClick={onPrint} data-testid={TID.printButton} className="btn btn-primary">
      प्रिंट करें / Print
    </button>
  );
}
