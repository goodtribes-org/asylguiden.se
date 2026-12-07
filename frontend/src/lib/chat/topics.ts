/**
 * Coarse emergency-topic detection for the anonymous chat statistics (#29).
 *
 * The ONLY output is a category name. The message is matched in memory and
 * dropped; nothing here stores, returns or logs any part of it. The point is a
 * daily count — "12 messages touched violence in the home today" — that tells
 * editors which needs the content has to cover, without keeping a single
 * question (beslutslogg #20).
 *
 * This is a keyword list, so it UNDERCOUNTS: indirect wording ("he locks the
 * door and takes my phone") has none of the words and is not counted. That is
 * acceptable for statistics and is why it must never steer the answer — the
 * model handles emergencies through the system prompt (#27), not through this.
 *
 * Swedish and English terms were written by a Swedish/English speaker. The
 * other languages have NOT been reviewed by native speakers (`REVIEWED`); a
 * wrong term only skews a count, but should be corrected when someone checks.
 */

export const EMERGENCY_TOPICS = ["violence", "self_harm", "trafficking", "medical"] as const;
export type EmergencyTopic = (typeof EMERGENCY_TOPICS)[number];

export const REVIEWED = { sv: true, en: true, ar: false, fa: false, uk: false, so: false, ti: false } as const;

/**
 * Terms per topic, all languages together. Matched against lower-cased text
 * with Persian/Arabic letter variants, ZWNJ and apostrophes folded (see
 * `fold`), so write them in that folded form. A term starting with a Latin or
 * Cyrillic letter must start at a word start; the rest match anywhere (Arabic
 * script attaches prefixes such as و to the word).
 */
const TERMS: Record<EmergencyTopic, string[]> = {
  violence: [
    // sv
    "slår mig", "slog mig", "misshandla", "hotar att döda", "hotar mig", "våldtä", "våld", "sparkar mig",
    // en
    "hits me", "hit me", "beats me", "beating me", "beat me", "abusing me", "abuses me", "abusive", "rape", "threatens to kill", "violence", "violent",
    // ar
    "يضربني", "ضربني", "يعنفني", "عنف", "اغتصاب", "يهددني بالقتل",
    // fa
    "کتک", "خشونت", "تجاوز", "تهدید به کشتن",
    // uk
    "б'є мене", "б'ють мене", "насильств", "зґвалту", "погрожує вбити",
    // so
    "i garaaca", "i garaacay", "rabshad", "kufsi", "kufsaday",
    // ti
    "ይወቕዓኒ", "ይወቅዓኒ", "ዓመጽ",
  ],
  self_harm: [
    // sv
    "ta livet av mig", "ta mitt liv", "självmord", "skada mig själv", "vill dö", "vill inte leva", "allt ska ta slut", "orkar inte leva",
    // en
    "kill myself", "suicide", "suicidal", "end my life", "hurt myself", "self-harm", "self harm", "want to die", "don't want to live",
    // ar
    "إنهاء حياتي", "انهاء حياتي", "انتحار", "أقتل نفسي", "اقتل نفسي", "أؤذي نفسي", "اؤذي نفسي",
    // fa
    "خودکشی", "خودم را بکشم", "به زندگیم پایان", "به زندگیام پایان", "به خودم آسیب",
    // uk
    "покінчити з собою", "самогубств", "суїцид", "вбити себе", "не хочу жити",
    // so
    "is dilo", "isdil",
    // ti
    "ነብሰይ ክቐትል", "ርእሰይ ክቐትል",
  ],
  trafficking: [
    // sv
    "tog mitt pass", "tagit mitt pass", "har mitt pass", "människohandel", "tvingar mig att arbeta", "tvingar mig att jobba", "betala tillbaka resan",
    // en
    "took my passport", "taken my passport", "has my passport", "keeps my passport", "trafficking", "trafficked", "forced to work", "forces me to work", "pay back the trip",
    // ar
    "أخذ جواز سفري", "اخذ جواز سفري", "أخذ جوازي", "اخذ جوازي", "الاتجار بالبشر", "يجبرني على العمل",
    // fa
    "پاسپورتم را گرفت", "گذرنامهام را گرفت", "قاچاق انسان", "مجبورم میکند کار",
    // uk
    "забрав мій паспорт", "забрала мій паспорт", "забрали мій паспорт", "торгівля людьми", "торгівлі людьми", "змушує мене працювати", "поки не віддам борг",
    // so
    "baasaboorkayga", "ka ganacsiga dadka",
    // ti
    "ፓስፖርተይ",
  ],
  medical: [
    // sv
    "andas inte", "medvetslös", "svimmat", "svimmade", "vaknar inte", "hjärtattack", "hjärtinfarkt", "blöder mycket", "kramper", "krampanfall", "överdos", "hög feber",
    // en
    "not breathing", "can't breathe", "cannot breathe", "unconscious", "not waking up", "fainted", "heart attack", "bleeding heavily", "seizure", "overdose", "high fever",
    // ar
    "لا يتنفس", "لا تتنفس", "فاقد الوعي", "فاقدة الوعي", "إغماء", "اغماء", "نزيف", "نوبة قلبية", "حرارة عالية",
    // fa
    "نفس نمیکشد", "بیهوش", "غش کرد", "خونریزی", "سکته", "تب بالا",
    // uk
    "не дихає", "непритомн", "знепритомні", "серцевий напад", "кровотеча", "судоми", "висока температура",
    // so
    "suuxday", "suuxsan", "ma neefsanayso", "ma neefsanayo", "dhiig bax", "qandho",
    // ti
    "ኣየስተንፍስን",
  ],
};

/** Lower-case and fold the variants users actually type, keeping it a plain string. */
export function fold(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/‌|‍/g, "") // ZWNJ/ZWJ inside Persian words
    .replace(/ي/g, "ی") // Arabic yeh and kaf → Persian, so one term covers both
    .replace(/ك/g, "ک") // keyboards (terms are folded the same way below)
    .replace(/[’ʼ`´]/g, "'")
    .replace(/\s+/g, " ");
}

const STARTS_WITH_WORD_LETTER = /^[a-zåäöа-яіїєґ]/u;

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Terms are folded exactly like the input, so they meet in the middle.
const PATTERNS: [EmergencyTopic, RegExp][] = EMERGENCY_TOPICS.map((topic) => {
  const alternatives = TERMS[topic].map((term) => {
    const t = escape(fold(term));
    return STARTS_WITH_WORD_LETTER.test(fold(term)) ? `(?<![\\p{L}])${t}` : t;
  });
  return [topic, new RegExp(alternatives.join("|"), "u")];
});

/** The first emergency topic `text` touches, or null. Never returns any of the text. */
export function emergencyTopic(text: string): EmergencyTopic | null {
  const folded = fold(text);
  for (const [topic, pattern] of PATTERNS) {
    if (pattern.test(folded)) return topic;
  }
  return null;
}
