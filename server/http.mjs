const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Spaces out call starts so each provider stays under its rate limit. Calls may overlap. */
export function throttle(gapMs) {
  let gate = Promise.resolve();
  return (fn) => {
    const turn = gate;
    gate = turn.then(() => sleep(gapMs));
    return turn.then(fn);
  };
}

/** TTL cache that also shares one in-flight request between callers. */
export function cache() {
  const store = new Map();
  return (key, ttlMs, fn) => {
    const hit = store.get(key);
    if (hit && hit.expires > Date.now()) return hit.value;
    const value = fn();
    store.set(key, { value, expires: Date.now() + ttlMs });
    value.catch(() => store.delete(key));
    return value;
  };
}

// Messages name only the host, never the URL: it can carry an API key.
export async function getJson(url, init = {}, retryMs = 700) {
  const host = new URL(url).hostname;
  for (let attempt = 1; ; attempt++) {
    let res, body;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(20000) });
      if (res.ok) body = await res.json();
    } catch (e) {
      if (attempt < 3) { await sleep(retryMs * attempt); continue; }
      throw new Error(`Couldn't reach ${host}. Check the internet connection or VPN.`, { cause: e });
    }
    if (res.ok) return body;
    if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(retryMs * 3 * attempt); continue; }
    throw new Error(`${host} returned HTTP ${res.status}`);
  }
}
