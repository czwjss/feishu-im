/**
 * Shared bounded LRU + TTL contact display-name cache with in-flight request deduplication.
 *
 * Used by BotConnector, AvatarDispatcher, and IM helpers so contact lookups never grow
 * unbounded or fire duplicate N+1 requests for the same `open_id`.
 */
const DEFAULT_MAX_ENTRIES = 500;
const DEFAULT_HIT_TTL_MS = 10 * 60_000;
const DEFAULT_MISS_TTL_MS = 60_000;

function isAbortError(err) {
  if (!err || typeof err !== 'object') return false;
  return err.name === 'AbortError'
    || err.code === 'ABORT_ERR'
    || err.code === 'ERR_CANCELED'
    || err.type === 'cancelled'
    || err.subtype === 'aborted';
}

function raceWithSignal(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve('');
  return new Promise((resolve) => {
    const onAbort = () => resolve('');
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve('');
      },
    );
  });
}

export class ContactNameCache {
  #client;
  #now;
  #maxEntries;
  #hitTtlMs;
  #missTtlMs;
  #epoch = 0;
  #entries = new Map(); // `${identity}:${openId}` (or `*:${openId}` when primed) -> { name, expiresAt }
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
    this.#set(`*:${id}`, clean, this.#hitTtlMs);
  }

  #getFresh(key, now) {
    const cached = this.#entries.get(key);
    if (!cached) return null;
    if (now >= cached.expiresAt) {
      this.#entries.delete(key);
      return null;
    }
    // Refresh LRU recency
    this.#entries.delete(key);
    this.#entries.set(key, cached);
    return cached;
  }

  #set(key, name, ttlMs) {
    if (this.#entries.has(key)) this.#entries.delete(key);
    this.#entries.set(key, { name, expiresAt: this.#now() + ttlMs });
    while (this.#entries.size > this.#maxEntries) {
      const oldest = this.#entries.keys().next().value;
      if (oldest === undefined) break;
      this.#entries.delete(oldest);
    }
  }

  async resolve(openId, { identity = 'auto', signal } = {}) {
    const id = typeof openId === 'string' ? openId.trim() : '';
    if (!id || !this.#client || signal?.aborted) return '';

    const key = `${identity}:${id}`;
    const now = this.#now();
    const cached = this.#getFresh(key, now);
    if (cached && cached.name) return cached.name;
    const primed = this.#getFresh(`*:${id}`, now);
    if (primed && primed.name) return primed.name;
    if (cached) return cached.name;

    const existing = this.#inflight.get(key);
    if (existing) return raceWithSignal(existing, signal);

    const epoch = this.#epoch;
    const req = (async () => {
      let name = '';
      let aborted = false;
      try {
        const res = await this.#client.request({
          method: 'GET',
          path: `/open-apis/contact/v3/users/${encodeURIComponent(id)}`,
          params: { user_id_type: 'open_id' },
          identity,
        });
        name = String(res?.data?.user?.name ?? res?.data?.user?.en_name ?? '').trim();
      } catch (err) {
        aborted = isAbortError(err);
        // Best-effort lookup; negative-cache non-abort failures briefly to prevent storms
      }
      if (!aborted && this.#epoch === epoch) {
        this.#set(key, name, name ? this.#hitTtlMs : this.#missTtlMs);
      }
      return name;
    })().finally(() => {
      if (this.#inflight.get(key) === req) this.#inflight.delete(key);
    });

    this.#inflight.set(key, req);
    return raceWithSignal(req, signal);
  }

  clear() {
    this.#epoch += 1;
    this.#entries.clear();
    this.#inflight.clear();
  }
}
