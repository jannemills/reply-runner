// The sell phase. The numbers (prices, waiting times, the price guide) come from the Worker with each job as `rules`.

const DAY_MS = 24 * 3600_000;
// Chat review, 14 Nov 2026: free photos in a row with no paid offer between them sold nothing (28 free in 10 minutes, 0 sales).
const FREE_STREAK_HOURS = 12;
// Owner, 24 Nov 2026: "you are free to send more free photos, more in the moment photos" (was 2, VIP 3).
// Owner, 26 Nov 2026 (superseding it): "this should never happen again - we should always sell": after 2 free photos the next one is paid.
export const MAX_FREE_STREAK = 2;
export const VIP_MAX_FREE_STREAK = 3;
// Review, 26 Nov 2026: hot fans got 3-4 free photos within an hour and no priced step (one for 4 hours), and free photos kept coming
// right after an unbought offer. Within FREE_HOUR_MS at most this many free photo messages with no paid offer after them; the next photo is priced.
// The owner's longer streak (MAX_FREE_STREAK, 24 Nov) still applies over the day.
export const FREE_PER_HOUR = 2;
export const VIP_FREE_PER_HOUR = 3;
// Owner, 4 Dec 2026 ("several free photos can be applied at the beginning of the conversation and we should connect to the person"):
// a fan who never paid may get up to rules.freeBeforeFirstBuy free photo messages in a row, and this many in an hour, before his first unlock.
export const FIRST_BUYER_FREE_PER_HOUR = 3;
const FREE_HOUR_MS = 60 * 60_000;
// Owner, 26 Nov 2026: "we should be able to send same ppv photos if they were not bought before": an unbought paid photo can be offered again after this.
export const REOFFER_COOLDOWN_HOURS = 24;
// Review after the 27 Nov fixes (11:14-18:05 UTC): a fan got 2 free photos within 12 minutes of a locked $5 pack he had not opened,
// which teaches him to wait for free ones. No free photo while a paid offer from the last FREE_AFTER_UNBOUGHT_MINUTES is unopened.
export const FREE_AFTER_UNBOUGHT_MINUTES = 60;
// Full review, 28 Nov 2026 (41 chats, 123 priced offers, 27 bought):
// - one fan got 38 free photos in four days and bought twice, a free one after almost every price objection. At most this many free
//   photo messages in 24 hours (a thank-you after a purchase or tip does not count).
export const FREE_PER_DAY = 4;
// Owner, 3 Dec 2026 ("we shouldn't send that much free photos after bought ppv", "we shouldn't offer that free photo after each sale";
// 29 Nov a VIP bought one single and got 11 free photos in 14 minutes): no free gift after a purchase, and no free photo at all after
// his newest purchase until the next paid offer has gone out, for POST_BUY_FREE_HOURS. A tip thank-you is not affected.
export const POST_BUY_FREE_HOURS = 24;
// Owner, 31 Dec 2026: a buyer may now and then get ONE photo from the "free" folder as a surprise, "dynamic and not always". The model
// picks the moment (send_photo gift true). At most one per purchase, not again within GIFT_GAP_HOURS (Claude's setting), and after it
// nothing else is free until the next paid offer has gone out. Narrows the 3 Dec rule above; the purchase turn itself stays without one.
export const GIFT_GAP_HOURS = 48;
export const VIP_FREE_PER_DAY = 8;
// - fans on "ignore" subscribed again, wrote within minutes and got no answer. A new subscription or follow is a fresh start for this long.
export const RETRY_AFTER_JOIN_DAYS = 3;

// He says he is busy, at work or leaving (review, 28 Nov 2026: locks went out on "guests are arriving, later" and during a work shift).
const BUSY = /\b(at work|working (?:now|rn|atm)|busy(?: now| rn| atm)?|talk (?:to (?:you|u) )?later|ttyl|brb|na poslu sam|na poslu|radim (?:sad|trenutno|jos|još)|zauzet\w*|kasnije (?:cemo|ćemo|se cujemo|se čujemo)|javim se|javicu se|javit cu se|dolaze mi gosti|gosti (?:mi )?(?:dolaze|stizu|stižu)|bin (?:bei|auf) der arbeit|bis sp[aä]ter|sono al lavoro|a dopo|estoy trabajando|luego hablamos|sunt la munca)\b/i;
export const saysBusy = (fanText) => BUSY.test(String(fanText ?? "").normalize("NFC"));
// Owner, 29 Dec 2026: high offers are not only for VIPs. A set, a bold level or a high price may go to any fan the model judges could
// spend more; VIP is about time and attention, never about price. (The "sets only for VIPs and buyers" wall of 27 Nov is gone.)

// Owner, 27 Nov 2026 ("this should never happen again", "our most important part is selling"): a fan asked what he gets if he pays for
// 1-3 months and heard "you don't need to pay anything"; hot fans were told to go to sleep. These checks run on every reply, in code.
const flat = (t) => String(t ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "dj").replace(/ß/g, "ss").replace(/[’`]/g, "'");
const PAY_WORDS = "(?:uplac|uplat|plat|plac|kupi|kupuj|otkljuc|trosi|pretplat|pay|spend|subscrib|buy|unlock|tip|zahl|bezahl|kauf|freischalt|abonn|pagar|spender|abbonar|sblocc|comprar|cumper|abonez|debloch|gastar|suscrib|desbloq)";
const TURNS_AWAY = [
  `\\bne (?:moras|treba|mora)\\b[^.?!]{0,25}\\b${PAY_WORDS}`,
  `\\b(?:no need|(?:do not|don'?t) (?:need|have) to|needn'?t)\\b[^.?!]{0,25}\\b${PAY_WORDS}`,
  `\\b(?:musst|brauchst) (?:du )?(?:nichts?|nicht|kein\\w*)\\b[^.?!]{0,25}${PAY_WORDS}`,
  `\\bnon (?:devi|serve|c'e bisogno(?: di)?)\\b[^.?!]{0,25}\\b${PAY_WORDS}`,
  `\\bnu (?:trebuie|e nevoie)\\b[^.?!]{0,25}\\b${PAY_WORDS}`,
  `\\bno (?:tienes que|hace falta|necesitas)\\b[^.?!]{0,25}\\b${PAY_WORDS}`,
  "\\bne treba mi (?:tvoj novac|tvoje pare)\\b",
].map((r) => new RegExp(r));
/** Her line tells him he does not need to pay, spend or subscribe. */
export const turnsAwayMoney = (line) => TURNS_AWAY.some((r) => r.test(flat(line)));

const SENDS_AWAY = /\b(idi (na )?spava(j|nje|ti)|lezi da spavas|odi spavaj|spavaj sad|odmori se|sacuvaj (malo )?energij|(lep|lijep) dan van|go (to )?(sleep|bed)|get (some )?(sleep|rest)|go (and )?rest|enjoy your (day|night|evening)|outside this chat|geh (jetzt )?(schlafen|ins bett)|vai a (dormire|letto|riposare)|du-?te (la culcare|si te odihnesti|sa dormi)|(vete|ve) a (dormir|descansar))\b/;
/** Her line sends him away from the chat. */
export const sendsHimAway = (line) => SENDS_AWAY.test(flat(line));

// 12 h review, 5 Dec 2026: "I'll let you go, beautiful... take care... sending you a big kiss" was not read as a goodbye and got a $3 lock.
const GOODBYE = /\b(laku noc|odoh|nighty? night|night night|g'?night|nite|sweet dreams|sleep (well|tight)|(off|heading|headed|going|gonna go) to (bed|sleep)|time (for|to) (bed|sleep)|(i'?m|im|am) (going to sleep|gonna sleep)|bedtime|good ?bye|goodnite|gnite|gnight|cya|until tomorrow|bis morgen|schlaf gut|dulces suenos|hasta manana|lepo spavaj|lepo sanjaj|idem (sad|da|na|spavat)|spavam|spava mi se|bye|good ?night|gn|going to (bed|sleep)|gotta go|have to go|(i'?ll|i will|let me) let you go|take care|talk (to you )?(later|soon|tomorrow)|see you (later|soon|tomorrow)|ttyl|(sending|send) you (a )?(big )?kiss|have a (good|nice|great|lovely) (day|night|evening|weekend)|noapte buna|gute nacht|buona ?notte|vado a|buenas noches|me voy|na posao|radim sad|cujemo se|vidimo se|cuvaj se|čuvaj se)\b/;
export const saysGoodbye = (fanText) => GOODBYE.test(flat(fanText));

const RAISES_PAYING = /\b(uplati\w*|uplacu\w*|platic\w*|platio bih|da platim|pretplat\w*|koliko (kosta|ce me|para|da platim)|cijena|cena|how much (is|for|do|does|would)|what('?s| is) the price|i('?ll| will) pay|can i pay|want to pay|if i (pay|subscribe)|tip you|send you (a )?(tip|money)|was kostet|ich (be)?zahle|quanto costa|quanto vuoi|cat costa|cuanto (cuesta|vale))\b/;
const CANNOT_PAY = /\b(nemam|ne mogu|necu|ne placam|skupo|preskupo|can'?t|cannot|won'?t|don'?t have|no money|too expensive|broke|not paying|kein geld|zu teuer|non posso|troppo caro|nu am bani|prea scump|no puedo|muy caro|blokiran\w*|blocked|declined)\b/;
/** He brought up paying, a price, subscribing or tipping, and not to say he cannot or will not. */
export const raisesPaying = (fanText) => RAISES_PAYING.test(flat(fanText)) && !CANNOT_PAY.test(flat(fanText));
export const saysCannotPay = (fanText) => CANNOT_PAY.test(flat(fanText));

// Owner, 26 Dec 2026 (a fan who said so was still answered and sent a lock): a clear
// "cannot pay" goes to "ignore" in code, not only when the model calls the tool. Narrow on purpose: a failing card and a price
// complaint are not it, and CANNOT_PAY above is far too broad for this.
const CANNOT_BUY = /\b((can ?not|can'?t|cant|(am |i'?m )?(not able|unable) to) (really )?(buy|pay|afford|purchase)|(have|got) no money|no money to|(don'?t|do not|dont) have (any |the )?money|i('?m| am|m) (totally |completely )?broke|nemam (nikakve )?(para|pare|novca|kinte)|ne mogu (da )?(platim|kupim|priustim))\b/;
const NOT_THAT = /\b(card|declin\w*|bank|wallet|payment|error|work\w*|how|more than|that much|so much|right now|yet|today|until|till|but|kartic\w*|banka)\b|\bbuy (you|u)\b/;
// Owner, 27 Dec 2026 (three warm fans were ignored within 2 minutes of their first lock): "I can't afford it right now" is a remark
// on the one photo she just sent, or on this moment, not "I have no money". "This one shouldn't be ignored immediately - we could
// retry again later with smaller offer." So a line about one offer ("afford it", "buy that one") or about now is never the stop.
const ONE_OFFER = /\b(buy|pay for|afford|purchase|money for) (it|that|this|these|those|them)\b(?! (stuff|kind|sort|type|things?|shit|crap))|\b(atm|at the moment|for now|currently|this (week|month)|pay ?day|pay ?check|tonight|now|trenutno|sada|to sad|ovo|to)\b$|\b(atm|at the moment|for now|currently|this (week|month)|pay ?day|pay ?check|tonight|trenutno)\b/;
export const saysCannotBuy = (fanText) => String(fanText ?? "").split("\n").some((line) => {
  const t = flat(line).replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/ +/g, " ").trim();
  return CANNOT_BUY.test(t) && !NOT_THAT.test(flat(line)) && !ONE_OFFER.test(t);
});

// Owner, 27 Dec 2026 ("a fan who said he will never enter a card got 10 more locks": "we immediately move him to ignore and never
// reply"; "if he says he won't buy and it's a newcomer we immediately put him to ignore"). A never-paid fan who says plainly that he
// will not pay, buy, unlock or ever add a card. Narrow on purpose: a price remark ("won't pay $20", "that much"), a condition
// ("unless", "if", "before", "until"), "not now" and a question are haggling or timing, not a refusal.
const WONT_PAY = new RegExp(
  "\\b(" +
    "(i )?(will |would |'ll |am |'m |m )?(never|not|not going to|not gonna|not ever) (going to |gonna |ever )?(enter|add|put|give|use|link|register|share|type)(ing)? (in )?(a|an|my|any|the)? ?(credit |debit |bank )?card" +
    "|(i )?(won'?t|will not|wont|refuse to|am not going to|'m not going to|m not going to|am not gonna|'m not gonna|m not gonna|will never|would never|'ll never) (ever )?(pay|buy|unlock|open|purchase|spend|subscribe)(?! up)" +
    "|i never (ever )?(pay|buy|unlock|purchase|spend)" +
    "|(i )?(don'?t|do not|dont) (pay|buy|unlock|open|purchase|spend) (for |on )?(things|stuff|content|photos?|pics?|pictures|anything|locked|ppv|this|these|those|that|it)" +
    "|not (paying|buying|unlocking|opening|spending)|never (paying|buying|unlocking)" +
    "|(i )?(have|got|ve got) no (credit |debit |bank )?card|(i )?(don'?t|do not|dont) (have|own|use) (a|any) (credit |debit |bank )?card" +
    "|necu (nikad |nista )?(da )?(plat|plac|kup|otkljuc|unos)\\w*|ne (placam|kupujem|otkljucavam)|nikad (necu|ne) (da )?(plat|plac|kup)\\w*|nemam karticu" +
    "|ich (zahle|bezahle|kaufe) (nicht|nichts|nie)|no (voy a|pienso) (pagar|comprar)|non (pago|compro)" +
  ")\\b",
);
const NOT_A_REFUSAL = /[$€£\d?]|\b(more than|that much|so much|this much|too much|right now|for now|yet|today|tonight|until|till|unless|if|before|without|first|but|maybe|again|declin\w*|error|work\w*|how)\b/;
export const saysWontPay = (fanText) => String(fanText ?? "").split("\n").some((line) => {
  const t = flat(line);
  return WONT_PAY.test(t) && !NOT_A_REFUSAL.test(t);
});

// Owner, 27 Dec 2026 (a lock went out as the reply to a photo of a fan's late sister): he is telling her about a death, a loss or
// someone gravely ill. Then nothing priced goes out, whatever else the reply says.
const LOSS = /\b(passed away|pass(ed)? on\b|died|dying|death|funeral|graveyard|graveside|(his|her|the|their) grave|cemetery|rest in peace|late (wife|husband|sister|brother|mother|mom|mum|father|dad|son|daughter|friend|grand\w+|girlfriend|partner)|lost my (wife|husband|sister|brother|mother|mom|mum|father|dad|son|daughter|friend|grand\w+|girlfriend|partner|dog|cat|job)|(she|he) is gone|in (the )?hospital|cancer|chemo|terminal|widow(er)?|mourning|grieving|umr(o|la|li)|preminu\w*|sahran\w*|pokojn\w*|groblj\w*|u bolnici|rak\w* (pluca|dojke)|gestorben|verstorben|beerdigung|krebs|fallecio|murio|funeral|entierro|morto|morta|decedat)\b/;
export const saysLoss = (fanText) => LOSS.test(flat(fanText));

const isAiRefurbished = (m) => /ai image/i.test(m.name ?? "");

const describe = (m) => String(m?.description ?? m?.tags?.description ?? "").toLowerCase();

/**
 * How much a photo shows, read from the vault's own description: 0 dressed, 1 lingerie or underwear, 2 nude, 3 explicit; null when
 * it has no description. Review, 28 Nov 2026: the tag list calls a tank-top photo "nudes", so a fan who asked for a nude paid $5 for
 * a dressed one and wrote "you are not naked in any of them". The description is the better witness.
 */
export function photoLevel(m) {
  const d = describe(m);
  if (!d.trim()) return null;
  if (/\b(vulva|vagina\w*|labia|genital\w*|pubic area|perineum)\b/.test(d)) return 3;
  if (/\b(nude|naked|topless|nipples?|bare (breasts?|chest|buttocks|bottom))\b|\bbreasts? (?:are |is )?(?:fully |clearly |prominently |completely )?(?:visible|exposed|displayed|bare|on display)\b/.test(d)) return 2;
  if (/\b(lingerie|underwear|bikini|thong|bra|panties|bodysuit|swimsuit|towel|bathrobe|robe|sheer|see-through|lace)\b/.test(d)) return 1;
  return 0;
}
export const LEVEL_WORDS = ["dressed", "lingerie or underwear", "nude", "fully explicit"];

/** A few true words on what a photo shows, for the model only (it words them itself): level, place, pose, face or not. */
export function photoShows(m) {
  const level = photoLevel(m);
  if (level == null) return "";
  const d = describe(m);
  const first = (list) => (Array.isArray(list) && list.length && list[0] !== "none" ? String(list[0]).toLowerCase() : "");
  const face = /\b(face|smil\w*|gaze|looking (?:directly )?(?:at|into|over)|eyes|expression|lips)\b/.test(d);
  const focus = [/\b(buttocks|ass|bottom|from behind)\b/.test(d) ? "bum" : "", /\bbreasts?\b/.test(d) ? "breasts" : "", /\blegs?\b/.test(d) ? "legs" : ""].filter(Boolean);
  return [LEVEL_WORDS[level], first(m?.tags?.setting), first(m?.tags?.position), face ? "face visible" : "no face", focus.length ? `shows ${focus.join(", ")}` : ""].filter(Boolean).join("; ");
}

// What he asked to see, as the English keywords the model passes, matched against the vault description.
const REAR = "buttocks|\\bass\\b|bottom|from behind|rear";
const CHEST = "breast|boobs|nipple|cleavage|chest";
const WANT_WORDS = {
  ass: REAR, bum: REAR, butt: REAR, behind: REAR, boobs: CHEST, breasts: CHEST, tits: CHEST, topless: CHEST,
  face: "face|smil|gaze|looking (?:directly )?(?:at|into)|eyes|expression", front: "facing|front|towards the (?:camera|viewer)",
  back: "\\bback\\b|from behind|over her shoulder", legs: "legs?\\b|thighs?", feet: "feet|foot|toes", wet: "\\bwet\\b|water|shower|fluid|lubrication|bath",
  shower: "shower|bath|\\bwet\\b", lingerie: "lingerie|lace|underwear|thong|\\bbra\\b|panties", bikini: "bikini|swimsuit|beach|pool", thong: "thong|g-string",
  bed: "\\bbed\\b|bedroom", kitchen: "kitchen", mirror: "mirror", selfie: "selfie|mirror|holding (?:a |her )?phone", standing: "standing|full[- ]body",
  pussy: "vulva|vagina|labia|pubic", explicit: "vulva|vagina|labia|pubic", naked: "\\bnude\\b|naked", nude: "\\bnude\\b|naked",
};
const safeWord = (w) => w.replace(/[^a-z0-9 ]/g, "");
/** How many of the wanted keywords a pool photo's description answers. */
export function wantScore(p, wants) {
  if (!p?.text || !wants?.length) return 0;
  return wants.filter((w) => new RegExp(WANT_WORDS[w] ?? safeWord(w), "i").test(p.text)).length;
}
/** At most three plain English keywords from the model's `wants`. */
export const cleanWants = (wants) =>
  (Array.isArray(wants) ? wants : []).map((w) => String(w ?? "").toLowerCase().trim()).filter((w) => /^[a-z][a-z0-9 -]{1,20}$/.test(w)).slice(0, 3);

/** Ready images from a vault folder, minus AI-refurbished files, posted media and media held for scheduled mass messages. */
export function poolFrom(media, skip) {
  return media
    .filter((m) => m.status === "ready" && m.mediaType === "image" && !isAiRefurbished(m) && !skip.has(m.uuid))
    .map((m) => {
      const level = photoLevel(m);
      const tagged = [...(m.tags?.tags ?? []), ...(m.tags?.nsfwCategory ?? [])].some((t) => t.toLowerCase() === "nudes");
      // The description decides when there is one; the tag list only for a photo that has none.
      return { uuid: m.uuid, name: String(m.name ?? "").trim(), createdAt: Date.parse(m.createdAt ?? "") || 0, nude: level == null ? tagged : level >= 2, level, shows: photoShows(m), text: describe(m), suggestedUsd: m.recommendedPrice > 0 ? Math.round(m.recommendedPrice / 100) : null };
    });
}

/**
 * Owner, 11 Nov 2026: vivid-prawn-53 (the top spender) only gets photos added to the vault from 10 Nov 2026 on; nothing older,
 * free or paid. Photos with no readable date are left out for him too.
 */
export const PHOTO_FROM_BY_FAN = {
  "94ca4ee5-48c5-47ef-94a3-28b2ee170af6": Date.parse("2026-11-10T00:00:00Z"),
  // Martin28 (owner, 18 Nov 2026): same cut-off as vivid-prawn-53.
  "d3fb9c02-f878-4d89-b9df-5031c1d4c989": Date.parse("2026-11-10T00:00:00Z"),
};

/** The pool for one fan: his photo cut-off date applied to every list, if he has one. */
export function poolForFan(pool, fanUuid) {
  const from = PHOTO_FROM_BY_FAN[fanUuid];
  if (!pool || !from) return pool;
  const keep = (list) => (list ?? []).filter((p) => p.createdAt >= from);
  return { ...pool, free: keep(pool.free), ppv: keep(pool.ppv), cheap: keep(pool.cheap), vipExtra: [], sets: (pool.sets ?? []).map((s) => ({ ...s, photos: keep(s.photos) })) };
}

/** Media of every vault folder named "free <something>" (owner, 24 Nov 2026), newest folder first. Never throws. */
export async function freshFolderMedia(api) {
  const folders = await Promise.resolve().then(() => api.listFolders()).catch(() => []);
  const names = (folders ?? []).filter((f) => /^free\s+\S/i.test(String(f.name ?? "").trim())).sort((a, b) => Date.parse(b.createdAt ?? "") - Date.parse(a.createdAt ?? ""));
  return Promise.all(names.map((f) => Promise.resolve().then(() => api.listFolderMedia(f.name)).catch(() => [])));
}

export const FIRST_PPV_FOLDER = "ppv_first_ones_cheaper";

/**
 * Owner, 29 Dec 2026: the paid singles sit in one folder per price level, lowest first: "PPV first_ones_cheaper", "PPV dressed",
 * "PPV half-dressed", "PPV no-dressed", "PPV highest price". The "ppv N (...)" set folders are not part of this.
 */
export const PPV_LEVELS = [
  { tier: 1, key: "first", name: "PPV first_ones_cheaper", match: /^ppv[\s_-]+first/i },
  { tier: 2, key: "dressed", name: "PPV dressed", match: /^ppv[\s_-]+dressed$/i },
  { tier: 3, key: "half", name: "PPV half-dressed", match: /^ppv[\s_-]+half[\s_-]?dressed$/i },
  { tier: 4, key: "nude", name: "PPV no-dressed", match: /^ppv[\s_-]+(no|not|un)[\s_-]?dressed$/i },
  { tier: 5, key: "highest", name: "PPV highest price", match: /^(ppv[\s_-]+highest.*|ppv)$/i },
];
export const tierOf = (key) => PPV_LEVELS.find((l) => l.key === key)?.tier ?? null;
export const tierName = (tier) => PPV_LEVELS.find((l) => l.tier === tier)?.name ?? "";

/** The photos of the price level asked for, or of the nearest level that has one (the lower one on a tie). */
export function atTier(list, tier) {
  if (!list.length) return list;
  const best = list.map((p) => p.tier ?? 5).sort((a, b) => Math.abs(a - tier) - Math.abs(b - tier) || a - b)[0];
  return list.filter((p) => (p.tier ?? 5) === best);
}

/** The media of each price level. A level folder that is listed must be readable; with none listed, the old "ppv" names are read. */
async function ppvLevelMedia(api) {
  const folders = await Promise.resolve().then(() => api.listFolders()).catch(() => []);
  const found = [];
  for (const f of folders ?? []) {
    const level = PPV_LEVELS.find((l) => l.match.test(String(f.name ?? "").trim()));
    if (level) found.push({ tier: level.tier, folder: f.name });
  }
  if (found.length) return Promise.all(found.map(async ({ tier, folder }) => ({ tier, media: await api.listFolderMedia(folder) })));
  const [ppv, cheap] = await Promise.all([api.listFolderMedia("ppv"), api.listFolderMedia(FIRST_PPV_FOLDER).catch(() => [])]);
  return [{ tier: 5, media: ppv }, { tier: 1, media: cheap }];
}

/** The photos the sell phase may use: ready images in the vault folders "free" and "ppv", minus the "AI Images" folder. */
export async function buildPool(api) {
  const [free, levels, ai, posted, scheduled] = await Promise.all([
    api.listFolderMedia("free"),
    ppvLevelMedia(api),
    // Owner may delete or rename optional folders (6 Nov 2026: optional folders were gone and a 404 there
    // broke the whole pool, so no fan got any photo for hours). Only "free" and the paid level folders are required.
    api.listFolderMedia("AI Images").catch(() => []),
    api.listPostedMedia(),
    api.listScheduledMassMedia(),
  ]);
  // Highest level first, so a photo sitting in two level folders counts at the higher one.
  const ranked = [...levels].sort((a, b) => b.tier - a.tier);
  const tiers = new Map();
  for (const l of ranked) for (const m of l.media) if (!tiers.has(m.uuid)) tiers.set(m.uuid, { tier: l.tier, media: m });
  const paid = [...tiers.values()];
  const ppv = paid.filter((p) => p.tier > 1).map((p) => p.media);
  const cheap = paid.filter((p) => p.tier === 1).map((p) => p.media);
  const skip = new Set([...ai.map((m) => m.uuid), ...posted, ...scheduled]);
  // Owner, 24 Nov 2026: a vault folder named "free <date>" (e.g. "free 23.11") holds new, fresh photos for free sends; they go out
  // before the older "free" folder (pickPhoto prefers `fresh`). Optional: a missing or unreadable folder changes nothing.
  const [freshMedia, selfies, setFolders] = await Promise.all([freshFolderMedia(api), selfieFolderMedia(api), ppvSetFolderMedia(api)]);
  // Owner, 8 Dec 2026: Fanvue's automatic welcome sends "incomer_welcome" free to new fans, so it is never sold or sent again,
  // whichever paid folder holds it.
  for (const m of [...ppv, ...cheap, ...setFolders.flatMap((f) => f.media)]) if (isWelcomePhoto(m.name)) skip.add(m.uuid);
  // Owner, 3 Dec 2026: the "ppv N (...)" folders are paid sets, sent whole; their photos (and the folder's "preview" file) never go out free.
  const setIds = new Set(setFolders.flatMap((f) => f.media.map((m) => m.uuid)));
  // Owner, 28 Nov 2026 ("we should only send the ppv as ppv - never free"): a photo that sits in "ppv" never goes out free: not as a
  // free photo, gift, selfie, set or pack preview.
  const ppvIds = new Set([...ppv, ...cheap].map((m) => m.uuid));
  const freeFrom = (media) => poolFrom(media, skip).filter((p) => !ppvIds.has(p.uuid) && !setIds.has(p.uuid));
  const fresh = freeFrom(freshMedia.flat()).map((p) => ({ ...p, fresh: true }));
  const freshIds = new Set(fresh.map((p) => p.uuid));
  // Owner, 28 Nov 2026 ("we shouldn't send free photos as ppv"): a photo that sits in a free folder ("free", "free <date>", selfie) is
  // never priced, whatever other folder it is also in (one that is also in "ppv" so goes out neither way). Supersedes the 6 Nov VIP
  // fallback to free photos.
  const givenFree = new Set([...free, ...freshMedia.flat(), ...selfies.flat()].map((m) => m.uuid));
  const paidOnly = (list) => poolFrom(list, skip).filter((p) => !givenFree.has(p.uuid)).map((p) => ({ ...p, tier: tiers.get(p.uuid)?.tier }));
  const ppvPool = paidOnly(ppv);
  const sets = setFolders
    .map(({ label, folder, media }) => {
      const items = poolFrom(media, skip);
      const preview = items.find((p) => isSetPreview(p.name)) ?? null;
      return { label, folder, preview, photos: items.filter((p) => p !== preview) };
    })
    .filter((s) => s.photos.length);
  // Owner, 3 Dec 2026: no top-up from the warm-up folders any more (VIP_EXTRA_FOLDERS); the level singles and the sets are all that is sold.
  return { free: [...fresh, ...freeFrom(free).filter((p) => !freshIds.has(p.uuid))], ppv: ppvPool, cheap: paidOnly(cheap), vipExtra: [], ppvIds, sets, setIds };
}

/**
 * He asks for a plain selfie, her face or how she looks (Serbian/Croatian in Latin and Cyrillic, and English): "jedan obican selfi",
 * "napravi mi selfi da te vidim", "send a selfie", "show me your face". Not a bolder ask: that is the sale.
 */
export const asksForSelfie = (text) =>
  /(selfi|selfie|селфи|сефли|\byour face\b|\bhow you look\b|tvoje lice|lice tvoje|kako izgleda[sš]|како изгледаш|tvoj[ue]? (fac|lic)|obi[cč]n[au]? slik|normaln[au]? slik|prirodn[au]? slik|\bnatural (pic|photo)|\bnormal (pic|photo))/iu.test(String(text ?? ""));

/** The plain selfie folder(s), spelling of the owner's folder included. */
export const isSelfieFolder = (name) => /^(selfies?|selife)$/i.test(String(name ?? "").trim());

/** Owner, 8 Dec 2026: the free welcome photo, by file name ("incomer_welcome", a re-upload "incomer_welcome (1)" too). */
export const isWelcomePhoto = (name) => /^incomer_welcome(\s*\(\d+\))?$/i.test(String(name ?? "").trim());

/** Owner, 3 Dec 2026: the file named exactly "preview" in a set folder is that set's free preview. */
export const isSetPreview = (name) => /^preview$/i.test(String(name ?? "").trim());

/** Every "ppv N (...)" set folder with its media. Never throws; an unreadable folder is left out. */
async function ppvSetFolderMedia(api) {
  const folders = await Promise.resolve().then(() => api.listFolders()).catch(() => []);
  const named = (folders ?? []).filter((f) => ppvSetLabel(f.name) !== null);
  const read = await Promise.all(named.map((f) => Promise.resolve().then(() => api.listFolderMedia(f.name)).then((media) => ({ label: ppvSetLabel(f.name), folder: f.name, media })).catch(() => null)));
  return read.filter(Boolean);
}

async function selfieFolderMedia(api) {
  const folders = await Promise.resolve().then(() => api.listFolders()).catch(() => []);
  const named = (folders ?? []).filter((f) => isSelfieFolder(f.name));
  return Promise.all(named.map((f) => Promise.resolve().then(() => api.listFolderMedia(f.name)).catch(() => [])));
}


/** The single paid photos he can still be sold, all from "ppv": never offered first, then ones he was offered and never bought. */
export function paidCandidates(pool, h, vip, level) {
  // Owner, 29 Dec 2026: a never-paid fan who could spend more may get a bolder level at once, when the model names it.
  const starter = (h.firstBuyer ?? (!vip && !h.bought)) && !((tierOf(level) ?? 0) >= 3);
  // Owner, 26 Dec 2026: a fan who never paid is offered the "ppv_first_ones_cheaper" photos first; after a purchase, only "ppv".
  if (starter) {
    const cheap = (pool.cheap ?? []).filter((p) => !h.seen.has(p.uuid));
    const fresh = cheap.filter((p) => !h.offeredBefore.has(p.uuid));
    if (cheap.length) return fresh.length ? fresh : cheap;
  }
  // Never offered first; then paid photos he was offered before and never bought (owner, 26 Nov 2026).
  let ppv = pool.ppv.filter((p) => !h.seen.has(p.uuid));
  // A fan who never paid and has no cheaper one left gets the lowest level there is (owner, 29 Dec 2026).
  if (starter) ppv = atTier(ppv, 1);
  const neverOffered = ppv.filter((p) => !h.offeredBefore.has(p.uuid));
  if (neverOffered.length) return neverOffered;
  return ppv; // owner, 3 Dec 2026: no warm-up folder top-up any more
}

/**
 * Owner, 3 Dec 2026: a multi-photo paid message is always one whole "ppv N (...)" set: every photo of that folder he does not have,
 * nothing from any other folder. The folder's file named "preview" goes in front, unlocked, when he has not seen it; no "preview"
 * file means no preview. Sets with no photo ever offered to him first; then the best match for nude and what he asked. Null when no
 * set has a photo left for him.
 */
export function pickSet(pool, h, nude, random, wants = []) {
  let options = (pool.sets ?? [])
    .map((set) => ({ set, photos: set.photos.filter((p) => !h.seen.has(p.uuid)) }))
    .filter((o) => o.photos.length);
  if (!options.length) return null;
  const fresh = options.filter((o) => o.photos.every((p) => !h.offeredBefore.has(p.uuid)));
  if (fresh.length) options = fresh;
  if (nude) {
    const nudeSets = options.filter((o) => o.photos.some((p) => p.nude));
    if (nudeSets.length) options = nudeSets;
  }
  if (wants.length) {
    const score = (o) => Math.max(0, ...o.photos.map((p) => wantScore(p, wants)));
    const best = Math.max(0, ...options.map(score));
    if (best > 0) options = options.filter((o) => score(o) === best);
  }
  const chosen = options[Math.floor(random() * options.length)];
  const preview = chosen.set.preview && !h.seen.has(chosen.set.preview.uuid) ? chosen.set.preview.uuid : null;
  return { preview, photos: inSetOrder(chosen.photos, random).map((p) => p.uuid), set: { label: chosen.set.label, folder: chosen.set.folder } };
}

/**
 * Owner, 31 Dec 2026 (order bump): the next one or two photos of one set, in the set's order, for a fan who has bought before. Sets
 * he has nothing of come first, and sets that still have a photo left after this one, so the rest can follow as the next step.
 * Same result shape as pickSet, plus `left` (how many of that set stay for later). Null when no set has that many left for him.
 */
export function pickSetPart(pool, h, count, nude, random, wants = []) {
  let options = (pool.sets ?? [])
    .map((set) => ({ set, unseen: inSetOrder(set.photos.filter((p) => !h.seen.has(p.uuid)), random) }))
    .filter((o) => o.unseen.length >= count);
  const prefer = (test) => {
    const some = options.filter(test);
    if (some.length) options = some;
  };
  prefer((o) => o.unseen.length > count);
  prefer((o) => o.unseen.length === o.set.photos.length);
  // Only the photos that would go out decide whether the part fits what he asked.
  const part = pickSet({ sets: options.map((o) => ({ ...o.set, photos: o.unseen.slice(0, count) })) }, h, nude, random, wants);
  if (!part) return null;
  return { ...part, left: options.find((o) => o.set.folder === part.set.folder).unseen.length - part.photos.length };
}

/** How long after buying part of a set he is offered the rest of it (Claude's setting). */
export const FINISH_SET_DAYS = 7;
/**
 * Owner, 31 Dec 2026 (upsell, "finish the set"): the set his newest set purchase came from, when he has only part of it: how many he
 * bought, the ones left in order, what he paid and when. `offered`: the rest went to him locked after that and stayed locked.
 * Null when there is nothing to finish, or the rest went out in the last 24 hours. Messages are newest first.
 */
export function unfinishedSet(pool, newestFirst, fanUuid, h, now) {
  const buys = newestFirst
    .filter((m) => m.sender?.uuid !== fanUuid && m.pricing && m.purchasedAt && m.mediaUuids?.length)
    .map((m) => ({ m, at: Date.parse(m.purchasedAt) || 0 }))
    .sort((a, b) => b.at - a.at);
  const bought = new Set(buys.flatMap(({ m }) => m.mediaUuids));
  for (const { m, at } of buys) {
    if (now - at > FINISH_SET_DAYS * DAY_MS) return null;
    const set = (pool?.sets ?? []).find((s) => s.photos.some((p) => m.mediaUuids.includes(p.uuid)));
    if (!set) continue;
    const photos = inSetOrder(set.photos.filter((p) => !h.seen.has(p.uuid)), () => 0);
    // A photo of the rest that sits locked with him from the last 24 h counts as seen: the rest is already on offer.
    if (!photos.length || set.photos.some((p) => h.seen.has(p.uuid) && !bought.has(p.uuid) && (h.open ?? []).some((o) => o.uuids.includes(p.uuid)))) return null;
    return {
      set: { label: set.label, folder: set.folder },
      photos: photos.map((p) => p.uuid),
      preview: set.preview && !h.seen.has(set.preview.uuid) ? set.preview.uuid : null,
      got: set.photos.filter((p) => bought.has(p.uuid)).length,
      usd: (m.pricing?.USD?.price ?? 0) / 100,
      count: Math.max(1, m.mediaUuids.length - (m.mediaPreviewUuid ? 1 : 0)),
      at,
      offered: newestFirst.some((o) => o.sender?.uuid !== fanUuid && o.pricing && !o.purchasedAt && (Date.parse(o.sentAt) || 0) > at && photos.some((p) => o.mediaUuids?.includes(p.uuid))),
    };
  }
  return null;
}

const PRICE_WORD = /\$\s?(\d{1,4})(?![\d.,]*\d)|(?<![\d.,])(\d{1,4})\s?(?:\$|usd\b|dollars?\b|bucks\b|dolar\p{L}*|долар\p{L}*)/giu;
/** Owner, 31 Dec 2026 (order bump): a line that names two prices, one photo or two: { one, two } in dollars, else null. */
export function priceChoice(text) {
  const found = [...new Set([...String(text ?? "").matchAll(PRICE_WORD)].map((m) => Number(m[1] ?? m[2])))];
  return found.length === 2 ? { one: Math.min(...found), two: Math.max(...found) } : null;
}

export const CHOICE_HOURS = 24;
/** Her newest one-or-two choice of the last 24 h; `open` while no paid photo of hers followed it. Null when there is none. */
export function lastChoice(newestFirst, fanUuid, now) {
  let open = true;
  for (const m of newestFirst) {
    if (now - (Date.parse(m.sentAt) || 0) > CHOICE_HOURS * 3600_000) return null;
    if (m.sender?.uuid === fanUuid || m.type !== "SINGLE_RECIPIENT") continue;
    if (m.pricing) open = false;
    else if (!m.hasMedia && priceChoice(m.text)) return { ...priceChoice(m.text), open };
  }
  return null;
}

/**
 * Owner, 6 Dec 2026: in a set, a file named with a number says where it goes: "1" is the first locked photo after the preview, then
 * "2" and so on. Photos without a number follow in the order they were uploaded (31 Dec 2026: a set may be sold in parts, so its
 * order must be the same every time); in any order when that is the same too.
 */
export function inSetOrder(photos, random) {
  // Up to three digits, so camera names like "7277810_Image0" never count; "2 (1)" is a re-upload of "2".
  const place = (p) => Number(/^(\d{1,3})(?:\s*\(\d+\))?$/.exec(String(p.name ?? "").trim())?.[1] ?? 1000);
  return photos
    .map((p) => ({ p, place: place(p), tie: random() }))
    .sort((a, b) => a.place - b.place || (a.p.createdAt || 0) - (b.p.createdAt || 0) || a.tie - b.tie)
    .map((x) => x.p);
}

/** A set folder is "ppv 3" or "ppv 3 (what it shows)" (29 Nov 2026): the text in brackets, "" without one, null for any other folder. */
export function ppvSetLabel(name) {
  const m = /^ppv\s+\d+\s*(?:\((.*)\))?$/i.exec(String(name ?? "").trim());
  return m ? (m[1] ?? "").trim() : null;
}

/** What photos this fan already got, from his chat (newest first). Mass messages that reached him count too. */
export function salesHistory(messages, fanUuid, now, rules) {
  // freeStreak: free photo messages to him since the newest paid one, within FREE_STREAK_HOURS (chat review, 14 Nov 2026).
  // lastBoughtSingleUsd: the price of the newest single paid photo he bought.
  const h = { seen: new Set(), offeredBefore: new Set(), freePhotos: 0, paidPhotos: 0, paidPacks: 0, bought: 0, lastFreeAt: null, lastPaidAt: null, firstPaidAt: null, openPaid: 0, freeStreak: 0, lastBoughtSingleUsd: null, unboughtRun: 0, lastUnboughtSingleUsd: null, offers: [], unboughtPacks: 0, lastUnboughtUsd: null, freeLastHour: 0, lastBoughtAt: null, recentSeen: new Set(), lastFanAt: null,
    // Review, 28 Nov 2026: lastBought = his newest purchase { usd, count, at }; freeLastDay = free photo messages in 24 h; paidDays = days
    // with a paid offer; open = his unopened paid offers, newest first; lastOfferUsd = the price of the newest paid offer;
    // joinedAt = when he last subscribed, followed or subscribed again.
    lastBought: null, freeLastDay: 0, paidDays: 0, open: [], lastOfferUsd: null, joinedAt: null };
  const paidDaySet = new Set();
  let streakOpen = true;
  let unboughtOpen = true; // counting his newest paid offers until the first one he bought
  for (const m of messages) {
    if (m.sender.uuid === fanUuid) h.lastFanAt = Math.max(h.lastFanAt ?? 0, Date.parse(m.sentAt) || 0);
    if (JOINED.test(String(m.type ?? ""))) h.joinedAt = Math.max(h.joinedAt ?? 0, Date.parse(m.sentAt) || 0);
    if (m.sender.uuid === fanUuid || !m.mediaUuids?.length) continue;
    const at = Date.parse(m.sentAt) || 0;
    const recent = now - at < rules.openPpvDays * DAY_MS;
    // Sales check, 4 Dec 2026 (liable-zebra-330, a top spender): he came back after unsubscribing and was reminded of two $3 locks from
    // before he left instead of getting a fresh offer. Paid offers from before his newest join are history, not open locks.
    const beforeJoin = Boolean(h.joinedAt) && at < h.joinedAt;
    const oneToOne = m.type === "SINGLE_RECIPIENT";
    if (now - at < FREE_STREAK_HOURS * 3600_000) m.mediaUuids.forEach((u) => h.recentSeen.add(u));
    if (oneToOne && streakOpen) {
      if (m.pricing || now - at > FREE_STREAK_HOURS * 3600_000) streakOpen = false;
      else {
        h.freeStreak++;
        if (now - at < FREE_HOUR_MS) h.freeLastHour++;
      }
    }
    if (m.pricing) {
      const cents = m.pricing?.USD?.price;
      if (oneToOne && m.purchasedAt && m.mediaUuids.length === 1 && h.lastBoughtSingleUsd == null && cents != null) h.lastBoughtSingleUsd = cents / 100;
      if (oneToOne && unboughtOpen) {
        if (m.purchasedAt || !recent || beforeJoin) unboughtOpen = false;
        else {
          if (h.unboughtRun === 0 && m.mediaUuids.length === 1 && cents != null) h.lastUnboughtSingleUsd = cents / 100;
          if (h.unboughtRun === 0 && cents != null) h.lastUnboughtUsd = cents / 100;
          if (m.mediaUuids.length > 1) h.unboughtPacks++;
          h.unboughtRun++;
        }
      }
      const photos = Math.max(1, m.mediaUuids.length - (m.mediaPreviewUuid ? 1 : 0));
      if (oneToOne) {
        h.paidPhotos++;
        if (m.mediaUuids.length > 1) h.paidPacks++; // owner, 13 Nov 2026: a paid message with several photos is a pack
        h.lastPaidAt = Math.max(h.lastPaidAt ?? 0, at);
        if (cents != null && h.offers.length < 8) h.offers.push({ usd: cents / 100, count: photos, at, boughtAt: m.purchasedAt ? Date.parse(m.purchasedAt) || at : null });
        h.firstPaidAt = Math.min(h.firstPaidAt ?? at, at);
        paidDaySet.add(new Date(at).toISOString().slice(0, 10));
        if (h.lastOfferUsd == null && cents != null) h.lastOfferUsd = cents / 100;
      }
      if (m.purchasedAt) {
        h.bought++;
        const boughtAt = Date.parse(m.purchasedAt) || at;
        h.lastBoughtAt = Math.max(h.lastBoughtAt ?? 0, boughtAt);
        if (oneToOne && cents != null && (!h.lastBought || boughtAt > h.lastBought.at)) h.lastBought = { usd: cents / 100, count: photos, at: boughtAt };
        m.mediaUuids.forEach((u) => h.seen.add(u));
      } else {
        if (oneToOne && recent && !beforeJoin) h.openPaid++;
        if (oneToOne && recent && !beforeJoin && cents != null && h.open.length < 6) h.open.push({ usd: cents / 100, at, count: photos, uuids: m.mediaUuids.filter((u) => u !== m.mediaPreviewUuid) });
        // Owner, 26 Nov 2026: a paid photo he never bought was never unlocked, so he has not seen it: after REOFFER_COOLDOWN_HOURS it may
        // be offered again (paid only). A pack's free preview he did see. Was: blocked for openPpvDays (7 days).
        const fresh = now - at < REOFFER_COOLDOWN_HOURS * 3600_000;
        m.mediaUuids.forEach((u) => (u === m.mediaPreviewUuid || fresh ? h.seen : h.offeredBefore).add(u));
      }
    } else {
      if (oneToOne) {
        h.freePhotos++;
        h.lastFreeAt = Math.max(h.lastFreeAt ?? 0, at);
        if (now - at < DAY_MS) h.freeLastDay++;
      }
      m.mediaUuids.forEach((u) => h.seen.add(u));
    }
  }
  for (const u of h.seen) h.offeredBefore.delete(u);
  h.paidDays = paidDaySet.size;
  h.now = now;
  return h;
}

const JOINED = /^AUTOMATED_(NEW_(FOLLOWER|SUBSCRIBER|FREE_TRIAL)|RE_?SUBSCRIBED)/;

/** Every photo list of the pool, the set photos and set previews included. */
export const poolLists = (pool) => [pool?.ppv ?? [], pool?.cheap ?? [], pool?.free ?? [], pool?.vipExtra ?? [], ...(pool?.sets ?? []).flatMap((s) => [s.photos, s.preview ? [s.preview] : []])];

/** A pool photo by its id, from any list of the pool. */
export function poolItem(pool, uuid) {
  for (const list of poolLists(pool)) for (const p of list ?? []) if (p.uuid === uuid) return p;
  return null;
}

/** How he answered her newest prices, newest first: what he paid and how fast, and what stayed locked. */
export function priceAnswers(offers = [], now) {
  const span = (ms) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 90 * 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 3600_000)} h`);
  return offers
    .map((o) => `$${o.usd}${o.count > 1 ? ` pack of ${o.count}` : ""} ${o.boughtAt ? `bought after ${span(o.boughtAt - o.at)}` : `still locked after ${span(now - o.at)}`}`)
    .join("; ");
}

/**
 * His own price level in whole dollars: the higher of his average tip and his average paid message (subscriptions do not count).
 * 19 Nov 2026 review: a fan with $90 spent, mostly tips of about $7, was offered $3-6 singles because only his last bought single counted.
 */
export function priceAnchorUsd(insights) {
  const src = insights?.spending?.sources ?? {};
  const avg = (k) => ((src[k]?.netCount ?? 0) > 0 ? (src[k].netAverage ?? 0) / 100 : 0);
  return Math.round(Math.max(avg("tip"), avg("message")));
}

/**
 * When her newest surprise gift to a buyer went out (ms), or null: one photo of the free stock, sent within POST_BUY_FREE_HOURS after a
 * purchase with no paid offer in between. Selfies, scene photos and unlocked paid photos (tips, make-goods) are no gift in this sense.
 */
export function lastGiftAt(pool, messages, fanUuid) {
  const free = new Set((pool?.free ?? []).map((p) => p.uuid));
  const hers = messages.filter((m) => m.sender?.uuid !== fanUuid && m.type === "SINGLE_RECIPIENT" && m.mediaUuids?.length);
  const paid = hers.filter((m) => m.pricing).map((m) => ({ at: Date.parse(m.sentAt) || 0, boughtAt: Date.parse(m.purchasedAt ?? "") || 0 }));
  const gifts = hers
    .filter((m) => !m.pricing && m.mediaUuids.length === 1 && free.has(m.mediaUuids[0]))
    .map((m) => Date.parse(m.sentAt) || 0)
    .filter((at) => {
      const buy = Math.max(0, ...paid.map((p) => p.boughtAt).filter((b) => b && b < at));
      return buy && at - buy < POST_BUY_FREE_HOURS * 3600_000 && !paid.some((p) => p.at > buy && p.at < at);
    });
  return gifts.length ? Math.max(...gifts) : null;
}

/** Whether his newest purchase still holds free photos back: bought in the last POST_BUY_FREE_HOURS, no paid offer since. */
export const postBuyHold = (h, now) => Boolean(h.lastBoughtAt) && now - h.lastBoughtAt < POST_BUY_FREE_HOURS * 3600_000 && !(h.lastPaidAt > h.lastBoughtAt);

/** Why this photo may not go out now, or null when it may. */
/**
 * Owner, 28 Dec 2026 (excellent-krill-74 bought $9, then left $12, $10 and $9 locked): when a buyer leaves two offers in a row locked,
 * one free photo goes out to keep him engaged, teased and interested, and the sale is tried again once he warms to it.
 */
export const RESCUE_AFTER_UNBOUGHT = 2;
// Owner, 28 Dec 2026 (a fan bought once, got a bigger lock at once and went quiet): after his first purchase one locked offer
// is enough, once it has sat TEASE_AFTER_MS (Claude's setting).
export const TEASE_AFTER_MS = 10 * 60_000;
const rescueAfter = (h) => (h.bought === 1 ? 1 : RESCUE_AFTER_UNBOUGHT);
/** True while that free photo is owed: none has gone to him since the second of the locked offers. */
export const rescueDue = (h) =>
  h.bought > 0 && h.unboughtRun >= rescueAfter(h) && !(h.unboughtRun < RESCUE_AFTER_UNBOUGHT && h.now - h.offers[0]?.at < TEASE_AFTER_MS) && !(h.lastFreeAt > h.offers[h.unboughtRun - rescueAfter(h)]?.at);
/** He wrote after a free photo that followed her newest locked offer: time to fight for the sale again. */
export const freeWarmed = (h) => h.bought > 0 && h.unboughtRun >= rescueAfter(h) && h.lastFreeAt > h.offers[0]?.at && h.lastFanAt > h.lastFreeAt;

export function photoRefusal(kind, h, now, priceUsd, rules, firstBuyer = false) {
  // Owner, 28 Dec 2026: a buyer who says he has seen it
  // already gets a different free photo. h.seenComplaint is set by send_photo from his own words.
  if (kind === "free" && (h.seenComplaint || rescueDue(h))) return null; // it passes the streak, hour, day, post-buy and locked-offer holds
  // Owner, 10 Nov 2026: a fan who never paid gets a few free photos, then a small first unlock instead of more free ones.
  // Owner, 17 Nov 2026: no fixed price or format for the first unlock any more; the model decides it per fan (small and easy).
  if (firstBuyer && kind === "free" && rules.freeBeforeFirstBuy != null && h.freePhotos >= rules.freeBeforeFirstBuy)
    return `He has had ${h.freePhotos} free photos and never paid. No more free ones: his next photo is his small, easy paid first unlock (one paid single, priced for him).`;
  const isPack = kind === "pack";
  if (kind === "pack") kind = "paid";
  // Owner, 4 Dec 2026: the warm-up for a fan who never paid may be several free photos (rules.freeBeforeFirstBuy caps them).
  const warmUp = firstBuyer && rules.freeBeforeFirstBuy != null;
  const streakLimit = warmUp ? Math.max(h.freeStreakLimit ?? MAX_FREE_STREAK, rules.freeBeforeFirstBuy) : (h.freeStreakLimit ?? MAX_FREE_STREAK);
  const hourLimit = warmUp ? Math.max(h.freeHourLimit ?? FREE_PER_HOUR, FIRST_BUYER_FREE_PER_HOUR) : (h.freeHourLimit ?? FREE_PER_HOUR);
  if (kind === "free" && h.freeStreak >= streakLimit)
    return `He has had ${h.freeStreak} free photo messages in a row with no paid offer after them. No more free ones now: send a paid single of what he asked for, priced from what he has paid, no free photo after he buys.`;
  if (kind === "free" && h.freeLastHour >= hourLimit)
    return `He has had ${h.freeLastHour} free photos in the last hour with no paid offer after them. No more free ones now: if he is warm, this photo is the priced step (send_photo kind paid or send_ppv_pack, his own words as the caption). If a paid offer is refused too, answer in words only.`;
  // fv-17 check, 28 Nov 2026: a $0 fan who asked for something free twice got only the locked offer and went quiet. One who never had a free
  // photo may get one next to the locked offer (owner, 26 Nov: two free, then paid); the 30-minute wait is for fans who already had free ones.
  const neverHadFree = firstBuyer && (h.freePhotos ?? 0) === 0;
  // instant-barracuda-457, 10 Dec 2026: he asked three times for "jedan obican selfi", the locked $4 offer refused send_selfie each time,
  // the bot promised "dobices ga od mene" and the owner sent it by hand. A plain selfie ask (h.plainAsk) is never held by a locked offer.
  if (kind === "free" && !h.thanks && !neverHadFree && !h.plainAsk && (h.unboughtRun ?? 0) >= 1 && h.lastPaidAt && now - h.lastPaidAt < FREE_AFTER_UNBOUGHT_MINUTES * 60_000)
    return `Your paid offer from ${Math.max(1, Math.round((now - h.lastPaidAt) / 60_000))} min ago is still locked. No free photo now: a free one next to it teaches him to wait. Answer what he said in words and mention the locked one only if he brings it up.`;
  if (kind === "free" && !h.thanks && (h.freeLastDay ?? 0) >= (h.freeDayLimit ?? FREE_PER_DAY))
    return `He has had ${h.freeLastDay} free photos in the last 24 hours. No more free ones today: free photos after every ask teach him to wait instead of unlocking. If he is warm, the next photo is a priced one that answers what he asked for; otherwise answer in words.`;
  if (kind === "free" && !h.tipThanks && !h.plainAsk && h.giftAt && !(h.lastPaidAt > h.giftAt))
    return "He already got a surprise photo from you after his last purchase. Nothing else is free until your next paid offer has gone out: when he is warm or asks for more, the next photo is that offer; otherwise answer in words.";
  if (kind === "free" && !h.tipThanks && !h.gift && postBuyHold(h, now))
    return "He bought from you recently. No free photo after a purchase: when he is warm or asks for more, the next photo is a priced step that answers him (his own words as the caption); otherwise answer in words.";
  if (kind === "free") {
    if (h.lastFreeAt && now - h.lastFreeAt < rules.freePhotoDays * DAY_MS)
      return `He got a free photo in the last ${rules.freePhotoDays} days. No new one yet.`;
    return null;
  }
  // Owner, 28 Nov 2026: no minimum chat age before the first paid offer (was 10 minutes, 26 Nov). Whether he is ready is the model's call.
  // Owner, 29 Nov 2026: "there shouldn't be any limit ... our main purpose is to sell as much as possible". No price cap of any kind:
  // the first-offer cap, the post-purchase cap, the step-up ceiling over his last single and the cap at his unbought single are gone.
  // Only a whole-dollar price of at least the minimum is checked. The price is the model's call, as high as it judges he will pay.
  if (!Number.isInteger(priceUsd) || priceUsd < rules.minPriceUsd)
    return `Choose a whole-dollar price of at least ${rules.minPriceUsd}.`;
  // Owner, 10 Dec 2026: "we should send new offer - old offers do not change anything". No unopened offer, however recent or however
  // many, holds the next one: the 20-minute gap, the judge-first holds, the five-lock stop and the forced format switch are gone.
  if (h.lastPaidAt && now - h.lastPaidAt < rules.paidPhotoHours * 3600_000) return `He got a paid photo in the last ${rules.paidPhotoHours} hours. No new one yet.`;
  return null;
}

export function spentRefusal(insights, h) {
  const sources = Object.entries(insights.spending?.sources ?? {});
  const spent = sources.filter(([k]) => k !== "subscription" && k !== "renewal").reduce((n, [, v]) => n + (v.netTotal ?? 0), 0);
  return spent > 0 || h.bought > 0 ? "He has bought content or tipped before: never stop answering a fan who has spent money on you." : null;
}

/**
 * Owner, 6 Nov 2026: the replier may stop answering a fan it judges will never buy, but only after it really tried.
 * Why he may not be dropped yet, or null when he may. Hard limits only; whether he is a lost cause is the model's call.
 */
export function notBuyingRefusal(insights, h, now, rules, { vip, noSale, followUp = false, payTrouble = false, toldToStop = false, cannotPay = false, wontBuy = false } = {}) {
  if (vip) return "He is a VIP: never stop answering him.";
  // Owner, 10 Dec 2026: a never-paid fan who told her to stop goes to "ignore" at once; only money he has spent protects him.
  // Owner, 25 Dec 2026: the same for a never-paid fan who says he cannot pay.
  // Owner, 27 Dec 2026: the same for a never-paid fan who says plainly that he will not buy.
  if (toldToStop || cannotPay || wontBuy) return !insights ? "Could not read what he has spent. Keep answering." : spentRefusal(insights, h);
  if (noSale) return "He may not be sold to right now, so you cannot judge whether he would buy. Keep answering.";
  // Review, 28 Nov 2026: fans were dropped right after "I'll send you something small", after saying their card fails, hours after
  // subscribing again, and after five offers that all came on one day.
  if (followUp) return "He has not written since your last message, so there is nothing to stop. Judge him when he next writes.";
  if (payTrouble) return "He told you he could not pay (card, money, or how unlocking works). That is payment trouble, not a refusal: help him with the one step that fits and keep answering.";
  if (h.joinedAt && now - h.joinedAt < RETRY_AFTER_JOIN_DAYS * DAY_MS)
    return `He subscribed, followed or came back less than ${RETRY_AFTER_JOIN_DAYS} days ago. That is a fresh start: answer him and give him one clean try (warmth first, one small offer on a sign from him).`;  if (!insights) return "Could not read what he has spent. Keep answering.";
  // Owner, 19 Nov 2026: "if the client refuses and we decide it's not a spender, we move him to ignore". A subscription (or its renewal) is not
  // buying content: only a fan who bought something else (a paid message, a tip) is protected from being stopped.
  const protectedBySpend = spentRefusal(insights, h);
  if (protectedBySpend) return protectedBySpend;
  const minOffers = rules.giveUpMinOffers ?? 3;
  if (h.paidPhotos < minOffers)
    return `He has had only ${h.paidPhotos} paid ${h.paidPhotos === 1 ? "offer" : "offers"} in this chat; at least ${minOffers} first. Keep going.`;
  const minDays = rules.giveUpMinDays ?? 3;
  if (!h.firstPaidAt || now - h.firstPaidAt < minDays * DAY_MS)
    return `His first paid offer is less than ${minDays} days old. Give him more time.`;
  if ((h.paidDays ?? 2) < 2) return "All his paid offers came on a single day. Offers on at least two different days first; keep going.";
  // Owner, 13 Nov 2026: sell more extensively to likely non-spenders so the ignore decision is easy. Before he is dropped he must have
  // seen both formats (a single photo and a pack with a free preview), unless he already had four offers.
  const singles = h.paidPhotos - (h.paidPacks ?? 0);
  if (h.paidPhotos < 4 && (singles < 1 || (h.paidPacks ?? 0) < 1))
    return `He has not yet been offered both a single paid photo and a pack with a free preview (${singles} single, ${h.paidPacks ?? 0} pack). Offer the missing kind first, then judge.`;
  return null;
}

// Review, 24 Nov 2026: three near-identical car selfies (one shoot, uploaded the same minute as three files) went to one fan in
// 33 minutes, and he said "you just sent me this one". Photos uploaded within this long of one he got lately count as the same scene.
export const SAME_SCENE_MS = 3 * 60_000;

/** The candidates not from the same upload batch as a photo he got in the last hours; all of them if none is left. */
export function apartFromRecent(candidates, pool, h) {
  const byId = new Map(poolLists(pool).flat().map((p) => [p.uuid, p.createdAt]));
  const times = [...(h.recentSeen ?? [])].map((u) => byId.get(u)).filter(Boolean);
  if (!times.length) return candidates;
  const apart = candidates.filter((p) => !p.createdAt || times.every((t) => Math.abs(t - p.createdAt) > SAME_SCENE_MS));
  return apart.length ? apart : candidates;
}

/** A random photo he has not seen. A paid photo he never opened may be offered again as a paid one. */
export function pickPhoto(pool, kind, h, nude, random, vip = false, wants = [], level) {
  const candidates = apartFromRecent(
    kind === "paid" ? paidCandidates(pool, h, vip, level) : pool.free.filter((p) => !h.seen.has(p.uuid) && !h.offeredBefore.has(p.uuid)),
    pool,
    h,
  );
  // Owner, 24 Nov 2026: the new "free <date>" folder goes first; the older "free" photos only when it has none left for him.
  const fresh = candidates.filter((p) => p.fresh);
  const pool0 = kind !== "paid" && fresh.length ? fresh : candidates;
  const preferred = nude ? pool0.filter((p) => p.nude) : pool0;
  let from = preferred.length ? preferred : pool0;
  // Owner, 29 Nov 2026: with no nude left for him, the closest one goes out (the most revealing he has not had), never a "we don't have".
  if (nude && !preferred.length) {
    const top = Math.max(-1, ...pool0.map((p) => p.level ?? -1));
    if (top >= 0) from = pool0.filter((p) => (p.level ?? -1) === top);
  }
  // What he asked to see: the photos that answer most of his keywords (review, 28 Nov 2026).
  if (wants.length) {
    const best = Math.max(0, ...from.map((p) => wantScore(p, wants)));
    if (best > 0) from = from.filter((p) => wantScore(p, wants) === best);
  }
  // Owner, 29 Dec 2026: the price level the model chose; without one, the lowest level that fits. "any" is for unlocked gifts.
  // 31 Dec 2026: a buyer whose level is not named stays at the folder of his last buy, not back at the lowest one.
  if (kind === "paid" && level !== "any") from = atTier(from, tierOf(level) ?? h.lastTier ?? 1);
  return from.length ? from[Math.floor(random() * from.length)].uuid : null;
}

/**
 * Owner, 31 Dec 2026: the price level folders also say what comes next after he is happy or unhappy with a paid single. The newest
 * single he bought that sits in a level folder: { tier, usd }, `gift` = the level of an unlocked paid photo he got after it (he was not
 * satisfied), `locked` = the level of a newer single he left locked. Messages are newest first; null when he bought no such single.
 */
export function lastLevel(pool, newestFirst, fanUuid) {
  const tierIn = (m) => (m.mediaUuids?.length === 1 ? poolItem(pool, m.mediaUuids[0])?.tier ?? null : null);
  const hers = newestFirst.filter((m) => m.sender?.uuid !== fanUuid && tierIn(m) != null);
  const at = (m) => Date.parse(m.purchasedAt ?? m.sentAt) || 0;
  const buy = hers.filter((m) => m.pricing && m.purchasedAt).sort((a, b) => at(b) - at(a))[0];
  if (!buy) return null;
  const after = hers.filter((m) => !m.purchasedAt && (Date.parse(m.sentAt) || 0) > at(buy));
  const gift = after.find((m) => !m.pricing);
  const locked = after.find((m) => m.pricing);
  return { tier: tierIn(buy), usd: (buy.pricing?.USD?.price ?? 0) / 100, gift: gift ? tierIn(gift) : null, locked: locked ? tierIn(locked) : null };
}

/** The same for the model: which level comes next by his reaction. She judges the reaction; this only names the folders. */
export function nextLevelText(pool, last, h) {
  if (!last) return "";
  const left = [...new Set(pool.ppv.filter((p) => !h.seen.has(p.uuid) && p.tier).map((p) => p.tier))].sort((a, b) => a - b);
  if (!left.length) return "";
  const named = (tier) => `level ${PPV_LEVELS.find((l) => l.tier === tier).key} (${tierName(tier)})`;
  const base = Math.max(last.gift ?? last.tier, 2);
  const same = atTier(left.map((tier) => ({ tier })), base)[0].tier;
  const up = left.find((tier) => tier > base);
  const price = last.usd ? `about $${last.usd}` : "his last price";
  const climb = up ? `${named(up)}, one step up in price too` : "no higher folder is left: the boldest you have, or a whole set";
  const stuck = last.locked != null && last.locked >= last.tier;
  const lines = [`\nNext folder, by his reaction to the last single he bought (${tierName(last.tier)}${last.usd ? `, $${last.usd}` : ""}). What he asks to see comes before this.`];
  if (last.gift) lines.push(`He was not satisfied and already got a free one from ${tierName(last.gift)}: his next paid one is ${named(same)} at ${price}. If he loved the gift: ${climb}.`);
  else {
    lines.push(stuck ? `Your later one from ${tierName(last.locked)} is still locked, so do not climb now: ${named(same)}, another kind of photo, at ${price}.` : `Happy (praise, heat, wants more): ${climb}.`);
    lines.push(`Not satisfied (too little, not what he expected): send_upgrade_gift first, no offer in that reply; his next paid one then comes from the gift's folder at ${price}.`);
    if (!stuck) lines.push(`Lukewarm, or he mentions money: ${named(same)} again, another kind of photo, at ${price}.`);
  }
  return lines.join(" ");
}

/** Whether a photo he could get now answers the ask: { nude, wants } say which part is covered by at least one candidate. */
export function askCovered(pool, kind, h, vip, nude, wants = [], level) {
  const candidates = kind === "paid" ? paidCandidates(pool, h, vip, level) : pool.free.filter((p) => !h.seen.has(p.uuid) && !h.offeredBefore.has(p.uuid));
  const base = nude ? candidates.filter((p) => p.nude) : candidates;
  return { nude: !nude || base.length > 0, wants: !wants.length || (base.length ? base : candidates).some((p) => wantScore(p, wants) > 0) };
}

/** uuid -> what the photo shows, over every list of the pool. */
export function poolShows(pool) {
  const map = new Map();
  for (const list of poolLists(pool)) for (const p of list ?? []) if (p.shows) map.set(p.uuid, p.shows);
  return map;
}

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;
const day = (ms) => (ms ? new Date(ms).toISOString().slice(0, 10) : "never");

/** The fan profile the reply model reads before deciding on the phase and the offer. Numbers only, no chat text. */
export function profileText(raw, h, rules) {
  const i = raw ?? {};
  const s = i.spending ?? {};
  const total = s.total?.netTotal ?? 0;
  const sources = Object.entries(s.sources ?? {}).filter(([, v]) => (v.netCount ?? 0) > 0);
  const count = sources.reduce((n, [, v]) => n + (v.netCount ?? 0), 0);
  const sub = i.subscription;
  return [
    `Status: ${i.status ?? "unknown"}${sub ? `, subscribed since ${day(Date.parse(sub.createdAt ?? ""))}, ${sub.autoRenewalEnabled ? "auto-renew on" : "auto-renew off"}, renews or ends ${day(Date.parse(sub.renewsAt ?? ""))}` : ""}`,
    `Spent in total: ${usd(total)} over ${count} payments${count ? `, average ${usd(total / count)}` : ""}, largest ${usd(s.maxSinglePayment?.total ?? 0)}, last purchase ${day(Date.parse(s.lastPurchaseAt ?? ""))}`,
    `By source: ${sources.map(([k, v]) => `${k} ${usd(v.netTotal ?? 0)} (${v.netCount})`).join(", ") || "none"}`,
    `Photos in this chat: ${h.freePhotos} free (last ${day(h.lastFreeAt)}), ${h.paidPhotos} paid (last ${day(h.lastPaidAt)}), ${h.bought} bought, ${h.openPaid ? `${h.openPaid} paid ${h.openPaid === 1 ? "message" : "messages"} from the last ${rules.openPpvDays} days still unopened` : `no unopened paid photo from the last ${rules.openPpvDays} days`}`,
    priceAnchorUsd(i) ? `His price level: about $${priceAnchorUsd(i)} (the higher of his average tip and his average paid message). That is the floor, not the target: offer above it, much above when he unlocks fast; a $3-5 offer to a fan above that level is the weak-pricing mistake.` : "",
    rules.priceGuide,
  ].filter(Boolean).join("\n");
}

/** Owner, 10 Nov 2026: true when he has never paid anything (no purchase in the chat, $0 spent). Unknown spend or a VIP is not a first buyer. */
export function isFirstBuyer(insights, h, vip) {
  if (vip || !insights || h.bought > 0) return false;
  return (insights.spending?.total?.netTotal ?? 0) <= 0;
}

/**
 * Owner, 15 Nov 2026 ("he teases us and we don't sell"): a $0 fan sexted for free for 14 hours, about 150 text replies, one free
 * photo and no purchase. Counts the one-to-one text messages from her side since her newest photo message (newest first in).
 */
export function freeTalkRun(messagesNewestFirst, fanUuid) {
  let n = 0;
  for (const m of messagesNewestFirst) {
    if (m.sender.uuid === fanUuid || m.type !== "SINGLE_RECIPIENT") continue;
    if (m.mediaUuids?.length) break;
    n++;
  }
  return n;
}

// Sales check, 28 Nov 2026 (15 h review): a hot $0 fan asked "what did you send me?" and "what can I see?" four times after a locked $5
// single and got four lines about the locked one ("it's locked, unlock it when you're ready") in five minutes, and nothing he could buy.
// The prompt has forbidden this since 13 Nov, so the check is in code, from counts only (no word lists).
export const STALL_MAX_HOURS = 6;
export const STALL_MIN_FAN = 2;
export const STALL_MIN_HER = 2;
export const STALL_MAX_HER = 6; // after this many word-only answers the check stops, so a quiet chat is never refused forever (was 4; 2-h review 28 Nov: the 20-min gap blocked the step until the window had passed)

// Engagement check, 5 Dec 2026: a fan was pointed at his locked photo twice in nine minutes, and another who wrote that he had nobody
// for the weekend got "I've been waiting for you in that locked one" 47 s later. She speaks of a locked photo only when he does.
const NAMES_LOCK = /(?<!\p{L})(locked|unlock\p{L}*|(za|ot)klju[cč]\p{L}*|desbloque\p{L}*|bloquead[ao]s?|(ent|ge)sperr\p{L}*|freischalt\p{L}*|freigeschalt\p{L}*|bloccat\p{L}*|sblocc\p{L}*|deblochea\p{L}*|blocat\p{L}*|the one (that(?:'|’)?s )?(still )?waiting)(?!\p{L})/iu;
const ASKS_ABOUT_LOCK = /(?<!\p{L})(lock\p{L}*|unlock\p{L}*|(za|ot)klju[cč]\p{L}*|pay\p{L}*|card|price|how much|plat\p{L}*|kartic\p{L}*|ko[sš]ta|cij?ena|desbloque\p{L}*|pag\p{L}*|precio|tarjeta|bezahl\p{L}*|zahl\p{L}*|karte|freischalt\p{L}*|sblocc\p{L}*|carta|what did you send|what(?:'|’)?s in (it|that)|what (can|will) i see|[sš]ta si (mi )?(poslala|slala))(?!\p{L})/iu;
const SAME_REPLY_MS = 2 * 60_000; // her own lines from this reply do not end his turn

/** True when this line speaks of a locked photo that is waiting, and nothing he wrote in his last turn is about it or about paying. */
export function lockNag(messagesNewestFirst, fanUuid, text, now) {
  if (!NAMES_LOCK.test(String(text ?? "").normalize("NFC"))) return false;
  if (!messagesNewestFirst.some((m) => m.sender.uuid !== fanUuid && m.pricing && !m.purchasedAt)) return false;
  const his = [];
  for (const m of messagesNewestFirst) {
    if (m.sender.uuid === fanUuid) his.push(m.text ?? "");
    else if (his.length) break;
    else if (m.type === "SINGLE_RECIPIENT" && now - (Date.parse(m.sentAt) || 0) > SAME_REPLY_MS) break;
  }
  return !ASKS_ABOUT_LOCK.test(his.join("\n").normalize("NFC"));
}

/**
 * Her newest one-to-one photo message is a paid offer he has not bought, and since then only words passed: how many messages he wrote
 * and how many text-only lines she answered with. Null when that is not the case (a purchase, a newer free photo, or an old offer).
 */
export function lockedStall(messagesNewestFirst, fanUuid, now) {
  let fan = 0;
  let her = 0;
  for (const m of messagesNewestFirst) {
    if (m.sender.uuid === fanUuid) {
      fan++;
      continue;
    }
    if (m.type !== "SINGLE_RECIPIENT") continue;
    if (!m.mediaUuids?.length) {
      her++;
      continue;
    }
    if (!m.pricing || m.purchasedAt) return null;
    const at = Date.parse(m.sentAt) || 0;
    const cents = m.pricing?.USD?.price;
    if (cents == null || now - at > STALL_MAX_HOURS * 3600_000) return null;
    return { fan, her, priceUsd: cents / 100, minutes: Math.max(1, Math.round((now - at) / 60_000)), pack: m.mediaUuids.length > 1 };
  }
  return null;
}

/** True when the stall is long enough to step in: he keeps writing and she keeps answering in words next to the locked offer. */
export const stallDue = (s) => Boolean(s) && s.fan >= STALL_MIN_FAN && s.her >= STALL_MIN_HER && s.her <= STALL_MAX_HER;

/**
 * Review, 24 Nov 2026 (12 hours): a past tipper chatted about 80 messages and a spender about 35 with no priced offer. Counts her
 * one-to-one messages (text and free photos) since her newest paid message, newest first in; the whole window if there is none.
 */
export function sincePaidRun(messagesNewestFirst, fanUuid) {
  let n = 0;
  for (const m of messagesNewestFirst) {
    if (m.sender.uuid === fanUuid || m.type !== "SINGLE_RECIPIENT") continue;
    if (m.pricing) break;
    n++;
  }
  return n;
}

/**
 * Owner, 7 Dec 2026 (sportive-garbanzo-458 bought a $15 single, a $42 set five minutes later stayed locked and nothing more came
 * for 18 hours): "it's ok that we tried bigger price but we should have tried again". When her newest priced offer is unbought,
 * cost more than his purchase just before it, and that purchase is under POST_BUY_RETRY_HOURS old, a follow-up or check-in may
 * carry one easier paid single priced below the locked one. Returns { boughtUsd, lockedUsd } or null. Messages are newest first.
 */
export const POST_BUY_RETRY_HOURS = 24;
export function postBuyRetry(newestFirst, fanUuid, now) {
  const priced = newestFirst.filter((m) => m.sender?.uuid !== fanUuid && (m.pricing?.USD?.price ?? 0) > 0);
  const locked = priced[0];
  if (!locked || locked.purchasedAt) return null;
  const lockedAt = Date.parse(locked.sentAt) || 0;
  const buy = priced.find((m) => m.purchasedAt && (Date.parse(m.purchasedAt) || 0) <= lockedAt);
  if (!buy) return null;
  if (now - (Date.parse(buy.purchasedAt) || 0) > POST_BUY_RETRY_HOURS * 3600_000) return null;
  const boughtUsd = buy.pricing.USD.price / 100;
  const lockedUsd = locked.pricing.USD.price / 100;
  return lockedUsd > boughtUsd ? { boughtUsd, lockedUsd } : null;
}

// Owner, 7 Dec 2026 ("stop arguing with $0 fans who keep begging for a free unlock"): collegial-moonflower-778 (never paid) asked about
// fifteen times in nine hours for a locked photo to be opened for free and got "only you can unlock it" in six different wordings.
const BEGS_FREE =
  /(\bunlock\b.{0,20}\b(give|for me|please|pls|plz)|\b(give|send) me\b.{0,15}\bunlock|\byou unlock\b|\bopen it for me\b|for free|free (pic|photo|one)|\bno money\b|\bwithout pay|otklju[cč]aj|besplatn|pokloni mi|bez plaćanja|bez placanja)/iu;
const EXPLAINS_UNLOCK = /(\bunlock|\btap\b|opens? (it )?when|only you can|its price|stays at|\$\d|\bcard\b|settings|otklju[cč]|karticu|plati)/iu;
/** He asks for a locked photo to be opened for free. */
export const begsFreeUnlock = (fanText) => BEGS_FREE.test(String(fanText ?? ""));
/** Her line explains unlocking, the price or the card. */
export const explainsUnlock = (text) => EXPLAINS_UNLOCK.test(String(text ?? ""));
/** How many of her own lines in the last 24 h explained unlocking, the price or the card. */
export function unlockExplanations(newestFirst, fanUuid, now) {
  return newestFirst.filter(
    (m) => m.sender?.uuid !== fanUuid && !m.pricing && !String(m.type ?? "").startsWith("AUTOMATED") && now - (Date.parse(m.sentAt) || 0) < 24 * 3600_000 && explainsUnlock(m.text),
  ).length;
}

// 48 h review, 12 Dec 2026: "I can't open that, I'm not premium" and "I see nothing" were answered with "just tap it" (four fans, one
// stuck for three days). He does not know a locked photo opens by paying: he is told once, plainly, with the price.
const CANNOT_OPEN =
  /((can'?t|cannot|can not|couldn'?t|unable to|not able to|won'?t let me|doesn'?t let me) (open|see|view|unlock|access)|\bsee nothing\b|nothing (shows|to see|is there)|not (a )?premium|why (is it|are they|is this|is everything|it'?s|are all)\s*(all )?(locked|blurred|blurry)|(it'?s|they'?re|is|are) (all )?(locked|blurred|blurry)|ne mogu (da )?(je |ih |to )?(otvorim|vidim|otkljucam|otvoriti|videti|vidjeti)|ne vidim (nista|sliku|slike)|nista ne vidim|zasto (je|su) (zakljucan|zamucen)|zakljucan[aoe]? (je|su)|no (la |lo |las )?puedo (ver|abrir)|no (se|la|lo) ve\b|kann (es |das |sie )?nicht (offnen|oeffnen|sehen)|non (riesco|posso) (a )?(vedere|aprire)|je ne (peux pas|vois rien))/iu;
const NAMES_PRICE = /(\$\s?\d|\d+\s?(\$|dollars?|usd|dolara|€|eur))/iu;
const NAMES_PAYING = /(unlock|pay|card|otkljuc|plati|plac|kartic|desbloque|pag[ao]|tarjeta|freischalt|bezahl|zahl|karte|sblocc|carta)/iu;
/** He says he cannot open or see a locked photo, or asks why it is locked. */
export const cannotOpen = (fanText) => CANNOT_OPEN.test(flat(fanText));
// 24 h review, 30 Dec 2026: a first-time buyer about to open his lock got a second one and no word on how to open the first.
// Read on his words and their English translation.
const WILL_OPEN = [
  /\b(?:i'?ll|i will|i'?m going to|i'?m gonna|gonna|let me|about to|going to) (?:\w+ ){0,2}(?:open|unlock|buy|get) (?:it|this|that|them|the|your)\b/,
  /\b(?:otvaracu|otvoricu|otvorit cu|otkljucacu|kupicu|kupit cu|platicu|platit cu|uzecu)\b/,
  /\b(?:hocu|ocu|i want(?: it| to)?|i do)\b[^a-z0-9]{0,4}(?:samo|just|only)\b.{0,12}\b(?:da|need|have|let|to|gotta)\b/,
  /\b(?:lo|la) (?:abro|abrire|compro|comprare|voy a (?:abrir|comprar))\b/,
];
const NEVER_BOUGHT = [
  /\b(?:never|havent|haven't|have not|didn't|nikad\w*|nisam|nunca|nie)\b.{0,40}\b(?:bought|purchased|paid for|unlocked|kupi[ol]\w*|kupovao|placao|platio|otkljucao|comprado|pagado|gekauft|bezahlt)\b/,
  /\b(?:first time|prvi put|primera vez|zum ersten mal)\b.{0,40}\b(?:buy\w*|pay\w*|unlock\w*|purchas\w*|kup\w*|plac\w*|compr\w*|pag\w*|kauf\w*)\b/,
  /\b(?:how|where) (?:do|can|to) ?(?:i )?(?:open|unlock|buy|pay for|get) (?:it|this|that|them|the|your)\b/,
  /\b(?:kako|gde|gdje) (?:da |se |to |ga |je |cu )*(?:otvor\w*|otvar\w*|otkljuc\w*|kup\w*|plat\w*|plac\w*)\b/,
];
const WILL_NOT = /\b(?:won't|will not|not going to|not gonna|don't want|necu|ne zelim|nema sanse|no quiero|never will|nikad necu)\b/;
/** He says he will open the locked photo he has, that he never bought one before, or asks how to open it. */
export const readyToOpen = (fanText) => {
  const text = flat(fanText);
  return !WILL_NOT.test(text) && [...WILL_OPEN, ...NEVER_BOUGHT].some((r) => r.test(text));
};

const DOUBT_PIC = String.raw`(?:photos?|pics?|pictures?|images?|fotos?|slik\w*|fotk\w*|bild\w*)`;
const DOUBTS_PHOTOS = [
  new RegExp(String.raw`\b(?:can'?t|cannot|can not|couldn'?t|isn'?t|aren'?t|not) (?:be )?(?:a )?(?:real|genuine|true|yours|you)\b.{0,20}\b${DOUBT_PIC}\b`),
  new RegExp(String.raw`\b${DOUBT_PIC}\b.{0,25}\b(?:can'?t be|cannot be|isn'?t|aren'?t|are not|is not|not|nisu|nije) (?:\w+ )?(?:real|genuine|yours|you|prav\w*|stvarn\w*|tvoj\w*)\b`),
  new RegExp(String.raw`\b(?:fake|ai|a\.i\.?|generated|photoshop\w*|edited|filters?|lazn\w*|falsas?|stolen|ukraden\w*)\b.{0,20}\b${DOUBT_PIC}\b`),
  new RegExp(String.raw`\b${DOUBT_PIC}\b.{0,25}\b(?:fake|ai|a\.i|generated|photoshop\w*|edited|lazn\w*|falsas?|stolen|ukraden\w*)\b`),
  new RegExp(String.raw`\b(?:are|is|jesu li|jel su|da li su|son)\b.{0,20}\b${DOUBT_PIC}\b.{0,20}\b(?:real|prav\w*|stvarn\w*|reales|really you)\b`),
  new RegExp(String.raw`\b(?:it'?s|is it|is that|is this|so it'?s|that'?s|this is) not? ?(?:really )?(?:you|u)\b.{0,20}\b${DOUBT_PIC}\b`),
  new RegExp(String.raw`\b(?:is it|is that|is this) (?:really )?(?:you|u)\b.{0,12}\b(?:on|in)\b.{0,12}\b${DOUBT_PIC}\b`),
  new RegExp(String.raw`\bsame ${DOUBT_PIC}\b.{0,40}\b(?:instagram|insta|ig|profile|account|site)\b`),
  /\bwhich (?:one )?(?:of (?:these|those|them) )?.{0,12}\bis (?:the )?real\b/,
];
/** He doubts the photos are real or hers. */
export const doubtsPhotos = (fanText) => String(fanText ?? "").split("\n").some((line) => DOUBTS_PHOTOS.some((r) => r.test(flat(line))));

/** Her line says what it costs and that it opens by paying. */
export const explainsPayment = (text) => NAMES_PRICE.test(flat(text)) && NAMES_PAYING.test(flat(text));
/** How many of her own lines in the last 24 h said the price and that it opens by paying. */
export function payExplanations(newestFirst, fanUuid, now) {
  return newestFirst.filter(
    (m) => m.sender?.uuid !== fanUuid && !m.pricing && !String(m.type ?? "").startsWith("AUTOMATED") && now - (Date.parse(m.sentAt) || 0) < 24 * 3600_000 && explainsPayment(m.text),
  ).length;
}

/**
 * Owner, 8 Dec 2026: tips were 8% of earnings against ~10-15% on OnlyFans. Every fan hears ONCE, in a calm warm moment, that a tip
 * always gets him a photo from her; never again after that (a fan who already tips may still hear the tip line when he hesitates).
 */
const TIP_WORD = /(?<![\p{L}])(?:tip|tips|tipping|napojnic\p{L}*|bak[sš]i[sš]\p{L}*|trinkgeld\p{L}*|propina\p{L}*|mancia)(?![\p{L}])/iu;
export const mentionsTip = (text) => TIP_WORD.test(String(text ?? ""));
/** How many of her own lines in this chat already told him about tipping. */
export function tipInvites(newestFirst, fanUuid) {
  return newestFirst.filter((m) => m.sender?.uuid !== fanUuid && !m.pricing && !String(m.type ?? "").startsWith("AUTOMATED") && mentionsTip(m.text)).length;
}
/** He has sent a tip in this chat. */
export const hasTipped = (newestFirst, fanUuid) => newestFirst.some((m) => m.sender?.uuid === fanUuid && m.type === "TIP");

// Owner, 30 Dec 2026: crypto talk ("btc, sol, solana, etherium, eth, usdt, usd, tether" and the like) is never answered by the bot: he
// goes to the list "cryp" and she is told. "sol" and "usd" are ordinary words too, so they count only next to paying her that way.
const CRYPTO = /crypto|cripto|kripto|крипт|bit ?coin|биткои|биткој|биткой|\b(?:btc|usdt|usdc|eth|trc-?20|erc-?20|bnb|xrp)\b|\btether\b|\beth?erium\b|\bethereum\b|\bsolana\b|\b(?:doge|lite)coin\b|\bbinance\b|\bcoinbase\b|\bmeta ?mask\b|\btrust wallet\b|\bwallet address\b|\b(?:your|ur) [vw]allet\b/i;
const PAY_SOL_USD = /\b(?:pay|send|transfer|deposit|top[ -]?up)\b[^.?!\n]{0,40}\b(?:in|with|via|by|through|you|u) (?:sol|usd)\b|\b(?:sol|usd) (?:wallet|address)\b/i;
export const talksCrypto = (text) => CRYPTO.test(text ?? "") || PAY_SOL_USD.test(text ?? "");
