/**
 * Every line Hajri Call speaks (spec §6), in one place so the script can be edited.
 *
 *  - `text`: romanised Hindi; the §6 keys are VERBATIM from the spec.
 *  - `deva`: Devanagari, used for TTS (hi-IN voices read it far better); numbers become words.
 *  - `en`:   short English caption for the UI and the demo video.
 *
 * A key may carry a variant suffix after a dot ('week_days.short'): the variant has its own wording
 * but the returned PromptOut.key is the base key, so the UI and tests can identify the step.
 */
import type { PromptOut } from '@/contracts';
import { devaNumberWord } from './parse/numbers';

export interface PromptDef {
  text: string;
  deva: string;
  en: string;
}

export const PROMPTS: Record<string, PromptDef> = {
  // ───────── §6, verbatim ─────────
  consent: {
    text: 'Namaste. Yeh Hajri Call hai. Hum aapke kaam ke din likhenge taaki aapka labour card ban sake. Aapki awaaz record hogi. Kya aap shuru karna chahte hain? Haan ya na boliye.',
    deva: 'नमस्ते। यह हाजरी कॉल है। हम आपके काम के दिन लिखेंगे ताकि आपका लेबर कार्ड बन सके। आपकी आवाज़ रिकॉर्ड होगी। क्या आप शुरू करना चाहते हैं? हाँ या ना बोलिए।',
    en: 'Hello. This is Hajri Call. We will record your work days so you can get a labour card. Your voice will be recorded. Do you want to start? Say yes or no.',
  },
  ask_name: { text: 'Aapka poora naam kya hai?', deva: 'आपका पूरा नाम क्या है?', en: 'What is your full name?' },
  ask_father: { text: 'Aapke pita ji ka naam?', deva: 'आपके पिता जी का नाम?', en: "Your father's name?" },
  ask_age: { text: 'Aapki umar kitni hai?', deva: 'आपकी उमर कितनी है?', en: 'How old are you?' },
  ask_village: { text: 'Aapka gaon aur zila kaunsa hai?', deva: 'आपका गाँव और ज़िला कौनसा है?', en: 'Which is your village and district?' },
  ask_state: { text: 'Aap abhi kis rajya mein kaam kar rahe hain?', deva: 'आप अभी किस राज्य में काम कर रहे हैं?', en: 'Which state are you working in now?' },
  ask_slot: {
    text: 'Hum hafte mein ek baar call karenge. Kaunsa din aur kitne baje theek rahega?',
    deva: 'हम हफ़्ते में एक बार कॉल करेंगे। कौनसा दिन और कितने बजे ठीक रहेगा?',
    en: 'We will call once a week. Which day and what time suits you?',
  },
  week_days: {
    text: '{name} ji, namaste. Is hafte aapne kitne din kaam kiya?',
    deva: '{name} जी, नमस्ते। इस हफ़्ते आपने कितने दिन काम किया?',
    en: '{name} ji, hello. How many days did you work this week?',
  },
  week_site: { text: 'Kaunsi site par kaam kiya? Jagah ka naam boliye.', deva: 'कौनसी साइट पर काम किया? जगह का नाम बोलिए।', en: 'Which site did you work at? Say the place name.' },
  week_contractor: { text: 'Thekedar ka naam kya hai?', deva: 'ठेकेदार का नाम क्या है?', en: "What is the contractor's name?" },
  week_more_sites: { text: 'Kya kisi aur site par bhi kaam kiya?', deva: 'क्या किसी और साइट पर भी काम किया?', en: 'Did you also work at another site?' },
  week_is_construction: {
    text: 'Kya yeh nirmaan ka kaam tha? Jaise building, sadak, pul, nahar, kuan ya pipeline banana, marammat ya todna.',
    deva: 'क्या यह निर्माण का काम था? जैसे बिल्डिंग, सड़क, पुल, नहर, कुआँ या पाइपलाइन बनाना, मरम्मत या तोड़ना।',
    en: 'Was this construction work? Like building, road, bridge, canal, well or pipeline work, repairs or demolition.',
  },
  week_work_type: {
    text: 'Site par kya kaam chala? Slab, chunai, plaster, painting, tiles, sariya, ya mitti?',
    deva: 'साइट पर क्या काम चला? स्लैब, चुनाई, प्लास्टर, पेंटिंग, टाइल्स, सरिया, या मिट्टी?',
    en: 'What work was done at the site? Slab, brickwork, plaster, painting, tiles, steel or earthwork?',
  },
  readback: {
    text: 'Is hafte: {days} din, {site}, {contractor} thekedar, {work_type} ka kaam. Sahi hai? Haan ya na.',
    deva: 'इस हफ़्ते: {days} दिन, {site}, {contractor} ठेकेदार, {work_type} का काम। सही है? हाँ या ना।',
    en: 'This week: {days} days, {site}, contractor {contractor}, {work_type} work. Correct? Yes or no.',
  },
  which_wrong: { text: 'Kya galat hai? Din, site, ya thekedar?', deva: 'क्या गलत है? दिन, साइट, या ठेकेदार?', en: 'What is wrong? Days, site or contractor?' },
  progress: {
    text: 'Pichhle 12 mahine mein aapke {total} din darj hain. {remaining} din aur chahiye.',
    deva: 'पिछले बारह महीने में आपके {total} दिन दर्ज हैं। {remaining} दिन और चाहिए।',
    en: 'In the last 12 months you have {total} days recorded. {remaining} more days needed.',
  },
  eligible: { text: 'Badhai ho! Aapke 90 din poore ho gaye.', deva: 'बधाई हो! आपके नब्बे दिन पूरे हो गए।', en: 'Congratulations! You have completed 90 days.' },
  code_read: {
    text: 'Aapka code hai: {code_spelled}. Dobara: {code_spelled}. Apne nazdeeki CSC ya cyber cafe par yeh code dikhayein.',
    deva: 'आपका कोड है: {code_spelled}। दोबारा: {code_spelled}। अपने नज़दीकी सी एस सी या साइबर कैफ़े पर यह कोड दिखाएँ।',
    en: 'Your code is: {code_spelled}. Again: {code_spelled}. Show this code at your nearest CSC or cyber cafe.',
  },
  repeat_simpler: { text: 'Maaf kijiye, samajh nahi aaya. Sirf number boliye, jaise paanch.', deva: 'माफ़ कीजिए, समझ नहीं आया। सिर्फ़ नंबर बोलिए, जैसे पाँच।', en: "Sorry, I didn't understand. Just say a number, like five." },
  keypad_fallback: { text: 'Button dabakar din ki ginti bataiye.', deva: 'बटन दबाकर दिन की गिनती बताइए।', en: 'Press a key to give the number of days.' },
  exact_number: { text: 'Theek-theek kitne din? Ek number boliye.', deva: 'ठीक-ठीक कितने दिन? एक नंबर बोलिए।', en: 'Exactly how many days? Say one number.' },
  too_many_days: { text: 'Ek hafte mein 7 se zyada din nahi ho sakte. Dobara boliye.', deva: 'एक हफ़्ते में सात से ज़्यादा दिन नहीं हो सकते। दोबारा बोलिए।', en: 'A week cannot have more than 7 days. Please say again.' },
  sites_mismatch: { text: 'Site ke din kul din se nahi mil rahe. Dobara bataiye.', deva: 'साइट के दिन कुल दिन से नहीं मिल रहे। दोबारा बताइए।', en: "The site days don't add up to the total. Please tell again." },
  someone_else: { text: 'Kya {name} ji se baat ho sakti hai?', deva: 'क्या {name} जी से बात हो सकती है?', en: 'Can I speak to {name} ji?' },
  off_topic: { text: 'Main sirf aapke kaam ka hisaab rakhti hoon. {repeat_question}', deva: 'मैं सिर्फ़ आपके काम का हिसाब रखती हूँ। {repeat_question}', en: 'I only keep track of your work. {repeat_question}' },
  faq_labour_card: {
    text: 'Labour card se aapko durghatna bima, bachchon ki padhai ki madad, aur pension jaise laabh milte hain.',
    deva: 'लेबर कार्ड से आपको दुर्घटना बीमा, बच्चों की पढ़ाई की मदद, और पेंशन जैसे लाभ मिलते हैं।',
    en: "A labour card gives you accident insurance, help with children's education, pension and other benefits.",
  },
  human_help: { text: 'Zyada jaankari ke liye apne rajya ke shram vibhag helpline par call karein.', deva: 'ज़्यादा जानकारी के लिए अपने राज्य के श्रम विभाग हेल्पलाइन पर कॉल करें।', en: "For more information, call your state labour department's helpline." },
  goodbye: { text: 'Dhanyavaad {name} ji. Agle hafte phir baat karenge.', deva: 'धन्यवाद {name} जी। अगले हफ़्ते फिर बात करेंगे।', en: "Thank you {name} ji. We'll talk again next week." },

  // ───────── extra lines the flows need ─────────
  'week_days.short': { text: 'Is hafte aapne kitne din kaam kiya?', deva: 'इस हफ़्ते आपने कितने दिन काम किया?', en: 'How many days did you work this week?' },
  'week_days.fix': { text: 'Kul kitne din kaam kiya? Sirf number boliye.', deva: 'कुल कितने दिन काम किया? सिर्फ़ नंबर बोलिए।', en: 'How many days in total? Just say a number.' },
  confirm_site: { text: '{site}, {contractor} thekedar, wahi pichhle hafte wali?', deva: '{site}, {contractor} ठेकेदार, वही पिछले हफ़्ते वाली?', en: '{site}, contractor {contractor}, the same one as last week?' },
  'confirm_site.only': { text: '{site}, wahi pichhle hafte wali?', deva: '{site}, वही पिछले हफ़्ते वाली?', en: '{site}, the same one as last week?' },
  'confirm_site.district': { text: 'Kya aap {site} ki baat kar rahe hain, {contractor} thekedar wali?', deva: 'क्या आप {site} की बात कर रहे हैं, {contractor} ठेकेदार वाली?', en: 'Do you mean {site}, the one with contractor {contractor}?' },
  'confirm_site.district_only': { text: 'Kya aap {site} ki baat kar rahe hain?', deva: 'क्या आप {site} की बात कर रहे हैं?', en: 'Do you mean {site}?' },
  site_days: { text: '{site} par kitne din kaam kiya?', deva: '{site} पर कितने दिन काम किया?', en: 'How many days did you work at {site}?' },
  'week_site.next': { text: 'Doosri site ka naam boliye.', deva: 'दूसरी साइट का नाम बोलिए।', en: 'Say the name of the other site.' },
  'week_site.again': { text: 'Site ka naam phir se boliye. Jaise mohalla ya sadak ka naam.', deva: 'साइट का नाम फिर से बोलिए। जैसे मोहल्ला या सड़क का नाम।', en: 'Please say the site name again, like the area or road name.' },
  ask_munshi: { text: 'Munshi ya supervisor ka naam?', deva: 'मुंशी या सुपरवाइज़र का नाम?', en: 'Name of the munshi or supervisor?' },
  about_site: { text: '{site} ke liye:', deva: '{site} के लिए:', en: 'For {site}:' },
  zero_days: {
    text: 'Koi baat nahi, himmat rakhiye. Humne is hafte 0 din likh liye hain. Isse koi nuksaan nahi hai.',
    deva: 'कोई बात नहीं, हिम्मत रखिए। हमने इस हफ़्ते शून्य दिन लिख लिए हैं। इससे कोई नुकसान नहीं है।',
    en: "No problem, keep going. We've recorded 0 days this week. There is no penalty.",
  },
  non_construction: {
    text: 'Yeh kaam 90 din ki ginti mein nahi judega, kyunki labour card mein sirf nirmaan ka kaam ginta hai: building, sadak, pul, nahar, pipeline, marammat bhi. Phir bhi hum ise likh rahe hain.',
    deva: 'यह काम नब्बे दिन की गिनती में नहीं जुड़ेगा, क्योंकि लेबर कार्ड में सिर्फ़ निर्माण का काम गिना जाता है: बिल्डिंग, सड़क, पुल, नहर, पाइपलाइन, मरम्मत भी। फिर भी हम इसे लिख रहे हैं।',
    en: "This work won't count toward the 90 days, because a labour card counts only construction work: buildings, roads, bridges, canals, pipelines, repairs too. We are still recording it.",
  },
  saved: { text: 'Aapka hafta darj ho gaya.', deva: 'आपका हफ़्ता दर्ज हो गया।', en: 'Your week has been saved.' },
  'progress.done': { text: 'Pichhle 12 mahine mein aapke {total} din darj hain.', deva: 'पिछले बारह महीने में आपके {total} दिन दर्ज हैं।', en: 'In the last 12 months you have {total} days recorded.' },
  eligible_summary: {
    text: 'Aapke {sites} site, {contractors} thekedar, aur kul {total} din darj hain.',
    deva: 'आपके {sites} साइट, {contractors} ठेकेदार, और कुल {total} दिन दर्ज हैं।',
    en: 'You have {sites} sites, {contractors} contractors and {total} days in total.',
  },
  eligible_confirm: { text: 'Kya yeh sab sahi hai?', deva: 'क्या यह सब सही है?', en: 'Is all of this correct?' },
  contractor_phone_ask: {
    text: "{contractor} thekedar ya munshi ka phone number pata hai? Number boliye, ya 'nahi' boliye.",
    deva: '{contractor} ठेकेदार या मुंशी का फ़ोन नंबर पता है? नंबर बोलिए, या "नहीं" बोलिए।',
    en: 'Do you know the phone number of contractor {contractor} or the munshi? Say the number, or say "no".',
  },
  contractor_phone_confirm: { text: 'Number hai: {number}. Sahi hai? Haan ya na.', deva: 'नंबर है: {number}। सही है? हाँ या ना।', en: 'The number is {number}. Is that right? Yes or no.' },
  contractor_phone_retry: {
    text: "Poora das ank ka number boliye, ya 'nahi' boliye.",
    deva: 'पूरा दस अंक का नंबर बोलिए, या "नहीं" बोलिए।',
    en: 'Say the full 10-digit number, or say "no".',
  },
  contractor_phone_saved: { text: 'Theek hai, number likh liya.', deva: 'ठीक है, नंबर लिख लिया।', en: 'OK, the number is noted.' },
  contractor_phone_skip: { text: 'Koi baat nahi.', deva: 'कोई बात नहीं।', en: 'No problem.' },
  contractor_phone_later: { text: 'Koi baat nahi, baad mein bata dijiyega.', deva: 'कोई बात नहीं, बाद में बता दीजिएगा।', en: 'No problem, you can tell us later.' },
  confirm_alias_site: {
    text: 'Kya yeh {contractor} thekedar ki {site} hai?',
    deva: 'क्या यह {contractor} ठेकेदार की {site} है?',
    en: 'Is this contractor {contractor}’s {site}?',
  },
  review_done: {
    text: 'Namaste {name} ji. Sahayak ne aapka record jaanch kar theek kar diya hai.',
    deva: 'नमस्ते {name} जी। सहायक ने आपका रिकॉर्ड जाँच कर ठीक कर दिया है।',
    en: 'Hello {name} ji. A helper has checked your record and corrected it.',
  },
  eligible_which: {
    text: 'Kya is hafte ki jaankari mein galti hai? Haan ya na.',
    deva: 'क्या इस हफ़्ते की जानकारी में गलती है? हाँ या ना।',
    en: "Is the mistake in this week's details? Yes or no.",
  },
  earlier_weeks_review: {
    text: 'Purane hafte phone par badle nahi ja sakte. Humne aapka record sahayak ki jaanch ke liye bhej diya hai. Jaanch ke baad aapka praman patra banega.',
    deva: 'पुराने हफ़्ते फ़ोन पर बदले नहीं जा सकते। हमने आपका रिकॉर्ड सहायक की जाँच के लिए भेज दिया है। जाँच के बाद आपका प्रमाण पत्र बनेगा।',
    en: "Older weeks can't be changed by phone. We've sent your record to a helper for review. Your certificate will be made after the review.",
  },
  eligible_not_confirmed: {
    text: 'Theek hai. Abhi praman patra nahi banate. Agli call par galti theek kar sakte hain.',
    deva: 'ठीक है। अभी प्रमाण पत्र नहीं बनाते। अगली कॉल पर गलती ठीक कर सकते हैं।',
    en: "OK. We won't make the certificate now. You can correct mistakes on the next call.",
  },
  declaration_failed: {
    text: 'Praman patra abhi nahi ban paaya. Kripya apne sahayak se sampark karein.',
    deva: 'प्रमाण पत्र अभी नहीं बन पाया। कृपया अपने सहायक से संपर्क करें।',
    en: "The certificate couldn't be made right now. Please contact your helper.",
  },
  try_later: {
    text: 'Maaf kijiye, abhi theek se darj nahi ho paaya. Kuch bhi save nahi hua. Baad mein missed call dijiye, hum phir poochhenge.',
    deva: 'माफ़ कीजिए, अभी ठीक से दर्ज नहीं हो पाया। कुछ भी सेव नहीं हुआ। बाद में मिस्ड कॉल दीजिए, हम फिर पूछेंगे।',
    en: "Sorry, we couldn't record it correctly. Nothing was saved. Give us a missed call later and we'll ask again.",
  },
  silence: { text: 'Kya aap sun rahe hain? Awaaz nahi aayi.', deva: 'क्या आप सुन रहे हैं? आवाज़ नहीं आई।', en: "Are you there? I couldn't hear you." },
  silence_end: {
    text: 'Awaaz nahi aa rahi. Hum kal isi samay phir call karenge. Dhanyavaad.',
    deva: 'आवाज़ नहीं आ रही। हम कल इसी समय फिर कॉल करेंगे। धन्यवाद।',
    en: "We can't hear you. We'll call again tomorrow at this time. Thank you.",
  },
  'silence_end.onboarding': {
    text: 'Awaaz nahi aa rahi. Jab chahein phir missed call dijiye. Dhanyavaad.',
    deva: 'आवाज़ नहीं आ रही। जब चाहें फिर मिस्ड कॉल दीजिए। धन्यवाद।',
    en: "We can't hear you. Give a missed call again whenever you like. Thank you.",
  },
  explain_counting: {
    text: 'Labour card ke niyam mein sirf nirmaan ka kaam ginta hai: building, sadak, pul, nahar, pipeline, marammat bhi. Aapke din phir bhi likhe ja rahe hain.',
    deva: 'लेबर कार्ड के नियम में सिर्फ़ निर्माण का काम गिना जाता है: बिल्डिंग, सड़क, पुल, नहर, पाइपलाइन, मरम्मत भी। आपके दिन फिर भी लिखे जा रहे हैं।',
    en: 'Under the labour card rules only construction work counts: buildings, roads, bridges, canals, pipelines, repairs too. Your days are still being recorded.',
  },
  explain_why: {
    text: 'Labour card ke liye 90 din ka nirmaan kaam dikhana hota hai. Isliye hum har hafte aapke din, site aur thekedar likhte hain.',
    deva: 'लेबर कार्ड के लिए नब्बे दिन का निर्माण काम दिखाना होता है। इसलिए हम हर हफ़्ते आपके दिन, साइट और ठेकेदार लिखते हैं।',
    en: 'A labour card needs proof of 90 days of construction work. That is why we note your days, site and contractor every week.',
  },
  'explain_why.contractor_phone': {
    text: 'Thekedar ka number hone par hum unse aapke din pakke karwa sakte hain. Number dena zaroori nahi hai.',
    deva: 'ठेकेदार का नंबर होने पर हम उनसे आपके दिन पक्के करवा सकते हैं। नंबर देना ज़रूरी नहीं है।',
    en: "With the contractor's number we can get your days confirmed by them. Giving it is optional.",
  },
  faq_cost: { text: 'Yeh call bilkul muft hai, aapka koi paisa nahi katega.', deva: 'यह कॉल बिल्कुल मुफ़्त है, आपका कोई पैसा नहीं कटेगा।', en: 'This call is completely free; no money is deducted.' },
  repeat_ok: { text: 'Ji, phir se sunaati hoon.', deva: 'जी, फिर से सुनाती हूँ।', en: "Sure, I'll say it again." },
  restart_week: { text: 'Koi baat nahi, shuru se poochhti hoon.', deva: 'कोई बात नहीं, शुरू से पूछती हूँ।', en: "No problem, I'll ask from the start." },
  not_understood: { text: 'Maaf kijiye, samajh nahi aaya.', deva: 'माफ़ कीजिए, समझ नहीं आया।', en: "Sorry, I didn't understand." },
  'not_understood.yesno': { text: 'Maaf kijiye, samajh nahi aaya. Haan ya na boliye.', deva: 'माफ़ कीजिए, समझ नहीं आया। हाँ या ना बोलिए।', en: "Sorry, I didn't understand. Say yes or no." },
  button_fallback: { text: 'Neeche button dabakar din ki ginti bataiye.', deva: 'नीचे बटन दबाकर दिन की गिनती बताइए।', en: 'Tap a button below to give the number of days.' },
  'button_fallback.yesno': { text: 'Neeche Haan ya Na button dabaiye.', deva: 'नीचे हाँ या ना बटन दबाइए।', en: 'Tap the Yes or No button below.' },
  'keypad_fallback.yesno': { text: 'Haan ke liye 1, na ke liye 2 dabaiye.', deva: 'हाँ के लिए एक, ना के लिए दो दबाइए।', en: 'Press 1 for yes, 2 for no.' },
  'button_fallback.choice': { text: 'Neeche diye button mein se chuniye.', deva: 'नीचे दिए बटन में से चुनिए।', en: 'Choose one of the buttons below.' },
  under_18: { text: 'Maaf kijiye, yeh seva 18 saal se upar ke liye hai.', deva: 'माफ़ कीजिए, यह सेवा अठारह साल से ऊपर के लिए है।', en: 'Sorry, this service is for people above 18.' },
  over_60: {
    text: 'Maaf kijiye, shram board sirf 60 saal tak ke logon ka panjikaran karta hai. Isliye hum abhi aapka record nahi bana rahe. Dhanyavaad.',
    deva: 'माफ़ कीजिए, श्रम बोर्ड सिर्फ़ साठ साल तक के लोगों का पंजीकरण करता है। इसलिए हम अभी आपका रिकॉर्ड नहीं बना रहे। धन्यवाद।',
    en: 'Sorry, the labour board registers people only up to 60. So we are not creating a record now. Thank you.',
  },
  phone_full: { text: 'Is number par pehle se 3 log jude hain.', deva: 'इस नंबर पर पहले से तीन लोग जुड़े हैं।', en: 'Three people are already registered on this number.' },
  phone_full_bye: { text: 'Kripya apne khud ke number se missed call dijiye. Dhanyavaad.', deva: 'कृपया अपने ख़ुद के नंबर से मिस्ड कॉल दीजिए। धन्यवाद।', en: 'Please give a missed call from your own number. Thank you.' },
  consent_declined: { text: 'Theek hai. Hum aapko call nahi karenge. Dhanyavaad.', deva: 'ठीक है। हम आपको कॉल नहीं करेंगे। धन्यवाद।', en: "OK. We won't call you. Thank you." },
  confirm_delete_1: {
    text: 'Kya aap Hajri Call band karke apna sara data hatwana chahte hain? Haan ya na.',
    deva: 'क्या आप हाजरी कॉल बंद करके अपना सारा डेटा हटवाना चाहते हैं? हाँ या ना।',
    en: 'Do you want to stop Hajri Call and delete all your data? Yes or no.',
  },
  confirm_delete_2: {
    text: 'Pakka? Aapka data aur darj din hamesha ke liye hat jayenge. Haan ya na.',
    deva: 'पक्का? आपका डेटा और दर्ज दिन हमेशा के लिए हट जाएँगे। हाँ या ना।',
    en: 'Are you sure? Your data and recorded days will be deleted forever. Yes or no.',
  },
  deleted_bye: { text: 'Aapka data hata diya gaya hai. Ab hum call nahi karenge. Dhanyavaad.', deva: 'आपका डेटा हटा दिया गया है। अब हम कॉल नहीं करेंगे। धन्यवाद।', en: 'Your data has been deleted. We will not call again. Thank you.' },
  'deleted_bye.onboarding': { text: 'Theek hai. Humne kuch bhi save nahi kiya. Ab hum call nahi karenge.', deva: 'ठीक है। हमने कुछ भी सेव नहीं किया। अब हम कॉल नहीं करेंगे।', en: "OK. We haven't saved anything. We won't call again." },
  delete_cancelled: { text: 'Theek hai, aapka record surakshit hai.', deva: 'ठीक है, आपका रिकॉर्ड सुरक्षित है।', en: 'OK, your record is safe.' },
  ask_better_time: { text: 'Unse kab baat ho sakti hai? Din aur samay boliye.', deva: 'उनसे कब बात हो सकती है? दिन और समय बोलिए।', en: 'When can we speak to them? Say a day and time.' },
  someone_else_bye: { text: 'Dhanyavaad. Hum {when} phir call karenge.', deva: 'धन्यवाद। हम {when} फिर कॉल करेंगे।', en: "Thank you. We'll call again {when_en}." },
  someone_else_handover: { text: 'Dhanyavaad. Kripya unhe phone dijiye.', deva: 'धन्यवाद। कृपया उन्हें फ़ोन दीजिए।', en: 'Thank you. Please hand them the phone.' },
  off_topic_end: { text: 'Abhi ke liye call yahin khatam karte hain. Dhanyavaad.', deva: 'अभी के लिए कॉल यहीं ख़त्म करते हैं। धन्यवाद।', en: "Let's end the call here for now. Thank you." },
  echo: { text: 'Theek hai: {value}.', deva: 'ठीक है: {value}।', en: 'Noted: {value}.' },
  repeat_age: { text: 'Umar saal mein boliye, jaise pachees.', deva: 'उमर साल में बोलिए, जैसे पच्चीस।', en: 'Say your age in years, like twenty-five.' },
  repeat_name: { text: 'Maaf kijiye, naam phir se boliye.', deva: 'माफ़ कीजिए, नाम फिर से बोलिए।', en: 'Sorry, please say the name again.' },
  repeat_state: { text: 'Rajya ka naam boliye, jaise Bihar.', deva: 'राज्य का नाम बोलिए, जैसे बिहार।', en: 'Say the name of the state, like Bihar.' },
  ask_current_site: {
    text: 'Abhi aap kis site par kaam kar rahe hain? Jagah ka naam boliye.',
    deva: 'अभी आप किस साइट पर काम कर रहे हैं? जगह का नाम बोलिए।',
    en: 'Which site are you working at now? Say the place name.',
  },
  onboard_readback: {
    text: 'Aapka naam {name}, pita ji {father}, umar {age} saal, {place}, {state}. Sahi hai? Haan ya na.',
    deva: 'आपका नाम {name}, पिता जी {father}, उमर {age} साल, {place}, {state}। सही है? हाँ या ना।',
    en: 'Your name {name}, father {father}, age {age}, {place}, {state}. Correct? Yes or no.',
  },
  onboard_close: {
    text: 'Har {day} {time} hum call karenge. 90 din poore hone par aapka praman patra taiyaar hoga.',
    deva: 'हर {day} {time} हम कॉल करेंगे। नब्बे दिन पूरे होने पर आपका प्रमाण पत्र तैयार होगा।',
    en: 'We will call every {day_en} at {time_en}. When you complete 90 days, your certificate will be ready.',
  },
  'try_later.onboarding': {
    text: 'Maaf kijiye, abhi theek se darj nahi ho paaya. Humne kuch bhi save nahi kiya. Baad mein phir missed call dijiye.',
    deva: 'माफ़ कीजिए, अभी ठीक से दर्ज नहीं हो पाया। हमने कुछ भी सेव नहीं किया। बाद में फिर मिस्ड कॉल दीजिए।',
    en: "Sorry, we couldn't record it correctly. Nothing was saved. Please give a missed call again later.",
  },

  // ───────── day 2: §4.5 merge on a new number ─────────
  ask_prior: { text: 'Kya aap pehle Hajri Call se jude the?', deva: 'क्या आप पहले हाजरी कॉल से जुड़े थे?', en: 'Were you registered with Hajri Call before?' },
  merge_last_site: {
    text: 'Aapne aakhri baar kaunsi site par, kaunse thekedar ke saath kaam kiya tha?',
    deva: 'आपने आख़िरी बार कौनसी साइट पर, कौनसे ठेकेदार के साथ काम किया था?',
    en: 'At which site, and with which contractor, did you last work?',
  },
  merge_linked: { text: 'Aapke purane {days} din is naye number par jud gaye.', deva: 'आपके पुराने {days} दिन इस नए नंबर पर जुड़ गए।', en: 'Your earlier {days} days are now linked to this new number.' },
  merge_pending: {
    text: 'Aapka purana record mil gaya. Agli call par ise pakka karenge. Tab tak naye hafte aap aaram se likhwa sakte hain.',
    deva: 'आपका पुराना रिकॉर्ड मिल गया। अगली कॉल पर इसे पक्का करेंगे। तब तक नए हफ़्ते आप आराम से लिखवा सकते हैं।',
    en: "We found your old record. We'll confirm it on the next call; until then you can log new weeks as usual.",
  },
  merge_not_found: { text: 'Purana record nahi mila. Koi baat nahi, naya record banate hain.', deva: 'पुराना रिकॉर्ड नहीं मिला। कोई बात नहीं, नया रिकॉर्ड बनाते हैं।', en: "We couldn't find an old record. No problem, let's make a new one." },
  merge_failed: { text: 'Abhi number nahi jud paaya. Kripya apne sahayak se sampark karein.', deva: 'अभी नंबर नहीं जुड़ पाया। कृपया अपने सहायक से संपर्क करें।', en: "The number couldn't be linked right now. Please contact your helper." },

  // ───────── day 2: §4.7 contractor batch call (names only, never days) ─────────
  contractor_batch: {
    text: 'Namaste {contractor} ji, Hajri Call se. Is hafte {site} par in logon ne kaam kiya: {names}. Kya sab sahi hai? Haan boliye, ya jiska naam galat ho woh boliye.',
    deva: 'नमस्ते {contractor} जी, हाजरी कॉल से। इस हफ़्ते {site} पर इन लोगों ने काम किया: {names}। क्या सब सही है? हाँ बोलिए, या जिसका नाम गलत हो वो बोलिए।',
    en: 'Hello {contractor} ji, this is Hajri Call. This week these people worked at {site}: {names}. Is that all correct? Say yes, or say the name that is wrong.',
  },
  'contractor_batch.prev': {
    text: 'Namaste {contractor} ji, Hajri Call se. Pichhle hafte {site} par in logon ne kaam kiya: {names}. Kya sab sahi hai? Haan boliye, ya jiska naam galat ho woh boliye.',
    deva: 'नमस्ते {contractor} जी, हाजरी कॉल से। पिछले हफ़्ते {site} पर इन लोगों ने काम किया: {names}। क्या सब सही है? हाँ बोलिए, या जिसका नाम गलत हो वो बोलिए।',
    en: 'Hello {contractor} ji, this is Hajri Call. Last week these people worked at {site}: {names}. Is that all correct? Say yes, or say the name that is wrong.',
  },
  'contractor_batch.next': {
    text: 'Agle naam: {names}. Kya sab sahi hai? Haan boliye, ya jiska naam galat ho woh boliye.',
    deva: 'अगले नाम: {names}। क्या सब सही है? हाँ बोलिए, या जिसका नाम गलत हो वो बोलिए।',
    en: 'Next names: {names}. Is that all correct? Say yes, or say the name that is wrong.',
  },
  contractor_which: { text: 'Kiska naam galat hai? Naam boliye.', deva: 'किसका नाम गलत है? नाम बोलिए।', en: 'Whose name is wrong? Say the name.' },
  contractor_explain: {
    text: 'Hum aapse din nahi poochte. Bas itna bataiye: kya yeh log aapki site par kaam karte the?',
    deva: 'हम आपसे दिन नहीं पूछते। बस इतना बताइए: क्या ये लोग आपकी साइट पर काम करते थे?',
    en: 'We never ask you about days. Just tell us: did these people work at your site?',
  },
  contractor_noted: { text: 'Theek hai, likh liya.', deva: 'ठीक है, लिख लिया।', en: 'OK, noted.' },
  contractor_bye: { text: 'Dhanyavaad {contractor} ji. Samay dene ke liye shukriya.', deva: 'धन्यवाद {contractor} जी। समय देने के लिए शुक्रिया।', en: 'Thank you {contractor} ji, for your time.' },
  contractor_sorry: { text: 'Maaf kijiye, aapko pareshaan kiya. Hum aapko dobara call nahi karenge.', deva: 'माफ़ कीजिए, आपको परेशान किया। हम आपको दोबारा कॉल नहीं करेंगे।', en: "Sorry to bother you. We won't call you again." },
  contractor_none: { text: 'Namaste {contractor} ji, Hajri Call se. Abhi confirm karne ke liye koi naam nahi hai. Dhanyavaad.', deva: 'नमस्ते {contractor} जी, हाजरी कॉल से। अभी कन्फ़र्म करने के लिए कोई नाम नहीं है। धन्यवाद।', en: 'Hello {contractor} ji, this is Hajri Call. There are no names to confirm right now. Thank you.' },
  'silence_end.contractor': { text: 'Awaaz nahi aa rahi. Dhanyavaad.', deva: 'आवाज़ नहीं आ रही। धन्यवाद।', en: "We can't hear you. Thank you." },

  // ───────── day 2: §4.7 worker consent for the contractor call (asked once) ─────────
  contractor_consent: { text: 'Kya hum {contractor} ji se aapke din confirm kar sakte hain?', deva: 'क्या हम {contractor} जी से आपके दिन कन्फ़र्म कर सकते हैं?', en: 'May we confirm your days with {contractor} ji?' },
  contractor_consent_yes: {
    text: 'Theek hai. Hum {contractor} ji ko sirf naam aur site batayenge, aapke din ya baatein nahi.',
    deva: 'ठीक है। हम {contractor} जी को सिर्फ़ नाम और साइट बताएँगे, आपके दिन या बातें नहीं।',
    en: 'OK. We will tell {contractor} ji only your name and site, never your days or what you said.',
  },
  contractor_consent_no: { text: 'Theek hai, hum unhe call nahi karenge. Isse koi nuksaan nahi hai.', deva: 'ठीक है, हम उन्हें कॉल नहीं करेंगे। इससे कोई नुकसान नहीं है।', en: "OK, we won't call them. There is no penalty." },

  // ───────── day 2: E34 code re-request ─────────
  no_code: { text: 'Abhi aapka koi code nahi bana hai. 90 din poore hone par code milega.', deva: 'अभी आपका कोई कोड नहीं बना है। नब्बे दिन पूरे होने पर कोड मिलेगा।', en: 'You have no code yet. You get a code when you complete 90 days.' },
  already_eligible: {
    text: 'Aapke 90 din pehle se poore hain ({total} din darj hain).',
    deva: 'आपके नब्बे दिन पहले से पूरे हैं ({total} दिन दर्ज हैं)।',
    en: 'You have already completed 90 days ({total} days recorded).',
  },
  'already_eligible.expired': {
    text: 'Aapke 90 din pehle se poore hain ({total} din darj hain). Aapka pichhla code ab band ho gaya hai.',
    deva: 'आपके नब्बे दिन पहले से पूरे हैं ({total} दिन दर्ज हैं)। आपका पिछला कोड अब बंद हो गया है।',
    en: 'You have already completed 90 days ({total} days recorded). Your previous code has expired.',
  },
  /** After-90 weekly call: a fresh code only on request (never read out on every call). */
  code_offer: { text: 'Kya aapko naya code chahiye? Haan ya na boliye.', deva: 'क्या आपको नया कोड चाहिए? हाँ या ना बोलिए।', en: 'Do you want a new code? Say yes or no.' },
  // ───────── E8/E25: too many unclear answers at one question ─────────
  unclear_end: {
    text: 'Maaf kijiye, abhi awaaz saaf nahi aa rahi. Hum kal phir call karenge. Dhanyavaad.',
    deva: 'माफ़ कीजिए, अभी आवाज़ साफ़ नहीं आ रही। हम कल फिर कॉल करेंगे। धन्यवाद।',
    en: "Sorry, we can't hear you clearly right now. We'll call again tomorrow. Thank you.",
  },
  'unclear_end.onboarding': {
    text: 'Maaf kijiye, abhi awaaz saaf nahi aa rahi. Kuch bhi save nahi hua. Jab chahein phir missed call dijiye. Dhanyavaad.',
    deva: 'माफ़ कीजिए, अभी आवाज़ साफ़ नहीं आ रही। कुछ भी सेव नहीं हुआ। जब चाहें फिर मिस्ड कॉल दीजिए। धन्यवाद।',
    en: "Sorry, we can't hear you clearly right now. Nothing was saved. Give a missed call again whenever you like. Thank you.",
  },
  /** Placeholder the engine replaces with code_read (or declaration_failed) after generateDeclaration runs. */
  code_pending: { text: '', deva: '', en: '' },
};

// ───────────────────────── spoken helpers ─────────────────────────

const LETTER_DEVA: Record<string, string> = {
  A: 'ए', B: 'बी', C: 'सी', D: 'डी', E: 'ई', F: 'एफ़', G: 'जी', H: 'एच', I: 'आई', J: 'जे', K: 'के', L: 'एल', M: 'एम',
  N: 'एन', O: 'ओ', P: 'पी', Q: 'क्यू', R: 'आर', S: 'एस', T: 'टी', U: 'यू', V: 'वी', W: 'डब्ल्यू', X: 'एक्स', Y: 'वाई', Z: 'ज़ेड',
};
const DIGIT_LATIN = ['shunya', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhah', 'saat', 'aath', 'nau'];

/** "HJ7K2P" → "H, J, 7, K, 2, P" (text) / "एच, जे, सात, के, दो, पी" (TTS). */
export function spellCode(code: string): { text: string; deva: string; en: string } {
  const chars = String(code).toUpperCase().replace(/[^A-Z0-9]/g, '').split('');
  return {
    text: chars.join(', '),
    deva: chars.map((c) => (/\d/.test(c) ? devaNumberWord(Number(c)) : LETTER_DEVA[c] ?? c)).join(', '),
    en: chars.join(' '),
  };
}

export const DAY_NAMES = {
  latin: ['Ravivar', 'Somvar', 'Mangalvar', 'Budhvar', 'Guruvar', 'Shukravar', 'Shanivar'],
  deva: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
};

/** '19:00' → "shaam 7 baje" / "शाम सात बजे" / "7 PM". */
export function spokenTime(hhmm: string): { text: string; deva: string; en: string } {
  const [hS, mS] = String(hhmm || '19:00').split(':');
  const h = Math.max(0, Math.min(23, Number(hS) || 0));
  const m = Math.max(0, Math.min(59, Number(mS) || 0));
  const part = h < 4 ? ['raat', 'रात'] : h < 12 ? ['subah', 'सुबह'] : h < 16 ? ['dopahar', 'दोपहर'] : h < 20 ? ['shaam', 'शाम'] : ['raat', 'रात'];
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const minText = m === 0 ? '' : m === 30 ? ' saadhe' : ` ${m}`;
  const text = m === 30 ? `${part[0]} saadhe ${h12} baje` : `${part[0]} ${h12}${minText} baje`;
  const deva = m === 30 ? `${part[1]} साढ़े ${devaNumberWord(h12)} बजे` : `${part[1]} ${devaNumberWord(h12)}${m ? ' ' + devaNumberWord(m) : ''} बजे`;
  const en = `${h12}${m ? ':' + String(m).padStart(2, '0') : ''} ${h < 12 ? 'AM' : 'PM'}`;
  return { text, deva, en };
}

export function digitWord(n: number): string {
  return DIGIT_LATIN[n] ?? String(n);
}

// ───────────────────────── prompt() ─────────────────────────

type Vars = Record<string, string | number>;

function fill(tpl: string, vars: Vars, numbersAsWords: boolean): string {
  return tpl
    .replace(/\{(\w+)\}/g, (_, k: string) => {
      const v = vars[k];
      if (v === undefined || v === null) return '';
      if (typeof v === 'number' && numbersAsWords) return devaNumberWord(v);
      return String(v);
    })
    .replace(/\s+([.,?!।])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Build a spoken line. `vars` fill {placeholders} in all three versions (numbers become Devanagari
 * words in `deva`). `devaVars` / `enVars` override individual values for those versions
 * (e.g. a Devanagari site name for TTS). A `code` var auto-fills {code_spelled}.
 */
export function prompt(key: string, vars: Vars = {}, devaVars: Vars = {}, enVars: Vars = {}): PromptOut {
  const def = PROMPTS[key];
  const outKey = key.split('.')[0];
  if (!def) return { key: outKey, text: key };
  const v: Vars = { ...vars };
  const dv: Vars = { ...vars, ...devaVars };
  const ev: Vars = { ...vars, ...enVars };
  if (vars.code !== undefined && vars.code_spelled === undefined) {
    const sp = spellCode(String(vars.code));
    v.code_spelled = sp.text;
    dv.code_spelled = sp.deva;
    ev.code_spelled = sp.en;
  }
  return { key: outKey, text: fill(def.text, v, false), deva: fill(def.deva, dv, true), en: fill(def.en, ev, false) };
}

/** Custom line (built from parts) that still carries a prompt key. */
export function customPrompt(key: string, text: string, deva: string, en: string): PromptOut {
  return { key, text, deva, en };
}
