/**
 * The worker answers a question with a question ("kyu?", "matlab?", "kitna paisa lagega?",
 * "gintī mein nahi aayega?") or asks to hear it again ("phir se boliye", "kya bola", "hello").
 * Such replies are never taken as an answer (a "nahi" inside "kyu nahi judega" is not a "no"):
 * the call explains briefly and asks the same question again.
 */
import { latinText } from './normalize';

export type QuestionBack = 'cost' | 'counting' | 'why' | 'repeat';

const COST =
  /\b(paisa|paise|paisaa|pesa|paisa|charge|charges|kharcha|kharch|fees?|rupaye|rupay|rupee|rupees)\b.*\b(lag|lage|lagega|lagegi|lagenge|lagta|lagti|katega|kategi|katenge|kat|dena|dene|padega|padenge)\w*|\b(kitna|kitne|kitana|kitane)\s+(paisa|paise|rupaye|charge|kharcha)\b|\b(free|muft|muqt|mufat)\b.*\b(hai|he|kya)\b|\bkya\s+(free|muft)\b/;
const COUNTING =
  /\b(ginti|ginati|gintee|ginta|ginega|ginegi|ginenge|gina|count|counting|judega|judegi|judenge|jurega|juregi|jurenge|jodega|jodenge|jodoge)\b/;
// "matlab" is also a filler ("matlab chhe din"): it is a question only on its own ("matlab?", "kya matlab", "iska matlab kya hai").
const WHY = /\b(kyu|kyun|kyon|kyo|kyoon|kyunn|why)\b|^(kya\s+|iska\s+|is\s+ka\s+|iska\s+kya\s+)?(matlab|matalab|matlb|meaning)(\s+(kya|kya\s+hai|kya\s+hua|samjhao|samjhaiye|samjhaie))?$/;
const REPEAT =
  /\b(phir|fir|dobara|dubara|dubaara|dobaara|repeat|again)\s*(se)?\s*(bol|bata|sun|kah|kah|puchh|poochh|puch|pooch|samjha)\w*|\bkya\s+(bola|boli|bole|kaha|kahaa|kaha|bol\s+rah\w*|puchha|pucha|poochha)\b|\b(sunai|samajh|samjh|samjha|samjhi)\s+(nahi|nahin|nai|na)\b/;
const BARE_REPEAT =
  /^(kya|kyaa|haan?\s+(ji\s+)?(bolo|boliye|bolie|kahiye|kahie|batao|bataiye|bataie)|han\s+(ji\s+)?(bolo|boliye|bolie|kahiye|kahie)|ji\s+(bolo|boliye|bolie|kahiye|kahie)|bolo|boliye|bolie|kahiye|kahie|hello|helo|halo|hallo|haloo|hello\s+hello|helo\s+helo|kaun|ji\s+kya|phir\s+se|fir\s+se|dobara|dubara|dobaara|ek\s+baar\s+aur|phir\s+se\s+bolo)$/;

export function detectQuestionBack(text: string): QuestionBack | null {
  const t = latinText(String(text ?? '')).replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  if (COST.test(t)) return 'cost';
  if (COUNTING.test(t)) return 'counting';
  if (WHY.test(t)) return 'why';
  if (BARE_REPEAT.test(t) || REPEAT.test(t)) return 'repeat';
  return null;
}
