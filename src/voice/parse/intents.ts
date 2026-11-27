/**
 * Intents that can interrupt any question (spec §4.4, §10 E21–E23, E31): labour-card FAQ,
 * human help, stop / delete data, someone else answering, off-topic talk and abuse.
 */
import type { Intent } from '@/contracts';
import { latinText } from './normalize';

const PATTERNS: [Intent, RegExp][] = [
  [
    'delete_data',
    /\b(data|deta|daata|record|naam|nam|jankari|jaankari|details?)\s+(hatao|hata\s?do|hatado|hata\s?dijiye|mitao|mita\s?do|delete\s?(karo|kar\s?do)?|kaat\s?do|kat\s?do|nikalo|nikal\s?do)\b|\bdelete\s+(my|mera|meri)\b|\bmera\s+(data|record)\s+(delete|hatao|mita)/,
  ],
  [
    'stop_calls',
    /\b(band\s?karo|band\s?kar\s?do|band\s?kijiye|band\s?kar\s?dijiye|bandh\s?karo)\b|\b(call|phone|fon|kol)\s+(mat|na|nahi)\s+(karo|karna|kijiye|karein|karen)\b|\b(mat|na)\s+(call|phone|fon)\s+(karo|karna|kijiye)\b|\b(call|phone|fon|kol)\s+(nahi|nahin)\s+chahiye\b|\bstop\s+(calling|calls?)\b|\bunsubscribe\b/,
  ],
  [
    'someone_else',
    /\b(main|mai|hum)\s+(unki|unka|unke|uski|uska|inki|inka)\s+(patni|biwi|wife|beta|beti|bhai|bahan|behen|maa|mummy|papa|pita|ladka|ladki|beta\s+hoon|son|daughter|mother|father|bhabhi|chacha|dost|padosi)\b|\b(wo|woh|vo|voh|ve|we)\s+(ghar\s+(par|pe|mein)\s+|yahan\s+|abhi\s+|bahar\s+)?(nahi|nahin|nai)\s+(hai|hain|he)\b|\b(wo|woh|vo|voh)\s+(bahar|so\s+rahe|kaam\s+par)\b|\b(galat|wrong)\s+(number|nambar|no)\b|\b(baad|bad)\s+(mein|me|main)\s+(call|phone|fon|baat)\b|\bmain\s+\w+\s+(nahi|nahin)\s+(hoon|hu|hun)\b|\bunka\s+(phone|fon|number)\b/,
  ],
  [
    'human_help',
    /\b(insaan|insan|aadmi|admi|officer|afsar|adhikari|manager|operator|human|kisi)\s+se\s+baat\b|\b(insaan|insan|aadmi|admi|officer|afsar|adhikari|manager|operator|human)\s+(chahiye|se\s+milao)\b|\b(help|madad)\s+(chahiye|chaiye|karo|kijiye)\b|\bhelpline\b|\breal\s+person\b|\btalk\s+to\s+(a\s+)?(human|person)\b/,
  ],
  [
    'code_request',
    /\b(mera|meri|apna|hamara|wo|woh)\s+(code|kod)\b|\b(code|kod)\s+(bhool|bhul|kho|kahan|kya|nahi|nahin|dobara|phir|batao|bataiye|bata\s+do|chahiye|bhejo|bhej\s+do|yaad)\w*|^\s*(code|kod)\s*$|\b(my|the)\s+code\b/,
  ],
  [
    'faq_labour_card',
    /\b(labou?r|lebar|lebor|leber|shramik|majdoor|mazdoor)\s*(card|kard|kaard)\b.*\b(kya|kyaa|kaise|kyun|kyon|kyu|fayda|faayda|faida|laabh|labh|milega|milta|hota|hai)\b|\b(kya|kitna|kaisa)\s+(fayda|faayda|faida|laabh|labh)\b|\b(isse|is\s+se|iska|isme|isse\s+mujhe)\s+(kya|kitna)\s+(milega|fayda|faayda|faida|laabh|labh|hoga)\b|\bwhat\s+is\s+(a\s+)?labou?r\s+card\b/,
  ],
  [
    'abuse',
    /\b(chutiya|chutiye|chootiya|bhenchod|behenchod|bhanchod|madarchod|maderchod|bhosdi\w*|gandu|harami|haramkhor|kamina|kamine|kutta|kutte|kutiya|saala|saali|sala|fuck\w*|shit|bastard|idiot|stupid|bakwas|bakwaas|bewakoof|bevkoof|ullu)\b/,
  ],
  [
    'off_topic',
    /\b(cricket|match|film|movie|picture|gaana|gana|song|mausam|baarish|barish|khana|khaana|shaadi|shadi|girlfriend|tum\s+kaun|aap\s+kaun|kaun\s+ho|kaun\s+bol|kya\s+kar\s+rahi|kahan\s+se\s+bol|loan|paisa\s+do|paise\s+do|recharge|lottery|joke|chutkula|politics|neta|chunav|election|naukri\s+do|naukri\s+chahiye)\b/,
  ],
];

/** Detect an interrupting intent in an answer. Returns null for ordinary answers. */
export function detectIntent(text: string): Intent | null {
  const t = ` ${latinText(text)} `;
  if (!t.trim()) return null;
  for (const [intent, re] of PATTERNS) if (re.test(t)) return intent;
  return null;
}

/** Intents that hijack the current question even when an answer value was also parsed. */
export const STRONG_INTENTS: readonly Intent[] = ['delete_data', 'stop_calls', 'someone_else', 'human_help', 'faq_labour_card', 'code_request'];
