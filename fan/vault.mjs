// Owner, 9 Dec 2026: the vault changes rarely, so its folder list is read once every 3 hours (by the sweep), kept by the Worker
// and handed to each reply job. Reading it in every reply (79+ calls) used up Fanvue's 200 calls a minute.
const PAUSE_MS = 400; // one folder at a time, so the rebuild does not take the minute's limit from replies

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
  const folders = await api.listFolders();
  const media = {};
  for (const { name } of folders) {
    media[name] = (await api.listFolderMedia(name)).map(slim);
    if (pauseMs) await new Promise((r) => setTimeout(r, pauseMs));
  }
  return { folders: folders.map((f) => ({ name: f.name, createdAt: f.createdAt })), media };
}
