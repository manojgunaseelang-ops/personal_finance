const TIME_URL = 'https://www.cloudflare.com/cdn-cgi/trace';
const CACHE_DURATION_MS = 60_000;

let cachedTime = 0;
let synchronizedAt = 0;

async function getNetworkTime() {
  const now = Date.now();
  if (cachedTime && now - synchronizedAt < CACHE_DURATION_MS) {
    return cachedTime + (now - synchronizedAt);
  }

  const requestStartedAt = Date.now();
  const response = await fetch(TIME_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Network time request failed with status ${response.status}.`);

  const serverTime = Date.parse(response.headers.get('date') || '');
  if (!Number.isFinite(serverTime)) throw new Error('Network time response did not contain a valid date.');

  synchronizedAt = Date.now();
  cachedTime = serverTime + (synchronizedAt - requestStartedAt) / 2;
  return cachedTime;
}

module.exports = { getNetworkTime };