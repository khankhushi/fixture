// Game engine: daily puzzle generation, deterministic bracket simulation,
// and exhaustive solvability checking. Pure functions, no DOM.

const EPOCH = { y: 2026, m: 12, d: 24 }; // puzzle #1

const POOL = [
  { id: 'mouse', emoji: '🐭', name: 'Mouse' },
  { id: 'eagle', emoji: '🦅', name: 'Eagle' },
  { id: 'snake', emoji: '🐍', name: 'Snake' },
  { id: 'elephant', emoji: '🐘', name: 'Elephant' },
  { id: 'lion', emoji: '🦁', name: 'Lion' },
  { id: 'croc', emoji: '🐊', name: 'Croc' },
  { id: 'shark', emoji: '🦈', name: 'Shark' },
  { id: 'bee', emoji: '🐝', name: 'Bee' },
  { id: 'tiger', emoji: '🐯', name: 'Tiger' },
  { id: 'gorilla', emoji: '🦍', name: 'Gorilla' },
  { id: 'scorpion', emoji: '🦂', name: 'Scorpion' },
  { id: 'rhino', emoji: '🦏', name: 'Rhino' },
  { id: 'octopus', emoji: '🐙', name: 'Octopus' },
  { id: 'wolf', emoji: '🐺', name: 'Wolf' },
  { id: 'bear', emoji: '🐻', name: 'Bear' },
  { id: 'cat', emoji: '🐱', name: 'Cat' },
  { id: 'owl', emoji: '🦉', name: 'Owl' },
  { id: 'crab', emoji: '🦀', name: 'Crab' },
  { id: 'frog', emoji: '🐸', name: 'Frog' },
  { id: 'monkey', emoji: '🐵', name: 'Monkey' },
];

// From puzzle #3 on, fighters come from colourful groups. Animals in the same group look
// alike (same colour or shape), so a puzzle takes at most one from each group.
const FIRST_COLOUR_PUZZLE = 3; // #1 and #2 were already played with POOL; keep them unchanged
const COLOUR_GROUPS = [
  [ // orange
    { id: 'lion', emoji: '🦁', name: 'Lion' }, { id: 'tiger', emoji: '🐯', name: 'Tiger' },
    { id: 'fox', emoji: '🦊', name: 'Fox' }, { id: 'giraffe', emoji: '🦒', name: 'Giraffe' },
  ],
  [ // green
    { id: 'frog', emoji: '🐸', name: 'Frog' }, { id: 'croc', emoji: '🐊', name: 'Croc' },
    { id: 'snake', emoji: '🐍', name: 'Snake' }, { id: 'turtle', emoji: '🐢', name: 'Turtle' },
  ],
  [ // red
    { id: 'crab', emoji: '🦀', name: 'Crab' }, { id: 'ladybug', emoji: '🐞', name: 'Ladybug' },
  ],
  [ // pink
    { id: 'flamingo', emoji: '🦩', name: 'Flamingo' }, { id: 'pig', emoji: '🐷', name: 'Pig' },
    { id: 'octopus', emoji: '🐙', name: 'Octopus' },
  ],
  [ // blue
    { id: 'dolphin', emoji: '🐬', name: 'Dolphin' }, { id: 'whale', emoji: '🐳', name: 'Whale' },
    { id: 'butterfly', emoji: '🦋', name: 'Butterfly' },
  ],
  [ // yellow
    { id: 'bee', emoji: '🐝', name: 'Bee' }, { id: 'chick', emoji: '🐥', name: 'Chick' },
  ],
  [ // black and white
    { id: 'panda', emoji: '🐼', name: 'Panda' }, { id: 'penguin', emoji: '🐧', name: 'Penguin' },
    { id: 'zebra', emoji: '🦓', name: 'Zebra' },
  ],
  [ // many colours
    { id: 'parrot', emoji: '🦜', name: 'Parrot' }, { id: 'fish', emoji: '🐠', name: 'Fish' },
    { id: 'peacock', emoji: '🦚', name: 'Peacock' },
  ],
  [ // brown
    { id: 'monkey', emoji: '🐵', name: 'Monkey' }, { id: 'bear', emoji: '🐻', name: 'Bear' },
    { id: 'owl', emoji: '🦉', name: 'Owl' }, { id: 'scorpion', emoji: '🦂', name: 'Scorpion' },
  ],
];

function pickFighters(n, rnd) {
  if (n < FIRST_COLOUR_PUZZLE) return shuffle(POOL, rnd).slice(0, 8);
  return shuffle(COLOUR_GROUPS, rnd).slice(0, 8).map((g) => g[Math.floor(rnd() * g.length)]);
}

// ---------- dates ----------
function utcDays(y, m, d) {
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

export function dayNumber(date = new Date()) {
  return utcDays(date.getFullYear(), date.getMonth() + 1, date.getDate())
    - utcDays(EPOCH.y, EPOCH.m, EPOCH.d) + 1;
}

export function todayDayNumber() {
  return dayNumber(new Date());
}

// ---------- rng ----------
function hashString(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rnd) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// ---------- simulation ----------
function winnerOf(beats, a, b) {
  return beats[a][b] ? a : b;
}

function champion(beats, br) {
  const q0 = winnerOf(beats, br[0], br[1]);
  const q1 = winnerOf(beats, br[2], br[3]);
  const q2 = winnerOf(beats, br[4], br[5]);
  const q3 = winnerOf(beats, br[6], br[7]);
  return winnerOf(beats, winnerOf(beats, q0, q1), winnerOf(beats, q2, q3));
}

export function simulate(puzzle, bracket) {
  const { beats, target } = puzzle;
  const rounds = [];
  let current = bracket.slice();
  let targetOut = null;
  for (let r = 0; r < 3; r++) {
    const matches = [];
    const next = [];
    for (let i = 0; i < current.length; i += 2) {
      const a = current[i], b = current[i + 1];
      const w = winnerOf(beats, a, b);
      matches.push({ a, b, winner: w });
      next.push(w);
      if (!targetOut && (a === target || b === target) && w !== target) {
        targetOut = { round: r, by: w };
      }
    }
    rounds.push(matches);
    current = next;
  }
  const champ = current[0];
  return { rounds, champion: champ, won: champ === target, targetOut };
}

// ---------- solver ----------
// Every distinct bracket corresponds to exactly 2^7 = 128 slot permutations
// (swap the two sides of each of the 7 matches), so we enumerate canonical
// brackets directly: 8! / 128 = 315.
function canonicalBrackets() {
  const out = [];
  const idx = [0, 1, 2, 3, 4, 5, 6, 7];
  // choose the half containing 0 (4 players incl. 0), the rest is the other half
  const pairsOf4 = (four) => {
    // split 4 into two pairs, canonical: first pair contains four[0]
    const [a, ...rest] = four;
    return rest.map((b) => {
      const others = rest.filter((x) => x !== b);
      return [a, b, others[0], others[1]];
    });
  };
  const rest = idx.slice(1);
  for (let i = 0; i < rest.length; i++)
    for (let j = i + 1; j < rest.length; j++)
      for (let k = j + 1; k < rest.length; k++) {
        const half1 = [0, rest[i], rest[j], rest[k]];
        const half2 = rest.filter((x) => !half1.includes(x));
        for (const h1 of pairsOf4(half1))
          for (const h2 of pairsOf4(half2)) out.push([...h1, ...h2]);
      }
  return out; // 35 * 3 * 3 = 315
}
const CANON = canonicalBrackets();

export function winningBrackets(beats, target) {
  return CANON.filter((br) => champion(beats, br) === target);
}

export function findSolution(puzzle) {
  const sols = winningBrackets(puzzle.beats, puzzle.target);
  return sols.length ? sols[0].slice() : null;
}

// ---------- generation ----------
function difficultyFor(n) {
  // weekday of the puzzle date: ramps through the week
  const wd = ((utcDays(EPOCH.y, EPOCH.m, EPOCH.d) + n - 1) % 7 + 4) % 7; // 0=Sun
  if (wd === 1 || wd === 2) return 'Easy';
  if (wd === 0 || wd === 6) return 'Hard';
  return 'Medium';
}

const RULES = {
  Easy: { wins: [4], min: 10, max: 40 },
  Medium: { wins: [3, 4], min: 3, max: 9 },
  Hard: { wins: [3], min: 1, max: 2 },
};

function makeMatrix(rnd, target, targetWins) {
  const beats = Array.from({ length: 8 }, () => Array(8).fill(false));
  const others = shuffle([0, 1, 2, 3, 4, 5, 6, 7].filter((x) => x !== target), rnd);
  const victims = new Set(others.slice(0, targetWins));
  for (let i = 0; i < 8; i++)
    for (let j = i + 1; j < 8; j++) {
      let iWins;
      if (i === target) iWins = victims.has(j);
      else if (j === target) iWins = !victims.has(i);
      else iWins = rnd() < 0.5;
      beats[i][j] = iWins;
      beats[j][i] = !iWins;
    }
  return beats;
}

function naiveFails(beats, target, rnd) {
  // "obvious" play: put the underdog against a fighter it beats, fill the rest
  // randomly. A good puzzle shouldn't be solved by this most of the time.
  let wins = 0;
  const victims = [];
  for (let j = 0; j < 8; j++) if (beats[target][j]) victims.push(j);
  for (let t = 0; t < 40; t++) {
    const v = victims[Math.floor(rnd() * victims.length)];
    const rest = shuffle([0, 1, 2, 3, 4, 5, 6, 7].filter((x) => x !== target && x !== v), rnd);
    if (champion(beats, [target, v, ...rest]) === target) wins++;
  }
  return wins / 40 <= 0.25;
}

export function generatePuzzle(n) {
  const rnd = mulberry32(hashString('underdog:' + n));
  const difficulty = difficultyFor(n);
  const fighters = pickFighters(n, rnd);
  const target = Math.floor(rnd() * 8);

  let rule = RULES[difficulty];
  let best = null;
  for (let attempt = 0; attempt < 600; attempt++) {
    if (attempt === 400) rule = { ...rule, min: 1, max: rule.max * 2 }; // relax
    const k = rule.wins[Math.floor(rnd() * rule.wins.length)];
    const beats = makeMatrix(rnd, target, k);
    const sols = winningBrackets(beats, target).length;
    if (sols === 0) continue;
    if (!best || Math.abs(sols - rule.min) < Math.abs(best.sols - rule.min)) best = { beats, sols };
    if (sols >= rule.min && sols <= rule.max && naiveFails(beats, target, rnd)) {
      return { day: n, fighters, beats, target, solutions: sols, difficulty };
    }
  }
  return { day: n, fighters, beats: best.beats, target, solutions: best.sols, difficulty };
}
