/**
 * Onboarding answers about place and call slot (spec §4.1 steps 4 and 7):
 * village/district, state → 2-letter code, preferred weekly day + time (default Sunday 19:00).
 */
import { latinText, phonetic } from './normalize';
import { cleanSpoken, displayName, isNonAnswer } from './names';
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

/** District names (latin skeletons) used to split "village district" when no comma or "zila" was spoken. Bihar first. */
const KNOWN_DISTRICTS = new Set([
  'patna', 'gaya', 'nalanda', 'bhojpur', 'ara', 'arrah', 'buxar', 'vaishali', 'hajipur', 'saran', 'chhapra', 'siwan', 'gopalganj',
  'muzaffarpur', 'darbhanga', 'madhubani', 'samastipur', 'begusarai', 'bhagalpur', 'munger', 'purnia', 'purnea', 'katihar', 'araria',
  'kishanganj', 'saharsa', 'supaul', 'madhepura', 'khagaria', 'lakhisarai', 'sheikhpura', 'jamui', 'banka', 'nawada', 'aurangabad',
  'rohtas', 'sasaram', 'kaimur', 'bhabua', 'jehanabad', 'arwal', 'sitamarhi', 'sheohar', 'motihari', 'bettiah', 'champaran',
  'lucknow', 'kanpur', 'varanasi', 'banaras', 'allahabad', 'prayagraj', 'gorakhpur', 'delhi', 'noida', 'gurgaon', 'gurugram',
  'ranchi', 'dhanbad', 'jamshedpur', 'kolkata', 'bhubaneswar', 'cuttack', 'ludhiana', 'jaipur', 'mumbai', 'pune', 'surat',
]);

/** Phonetic skeleton without the inherent 'a' after the first letter ("पटना" → "patana" and "patna" agree). */
function districtKey(word: string): string {
  const p = phonetic(latinText(word)).replace(/\s+/g, '');
  return p.charAt(0) + p.slice(1).replace(/a/g, '');
}
let skeletons: Map<string, string> | null = null;
function districtSkeletons(): Map<string, string> {
  if (!skeletons) skeletons = new Map([...KNOWN_DISTRICTS].map((d) => [districtKey(d), d.charAt(0).toUpperCase() + d.slice(1)]));
  return skeletons;
}
/** Canonical Latin district name ("पटना" → "Patna"), so site lookups by district work for Devanagari answers. */
function canonicalDistrict(word: string): string | null {
  return districtSkeletons().get(districtKey(word)) ?? null;
}

/** "gaon Bihta, zila Patna" → { village: 'Bihta', district: 'Patna' }. */
export function parseVillage(text: string): { village: string | null; district: string | null } {
  const raw = String(text ?? '').trim();
  if (!raw || isNonAnswer(raw)) return { village: null, district: null };
  const parts = raw
    .split(/\s*(?:,|।|\bzila\b|\bzilla\b|\bjila\b|\bjilla\b|\bdistrict\b|ज़िला|जिला|ज़िले|जिले|\baur\b|और)\s*/i)
    .map((p) => cleanSpoken(p, ['zila', 'jila', 'gaon', 'district'], ['zila', 'jila', 'mein', 'me', 'hai', 'gaon']))
    .filter(Boolean);
  if (parts.length === 0) return { village: null, district: null };
  if (parts.length === 1) {
    // Speech recognisers drop commas: "दानापुर पटना" / "Maner Patna". Split off a known district at the end.
    const words = parts[0].split(/\s+/);
    if (words.length >= 2) {
      // Compare phonetic skeletons, so "पटना" (→ "patana") still matches "patna".
      const known = canonicalDistrict(words[words.length - 1]);
      if (known) return { village: displayName(words.slice(0, -1).join(' ')), district: known };
    }
    return { village: displayName(parts[0]), district: null };
  }
  const last = parts[parts.length - 1];
  return { village: displayName(parts[0]), district: canonicalDistrict(last) ?? displayName(last) };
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
  if (hour === null) {
    // A part of the day with no number ("kal shaam", "subah") still names a time: use a typical hour.
    if (/\b(subah|subha|savere|morning)\b/.test(t)) hour = 8;
    else if (/\b(dopahar|dopehar|dupahar|afternoon)\b/.test(t)) hour = 13;
    else if (/\b(shaam|sham|evening)\b/.test(t)) hour = 19;
    else if (/\b(raat|rat|night)\b/.test(t)) hour = 20;
  }
  const defaulted = day === null && hour === null;
  return {
    day: day ?? fallback.day,
    time: hour === null ? fallback.time : `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    defaulted,
  };
}
