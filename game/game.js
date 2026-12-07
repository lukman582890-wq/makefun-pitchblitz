/* ============================================================================
   PITCHBLITZ — arcade tactical 5v5 soccer.
   One self-contained script: no libraries, no network, everything drawn on a
   single canvas and every sound synthesised with Web Audio.
   Layout of this file:
     1. helpers + DOM + pitch geometry
     2. procedural sound kit
     3. match state, formations, kickoff
     4. match flow (start / pause / goals / full time) + kicking & passing
     5. per-frame simulation (player brains, ball physics, collisions)
     6. rendering (pitch, goals, players, ball, effects)
     7. input wiring, screenshot hooks, main loop
   ========================================================================== */
(() => {
'use strict';

// ---------------------------------------------------------------- helpers --
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const hyp = (x, y) => Math.sqrt(x * x + y * y);
const TAU = Math.PI * 2;

function fmtClock(totalSeconds) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

// ------------------------------------------------------------------- DOM ---
const cv = document.getElementById('game-canvas');
const g = cv.getContext('2d');
const VIEW_W = cv.width;   // 1120
const VIEW_H = cv.height;  // 680

const ui = {
  scoreHome: document.getElementById('score-home'),
  scoreAway: document.getElementById('score-away'),
  phase: document.getElementById('phase-label'),
  clock: document.getElementById('clock-label'),
  flash: document.getElementById('goal-flash'),
  flashTeam: document.getElementById('goal-flash-team'),
  scrMenu: document.getElementById('scr-menu'),
  scrPause: document.getElementById('scr-pause'),
  scrFull: document.getElementById('scr-full'),
  verdict: document.getElementById('verdict'),
  stShots: document.getElementById('st-shots'),
  stPoss: document.getElementById('st-poss'),
  stPasses: document.getElementById('st-passes'),
  stScore: document.getElementById('st-score'),
  powerFill: document.getElementById('power-fill'),
  stamFill: document.getElementById('stam-fill'),
  who: document.getElementById('who-label'),
  btnSound: document.getElementById('btn-sound'),
  btnPause: document.getElementById('btn-pause'),
};

// --------------------------------------------------------- pitch geometry --
// Play runs left-to-right: AZU (side 0) defend the left goal, attack right.
const FIELD = { x: 72, y: 52, w: 976, h: 576 };
FIELD.right = FIELD.x + FIELD.w;
FIELD.bottom = FIELD.y + FIELD.h;
FIELD.midX = FIELD.x + FIELD.w / 2;
FIELD.midY = FIELD.y + FIELD.h / 2;

const GOAL_DEPTH = 26;          // how far the net box sticks out
const GOAL_SPAN = 156;          // mouth height
const GOAL_TOP = FIELD.midY - GOAL_SPAN / 2;
const GOAL_BOT = FIELD.midY + GOAL_SPAN / 2;

const TEAM = [
  { code: 'AZU', name: 'AZURE UNITED',   shirt: '#29b6f6', dark: '#0d6e99', keeper: '#f5c518' },
  { code: 'CRM', name: 'CRIMSON ATHLETIC', shirt: '#ff5a76', dark: '#a11730', keeper: '#9d6bff' },
];

// ------------------------------------------------------------ sound kit ----
// Every effect is built from oscillators / filtered noise at play time, so
// the game needs zero audio assets.
const SoundKit = {
  ctx: null,
  muted: false,
  ac() {
    if (this.muted) return null;
    try {
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
      }
      if (this.ctx.state === 'suspended') {
        const p = this.ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      }
      return this.ctx;
    } catch (err) {
      return null;
    }
  },
  tone(freqA, freqB, dur, type, vol, when = 0) {
    const ac = this.ac();
    if (!ac) return;
    const t0 = ac.currentTime + when;
    const osc = ac.createOscillator();
    const amp = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqA, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqB), t0 + dur);
    amp.gain.setValueAtTime(vol, t0);
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(amp).connect(ac.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  },
  kick(power) { this.tone(120 + power * 110, 40, 0.12, 'triangle', 0.10 + power * 0.16); },
  post() { this.tone(660, 320, 0.24, 'sine', 0.2); },
  whistle(long) {
    const ac = this.ac();
    if (!ac) return;
    const dur = long ? 0.55 : 0.24;
    const t0 = ac.currentTime;
    const osc = ac.createOscillator();
    const trem = ac.createOscillator();
    const tremAmp = ac.createGain();
    const amp = ac.createGain();
    osc.type = 'square';
    osc.frequency.value = 2350;
    trem.frequency.value = 42;
    tremAmp.gain.value = 260;
    trem.connect(tremAmp).connect(osc.frequency);
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(0.055, t0 + 0.03);
    amp.gain.setValueAtTime(0.055, t0 + Math.max(0.03, dur - 0.06));
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(amp).connect(ac.destination);
    osc.start(t0); trem.start(t0);
    osc.stop(t0 + dur + 0.02); trem.stop(t0 + dur + 0.02);
  },
  roar() {
    const ac = this.ac();
    if (!ac) return;
    const t0 = ac.currentTime;
    const len = Math.floor(ac.sampleRate * 1.15);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len * 0.35);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 520;
    bp.Q.value = 0.7;
    const amp = ac.createGain();
    amp.gain.setValueAtTime(0.001, t0);
    amp.gain.exponentialRampToValueAtTime(0.24, t0 + 0.16);
    amp.gain.exponentialRampToValueAtTime(0.001, t0 + 1.12);
    src.connect(bp).connect(amp).connect(ac.destination);
    src.start(t0);
  },
};

// ------------------------------------------------------------ match state --
const M = {
  screen: 'menu',           // menu | play | pause | celebrate | full
  clockTotal: 90,
  clockLeft: 90,
  score: [0, 0],
  celebrateLeft: 0,
  shake: 0,
  ripple: [0, 0],           // net bulge per goal (0 = left goal, 1 = right)
  charge: 0,                // 0..1 while a shot is being wound up
  charging: false,
  control: 4,               // squad index of the human-run AZU player
  lastTouch: -1,
  stats: null,
  dust: [],
  confetti: [],
};
function freshStats() {
  return {
    shots: [0, 0], onTarget: [0, 0], passes: [0, 0], possSeconds: [0.001, 0.001],
  };
}
M.stats = freshStats();

// -------------------------------------------------------------- formations --
// nx / ny are fractions across the pitch from each side's own goal line.
const FORM_HOME = [
  { role: 'GK', shirt: 1,  tag: 'GOALKEEPER', nx: 0.045, ny: 0.50 },
  { role: 'DF', shirt: 4,  tag: 'DEFENDER',   nx: 0.22,  ny: 0.30 },
  { role: 'DF', shirt: 5,  tag: 'DEFENDER',   nx: 0.22,  ny: 0.70 },
  { role: 'MF', shirt: 8,  tag: 'MIDFIELDER', nx: 0.37,  ny: 0.55 },
  { role: 'FW', shirt: 9,  tag: 'FORWARD',    nx: 0.44,  ny: 0.40 },
];
const FORM_AWAY = [
  { role: 'GK', shirt: 1,  tag: 'GOALKEEPER', nx: 0.045, ny: 0.50 },
  { role: 'DF', shirt: 3,  tag: 'DEFENDER',   nx: 0.22,  ny: 0.68 },
  { role: 'DF', shirt: 6,  tag: 'DEFENDER',   nx: 0.22,  ny: 0.32 },
  { role: 'MF', shirt: 10, tag: 'MIDFIELDER', nx: 0.37,  ny: 0.45 },
  { role: 'FW', shirt: 11, tag: 'FORWARD',    nx: 0.44,  ny: 0.60 },
];

let squad = [];
const ball = {
  x: FIELD.midX, y: FIELD.midY, vx: 0, vy: 0,
  height: 0, vHeight: 0, curl: 0, rot: 0, r: 9,
  trail: [],
};

function buildSquads() {
  squad = [];
  const addSide = (form, side) => {
    form.forEach((slot, i) => {
      const hx = side === 0
        ? FIELD.x + slot.nx * FIELD.w
        : FIELD.right - slot.nx * FIELD.w;
      const hy = FIELD.y + slot.ny * FIELD.h;
      squad.push({
        side, slot: i, role: slot.role, shirt: slot.shirt, tag: slot.tag,
        homeX: hx, homeY: hy,
        x: hx, y: hy, vx: 0, vy: 0, r: 15,
        face: side === 0 ? 0 : Math.PI,
        energy: 100, cool: 0,
      });
    });
  };
  addSide(FORM_HOME, 0);
  addSide(FORM_AWAY, 1);
}

function kickoffPositions() {
  for (const p of squad) {
    p.x = p.homeX; p.y = p.homeY;
    p.vx = 0; p.vy = 0; p.cool = 0;
  }
  ball.x = FIELD.midX; ball.y = FIELD.midY;
  ball.vx = 0; ball.vy = 0;
  ball.height = 0; ball.vHeight = 0; ball.curl = 0;
  ball.trail.length = 0;
  M.control = 4;
  M.charge = 0;
  M.charging = false;
}

// ------------------------------------------------------------------- HUD ---
function showScreen(name) {
  ui.scrMenu.classList.toggle('gone', name !== 'menu');
  ui.scrPause.classList.toggle('gone', name !== 'pause');
  ui.scrFull.classList.toggle('gone', name !== 'full');
}

function refreshHud() {
  ui.scoreHome.textContent = String(M.score[0]);
  ui.scoreAway.textContent = String(M.score[1]);
  ui.clock.textContent = fmtClock(M.clockLeft);
  ui.phase.textContent =
    M.screen === 'menu' ? 'PRE-MATCH' :
    M.screen === 'pause' ? 'PAUSED' :
    M.screen === 'full' ? 'FULL TIME' :
    M.screen === 'celebrate' ? 'GOAL!' :
    (M.clockLeft > M.clockTotal / 2 ? 'FIRST HALF' : 'SECOND HALF');
  const me = squad[M.control];
  if (me) {
    ui.who.textContent = '#' + me.shirt + ' · ' + me.tag;
    ui.stamFill.style.width = Math.round(me.energy) + '%';
  }
  ui.powerFill.style.width = Math.round(M.charge * 100) + '%';
}

// ------------------------------------------------------------ match flow ---
function startMatch() {
  M.score = [0, 0];
  M.clockLeft = M.clockTotal;
  M.stats = freshStats();
  M.lastTouch = -1;
  M.dust.length = 0;
  M.confetti.length = 0;
  buildSquads();
  kickoffPositions();
  M.screen = 'play';
  showScreen(null);
  ui.flash.classList.add('gone');
  refreshHud();
  SoundKit.whistle(false);
}

function pauseGame(on) {
  if (on && M.screen === 'play') {
    M.screen = 'pause';
    showScreen('pause');
  } else if (!on && M.screen === 'pause') {
    M.screen = 'play';
    showScreen(null);
  }
  refreshHud();
}

function endMatch() {
  M.screen = 'full';
  SoundKit.whistle(true);
  const [h, a] = M.score;
  ui.verdict.textContent =
    h > a ? 'AZURE UNITED TAKE THE WIN!' :
    a > h ? 'CRIMSON ATHLETIC TAKE THE WIN' :
    'HONOURS EVEN — A DRAW';
  const st = M.stats;
  ui.stShots.textContent = `${st.shots[0]} (${st.onTarget[0]}) – ${st.shots[1]} (${st.onTarget[1]})`;
  const possTotal = st.possSeconds[0] + st.possSeconds[1];
  const homePct = Math.round((st.possSeconds[0] / possTotal) * 100);
  ui.stPoss.textContent = `${homePct}% – ${100 - homePct}%`;
  ui.stPasses.textContent = `${st.passes[0]} – ${st.passes[1]}`;
  ui.stScore.textContent = `${h} – ${a}`;
  showScreen('full');
  refreshHud();
}

function celebrateGoal(scoringSide) {
  M.score[scoringSide]++;
  M.screen = 'celebrate';
  M.celebrateLeft = 2.3;
  M.shake = 13;
  M.ripple[scoringSide === 0 ? 1 : 0] = 1;   // the goal that was scored INTO
  ui.flashTeam.textContent = TEAM[scoringSide].name + ' SCORES';
  ui.flashTeam.style.color = TEAM[scoringSide].shirt;
  ui.flash.classList.remove('gone');
  burstConfetti(scoringSide);
  SoundKit.whistle(false);
  SoundKit.roar();
  refreshHud();
}

// ------------------------------------------------------------ effects fx ---
function puff(x, y, n, colour) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU;
    const sp = 20 + Math.random() * 70;
    M.dust.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 12,
      life: 0.3 + Math.random() * 0.3, ttl: 0.6, r: 1.8 + Math.random() * 2.6,
      colour,
    });
  }
}

function burstConfetti(side) {
  const palette = side === 0
    ? ['#29b6f6', '#7dd3fc', '#ffd83d', '#ffffff']
    : ['#ff5a76', '#fda4af', '#ffd83d', '#ffffff'];
  for (let i = 0; i < 110; i++) {
    M.confetti.push({
      x: FIELD.midX + (Math.random() - 0.5) * FIELD.w * 0.75,
      y: FIELD.y - 10 + Math.random() * 70,
      vx: (Math.random() - 0.5) * 150,
      vy: 60 + Math.random() * 200,
      w: 4 + Math.random() * 4,
      rot: Math.random() * TAU,
      vr: (Math.random() - 0.5) * 9,
      life: 2 + Math.random(),
      colour: palette[i % palette.length],
    });
  }
}

// ------------------------------------------------------- kicking & passing --
function strikeBall(p, dx, dy, speed, lift, isShot) {
  const len = hyp(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  ball.vx = ux * speed + p.vx * 0.25;
  ball.vy = uy * speed + p.vy * 0.25;
  ball.vHeight = lift;
  // Side-spin: how much the aim line cuts across the kicker's facing.
  const cross = ux * Math.sin(p.face) - uy * Math.cos(p.face);
  ball.curl = clamp(cross, -1, 1) * speed * 0.55;
  p.cool = 0.25;
  M.lastTouch = p.side;
  SoundKit.kick(clamp(speed / 900, 0.15, 1));
  puff(ball.x, ball.y, 6, 'rgba(235,255,240,0.55)');

  if (isShot) {
    const st = M.stats;
    st.shots[p.side]++;
    // Project the flight to the target goal line and judge accuracy.
    const goalX = p.side === 0 ? FIELD.right : FIELD.x;
    const vx = ball.vx;
    if ((p.side === 0 && vx > 20) || (p.side === 1 && vx < -20)) {
      const t = (goalX - ball.x) / vx;
      const yAtGoal = ball.y + ball.vy * t;
      if (t > 0 && yAtGoal > GOAL_TOP - 16 && yAtGoal < GOAL_BOT + 16) st.onTarget[p.side]++;
    }
  }
}

function nearestMateToBall() {
  let best = M.control;
  let bestD = Infinity;
  for (let i = 0; i < 5; i++) {
    const p = squad[i];
    const d = hyp(p.x - ball.x, p.y - ball.y);
    if (d < bestD) { bestD = d; best = i; }
  }
  M.control = best;
}

function doPass() {
  if (M.screen !== 'play') return;
  const me = squad[M.control];
  if (hyp(me.x - ball.x, me.y - ball.y) > me.r + ball.r + 26) {
    nearestMateToBall();
    return;
  }
  // Choose the mate who is most "ahead" of the passer's facing, discounted by range.
  let target = null;
  let bestScore = -Infinity;
  for (let i = 0; i < 5; i++) {
    if (i === M.control) continue;
    const mate = squad[i];
    const dx = mate.x - me.x;
    const dy = mate.y - me.y;
    const d = hyp(dx, dy);
    if (d < 24) continue;
    const ahead = (dx / d) * Math.cos(me.face) + (dy / d) * Math.sin(me.face);
    const score = ahead * 1.6 + (mate.role === 'FW' ? 0.35 : 0) - d / 620;
    if (score > bestScore) { bestScore = score; target = mate; }
  }
  if (!target) return;
  const leadX = target.x + target.vx * 0.22 - ball.x;
  const leadY = target.y + target.vy * 0.22 - ball.y;
  const d = hyp(leadX, leadY);
  strikeBall(me, leadX, leadY, clamp(d * 1.5, 300, 610), 26, false);
  M.stats.passes[0]++;
  if (target.slot !== 0) M.control = target.slot;   // follow the pass (not the keeper)
}

function releaseShot(aimX, aimY) {
  const wasCharging = M.charging;
  M.charging = false;
  if (!wasCharging || M.screen !== 'play') { M.charge = 0; return; }
  const me = squad[M.control];
  const power = Math.max(0.3, M.charge);
  M.charge = 0;
  if (hyp(me.x - ball.x, me.y - ball.y) > me.r + ball.r + 26) return;
  strikeBall(me, aimX - ball.x, aimY - ball.y, 420 + power * 470, 55 + power * 165, true);
}

// -------------------------------------------------------------- simulation --
function steer(p, tx, ty, topSpeed, dt) {
  const dx = tx - p.x;
  const dy = ty - p.y;
  const d = hyp(dx, dy);
  if (d > 3) {
    const want = topSpeed * Math.min(1, d / 46);
    const wvx = (dx / d) * want;
    const wvy = (dy / d) * want;
    const k = Math.min(1, dt * 9);
    p.vx += (wvx - p.vx) * k;
    p.vy += (wvy - p.vy) * k;
    if (hyp(p.vx, p.vy) > 12) p.face = Math.atan2(p.vy, p.vx);
  } else {
    p.vx *= Math.pow(0.001, dt);
    p.vy *= Math.pow(0.001, dt);
  }
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  p.x = clamp(p.x, FIELD.x - 14, FIELD.right + 14);
  p.y = clamp(p.y, FIELD.y - 12, FIELD.bottom + 12);
}

const keysDown = new Set();
const pointer = { x: FIELD.right - 60, y: FIELD.midY, held: false };

function humanStep(p, dt) {
  let mx = 0;
  let my = 0;
  if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) my -= 1;
  if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) my += 1;
  if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) mx -= 1;
  if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) mx += 1;
  const sprint = (keysDown.has('ShiftLeft') || keysDown.has('ShiftRight')) && p.energy > 4;
  const speed = sprint ? 315 : 228;
  if (sprint && (mx || my)) {
    p.energy = Math.max(0, p.energy - dt * 33);
    if (Math.random() < 0.3) puff(p.x, p.y + 9, 1, 'rgba(41,182,246,0.4)');
  } else {
    p.energy = Math.min(100, p.energy + dt * 21);
  }
  if (mx || my) {
    const len = hyp(mx, my);
    steer(p, p.x + (mx / len) * 70, p.y + (my / len) * 70, speed, dt);
  } else {
    steer(p, p.x, p.y, 0, dt);
  }
}

function keeperStep(p, dt) {
  const lineX = p.side === 0 ? FIELD.x + 30 : FIELD.right - 30;
  const ty = clamp(ball.y, GOAL_TOP + 16, GOAL_BOT - 16);
  const danger = p.side === 0 ? ball.x < FIELD.x + 150 : ball.x > FIELD.right - 150;
  const tx = danger ? lineX + (ball.x - lineX) * 0.45 : lineX;
  steer(p, tx, ty, 208, dt);
}

function aiStep(p, idx, dt) {
  // One designated chaser per team pressures the ball; everyone else holds a
  // formation spot that leans toward wherever the ball is.
  const myGoalX = p.side === 0 ? FIELD.x : FIELD.right;
  if (p.chase) {
    steer(p, ball.x, ball.y, 224, dt);
    return;
  }
  const leanX = ((ball.x - FIELD.midX) / FIELD.w) * (p.side === 0 ? 175 : -175);
  const leanY = ((ball.y - FIELD.midY) / FIELD.h) * 88;
  let tx = clamp(p.homeX + leanX, FIELD.x + 42, FIELD.right - 42);
  let ty = clamp(p.homeY + leanY, FIELD.y + 34, FIELD.bottom - 34);
  // The home support runner closes down when the ball is in AZU's half.
  if (p.side === 0 && p.support && ball.x < FIELD.midX) {
    tx = Math.min(ball.x + 95, FIELD.right - 70);
    ty = ball.y;
  }
  // Forwards drift toward the opposition goal when their team has the ball.
  if (p.role === 'FW' && M.lastTouch === p.side) {
    tx = lerp(tx, p.side === 0 ? FIELD.right - 130 : FIELD.x + 130, 0.45);
  }
  void idx; void myGoalX;
  steer(p, tx, ty, 192, dt);
}

function markRoles() {
  // Pick each side's chaser (nearest outfielder to the ball) and AZU's support.
  for (const side of [0, 1]) {
    let chaseIdx = -1;
    let chaseD = Infinity;
    for (let i = side * 5 + 1; i < side * 5 + 5; i++) {
      const p = squad[i];
      p.chase = false;
      const d = hyp(p.x - ball.x, p.y - ball.y);
      if (d < chaseD) { chaseD = d; chaseIdx = i; }
    }
    if (chaseIdx >= 0) squad[chaseIdx].chase = true;
  }
  let supIdx = -1;
  let supD = Infinity;
  for (let i = 1; i < 5; i++) {
    squad[i].support = false;
    if (i === M.control) continue;
    const d = hyp(squad[i].x - ball.x, squad[i].y - ball.y);
    if (d < supD) { supD = d; supIdx = i; }
  }
  if (supIdx >= 0) squad[supIdx].support = true;
}

function separatePlayers() {
  for (let i = 0; i < squad.length; i++) {
    for (let j = i + 1; j < squad.length; j++) {
      const a = squad[i];
      const b = squad[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = hyp(dx, dy) || 0.01;
      const min = a.r + b.r;
      if (d < min) {
        const push = ((min - d) / 2) * 0.9;
        a.x -= (dx / d) * push; a.y -= (dy / d) * push;
        b.x += (dx / d) * push; b.y += (dy / d) * push;
      }
    }
  }
}

function touchBall(p, idx) {
  const dx = ball.x - p.x;
  const dy = ball.y - p.y;
  const d = hyp(dx, dy) || 0.01;
  const reach = p.r + ball.r;
  if (d >= reach || ball.height >= 26) return;
  const ux = dx / d;
  const uy = dy / d;
  ball.x = p.x + ux * (reach + 1);
  ball.y = p.y + uy * (reach + 1);
  M.lastTouch = p.side;

  if (idx === M.control) {
    ball.vx = p.vx * 1.18 + ux * 68;
    ball.vy = p.vy * 1.18 + uy * 68;
    return;
  }
  if (p.role === 'GK') {
    if (p.cool <= 0) {
      const dir = p.side === 0 ? 1 : -1;
      strikeBall(p, dir, (Math.random() - 0.5) * 0.8, 540, 130, false);
    }
    return;
  }
  if (p.side === 1 && p.cool <= 0) {
    // Crimson brain: shoot when the AZU goal is in range, otherwise move it on.
    const distToGoal = hyp(FIELD.x - p.x, FIELD.midY - p.y);
    if (distToGoal < 335) {
      const aimY = FIELD.midY + (Math.random() - 0.5) * (GOAL_SPAN - 36);
      strikeBall(p, FIELD.x - ball.x, aimY - ball.y, 575, 80, true);
    } else if (Math.random() < 0.10) {
      M.stats.passes[1]++;
      strikeBall(p, -1, (Math.random() - 0.5) * 0.9, 400, 30, false);
    } else {
      ball.vx = p.vx * 1.14 + ux * 82;
      ball.vy = p.vy * 1.14 + uy * 82;
    }
    return;
  }
  ball.vx = p.vx * 1.12 + ux * 72;
  ball.vy = p.vy * 1.12 + uy * 72;
}

function ballStep(dt) {
  ball.x += ball.vx * dt;
  ball.y += ball.vy * dt;

  // Curve (Magnus) from side-spin, fading as the ball slows.
  const spd = hyp(ball.vx, ball.vy);
  if (spd > 30 && ball.curl !== 0) {
    const px = -ball.vy / spd;
    const py = ball.vx / spd;
    ball.vx += px * ball.curl * dt;
    ball.vy += py * ball.curl * dt;
    ball.curl *= Math.pow(0.35, dt);
  }

  // Loft: gravity, bounce, shadow-friendly height.
  if (ball.height > 0 || ball.vHeight !== 0) {
    ball.vHeight -= 540 * dt;
    ball.height += ball.vHeight * dt;
    if (ball.height <= 0) {
      ball.height = 0;
      ball.vHeight = Math.abs(ball.vHeight) > 50 ? -ball.vHeight * 0.46 : 0;
    }
  }

  const drag = ball.height > 2 ? 0.994 : 0.984;
  ball.vx *= Math.pow(drag, dt * 60);
  ball.vy *= Math.pow(drag, dt * 60);
  ball.rot += (spd * dt) / ball.r;

  ball.trail.push({ x: ball.x, y: ball.y, h: ball.height });
  if (ball.trail.length > 11) ball.trail.shift();

  // Goal mouths & walls. Inside the span the ball may cross the line; the
  // goal registers once it is fully past the line into the net.
  const inMouth = ball.y > GOAL_TOP + ball.r * 0.35 && ball.y < GOAL_BOT - ball.r * 0.35;

  if (ball.x - ball.r < FIELD.x) {
    if (inMouth) {
      if (ball.x < FIELD.x - 13) { celebrateGoal(1); return; }
    } else {
      if (Math.abs(ball.y - GOAL_TOP) < 11 || Math.abs(ball.y - GOAL_BOT) < 11) SoundKit.post();
      ball.x = FIELD.x + ball.r;
      ball.vx = Math.abs(ball.vx) * 0.76;
    }
  }
  if (ball.x + ball.r > FIELD.right) {
    if (inMouth) {
      if (ball.x > FIELD.right + 13) { celebrateGoal(0); return; }
    } else {
      if (Math.abs(ball.y - GOAL_TOP) < 11 || Math.abs(ball.y - GOAL_BOT) < 11) SoundKit.post();
      ball.x = FIELD.right - ball.r;
      ball.vx = -Math.abs(ball.vx) * 0.76;
    }
  }
  if (ball.y - ball.r < FIELD.y) {
    ball.y = FIELD.y + ball.r;
    ball.vy = Math.abs(ball.vy) * 0.76;
  } else if (ball.y + ball.r > FIELD.bottom) {
    ball.y = FIELD.bottom - ball.r;
    ball.vy = -Math.abs(ball.vy) * 0.76;
  }
}

function stepFx(dt) {
  M.dust = M.dust.filter((pt) => {
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.life -= dt;
    return pt.life > 0;
  });
  M.confetti = M.confetti.filter((cf) => {
    cf.x += cf.vx * dt;
    cf.y += cf.vy * dt;
    cf.vy += 130 * dt;
    cf.rot += cf.vr * dt;
    cf.life -= dt;
    return cf.life > 0;
  });
  M.shake *= Math.pow(0.008, dt);
  M.ripple[0] *= Math.pow(0.04, dt);
  M.ripple[1] *= Math.pow(0.04, dt);
}

function step(dt) {
  stepFx(dt);
  if (M.screen === 'celebrate') {
    M.celebrateLeft -= dt;
    if (M.celebrateLeft <= 0) {
      ui.flash.classList.add('gone');
      kickoffPositions();
      M.screen = 'play';
      SoundKit.whistle(false);
      refreshHud();
    }
    return;
  }
  if (M.screen !== 'play') return;

  M.clockLeft -= dt;
  if (M.clockLeft <= 0) {
    M.clockLeft = 0;
    endMatch();
    return;
  }
  if (M.charging) M.charge = Math.min(1, M.charge + dt * 1.4);
  if (M.lastTouch >= 0) M.stats.possSeconds[M.lastTouch] += dt;

  markRoles();
  for (let i = 0; i < squad.length; i++) {
    const p = squad[i];
    if (p.cool > 0) p.cool -= dt;
    if (i === M.control) humanStep(p, dt);
    else if (p.role === 'GK') keeperStep(p, dt);
    else aiStep(p, i, dt);
  }
  separatePlayers();
  ballStep(dt);
  if (M.screen === 'play') {
    for (let i = 0; i < squad.length; i++) touchBall(squad[i], i);
    refreshHud();
  }
}

// ---------------------------------------------------------------- rendering --
function drawGoalNet(side, ripple) {
  const gx = side === 0 ? FIELD.x - GOAL_DEPTH : FIELD.right;
  const bulge = ripple * 11 * (side === 0 ? -1 : 1);
  g.save();
  g.fillStyle = 'rgba(8, 14, 26, 0.5)';
  g.fillRect(gx, GOAL_TOP, GOAL_DEPTH, GOAL_SPAN);
  g.strokeStyle = 'rgba(255,255,255,0.30)';
  g.lineWidth = 1;
  for (let x = gx; x <= gx + GOAL_DEPTH; x += 6.5) {
    g.beginPath();
    g.moveTo(x, GOAL_TOP);
    g.lineTo(x + bulge, GOAL_BOT);
    g.stroke();
  }
  for (let y = GOAL_TOP; y <= GOAL_BOT; y += 11) {
    g.beginPath();
    g.moveTo(gx, y);
    g.lineTo(gx + GOAL_DEPTH, y);
    g.stroke();
  }
  g.strokeStyle = '#f4f7ff';
  g.lineWidth = 4;
  g.strokeRect(gx, GOAL_TOP, GOAL_DEPTH, GOAL_SPAN);
  g.restore();
}

function drawPitch() {
  g.fillStyle = '#0a2013';
  g.fillRect(0, 0, VIEW_W, VIEW_H);

  const bands = 14;
  const bw = FIELD.w / bands;
  for (let i = 0; i < bands; i++) {
    g.fillStyle = i % 2 ? '#127a37' : '#168741';
    g.fillRect(FIELD.x + i * bw, FIELD.y, bw + 1, FIELD.h);
  }

  const glow = g.createRadialGradient(FIELD.midX, FIELD.midY, 90, FIELD.midX, FIELD.midY, FIELD.w * 0.7);
  glow.addColorStop(0, 'rgba(255,255,240,0.07)');
  glow.addColorStop(1, 'rgba(0,0,0,0.32)');
  g.fillStyle = glow;
  g.fillRect(0, 0, VIEW_W, VIEW_H);

  g.strokeStyle = 'rgba(255,255,255,0.88)';
  g.lineWidth = 3;
  g.strokeRect(FIELD.x, FIELD.y, FIELD.w, FIELD.h);
  g.beginPath();
  g.moveTo(FIELD.midX, FIELD.y);
  g.lineTo(FIELD.midX, FIELD.bottom);
  g.stroke();
  g.beginPath();
  g.arc(FIELD.midX, FIELD.midY, 72, 0, TAU);
  g.stroke();
  g.fillStyle = '#fff';
  g.beginPath();
  g.arc(FIELD.midX, FIELD.midY, 4, 0, TAU);
  g.fill();

  // Boxes, spots and arcs at both ends.
  for (const side of [0, 1]) {
    const dir = side === 0 ? 1 : -1;
    const lineX = side === 0 ? FIELD.x : FIELD.right;
    g.strokeRect(
      dir === 1 ? lineX : lineX - 148,
      FIELD.midY - 158, 148, 316);
    g.strokeRect(
      dir === 1 ? lineX : lineX - 58,
      FIELD.midY - 96, 58, 192);
    const spotX = lineX + dir * 100;
    g.beginPath();
    g.arc(spotX, FIELD.midY, 3.6, 0, TAU);
    g.fill();
    g.beginPath();
    if (dir === 1) g.arc(spotX, FIELD.midY, 52, -0.75, 0.75);
    else g.arc(spotX, FIELD.midY, 52, Math.PI - 0.75, Math.PI + 0.75);
    g.stroke();
  }
  const cr = 15;
  const corners = [
    [FIELD.x, FIELD.y, 0], [FIELD.right, FIELD.y, Math.PI / 2],
    [FIELD.right, FIELD.bottom, Math.PI], [FIELD.x, FIELD.bottom, Math.PI * 1.5],
  ];
  for (const [cx, cy, a0] of corners) {
    g.beginPath();
    g.arc(cx, cy, cr, a0, a0 + Math.PI / 2);
    g.stroke();
  }

  drawGoalNet(0, M.ripple[0]);
  drawGoalNet(1, M.ripple[1]);
}

function drawPlayers() {
  for (let i = 0; i < squad.length; i++) {
    const p = squad[i];
    const team = TEAM[p.side];
    const body = p.role === 'GK' ? team.keeper : team.shirt;

    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.beginPath();
    g.ellipse(p.x, p.y + 11, p.r * 0.95, p.r * 0.44, 0, 0, TAU);
    g.fill();

    if (i === M.control && M.screen !== 'menu') {
      g.strokeStyle = '#ffd83d';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(p.x, p.y, p.r + 6, 0, TAU);
      g.stroke();
      g.fillStyle = '#ffd83d';
      g.beginPath();
      g.moveTo(p.x - 6, p.y - p.r - 16);
      g.lineTo(p.x + 6, p.y - p.r - 16);
      g.lineTo(p.x, p.y - p.r - 9);
      g.closePath();
      g.fill();
    }

    // Facing tick.
    const fx = p.x + Math.cos(p.face) * (p.r + 4);
    const fy = p.y + Math.sin(p.face) * (p.r + 4);
    g.fillStyle = i === M.control ? '#ffd83d' : '#eaf3ff';
    g.beginPath();
    g.arc(fx, fy, 3, 0, TAU);
    g.fill();

    // Kit: shirt disc with a darker shorts band across the bottom.
    g.save();
    g.beginPath();
    g.arc(p.x, p.y, p.r, 0, TAU);
    g.clip();
    g.fillStyle = body;
    g.fillRect(p.x - p.r, p.y - p.r, p.r * 2, p.r * 2);
    g.fillStyle = team.dark;
    g.fillRect(p.x - p.r, p.y + p.r * 0.35, p.r * 2, p.r);
    g.restore();
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(p.x, p.y, p.r, 0, TAU);
    g.stroke();

    g.fillStyle = '#0a1220';
    g.font = '800 12px "Trebuchet MS", sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(p.shirt), p.x, p.y - 1);
  }
}

function drawBall() {
  for (let i = 0; i < ball.trail.length; i++) {
    const t = ball.trail[i];
    g.fillStyle = `rgba(255,255,255,${(i / ball.trail.length) * 0.16})`;
    g.beginPath();
    g.arc(t.x, t.y - t.h * 0.45, ball.r * 0.55, 0, TAU);
    g.fill();
  }
  const shrink = clamp(1 - ball.height / 170, 0.45, 1);
  g.fillStyle = 'rgba(0,0,0,0.4)';
  g.beginPath();
  g.ellipse(ball.x, ball.y + 7, ball.r * shrink, ball.r * 0.46 * shrink, 0, 0, TAU);
  g.fill();

  const cy = ball.y - ball.height * 0.45;
  const rr = ball.r * (1 + ball.height / 300);
  g.save();
  g.translate(ball.x, cy);
  g.rotate(ball.rot);
  g.fillStyle = '#ffffff';
  g.strokeStyle = '#14202f';
  g.lineWidth = 1.6;
  g.beginPath();
  g.arc(0, 0, rr, 0, TAU);
  g.fill();
  g.stroke();
  g.fillStyle = '#22314a';
  g.beginPath();
  g.arc(0, 0, rr * 0.32, 0, TAU);
  g.fill();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    g.beginPath();
    g.arc(Math.cos(a) * rr * 0.74, Math.sin(a) * rr * 0.74, rr * 0.19, 0, TAU);
    g.fill();
  }
  g.restore();
}

function drawAim() {
  if (M.screen !== 'play' || !M.charging) return;
  const me = squad[M.control];
  if (hyp(me.x - ball.x, me.y - ball.y) > me.r + ball.r + 30) return;
  const ang = Math.atan2(pointer.y - ball.y, pointer.x - ball.x);
  const len = 42 + M.charge * 96;
  g.save();
  g.strokeStyle = 'rgba(255,216,61,0.9)';
  g.lineWidth = 3;
  g.setLineDash([7, 5]);
  g.beginPath();
  g.moveTo(ball.x, ball.y);
  g.lineTo(ball.x + Math.cos(ang) * len, ball.y + Math.sin(ang) * len);
  g.stroke();
  g.restore();
}

function drawFx() {
  for (const pt of M.dust) {
    g.globalAlpha = clamp(pt.life / pt.ttl, 0, 1);
    g.fillStyle = pt.colour;
    g.beginPath();
    g.arc(pt.x, pt.y, pt.r, 0, TAU);
    g.fill();
  }
  g.globalAlpha = 1;
  for (const cf of M.confetti) {
    g.save();
    g.translate(cf.x, cf.y);
    g.rotate(cf.rot);
    g.fillStyle = cf.colour;
    g.fillRect(-cf.w / 2, -cf.w / 4, cf.w, cf.w / 2);
    g.restore();
  }
}

function render() {
  g.save();
  if (M.shake > 0.4) {
    g.translate((Math.random() - 0.5) * M.shake, (Math.random() - 0.5) * M.shake);
  }
  drawPitch();
  drawAim();
  drawPlayers();
  drawBall();
  drawFx();
  g.restore();
}

// ------------------------------------------------------------------- input --
function toggleMute() {
  SoundKit.muted = !SoundKit.muted;
  ui.btnSound.textContent = SoundKit.muted ? 'SOUND OFF' : 'SOUND ON';
}

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keysDown.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyP') {
    if (M.screen === 'play') pauseGame(true);
    else if (M.screen === 'pause') pauseGame(false);
  } else if (e.code === 'KeyM') {
    toggleMute();
  } else if (e.code === 'KeyE' || e.code === 'KeyK') {
    doPass();
  } else if (e.code === 'Space' && M.screen === 'play') {
    M.charging = true;
  } else if (e.code === 'Enter') {
    if (M.screen === 'menu' || M.screen === 'full') startMatch();
    else if (M.screen === 'pause') pauseGame(false);
  }
});
window.addEventListener('keyup', (e) => {
  keysDown.delete(e.code);
  if (e.code === 'Space') releaseShot(pointer.x, pointer.y);
});

function canvasPoint(evt) {
  const rect = cv.getBoundingClientRect();
  pointer.x = ((evt.clientX - rect.left) / rect.width) * VIEW_W;
  pointer.y = ((evt.clientY - rect.top) / rect.height) * VIEW_H;
}
cv.addEventListener('mousemove', canvasPoint);
cv.addEventListener('mousedown', (e) => {
  canvasPoint(e);
  if (M.screen !== 'play') return;
  if (e.button === 0) {
    pointer.held = true;
    M.charging = true;
  } else if (e.button === 2) {
    doPass();
  }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0 && pointer.held) {
    pointer.held = false;
    releaseShot(pointer.x, pointer.y);
  }
});
cv.addEventListener('contextmenu', (e) => e.preventDefault());

document.querySelectorAll('.dur').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.dur').forEach((b) => b.classList.remove('on'));
    btn.classList.add('on');
    M.clockTotal = Number(btn.dataset.dur) || 90;
    if (M.screen === 'menu') {
      M.clockLeft = M.clockTotal;
      refreshHud();
    }
  });
});
document.getElementById('btn-kickoff').addEventListener('click', startMatch);
document.getElementById('btn-again').addEventListener('click', startMatch);
document.getElementById('btn-restart1').addEventListener('click', startMatch);
document.getElementById('btn-resume').addEventListener('click', () => pauseGame(false));
ui.btnPause.addEventListener('click', () => {
  if (M.screen === 'play') pauseGame(true);
  else if (M.screen === 'pause') pauseGame(false);
});
ui.btnSound.addEventListener('click', toggleMute);

// ------------------------------------------- screenshot / playtest hooks --
// ?shot=play|goal|pause|full arranges a real, deterministic match state so
// the entry screenshots show the game's own screens. window.PB exposes the
// same handles to a headless test driver.
function arrangeShot(kind) {
  if (kind === 'menu') return;
  startMatch();
  if (kind === 'play') {
    M.score = [1, 0];
    M.clockLeft = 67;
    // Striker has just let fly: ball mid-flight toward the CRM goal.
    const striker = squad[4];
    striker.x = FIELD.midX + 60; striker.y = FIELD.midY - 66;
    ball.x = FIELD.midX + 150; ball.y = FIELD.midY - 58;
    ball.vx = 395; ball.vy = -52; ball.vHeight = 120; ball.height = 12;
    for (let i = 0; i < 9; i++) {
      ball.trail.push({ x: ball.x - i * 13, y: ball.y + i * 1.8, h: 12 - i });
    }
    squad[3].x = FIELD.midX - 30; squad[3].y = FIELD.midY + 88;
    squad[8].x = FIELD.midX + 210; squad[8].y = FIELD.midY + 30;
    squad[7].x = FIELD.midX + 260; squad[7].y = FIELD.midY - 130;
    M.lastTouch = 0;
    refreshHud();
  } else if (kind === 'goal') {
    ball.x = FIELD.right + 8;
    ball.y = FIELD.midY - 8;
    celebrateGoal(0);
  } else if (kind === 'pause') {
    M.clockLeft = 41;
    ball.x = FIELD.midX - 120;
    ball.y = FIELD.midY + 60;
    pauseGame(true);
  } else if (kind === 'full') {
    M.score = [2, 1];
    M.clockLeft = 0;
    M.stats.shots = [7, 5];
    M.stats.onTarget = [4, 2];
    M.stats.passes = [23, 18];
    M.stats.possSeconds = [49, 41];
    endMatch();
  }
}
window.PB = { state: M, ball, squad: () => squad, startMatch, arrangeShot };

buildSquads();
refreshHud();
const shotKind = new URLSearchParams(location.search).get('shot');
if (shotKind) arrangeShot(shotKind);

// --------------------------------------------------------------- main loop --
let lastTs = performance.now();
function frame(ts) {
  const dt = Math.min(0.033, (ts - lastTs) / 1000);
  lastTs = ts;
  step(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
})();
