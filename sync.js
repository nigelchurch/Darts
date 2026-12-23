'use strict';
// Linked phones: every phone keeps a full copy and any of them can tap.
// A change is relayed live to the others (Supabase Realtime) and saved (supabase/darts.sql),
// so a phone that was asleep catches up. No phone is the boss.
const SUPABASE_URL = 'https://eerfbykyngzxwxqgdhfu.supabase.co';
const SUPABASE_KEY = 'sb_publishable_4bncoZchDlTEqYM8w9rhMA_JEMQ-zb6'; // the public key; it can only call the two darts functions
const LINK_KEY = 'darts-clock-link';

let link = null; // { code, rev: version of our copy, synced: last version known to be saved }
try { link = JSON.parse(localStorage.getItem(LINK_KEY)); } catch { /* not linked */ }

// Same text whatever order the database hands the keys back in
const canon = o => JSON.stringify(o, (k, v) =>
  (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
const shared = () => canon({ setup, game, results });
let lastShared = shared();
let socket = null, joined = false, saving = false, failed = false, beat = 0, retry = 0, ref = 0;

/* ---------- Speak on the thrower's own phone ---------- */
const OWNER_KEY = 'darts-clock-owner';
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isGuest = name => /^guest/i.test(name.trim());
let owner = localStorage.getItem(OWNER_KEY) || ''; // the player whose phone this is
let waiting = null; // { id, timer }: asked another phone to speak, no answer yet

// True if this has been passed to the thrower's phone. If no phone answers, this one speaks after all.
function sayElsewhere(text, who) {
  clearTimeout(waiting?.timer);
  waiting = null;
  if (!link || !joined || isGuest(who) || same(who, owner)) return false;
  const id = Math.random().toString(36).slice(2) + Date.now();
  waiting = { id, timer: setTimeout(() => { waiting = null; speak(text); }, 800) };
  relay('say', { id, text, who });
  return true;
}

function heard({ id, text, who }) {
  // Browsers only let a page speak once it has been touched; if not, stay quiet and the other phone will do it
  if (!voice || !owner || !same(who, owner) || navigator.userActivation?.hasBeenActive === false) return;
  relay('said', { id });
  speak(text);
}

function showOwner() {
  if (document.activeElement === $('owner')) return;
  const names = setup.players.slice(0, setup.count).map(p => p.name.trim()).filter(n => n && !isGuest(n));
  if (owner && !names.some(n => same(n, owner))) names.push(owner);
  $('owner').replaceChildren(new Option('Nobody in particular', ''), ...names.map(n => new Option(n, n)));
  $('owner').value = names.find(n => same(n, owner)) ?? '';
}
$('owner').onchange = () => {
  owner = $('owner').value;
  localStorage.setItem(OWNER_KEY, owner);
  $('owner').blur();
  linkStatus(owner ? `${owner}'s turns will be spoken here.` : '');
};

const keepLink = () => (link ? localStorage.setItem(LINK_KEY, JSON.stringify(link)) : localStorage.removeItem(LINK_KEY));

function showLink() {
  const state = !link ? '' : failed || !navigator.onLine ? 'off' : joined && link.rev === link.synced ? 'on' : 'busy';
  $('dot').className = state;
  $('dot').title = { on: 'Connected', busy: 'Syncing', off: 'Not connected', '': '' }[state];
  $('unlinked').hidden = !!link;
  $('linked').hidden = !link;
  $('code').textContent = link?.code ?? '';
  $('linkstate').textContent = $('dot').title;
  showOwner();
}

async function rpc(name, body) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw Object.assign(new Error(`Supabase said ${res.status}`), { status: res.status });
  return res.json();
}

// Take another phone's copy and show it.
function adopt(state, rev) {
  const wasGame = canon(game), wasPlaces = game?.places.length ?? 0;
  ({ setup, game, results } = state);
  link.rev = link.synced = rev;
  keepLink();
  lastShared = shared();
  save();
  if (!$('history').hidden) showHistory();
  else if (canon(game) !== wasGame) {
    if (game && (!isOver() || game.popup)) {
      showGame();
      if (game.popup && game.places.length > wasPlaces) party();
    } else {
      stopParty();
      $('win').close();
      showSetup();
    }
  } else if (!$('setup').hidden) showSetup();
  showLink();
}

// Called by save() after every change made on this phone.
function share() {
  const now = shared();
  if (!link || now === lastShared) return;
  lastShared = now;
  const base = link.rev;
  link.rev = Math.max(Date.now(), link.rev + 1);
  keepLink();
  relay('state', { base, rev: link.rev, state: { setup, game, results } });
  flush();
}

async function flush() {
  if (!link || saving || link.rev === link.synced) return showLink();
  saving = true;
  showLink();
  const { code, rev, synced } = link;
  try {
    const answer = await rpc('darts_put', { p_code: code, p_base: synced, p_rev: rev, p_state: { setup, game, results } });
    failed = false;
    if (link?.code === code) {
      if (answer.ok) link.synced = rev;
      else adopt(answer.state, answer.rev); // someone else got there first: theirs stands
      keepLink();
    }
  } catch { failed = true; } // kept here, and tried again by pull()
  saving = false;
  if (!failed) flush(); else showLink();
}

async function pull() {
  if (!link || saving) return;
  const { code } = link;
  try {
    const row = await rpc('darts_get', { p_code: code });
    failed = false;
    if (link?.code !== code) return;
    if (row && row.rev > link.synced && row.rev !== link.rev) adopt(row.state, row.rev);
    else {
      if (row?.rev === link.rev) link.synced = link.rev;
      keepLink();
      flush();
    }
  } catch { failed = true; }
  showLink();
}

/* ---------- The live relay ---------- */
function send(event, payload, topic = `realtime:darts-${link?.code}`) {
  if (socket?.readyState === WebSocket.OPEN && (joined || event !== 'broadcast')) {
    socket.send(JSON.stringify({ topic, event, payload, ref: String(++ref), join_ref: '1' }));
  }
}

const relay = (event, payload) => send('broadcast', { type: 'broadcast', event, payload });

function disconnect() {
  clearInterval(beat);
  clearTimeout(retry);
  if (socket) socket.onclose = socket.onmessage = socket.onopen = null;
  socket?.close();
  socket = null;
  joined = false;
}

function connect() {
  if (link && socket?.readyState === WebSocket.CONNECTING) return; // already on its way
  disconnect();
  if (!link || document.visibilityState !== 'visible') return showLink();
  socket = new WebSocket(`${SUPABASE_URL.replace('https', 'wss')}/realtime/v1/websocket?apikey=${SUPABASE_KEY}&vsn=1.0.0`);
  socket.onopen = () => {
    send('phx_join', { config: { broadcast: { self: false }, presence: { key: '' }, private: false } });
    beat = setInterval(() => { send('heartbeat', {}, 'phoenix'); pull(); }, 20000);
  };
  socket.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.event === 'phx_reply' && m.ref && m.topic.startsWith('realtime:') && m.payload.status === 'ok') {
      joined = true;
      pull();
    } else if (m.event === 'broadcast' && link) {
      const { event, payload } = m.payload;
      if (event === 'say') return heard(payload);
      if (event === 'said') {
        if (payload.id === waiting?.id) { clearTimeout(waiting.timer); waiting = null; }
        return;
      }
      if (event !== 'state') return;
      const { base, rev, state } = payload;
      if (base === link.rev && link.rev === link.synced) adopt(state, rev); // in step: show it at once
      else pull(); // we missed something: ask what is saved
    }
    showLink();
  };
  socket.onclose = () => { joined = false; clearInterval(beat); showLink(); retry = setTimeout(connect, 3000); };
  showLink();
}

/* ---------- Linking, from the menu ---------- */
const linkStatus = text => { $('status').textContent = text; };
const whyNot = e => (e.status === 404 ? 'Linking is not set up in Supabase yet.' : 'Could not connect. Are you online?');

$('newcode').onclick = async () => {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const code = [...crypto.getRandomValues(new Uint8Array(6))].map(n => letters[n % 32]).join('');
  const rev = Date.now();
  linkStatus('Connecting…');
  try {
    await rpc('darts_put', { p_code: code, p_base: 0, p_rev: rev, p_state: { setup, game, results } });
  } catch (e) { return linkStatus(whyNot(e)); }
  link = { code, rev, synced: rev };
  lastShared = shared();
  keepLink();
  linkStatus('Type this code into the other phone, and choose whose phone this is.');
  connect();
};

$('join').onclick = async () => {
  const code = $('entry').value.trim().toUpperCase();
  if (code.length !== 6) return linkStatus('The code is 6 letters and numbers.');
  linkStatus('Connecting…');
  let row;
  try { row = await rpc('darts_get', { p_code: code }); } catch (e) { return linkStatus(whyNot(e)); }
  if (!row) return linkStatus('No phone is using that code.');
  const mine = results;
  link = { code, rev: row.rev, synced: row.rev };
  adopt(row.state, row.rev);
  // Keep any games only this phone knew about
  results = [...results, ...mine.filter(m => !results.some(r => r.id === m.id))].sort((a, b) => a.id - b.id);
  save();
  $('entry').value = '';
  linkStatus('Linked. Now choose whose phone this is.');
  connect();
};

$('unlink').onclick = () => {
  link = null;
  failed = false;
  keepLink();
  disconnect();
  linkStatus('This phone is on its own again.');
  showLink();
};

// A sleeping phone's connection is usually dead: start afresh when it wakes.
document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? connect() : disconnect()));
addEventListener('online', connect);
addEventListener('offline', showLink);
connect();
