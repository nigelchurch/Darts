'use strict';
// Around the Clock scorer. A player's "at" is the number they are on; anything past their "end" is the bull.
const DEFAULTS = [
  { name: 'Nigel', end: 20 },
  { name: 'Jop', end: 10 },
  { name: 'Guest', end: 20 },
  { name: 'Guest 2', end: 20 },
];
const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5]; // clockwise from the top
const KEY = 'darts-clock-v1';
const $ = id => document.getElementById(id);

let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* start fresh */ }
let setup = saved.setup || { count: 2, players: DEFAULTS.map(p => ({ ...p })) };
let game = saved.game?.places ? saved.game : null; // { id, players: [{name, end, at}], turn, places, popup, undo }
let results = saved.results || []; // finished games: { id, order: [names, 1st first] }
let voice = saved.voice ?? true;

function save() {
  localStorage.setItem(KEY, JSON.stringify({ setup, game, results, voice }));
  if (typeof share === 'function') share(); // to linked phones (sync.js)
}
const isBull = p => p.at > p.end; // only reachable when they finish on the bull
const label = p => (isBull(p) ? 'BULL' : String(p.at));
const isOver = () => game.places.length === game.players.length;
const PLACE = ['1st', '2nd', '3rd', '4th'];
const spoken = p => (isBull(p) ? 'the bull' : p.at);
const youreOn = () => `${game.players[game.turn].name}, you're on ${spoken(game.players[game.turn])}`;

// Announce something about the player throwing: on their own phone if it is linked, otherwise here.
function say(text) {
  if (typeof sayElsewhere === 'function' && sayElsewhere(text, game.players[game.turn].name)) return;
  speak(text);
}

function speak(text) {
  if (!voice || !window.speechSynthesis) return;
  speechSynthesis.cancel(); // quick taps: only the latest is worth hearing
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'en-GB';
  speechSynthesis.speak(u);
}

// The next player after "from" who hasn't finished.
function following(from) {
  const n = game.players.length;
  for (let step = 1; step <= n; step++) {
    const i = (from + step) % n;
    if (!game.places.includes(i)) return i;
  }
  return from;
}

// A game counts once someone has won it; undoing the winning hit takes it out again.
function record() {
  results = results.filter(r => r.id !== game.id);
  if (game.places.length) results.push({ id: game.id, order: game.places.map(i => game.players[i].name) });
}

/* ---------- Setup screen ---------- */
function showSetup() {
  $('game').hidden = true;
  $('history').hidden = true;
  $('setup').hidden = false;
  $('resume').hidden = !game || isOver() || !sameCount();
  for (const b of $('count').querySelectorAll('button')) b.setAttribute('aria-pressed', b.value == setup.count);
  $('rows').replaceChildren(...setup.players.slice(0, setup.count).map((p, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.innerHTML = `<label>Player ${i + 1}<input maxlength="14" autocomplete="off" enterkeyhint="done"></label>
      <label>Finishes<select></select></label>
      <label class="bull">Bull<input type="checkbox"></label>`;
    const input = row.querySelector('input'), select = row.querySelector('select'), bull = row.querySelector('[type=checkbox]');
    input.name = `name${i}`;
    input.value = p.name;
    input.onfocus = () => input.select(); // type straight over the name
    input.oninput = () => { p.name = input.value; save(); };
    select.name = `end${i}`;
    for (let n = 1; n <= 20; n++) select.add(new Option(n, n));
    select.value = p.end;
        select.onchange = () => { p.end = Number(select.value); save(); };
    bull.name = `bull${i}`;
    bull.checked = p.bull !== false; // ticked unless switched off
    bull.onchange = () => { p.bull = bull.checked; save(); };
    return row;
  }));
}

for (let n = 1; n <= 4; n++) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'btn quiet';
  b.value = n;
  b.textContent = n;
  b.onclick = () => { setup.count = n; save(); showSetup(); };
  $('count').append(b);
}

// A different number of players needs a new game. Names and finishes can change part-way through.
const sameCount = () => game.players.length === setup.count;
const nameIn = slot => setup.players[slot].name.trim() || DEFAULTS[slot].name;

// Without the bull nobody can be past their last number: the next hit there wins.
function fit(p) {
  if (p.bull === false && p.at > p.end) p.at = p.end;
}

function applySetup() {
  game.players.forEach((p, i) => {
    // The game is in shuffled order; "slot" is the row on the start page (older games: go by name)
    const slot = p.slot ?? setup.players.findIndex((_, n) => nameIn(n) === p.name);
    if (slot < 0) return;
    p.name = nameIn(slot);
    if (game.places.includes(i)) return; // already finished: keeps their place
    p.end = setup.players[slot].end;
    p.bull = setup.players[slot].bull !== false;
    fit(p); // with the bull, being past the new finish means they are on it
  });
  record(); // a winner may have been renamed
}

function newGame() {
  const players = setup.players.slice(0, setup.count)
    .map((p, i) => ({ slot: i, name: nameIn(i), end: p.end, bull: p.bull !== false, at: 1 }));
  for (let i = players.length - 1; i > 0; i--) { // random throwing order
    const j = Math.floor(Math.random() * (i + 1));
    [players[i], players[j]] = [players[j], players[i]];
  }
  game = { id: Date.now(), players, turn: 0, places: [], popup: false, undo: [] };
  navigator.storage?.persist?.(); // ask the phone not to clear the history
  showGame();
  say(players.length > 1 ? `${players[0].name} throws first` : youreOn());
}

/* ---------- Dartboard ---------- */
function point(r, deg) {
  const a = (deg - 90) * Math.PI / 180;
  return `${(r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
}
function ring(inner, outer, from, to, fill) {
  return `<path fill="${fill}" d="M${point(outer, from)}A${outer} ${outer} 0 0 1 ${point(outer, to)}L${point(inner, to)}A${inner} ${inner} 0 0 0 ${point(inner, from)}Z"/>`;
}
function drawBoard(target) { // target: 1-20, or 0 for the bull
  let s = '<circle r="100" fill="#05070a"/>';
  let marked = '';
  ORDER.forEach((n, i) => {
    const from = i * 18 - 9, to = from + 18, on = n === target;
    const single = on ? '#ffc933' : i % 2 ? '#8d8a7e' : '#232323';
    const band = on ? '#ff8a00' : i % 2 ? '#2f5a40' : '#7a3430';
    const wedge = ring(9.4, 47, from, to, single) + ring(47, 53, from, to, band)
      + ring(53, 77, from, to, single) + ring(77, 83, from, to, band);
    if (on) marked = `<g stroke="#fff" stroke-width="1">${wedge}</g>`;
    else s += wedge;
    const [x, y] = point(91.5, i * 18).split(' ');
    s += `<text x="${x}" y="${y}" fill="${on ? '#ffc933' : '#aab3bf'}" font-size="${on ? 14 : 9}" font-weight="${on ? 900 : 600}" text-anchor="middle" dominant-baseline="central">${n}</text>`;
  });
  s += marked; // on top so its white outline is complete
  const bull = target === 0;
  s += `<circle r="9.4" fill="${bull ? '#ffc933' : '#2f5a40'}"/><circle r="4" fill="${bull ? '#ff3b30' : '#7a3430'}"/>`;
  if (bull) s += '<circle r="15" fill="none" stroke="#fff" stroke-width="2.5"/>';
  const what = bull ? 'the bull' : target;
  $('board').innerHTML = `<svg viewBox="-101 -101 202 202" role="img" aria-label="Dartboard with ${what} marked">${s}</svg>`;
}

/* ---------- Party: confetti, balloons and fireworks ---------- */
const COLOURS = ['#ffc933', '#ff5a4e', '#35c46a', '#4a90ff', '#d66bff', '#ffffff'];
let partyFrame = 0;

function stopParty() {
  cancelAnimationFrame(partyFrame);
  $('party').getContext('2d').clearRect(0, 0, $('party').width, $('party').height);
}

function party(seconds = 8) {
  stopParty();
  const canvas = $('party'), c = canvas.getContext('2d');
  const w = canvas.width = innerWidth, h = canvas.height = innerHeight;
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = () => COLOURS[Math.floor(Math.random() * COLOURS.length)];
  const confetti = Array.from({ length: 160 }, () =>
    ({ x: rand(0, w), y: rand(-h, 0), vx: rand(-40, 40), vy: rand(110, 260), spin: rand(2, 9), size: rand(7, 14), colour: pick() }));
  const balloons = Array.from({ length: 10 }, (_, i) =>
    ({ x: (i + .5) * w / 10, y: h + rand(20, h * .7), vy: rand(90, 170), r: rand(24, 38), colour: pick() }));
  let sparks = [], nextBurst = 0, start = null, before = null;

  function frame(now) {
    start ??= now;
    const t = (now - start) / 1000, dt = Math.min((now - (before ?? now)) / 1000, .05);
    before = now;
    c.clearRect(0, 0, w, h);
    if (t > seconds) return;
    c.globalAlpha = Math.min(1, seconds - t); // fade out over the last second

    if (t >= nextBurst) {
      nextBurst = t + .45;
      const x = rand(w * .1, w * .9), y = rand(h * .08, h * .55), colour = pick();
      for (let i = 0; i < 36; i++) {
        const a = i / 36 * 2 * Math.PI, v = rand(90, 220);
        sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, colour });
      }
    }
    sparks = sparks.filter(s => (s.age += dt) < 1.1);
    for (const s of sparks) {
      s.x += s.vx * dt;
      s.y += (s.vy += 120 * dt) * dt;
      c.fillStyle = s.colour;
      c.beginPath();
      c.arc(s.x, s.y, 4 * (1 - s.age / 1.1), 0, 2 * Math.PI);
      c.fill();
    }
    for (const b of balloons) {
      b.y -= b.vy * dt;
      const x = b.x + Math.sin(t * 2 + b.r) * 14;
      c.strokeStyle = '#aab3bf';
      c.beginPath();
      c.moveTo(x, b.y + b.r * 1.25);
      c.quadraticCurveTo(x + 12, b.y + b.r * 2, x, b.y + b.r * 3);
      c.stroke();
      c.fillStyle = b.colour;
      c.beginPath();
      c.ellipse(x, b.y, b.r, b.r * 1.25, 0, 0, 2 * Math.PI);
      c.fill();
    }
    for (const p of confetti) {
      p.x += (p.vx + Math.sin(t * p.spin) * 40) * dt;
      p.y += p.vy * dt;
      if (p.y > h) p.y = -20;
      c.fillStyle = p.colour;
      c.fillRect(p.x, p.y, p.size, p.size * .6 * Math.abs(Math.cos(t * p.spin)) + 1);
    }
    partyFrame = requestAnimationFrame(frame);
  }
  partyFrame = requestAnimationFrame(frame);
}

/* ---------- Game screen ---------- */
function showGame() {
  $('setup').hidden = true;
  $('game').hidden = false;
  const p = game.players[game.turn];
  $('players').replaceChildren(...game.players.map((q, i) => {
    const chip = document.createElement('div');
    chip.className = i === game.turn ? 'chip on' : 'chip';
    const name = document.createElement('span'), at = document.createElement('b');
    name.textContent = q.name;
    at.textContent = game.places.includes(i) ? PLACE[game.places.indexOf(i)] : label(q);
    chip.append(name, at);
    return chip;
  }));
  $('name').textContent = p.name;
  $('number').textContent = label(p);
  $('number').className = isBull(p) ? 'bull' : '';
  $('info').textContent = isBull(p) ? '25 or bull to win' : `finishes on ${p.end}${p.bull === false ? '' : ', then bull'}`;
  drawBoard(isBull(p) ? 0 : p.at);
  $('hit').textContent = `HIT ${label(p)}`;
  const to = following(game.turn), after = game.players[to];
  $('next').replaceChildren('Next player', Object.assign(document.createElement('small'), { textContent: `${after.name} · ${label(after)}` }));
  $('next').disabled = to === game.turn;
  $('undo').disabled = !game.undo.length;
  $('voice').textContent = voice ? 'Voice on' : 'Voice off';
  showPlaces();
  save();
  keepAwake();
}

function showPlaces() {
  if (!game.popup) { stopParty(); $('win').close(); return; }
  const over = isOver(), name = i => game.players[i].name;
  // Game over: announce the winner and list everyone. Otherwise announce who has just finished.
  const last = game.places.length - 1;
  $('winner').textContent = over || last === 0 ? `${name(game.places[0])} wins!` : `${name(game.places[last])} is ${PLACE[last]}`;
  $('places').replaceChildren(...(over && game.players.length > 1 ? game.places : [])
    .map(i => Object.assign(document.createElement('li'), { textContent: name(i) })));
  $('on').hidden = over;
  $('again').hidden = $('change').hidden = !over;
  if (!$('win').open) $('win').showModal();
}

function change(action) {
  game.undo.push({ turn: game.turn, at: game.players.map(p => p.at), places: [...game.places] });
  if (game.undo.length > 200) game.undo.shift();
  action();
  record();
  navigator.vibrate?.(30);
  showGame();
}

$('hit').onclick = () => {
  let words;
  change(() => {
    const p = game.players[game.turn];
    const last = isBull(p) || (p.bull === false && p.at === p.end); // this hit finishes them
    if (!last) {
      p.at++;
      words = `Now on ${spoken(p)}`;
      return;
    }
    game.places.push(game.turn);
    game.popup = true;
    words = game.places.length === 1 ? `${p.name} wins!` : `${p.name} is ${['', 'second', 'third'][game.places.length - 1]}`;
    const left = game.players.map((_, i) => i).filter(i => !game.places.includes(i));
    if (left.length === 1) game.places.push(left[0]); // nobody to play against: last place is settled
  });
  say(words);
  if (game.popup) party();
};
$('next').onclick = () => { change(() => { game.turn = following(game.turn); }); say(youreOn()); };
$('on').onclick = () => { game.popup = false; game.turn = following(game.turn); showGame(); say(youreOn()); };
function undo() {
  const last = game.undo.pop();
  if (!last) return;
  game.turn = last.turn;
  game.places = last.places;
  game.popup = false;
  game.players.forEach((p, i) => { p.at = last.at[i]; fit(p); });
  record();
  showGame();
  say(youreOn());
}
$('undo').onclick = undo;
$('unwin').onclick = undo;
$('again').onclick = () => { stopParty(); $('win').close(); newGame(); };
$('change').onclick = () => { stopParty(); $('win').close(); game.popup = false; save(); showSetup(); };
$('win').addEventListener('cancel', e => e.preventDefault());
$('voice').onclick = () => { voice = !voice; if (!voice) window.speechSynthesis?.cancel(); showGame(); speak(youreOn()); };

/* ---------- History ---------- */
function showHistory() {
  $('setup').hidden = true;
  $('history').hidden = false;
  const el = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
  const tally = new Map(); // name -> [wins, played]; solo practice doesn't count
  for (const r of results.filter(r => r.order.length > 1)) {
    r.order.forEach((name, place) => {
      const t = tally.get(name) || [0, 0];
      tally.set(name, [t[0] + (place === 0), t[1] + 1]);
    });
  }
  $('tally').replaceChildren(...[...tally].sort((a, b) => b[1][0] - a[1][0]).map(([name, [wins, played]]) => {
    const row = el('div', '', 'score');
    row.append(el('b', name), el('span', `${wins} won of ${played}`));
    return row;
  }));
  $('games').replaceChildren(...[...results].reverse().map(r => {
    const item = el('li', ''), text = el('div', '');
    const when = new Date(r.id).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    text.append(el('small', when), r.order.map((n, i) => `${PLACE[i]} ${n}`).join(', '));
    const del = el('button', 'Delete', 'btn quiet');
    del.onclick = () => {
      if (!confirm(`Delete the game of ${when}?`)) return;
      results = results.filter(x => x.id !== r.id);
      if (game?.id === r.id) game = null;
      save();
      showHistory();
    };
    item.append(text, del);
    return item;
  }));
  if (!results.length) $('games').append(el('li', 'No finished games yet.'));
}
$('past').onclick = showHistory;
$('back').onclick = showSetup;

$('menu').onclick = showSetup; // the game is kept until Start is pressed
$('resume').onclick = () => { applySetup(); showGame(); };
$('form').onsubmit = e => { e.preventDefault(); newGame(); };

/* ---------- Menu: build number and update ---------- */
// The build installed on this phone = the name of its offline copy (darts-N). N is VERSION in sw.js.
async function installedBuild() {
  try {
    const builds = (await caches.keys()).filter(k => k.startsWith('darts-')).map(k => Number(k.slice(6)));
    return builds.length ? Math.max(...builds) : null;
  } catch { return null; } // no offline copy over plain http
}
const startedAs = installedBuild(); // the build this page was loaded from

function drawer(open) {
  $('drawer').hidden = !open;
  $('burger').setAttribute('aria-expanded', open);
  $('status').textContent = '';
  if (open && typeof showOwner === 'function') showOwner(); // names may have been retyped
  if (open) installedBuild().then(n => { $('build').textContent = n ?? '(not installed)'; });
}
$('burger').onclick = () => drawer($('drawer').hidden);
document.addEventListener('click', e => { if (!e.target.closest('#drawer, #burger')) drawer(false); });

async function update() {
  const status = text => { $('status').textContent = text; };
  status('Checking…');
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (!reg) { location.reload(); return; }
    await reg.update();
    const fresh = reg.installing || reg.waiting;
    if (fresh) {
      status('Updating…');
      await new Promise((done, fail) => {
        const look = () => {
          if (fresh.state === 'activated') done();
          if (fresh.state === 'redundant') fail(new Error('update failed'));
        };
        fresh.addEventListener('statechange', look);
        look();
      });
    } else if (await installedBuild() === await startedAs) {
      status('You have the latest build.');
      return;
    }
    location.reload();
  } catch {
    status('Could not update. Are you online?');
  }
}
$('update').onclick = update;

/* ---------- No pinch zoom ---------- */
// Android obeys the page settings; iPads and iPhones ignore them and need these.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, e => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

/* ---------- Keep the screen on, work offline ---------- */
let lock = null;
async function keepAwake() {
  if (lock || !navigator.wakeLock || document.visibilityState !== 'visible') return;
  try {
    lock = await navigator.wakeLock.request('screen');
    lock.addEventListener('release', () => { lock = null; });
  } catch { lock = null; } // e.g. battery saver
}
document.addEventListener('visibilitychange', () => { if (!$('game').hidden) keepAwake(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

if (game && sameCount() && (!isOver() || game.popup)) showGame(); else showSetup();
