// Player data lives in Supabase (see supabase/schema.sql).
// Each visitor is signed in anonymously; row-level security keeps every player
// to their own rows, and the site owner sees everything in the Supabase dashboard.
// Only Supabase's own login token is kept in the browser.
// If Supabase is not configured or unreachable, the game still plays (in memory only).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';

let sb = null;
let uid = null;
let online = false;
const games = new Map(); // day -> { bracket, attempts, done, won }
let seenHelp = false;
const pending = new Map(); // day -> timer for debounced game upserts

export const isOnline = () => online;

export async function initStorage() {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    console.warn('Fixture: Supabase is not configured (js/config.js); progress is not saved.');
    return false;
  }
  try {
    const { createClient } = await import(SUPABASE_JS);
    sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'fixture-auth' },
    });
    let { data: { session } } = await sb.auth.getSession();
    if (!session) {
      const { data, error } = await sb.auth.signInAnonymously();
      if (error) throw error;
      session = data.session;
    }
    uid = session.user.id;

    const { data: player, error: pErr } = await sb
      .from('players')
      .upsert({
        id: uid,
        last_seen: new Date().toISOString(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        language: navigator.language || null,
      }, { onConflict: 'id' })
      .select('seen_help')
      .single();
    if (pErr) throw pErr;
    seenHelp = !!player?.seen_help;

    const { data: rows, error: gErr } = await sb
      .from('games')
      .select('day, bracket, attempts, done, won')
      .order('day', { ascending: true });
    if (gErr) throw gErr;
    for (const r of rows || []) games.set(r.day, { bracket: r.bracket, attempts: r.attempts, done: r.done, won: r.won });

    online = true;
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
  const { error } = await sb.from('games').upsert({
    player_id: uid,
    day,
    bracket: g.bracket,
    attempts: g.attempts,
    attempts_used: g.attempts.length,
    done: g.done,
    won: g.won,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'player_id,day' });
  if (error) console.error('Fixture: saving game failed', error);
}

/** Log one played attempt (daily or practice) for analytics. */
export async function logAttempt({ mode, day, attemptNo, bracket, won, champion, out }) {
  if (!online) return;
  const { error } = await sb.from('attempts').insert({
    player_id: uid,
    mode,
    day,
    attempt_no: attemptNo,
    bracket,
    champion,
    won,
    out_round: out ? out.round : null,
    out_by: out ? out.by : null,
  });
  if (error) console.error('Fixture: logging attempt failed', error);
}

export function getSeenHelp() {
  return seenHelp;
}

export async function setSeenHelp() {
  if (seenHelp) return;
  seenHelp = true;
  if (!online) return;
  const { error } = await sb.from('players').update({ seen_help: true }).eq('id', uid);
  if (error) console.error('Fixture: saving help flag failed', error);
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
