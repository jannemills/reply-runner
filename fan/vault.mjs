// Owner, 9 Dec 2026: the vault changes rarely, so its folder list is read once every 3 hours (by the sweep), kept by the Worker
// and handed to each reply job. Reading it in every reply (79+ calls) used up Fanvue's 200 calls a minute.
const PAUSE_MS = 800; // one folder at a time, so the rebuild does not take the minute's limit from replies
const FULL_WAITS = 2;  // 28 Dec 2026: when the minute's limit is used up, wait for the next minute and go on, instead of starting over

// Only what choosing a photo uses: no pictures and no signed URLs.
const slim = (m) => ({
  uuid: m.uuid,
  name: m.name,
  status: m.status,
  mediaType: m.mediaType,
  createdAt: m.createdAt,
  description: m.description,
  recommendedPrice: m.recommendedPrice,
  tags: m.tags ? { tags: m.tags.tags, nsfwCategory: m.tags.nsfwCategory, setting: m.tags.setting, position: m.tags.position, description: m.tags.description } : undefined,
});

/** Every folder and its media. Throws if any folder cannot be read: a partial list is never kept. */
export async function readVault(api, pauseMs = PAUSE_MS) {
  let waits = 0;
  const patiently = async (read) => {
    for (;;) {
      try {
        return await read();
      } catch (err) {
        if (err?.status !== 429 || waits >= FULL_WAITS) throw err;
        waits++;
        await new Promise((r) => setTimeout(r, pauseMs * 80));
      }
    }
  };
  const folders = await patiently(() => api.listFolders());
  const media = {};
  for (const { name } of folders) {
    media[name] = (await patiently(() => api.listFolderMedia(name))).map(slim);
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  // 31 Dec 2026: what is in her posts and scheduled mass messages is the same for every fan too. If either cannot be read it is
  // left out, and each reply job reads that list itself as before.
  const extra = {};
  for (const [key, read] of [["posted", "listPostedMedia"], ["scheduled", "listScheduledMassMedia"]])
    if (api[read]) await patiently(() => api[read]()).then((set) => (extra[key] = [...set]), () => {});
  return { folders: folders.map((f) => ({ name: f.name, createdAt: f.createdAt })), media, ...extra };
}
