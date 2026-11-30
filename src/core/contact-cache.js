/**
 * Shared bounded LRU + TTL contact display-name cache with in-flight request deduplication.
 *
 * Used by BotConnector, AvatarDispatcher, and IM helpers so contact lookups never grow
 * unbounded or fire duplicate N+1 requests for the same `open_id`.
 */
const DEFAULT_MAX_ENTRIES = 500;
const DEFAULT_HIT_TTL_MS = 10 * 60_000;
const DEFAULT_MISS_TTL_MS = 60_000;

export class ContactNameCache {
  #client;
  #now;
  #maxEntries;
  #hitTtlMs;
  #missTtlMs;
  #entries = new Map(); // openId -> { name, expiresAt }
  #inflight = new Map(); // `${identity}:${openId}` -> Promise<string>

  constructor({
    client,
    now = () => Date.now(),
    maxEntries = DEFAULT_MAX_ENTRIES,
    hitTtlMs = DEFAULT_HIT_TTL_MS,
    missTtlMs = DEFAULT_MISS_TTL_MS,
  }) {
    this.#client = client;
    this.#now = now;
    this.#maxEntries = Math.max(16, maxEntries);
    this.#hitTtlMs = hitTtlMs;
    this.#missTtlMs = missTtlMs;
  }

  get size() {
    return this.#entries.size;
  }

  /** Pre-seed a known display name (e.g. from an incoming message payload) to avoid an extra lookup. */
  prime(openId, name) {
    const id = typeof openId === 'string' ? openId.trim() : '';
    const clean = typeof name === 'string' ? name.trim() : '';
    if (!id || !clean) return;
    this.#set(id, clean, this.#hitTtlMs);
  }

  #set(openId, name, ttlMs) {
    if (this.#entries.has(openId)) this.#entries.delete(openId);
    this.#entries.set(openId, { name, expiresAt: this.#now() + ttlMs });
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  async resolve(openId, { identity = 'auto', signal } = {}) {
    const id = typeof openId === 'string' ? openId.trim() : '';
    if (!id || !this.#client) return '';

    const now = this.#now();
    const cached = this.#entries.get(id);
    if (cached && now < cached.expiresAt) {
      // Refresh LRU recency
      this.#entries.delete(id);
      this.#entries.set(id, cached);
      return cached.name;
    }

    const inflightKey = `${identity}:${id}`;
    const existing = this.#inflight.get(inflightKey);
    if (existing) return existing;

    const req = (async () => {
      let name = '';
      try {
        const res = await this.#client.request({
          method: 'GET',
          path: `/open-apis/contact/v3/users/${encodeURIComponent(id)}`,
          params: { user_id_type: 'open_id' },
          identity,
          ...(signal ? { signal } : {}),
        });
        name = String(res?.data?.user?.name ?? res?.data?.user?.en_name ?? '').trim();
      } catch {
        // Best-effort lookup; negative-cache briefly to prevent storms
      }
      this.#set(id, name, name ? this.#hitTtlMs : this.#missTtlMs);
      return name;
    })().finally(() => {
      if (this.#inflight.get(inflightKey) === req) this.#inflight.delete(inflightKey);
    });

    this.#inflight.set(inflightKey, req);
    return req;
  }

  clear() {
    this.#entries.clear();
    this.#inflight.clear();
  }
}
