// Owner, 21 Dec 2026: the fixed "thanks for the like/comment" goes out in the fan's language, not always English.
// Language comes from what he typed in this chat (his last messages); English by default and for the English (USA) list.
const THANKS = {
  en: { like: "thanks for the like", comment: "thanks for the comment" },
  sr: { like: "hvala na lajku", comment: "hvala na komentaru" },
  sc: { like: "хвала на лајку", comment: "хвала на коментару" },
  de: { like: "danke für das like", comment: "danke für den kommentar" },
  es: { like: "gracias por el like", comment: "gracias por el comentario" },
  it: { like: "grazie per il like", comment: "grazie per il commento" },
  fr: { like: "merci pour le like", comment: "merci pour le commentaire" },
  pt: { like: "obrigada pelo like", comment: "obrigada pelo comentário" },
  ro: { like: "mulțumesc pentru like", comment: "mulțumesc pentru comentariu" },
};
const WORDS = {
  sr: /\b(ja|ti|je|sam|si|nisam|nije|da|ne|sta|šta|kako|zasto|zašto|ovo|ovde|hvala|molim|volim|lepa|lepo|dobro|jesi|nema|mogu|hoću|hocu|bebo|pozdrav|dobar|dan|veče|vece|ljubav|mala|draga|ima|imam|kad|kada|gde|gdje|što|sto|također|mi|me|te|se|su|smo|ali|ili|samo|vidi|vidim|slika|slike)\b/g,
  de: /\b(ich|du|und|nicht|ist|das|ein|eine|wie|was|warum|schön|hallo|danke|bitte|gut|bist|habe|mein|dein|sehr|auch|mit|für|wir|nur|aber)\b/g,
  es: /\b(el|la|los|las|que|qué|como|cómo|hola|gracias|por|favor|eres|estoy|muy|bien|hermosa|guapa|quiero|tengo|pero|para|con|una|mi|tu|amor|bonita)\b/g,
  it: /\b(il|lo|che|come|ciao|grazie|per|favore|sei|sono|molto|bene|bella|voglio|ho|ma|con|una|mio|tuo|amore|anche|non|cosa|perché)\b/g,
  fr: /\b(le|les|que|quoi|comment|bonjour|salut|merci|pour|s'il|tu|es|suis|très|bien|belle|je|veux|ai|mais|avec|une|mon|ton|amour|aussi|pas|est)\b/g,
  pt: /\b(o|os|que|como|olá|ola|obrigado|obrigada|por|favor|você|voce|és|estou|muito|bem|linda|quero|tenho|mas|com|uma|meu|seu|amor|também|não|nao|está)\b/g,
  ro: /\b(și|si|ce|cum|salut|mulțumesc|multumesc|te|ești|esti|sunt|foarte|bine|frumoasă|frumoasa|vreau|am|dar|cu|un|o|mea|tău|tau|iubire|și|nu|este)\b/g,
};
const SR_MARKS = /[čćžšđČĆŽŠĐ]/;

/** Language code of what the fan typed, or "en". `texts` are his messages, newest last. */
export function fanLanguage(texts) {
  const text = texts.filter(Boolean).slice(-8).join(" ").toLowerCase();
  if (!text.trim()) return "en";
  if (/[\u0400-\u04FF]/.test(text)) return "sc";
  let best = "en";
  let bestScore = 0;
  for (const [lang, re] of Object.entries(WORDS)) {
    let score = (text.match(re) ?? []).length;
    if (lang === "sr" && SR_MARKS.test(text)) score += 2;
    if (score > bestScore) [best, bestScore] = [lang, score];
  }
  const en = (text.match(/\b(the|you|and|is|are|i|my|what|how|hey|hi|hello|thanks|baby|love|want|your|so|but|not|have|for)\b/g) ?? []).length;
  return bestScore >= 2 && bestScore > en ? best : "en";
}

/** The fixed thank-you for a like or comment, in the fan's language ("en" when he is on the English list). */
export function thanksText(kind, fanTexts, { english = false } = {}) {
  const lang = english ? "en" : fanLanguage(fanTexts);
  return (THANKS[lang] ?? THANKS.en)[kind === "comment" ? "comment" : "like"];
}

/** Matches any thank-you this file can send, so a repeat is still skipped. */
export const THANKS_RE = new RegExp(`^(${Object.values(THANKS).flatMap((t) => [t.like, t.comment]).join("|")})$`, "i");
