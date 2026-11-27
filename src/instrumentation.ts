/**
 * Next.js boot hook. Starts the call scheduler's in-process ticker when Twilio is configured, so
 * scheduled weekly calls and retries go out without waiting for a first webhook. With no Twilio
 * keys (or TWILIO_TICK_MS=0) this does nothing, so a keyless boot is unchanged.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  try {
    const { startTicker } = await import('./telephony/ticker');
    startTicker();
  } catch {
    // never block boot on the scheduler
  }
}
