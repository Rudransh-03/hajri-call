/**
 * Onboarding answers about place and call slot (spec §4.1 steps 4 and 7):
 * village/district, state → 2-letter code, preferred weekly day + time (default Sunday 19:00).
 */
import { latinText } from './normalize';
import { cleanSpoken, displayName } from './names';
import { parseNumberWord } from './numbers';

const STATES: [string, RegExp][] = [
  ['BR', /\b(bihar|bihaar|bihr)\b/],
  ['UP', /\b(up|u p|uttar ?pradesh|uttarpradesh|yupi|yu pi)\b/],
  ['DL', /\b(delhi|dilli|dehli|dili)\b/],
  ['HR', /\b(haryana|hariyana|hariana)\b/],
  ['PB', /\b(punjab|panjab|punjaab)\b/],
  ['OD', /\b(odisha|orissa|odissa|odisa|orisa)\b/],
  ['JH', /\b(jharkhand|jharkhnd|jharkand)\b/],
  ['WB', /\b(bengal|bangal|west bengal|paschim bangal|kolkata|kalkatta)\b/],
  ['MP', /\b(mp|m p|madhya ?pradesh)\b/],
  ['RJ', /\b(rajasthan|rajsthan)\b/],
  ['MH', /\b(maharashtra|maharastra|mumbai|bambai|pune)\b/],
  ['GJ', /\b(gujarat|gujrat|surat|ahmedabad)\b/],
  ['KA', /\b(karnataka|karnatak|bangalore|bengaluru)\b/],
  ['TN', /\b(tamil ?nadu|chennai|madras)\b/],
  ['KL', /\b(kerala|kerla)\b/],
  ['TG', /\b(telangana|hyderabad)\b/],
  ['AP', /\b(andhra|andhra pradesh)\b/],
  ['AS', /\b(assam|asam)\b/],
  ['UK', /\b(uttarakhand|uttaranchal)\b/],
  ['HP', /\b(himachal)\b/],
  ['CG', /\b(chhattisgarh|chattisgarh|chhatisgarh)\b/],
];

export const STATE_NAMES: Record<string, { latin: string; deva: string }> = {
  BR: { latin: 'Bihar', deva: 'बिहार' }, UP: { latin: 'Uttar Pradesh', deva: 'उत्तर प्रदेश' }, DL: { latin: 'Delhi', deva: 'दिल्ली' },
  HR: { latin: 'Haryana', deva: 'हरियाणा' }, PB: { latin: 'Punjab', deva: 'पंजाब' }, OD: { latin: 'Odisha', deva: 'ओडिशा' },
  JH: { latin: 'Jharkhand', deva: 'झारखंड' }, WB: { latin: 'West Bengal', deva: 'पश्चिम बंगाल' }, MP: { latin: 'Madhya Pradesh', deva: 'मध्य प्रदेश' },
  RJ: { latin: 'Rajasthan', deva: 'राजस्थान' }, MH: { latin: 'Maharashtra', deva: 'महाराष्ट्र' }, GJ: { latin: 'Gujarat', deva: 'गुजरात' },
  KA: { latin: 'Karnataka', deva: 'कर्नाटक' }, TN: { latin: 'Tamil Nadu', deva: 'तमिलनाडु' }, KL: { latin: 'Kerala', deva: 'केरल' },
  TG: { latin: 'Telangana', deva: 'तेलंगाना' }, AP: { latin: 'Andhra Pradesh', deva: 'आंध्र प्रदेश' }, AS: { latin: 'Assam', deva: 'असम' },
  UK: { latin: 'Uttarakhand', deva: 'उत्तराखंड' }, HP: { latin: 'Himachal Pradesh', deva: 'हिमाचल प्रदेश' }, CG: { latin: 'Chhattisgarh', deva: 'छत्तीसगढ़' },
};

/** "Bihar mein" / "बिहार" → 'BR'. */
export function parseState(text: string): string | null {
  const t = ` ${latinText(text)} `;
  const up = String(text ?? '').trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(up) && STATE_NAMES[up]) return up;
  for (const [code, re] of STATES) if (re.test(t)) return code;
  return null;
}

/** "gaon Bihta, zila Patna" → { village: 'Bihta', district: 'Patna' }. */
export function parseVillage(text: string): { village: string | null; district: string | null } {
  const raw = String(text ?? '').trim();
  if (!raw) return { village: null, district: null };
  const parts = raw
    .split(/\s*(?:,|।|\bzila\b|\bzilla\b|\bjila\b|\bjilla\b|\bdistrict\b|ज़िला|जिला|ज़िले|जिले|\baur\b|और)\s*/i)
    .map((p) => cleanSpoken(p, ['zila', 'jila', 'gaon', 'district'], ['zila', 'jila', 'mein', 'me', 'hai', 'gaon']))
    .filter(Boolean);
  if (parts.length === 0) return { village: null, district: null };
  if (parts.length === 1) return { village: displayName(parts[0]), district: null };
  return { village: displayName(parts[0]), district: displayName(parts[parts.length - 1]) };
}

const DAYS: [number, RegExp][] = [
  [0, /\b(ravivar|raviwar|itvaar|itwar|etwar|itvar|aitvaar|sunday|ravi)\b/],
  [1, /\b(somvar|somwar|monday|som)\b/],
  [2, /\b(mangalvar|mangalwar|mangal|tuesday)\b/],
  [3, /\b(budhvar|budhwar|budh|wednesday)\b/],
  [4, /\b(guruvar|guruwar|brihaspativar|brihaspatiwar|veervar|virwar|thursday|guru)\b/],
  [5, /\b(shukravar|shukrawar|shukra|sukravar|friday|juma|jumma)\b/],
  [6, /\b(shanivar|shaniwar|shani|saturday|sanichar|sanicharvar)\b/],
];

export interface Slot {
  day: number; // 0 = Sunday
  time: string; // 'HH:MM'
  defaulted: boolean;
}

/** Preferred weekly call slot; anything unclear falls back to Sunday 19:00 (§4.1 step 7). */
export function parseSlot(text: string, fallback: { day: number; time: string } = { day: 0, time: '19:00' }): Slot {
  const t = ` ${latinText(text)} `;
  let day: number | null = null;
  for (const [d, re] of DAYS) if (re.test(t)) {
    day = d;
    break;
  }
  let hour: number | null = null;
  let minute = 0;
  const m = t.match(/\b(\d{1,2})(?::|\.)(\d{2})\b/);
  if (m) {
    hour = Number(m[1]);
    minute = Number(m[2]);
  } else {
    for (const tok of t.trim().split(' ')) {
      const n = parseNumberWord(tok);
      if (n !== null && n >= 1 && n <= 23) {
        hour = n;
        break;
      }
    }
  }
  if (hour !== null) {
    const morning = /\b(subah|subha|savere|morning|am)\b/.test(t);
    const noon = /\b(dopahar|dopehar|dupahar|afternoon)\b/.test(t);
    const evening = /\b(shaam|sham|evening|pm)\b/.test(t);
    const night = /\b(raat|rat|night)\b/.test(t);
    if (/\b(saadhe|sadhe)\b/.test(t)) minute = 30;
    if (hour <= 12) {
      if (morning) hour = hour === 12 ? 0 : hour;
      else if (noon) hour = hour === 12 ? 12 : hour + 12;
      else if (evening || night) hour = hour === 12 ? (night ? 0 : 12) : hour + 12;
      else if (hour <= 9) hour += 12; // workers are on site in the day: "7 baje" means 7 PM
    }
    if (hour > 23) hour = 19;
  }
  const defaulted = day === null && hour === null;
  return {
    day: day ?? fallback.day,
    time: hour === null ? fallback.time : `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    defaulted,
  };
}
