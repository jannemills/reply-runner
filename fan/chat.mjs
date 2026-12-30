// Reading and writing a chat: how a conversation looks to Claude, what may be sent, and the bot's notes in Fanvue.
import { createHash } from "node:crypto";

export const isAutomatedOrBroadcast = (m) => m.type === "BROADCAST" || m.type.startsWith("AUTOMATED");

// Owner, 28 Dec 2026 (a fan who asked "Are you A.I.?" got a hedge about "how the replies are written"): a question whether the one
// he is writing to is AI or a bot is never answered by the replier; the chat goes to the owner. A question about the profile or the
// photos being AI is not this: the model answers that they are real.
/** His line as the checks read it: his own words, with the English translation under them when there is one (translate.mjs). */
export const said = (m) => [m.text, m.english].filter(Boolean).join("\n");
const ASKS_IF_AI = [
  /\b(?:are|r) (?:you|u) (?:(?:really|actually|just|even|real or) )*(?:an? )?(?:a\.?\s?i\b\.?|(?:chat ?)?bot\b|robot\b|automated\b)(?!\s*(?:profile|account|page|photo|picture|pic|video))/i,
  /\b(?:are|r) (?:you|u) (?:actually |really )?(?:a )?(?:machine|computer|software)(?=\s*(?:[?!.]|$))/i,
  /\bam i (?:talking|chatting|speaking|texting) (?:to|with) (?:an? )?(?:a\.?\s?i\b|(?:chat ?)?bot\b|robot\b|machine\b|computer\b)/i,
  /\byou(?:['’]re| are) (?:an? )?(?:ai|a\.i\.?|bot)\b[^.!\n]{0,20}\?/i,
  /(?<![\p{L}])(?:jesi(?: li)?|da li si|jel si|je ?l['’]? si)(?: ti)? (?:(?:neki|neka|pravi|obi[cč]an) )?(?:ai|bot|robot|ve[sš]ta[cč]ka inteligencija)(?![\p{L}])/iu,
  /(?<![\p{L}])ti si (?:ai|bot|robot)\s*\?/iu,
  /(?<![\p{L}])ты (?:что,? )?(?:бот|робот|ии|нейросеть)(?![\p{L}])/iu,
  /\bbist du (?:ein[e]? )?(?:ki|bot|roboter)\b|\beres (?:una? )?(?:ia|bot|robot)\b/i,
];
/** Flags wording that should get an authorship context check before writing a reply. */
export const asksIfAI = (newestFirst, fanUuid) => {
  for (const m of newestFirst) {
    if (isAutomatedOrBroadcast(m)) continue;
    if (m.sender?.uuid !== fanUuid) return false;
    if (ASKS_IF_AI.some((re) => re.test(said(m)))) return true;
  }
  return false;
};

/** The newest message that a person wrote. Automations and mass messages don't count as answers. */
export const newestPersonal = (newestFirst) => newestFirst.find((m) => !isAutomatedOrBroadcast(m));

const WELCOME = /^AUTOMATED_(NEW_(FOLLOWER|SUBSCRIBER|FREE_TRIAL)|RE_?SUBSCRIBED)/;
/** He followed, subscribed or came back in the last 48 hours (Fanvue's welcome automation says so): he is waiting right now (owner, 28 Nov 2026). */
export const justJoined = (messages, now = Date.now()) => messages.some((m) => WELCOME.test(String(m.type ?? "")) && now - Date.parse(m.sentAt) < 48 * 3600_000);

/**
 * Owner, 16 Dec 2026: "when an incomer comes (follower or subscriber) we don't sell for the first 24 hours, we get to know each
 * other, engage, connect. But no hard rule: if he wants to see us or intends it, we sell." This is the first day of a newcomer.
 */
export const GET_TO_KNOW_MS = 24 * 3600_000;
/**
 * When he arrived (ms): Fanvue's newest welcome automation (follow, subscribe, free trial, re-subscribe); in a chat read whole
 * (`complete`) with none, the oldest message. 0 when unknown.
 */
export function arrivedAt(newestFirst, complete = false) {
  const welcome = newestFirst.find((m) => WELCOME.test(String(m.type ?? "")));
  if (welcome) return Date.parse(welcome.sentAt) || 0;
  return complete && newestFirst.length ? Date.parse(newestFirst.at(-1).sentAt) || 0 : 0;
}
/** True while he is in his first day with her (GET_TO_KNOW_MS since he arrived). */
export const inFirstDay = (newestFirst, now = Date.now(), complete = false) => {
  const at = arrivedAt(newestFirst, complete);
  return at > 0 && now - at < GET_TO_KNOW_MS;
};

/** His newest welcome is the follower one: he follows but has not subscribed, so Fanvue lets him write only after he adds a card (owner, 24 Dec 2026). */
export const followerOnly = (newestFirst) => newestFirst.find((m) => WELCOME.test(String(m.type ?? "")))?.type === "AUTOMATED_NEW_FOLLOWER";

const RE_SUBSCRIBED = /^AUTOMATED_RE_?SUBSCRIBED/;
/**
 * When he subscribed again (ms), if that was in the last 48 hours and only automations and mass messages came after it; else 0.
 * Owner, 28 Nov 2026: a silent re-subscriber gets a personal opener too, not just the automatic message.
 * Review, 4 Dec 2026: a fan came back to his old chat on a free trial, so Fanvue sent AUTOMATED_NEW_FREE_TRIAL, not
 * RE_SUBSCRIBED, and he heard nothing personal for 22 h. Any welcome automation in a chat that already had personal messages before it is a return too.
 */
export function cameBackAt(newestFirst, now = Date.now()) {
  for (let i = 0; i < newestFirst.length; i++) {
    const m = newestFirst[i];
    const type = String(m.type ?? "");
    if (RE_SUBSCRIBED.test(type) || (WELCOME.test(type) && newestFirst.slice(i + 1).some((o) => !isAutomatedOrBroadcast(o)))) {
      const at = Date.parse(m.sentAt) || 0;
      return now - at < 48 * 3600_000 ? at : 0;
    }
    if (!isAutomatedOrBroadcast(m)) return 0;
  }
  return 0;
}

/**
 * How many replies she (bot or by hand) has given him in these messages: each run of her personal messages counts once.
 * Owner, 5 Dec 2026: a new fan who asked "how's your day going?" got only a free photo a minute later; that reads like a bot.
 * The runner refuses a photo in her first reply; after that the model places the first photo where it fits (owner: "this should be smart").
 */
export function herReplies(newestFirst, fanUuid) {
  let count = 0;
  let inRun = false;
  for (const m of newestFirst) {
    if (isAutomatedOrBroadcast(m)) continue;
    const hers = m.sender?.uuid !== fanUuid;
    if (hers && !inRun) count += 1;
    inRun = hers;
  }
  return count;
}

/**
 * Owner, 9 Dec 2026: her first 10 replies to a fan go out as fast as possible, on Haiku with no send delay. A full page of
 * messages (PAGE_SIZE 50) means a long chat, whatever the count.
 */
export const FAST_REPLIES = 10;
// Owner, 10 Dec 2026 (one-day test): Sonnet (then at low effort), not Haiku. Same day, same pipeline: Sonnet 32 s vs Haiku 27 s median to
// sent, while Haiku had 27 vs 19 problems per 100 replies (wrong language, stock lines). Review timing and quality on 11 Dec.
export const FAST_MODEL = "claude-sonnet-5-6";
export const isEarlyChat = (newestFirst, fanUuid) => newestFirst.length < 50 && herReplies(newestFirst, fanUuid) < FAST_REPLIES;

/** True when the newest personal message came from the fan. */
export const needsReply = (newestFirst, fanUuid) => newestPersonal(newestFirst)?.sender.uuid === fanUuid;

/** True when this message is still the newest of any kind: he, a person, an automation or a mass message all end the wait. */
export const stillNewest = (newestFirst, uuid) => newestFirst[0]?.uuid === uuid;

/** What a message of hers was, in the Worker's fixed words, so a reaction to it can be named without its text. */
export function reactedTo(m) {
  if (!m.hasMedia) return "a message";
  if (!m.pricing) return "a photo";
  return m.purchasedAt ? "a paid photo he bought" : "a paid photo he has not opened";
}

/** True when a person answered him after `at` (ms): a message of hers, not an automation or mass message, sent later. */
export const answeredSince = (newestFirst, fanUuid, at) =>
  newestFirst.some((m) => !isAutomatedOrBroadcast(m) && m.sender.uuid !== fanUuid && Date.parse(m.sentAt) > at);

/** A free photo from her (not automated) sent after `at`: the gift for a purchase already went out. */
export const freePhotoSince = (newestFirst, fanUuid, at) =>
  newestFirst.some((m) => !isAutomatedOrBroadcast(m) && m.sender.uuid !== fanUuid && m.hasMedia && !m.pricing && Date.parse(m.sentAt) > at);

// A tip shows as [tip] so Claude sees it even when he typed nothing with it.
// Chat review, 14 Nov 2026: a fan's photo with a caption showed only the caption, so the bot answered his selfie with "i wanna see you".
// Review, 24 Nov 2026: a fan's two videos showed as "[slika]" and were ignored; a video is named as one.
const mediaTag = (m) => (m.mediaType === "video" ? "[video]" : "[slika]");
const messageText = (m) =>
  m.type === "TIP" ? (m.text ? `${m.text} [tip]` : "[tip]") : m.hasMedia ? (m.text ? `${m.text} ${mediaTag(m)}` : mediaTag(m)) : m.gif ? `${m.text ? `${m.text} ` : ""}[GIF: ${m.gif.title ?? "animated reaction"}]` : (m.text ?? "");

/** Her line, with what she attached, so Claude knows a photo or paid photo went out even when it had a caption. */
function ownLine(m, now) {
  if (!m.hasMedia) return m.text ?? "";
  const cents = m.pricing?.USD?.price;
  const price = cents != null ? ` $${cents / 100}` : "";
  const mins = now ? Math.max(0, Math.round((now - Date.parse(m.sentAt)) / 60_000)) : null;
  const age = mins == null ? "" : mins < 120 ? `, sent ${mins} min ago` : mins < 2880 ? `, sent ${Math.round(mins / 60)} h ago` : `, sent ${Math.round(mins / 1440)} days ago`;
  // Owner, 8 Dec 2026: the new-follower and new-subscriber automation carries a free photo; the model must know he has it (10 Dec 2026: the new welcome photos are not nude, so none is claimed).
  const media = !m.pricing ? (WELCOME.test(String(m.type ?? "")) ? "[free welcome photo of you]" : "[slika]") : m.purchasedAt ? `[paid photo${price}, he bought it]` : `[paid photo${price}, not opened${age}]`;
  return m.text ? `${m.text} ${media}` : media;
}

/** A message Andrea typed herself: a plain one-to-one message sent from no app (owner, 6 Nov 2026: her style is the one to copy). */
/**
 * Owner, 14 Dec 2026 (vivid-prawn-53): "all the messages are in the same tone, same style, there's no dynamic". Her last bot
 * replies are checked for one shape repeated (an "x.. y" quip, no emoji, never a question, never a burst, the same length) and
 * a note names the rut so this reply breaks it. Returns null when her replies already vary.
 */
export const RUT_WINDOW = 8;
export function styleRut(newestFirst, fanUuid) {
  const lines = newestFirst
    .filter((m) => !isAutomatedOrBroadcast(m) && m.sender?.uuid !== fanUuid && !m.hasMedia && m.appUuid != null && (m.text ?? "").trim())
    .slice(0, RUT_WINDOW)
    .map((m) => m.text.trim());
  if (lines.length < 6) return null;
  const share = (test) => lines.filter(test).length / lines.length;
  const emoji = /\p{Extended_Pictographic}/u;
  const ruts = [];
  if (share((t) => /\w\.\.\s/.test(t) && !/\.\.\.$/.test(t)) >= 0.5) ruts.push('the same "remark.. twist" shape with ".." in the middle');
  if (share((t) => !emoji.test(t)) >= 0.85) ruts.push("no emoji at all");
  if (share((t) => !/\?/.test(t)) >= 0.85) ruts.push("not one question back to him");
  if (share((t) => !/!|\b(omg|wow+|noo+|yess+|haha+|hahah+|aww+)\b|(\w)\2\2/i.test(t)) >= 0.85) ruts.push("no excitement, surprise or laughter, only dry wit");
  const lens = lines.map((t) => t.split(/\s+/).length);
  if (Math.max(...lens) - Math.min(...lens) <= 6 && Math.min(...lens) >= 4) ruts.push(`always ${Math.min(...lens)}-${Math.max(...lens)} words, never a one-word reaction`);
  if (ruts.length < 2) return null;
  return `Your last ${lines.length} replies to him all read the same: ${ruts.join("; ")}. To him that is one flat voice, a bot. This reply must sound like another moment of the same girl: pick a different mood than your recent lines (excited, curious, flirty, soft, silly, a little jealous or bored, a one-word or one-emoji reaction, a real question about him, a piece of your day or a feeling) and a different shape (shorter or longer, a burst of two short messages, emoji where a girl would use them). Still her style, still the rules; just not that shape again.`;
}

const typedByHer = (m) => m.type === "SINGLE_RECIPIENT" && m.appUuid === null;

/** When Andrea last typed in this chat herself (ms), or 0. Chat review, 14 Nov 2026: the bot answered seconds after her. */
export const herLastTypedAt = (newestFirst, fanUuid) => {
  const m = newestFirst.find((x) => x.sender.uuid !== fanUuid && typedByHer(x));
  return m ? Date.parse(m.sentAt) || 0 : 0;
};

/**
 * Owner, 28 Dec 2026: once she has answered a fan on the list "realna" herself, he comes off it. With a stop line: she typed after
 * the stop. Without one (listed for review only): the newest personal message from her side is one she typed.
 */
export function ownerAnswered(notes, newestFirst, fanUuid) {
  const heldAt = ownerHoldAt(notes);
  if (heldAt) return herLastTypedAt(newestFirst, fanUuid) > heldAt;
  const ours = newestFirst.find((m) => !isAutomatedOrBroadcast(m) && m.sender.uuid !== fanUuid);
  return !!ours && typedByHer(ours);
}

/**
 * How many separate times she wrote since his last message (personal messages only; parts sent within 10 minutes count
 * once). Chat review, 14 Nov 2026: up to five check-ins in a row went unanswered.
 */
export function unansweredRuns(newestFirst, fanUuid) {
  let runs = 0;
  let prev = null;
  for (const m of newestFirst) {
    if (isAutomatedOrBroadcast(m)) continue;
    if (m.sender.uuid === fanUuid) break;
    const at = Date.parse(m.sentAt) || 0;
    if (prev == null || prev - at > 10 * 60_000) runs++;
    prev = at;
  }
  return runs;
}

/** A photo he sent, with what it really is when we looked at it: "[slika: face_selfie - man smiling in a car]". */
const tagPhoto = (text, seen) => (seen ? text.replace(/\[slika\]$/, `[slika: ${seen.kind} - ${seen.note}]`) : text);

/** Readable chat for Claude, oldest first. */
export function formatChat(newestFirst, fanUuid, now, photoKinds = {}) {
  return [...newestFirst]
    .reverse()
    .filter(messageText)
    .map((m) => (m.sender.uuid === fanUuid ? `Fan: ${tagPhoto(messageText(m), photoKinds[m.uuid])}` : `${typedByHer(m) ? "Andrea (her own typing)" : "Andrea"}: ${ownLine(m, now)}`))
    .join("\n");
}

/** A research chat with a creator we follow: her paid media shows its price and whether it was unlocked. */
function creatorLine(m) {
  const kind = m.type && m.type !== "SINGLE_RECIPIENT" ? ` (${m.type.toLowerCase()})` : "";
  if (!m.hasMedia) return `${m.text ?? ""}${kind}`;
  const cents = m.pricing?.USD?.price;
  const media = cents == null ? "[free media]" : m.purchasedAt ? `[paid media $${cents / 100}, unlocked]` : `[paid media $${cents / 100}, locked]`;
  return `${m.text ? `${m.text} ` : ""}${media}${kind}`;
}

/** A research chat waits for us when its newest message of any kind is hers: her mass pitches count too (owner, 4 Nov 2026). */
export const researchNeedsReply = (newestFirst, creatorUuid) => newestFirst[0]?.sender.uuid === creatorUuid;

/** What she sent since our last message, mass messages included, oldest first. This is what the filter checks. */
export function newCreatorMessages(newestFirst, creatorUuid) {
  const lines = [];
  for (const m of newestFirst) {
    if (m.sender.uuid !== creatorUuid) break;
    if (m.text) lines.unshift(m.text);
  }
  return lines.join("\n");
}

export function formatResearchChat(newestFirst, creatorUuid) {
  return [...newestFirst]
    .reverse()
    .filter((m) => m.text || m.hasMedia)
    .map((m) => (m.sender.uuid === creatorUuid ? `Creator: ${creatorLine(m)}` : `You: ${m.text ?? "[media]"}`))
    .join("\n");
}

/**
 * What the fan wrote since the last personal answer, oldest first, for the checks: with the English translation under a line that has
 * one. The filter gets his own words only (`original`).
 */
export function newFanMessages(newestFirst, fanUuid, { original = false } = {}) {
  const lines = [];
  for (const m of newestFirst) {
    if (isAutomatedOrBroadcast(m)) continue;
    if (m.sender.uuid !== fanUuid) break;
    if (messageText(m)) lines.unshift([messageText(m), !original && m.english].filter(Boolean).join("\n"));
  }
  return lines.join("\n");
}

/**
 * Owner, 17 Nov 2026 (token budget): what a plain message is worth. "emoji" = nothing but emoji and punctuation, "greeting" = a short
 * hello or "how are you", anything else is null (a real message). The Worker decides what that means for a fan who has spent $0.
 */
const GREETING = /^(cao|ćao|čao|ej+|h+e+[jy]+|hi+|hello|zdravo|alo|hola|ciao|dobro (jutro|vece|veče|dan)|dobar (dan|veče|vece)|jutro|laku noc|laku noć|sta ima|šta ima|sta radis|šta radiš|kako si|kako ste|kako (ide|je)|jesi tu|tu si|good (morning|evening|night)|how are you|what'?s up|sup)( [\p{L}]+)?[\s!?.,😊😘😉🥰❤️💋😍🙂]*$/iu;
export function lowSignalKind(text) {
  const t = (text ?? "").trim();
  if (!t || t.length > 40 || t.split("\n").length > 4) return null;
  if (!/[\p{L}\p{N}]/u.test(t)) return "emoji";
  // One or two words ("Sta ima", "ok", "slika?", "jesi tu") is a simple question or remark: Haiku is enough (owner, 17 Nov 2026).
  const words = t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length <= 2 && t.length <= 30 && !/https?:|www\./i.test(t)) return "greeting";
  return GREETING.test(t) ? "greeting" : null;
}

/**
 * Incomers review, 5 Dec 2026: 28 of 121 first lines were Fanvue's pre-written icebreaker, a button the fan taps ("Okay I caved, you're just
 * too good not to subscribe to. How's your day going?", "Your content made my day! Felt like it was time to actually reach out. How are you?",
 * "Hey, just subscribed — would love to chat and get to know you better! How's your day going?" and their translations). The replier
 * answered them literally ("my day is slow, coffee") and 28 fans never wrote again. The runner tells the Worker so the prompt treats it as a tap.
 */
const ICEBREAKER =
  /(too good not to subscribe|zu gut, um dich nicht zu abonnieren|demasiado (bueno|incre[ií]ble) (como )?para no suscribirme|troppo (bello|brava|bella) per non abbonarmi|dayanamay[ıi]p abone oldum|content (really )?(made|brightened) my day|contenido me alegr[oó] el d[ií]a|i[çc]eri[ğg]in g[üu]n[üu]m[üu] ayd[ıi]nlatt[ıi]|just subscribed\s*[—-]+\s*would love to chat|mi sono appena abbonat|je viens de m'abonner|acabo de suscribirme|gerade abonniert)/iu;
export const isIcebreaker = (text) => ICEBREAKER.test(String(text ?? ""));

// 27 Nov 2026: a bare "ai" with no end boundary refused every Romanian or Italian line with "ai" or a word starting with it.
export const mentionsAi = (text) =>
  /(^|[^\p{L}])(a\.i\.|ej ?aj(?!\p{L})|vestack|veštačk|vještačk|artificial\s+intellig|ai[\s-]?(bot|model|generat|chat|slik|foto|photo|pic(?!\p{L})))/iu.test(text) ||
  /(^|[^\p{L}])AI(?!\p{L})/u.test(text) ||
  /(^|[^\p{L}])(sam|nisam|nisi|kakav|kakva|bre|je|nije|neki|neka|not|an|i'm|im)\s+(an\s+)?ai(?!\p{L})/iu.test(text);

/** The reply must never speak of a team, manager or assistant (same check as the Telegram auto-reply). */
export const mentionsTeam = (text) =>
  /(^|[^\p{L}])(team|tima|manager\p{L}*|staff|assistant\p{L}*|menad\p{L}*|asistent\p{L}*)([^\p{L}]|$)/iu.test(text);

const MAX_REPLY_CHARS = 600;

/** Final check on model output before anything is sent. Returns the text to send, or null. */
export function finalText(reply) {
  const text = reply.trim();
  if (!text || text.length > MAX_REPLY_CHARS) return null;
  if (/https?:\/\/|www\./i.test(text) || mentionsAi(text) || mentionsTeam(text)) return null;
  return text;
}

const plainWords = (text) =>
  text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "dj").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);

/**
 * A line of this reply that she already sent this fan (owner, 14 Nov 2026: the same riddle went out twice, 2 hours apart, and he
 * said "to si vec pitala"; the 30 messages Claude reads and its notes had both lost the first one). Compared clause by clause,
 * ignoring case, accents and punctuation, so a new lead-in before an old question still counts. Short clauses are ignored.
 * Returns the repeated clause with the time she first sent it, or null.
 */
export function repeatedLine(reply, herEarlier) {
  const old = herEarlier.map((m) => ({ words: new Set(plainWords(m.text ?? "")), grams: shingles(m.text ?? "", REPEAT_RUN), at: m.sentAt })).filter((m) => m.words.size >= 4);
  for (const clause of reply.split(/[\n.?!…]+/)) {
    const words = plainWords(clause);
    if (words.length < 4) continue;
    const hit = old.find((m) => words.filter((w) => m.words.has(w)).length / words.length >= 0.85);
    if (hit) return { clause: clause.trim(), at: hit.at };
  }
  // fv-17 check, 28 Nov 2026: "the one i kept for you" went out 3 times in 6 minutes inside longer sentences, which the clause check missed.
  // A run of REPEAT_RUN words in a row that she already sent him is a repeat too.
  for (const gram of shingles(reply, REPEAT_RUN)) {
    const hit = old.find((m) => m.grams.has(gram));
    if (hit) return { clause: gram, at: hit.at };
  }
  return null;
}

/** Five words in a row: long enough to be her line, short enough to catch it inside another sentence. */
export const REPEAT_RUN = 5;
/** Six words in a row for lines across fans, so that common short phrases ("what are you up to") never count. */
export const CROSS_FAN_RUN = 6;

/**
 * fv-17 check, 28 Nov 2026: fans who wrote once or twice and went quiet after her answer got only text follow-ups, never the free hook
 * that silent joiners get. True when he has written at most twice and her side never sent him a free photo in this chat.
 */
export function quietStarter(messages, fanUuid) {
  const his = messages.filter((m) => m.sender.uuid === fanUuid).length;
  const hadFree = messages.some((m) => m.sender.uuid !== fanUuid && m.type === "SINGLE_RECIPIENT" && m.mediaUuids?.length && !m.pricing);
  return his >= 1 && his <= 2 && !hadFree;
}

/** Hashes of the six-word runs of a reply, for the across-fans check: the Worker only ever sees these, never the text. */
export function lineHashes(text) {
  return [...shingles(text, CROSS_FAN_RUN)].slice(0, 60).map((g) => createHash("sha256").update(g).digest("hex").slice(0, 16));
}

/** Every run of n words in a row (plain words: no case, accents or punctuation). */
export function shingles(text, n) {
  const words = plainWords(text);
  const out = new Set();
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(" "));
  return out;
}

const MAX_REPLY_PARTS = 3;

/** Each line goes out as its own message, like someone texting. Anything past the limit stays on the last one. */
export function splitReply(text) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const rest = lines.slice(MAX_REPLY_PARTS - 1).join(" ");
  return rest ? [...lines.slice(0, MAX_REPLY_PARTS - 1), rest] : lines;
}

/** The pause before the next part of a reply: about as long as a person needs to type it, at most 15 seconds (owner, 6 Nov 2026: parts seconds apart looked automated). */
export const typingDelayMs = (text) => Math.min(2500 + text.length * 90, 15000);

export function belgradeNow(ms) {
  return new Intl.DateTimeFormat("sr-Latn-RS", { timeZone: "Europe/Belgrade", weekday: "long", hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
}

const MEMORY_START = "--- andrea memory (auto) ---";
const MEMORY_END = "--- end andrea memory ---";
const MAX_NOTES_CHARS = 5000;

/** Fanvue keeps one note per fan. The bot's memory is a marked section; everything else is yours. */
export function splitNotes(notes) {
  const text = notes ?? "";
  const start = text.indexOf(MEMORY_START);
  const end = text.indexOf(MEMORY_END);
  if (start < 0 || end < start) return { own: text.trim(), memory: "" };
  const own = `${text.slice(0, start)}${text.slice(end + MEMORY_END.length)}`.trim();
  return { own, memory: text.slice(start + MEMORY_START.length, end).trim() };
}

/** The full note to save: your text untouched, then the new memory cut to whatever room is left. */
export function mergeNotes(notes, memory) {
  const clean = memory.replaceAll(MEMORY_START, "").replaceAll(MEMORY_END, "").trim();
  // The memory comes before the kept lines (withUnseen below): they give up room, oldest first.
  const own = fitUnseen(splitNotes(notes).own, MAX_NOTES_CHARS - clean.length - MEMORY_START.length - MEMORY_END.length - 4);
  const prefix = own ? `${own}\n\n` : "";
  const room = MAX_NOTES_CHARS - prefix.length - MEMORY_START.length - MEMORY_END.length - 2;
  return `${prefix}${MEMORY_START}\n${clean.slice(0, Math.max(room, 0))}\n${MEMORY_END}`;
}

const STOP_LINE = "BOT STOPPED";
const COUNT_LINE = "Bot replies:";
const STOP_REASONS = {
  real: "he asked if she is real",
  meet: "he asked to meet",
  call: "he asked for a call",
  contact: "he asked for her contact",
  complaint: "he has a complaint",
  payment: "he has a payment or purchase problem",
  business: "he made a business proposal",
};

// Owner, 27 Dec 2026: a reply that starts explaining who writes the messages (or says something else that costs the sale: "I cannot
// promise she writes here", "do not spend money on it", "if you feel cheated...") is never sent. The chat stops for that one fan
// and she answers him herself. This stop does not give itself back after 3 hours: it ends once she has typed to him after it
// (reply.mjs), or when she deletes the line.
const OWNER_HOLD = `${STOP_LINE}: he doubts who is replying and the bot's answer was not sent`;
// Owner, 27 Dec 2026: he points to a message or chat they supposedly had on another app and it is still unclear after she asked him.
const UNSURE_HOLD = `${STOP_LINE}: he points to a chat elsewhere and it is unclear what he means`;
// Owner, 28 Dec 2026: he acts strange or writes unusually: nothing is sent and the chat is hers, like the two holds above.
const STRANGE_HOLD = `${STOP_LINE}: he is acting strange or writing unusually and is not answered`;
const isOwnerHold = (line) => [OWNER_HOLD, UNSURE_HOLD, STRANGE_HOLD].some((hold) => line.startsWith(hold));
export const ownerHoldAt = (notes) => {
  const line = splitNotes(notes).own.split("\n").find(isOwnerHold);
  return line ? Number(/\[t=(\d+)\]/.exec(line)?.[1]) || 0 : 0;
};

/** Only your part of the note counts, so nothing the bot writes as memory can start or stop it. */
// Owner, 10 Nov 2026: "we should be smart enough". A handed-over chat never waits more than this long: after it the line
// is ignored and the bot answers him itself. Lines without a stamp (older ones) count as handed over until deleted.
export const HAND_OVER_TTL_MS = 3 * 60 * 60 * 1000;
export const isHandedOver = (notes, now = Date.now()) =>
  splitNotes(notes).own.split("\n").some((line) => {
    if (!line.startsWith(STOP_LINE)) return false;
    if (line.startsWith(`${STOP_LINE}: he asked who writes the replies (`)) return false;
    if (isOwnerHold(line)) return /\[t=\d+\]/.test(line); // no 3-hour give-back: it ends when she has written to him herself
    const at = Number(/\[t=(\d+)\]/.exec(line)?.[1]);
    return !!at && now - at < HAND_OVER_TTL_MS; // owner, 12 Nov 2026: an old line without a stamp no longer blocks a chat forever
  });

// Chat review, 14 Nov 2026: a chat handed over for the same reason was handed over again every 3 hours, so nobody answered
// him for 8+ hours. After the 3 hours run out, the same reason is not handed over again for this long: the bot answers him.
export const HAND_OVER_REPEAT_MS = 24 * 60 * 60 * 1000;
export const handedOverBefore = (notes, reason, now = Date.now()) => {
  const why = STOP_REASONS[reason] ?? "he needs a person";
  return splitNotes(notes).own.split("\n").some((line) => {
    if (!line.startsWith(`${STOP_LINE}: ${why} (`)) return false;
    const at = Number(/\[t=(\d+)\]/.exec(line)?.[1]);
    return !!at && now - at < HAND_OVER_REPEAT_MS;
  });
};

const withOwn = (notes, own) => mergeNotes(own, splitNotes(notes).memory);

export function withStopLine(notes, reason, when, nowMs = Date.now()) {
  if (isHandedOver(notes, nowMs)) return notes ?? "";
  const why = STOP_REASONS[reason] ?? "he needs a person";
  const line = `${STOP_LINE}: ${why} (${when}) [t=${nowMs}]. Answer him, then delete this line to give the chat back to the bot (it gives itself back after 3 hours).`;
  const own = splitNotes(notes).own.split("\n").filter((l) => !l.startsWith(STOP_LINE)).join("\n");
  return withOwn(notes, own ? `${line}\n${own}` : line);
}

export function withOwnerHold(notes, when, nowMs = Date.now(), unsure = false) {
  const line = `${unsure === "strange" ? STRANGE_HOLD : unsure ? UNSURE_HOLD : OWNER_HOLD} (${when}) [t=${nowMs}]. Answer him yourself: the bot starts again once you have written to him, or when you delete this line.`;
  const own = splitNotes(notes).own.split("\n").filter((l) => !l.startsWith(STOP_LINE)).join("\n");
  return withOwn(notes, own ? `${line}\n${own}` : line);
}

// 28 Dec 2026: while Fanvue's message list is minutes behind, the next job cannot see what the last one sent. Those lines are kept in his
// private note (chat text never goes to the Worker) and dropped as soon as the list has them. Your text and the memory come first:
// only free room is used, oldest lines go first.
const UNSEEN_LINE = "Fanvue is late, last lines (removed automatically): ";
// 31 Dec 2026: Fanvue ran 50 minutes behind and 1,500 characters for an hour already dropped older lines of a live chat.
const UNSEEN_TTL_MS = 3 * 60 * 60_000;
const UNSEEN_MAX_CHARS = 3500;
function fitUnseen(own, max) {
  const lines = own.split("\n");
  const at = lines.findIndex((l) => l.startsWith(UNSEEN_LINE));
  if (own.length <= max || at < 0) return own;
  let list = [];
  try {
    list = JSON.parse(lines[at].slice(UNSEEN_LINE.length));
  } catch {}
  const rest = own.length - lines[at].length;
  while (list.length && rest + UNSEEN_LINE.length + JSON.stringify(list).length > max) list.pop();
  if (list.length) lines[at] = UNSEEN_LINE + JSON.stringify(list);
  else lines.splice(at, 1);
  return lines.join("\n").trim();
}
export function unseenFrom(notes, now = Date.now()) {
  const line = splitNotes(notes).own.split("\n").find((l) => l.startsWith(UNSEEN_LINE));
  if (!line) return [];
  try {
    const list = JSON.parse(line.slice(UNSEEN_LINE.length));
    return list.filter((m) => m?.u && now - Date.parse(m.t) < UNSEEN_TTL_MS).map((m) => ({
      uuid: m.u, text: m.x ?? "", sentAt: m.t, sender: { uuid: m.s }, type: "SINGLE_RECIPIENT", hasMedia: !!m.m?.length, mediaUuids: m.m ?? [],
      pricing: m.p ? { USD: { price: m.p } } : null, purchasedAt: null, appUuid: m.a ?? "unknown",
    }));
  } catch {
    return [];
  }
}
export function withUnseen(notes, messages) {
  const { own, memory } = splitNotes(notes);
  const kept = own.split("\n").filter((l) => !l.startsWith(UNSEEN_LINE)).join("\n").trim();
  const base = kept === own ? notes ?? "" : withOwn(notes, kept);
  const room = Math.min(UNSEEN_MAX_CHARS, MAX_NOTES_CHARS - kept.length - memory.length - MEMORY_START.length - MEMORY_END.length - 10);
  const list = messages.map((m) => ({ u: m.uuid, t: m.sentAt, s: m.sender.uuid, a: m.appUuid, x: m.text ?? "", ...(m.mediaUuids?.length ? { m: m.mediaUuids } : {}), ...(m.pricing?.USD?.price ? { p: m.pricing.USD.price } : {}) }));
  while (list.length && UNSEEN_LINE.length + JSON.stringify(list).length > room) list.pop();
  return list.length ? withOwn(notes, `${kept ? `${kept}\n` : ""}${UNSEEN_LINE}${JSON.stringify(list)}`) : base;
}

export function withoutOwnerHold(notes) {
  return withOwn(notes, splitNotes(notes).own.split("\n").filter((l) => !isOwnerHold(l)).join("\n"));
}

export function withReplyCount(notes) {
  const lines = splitNotes(notes).own.split("\n").filter((line) => line);
  const at = lines.findIndex((line) => line.startsWith(COUNT_LINE));
  const count = at < 0 ? 0 : Number(lines[at].slice(COUNT_LINE.length)) || 0;
  const line = `${COUNT_LINE} ${count + 1}`;
  if (at < 0) lines.push(line);
  else lines[at] = line;
  return withOwn(notes, lines.join("\n"));
}

// Owner, 13 Nov 2026: an "in the moment" folder is used once per fan. After one or more of its photos went to him, the whole
// folder is his "used" set and none of it is ever sent to him again. Kept in your part of his note, so it outlasts any chat window.
const MOMENT_LINE = "Moment sets used:";
const momentKey = (name) => String(name ?? "").trim().toLowerCase();

/** The "in the moment" folder names already used for him (lower case). */
export function usedMomentSets(notes) {
  const line = splitNotes(notes).own.split("\n").find((l) => l.startsWith(MOMENT_LINE));
  return new Set((line ? line.slice(MOMENT_LINE.length) : "").split("|").map(momentKey).filter(Boolean));
}

/** The note with this folder added to his used sets. */
export function withUsedMomentSet(notes, name) {
  const used = usedMomentSets(notes);
  used.add(momentKey(name));
  const lines = splitNotes(notes).own.split("\n").filter((l) => l && !l.startsWith(MOMENT_LINE));
  lines.push(`${MOMENT_LINE} ${[...used].join(" | ")}`);
  return withOwn(notes, lines.join("\n"));
}

// Owner, 5 Dec 2026 ("remove completely this 24-hour pause we shouldn't have it"): payment trouble blocks nothing. It is only recorded,
// so that such a fan is not put on "ignore" as someone who refused. No payment data. Older "Payment hold:" lines are replaced.
const PAY_TROUBLE_LINE = /^Payment (trouble|hold):/;
export const hadPaymentTrouble = (notes) => splitNotes(notes).own.split("\n").some((l) => PAY_TROUBLE_LINE.test(l));

/** The note with his payment trouble recorded (a few words), or with it removed when reason is null. */
export function withPaymentTrouble(notes, reason, nowMs = Date.now()) {
  const lines = splitNotes(notes).own.split("\n").filter((l) => l && !PAY_TROUBLE_LINE.test(l));
  if (reason != null) lines.push(`Payment trouble: ${String(reason).replace(/[\n[\]]/g, " ").slice(0, 60)} [t=${nowMs}]`);
  return withOwn(notes, lines.join("\n"));
}

// Owner, 28 Nov 2026 ("if we send same photos and user complain we should say oh sorry i forgot and send other photos"): those other
// photos are free, so they go at most once per REPLACEMENT_GAP_MS and cannot be collected by repeating the complaint.
const REPLACEMENT_LINE = "Replacement photos:";
export const REPLACEMENT_GAP_MS = 12 * 3600_000;
export const replacementDue = (notes, now = Date.now()) => {
  const line = splitNotes(notes).own.split("\n").find((l) => l.startsWith(REPLACEMENT_LINE));
  const at = Number(/\[t=(\d+)\]/.exec(line ?? "")?.[1]);
  return !at || now - at >= REPLACEMENT_GAP_MS;
};
export function withReplacement(notes, nowMs = Date.now()) {
  const lines = splitNotes(notes).own.split("\n").filter((l) => l && !l.startsWith(REPLACEMENT_LINE));
  lines.push(`${REPLACEMENT_LINE} [t=${nowMs}]`);
  return withOwn(notes, lines.join("\n"));
}

// Review, 28 Nov 2026: fans on "ignore" subscribed again, wrote within minutes and got no answer. Such a fan comes off the list for one
// more try, at most once per IGNORE_LIFT_GAP_MS, so a fan who is dropped again is not lifted on every sweep.
const IGNORE_LIFT_LINE = "Ignore lifted:";
export const IGNORE_LIFT_GAP_MS = 7 * 24 * 3600_000;
export const ignoreLiftDue = (notes, now = Date.now(), gapMs = IGNORE_LIFT_GAP_MS) => {
  const line = splitNotes(notes).own.split("\n").find((l) => l.startsWith(IGNORE_LIFT_LINE));
  const at = Number(/\[t=(\d+)\]/.exec(line ?? "")?.[1]);
  return !at || now - at >= gapMs;
};
export function withIgnoreLift(notes, why, nowMs = Date.now()) {
  const lines = splitNotes(notes).own.split("\n").filter((l) => l && !l.startsWith(IGNORE_LIFT_LINE));
  lines.push(`${IGNORE_LIFT_LINE} ${why} [t=${nowMs}]. He gets one more try: warmth first, one small offer on a sign from him.`);
  return withOwn(notes, lines.join("\n"));
}
/** When he last subscribed, followed or subscribed again, from the chat (newest first), or 0. */
export const joinedAt = (messages) => Math.max(0, ...messages.filter((m) => WELCOME.test(String(m.type ?? ""))).map((m) => Date.parse(m.sentAt) || 0));

// The buyer reminder (review, 24 Nov 2026) is given at most once per BUYER_NUDGE_GAP_MS per fan, so a fan who is sad or tired is
// not reminded on every reply. Kept in your part of his note.
// Owner, 28 Dec 2026: a strange fan gets one locked teaser; the line says it was asked for, so his next message needs no model.
const STRANGE_TEST_LINE = "Strange fan, one teaser:";
export const strangeTested = (notes) => splitNotes(notes).own.split("\n").some((l) => l.startsWith(STRANGE_TEST_LINE));
export function withStrangeTest(notes, nowMs = Date.now()) {
  const lines = splitNotes(notes).own.split("\n").filter((l) => l && !l.startsWith(STRANGE_TEST_LINE));
  return withOwn(notes, [...lines, `${STRANGE_TEST_LINE} [t=${nowMs}]`].join("\n"));
}

const NUDGE_LINE = "Buyer offer reminder:";
export const BUYER_NUDGE_GAP_MS = 15 * 60_000; // owner, 26 Nov 2026 "we should always sell": was 25 min (25 Nov), 45 before
export const buyerNudgeDue = (notes, now = Date.now()) => {
  const line = splitNotes(notes).own.split("\n").find((l) => l.startsWith(NUDGE_LINE));
  const at = Number(/\[t=(\d+)\]/.exec(line ?? "")?.[1]);
  return !at || now - at >= BUYER_NUDGE_GAP_MS;
};
export function withBuyerNudge(notes, nowMs = Date.now()) {
  const lines = splitNotes(notes).own.split("\n").filter((l) => l && !l.startsWith(NUDGE_LINE));
  lines.push(`${NUDGE_LINE} [t=${nowMs}]`);
  return withOwn(notes, lines.join("\n"));
}
