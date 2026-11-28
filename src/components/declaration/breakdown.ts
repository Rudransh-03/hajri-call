/**
 * Wording for the trust-level split of the counted days. The three numbers are a breakdown of the
 * total (each week counted once, under its strongest check), never extra days on top of it.
 */
import type { Level } from '@/contracts';
import type { Bi } from '@/components/labels';

export const BREAKDOWN_ORDER: Level[] = ['contractor_confirmed', 'coworker_confirmed', 'self_declared'];

export const BREAKDOWN_LABEL: Record<Level, Bi> = {
  contractor_confirmed: { hi: 'ठेकेदार से भी पक्के', en: 'also confirmed by contractor' },
  coworker_confirmed: { hi: 'साथियों से पक्के', en: 'confirmed by co-workers' },
  self_declared: { hi: 'सिर्फ़ मज़दूर के बताए', en: "worker's own word only" },
};

export const breakdownTotal = (n: number): Bi => ({ hi: `कुल ${n} दिन — इनमें से`, en: `Total ${n} days — of which` });

export const BREAKDOWN_NOTE: Bi = {
  hi: 'हर दिन मज़दूर ने खुद बताया; हर हफ्ता सबसे मज़बूत पुष्टि में एक ही बार गिना गया।',
  en: 'Every day was reported by the worker; each week is counted once, under its strongest check.',
};
