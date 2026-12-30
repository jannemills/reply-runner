// The account-wide chores, run every few minutes. No Claude here. The Worker hands over a token and says what it already knows;
// this script reads Fanvue and reports fan ids only: who is waiting for an answer (a missed webhook never leaves anyone
// unanswered), who supports the account, and it keeps the custom list of answered fans complete.
// Never print ids or errors: this log is public.
import { createApi } from "./fan/api.mjs";
import { readVault } from "./fan/vault.mjs";
import { ignoreLiftDue, joinedAt, justJoined, needsReply, newestPersonal, researchNeedsReply, withIgnoreLift, ownerAnswered, ownerHoldAt, withoutOwnerHold } from "./fan/chat.mjs";

const IGNORE_LIFT_HOURS = 72;
const LIGHT_CHAT_PAGES = 5; // the 250 chats with the newest messages

const { WORKER_URL, JOB_SECRET } = process.env;
const headers = { "x-job-secret": JOB_SECRET, "Content-Type": "application/json" };

const res = await fetch(`${WORKER_URL}/sweep`, { headers });
if (res.status === 404) {
  console.log("nothing to sweep");
} else {
  if (!res.ok) throw new Error(`fetching the sweep failed: ${res.status}`);
  const ctx = await res.json();
  const api = createApi(ctx.token);
  const result = {};
  // 31 Dec 2026: a sweep read every chat list in full every 2 minutes, about half of Fanvue's 200 calls a minute, and replies had to
  // wait. The Worker now asks for a full one every 10 minutes and light ones between: the newest chats, everyone unanswered and who is
  // online. A light sweep leaves out whatever needs a full list, so the Worker keeps what it has.
  const light = !!ctx.light && !ctx.researchOnly;
  if (light) {
    api.readLight(LIGHT_CHAT_PAGES);
    result.light = true;
  }
  const skip = new Set([...ctx.excluded, ...ctx.skip]);
  const allowed = new Set(ctx.allowed ?? []); // test mode: when set, only these fans are answered and listed
  const inScope = (fan) => !allowed.size || allowed.has(fan);
  const retry = new Set(ctx.retry);
  const lifted = new Set(); // fans taken off "ignore" in this sweep

  result.candidates = [];
  // 28 Dec 2026: creators who follow her are answered like fans. Read first, before the sweep has used up the rate limit.
  const followers = (await api.listCreatorFollowers?.().catch(() => [])) ?? [];
  result.creatorFollowers = followers.map((f) => f.uuid);
  // Creators we follow and chat with as a customer (owner, 4 Nov 2026): checked one by one.
  try {
    const found = await api.listCreatorChats().catch(() => new Set());
    result.creators = [...found];
    for (const creator of new Set([...(ctx.research ?? []), ...(ctx.buyerCreators ?? []), ...found])) {
      if (!api.mayBeHisTurn(creator, !light || retry.has(creator))) continue; // the chat list, which is live, already shows our own message as the newest
      const messages = await api.fetchMessages(creator);
      if (!researchNeedsReply(messages, creator)) continue;
      const newest = messages[0];
      if (ctx.swept[creator] === newest.uuid && !retry.has(creator)) continue;
      result.candidates.push({ fan: creator, newest: newest.uuid, ...(justJoined(messages) ? { fresh: true } : {}) });
    }
  } catch (err) {
    result.error = `research: ${err.status ?? "failed"}`;
  }

  if (ctx.researchOnly) {
    const posted = await fetch(`${WORKER_URL}/sweep`, { method: "POST", headers, body: JSON.stringify(result) });
    console.log(`sweep posted: ${posted.status}, research only, ${result.candidates.length} waiting`);
  } else {
  // Review, 28 Nov 2026: a fan on "ignore" who subscribed again was taken off the list for one more try. Owner, 29 Nov 2026: "it should
  // still be in ignore": nobody leaves "ignore" automatically any more. IGNORE_LIFT_ON stays false; only the owner takes a fan off.
  const IGNORE_LIFT_ON = false;
  try {
    if (IGNORE_LIFT_ON && ctx.ignoreListUuid) {
      const never = new Set([...(ctx.excluded ?? []), ...(ctx.noLift ?? [])]);
      const now = Date.now();
      const back = (await api.listAllFans())
        .filter((f) => f.lists.includes(ctx.ignoreListUuid) && f.lastByFan && now - f.lastAt < IGNORE_LIFT_HOURS * 3600_000 && !never.has(f.uuid) && inScope(f.uuid))
        .slice(0, 10);
      for (const f of back) {
        const messages = await api.fetchMessages(f.uuid);
        // Fanvue sends no welcome message for some re-subscriptions (vertical-heron-71, 27 Nov 2026): the subscription's own start date counts too.
        let joined = joinedAt(messages);
        if (!joined || now - joined > IGNORE_LIFT_HOURS * 3600_000) {
          const sub = (await api.getFanInsights(f.uuid).catch(() => null))?.subscription;
          const started = Math.max(Date.parse(sub?.currentSubscriptionStartedAt ?? "") || 0, Date.parse(sub?.createdAt ?? "") || 0, Date.parse(sub?.startedAt ?? "") || 0);
          // Only a subscription that began after her last personal message is a coming back.
          joined = started && started <= now ? started : 0;
        }
        if (!joined || now - joined > IGNORE_LIFT_HOURS * 3600_000) continue;
        const herSince = messages.some((m) => m.sender.uuid !== f.uuid && m.type === "SINGLE_RECIPIENT" && Date.parse(m.sentAt) > joined);
        if (herSince) continue;
        const notes = await api.getNotes(f.uuid).catch(() => null);
        if (notes == null || !ignoreLiftDue(notes, now)) continue;
        await api.removeFromList(ctx.ignoreListUuid, f.uuid);
        await api.putNotes(f.uuid, withIgnoreLift(notes, "subscribed again", now)).catch(() => {});
        lifted.add(f.uuid);
      }
      if (lifted.size) result.lifted = [...lifted];
    }
  } catch (err) {
    result.error ??= `ignore lift: ${err.status ?? "failed"}`;
  }
  const ignoredNow = (fan, lists) => Boolean(ctx.ignoreListUuid) && lists.includes(ctx.ignoreListUuid) && !lifted.has(fan);

  try {
    const waiting = new Set(await api.listUnansweredFans());
    // Owner, 15 Nov 2026: also every chat with unread messages or the fan's last word, unless he is on "ignore".
    try {
      for (const chat of await api.listWaitingChats()) if (!ignoredNow(chat.uuid, chat.lists)) waiting.add(chat.uuid);
    } catch {
      /* the not-answered filter above still covers the usual case */
    }
    // Sales check, 4 Dec 2026 (madyidjrjfkfk unanswered since 30 Nov; the dashboard showed "sweep: catch-up: 429"): one rate-limited
    // read used to end the whole catch-up, so every fan later in the list was never checked. Now a 429 waits and retries once, and
    // any other failure skips only that fan.
    const pause = (ms) => new Promise((r) => setTimeout(r, ms));
    let failed = 0;
    for (const fan of waiting) {
      if ((skip.has(fan) && !lifted.has(fan)) || !inScope(fan)) continue;
      let messages;
      try {
        messages = await api.fetchMessages(fan);
      } catch (err) {
        if (err?.status !== 429) { failed++; continue; }
        await pause(5000);
        messages = await api.fetchMessages(fan).catch(() => null);
        if (!messages) { failed++; continue; }
      }
      const newest = newestPersonal(messages);
      if (!newest || !needsReply([newest], fan)) continue;
      if (ctx.swept[fan] === newest.uuid && !retry.has(fan)) continue;
      result.candidates.push({ fan, newest: newest.uuid, ...(justJoined(messages) ? { fresh: true } : {}) });
    }
    if (failed) result.error ??= `catch-up: ${failed} chat(s) could not be read`;
  } catch (err) {
    result.error ??= `catch-up: ${err.status ?? "failed"}`;
  }

  try {
    const [spenders, subscribers] = await Promise.all([light ? [] : api.listSpenderFans(), api.listSubscriberFans()]);
    if (!light) result.supporters = [...new Set([...spenders, ...subscribers])];
    if (!light) result.spenders = [...new Set(spenders)]; // no quiet hours for fans who have spent money (owner, 6 Nov 2026)
    if (!light) result.subscribers = [...new Set(subscribers)]; // owner, 12 Nov 2026: active subscribers are treated highest after VIPs
    // 23 Dec 2026 (a subscribed creator was left unanswered): a creator who subscribes is answered like a newcomer (owner, 22 Dec), but
    // every unanswered list above leaves creators out, so a message the webhook missed was never picked up again.
    const queuedAlready = new Set(result.candidates.map((c) => c.fan));
    for (const fan of [...new Set([...((await api.listCreatorSubscribers?.()) ?? []), ...followers.filter((f) => f.waiting).map((f) => f.uuid)])]) {
      if (queuedAlready.has(fan) || skip.has(fan) || !inScope(fan)) continue;
      // 28 Dec 2026: one rate-limited read used to end this loop, so creators later in it were never checked.
      let messages = await api.fetchMessages(fan).catch(() => null);
      if (!messages) {
        await new Promise((r) => setTimeout(r, 5000));
        messages = await api.fetchMessages(fan).catch(() => null);
      }
      if (!messages) {
        result.error ??= "creator catch-up: a chat could not be read";
        continue;
      }
      const newest = newestPersonal(messages);
      if (!newest || !needsReply([newest], fan)) continue;
      if (ctx.swept[fan] === newest.uuid && !retry.has(fan)) continue;
      result.candidates.push({ fan, newest: newest.uuid, ...(justJoined(messages) ? { fresh: true } : {}) });
    }
  } catch (err) {
    result.error ??= `supporters: ${err.status ?? "failed"}`;
  }

  const excluded = new Set(ctx.excluded);
  let allFans = null;
  try {
    allFans = await api.listAllFans();
    // 30 Dec 2026: over the limit the newest chats are still used, and the dashboard says so. The Worker replaces its saved "ignore"
    // and English lists with what it gets, so those two are sent only from a full read.
    const cut = api.fanChatsCut();
    if (cut && !light) {
      result.error ??= `chat list too long: only the newest ${cut} chats read, raise FAN_CHAT_PAGES`;
      console.log(`WARNING: chat list too long, only the newest ${cut} chats read`);
    }
    // 22 Dec 2026: chats Fanvue itself says are fans; the Worker un-files any of them it holds as a creator.
    result.notCreators = allFans.filter((f) => f.isCreator === false).map((f) => f.uuid);
    // Owner, 7 Nov 2026: nobody on the custom list "ignore" is ever answered; the Worker skips them.
    // Owner, 22 Nov 2026: a new follower or subscriber (chat created in the last 48 hours) needs a fast reaction: no quiet hours for him.
    result.newFans = allFans.filter((f) => f.createdAt && Date.now() - f.createdAt < 48 * 3600_000).map((f) => f.uuid);
    // Owner, 25 Nov 2026: joiners who have not written get one personal opener even if they never come online (the Worker keeps it to once per fan; the runner checks the chat).
    result.joiners = allFans
      .filter((f) => f.createdAt && Date.now() - f.createdAt < 48 * 3600_000 && !f.lastByFan && !excluded.has(f.uuid) && inScope(f.uuid) && !skip.has(f.uuid) && !(ctx.ignoreListUuid && f.lists.includes(ctx.ignoreListUuid)))
      .map((f) => f.uuid);
    // Owner, 28 Nov 2026: someone who subscribed again and stayed silent gets a personal opener too (once per re-subscription).
    // Review, 4 Dec 2026: a return to an old chat can carry any welcome automation (NEW_FREE_TRIAL, NEW_FOLLOWER), not only RE_SUBSCRIBED;
    // such a chat is older than 48 hours, so it was in neither list and got no opener. Any chat whose newest message is a fresh welcome counts.
    result.returned = allFans
      .filter((f) => /^AUTOMATED_(NEW_(FOLLOWER|SUBSCRIBER|FREE_TRIAL)|RE_?SUBSCRIBED)/.test(f.lastType) && Date.now() - f.lastAt < 48 * 3600_000 && !excluded.has(f.uuid) && inScope(f.uuid) && !skip.has(f.uuid) && !(ctx.ignoreListUuid && f.lists.includes(ctx.ignoreListUuid)))
      .map((f) => ({ fan: f.uuid, at: f.lastAt }));
    if (ctx.usaListUuid && !cut) result.english = allFans.filter((f) => f.lists.includes(ctx.usaListUuid)).map((f) => f.uuid); // owner, 15 Nov 2026: English speakers have no quiet hours
    if (ctx.ignoreListUuid && !cut) result.ignored = allFans.filter((f) => ignoredNow(f.uuid, f.lists)).map((f) => f.uuid);
    // 16 Nov 2026: these two used to come after the test-list add below; the test list was gone (404 on every sweep), so the
    // add threw first and the ignore and English lists were never refreshed. Report them first, and treat a missing test list as non-fatal.
    const missing = allFans.filter((f) => !f.lists.includes(ctx.testListUuid) && !excluded.has(f.uuid) && inScope(f.uuid)).map((f) => f.uuid);
    result.listed = 0;
    if (!light) result.fanIds = allFans.map((f) => f.uuid); // handed back to the light sweeps, so everyone's online status is still seen
    if (missing.length) {
      try {
        await api.addToList(ctx.testListUuid, missing);
        result.listed = missing.length;
      } catch (err) {
        if (err.status !== 404) throw err; // list deleted: nothing to keep in sync
      }
    }
  } catch (err) {
    result.error ??= `list sync: ${err.status ?? "failed"}`;
  }

  // Owner, 28 Dec 2026: a fan on "realna" she has answered herself is given back to the replier and taken off the list, also
  // when he has not written again.
  try {
    if (allFans && !light && ctx.realnaListUuid) {
      for (const f of allFans.filter((x) => x.lists.includes(ctx.realnaListUuid))) {
        const messages = await api.fetchMessages(f.uuid);
        const notes = await api.getNotes(f.uuid);
        if (!ownerAnswered(notes, messages, f.uuid)) continue;
        if (ownerHoldAt(notes)) await api.putNotes(f.uuid, withoutOwnerHold(notes));
        await api.removeFromList(ctx.realnaListUuid, f.uuid);
      }
    }
  } catch (err) {
    result.error ??= `realna list: ${err.status ?? "failed"}`;
  }

  // Owner, 10 Dec 2026: every fan stopped as under 18 is on "ignore", those stopped before this rule too.
  try {
    if (allFans && !light && ctx.ignoreListUuid) {
      const underage = new Set(ctx.underage ?? []);
      const missing = allFans.filter((f) => underage.has(f.uuid) && !f.lists.includes(ctx.ignoreListUuid)).map((f) => f.uuid);
      if (missing.length) await api.addToList(ctx.ignoreListUuid, missing);
    }
  } catch (err) {
    result.error ??= `underage list: ${err.status ?? "failed"}`;
  }

  // Owner, 28 Nov 2026: everyone who joins through a tracked link is kept in that link's custom list (fv-17).
  try {
    if (allFans && !api.fanChatsCut()) {
      for (const { link, list } of ctx.linkLists ?? []) {
        const onList = new Set(allFans.filter((f) => f.lists.includes(list)).map((f) => f.uuid));
        const missing = (await api.listLinkJoiners(link)).filter((fan) => !onList.has(fan));
        if (missing.length) await api.addToList(list, missing);
      }
    }
  } catch (err) {
    result.error ??= `link list: ${err.status ?? "failed"}`;
  }

  // Who is online now (owner, 4 Nov 2026): the Worker sends a waiting follow-up the moment he comes online and may write
  // to him after a quiet spell. Polled here because presence webhooks may never arrive. Offline is reported only for the
  // fans the Worker watches.
  try {
    const fans = allFans ? [...new Set([...allFans.map((f) => f.uuid), ...(light ? ctx.fanIds ?? [] : [])])].filter((f) => !excluded.has(f) && inScope(f)) : [];
    if (fans.length) {
      const { online, offline } = await api.onlineStatuses(fans);
      const watch = new Set(ctx.watch ?? []);
      result.online = online;
      result.offline = offline.filter((f) => watch.has(f));
    }
  } catch (err) {
    result.error ??= `online: ${err.status ?? "failed"}`;
  }

  // Win-back (owner, 22 Nov 2026): fans whose chat has been silent a long time after her last message. Only ids go to the
  // Worker, which applies the cooldown, daily cap, quiet hours and the runner's own "already nudged" checks.
  try {
    const days = Math.min(Number(ctx.winbackDays) || 0, Number(ctx.winbackGapDays) || Infinity);
    if (days > 0 && allFans && !light) {
      const cutoff = Date.now() - days * 86_400_000;
      result.dormant = allFans
        .filter((f) => f.lastAt && f.lastAt < cutoff && !f.lastByFan && !excluded.has(f.uuid) && inScope(f.uuid) && !skip.has(f.uuid) && !(ctx.ignoreListUuid && f.lists.includes(ctx.ignoreListUuid)))
        .sort((a, b) => b.lastAt - a.lastAt)
        .map((f) => ({ fan: f.uuid, at: f.lastAt }))
        .slice(0, 200);
    }
  } catch (err) {
    result.error ??= `winback: ${err.status ?? "failed"}`;
  }

  // 28 Dec 2026: Fanvue's message list (and with it the webhook) is behind the chat list: the Worker sweeps more often meanwhile.
  if (api.isBehind()) result.behind = true;
  const posted = await fetch(`${WORKER_URL}/sweep`, { method: "POST", headers, body: JSON.stringify(result) });
  console.log(`sweep posted: ${posted.status}, ${result.candidates?.length ?? 0} waiting, ${result.listed ?? 0} listed, ${result.online?.length ?? 0} online${result.behind ? ", message list behind" : ""}`);
  if (ctx.vaultDue) await refreshVault(api);
  if (result.behind || ctx.behind) await watchLatest(api, ctx, result, (fan) => !skip.has(fan) && inScope(fan));
  }
}

// 28 Dec 2026: while Fanvue's webhooks run minutes late nothing tells the Worker that a fan wrote. Until the next sweep starts, the
// live chat list is read every few seconds (one call) and new waiting fans are reported at once.
async function watchLatest(api, ctx, result, mayAnswer) {
  const until = Date.now() + Number(process.env.WATCH_MS ?? 70_000);
  const known = new Set(Object.values(ctx.swept ?? {}));
  for (const c of result.candidates ?? []) known.add(c.newest);
  let found = 0;
  do {
    const waiting = await api.listLatestWaiting().catch(() => []);
    const candidates = waiting
      .filter((c) => !known.has(c.newest) && mayAnswer(c.uuid) && !(ctx.ignoreListUuid && c.lists.includes(ctx.ignoreListUuid)))
      .map((c) => ({ fan: c.uuid, newest: c.newest }));
    if (candidates.length) {
      const sent = await fetch(`${WORKER_URL}/sweep`, { method: "POST", headers, body: JSON.stringify({ candidates, watch: true }) }).catch(() => null);
      if (sent?.ok) for (const c of candidates) known.add(c.newest);
      found += candidates.length;
    }
    await new Promise((r) => setTimeout(r, Math.min(12_000, Math.max(until - Date.now(), 0))));
  } while (Date.now() < until);
  console.log(`watched the chat list: ${found} new`);
}

// The saved vault list is rebuilt last, after the waiting fans are already reported.
async function refreshVault(api) {
  try {
    const vault = await readVault(api);
    const posted = await fetch(`${WORKER_URL}/vault`, { method: "POST", headers, body: JSON.stringify(vault) });
    console.log(`vault posted: ${posted.status}, ${vault.folders.length} folders`);
  } catch (err) {
    console.log(`vault not read: ${err.status ?? "failed"}`);
  }
}
