import { generatePuzzle, simulate, todayDayNumber, findSolution } from './engine.js';
import { initStorage, getGame, saveGame, logAttempt, setSeenHelp, loadStats, displayStreak, hasSavedLogin, hasCache, flushPending, isOnline } from './storage.js';
import { buildShareText, shareText, shareWhatsApp, pageUrl, attemptSquare } from './share.js';

const MAX_ATTEMPTS = 5;
const SHOW_NUMBER_FROM = 1; // first puzzle number shown in the header and share text
const ROUND_NAMES = ['first round', 'second round', 'final'];
const ROUND_SHORT = ROUND_NAMES;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const reduceMotion = () => window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

const S = {
  mode: 'daily',        // 'daily' | 'practice'
  day: 0,
  puzzle: null,
  bracket: Array(8).fill(null),
  attempts: [],         // { bracket, champion, won, out: null | {round, by} }
  done: false,
  won: false,
  sel: null,            // { kind: 'fighter', f } | { kind: 'slot', slot }
  restoring: false,     // returning player: saved progress is still loading
  justPlaced: null,     // fighter added by the last tap (for the hint + a small landing bounce)
  hover: null,
  result: null,         // simulate() result currently drawn on the board
  playing: false,
  skip: false,
  solution: null,
};

// ---------- helpers ----------
const F = (i) => S.puzzle.fighters[i];
const em = (i) => F(i).emoji;
const label = (i) => `${F(i).emoji} ${F(i).name}`;
const sameBracket = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, ms = 1800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

function save() {
  if (S.mode !== 'daily') return;
  saveGame(S.day, { bracket: S.bracket, attempts: S.attempts, done: S.done, won: S.won });
}

// ---------- setup ----------
function loadDaily() {
  S.mode = 'daily';
  S.day = todayDayNumber();
  S.puzzle = generatePuzzle(S.day);
  const saved = getGame(S.day);
  resetRunState();
  if (saved && Array.isArray(saved.bracket) && saved.bracket.length === 8) {
    S.bracket = saved.bracket.map((x) => (Number.isInteger(x) && x >= 0 && x < 8 ? x : null));
    // guard against duplicates from corrupted storage
    S.bracket = S.bracket.map((x, i) => (x != null && S.bracket.indexOf(x) !== i ? null : x));
    S.attempts = Array.isArray(saved.attempts) ? saved.attempts.slice(0, MAX_ATTEMPTS) : [];
    S.done = !!saved.done;
    S.won = !!saved.won;
    const last = S.attempts[S.attempts.length - 1];
    if (last && Array.isArray(last.bracket) && sameBracket(last.bracket, S.bracket)) {
      S.result = simulate(S.puzzle, S.bracket);
    }
  }
  mountPuzzle();
}

function startPractice() {
  if (S.playing) return;
  S.mode = 'practice';
  S.day = 100000 + Math.floor(Math.random() * 900000);
  S.puzzle = generatePuzzle(S.day);
  resetRunState();
  closeModals();
  mountPuzzle();
  window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
  toast('Practice puzzle — no pressure!');
}

function resetRunState() {
  S.bracket = Array(8).fill(null);
  S.attempts = [];
  S.done = false;
  S.won = false;
  S.sel = null;
  S.hover = null;
  S.result = null;
  S.solution = null;
}

function mountPuzzle() {
  buildRoster();
  buildChart();
  renderAll();
}

// ---------- static builders ----------
function fighterInner(i, { name = true } = {}) {
  return `<span class="emo" aria-hidden="true">${F(i).emoji}</span>${name ? `<span class="nm">${esc(F(i).name)}</span>` : ''}`;
}

function buildRoster() {
  const t = S.puzzle.target;
  $('#roster').innerHTML = S.puzzle.fighters.map((f, i) => `
    <button type="button" class="chip${i === t ? ' is-target' : ''}" data-f="${i}" data-role="roster" data-drag="fighter"
      aria-label="${esc(f.name)}${i === t ? (S.mode === 'practice' ? ', the underdog' : ', today\'s underdog') : ''}">
      ${i === t ? '<span class="ud-star" aria-hidden="true" title="Today\'s underdog">⭐</span>' : ''}
      <span class="emo" aria-hidden="true">${f.emoji}</span>
      <span class="nm">${esc(f.name)}</span>
    </button>`).join('');
}

function buildChart() {
  const n = S.puzzle.fighters.length;
  const t = S.puzzle.target;
  let html = '<thead><tr><th scope="col" class="corner"><span class="sr">Fighter</span></th>';
  for (let j = 0; j < n; j++) html += `<th scope="col" class="${j === t ? 'is-t' : ''}" data-col="${j}" title="${esc(F(j).name)}">${em(j)}</th>`;
  html += '</tr></thead><tbody>';
  for (let i = 0; i < n; i++) {
    html += `<tr data-row="${i}" class="${i === t ? 'is-t' : ''}"><th scope="row"><button type="button" class="rowbtn" data-f="${i}" data-role="chart" aria-label="${esc(F(i).name)}">${em(i)}</button></th>`;
    for (let j = 0; j < n; j++) {
      if (i === j) html += '<td class="self" aria-label="same fighter">·</td>';
      else {
        const w = S.puzzle.beats[i][j];
        html += `<td class="${w ? 'yes' : 'no'}" data-col="${j}" aria-label="${esc(F(i).name)} ${w ? 'beats' : 'loses to'} ${esc(F(j).name)}">${w ? '✓' : '✗'}</td>`;
      }
    }
    html += '</tr>';
  }
  $('#chart').innerHTML = html + '</tbody>';
}

function buildBracket() {
  // Grid cells: qf0..7 (interactive), sf0..3, f0..1, champ. Labels are placed by CSS.
  let html = `
    <div class="lab lab-qf">Round 1</div><div class="lab lab-sf">Round 2</div><div class="lab lab-f">Final</div><div class="lab lab-c">Winner</div>
    <div class="lab lab-f2">Final</div><div class="lab lab-sf2">Round 2</div><div class="lab lab-qf2">Round 1</div>`;
  for (let i = 0; i < 8; i++) html += `<div class="cell qf${i}"><button type="button" class="slot qf" data-slot="${i}" data-drag="slot"></button></div>`;
  for (let i = 0; i < 4; i++) html += `<div class="cell sf${i}"><div class="slot res" data-r="1" data-i="${i}"></div></div>`;
  for (let i = 0; i < 2; i++) html += `<div class="cell f${i}"><div class="slot res" data-r="2" data-i="${i}"></div></div>`;
  html += `<div class="cell champ"><div class="trophy" aria-hidden="true">🏆</div><div class="slot res champ-slot" data-r="3" data-i="0"></div></div>`;
  $('#bracket').innerHTML = html;
}

function slotEl(r, i) {
  return r === 0 ? $(`.slot.qf[data-slot="${i}"]`) : $(`.slot.res[data-r="${r}"][data-i="${i}"]`);
}

function setSlotFighter(el, f) {
  el.classList.remove('lost', 'fighting', 'ud-match', 'pop', 'winner', 'is-champ');
  if (f == null) {
    delete el.dataset.f;
    el.classList.add('empty');
    el.classList.remove('is-target');
    el.innerHTML = el.classList.contains('qf') ? '<span class="plus" aria-hidden="true">+</span>' : '';
  } else {
    el.dataset.f = f;
    el.classList.remove('empty');
    el.classList.toggle('is-target', f === S.puzzle.target);
    el.innerHTML = fighterInner(f) + (f === S.puzzle.target ? '<span class="ud-star" aria-hidden="true">⭐</span>' : '') + (el.classList.contains('qf')
      ? `<span class="slot-x" data-remove="${el.dataset.slot}" aria-hidden="true" title="Remove ${esc(F(f).name)}">✕</span>`
      : '');
  }
}

// ---------- rendering ----------
function renderAll() {
  renderHeader();
  renderSpotlight();
  renderRoster();
  renderBoard();
  renderControls();
  renderPips();
  renderHistory();
  renderEndCard();
  applyHighlights();
}

function renderHeader() {
  const practice = S.mode === 'practice';
  $('#puzzleNo').textContent = practice ? 'Practice' : `#${S.day}`;
  $('#puzzleNo').hidden = !practice && S.day < SHOW_NUMBER_FROM;
  const d = S.puzzle.difficulty;
  const tag = $('#diffTag');
  tag.textContent = d;
  tag.className = `tag diff-${d.toLowerCase()}`;
  $('#practiceBar').hidden = !practice;
  document.body.classList.toggle('is-practice', practice);
  $('#practiceLink').textContent = practice ? 'New random practice puzzle' : 'Play a random practice puzzle';
}

function renderSpotlight() {
  const t = S.puzzle.target;
  $('#spotEmoji').textContent = em(t);
  $('.spotlight .eyebrow').textContent = S.mode === 'practice' ? 'The underdog' : "Today's underdog";
  $('#spotTitle').innerHTML = `Make <span class="nowrap">${esc(label(t))}</span> win the tournament`;
  // the underdog's matchups, always on show, so the first try isn't a blind guess
  $('#spotRule').textContent = `Two animals fight, the winner moves on. Keep ${label(t)} away from the ones it loses to.`;
  const beats = [], loses = [];
  for (let j = 0; j < 8; j++) if (j !== t) (S.puzzle.beats[t][j] ? beats : loses).push(`<span class="fi-emo" title="${esc(F(j).name)}">${em(j)}</span>`);
  $('#spotMatchups').innerHTML = `<span class="fi-row"><span class="fi-ok">${em(t)} beats</span> ${beats.join(' ') || '—'}</span>
    <span class="fi-row"><span class="fi-bad">${em(t)} loses to</span> ${loses.join(' ') || '—'}</span>`;
}

function renderRoster() {
  const sf = selectedFighter();
  $$('#roster .chip').forEach((el) => {
    const f = +el.dataset.f;
    el.classList.toggle('placed', S.bracket.includes(f));
    el.classList.toggle('selected', S.sel?.kind === 'fighter' && sf === f);
    el.setAttribute('aria-pressed', String(S.sel?.kind === 'fighter' && sf === f));
  });
}

function renderBoard() {
  for (let i = 0; i < 8; i++) {
    const el = slotEl(0, i);
    setSlotFighter(el, S.bracket[i]);
    el.classList.toggle('selected', S.sel?.kind === 'slot' && S.sel.slot === i);
    // the selected fighter gets a ⇄ button: swapping two placed fighters is always a deliberate step
    if (S.sel?.kind === 'slot' && S.sel.slot === i && S.bracket[i] != null && canEdit()) {
      el.insertAdjacentHTML('beforeend', `<span class="slot-swap${S.sel.swap ? ' is-on' : ''}" data-action="swapmode" aria-hidden="true" title="Swap with another fighter">⇄</span>`);
    }
    el.setAttribute('aria-label', `Slot ${i + 1}: ${S.bracket[i] == null ? 'empty' : F(S.bracket[i]).name + (S.bracket[i] === S.puzzle.target ? ' (underdog)' : '')}`);
  }
  for (const [r, n] of [[1, 4], [2, 2], [3, 1]]) for (let i = 0; i < n; i++) setSlotFighter(slotEl(r, i), null);
  $('#bracket').classList.remove('has-result', 'won');
  hideBanner();
  // a win keeps the finished bracket on show; after a loss the draw goes back to normal
  // (the banner still says who knocked the underdog out)
  if (S.result?.won) drawResultStatic(S.result);
  else if (S.result) showResultBanner(S.result);
}

function drawResultStatic(res) {
  res.rounds.forEach((matches, r) => matches.forEach((m, k) => {
    const A = slotEl(r, 2 * k), B = slotEl(r, 2 * k + 1), N = slotEl(r + 1, k);
    const loser = m.winner === m.a ? m.b : m.a;
    [A, B].forEach((el) => { if (+el.dataset.f === loser) el.classList.add('lost'); });
    setSlotFighter(N, m.winner);
  }));
  slotEl(3, 0).classList.add('is-champ');
  $('#bracket').classList.add('has-result');
  $('#bracket').classList.toggle('won', res.won);
  showResultBanner(res);
}

function renderControls() {
  const full = S.bracket.every((x) => x != null);
  const locked = S.playing || S.done;
  $('#playBtn').disabled = !full || locked;
  $('#clearBtn').disabled = locked || S.bracket.every((x) => x == null);
  $('#autoBtn').disabled = locked || full;
  $('#playBtn').textContent = S.done ? (S.won ? 'Champion! 🏆' : 'Game over') : `Play ▶`;
  $('#controls').classList.toggle('is-done', S.done);
  // quick start near the top: one tap for a random draw, a second tap to play it
  const quick = $('#quickBtn');
  quick.hidden = S.done || S.attempts.length > 0 || S.restoring;
  quick.disabled = S.playing;
  quick.textContent = full ? 'Play ▶' : '🎲 Random draw';
  document.body.classList.toggle('is-locked', locked);

  $('#boardHint').textContent = currentHint();
  $('#bench').classList.toggle('awaiting', S.sel?.kind === 'slot' && !locked);
  const toPlace = S.bracket.filter((x) => x == null).length;
  if (!S.done && !S.playing && toPlace) $('#playBtn').textContent = `Place ${toPlace} more`;
  if (S.restoring) { $('#playBtn').textContent = 'Loading…'; $('#playBtn').disabled = true; $('#clearBtn').disabled = true; $('#autoBtn').disabled = true; }
}

function currentHint() {
  const full = S.bracket.every((x) => x != null);
  const left = MAX_ATTEMPTS - S.attempts.length;
  let hint = '';
  if (S.restoring) hint = 'Loading your game…';
  else if (S.playing) hint = 'Fight! Tap the board to skip.';
  else if (S.done) hint = S.won ? (S.mode === 'daily' ? 'Fixed it. See you tomorrow.' : 'Fixed it!') : (S.mode === 'daily' ? 'No attempts left today.' : 'No attempts left.');
  else if (S.sel?.kind === 'fighter') hint = `Tap an empty slot to put ${label(S.sel.f)} there.`;
  else if (S.sel?.kind === 'slot' && S.bracket[S.sel.slot] == null) hint = `Now tap a fighter to put in slot ${S.sel.slot + 1}.`;
  else if (S.sel?.kind === 'slot' && S.sel.swap) hint = `Now tap the slot to swap ${label(S.bracket[S.sel.slot])} with.`;
  else if (S.sel?.kind === 'slot') hint = S.bracket.includes(null)
    ? `Tap an empty slot to move ${label(S.bracket[S.sel.slot])}, ⇄ to swap it with another, or ✕ to take it out.`
    : `Tap ⇄ to swap ${label(S.bracket[S.sel.slot])} with another fighter, or ✕ to take it out.`;
  else if (!full && S.justPlaced != null) { const n = S.bracket.filter((x) => x == null).length; hint = `${label(S.justPlaced)} is in slot ${S.bracket.indexOf(S.justPlaced) + 1}. Tap the next fighter, ${n} to go.`; }
  else if (!full) hint = `Tap a fighter to add it to the draw. ${S.bracket.filter((x) => x == null).length} to go.`;
  else if (!S.result && S.justPlaced != null) hint = `All 8 are in. Press Play, or tap a fighter in the draw to move it.`;
  else if (S.result && !S.result.won) hint = `${S.result.targetOut ? `${label(S.result.targetOut.by)} knocked out ${em(S.puzzle.target)} in the ${ROUND_NAMES[S.result.targetOut.round]}. ` : ''}Change the draw and go again: ${left} ${left === 1 ? 'try' : 'tries'} left.`;
  else hint = `All set — ${left} ${left === 1 ? 'try' : 'tries'} left. Press Play!`;
  return hint;
}

function renderPips() {
  let html = '';
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const a = S.attempts[i];
    const cls = a ? (a.won ? 'win' : `out r${a.out ? a.out.round : 0}`) : (i === S.attempts.length && !S.done ? 'is-next' : '');
    html += `<span class="pip ${cls}" aria-hidden="true" title="${a ? attemptSummary(a) : `Attempt ${i + 1}`}"></span>`;
  }
  $('#pips').innerHTML = html;
  $('#pips').setAttribute('aria-label', `${S.attempts.length} of ${MAX_ATTEMPTS} attempts used`);
}

function attemptSummary(a) {
  if (a.won) return 'Won the tournament!';
  return `Out in the ${ROUND_NAMES[a.out.round]} to ${label(a.out.by)}`;
}

function renderHistory() {
  const ol = $('#history');
  const left = MAX_ATTEMPTS - S.attempts.length;
  $('#histHint').textContent = S.attempts.length ? 'Tap one to reload that draw' : '';
  if (!S.attempts.length) {
    ol.innerHTML = `<li class="empty-hist">No attempts yet. You have ${MAX_ATTEMPTS} tries.</li>`;
    return;
  }
  ol.innerHTML = S.attempts.map((a, i) => {
    const pairs = [0, 2, 4, 6].map((k) => `${em(a.bracket[k])}${em(a.bracket[k + 1])}`).join(' ');
    const text = a.won
      ? `<strong>Champion!</strong> ${em(S.puzzle.target)} lifted the trophy`
      : `Out in the ${ROUND_SHORT[a.out.round]} to <span class="by">${em(a.out.by)}</span>`;
    return `<li><button type="button" class="hist-item" data-action="load" data-i="${i}" ${S.playing || S.done ? 'disabled' : ''}>
      <span class="sq" aria-hidden="true">${attemptSquare(a)}</span>
      <span class="hist-main"><span class="hist-title">Attempt ${i + 1} — ${text}</span><span class="hist-pairs" aria-hidden="true">${pairs}</span></span>
    </button></li>`;
  }).join('') + (S.done ? '' : `<li class="empty-hist">${left} ${left === 1 ? 'try' : 'tries'} left</li>`);
}

// ---------- highlights ----------
function selectedFighter() {
  if (!S.sel) return null;
  return S.sel.kind === 'fighter' ? S.sel.f : S.bracket[S.sel.slot];
}

function applyHighlights() {
  const focus = S.hover ?? selectedFighter();
  const B = S.puzzle.beats;
  $$('#roster [data-f], #bracket [data-f]').forEach((el) => {
    const f = +el.dataset.f;
    const on = focus != null && f !== focus;
    el.classList.toggle('is-focus', focus != null && f === focus);
    el.classList.toggle('is-beats', on && B[focus][f]);
    el.classList.toggle('is-loses', on && B[f][focus]);
  });
  // chart: highlight row + column
  $$('#chart tr[data-row]').forEach((tr) => tr.classList.toggle('hl', focus != null && +tr.dataset.row === focus));
  $$('#chart [data-col]').forEach((c) => c.classList.toggle('hl-col', focus != null && +c.dataset.col === focus));

  const info = $('#focusInfo');
  $('#boardHint').classList.toggle('is-dup', focus == null); // same text as the fighters bar
  if (focus == null) {
    info.innerHTML = `<span class="fi-prompt">👉 ${esc(currentHint())}</span>`;
    return;
  }
  const beats = [], loses = [];
  for (let j = 0; j < 8; j++) if (j !== focus) (B[focus][j] ? beats : loses).push(`<span class="fi-emo" title="${esc(F(j).name)}">${em(j)}</span>`);
  const nm = esc(F(focus).name);
  info.innerHTML = `<strong>${esc(label(focus))}</strong>
    <span class="fi-row"><span class="fi-ok">${nm} beats</span> ${beats.join(' ') || '—'}</span>
    <span class="fi-row"><span class="fi-bad">Threats to ${nm}</span> ${loses.join(' ') || '—'}</span>`;
}

// ---------- editing ----------
function edited(justPlaced = null) {
  try { navigator.vibrate?.(8); } catch { /* not supported */ }
  S.justPlaced = justPlaced;
  S.result = null;
  save();
  renderAll();
  if (justPlaced != null) {
    const el = slotEl(0, S.bracket.indexOf(justPlaced));
    el?.classList.remove('landed'); void el?.offsetWidth; el?.classList.add('landed');
  }
}

function canEdit() {
  return !S.playing && !S.done && !S.restoring;
}

function onFighterTap(f) {
  if (!canEdit()) { S.sel = S.sel?.kind === 'fighter' && S.sel.f === f ? null : { kind: 'fighter', f }; renderRoster(); applyHighlights(); return; }
  // an empty slot was picked first: the fighter goes there
  if (S.sel?.kind === 'slot' && S.bracket[S.sel.slot] == null) { place(f, S.sel.slot); S.sel = null; edited(f); return; }
  // a filled slot was picked: this tap only changes the selection, it never moves anyone
  if (S.sel?.kind === 'slot') {
    const at = S.bracket.indexOf(f);
    S.sel = at >= 0 ? (at === S.sel.slot ? null : { kind: 'slot', slot: at }) : { kind: 'fighter', f };
    S.justPlaced = null;
    renderRoster(); renderBoard(); renderControls(); applyHighlights();
    return;
  }
  if (S.sel?.kind === 'fighter' && S.sel.f === f) { S.sel = null; renderAll(); return; }
  // one tap: a fighter not yet in the draw drops into the next empty slot
  const empty = S.bracket.indexOf(null);
  if (!S.bracket.includes(f) && empty >= 0) { place(f, empty); S.sel = null; edited(f); return; }
  // already in the draw: select its slot (moving it needs an empty slot or ⇄ Swap)
  const at = S.bracket.indexOf(f);
  S.sel = at >= 0 ? { kind: 'slot', slot: at } : { kind: 'fighter', f };
  S.justPlaced = null;
  renderRoster(); renderBoard(); renderControls(); applyHighlights();
}

function onSlotTap(slot) {
  if (!canEdit()) {
    const f = S.bracket[slot];
    if (f != null) { S.sel = { kind: 'fighter', f }; applyHighlights(); }
    return;
  }
  const filled = S.bracket[slot] != null;
  const reselect = (sel) => { S.sel = sel; S.justPlaced = null; renderRoster(); renderBoard(); renderControls(); applyHighlights(); };
  if (S.sel?.kind === 'slot' && S.sel.swap) {
    // swap mode was switched on with the ⇄ Swap button
    if (S.sel.slot === slot) { reselect(null); return; }
    swap(S.sel.slot, slot);
    S.sel = null;
    edited();
  } else if (S.sel?.kind === 'slot' && S.sel.slot === slot) {
    reselect(null); // tapping the same slot again lets go of it
  } else if (!filled && S.sel && selectedFighter() != null) {
    // a fighter is picked and this slot is empty: move it here
    place(selectedFighter(), slot);
    S.sel = null;
    edited();
  } else {
    // anything else only selects this slot; it never moves a fighter
    reselect({ kind: 'slot', slot });
  }
}

function place(f, slot) {
  const from = S.bracket.indexOf(f);
  const occupant = S.bracket[slot];
  S.bracket[slot] = f;
  if (from >= 0 && from !== slot) S.bracket[from] = occupant;
}

function swap(a, b) {
  [S.bracket[a], S.bracket[b]] = [S.bracket[b], S.bracket[a]];
}

function clearBoard() {
  if (!canEdit()) return;
  const btn = $('#clearBtn');
  if (!btn.classList.contains('confirm')) {
    btn.classList.add('confirm');
    btn.textContent = 'Tap again to clear';
    clearTimeout(clearBoard._t);
    clearBoard._t = setTimeout(() => { btn.classList.remove('confirm'); btn.textContent = 'Clear'; }, 2500);
    return;
  }
  clearTimeout(clearBoard._t);
  btn.classList.remove('confirm');
  btn.textContent = 'Clear';
  S.bracket = Array(8).fill(null);
  S.sel = null;
  edited();
}

function autoFill() {
  if (!canEdit()) return;
  const rest = S.puzzle.fighters.map((_, i) => i).filter((i) => !S.bracket.includes(i));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  S.bracket = S.bracket.map((x) => (x == null ? rest.shift() : x));
  S.sel = null;
  edited();
}

// ---------- playback ----------
let skipResolvers = [];
function wait(ms) {
  return new Promise((res) => {
    if (S.skip) return res();
    const t = setTimeout(res, ms);
    skipResolvers.push(() => { clearTimeout(t); res(); });
  });
}
function skipAnimation() {
  if (!S.playing) return;
  S.skip = true;
  skipResolvers.forEach((f) => f());
  skipResolvers = [];
}

async function play() {
  if (!canEdit() || S.bracket.some((x) => x == null)) return;
  if (S.attempts.some((a) => sameBracket(a.bracket, S.bracket))) {
    toast('You already tried that exact draw — shake it up!', 2400);
    return;
  }
  const bracket = S.bracket.slice();
  const res = simulate(S.puzzle, bracket);
  S.sel = null; S.hover = null; S.result = null;
  S.playing = true; S.skip = false;
  renderAll();
  $('#skipBtn').hidden = false;
  $('.board-card').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'nearest' });

  try {
    await animate(res);
  } finally {
    skipResolvers = [];
    $('#skipBtn').hidden = true;
    S.playing = false;
  }

  const attempt = { bracket, champion: res.champion, won: res.won, out: res.targetOut };
  S.attempts.push(attempt);
  logAttempt({ mode: S.mode, day: S.day, attemptNo: S.attempts.length, bracket, won: res.won, champion: res.champion, out: res.targetOut });
  S.result = res;
  if (res.won) { S.done = true; S.won = true; }
  else if (S.attempts.length >= MAX_ATTEMPTS) { S.done = true; S.won = false; }
  save();
  renderAll();

  if (S.done) finishGame();
}

async function animate(res) {
  const T = reduceMotion() ? 220 : 420;
  const t = S.puzzle.target;
  const board = $('#bracket');
  for (let r = 0; r < 3; r++) {
    const matches = res.rounds[r];
    for (let k = 0; k < matches.length; k++) {
      const m = matches[k];
      const A = slotEl(r, 2 * k), B = slotEl(r, 2 * k + 1), N = slotEl(r + 1, k);
      const ud = m.a === t || m.b === t;
      A.classList.add('fighting'); B.classList.add('fighting');
      if (ud) { A.classList.add('ud-match'); B.classList.add('ud-match'); }
      await wait(ud ? T * 1.7 : T);
      const loser = m.winner === m.a ? m.b : m.a;
      [A, B].forEach((el) => {
        el.classList.remove('fighting', 'ud-match');
        if (+el.dataset.f === loser) el.classList.add('lost');
        else el.classList.add('winner');
      });
      setSlotFighter(N, m.winner);
      N.classList.add('pop');
      applyHighlights();
      if (ud && m.winner !== t) {
        showBanner(`<span class="bn-emo">${em(m.winner)}</span> knocked out <span class="bn-emo">${em(t)}</span> in the ${ROUND_NAMES[r]}`, 'out');
        await wait(T * 2.2);
      }
      await wait(T * 0.35);
    }
    await wait(T * 0.6);
  }
  slotEl(3, 0).classList.add('is-champ');
  board.classList.add('has-result');
  board.classList.toggle('won', res.won);
  if (res.won) {
    showBanner(`<span class="bn-emo">${em(t)}</span> lifts the trophy!`, 'win');
    confetti();
    await wait(T * 2);
  }
}

function showResultBanner(res) {
  const t = S.puzzle.target;
  if (res.won) showBanner(`<span class="bn-emo">${em(t)}</span> lifts the trophy!`, 'win', true);
  else if (res.targetOut) showBanner(`<span class="bn-emo">${em(res.targetOut.by)}</span> knocked out <span class="bn-emo">${em(t)}</span> in the ${ROUND_NAMES[res.targetOut.round]}`, 'out', true);
}

function showBanner(html, kind, quiet = false) {
  const b = $('#banner');
  b.innerHTML = html;
  b.className = `banner ${kind}${quiet ? ' quiet' : ''}`;
  b.hidden = false;
}
function hideBanner() { $('#banner').hidden = true; }

function confetti() {
  if (reduceMotion()) return;
  const box = $('#confetti');
  const colors = ['#d7263d', '#ffb703', '#2b59c3', '#1f9d55', '#ff7a1a', '#ffffff'];
  let html = '';
  for (let i = 0; i < 110; i++) {
    const left = Math.random() * 100;
    const delay = Math.random() * 0.7;
    const dur = 2.2 + Math.random() * 1.8;
    const size = 6 + Math.random() * 8;
    const drift = (Math.random() * 2 - 1) * 120;
    const shape = Math.random() < 0.3 ? '50%' : '2px';
    html += `<i style="left:${left}%;width:${size}px;height:${size * 0.6}px;background:${colors[i % colors.length]};border-radius:${shape};animation-duration:${dur}s;animation-delay:${delay}s;--drift:${drift}px"></i>`;
  }
  box.innerHTML = html;
  clearTimeout(confetti._t);
  confetti._t = setTimeout(() => { box.innerHTML = ''; }, 4800);
}

// ---------- end of game ----------
function finishGame() {
  if (!S.won) S.solution = findSolution(S.puzzle);
  renderAll();
  setTimeout(() => openEndModal(), S.won ? 1600 : 1300);
}

function endContent() {
  const t = S.puzzle.target;
  const n = S.attempts.length;
  const sol = S.puzzle.solutions;
  const solLine = `There ${sol === 1 ? 'was only' : 'were'} <strong>${sol}</strong> winning draw${sol === 1 ? '' : 's'}.`;
  const squares = S.attempts.map(attemptSquare).join('');
  const daily = S.mode === 'daily';
  let html = `<div class="end-emoji" aria-hidden="true">${S.won ? '🏆' : '😵'}</div>
    <h2 class="modal-title">${S.won ? 'Fixed it!' : 'Out of attempts'}</h2>
    <p class="lead">${S.won
      ? `${esc(label(t))} won the tournament in <strong>${n}/${MAX_ATTEMPTS}</strong>. ${sol === 1 ? 'You found the <strong>only</strong> winning draw!' : `You found one of ${sol} winning draws.`}`
      : `${esc(label(t))} couldn't go all the way. ${daily ? 'Better luck tomorrow!' : 'Better luck next time!'} ${solLine}`}</p>
    <div class="squares" aria-label="Attempt results">${squares}</div>`;
  if (!S.won) {
    const s = S.solution || findSolution(S.puzzle);
    if (s) {
      html += `<div class="solution"><p class="eyebrow">One winning draw</p><div class="sol-pairs">${
        [0, 2, 4, 6].map((k) => `<span class="sol-pair"><span>${em(s[k])}</span><i>v</i><span>${em(s[k + 1])}</span></span>`).join('')
      }</div></div>`;
    }
  }
  if (daily) {
    html += `<p class="share-nudge">Send it to a friend. Can they fix it?</p>
      <button type="button" class="btn primary wide" data-action="share" autofocus>Challenge a friend 📣</button>
      <button type="button" class="btn wa wide" data-action="whatsapp">Send on WhatsApp</button>
      <p class="next">Next fixture in <strong class="countdown">--:--:--</strong></p>
      <button type="button" class="btn ghost wide" data-action="practice">Play a practice puzzle</button>`;
  } else {
    html += `<button type="button" class="btn primary wide" data-action="practice" autofocus>New practice puzzle</button>
      <button type="button" class="btn ghost wide" data-action="daily">Back to today's puzzle</button>`;
  }
  return html;
}

function renderEndCard() {
  const card = $('#endCard');
  card.hidden = !S.done;
  if (S.done) {
    if (!S.won && !S.solution) S.solution = findSolution(S.puzzle);
    card.innerHTML = endContent().replace(/ autofocus/g, '');
    tick();
  }
}

function openEndModal() {
  $('#endBody').innerHTML = endContent();
  tick();
  openModal('#endModal');
}

function resultText() {
  return buildShareText({ day: S.day >= SHOW_NUMBER_FROM ? S.day : null, emoji: em(S.puzzle.target), attempts: S.attempts, won: S.won, max: MAX_ATTEMPTS });
}

// before finishing: invite someone to try today's puzzle
async function doInvite() {
  const t = S.puzzle.target;
  const text = `Can you get ${label(t)} to win today's tournament? A 1-minute daily puzzle.\n${pageUrl(S.day)}`;
  const r = await shareText(text);
  if (r === 'copied') toast('Link copied. Send it to a friend!');
  else if (r === 'failed') toast('Could not copy — sorry!');
}

async function doShare() {
  if (S.mode !== 'daily' || !S.done) return;
  const text = resultText();
  const r = await shareText(text);
  if (r === 'copied') toast('Copied!');
  else if (r === 'failed') toast('Could not copy — sorry!');
}

// ---------- stats ----------
function renderStats() {
  const s = loadStats();
  const today = todayDayNumber();
  const pct = s.played ? Math.round((s.wins / s.played) * 100) : 0;
  const maxBar = Math.max(1, ...s.dist);
  const todayWin = S.mode === 'daily' && S.done && S.won ? S.attempts.length : 0;
  const bars = s.dist.map((v, i) => `
    <div class="bar-row"><span class="bar-n">${i + 1}</span>
      <span class="bar-track"><span class="bar${todayWin === i + 1 ? ' today' : ''}" style="width:${Math.max(8, (v / maxBar) * 100)}%">${v}</span></span></div>`).join('');
  $('#statsBody').innerHTML = `
    <div class="stat-grid">
      <div><b>${s.played}</b><span>Played</span></div>
      <div><b>${pct}</b><span>Win %</span></div>
      <div><b>${displayStreak(s, today)}</b><span>Streak</span></div>
      <div><b>${s.max}</b><span>Max streak</span></div>
    </div>
    <h3 class="dist-title">Wins by attempt</h3>
    <div class="bars">${bars}</div>
    ${S.mode === 'daily' && S.done
      ? `<button type="button" class="btn primary wide" data-action="share">Challenge a friend 📣</button><button type="button" class="btn wa wide" data-action="whatsapp">Send on WhatsApp</button><p class="next">Next fixture in <strong class="countdown">--:--:--</strong></p>`
      : `<p class="next muted">${S.mode === 'practice' ? 'Practice games don\'t count.' : 'Finish today\'s fixture to add to your stats.'}</p>`}`;
  tick();
}

// ---------- modals ----------
function openModal(sel) {
  const d = $(sel);
  if (!d) return;
  $$('dialog[open]').forEach((x) => x !== d && x.close());
  if (typeof d.showModal === 'function') { if (!d.open) d.showModal(); }
  else d.setAttribute('open', '');
}
function closeModals() {
  $$('dialog[open]').forEach((d) => (typeof d.close === 'function' ? d.close() : d.removeAttribute('open')));
}

// ---------- countdown ----------
function tick() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const ms = Math.max(0, next - now);
  const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s = Math.floor((ms % 60000) / 1000);
  const str = [h, m, s].map((x) => String(x).padStart(2, '0')).join(':');
  $$('.countdown').forEach((el) => { el.textContent = str; });
  if (S.mode === 'daily' && !S.playing && S.puzzle && todayDayNumber() !== S.day) {
    closeModals();
    loadDaily();
    toast('A new fixture is out!');
  }
}

// ---------- drag & drop (mouse/pen) ----------
let drag = null;
let suppressClick = false;

function onPointerDown(e) {
  if (e.pointerType === 'touch' || e.button !== 0 || !canEdit()) return;
  if (e.target.closest('.slot-x')) return;
  const src = e.target.closest('[data-drag]');
  if (!src) return;
  const f = src.dataset.f != null ? +src.dataset.f : null;
  if (f == null) return;
  drag = { src, f, fromSlot: src.dataset.slot != null ? +src.dataset.slot : null, x: e.clientX, y: e.clientY, ghost: null };
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp, { once: true });
}

function onPointerMove(e) {
  if (!drag) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.ghost = document.createElement('div');
    drag.ghost.className = 'drag-ghost as-card';
    drag.ghost.innerHTML = fighterInner(drag.f) + (drag.f === S.puzzle.target ? '<span class="ud-star" aria-hidden="true">⭐</span>' : '');
    document.body.appendChild(drag.ghost);
    document.body.classList.add('is-dragging');
    S.hover = drag.f;
    applyHighlights();
  }
  drag.ghost.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`;
  $$('.slot.qf.drop').forEach((el) => el.classList.remove('drop'));
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('.slot.qf');
  if (over) over.classList.add('drop');
}

function onPointerUp(e) {
  window.removeEventListener('pointermove', onPointerMove);
  const d = drag;
  drag = null;
  if (!d || !d.ghost) return;
  d.ghost.remove();
  document.body.classList.remove('is-dragging');
  $$('.slot.qf.drop').forEach((el) => el.classList.remove('drop'));
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 0);
  S.hover = null;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const slot = under?.closest('.slot.qf');
  if (slot) {
    const to = +slot.dataset.slot;
    if (d.fromSlot != null) swap(d.fromSlot, to); else place(d.f, to);
  } else if (d.fromSlot != null && under?.closest('#roster')) {
    S.bracket[d.fromSlot] = null;
  } else { applyHighlights(); return; }
  S.sel = null;
  edited();
}

// ---------- events ----------
function wire() {
  document.addEventListener('click', (e) => {
    if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
    const act = e.target.closest('[data-action]');
    if (act) {
      const a = act.dataset.action;
      if (a === 'close') closeModals();
      else if (a === 'share') doShare();
      else if (a === 'whatsapp') { if (S.mode === 'daily' && S.done) shareWhatsApp(resultText()); }
      else if (a === 'invite') doInvite();
      else if (a === 'quick') { if (S.bracket.every((x) => x != null)) play(); else autoFill(); }
      else if (a === 'practice') startPractice();
      else if (a === 'swapmode') {
        if (S.sel?.kind === 'slot' && canEdit()) { S.sel = { ...S.sel, swap: !S.sel.swap }; renderBoard(); renderControls(); applyHighlights(); }
      }
      else if (a === 'daily') { if (!S.playing) { closeModals(); loadDaily(); window.scrollTo({ top: 0 }); } }
      else if (a === 'load') {
        const at = S.attempts[+act.dataset.i];
        if (at && canEdit()) { S.bracket = at.bracket.slice(); S.sel = null; edited(); toast(`Loaded attempt ${+act.dataset.i + 1}`); }
      }
      return;
    }
    if (S.restoring && e.target.closest('.board-card')) return; // wait until saved progress is back
    if (S.playing && e.target.closest('.bracket-wrap')) { skipAnimation(); return; }
    const rm = e.target.closest('.slot-x');
    if (rm) {
      if (canEdit()) { S.bracket[+rm.dataset.remove] = null; S.sel = null; edited(); }
      return;
    }
    const chip = e.target.closest('#roster .chip, #chart .rowbtn');
    if (chip) {
      if (chip.classList.contains('rowbtn')) {
        const f = +chip.dataset.f;
        S.sel = S.sel?.kind === 'fighter' && S.sel.f === f ? null : { kind: 'fighter', f };
        renderRoster(); renderControls(); applyHighlights();
      } else onFighterTap(+chip.dataset.f);
      return;
    }
    const slot = e.target.closest('.slot.qf');
    if (slot) { onSlotTap(+slot.dataset.slot); return; }
    // tap outside: drop selection
    if (S.sel && !e.target.closest('button, summary, dialog, .chart')) {
      S.sel = null;
      renderRoster(); renderBoard(); renderControls(); applyHighlights();
    }
  }, true);

  // hover previews (desktop)
  const hoverOn = (e) => {
    if (drag?.ghost) return;
    const el = e.target.closest('#roster [data-f], #bracket [data-f], #chart .rowbtn');
    const f = el ? +el.dataset.f : null;
    if (f !== S.hover) { S.hover = f; applyHighlights(); }
  };
  ['#roster', '#bracket', '#chart'].forEach((sel) => {
    const el = $(sel);
    el.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') hoverOn(e); });
    el.addEventListener('pointerleave', () => { if (S.hover != null && !drag?.ghost) { S.hover = null; applyHighlights(); } });
  });

  document.addEventListener('pointerdown', onPointerDown);

  $('#helpBtn').addEventListener('click', () => openModal('#helpModal'));
  $('#themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const isDark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    const next = isDark ? 'light' : 'dark';
    root.dataset.theme = next;
    try { localStorage.setItem('fixture:theme', next); } catch { /* not saved */ }
  });
  const revealSecret = () => {
    const meta = $('.meta');
    meta.classList.add('reveal');
    clearTimeout(meta._t);
    meta._t = setTimeout(() => meta.classList.remove('reveal'), 6000);
    const tip = dailyTip();
    if (tip) toast(tip, 6000);
  };
  $('#puzzleNo').addEventListener('click', revealSecret);
  $('.wordmark').addEventListener('click', revealSecret);
  $('#statsBtn').addEventListener('click', () => { renderStats(); openModal('#statsModal'); });
  $('#clearBtn').addEventListener('click', clearBoard);
  $('#autoBtn').addEventListener('click', autoFill);
  $('#playBtn').addEventListener('click', play);
  $('#skipBtn').addEventListener('click', (e) => { e.stopPropagation(); skipAnimation(); });

  // close dialogs by clicking the backdrop
  $$('dialog.modal').forEach((d) => d.addEventListener('click', (e) => {
    if (e.target !== d) return;
    const r = d.getBoundingClientRect();
    const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (!inside) d.close();
  }));
  $('#helpModal').addEventListener('close', () => setSeenHelp());

  document.addEventListener('keydown', (e) => {
    const focused = document.activeElement;
    if ((e.key === 'Delete' || e.key === 'Backspace') && focused?.matches('.slot.qf') && canEdit()) {
      const i = +focused.dataset.slot;
      if (S.bracket[i] != null) { e.preventDefault(); S.bracket[i] = null; S.sel = null; edited(); $(`.slot.qf[data-slot="${i}"]`)?.focus(); }
      return;
    }
    if (e.key === 'Escape' && S.sel) { S.sel = null; renderRoster(); renderBoard(); renderControls(); applyHighlights(); }
    if ((e.key === ' ' || e.key === 'Enter') && S.playing) { e.preventDefault(); skipAnimation(); }
  });
}

// ---------- easter egg: tapping the puzzle number reveals the difficulty and a tip for today ----------
function dailyTip() {
  const p = S.puzzle, t = p.target, B = p.beats;
  const sol = findSolution(p);
  if (!sol) return null;
  const res = simulate(p, sol);
  const wins = (i) => B[i].filter(Boolean).length;
  // in a winning draw, which of the underdog's threats get knocked out, and by whom?
  const outs = [];
  res.rounds.forEach((matches) => matches.forEach((m) => {
    const loser = m.winner === m.a ? m.b : m.a;
    if (B[loser][t]) outs.push({ threat: loser, by: m.winner });
  }));
  if (!outs.length) return null;
  outs.sort((x, y) => wins(y.threat) - wins(x.threat));
  const o = outs[0];
  return `🤫 Secret tip for today: let ${label(o.by)} deal with ${label(o.threat)}.`;
}

function trackTopbarHeight() {
  const tb = $('.topbar');
  if (!tb) return;
  const set = () => {
    const sticky = getComputedStyle(tb).position === 'sticky';
    document.documentElement.style.setProperty('--topbar-h', sticky ? `${tb.offsetHeight}px` : '0px');
  };
  set();
  if ('ResizeObserver' in window) new ResizeObserver(set).observe(tb);
  window.addEventListener('resize', set);
}

function init() {
  buildBracket();
  wire();
  trackTopbarHeight();
  // show today's puzzle straight away; it's generated on the device
  try {
    loadDaily();
  } catch (err) {
    console.error(err);
    $('#spotTitle').textContent = 'Something went wrong loading today\'s fixture.';
    return;
  }
  setInterval(tick, 1000);
  tick();

  // a returning player's saved progress loads in the background; until it's back, show
  // "Loading your game…" instead of an empty board (which looks like the progress was lost)
  const setRestoring = (on) => {
    if (S.restoring === on) return;
    S.restoring = on;
    document.body.classList.toggle('is-restoring', on);
    renderControls(); applyHighlights();
  };
  // with a copy on this device the board is already up to date; only wait when there's none
  if (hasSavedLogin() && !hasCache()) setRestoring(true);
  else if (S.done) toast(S.won ? 'You fixed today\'s draw! 🏆' : 'Today\'s fixture is over — try a practice puzzle.', 2600);
  const restoreTimer = setTimeout(() => setRestoring(false), 8000); // never lock the game for long

  // bring the board up to date with what's saved (used on load and whenever the tab comes back)
  const applySaved = (announce) => {
    if (S.mode !== 'daily' || S.playing) return;
    if (S.day !== todayDayNumber()) return; // tick() moves to the new day
    const saved = getGame(S.day);
    const untouched = !S.attempts.length && S.bracket.every((x) => x == null);
    if (saved && (untouched || (saved.done && !S.done) || (saved.attempts || []).length > S.attempts.length)) {
      loadDaily();
      if (announce && S.done) toast(S.won ? 'You fixed today\'s draw! 🏆' : 'Today\'s fixture is over — try a practice puzzle.', 2600);
    } else if (!untouched && isOnline()) {
      save(); // progress made before saving was ready
    }
  };
  initStorage().then(() => {
    applySaved(true);
    clearTimeout(restoreTimer);
    setRestoring(false);
  });

  // Phones pause background tabs. Save before the tab is hidden, and re-check the saved
  // game when it comes back (or when the network returns after a failed first load).
  const resync = () => { initStorage({ tries: 3 }).then((ok) => { if (ok) applySaved(false); }); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPending();
    else resync();
  });
  window.addEventListener('pagehide', flushPending);
  window.addEventListener('pageshow', (e) => { if (e.persisted) resync(); });
  window.addEventListener('online', resync);
}

init();
