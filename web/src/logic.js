/* ===== Dribble Mind: pure logic (parsers, generators, programs). No DOM here. ===== */
const DM = (() => {
  const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /* ---------- Sport profiles (add a new sport here later) ---------- */
  const SPORTS = {
    basketball: {
      name: 'Basketball',
      groups: { basic: 'Basic', mid: 'Intermediate', adv: 'Advanced', foot: 'Footwork' },
      moves: [
        { id: 'pound', name: 'Pound dribble', say: 'pound', g: 'basic' },
        { id: 'cross', name: 'Crossover', say: 'crossover', g: 'basic' },
        { id: 'switch', name: 'Switch hands', say: 'switch hands', g: 'basic' },
        { id: 'low', name: 'Low dribble', say: 'low', g: 'basic' },
        { id: 'speed', name: 'Speed push', say: 'speed', g: 'basic' },
        { id: 'btl', name: 'Between the legs', say: 'between the legs', g: 'mid' },
        { id: 'btb', name: 'Behind the back', say: 'behind the back', g: 'mid' },
        { id: 'hesi', name: 'Hesitation', say: 'hesi', g: 'mid' },
        { id: 'inout', name: 'In-and-out', say: 'in and out', g: 'mid' },
        { id: 'retreat', name: 'Retreat dribble', say: 'retreat', g: 'mid' },
        { id: 'spin', name: 'Spin move', say: 'spin', g: 'mid' },
        { id: 'dbl', name: 'Double crossover', say: 'double cross', g: 'adv' },
        { id: 'xbtl', name: 'Cross + between', say: 'cross between', g: 'adv' },
        { id: 'btlbtb', name: 'Between + behind', say: 'between behind', g: 'adv' },
        { id: 'killer', name: 'Killer crossover', say: 'killer cross', g: 'adv' },
        { id: 'snatch', name: 'Snatch-back', say: 'snatch back', g: 'adv' },
        { id: 'wrap', name: 'Wraparound', say: 'wrap around', g: 'adv' },
        { id: 'shammgod', name: 'Shammgod', say: 'shammgod', g: 'adv' },
        { id: 'stepl', name: 'Step left', say: 'step left', g: 'foot', shape: 'arrowL' },
        { id: 'stepr', name: 'Step right', say: 'step right', g: 'foot', shape: 'arrowR' },
        { id: 'jstop', name: 'Jump stop', say: 'jump stop', g: 'foot' },
        { id: 'pivot', name: 'Pivot', say: 'pivot', g: 'foot' },
        { id: 'euro', name: 'Euro step', say: 'euro step', g: 'foot' },
      ],
    },
  };

  /* ---------- Exercise catalogue (metadata only) ---------- */
  const EX_META = [
    { id: 'math', name: 'Mental Math', short: 'Math', input: 'number', desc: 'Add, subtract and multiply in your head. Say the answer.' },
    { id: 'react', name: 'Choice Reaction', short: 'React', input: 'verdict', desc: 'Each sign means a move. Do it, then say “yes” if it was clean or “no” if not.' },
    { id: 'gonogo', name: 'Go / No-Go', short: 'Go/No-Go', input: 'go', desc: 'On the GO sign: crossover and say “go”. On anything else: freeze, stay silent.' },
    { id: 'periph', name: 'Peripheral Vision', short: 'Periphery', input: 'dir', desc: 'Keep your eyes on the centre cross. Say where the amber dot flashed: left, right, up, down.' },
    { id: 'track', name: 'Multi-Tracking', short: 'Tracking', input: 'set', desc: 'Remember the flashing balls, follow them as they move, then say their numbers.' },
    { id: 'stroop', name: 'Stroop', short: 'Stroop', input: 'color', desc: 'Say the INK colour, not the word. In a box: say the WORD.' },
    { id: 'memory', name: 'Sequence Memory', short: 'Memory', input: 'digits', desc: 'Watch the digits, then say them back in order (or backward when told).' },
    { id: 'spatial', name: 'Spatial', short: 'Spatial', input: 'mixed', desc: 'Follow the turns and say the final direction, or say “same” or “mirror” for two shapes.' },
    { id: 'eyesup', name: 'Eyes Up (audio)', short: 'Eyes Up', input: 'mixed', desc: 'Screen goes dark. Listen: do the called move and say “yes”/“no”, or answer the spoken sum.' },
  ];
  const EX_BY_ID = Object.fromEntries(EX_META.map((e) => [e.id, e]));

  /* ---------- Text normalisation ---------- */
  const norm = (t) => String(t || '').toLowerCase().replace(/[’']/g, '').replace(/(\d),(\d)/g, '$1$2').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const words = (t) => norm(t).split(' ').filter(Boolean);

  /* ---------- Numbers ---------- */
  const UNITS = { zero: 0, oh: 0, o: 0, nought: 0, one: 1, won: 1, two: 2, to: 2, too: 2, three: 3, tree: 3, four: 4, for: 4, fore: 4, five: 5, six: 6, seven: 7, eight: 8, ate: 8, nine: 9 };
  const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
  const TENS = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const WEAK = new Set(['to', 'too', 'for', 'fore', 'won', 'ate', 'o', 'oh', 'tree']); // homophones only count next to other number words

  function tokenValue(tok) {
    if (/^\d+$/.test(tok)) return { v: parseInt(tok, 10), digits: tok.length, raw: true };
    if (tok in UNITS) return { v: UNITS[tok], digits: 1 };
    if (tok in TEENS) return { v: TEENS[tok], digits: 2 };
    if (tok in TENS) return { v: TENS[tok], digits: 2 };
    if (tok === 'hundred') return { v: 100, mult: true };
    if (tok === 'thousand') return { v: 1000, mult: true };
    return null;
  }
  function numberTokens(text) {
    const ws = words(text).map((w) => w.replace(/(st|nd|rd|th)$/, (m, _a, off, s) => (/^\d+$/.test(s.slice(0, -2)) ? '' : m)));
    const out = [];
    ws.forEach((w, i) => {
      const tv = tokenValue(w);
      if (!tv) return;
      if (WEAK.has(w)) {
        const near = [ws[i - 1], ws[i + 1]].some((n) => n && !WEAK.has(n) && tokenValue(n));
        if (!near && ws.length > 1) return;
      }
      out.push(tv);
    });
    return out;
  }
  /** Parse spoken number ("forty two", "42", "four two", "one hundred and twelve"). */
  function parseNumber(text) {
    const toks = numberTokens(text);
    if (!toks.length) return null;
    let total = 0, cur = 0, curHas = false;
    for (const t of toks) {
      if (t.mult) {
        if (t.v === 100) { cur = (curHas ? cur : 1) * 100; curHas = true; }
        else { total += (curHas ? cur : 1) * 1000; cur = 0; curHas = false; }
        continue;
      }
      const v = t.v;
      if (!curHas) { cur = v; curHas = true; continue; }
      if (cur % 100 === 0 && cur >= 100 && v < 100) cur += v;
      else if (cur % 1000 === 0 && cur >= 1000) cur += v;
      else if (!t.raw && v < 10 && cur % 10 === 0 && cur % 100 >= 20) cur += v;
      else if (t.raw && v < 10 && cur % 10 === 0 && cur % 100 >= 20 && t.digits === 1) cur += v;
      else cur = cur * Math.pow(10, String(v).length) + v;
    }
    return total + (curHas ? cur : 0);
  }
  /** Parse a digit sequence ("3 1 4", "314", "three one four"). */
  function parseDigits(text) {
    const out = [];
    for (const w of words(text)) {
      if (/^\d+$/.test(w)) { for (const ch of w) out.push(+ch); continue; }
      if (w in UNITS) { out.push(UNITS[w]); continue; }
      if (w in TEENS) { String(TEENS[w]).split('').forEach((c) => out.push(+c)); continue; }
      if (w in TENS) { out.push(TENS[w] / 10); continue; }
      if (w === 'double' || w === 'triple') { out.push(w); }
    }
    // handle "double five" -> 5 5
    const res = [];
    for (let i = 0; i < out.length; i++) {
      if (out[i] === 'double' && typeof out[i + 1] === 'number') { res.push(out[i + 1], out[i + 1]); i++; }
      else if (out[i] === 'triple' && typeof out[i + 1] === 'number') { res.push(out[i + 1], out[i + 1], out[i + 1]); i++; }
      else if (typeof out[i] === 'number') res.push(out[i]);
    }
    return res.length ? res : null;
  }
  /** Parse a set of ball numbers 1..n. */
  function parseSet(text, n) {
    const out = [];
    for (const w of words(text)) {
      if (/^\d+$/.test(w)) {
        const v = parseInt(w, 10);
        if (v >= 1 && v <= n) out.push(v);
        else if (n <= 9) for (const ch of w) { const d = +ch; if (d >= 1 && d <= n) out.push(d); }
        else if (w.length === 2) { const a = +w[0], b = +w[1]; if (a >= 1 && b >= 1) out.push(a, b); }
        continue;
      }
      const tv = tokenValue(w);
      if (tv && !tv.mult && tv.v >= 1 && tv.v <= n) { if (!WEAK.has(w) || words(text).length > 1) out.push(tv.v); }
    }
    const uniq = [...new Set(out)];
    return uniq.length ? uniq : null;
  }

  /* ---------- Words ---------- */
  const COLOR_WORDS = {
    red: ['red', 'read', 'rad', 'redd', 'wed', 'bread', 'reds'],
    blue: ['blue', 'blew', 'bloo', 'blu', 'blues', 'glue'],
    green: ['green', 'greens', 'greene', 'grin', 'queen'],
    yellow: ['yellow', 'yello', 'hello', 'jello', 'yellows'],
    purple: ['purple', 'purples', 'people', 'pupil', 'violet'],
    orange: ['orange', 'oranges', 'orenge', 'arrange'],
    pink: ['pink', 'pinks', 'think', 'ping'],
  };
  const DIR_WORDS = {
    left: ['left', 'lift', 'lefts', 'laughed', 'west', 'loft'],
    right: ['right', 'write', 'rite', 'ride', 'rights', 'east', 'bright', 'alright'],
    up: ['up', 'top', 'upper', 'north', 'app', 'op', 'upward'],
    down: ['down', 'bottom', 'south', 'dawn', 'town', 'don', 'downward'],
  };
  const SAME_WORDS = { same: ['same', 'sane', 'saim', 'sam', 'shame', 'safe', 'identical'], mirror: ['mirror', 'mirrored', 'miror', 'different', 'flipped', 'flip', 'mere', 'error', 'other'] };
  const YES = ['yes', 'yeah', 'yep', 'yup', 'yea', 'ya', 'good', 'correct', 'nice', 'done', 'clean', 'ok', 'okay', 'great', 'got', 'made', 'hit', 'success', 'right', 'perfect', 'jess', 'guess', 'chess'];
  const NO = ['no', 'nope', 'nah', 'miss', 'missed', 'wrong', 'bad', 'fail', 'failed', 'lost', 'messed', 'know', 'mess', 'not'];

  function lookup(map, text) {
    const ws = words(text);
    for (const w of ws) for (const [k, list] of Object.entries(map)) if (list.includes(w)) return k;
    return null;
  }
  const parseColor = (t) => lookup(COLOR_WORDS, t);
  const parseDir = (t) => lookup(DIR_WORDS, t);
  const parseSame = (t) => lookup(SAME_WORDS, t);
  function parseVerdict(text) {
    const ws = words(text);
    // "no" wins if both appear ("not good")
    if (ws.some((w) => NO.includes(w))) return false;
    if (ws.some((w) => YES.includes(w))) return true;
    return null;
  }
  const COMMANDS = {
    repeat: ['repeat', 'again', 'what', 'pardon', 'sorry'],
    pause: ['pause', 'hold', 'wait', 'paws', 'pose'],
    resume: ['resume', 'continue', 'unpause', 'play'],
    skip: ['skip', 'next', 'pass'],
    stop: ['stop', 'quit', 'finish', 'end'],
  };
  function parseCommand(text) {
    const ws = words(text);
    if (!ws.length || ws.length > 3) return null;
    for (const [k, list] of Object.entries(COMMANDS)) if (ws.some((w) => list.includes(w))) return k;
    if (ws.join(' ') === 'say again') return 'repeat';
    return null;
  }

  /* ---------- Level helpers ---------- */
  const lvl = (L) => { const i = clamp(Math.floor(L), 1, 10); return { i, f: clamp(L - i, 0, 0.999) }; };
  // Interpolate a value from level 1 (a) to level 10 (b), smoothly using fractional level
  const byLevel = (L, a, b) => a + (b - a) * (clamp(L, 1, 10) - 1) / 9;

  /* ---------- Generators ---------- */
  function genMath(L) {
    const { i } = lvl(L);
    const tier = Math.random() < 0.3 ? Math.max(1, i - 1) : i;
    let a, b, op;
    switch (tier) {
      case 1: a = rnd(12, 89); b = rnd(3, 9); op = Math.random() < 0.6 ? '+' : '-'; break;
      case 2: a = rnd(15, 89); b = rnd(11, 49); op = '+'; break;
      case 3: a = rnd(41, 99); b = rnd(12, 39); op = Math.random() < 0.5 ? '-' : '+'; if (op === '+') b = rnd(26, 79); break;
      case 4: a = rnd(12, 39); b = rnd(3, 9); op = '×'; break;
      case 5: a = rnd(23, 99); b = rnd(4, 9); op = '×'; break;
      case 6: a = rnd(11, 19); b = rnd(12, 29); op = '×'; break;
      case 7: a = rnd(13, 35); b = rnd(13, 35); op = '×'; break;
      case 8: a = rnd(21, 59); b = rnd(14, 49); op = '×'; break;
      case 9: a = rnd(24, 99); b = rnd(21, 79); op = '×'; break;
      default: a = rnd(41, 99); b = rnd(36, 99); op = Math.random() < 0.25 ? '²' : '×'; if (op === '²') b = a; break;
    }
    if (op === '-' && b > a) [a, b] = [b, a];
    const answer = op === '+' ? a + b : op === '-' ? a - b : a * b;
    const text = op === '²' ? `${a}²` : `${a} ${op === '-' ? '−' : op} ${b}`;
    const say = op === '²' ? `${a} squared` : `${a} ${op === '+' ? 'plus' : op === '-' ? 'minus' : 'times'} ${b}`;
    const base = { '+': 5500, '-': 6500, '×': tier <= 5 ? 8000 : tier <= 7 ? 13000 : 18000, '²': 15000 }[op];
    const limit = base * (1 - 0.3 * lvl(L).f);
    return { text, say, answer, limit, tier };
  }

  function genStroop(L) {
    const colors = L < 4 ? ['red', 'blue', 'green', 'yellow'] : ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];
    const congruentP = byLevel(L, 0.45, 0.15);
    const word = pick(colors);
    const ink = Math.random() < congruentP ? word : pick(colors.filter((c) => c !== word));
    const boxed = L >= 6 && Math.random() < 0.25;
    return { word, ink, boxed, answer: boxed ? word : ink, colors, limit: byLevel(L, 3200, 1500) };
  }

  function genMemory(L) {
    const len = 3 + Math.round((clamp(L, 1, 10) - 1) * 0.55);
    const seq = [];
    while (seq.length < len) { const d = rnd(0, 9); if (d !== seq[seq.length - 1]) seq.push(d); }
    const backward = L >= 6 && Math.random() < 0.35;
    const answer = backward ? seq.slice().reverse() : seq;
    return { seq, backward, answer, showMs: byLevel(L, 850, 420), gapMs: 220, limit: 2500 + 750 * len };
  }

  const DIRS = ['up', 'right', 'down', 'left'];
  function genTurns(L) {
    const count = 1 + Math.floor((clamp(L, 1, 10) - 1) / 2);
    const start = pick(DIRS);
    const pool = L >= 3 ? ['R', 'L', 'A'] : ['R', 'L'];
    const cmds = Array.from({ length: count }, () => pick(pool));
    let d = DIRS.indexOf(start);
    for (const c of cmds) d = (d + (c === 'R' ? 1 : c === 'L' ? 3 : 2)) % 4;
    return { kind: 'turns', start, cmds, answer: DIRS[d], stepMs: byLevel(L, 1300, 650), limit: 3200 };
  }

  // Polyomino utils for mental rotation
  const normCells = (cells) => {
    const minx = Math.min(...cells.map((c) => c[0])), miny = Math.min(...cells.map((c) => c[1]));
    return cells.map(([x, y]) => [x - minx, y - miny]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  };
  const key = (cells) => normCells(cells).map((c) => c.join(',')).join(';');
  const rot90 = (cells) => cells.map(([x, y]) => [-y, x]);
  const mirror = (cells) => cells.map(([x, y]) => [-x, y]);
  function chiral(cells) {
    const m = key(mirror(cells));
    let r = cells;
    for (let k = 0; k < 4; k++) { if (key(r) === m) return false; r = rot90(r); }
    return true;
  }
  function randomPoly(n) {
    for (let tries = 0; tries < 200; tries++) {
      const cells = [[0, 0]];
      const has = (x, y) => cells.some((c) => c[0] === x && c[1] === y);
      while (cells.length < n) {
        const [x, y] = pick(cells);
        const [dx, dy] = pick([[1, 0], [-1, 0], [0, 1], [0, -1]]);
        if (!has(x + dx, y + dy)) cells.push([x + dx, y + dy]);
      }
      if (chiral(cells)) return normCells(cells);
    }
    return normCells([[0, 0], [1, 0], [2, 0], [2, 1], [3, 1]]);
  }
  function genRotation(L) {
    const n = L < 4 ? 4 : L < 7 ? 5 : 6;
    const cells = randomPoly(n);
    const isMirror = Math.random() < 0.5;
    const step = L < 3 ? 90 : L < 6 ? 45 : 30;
    const angle = pick(Array.from({ length: 360 / step - 1 }, (_, k) => (k + 1) * step));
    const baseAngle = L >= 5 ? pick([0, 30, 60, 90, 120]) : 0;
    return { kind: 'rotation', cells, isMirror, angle, baseAngle, answer: isMirror ? 'mirror' : 'same', limit: byLevel(L, 6500, 3000) };
  }
  const genSpatial = (L) => (Math.random() < 0.5 ? genTurns(L) : genRotation(L));

  function genPeriph(L) {
    const target = pick(DIRS);
    const distractors = L < 3 ? 0 : Math.min(3, Math.floor((L - 1) / 2.5));
    const others = shuffle(DIRS.filter((d) => d !== target)).slice(0, distractors);
    return { target, others, answer: target, ecc: byLevel(L, 0.62, 0.9), flashMs: byLevel(L, 700, 160), limit: byLevel(L, 2600, 1500) };
  }

  function genTrack(L) {
    const n = Math.min(10, 4 + Math.ceil(clamp(L, 1, 10) * 0.6));
    const k = 2 + Math.floor((clamp(L, 1, 10) - 1) / 4);
    const targets = shuffle(Array.from({ length: n }, (_, i) => i)).slice(0, k);
    return { n, k, targets, speed: byLevel(L, 0.22, 0.6), trackMs: byLevel(L, 4500, 7500), cueMs: 2000, limit: 4000 + 1300 * k };
  }

  function genGoNoGo(L, setL) {
    const { i } = lvl(setL ?? L);
    let go, lures;
    if (i <= 3) { go = { shape: 'circle', color: 'green' }; lures = [{ shape: 'circle', color: 'red' }]; }
    else if (i <= 6) { go = { shape: 'circle', color: 'green' }; lures = [{ shape: 'square', color: 'green' }, { shape: 'circle', color: 'red' }, { shape: 'square', color: 'red' }]; }
    else { go = { shape: 'diamond', color: 'blue' }; lures = [{ shape: 'circle', color: 'blue' }, { shape: 'diamond', color: 'orange' }, { shape: 'diamond', color: 'purple' }, { shape: 'square', color: 'blue' }]; }
    const isGo = Math.random() < byLevel(L, 0.72, 0.62);
    return { isGo, stim: isGo ? go : pick(lures), go, lures, window: byLevel(L, 1150, 650) };
  }

  /** Choose the set of moves (and their cue designs) for one react segment. */
  const CUE_SHAPES = ['circle', 'square', 'triangle', 'diamond', 'star', 'plus', 'ring', 'hexagon'];
  const CUE_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink'];
  function chooseMoveSet(L, enabledMoves) {
    const n = Math.min(enabledMoves.length, 2 + Math.floor((clamp(L, 1, 10) - 1) / 1.5));
    const chosen = shuffle(enabledMoves).slice(0, Math.max(1, n));
    const shapes = shuffle(CUE_SHAPES), colors = shuffle(CUE_COLORS);
    let si = 0;
    return chosen.map((m, idx) => ({ ...m, cue: { shape: m.shape || shapes[si++ % shapes.length], color: colors[idx % colors.length] } }));
  }
  function genReact(L, set) {
    const m = pick(set);
    return { move: m, showLabel: L < 4, limit: byLevel(L, 3600, 1800) };
  }

  function genEyesUp(L, enabledMoves) {
    if (Math.random() < 0.3) {
      const m = genMath(Math.max(1, Math.min(L - 2, 5)));
      return { kind: 'math', say: m.say, text: m.text, answer: m.answer, limit: m.limit * 0.9 };
    }
    const count = L < 5 ? 1 : L < 8 ? 2 : 3;
    const moves = Array.from({ length: count }, () => pick(enabledMoves));
    const say = moves.map((m) => m.say).join('. Then ');
    return { kind: 'move', moves, say, text: moves.map((m) => m.name).join(' → '), limit: byLevel(L, 3800, 2200) + 900 * (count - 1) };
  }

  /* ---------- Programs ---------- */
  const PRESETS = [
    { id: 'p-full', name: 'Full Court 20', note: 'Every drill, 2 minutes each, all with the ball.', segs: [
      { ex: 'react', min: 2, ball: true, metro: true }, { ex: 'math', min: 2, ball: true }, { ex: 'stroop', min: 2, ball: true },
      { ex: 'periph', min: 2, ball: true }, { rest: true, min: 1 }, { ex: 'track', min: 2, ball: true }, { ex: 'gonogo', min: 2, ball: true },
      { ex: 'memory', min: 2, ball: true }, { ex: 'spatial', min: 2, ball: true }, { ex: 'eyesup', min: 3, ball: true, metro: true },
    ] },
    { id: 'p-handle', name: 'Handle + Head 15', note: 'Thinking drills on top of a steady dribble.', segs: [
      { ex: 'react', min: 2, ball: true }, { ex: 'math', min: 3, ball: true, metro: true }, { ex: 'stroop', min: 2, ball: true },
      { rest: true, min: 1 }, { ex: 'memory', min: 3, ball: true }, { ex: 'spatial', min: 3, ball: true },
      { ex: 'eyesup', min: 1, ball: true },
    ] },
    { id: 'p-vision', name: 'Court Vision 15', note: 'Periphery, tracking and inhibition. Head up.', segs: [
      { ex: 'periph', min: 3, ball: true }, { ex: 'track', min: 3, ball: true }, { ex: 'gonogo', min: 3, ball: true },
      { rest: true, min: 1 }, { ex: 'periph', min: 2, ball: true }, { ex: 'track', min: 3, ball: true },
    ] },
    { id: 'p-pressure', name: 'Dual-Task Test 20', note: 'Each drill without, then with the ball. Shows what the ball costs you.', segs: [
      { ex: 'math', min: 2, ball: false }, { ex: 'math', min: 2, ball: true }, { ex: 'stroop', min: 2, ball: false }, { ex: 'stroop', min: 2, ball: true },
      { ex: 'react', min: 3, ball: true, metro: true }, { rest: true, min: 1 }, { ex: 'memory', min: 2, ball: false }, { ex: 'memory', min: 2, ball: true },
      { ex: 'eyesup', min: 4, ball: true, metro: true },
    ] },
  ];
  const programMinutes = (p) => p.segs.reduce((s, x) => s + (x.min || 0), 0);

  /* ---------- Adaptive level ---------- */
  function adapt(level, correct, fast, placement) {
    let d = correct ? (placement ? 0.7 : fast ? 0.22 : 0.14) : (placement ? -0.8 : -0.35);
    return clamp(level + d, 1, 10);
  }

  /* ---------- Stats helpers ---------- */
  const median = (arr) => { if (!arr.length) return null; const a = arr.slice().sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  function mergeSessions(existing, incoming) {
    const ids = new Set(existing.map((s) => s.id));
    const added = incoming.filter((s) => s && s.id && !ids.has(s.id) && Array.isArray(s.segs));
    return { merged: existing.concat(added).sort((a, b) => a.ts - b.ts), added };
  }

  return {
    rnd, pick, shuffle, clamp, SPORTS, EX_META, EX_BY_ID, norm, words,
    parseNumber, parseDigits, parseSet, parseColor, parseDir, parseSame, parseVerdict, parseCommand,
    lvl, byLevel, genMath, genStroop, genMemory, genTurns, genRotation, genSpatial, genPeriph, genTrack, genGoNoGo,
    chooseMoveSet, genReact, genEyesUp, PRESETS, programMinutes, adapt, median, dayKey, mergeSessions, chiral, randomPoly, DIRS,
  };
})();
if (typeof module !== 'undefined') module.exports = DM;
