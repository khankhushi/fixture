// Player data lives in Supabase. Each visitor is signed in anonymously; row-level
// security keeps every player to their own rows. This talks to Supabase's REST API
// directly (no client library) so the game loads fast. Only the login token is kept
// in the browser. If Supabase is unreachable, the game still plays (in memory only).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const AUTH_KEY = 'fixture-auth'; // same key the old client used, so existing players keep their login
let session = null;
let uid = null;
let online = false;
const games = new Map(); // day -> { bracket, attempts, done, won }
let seenHelp = false;
const pending = new Map(); // day -> timer for debounced game upserts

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
  if (!res.ok) throw new Error(`auth ${path} ${res.status}`);
  const d = await res.json();
  return { ...d, expires_at: d.expires_at || Math.floor(Date.now() / 1000) + (d.expires_in || 3600) };
}

async function ensureSession() {
  const now = Math.floor(Date.now() / 1000);
  if (session && session.expires_at - 60 > now) return session;
  if (session?.refresh_token) {
    try { writeSession(await authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token })); return session; } catch { /* fall through */ }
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

export async function initStorage() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn('Fixture: Supabase is not configured (js/config.js); progress is not saved.');
    return false;
  }
  try {
    session = readSession();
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
    const helpSeenBeforeLoad = seenHelp;
    seenHelp = seenHelp || !!player?.[0]?.seen_help;
    for (const r of rows || []) {
      const remote = { bracket: r.bracket, attempts: r.attempts || [], done: r.done, won: r.won };
      const local = games.get(r.day);
      // never lose played attempts: keep whichever copy has played further
      if (!local || remote.done || remote.attempts.length >= (local.attempts || []).length) games.set(r.day, remote);
    }
    online = true;
    if (helpSeenBeforeLoad && !player?.[0]?.seen_help) { seenHelp = false; setSeenHelp(); }
  } catch (err) {
    console.error('Fixture: could not connect to Supabase; progress is not saved.', err);
    online = false;
  }
  return online;
}

export function getGame(day) {
  return games.get(day) || null;
}

/** Save today's game state (debounced). */
export function saveGame(day, state) {
  games.set(day, state);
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
