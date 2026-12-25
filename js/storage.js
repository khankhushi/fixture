// Player data lives in Supabase. Each visitor is signed in anonymously; row-level
// security keeps every player to their own rows. This talks to Supabase's REST API
// directly (no client library) so the game loads fast. Supabase is the main record; the
// browser also keeps a copy of this player's games so the board shows instantly on open
// (and still works offline), then syncs with Supabase in the background.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const AUTH_KEY = 'fixture-auth'; // same key the old client used, so existing players keep their login
let session = null;
let uid = null;
let online = false;
const games = new Map(); // day -> { bracket, attempts, done, won }
let seenHelp = false;
const pending = new Map(); // day -> timer for debounced game upserts
const CACHE_KEY = 'fixture-games';
const TESTER_KEY = 'fixture-tester';

// The owners open the site once per device with ?me (e.g. khankhushi.github.io/fixture/?me).
// That device is then added to the testers table so it's left out of the player counts. The ?me is
// taken out of the address bar straight away, so it never ends up in a shared link.
// Local copies (localhost) are always testers.
let tester = false;
let testerSent = false;
try {
  const url = new URL(location.href);
  if (url.searchParams.has('me')) {
    tester = true;
    url.searchParams.delete('me');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    try { localStorage.setItem(TESTER_KEY, '1'); } catch { /* marked for this visit only */ }
  }
  if (['localhost', '127.0.0.1', ''].includes(location.hostname)) tester = true;
  if (localStorage.getItem(TESTER_KEY) === '1') tester = true;
} catch { /* not marked */ }
let cached = false;

// load the on-device copy straight away, before any network call
try {
  const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  if (c && c.games && typeof c.games === 'object') {
    for (const [d, g] of Object.entries(c.games)) if (g && Array.isArray(g.bracket)) games.set(Number(d), g);
    seenHelp = !!c.seenHelp;
    cached = true;
  }
} catch { /* no copy */ }
let cacheTimer = null;
function writeCache() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ games: Object.fromEntries(games), seenHelp })); } catch { /* not saved */ }
  }, 0);
}
/** True when this device has a copy of the player's games (so nothing to wait for). */
export const hasCache = () => cached;

export const isOnline = () => online;
/** True when this browser has played before (so there may be saved progress to wait for). */
export const hasSavedLogin = () => !!readSession();

function readSession() {
  try { const s = JSON.parse(localStorage.getItem(AUTH_KEY) || 'null'); return s?.access_token && s?.refresh_token ? s : null; } catch { return null; }
}
function writeSession(s) {
  session = s;
  try { localStorage.setItem(AUTH_KEY, JSON.stringify(s)); } catch { /* not saved */ }
}

async function authCall(path, body) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) { const e = new Error(`auth ${path} ${res.status}`); e.status = res.status; throw e; }
  const d = await res.json();
  return { ...d, expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600) };
}

async function ensureSession() {
  const now = Math.floor(Date.now() / 1000);
  if (session && session.expires_at - 60 > now) return session;
  if (session?.refresh_token) {
    try {
      writeSession(await authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token }));
      return session;
    } catch (err) {
      // A network hiccup (common when a phone wakes a tab) must never replace the player:
      // keep the login and let the caller try again later.
      if (!err.status || err.status >= 500 || err.status === 429) throw err;
      // Another tab may have just refreshed the same login; use its newer token if so.
      const stored = readSession();
      if (stored && stored.refresh_token !== session.refresh_token) {
        session = stored;
        if (session.expires_at - 60 > now) return session;
        writeSession(await authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token }));
        return session;
      }
      // the login really is gone (revoked or expired); only then start a new player
    }
  }
  writeSession(await authCall('signup', {})); // new anonymous player
  return session;
}

async function rest(path, { method = 'GET', body, prefer } = {}) {
  await ensureSession();
  const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${session.access_token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (prefer) headers.Prefer = prefer;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, keepalive: method !== 'GET' });
  if (!res.ok) throw new Error(`${method} ${path.split('?')[0]} ${res.status}`);
  return res.status === 204 ? null : res.json().catch(() => null);
}

let syncing = null;
/**
 * Sign in and load this player's saved games. Safe to call again (e.g. when a phone
 * brings the tab back); it retries a few times, because a just-woken phone often has
 * no network for the first second or two.
 */
export function initStorage({ tries = 4 } = {}) {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn('Fixture: Supabase is not configured (js/config.js); progress is not saved.');
    return Promise.resolve(false);
  }
  if (!syncing) {
    syncing = (async () => {
      for (let i = 0; i < tries; i += 1) {
        if (i) await new Promise((r) => setTimeout(r, 700 * 2 ** (i - 1))); // 0.7s, 1.4s, 2.8s
        if (await loadOnce()) return true;
      }
      return false;
    })().finally(() => { syncing = null; });
  }
  return syncing;
}

async function loadOnce() {
  try {
    session = session || readSession();
    await ensureSession();
    uid = session.user?.id;
    if (!uid) throw new Error('no user id');
    const [player, rows] = await Promise.all([
      rest('players?on_conflict=id&select=seen_help', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates,return=representation',
        body: {
          id: uid,
          last_seen: new Date().toISOString(),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
          language: navigator.language || null,
        },
      }),
      // games need the player row (foreign key) only for writes; reading can run in parallel
      rest('games?select=day,bracket,attempts,done,won&order=day.asc'),
    ]);
    // owners' devices (opened with ?me) go in the separate testers table; needs the player row first
    if (tester && !testerSent) {
      testerSent = true;
      // a plain insert: players may only add rows, not read them, so "already marked" comes back as 409
      rest('testers', { method: 'POST', prefer: 'return=minimal', body: { player_id: uid } })
        .catch((err) => { if (!/ 409$/.test(err.message)) { testerSent = false; console.error('Fixture: marking tester failed', err); } });
    }
    const helpSeenBeforeLoad = seenHelp;
    seenHelp = seenHelp || !!player?.[0]?.seen_help;
    const remoteDays = new Set();
    for (const r of rows || []) {
      remoteDays.add(r.day);
      const remote = { bracket: r.bracket, attempts: r.attempts || [], done: r.done, won: r.won };
      const local = games.get(r.day);
      // never lose played attempts: keep whichever copy has played further
      if (pending.has(r.day) && !remote.done) continue; // a newer local change is about to be saved
      if (!local || remote.done || remote.attempts.length >= (local.attempts || []).length) games.set(r.day, remote);
    }
    online = true;
    // anything played on this device that the server doesn't have yet (e.g. offline): send it
    for (const [d, g] of games) {
      const r = (rows || []).find((x) => x.day === d);
      if (!pending.has(d) && (!remoteDays.has(d) || (!r.done && (g.done || (g.attempts || []).length > (r.attempts || []).length)))) flushGame(d);
    }
    cached = true;
    writeCache();
    if (helpSeenBeforeLoad && !player?.[0]?.seen_help) { seenHelp = false; setSeenHelp(); }
  } catch (err) {
    console.error('Fixture: could not connect to Supabase; will try again.', err);
    if (!online) return false; // was never connected
    return true; // already loaded once; keep saving with what we have
  }
  return online;
}

/** Send any waiting saves now (the page is being hidden or closed). */
export function flushPending() {
  for (const [day, t] of pending) { clearTimeout(t); flushGame(day); }
}

export function getGame(day) {
  return games.get(day) || null;
}

/** Save today's game state (debounced). */
export function saveGame(day, state) {
  games.set(day, state);
  writeCache();
  if (!online) return;
  clearTimeout(pending.get(day));
  pending.set(day, setTimeout(() => flushGame(day), state.done ? 0 : 600));
}

async function flushGame(day) {
  pending.delete(day);
  const g = games.get(day);
  if (!g || !online) return;
  try {
    await rest('games?on_conflict=player_id,day', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=minimal',
      body: {
        player_id: uid, day,
        bracket: g.bracket, attempts: g.attempts, attempts_used: g.attempts.length,
        done: g.done, won: g.won, updated_at: new Date().toISOString(),
      },
    });
  } catch (err) { console.error('Fixture: saving game failed', err); }
}

/** Log one played attempt (daily or practice) for analytics. */
export async function logAttempt({ mode, day, attemptNo, bracket, won, champion, out }) {
  if (!online) return;
  try {
    await rest('attempts', {
      method: 'POST',
      prefer: 'return=minimal',
      body: { player_id: uid, mode, day, attempt_no: attemptNo, bracket, champion, won, out_round: out ? out.round : null, out_by: out ? out.by : null },
    });
  } catch (err) { console.error('Fixture: logging attempt failed', err); }
}

export function getSeenHelp() {
  return seenHelp;
}

export async function setSeenHelp() {
  if (seenHelp) return;
  seenHelp = true;
  writeCache();
  if (!online) return;
  try { await rest(`players?id=eq.${uid}`, { method: 'PATCH', prefer: 'return=minimal', body: { seen_help: true } }); }
  catch (err) { console.error('Fixture: saving help flag failed', err); }
}

/** Stats derived from this player's finished daily games. */
export function loadStats() {
  const s = { played: 0, wins: 0, cur: 0, max: 0, dist: [0, 0, 0, 0, 0], lastWinDay: null };
  const days = [...games.keys()].sort((a, b) => a - b);
  let run = 0;
  let prevWin = null;
  for (const d of days) {
    const g = games.get(d);
    if (!g.done) continue;
    s.played += 1;
    if (g.won) {
      s.wins += 1;
      s.dist[Math.min(5, Math.max(1, g.attempts.length)) - 1] += 1;
      run = prevWin === d - 1 ? run + 1 : 1;
      prevWin = d;
      s.max = Math.max(s.max, run);
      s.lastWinDay = d;
    } else {
      run = 0;
      prevWin = null;
    }
  }
  s.cur = run;
  return s;
}

/** Current streak as it should be displayed today (a missed day breaks it). */
export function displayStreak(s, today) {
  return s.lastWinDay != null && s.lastWinDay >= today - 1 ? s.cur : 0;
}
