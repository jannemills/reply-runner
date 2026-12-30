// The Fanvue API, called with the short-lived token the Worker hands each job. Errors name the call and the status only.
import { isAutomatedOrBroadcast } from "./chat.mjs";

const VERSION = "2025-06-26";
export const PAGE_SIZE = 50;

export class FanError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// 28 Dec 2026 (nostalgic-tumble-312 left unanswered): in a creator account's chat Fanvue names his own messages senderRole
// "CREATOR", so his turn is read from who sent the last message. An automation or mass message of hers may hide his line, so
// that chat is read whole.
const maybeHisTurn = (chat) => {
  const last = chat.lastMessage;
  return !!last && (last.senderUuid === chat.user.uuid || /^(AUTOMATED|BROADCAST)/.test(last.type ?? ""));
};

const FAN_CHAT_PAGES = Number(process.env.FAN_CHAT_PAGES) || 100; // 50 chats a page, so 5,000 fans (owner, 30 Dec 2026)

// 31 Dec 2026: Fanvue allows 200 calls a minute for all jobs together. Each job logs how many calls it made and of which kind
// (numbers only: ids and folder names are cut out), so the biggest users can be seen.
const tally = new Map();
const kindOf = (method, path) =>
  `${method} ${path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "id").replace(/^\/vault\/folders\/[^/]+\/media$/, "/vault/folders/x/media")}`;
export function callSummary() {
  const kinds = [...tally].sort((a, b) => b[1] - a[1]);
  return `fanvue calls: ${kinds.reduce((sum, [, n]) => sum + n, 0)} (${kinds.map(([kind, n]) => `${kind} ${n}`).join(", ")})`;
}
if (process.env.GITHUB_ACTIONS) process.once("exit", () => tally.size && console.log(callSummary()));

export function createApi(token, base = process.env.FAN_API_URL || "https://api.fanvue.com", vault) {
  // 10 Dec 2026: all 15 runs that ended without a reply had a send tool fail on 429, mostly on the chat or notes read just before
  // sending (35 s budget, Fanvue asked for up to 47 s). While a send tool runs, every call may wait until this deadline instead.
  let patientUntil = 0;
  let patientTools = 0;
  async function call(path, init = {}, { once = false } = {}) {
    // 12 Nov 2026: a backlog of parallel jobs hit Fanvue's rate limit (429) and the replies were lost. Wait and retry,
    // at most ~35 s in all, because a tool call times out after about a minute.
    // 9 Dec 2026: 61 sends in 90 minutes failed at once with 429 (Fanvue asked for a wait longer than 35 s) and those fans got
    // nothing. A message to a fan now waits out what Fanvue asks, up to 100 s (the Claude tool timeout is raised to match).
    const isSend = init.method === "POST" && /^\/chats\/[^/]+\/message$/.test(path);
    const started = Date.now();
    const budget = patientTools > 0 ? Math.max(patientUntil - started, 0) : isSend ? 100_000 : 35_000;
    let res;
    for (let attempt = 0; ; attempt++) {
      const kind = kindOf(init.method ?? "GET", path);
      tally.set(kind, (tally.get(kind) ?? 0) + 1);
      res = await fetch(`${base}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, "X-Fanvue-API-Version": VERSION, "Content-Type": "application/json" },
      });
      if (res.status !== 429) break;
      const asked = Number(res.headers.get("retry-after"));
      // Numbers and fixed words only: which kind of call, what Fanvue asked for.
      const h = (k) => (/^[0-9.]{1,12}$/.test(res.headers.get(k) ?? "") ? res.headers.get(k) : "-");
      console.log(`fanvue 429: ${init.method ?? "GET"} ${isSend ? "message" : path.split("?")[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "id")} retry-after=${h("retry-after")} limit=${h("x-ratelimit-limit")} remaining=${h("x-ratelimit-remaining")} reset=${h("x-ratelimit-reset")}`);
      if (once || attempt >= (isSend ? 6 : 4)) break;
      const wait = (asked > 0 ? asked * 1000 : 2000 * 2 ** attempt) + Math.random() * 1500;
      if (Date.now() - started + wait > budget) break;
      await new Promise((r) => setTimeout(r, wait));
    }
    if (!res.ok) {
      // 23 Nov 2026: a 400 on send_reply left a top spender unanswered with no clue why; log Fanvue's own error text (no fan data, 90 chars).
      let why = "";
      if (res.status === 400) {
        const text = String((await res.clone().json().catch(() => ({}))).message ?? "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "id").slice(0, 90);
        if (text) why = ` (${text})`;
      }
      throw new FanError(res.status, `${init.method ?? "GET"} ${path.split("?")[0]} failed: ${res.status}${why}`);
    }
    return res;
  }

  const listRows = new Map(); // chat rows seen in list reads, so the sweep needs no extra call per chat (see fetchMessages)

  /** `onFull`: called instead of failing when the list is longer than maxPages; the pages read so far are returned. */
  async function pages(path, maxPages, onFull) {
    const items = [];
    const sep = path.includes("?") ? "&" : "?";
    for (let page = 1; page <= maxPages; page++) {
      const body = await (await call(`${path}${sep}size=${PAGE_SIZE}&page=${page}`)).json();
      items.push(...body.data);
      if (path.startsWith("/chats?")) for (const chat of body.data) if (chat.user?.uuid) listRows.set(chat.user.uuid, chat);
      if (!body.pagination?.hasMore) return items;
    }
    if (onFull) {
      onFull(items.length);
      return items;
    }
    throw new FanError(0, `${path.split("?")[0]} too long to read in full`);
  }

  /** Only the newest page of a list: what changed since the saved copy was made. */
  const newestPage = async (path) => (await (await call(`${path}${path.includes("?") ? "&" : "?"}size=${PAGE_SIZE}&page=1`)).json()).data ?? [];

  // 1 Dec 2026: with 70+ vault folders a job read the same ones several times over and Fanvue answered 429, so replies were
  // lost. One read per job; a failed read is not kept.
  const vaultReads = new Map();
  const once = (key, read) => {
    if (!vaultReads.has(key)) vaultReads.set(key, read().catch((err) => (vaultReads.delete(key), Promise.reject(err))));
    return vaultReads.get(key);
  };

  // 9 Dec 2026 (speed): his chat row (creator flag, lists) is read once per job, not once for each question.
  const chatRows = new Map();
  const readRow = (userUuid, opts) => call(`/chats?userUuids=${userUuid}&size=1`, {}, opts).then((r) => r.json()).then((b) => b.data?.find((c) => c.user?.uuid === userUuid)); // never another chat's row, 22 Dec 2026
  const rowOf = (userUuid) => {
    if (!chatRows.has(userUuid)) chatRows.set(userUuid, readRow(userUuid).catch((err) => (chatRows.delete(userUuid), Promise.reject(err))));
    return chatRows.get(userUuid);
  };

  const fansBy = async (query, maxPages) => new Set((await pages(`/chats?${query}`, maxPages)).map((chat) => chat.user.uuid));
  // 31 Dec 2026: a light sweep reads only the newest pages of these long lists; the full read comes every few sweeps (see sweep.mjs).
  let lightPages = 0;
  const upTo = (full, light = 1) => (lightPages ? [light, () => {}] : [full]);
  let subscribers; // one read per job, shared by the two subscriber lists
  const subscriberChats = () => (subscribers ??= pages("/chats?filter=subscribers", ...upTo(40)));

  // 30 Dec 2026: the limit was 20 pages (1,000 chats). The account passed it on 29 Dec at 04:23 UTC and both reads failed on every
  // sweep, so silent newcomers, re-subscribers and come-online nudges got nothing for 19 hours. Newest chats come first, so a list
  // over the limit is used as far as it was read, and the sweep reports it. One read per sweep, shared by the two lists below.
  let fanChats;
  let fanChatsCut = 0; // chats read when the list was longer than the limit, else 0
  const allFanChats = () =>
    (fanChats ??= pages("/chats?filter=exclude_creators", lightPages || FAN_CHAT_PAGES, (read) => (fanChatsCut = read)).then(
      (chats) => [...new Map(chats.map((chat) => [chat.user.uuid, chat])).values()], // a chat can move to another page during the read
      (err) => ((fanChats = undefined), Promise.reject(err)),
    ));

  // 28 Dec 2026 (a buyer waited 8 minutes): Fanvue's message list and its webhooks ran 5-7 minutes behind while the chat list was live,
  // so his new message was not there and the job ended with "already answered". `tail` holds what the list does not have yet: the
  // chat row's last message, what this job sent, and what earlier jobs sent (carry). It goes on top of the newest page until the
  // list has caught up. The chat row is read once per job, and again on every read only while the list is behind.
  const live = new Map();
  const liveState = (fanUuid) => live.get(fanUuid) ?? live.set(fanUuid, { page: [], tail: [], checked: false, unread: 0 }).get(fanUuid);
  const timeOf = (m) => Date.parse(m?.sentAt ?? "") || 0;
  const addTail = (st, m) => {
    if (m?.uuid && !st.tail.some((x) => x.uuid === m.uuid)) st.tail.push(m);
  };
  /** The page with the tail on top. A line the list has, or has moved past (he deleted it), leaves the tail. */
  function onTop(st) {
    const newest = timeOf(st.page[0]);
    st.tail = st.tail.filter((m) => !st.page.some((p) => p.uuid === m.uuid) && timeOf(m) > newest - 5000).sort((x, y) => timeOf(y) - timeOf(x));
    return st.tail.length ? [...st.tail, ...st.page].slice(0, PAGE_SIZE) : st.page;
  }
  async function addLive(fanUuid, page, fresh) {
    if (!Array.isArray(page)) return page;
    const st = liveState(fanUuid);
    st.page = page;
    onTop(st);
    const again = st.checked && (fresh || st.tail.length > 0);
    if (!st.checked || again) {
      // A repeat read never waits out a rate limit: it must not hold up a reply.
      const row = again ? await readRow(fanUuid, { once: true }).catch(() => null) : listRows.get(fanUuid) ?? (await rowOf(fanUuid).catch(() => null));
      st.checked = true;
      const last = row?.lastMessage;
      if (last?.uuid && timeOf(last) > timeOf(page[0]) && !page.some((m) => m.uuid === last.uuid)) {
        // appUuid "unknown": the row does not say who typed it, so it never counts as typed by hand.
        addTail(st, { ...last, type: last.type ?? "SINGLE_RECIPIENT", sender: { uuid: last.senderUuid, ...(last.senderUuid === fanUuid && row.user?.handle ? { handle: row.user.handle } : {}) }, mediaUuids: [], pricing: null, appUuid: "unknown" });
        st.unread = Number(row.unreadMessagesCount) || 0;
      }
    }
    return onTop(st);
  }
  /** Sends one message and keeps it in the tail under the id Fanvue gives it, so it is never missing from what the job reads next. */
  async function send(fanUuid, body) {
    const res = await call(`/chats/${fanUuid}/message`, { method: "POST", body: JSON.stringify(body) });
    const uuid = (await res.json().catch(() => null))?.messageUuid;
    if (!uuid) return undefined;
    addTail(liveState(fanUuid), {
      uuid, text: body.text ?? "", sentAt: new Date().toISOString(), sender: { uuid: "her" }, type: "SINGLE_RECIPIENT", hasMedia: !!body.mediaUuids?.length,
      mediaUuids: body.mediaUuids ?? [], pricing: body.price ? { USD: { price: body.price } } : null, purchasedAt: null, appUuid: "sent",
    });
    return uuid;
  }

  return {
    /** True while the message list lacks something the chat list already shows for this fan (or, without a fan, for anyone read so far). */
    isBehind: (fanUuid) => (fanUuid ? !!live.get(fanUuid)?.tail.length : [...live.values()].some((st) => st.tail.length)),
    /** What the list lacks now, newest first (kept for the next job, see withUnseen in chat.mjs). */
    // 31 Dec 2026 (vivid-prawn-53 waited 15 minutes): a line just sent sits at the end of the tail, and withUnseen cuts from the end when
    // the note is full, so her newest line was lost and the next jobs waited for it. Sorted here, the oldest lines go first.
    unseen: (fanUuid) => [...(live.get(fanUuid)?.tail ?? [])].sort((x, y) => timeOf(y) - timeOf(x)),
    /** Adds lines an earlier job sent or read that the list may still lack; returns the newest page with them. */
    carry(fanUuid, messages, lines) {
      const st = liveState(fanUuid);
      if (!st.checked || !lines.length) return messages;
      for (const m of lines) addTail(st, m);
      return onTop(st);
    },
    /** How many messages the chat list counted as unread when it showed a message the list lacks. */
    unreadCount: (fanUuid) => live.get(fanUuid)?.unread ?? 0,
    /** Light sweep: read only this many of the newest pages of the chat list, and one of the other long lists. */
    readLight(chatPages) {
      lightPages = chatPages;
    },
    /** Whether the chat's newest message may be his, from the lists read in this job; `unseen` for a chat none of them showed. */
    mayBeHisTurn: (uuid, unseen = true) => (listRows.has(uuid) ? !listRows.get(uuid).lastMessage || maybeHisTurn(listRows.get(uuid)) : unseen),
    /** Runs a send tool with every Fanvue call allowed to wait out 429s until `ms` from now (under the 150 s tool timeout). */
    async patient(ms, fn) {
      patientTools += 1;
      patientUntil = Math.max(patientUntil, Date.now() + ms);
      try {
        return await fn();
      } finally {
        patientTools -= 1;
      }
    },
    /** One media item of a message, with signed URLs (used to look at a fan's photo). */
    async messageMedia(userUuid, messageUuid, mediaUuid) {
      const body = await (await call(`/chats/${userUuid}/messages/${messageUuid}/media?mediaUuids=${mediaUuid}`)).json();
      return body.results?.[mediaUuid] ?? {};
    },
    /** Owner, 4 Nov 2026: every creator account in the chats is a research chat. Uuids only. */
    // The "creators" smart list is not a reliable filter (it returned fans too), so each chat's own isCreator decides.
    // Archived chats are not in the normal list, and many creators sit there (owner, 4 Nov 2026), so both are read.
    async listCreatorChats() {
      const [active, archived] = await Promise.all([pages("/chats?smartListIds=creators", ...upTo(10)), pages("/chats?filter=archived", ...upTo(10))]);
      return new Set([...active, ...archived].filter((chat) => chat.isCreator === true).map((chat) => chat.user.uuid));
    },
    /** True when the other side of this chat is a creator account. */
    async isCreator(userUuid) {
      return !!(await rowOf(userUuid))?.isCreator;
    },
    /** True when he subscribes to her now (free trial included). Read live: the Worker's list can be minutes old. */
    async isSubscriber(userUuid) {
      const body = await (await call(`/chats?filter=subscribers&userUuids=${userUuid}&size=1`)).json();
      return !!body.data?.some((c) => c.user?.uuid === userUuid);
    },
    /** Owner, 28 Dec 2026: a creator who follows her is a newcomer too (vivid-teamwork-703 got no reply). */
    async isFollower(userUuid) {
      const body = await (await call(`/chats?filter=followers&userUuids=${userUuid}&size=1`)).json();
      return !!body.data?.some((c) => c.user?.uuid === userUuid);
    },
    /** The custom lists this fan is on (uuids). */
    async fanLists(userUuid) {
      return ((await rowOf(userUuid))?.customLists ?? []).map((l) => l.uuid);
    },
    /**
     * Media uuids she shared with him, from the chat's media list. It keeps photos of messages deleted since, which the message
     * list leaves out (10 Dec 2026). The newest 200 items are enough on top of the messages.
     */
    async sharedMedia(fanUuid) {
      const uuids = [];
      let cursor;
      for (let page = 0; page < 4; page++) {
        const next = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
        const body = await (await call(`/chats/${fanUuid}/media?limit=${PAGE_SIZE}${next}`)).json();
        uuids.push(...body.data.filter((m) => m.ownerUuid !== fanUuid).map((m) => m.uuid));
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      return uuids;
    },
    async deleteMessage(fanUuid, messageUuid) {
      await call(`/chats/${fanUuid}/messages/${messageUuid}`, { method: "DELETE" });
    },
    /**
     * One page, newest first. Pass the oldest uuid seen so far to get the page before it. The newest page also carries what only the
     * chat list shows yet (see addLive); `fresh` reads that row again (right before a send).
     */
    async fetchMessages(fanUuid, before, { fresh = false } = {}) {
      const anchor = before ? `&beforeMessageUuid=${before}` : "";
      try {
        const res = await call(`/chats/${fanUuid}/messages?size=${PAGE_SIZE}&markAsRead=false${anchor}`);
        const page = (await res.json()).data;
        return before ? page : await addLive(fanUuid, page, fresh);
      } catch (err) {
        // 9 Dec 2026: for the first minutes of a new chat Fanvue answers 404 "Conversation not found" here, while the chat list
        // already has it and sending works. Every job for a new subscriber failed. Its newest message is read from the list instead.
        if (err.status !== 404 || before) throw err;
        const chat = (await (await call(`/chats?userUuids=${fanUuid}&size=1`)).json()).data?.find((c) => c.user?.uuid === fanUuid);
        const last = chat?.lastMessage;
        if (!last) throw err;
        return [{ ...last, sender: { uuid: last.senderUuid }, mediaUuids: [], pricing: null }];
      }
    },
    /**
     * The text of his comment on her post (by comment id, else his newest one there), at most 500 characters, or null.
     * Fanvue's comment shape is read loosely, so a field rename leaves the comment out instead of failing the job.
     */
    async postComment(postUuid, commentId, fanUuid) {
      const body = await (await call(`/posts/${encodeURIComponent(postUuid)}/comments?size=${PAGE_SIZE}&page=1`)).json();
      const comments = Array.isArray(body?.data) ? body.data : [];
      const author = (c) => c?.user?.uuid ?? c?.author?.uuid ?? c?.actor?.uuid ?? c?.fan?.uuid ?? c?.userUuid;
      const found = comments.find((c) => (c?.uuid ?? c?.id) === commentId) ?? comments.find((c) => author(c) === fanUuid);
      const text = found?.text ?? found?.content ?? found?.comment ?? found?.comment_text;
      return typeof text === "string" && text.trim() ? text.trim().slice(0, 500) : null;
    },
    async getNotes(fanUuid) {
      try {
        return (await (await call(`/chats/${fanUuid}/notes`)).json()).notes;
      } catch (err) {
        if (err.status === 404) return ""; // 9 Dec 2026: a brand-new chat (see fetchMessages) has no notes yet
        throw err;
      }
    },
    async putNotes(fanUuid, notes) {
      await call(`/chats/${fanUuid}/notes`, { method: "PUT", body: JSON.stringify({ notes }) });
    },
    async markChatUnread(fanUuid) {
      await call(`/chats/${fanUuid}`, { method: "PATCH", body: JSON.stringify({ isRead: false }) });
    },
    /** Shows "typing..." to the fan; best-effort, never throws. */
    async setTyping(fanUuid, isTyping = true) {
      try {
        await call(`/chats/${fanUuid}/typing`, { method: "POST", body: JSON.stringify({ isTyping }) });
      } catch {}
    },
    async sendText(fanUuid, text) {
      return send(fanUuid, { text });
    },
    /** One photo, free or with a price in cents (minimum 300). */
    async sendPhoto(fanUuid, text, mediaUuid, priceCents) {
      return send(fanUuid, { text, mediaUuids: [mediaUuid], ...(priceCents ? { price: priceCents } : {}) });
    },
    /** Several photos in one paid message (price in cents, minimum 300) with one free preview. */
    async sendPpvPack(fanUuid, text, mediaUuids, previewUuid, priceCents) {
      return send(fanUuid, { text, mediaUuids, mediaPreviewUuid: previewUuid, price: priceCents });
    },
    /** Several photos in one free message. */
    async sendPhotos(fanUuid, text, mediaUuids) {
      return send(fanUuid, { text, mediaUuids });
    },
    /** One voice note: audio media with no text. Upload it with uploadAudio first and wait until it is ready. */
    async sendVoice(fanUuid, mediaUuid) {
      return send(fanUuid, { mediaUuids: [mediaUuid] });
    },
    /**
     * Uploads audio bytes to the vault (needs the write:media scope) and returns the mediaUuid once Fanvue has processed it.
     * Fanvue's multipart upload: open a session, PUT each part to its signed URL, complete, poll until ready.
     */
    async uploadAudio(name, filename, bytes, { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), maxWaitMs = 30_000 } = {}) {
      const session = await (await call("/media/uploads", { method: "POST", body: JSON.stringify({ name, filename, mediaType: "audio", sizeBytes: bytes.length }) })).json();
      const total = session.totalParts ?? Math.ceil(bytes.length / session.partSize);
      const signed = await (await call(`/media/uploads/${encodeURIComponent(session.uploadId)}/parts/urls?from=1&to=${total}`)).json();
      const parts = [];
      for (const { partNumber, url } of signed.parts) {
        const start = (partNumber - 1) * session.partSize;
        const put = await fetch(url, { method: "PUT", body: bytes.subarray(start, start + session.partSize) });
        if (!put.ok) throw new FanError(put.status, `PUT upload part failed: ${put.status}`);
        parts.push({ PartNumber: partNumber, ETag: put.headers.get("etag") ?? "" });
      }
      await call(`/media/uploads/${encodeURIComponent(session.uploadId)}`, { method: "PATCH", body: JSON.stringify({ parts }) });
      const started = Date.now();
      for (;;) {
        const media = await (await call(`/media/${session.mediaUuid}`)).json();
        if (media.status === "ready") return session.mediaUuid;
        if (media.status === "error") throw new FanError(0, "audio processing failed");
        if (Date.now() - started > maxWaitMs) throw new FanError(0, "audio not ready in time");
        await sleep(1000);
      }
    },
    /** Everyone credited to this tracking link who subscribed or followed and still has an account (needs read:tracking_links). */
    async listLinkJoiners(linkUuid) {
      const joined = [];
      let cursor = "";
      for (let page = 0; page < 50; page++) {
        const after = cursor ? `&cursor=${encodeURIComponent(cursor)}` : "";
        const body = await (await call(`/tracking-links/${linkUuid}/users?limit=100${after}`)).json();
        for (const u of body.data) if (u.creditedLinkUuid === linkUuid && u.status && u.status !== "deleted") joined.push(u.uuid);
        cursor = body.nextCursor;
        if (!cursor) break;
      }
      return joined;
    },
    async addToList(listUuid, userUuids) {
      for (let i = 0; i < userUuids.length; i += 100) {
        await call(`/chats/lists/custom/${listUuid}/members`, {
          method: "POST",
          body: JSON.stringify({ userUuids: userUuids.slice(i, i + 100) }),
        });
      }
    },
    /** Takes one fan off a custom list (review, 28 Nov 2026: a fan on "ignore" who subscribes again gets one more try). */
    async removeFromList(listUuid, userUuid) {
      await call(`/chats/lists/custom/${listUuid}/members/${userUuid}`, { method: "DELETE" });
    },
    /** Fans whose chat is marked unanswered. */
    listUnansweredFans: () => fansBy("filter=not_answered&filter=exclude_creators", 10),
    /** Every fan who has spent money, and every subscriber (free trials included). */
    listSpenderFans: () => fansBy("filter=spenders", 10),
    listSubscriberFans: async () => new Set((await subscriberChats()).map((chat) => chat.user.uuid)),
    /** 23 Dec 2026: creator accounts that subscribe to her and may be waiting. The unanswered lists below leave creators out. */
    listCreatorSubscribers: async () => (await subscriberChats()).filter((chat) => chat.isCreator === true && maybeHisTurn(chat)).map((chat) => chat.user.uuid),
    /** Only the newest page (newcomers are there): the whole list is too long to read, and the Worker remembers those seen before. */
    async listCreatorFollowers() {
      const body = await (await call(`/chats?filter=followers&size=${PAGE_SIZE}&page=1`)).json();
      return body.data.filter((chat) => chat.isCreator === true).map((chat) => ({ uuid: chat.user.uuid, waiting: maybeHisTurn(chat) }));
    },
    /**
     * Chats with unread messages or whose newest message is the fan's, with the lists he is on (owner, 15 Nov 2026: every
     * deploy answers all unread chats unless the fan is on "ignore"). A chat the bot read but did not answer still counts.
     */
    async listWaitingChats() {
      const chats = await allFanChats();
      return chats
        .filter((chat) => chat.unreadMessagesCount > 0 || chat.lastMessage?.senderRole === "FAN")
        .map((chat) => ({ uuid: chat.user.uuid, lists: (chat.customLists ?? []).map((l) => l.uuid) }));
    },
    /** The chats with the newest messages where he wrote last, from one read of the live chat list (28 Dec 2026). */
    async listLatestWaiting() {
      const chats = await pages("/chats?filter=exclude_creators", 1);
      return chats
        .filter((chat) => chat.lastMessage?.uuid && chat.lastMessage.senderUuid === chat.user?.uuid && !isAutomatedOrBroadcast({ type: "", ...chat.lastMessage }))
        .map((chat) => ({ uuid: chat.user.uuid, newest: chat.lastMessage.uuid, lists: (chat.customLists ?? []).map((l) => l.uuid) }));
    },
    /** How many chats were read when the list was longer than the limit; 0 when it was read in full. */
    fanChatsCut: () => fanChatsCut,
    /** Every non-creator chat with the custom lists the fan is on, and when the last message was sent and by whom. */
    async listAllFans() {
      const chats = await allFanChats();
      return chats.map((chat) => ({ uuid: chat.user.uuid, isCreator: chat.isCreator, lists: (chat.customLists ?? []).map((l) => l.uuid), createdAt: Date.parse(chat.createdAt ?? "") || 0, lastAt: Date.parse(chat.lastMessage?.sentAt ?? "") || 0, lastByFan: chat.lastMessage?.senderRole === "FAN", lastType: chat.lastMessage?.type ?? "" }));
    },
    /**
     * Who of these fans is online now, 100 per call. Fans who hide their status read as offline with no lastSeenAt, so
     * they are left out of `offline`: a follow-up is never held for someone whose status cannot be seen.
     */
    async onlineStatuses(userUuids) {
      const online = [];
      const offline = [];
      for (let i = 0; i < userUuids.length; i += 100) {
        const body = await (await call("/chats/statuses", { method: "POST", body: JSON.stringify({ userUuids: userUuids.slice(i, i + 100) }) })).json();
        for (const [uuid, status] of Object.entries(body ?? {})) {
          if (status?.isOnline) online.push(uuid);
          else if (status?.lastSeenAt) offline.push(uuid);
        }
      }
      return { online, offline };
    },
    async getFanInsights(fanUuid) {
      return (await call(`/insights/fans/${fanUuid}`)).json();
    },
    // `vault` is the Worker's saved copy (see vault.mjs); a folder it does not hold is read live.
    listFolders: () => once("folders", async () => vault?.folders ?? pages("/vault/folders", 4)),
    listFolderMedia: (folder) => once(`media:${folder}`, async () => vault?.media?.[folder] ?? pages(`/vault/folders/${encodeURIComponent(folder)}/media`, 6)),
    /** Media in every post, scheduled and unpublished ones included. */
    async listPostedMedia() {
      // 31 Dec 2026: the same for every fan, so the saved copy is used and only the newest page is read live.
      const saved = vault?.posted;
      const posts = saved ? await newestPage("/posts?includeUnpublished=true") : await pages("/posts?includeUnpublished=true", 20);
      return new Set([...(saved ?? []), ...posts.flatMap((p) => [...(p.mediaUuids ?? []), ...(p.mediaPreviewUuid ? [p.mediaPreviewUuid] : [])])]);
    },
    /** Media in mass messages that are still scheduled, so a photo meant as a gift later is never sold now. */
    async listScheduledMassMedia() {
      const saved = vault?.scheduled;
      const mass = saved ? await newestPage("/chats/mass-messages") : await pages("/chats/mass-messages", 10);
      return new Set([...(saved ?? []), ...mass.filter((m) => m.status === "SCHEDULED").flatMap((m) => m.mediaUuids ?? [])]);
    },
  };
}
