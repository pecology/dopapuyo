import './style.css';
import { registerSW } from 'virtual:pwa-register';
import { CONFIG, configSignature } from './config';
import { sound } from './audio/sound';
import { findFusions } from './core/bonds';
import { advanceClock } from './core/clock';
import { Field, clampPlacement, type Rotation } from './core/field';
import { Game } from './core/game';
import { randomSeed } from './core/tsumo';
import { Keyboard, Pointer, TwoHand, type ControlHandlers } from './input/controls';
import { ButtonPad } from './input/pad';
import { SwipeControl } from './input/swipe';
import {
  clearRecords,
  exportRecords,
  getHistory,
  getTop,
  hasOldRuns,
  importRecords,
  submitRecord,
  type RunRecord,
  type SavedRun,
  type SubmitResult,
} from './records';
import { setGemMarks } from './render/gems';
import { HistoryChart, bestSteps } from './render/history';
import { Renderer, type Cursor, type TurnAnimation } from './render/renderer';
import {
  loadOptions,
  saveOptions,
  type Options,
} from './storage';

// ---------- DOM ----------
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('board');
const ui = {
  time: $('time'),
  score: $('score'),
  target: $('target'),
  bar: $('bar'),
  seed: $('seed'),
  maxchain: $('maxchain'),
  moves: $('moves'),
  keyhelp: $('keyhelp'),
  penalty: $('penalty'),
  undo: $<HTMLButtonElement>('undo'),
  fast: $<HTMLButtonElement>('fast'),
  resultUndo: $<HTMLButtonElement>('result-undo'),
  menu: $('menu'),
  options: $('options'),
  ranking: $('ranking'),
  result: $('result'),
  targets: $('targets'),
  seedRandom: $<HTMLButtonElement>('seed-random'),
  seedFixed: $<HTMLButtonElement>('seed-fixed'),
  seedInput: $<HTMLInputElement>('seed-input'),
  howto: $('howto'),
  rankTabs: $('rank-tabs'),
  rankBody: $('rank-body'),
  rankNote: $('rank-note'),
};

// ---------- 表示用ユーティリティ ----------
export function formatTime(ms: number): string {
  const cs = Math.floor(Math.max(0, ms) / 10);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}
const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
const fmt = (n: number) => n.toLocaleString('en-US');
const targetLabel = (t: number) => (t >= 10_000 ? `${t / 10_000}万` : fmt(t));

// ---------- 状態 ----------
type Mode = 'menu' | 'playing' | 'result';

let options: Options = loadOptions();
let mode: Mode = 'menu';
let target = CONFIG.TARGETS[0];
let seedMode: 'random' | 'fixed' = 'random';
let game: Game | null = null;
let cursor: Cursor = { x: 2, rot: 0 };
let anim: TurnAnimation | null = null;
let firedPops = 0;
let firedLands = 0;
let startAt = 0;
/** この連鎖を早送りしているか（連鎖が終わると元に戻る） */
let fastForward = false;
/** 連鎖でタイムを止めていた時間の合計 */
let frozenMs = 0;
let endAt: number | null = null;
let endHandled = false;
let shownScore = 0;
let revealedScore = 0;
let revealedMaxChain = 0;
/** 1手戻したぶんの合計ペナルティ */
let penaltyMs = 0;
/** タッチ/マウスで「離すとキャンセル」の位置にいる */
let cancelHint = false;
let rankTarget = target;
let rankView: 'list' | 'graph' = 'list';
/** 以前の測り方（連鎖中もタイムが進む）の記録を見ているか */
let rankOld = false;
/** グラフの期間。日数か 'all' */
let chartDays = '30';
let rankRequest = 0;

const renderer = new Renderer(canvas);

// ---------- ゲーム操作 ----------
function canControl(): boolean {
  // 次のフレームを待たずに、連鎖が終わった瞬間から操作できるようにする
  processAnimation(performance.now());
  return mode === 'playing' && !!game && !game.finished && !anim;
}

function startGame(seed: number): void {
  sound.unlock();
  game = new Game(seed, target);
  cursor = { x: 2, rot: 0 };
  anim = null;
  firedPops = 0;
  firedLands = 0;
  fastForward = false;
  frozenMs = 0;
  endAt = null;
  endHandled = false;
  shownScore = 0;
  revealedScore = 0;
  revealedMaxChain = 0;
  penaltyMs = 0;
  cancelHint = false;
  ui.penalty.hidden = true;
  ui.score.style.minWidth = `${fmt(target).length}ch`;
  renderer.clearEffects();
  mode = 'playing';
  showOverlay(null);
  ui.seed.textContent = String(seed);
  ui.target.textContent = fmt(target);
  startAt = performance.now();
}

function canUndo(): boolean {
  if (!game || !game.canUndo() || anim) return false;
  if (mode === 'playing') return true;
  // 窒息した直後（結果画面）からも戻せる
  return mode === 'result' && game.finished === 'dead';
}

function undo(): void {
  if (!game || !canUndo()) return;
  const now = performance.now();
  const prev = game.undo();
  if (!prev) return;
  penaltyMs += CONFIG.UNDO_PENALTY_MS;
  cursor = { x: clampPlacement(prev.x, prev.rot), rot: prev.rot };
  anim = null;
  endAt = null;
  endHandled = false;
  revealedScore = game.score;
  shownScore = game.score;
  revealedMaxChain = game.maxChain;
  renderer.clearEffects();
  renderer.banner(`+${CONFIG.UNDO_PENALTY_MS / 1000}秒`, now, 600);
  ui.penalty.hidden = false;
  ui.penalty.textContent = `ペナルティ +${formatTime(penaltyMs)}`;
  ui.penalty.classList.remove('flash');
  void ui.penalty.offsetWidth;
  ui.penalty.classList.add('flash');
  sound.undo();
  if (mode === 'result') {
    mode = 'playing';
    showOverlay(null);
  }
}

function chosenSeed(): number {
  if (seedMode === 'fixed') {
    const v = Math.floor(Number(ui.seedInput.value));
    if (v >= 1 && v <= CONFIG.SEED_COUNT) return v;
  }
  return randomSeed();
}

function placeAt(x: number, rot: Rotation): void {
  if (!game || !canControl()) return;
  const now = performance.now();
  const before: Field = game.field.clone();
  const turn = game.place(x, rot);

  // アニメーション用に各段階の盤面を作る
  const f = before.clone();
  f.place(turn.pair, x, rot);
  const frames = [f.clone()];
  for (const step of turn.chain.steps) {
    f.removeAndFall(step.cleared);
    frames.push(f.clone());
  }
  anim = { turn, before, frames, clock: { elapsed: 0, at: now, frozen: 0 } };
  fastForward = false;
  firedPops = 0;
  firedLands = 0;
  sound.place();

  const nextRot = options.spawnRot === 'keep' ? rot : 0;
  const nextX = options.spawnCol === 'keep' ? x : 2;
  cursor = { x: clampPlacement(nextX, nextRot), rot: nextRot };
}

const handlers: ControlHandlers = {
  canControl,
  move(dx) {
    const min = cursor.rot === 3 ? 1 : 0;
    const max = cursor.rot === 1 ? 4 : 5;
    const nx = cursor.x + dx;
    if (nx < min || nx > max) return false;
    cursor = { ...cursor, x: nx };
    sound.move();
    return true;
  },
  moveToWall(dx) {
    while (handlers.move(dx));
  },
  rotate(dir) {
    const rot = ((cursor.rot + dir + 4) % 4) as Rotation;
    cursor = { x: clampPlacement(cursor.x, rot), rot };
    sound.rotate();
  },
  setRotation(rot) {
    cursor = { x: clampPlacement(cursor.x, rot), rot };
  },
  place() {
    placeAt(cursor.x, cursor.rot);
  },
  placeAt(col) {
    cursor = { ...cursor, x: col };
    placeAt(col, cursor.rot);
  },
  preview(col, rot, outside) {
    cursor = { x: col, rot };
    cancelHint = outside;
  },
  cancelled() {
    cancelHint = false;
    sound.cancel();
  },
  pointerPlace(col, rot) {
    placeAt(col, rot);
  },
  cursor() {
    return { col: cursor.x, rot: cursor.rot };
  },
  undo,
  retry() {
    if (mode === 'menu' || !game) return;
    startGame(game.seed);
  },
  newSeed() {
    if (mode === 'menu') return;
    startGame(randomSeed());
  },
  menu() {
    // オプション・ランキングはメニューから開くので、閉じてメニューに戻る
    if (!ui.options.hidden || !ui.ranking.hidden) {
      showOverlay('menu');
      return;
    }
    goMenu();
  },
  start() {
    if (isChaining()) startFastForward();
    else if (mode === 'menu' && ui.options.hidden && ui.ranking.hidden) startGame(chosenSeed());
    else if (mode === 'result') startGame(game ? game.seed : chosenSeed());
  },
};

const keyboard = new Keyboard(handlers);
const pointer = new Pointer(
  canvas,
  (x, y) => renderer.columnAt(x, y),
  (x, y) => renderer.isOutside(x, y),
  handlers,
);
const twoHand = new TwoHand(canvas, handlers);
const pad = new ButtonPad($('pad'), handlers);
const swipe = new SwipeControl($('app'), handlers);

function goMenu(): void {
  mode = 'menu';
  game = null;
  anim = null;
  renderer.clearEffects();
  showOverlay('menu');
  applyUpdateIfIdle();
}

/** 連鎖の途中か（この間はタイムが止まり、早送りできる） */
function isChaining(): boolean {
  if (!anim) return false;
  const tl = anim.turn.timeline;
  return tl.steps.length > 0 && anim.clock.elapsed >= tl.placeEnd && anim.clock.elapsed < tl.total;
}

/** 今の連鎖の速さ（倍率） */
function chainRate(): number {
  return options.chainSpeed * (fastForward ? CONFIG.FAST_FORWARD_RATE : 1);
}

function startFastForward(): void {
  if (!anim || !isChaining()) return;
  // ここまでは元の速さで進めてから切り替える
  processAnimation(performance.now());
  fastForward = true;
}

// ---------- 1フレームごとの処理 ----------
function advanceAnimation(now: number): void {
  if (!anim) return;
  const before = anim.clock.frozen;
  advanceClock(anim.clock, anim.turn.timeline, now, chainRate());
  frozenMs += anim.clock.frozen - before;
}

function processAnimation(now: number): void {
  if (!anim || !game) return;
  advanceAnimation(now);
  const e = anim.clock.elapsed;
  const steps = anim.turn.chain.steps;
  const tl = anim.turn.timeline;
  // 着地するたびに、新しくつながった同じ色を結晶にする（0: 設置、i: i連鎖目の落下）
  while (firedLands <= steps.length && e >= (firedLands ? tl.steps[firedLands - 1].fallEnd : tl.placeEnd)) {
    fuse(firedLands, now);
    firedLands++;
  }
  while (firedPops < steps.length && e >= tl.steps[firedPops].popStart) {
    const step = steps[firedPops];
    renderer.onPop(step, now, chainRate());
    sound.pop(step.chain);
    revealedScore += step.score;
    revealedMaxChain = Math.max(revealedMaxChain, step.chain);
    firedPops++;
  }
  if (e >= tl.total) {
    if (anim.turn.chain.allClear) {
      renderer.banner('ALL CLEAR', now);
      sound.allClear();
    }
    revealedScore = game.score;
    if (anim.turn.cleared || anim.turn.dead) endAt = anim.clock.at;
    anim = null;
  }
}

function fuse(land: number, now: number): void {
  if (!anim) return;
  const steps = anim.turn.chain.steps;
  const moves = land ? steps[land - 1].falls : anim.turn.placeMoves;
  if (land) renderer.onLand(moves);
  // このあとすぐ消えるかたまりは、消える演出にまかせる
  const popping = new Set(steps[land]?.cleared.map((c) => `${c.x},${c.y}`));
  const groups = findFusions(anim.frames[land], moves, land === 0).filter(
    ({ cells }) => !popping.has(`${cells[0].x},${cells[0].y}`),
  );
  groups.forEach((group, i) => {
    renderer.onFuse(group, now);
    // 2つ以上のかたまりが同時にできたら「ガキンガキン」と少しずらす。噛み合う瞬間に合わせて鳴らす
    if (i < 3) sound.fuse(group.cells.length, 0.03 + i * 0.07);
  });
}

function processEnd(now: number): void {
  if (!game || endAt === null || endHandled || now < endAt) return;
  endHandled = true;
  const elapsed = endAt - startAt - frozenMs + penaltyMs;
  if (game.finished === 'cleared') {
    sound.clear();
    renderer.banner('CLEAR!', now, 1100);
    const rec: RunRecord = {
      timeMs: Math.round(elapsed),
      seed: game.seed,
      maxChain: game.maxChain,
      moves: game.moves,
      undos: game.undos,
      date: new Date().toISOString(),
      controlScheme: options.controlScheme,
    };
    const g = game;
    // 保存が終わらなくても結果は出す
    const saved = Promise.race([submitRecord(target, rec), wait(3000).then(() => null)]).catch(() => null);
    void Promise.all([saved, wait(750)]).then(([res]) => {
      if (game !== g || !g.finished) return;
      showResult('cleared', elapsed, res);
    });
  } else {
    sound.dead();
    renderer.banner('窒息…', now, 1100);
    const g = game;
    window.setTimeout(() => {
      if (game !== g || !g.finished) return;
      showResult('dead', elapsed, null);
    }, 750);
  }
}

function updateHud(now: number, dt: number): void {
  const chaining = isChaining();
  const until = endAt ?? (chaining && anim ? anim.clock.at : now);
  const elapsed = mode === 'menu' ? 0 : until - startAt - frozenMs + penaltyMs;
  ui.time.textContent = formatTime(game ? elapsed : 0);
  ui.time.classList.toggle('frozen', chaining);
  const real = revealedScore;
  shownScore += (real - shownScore) * Math.min(1, dt / 70);
  if (Math.abs(real - shownScore) < 1) shownScore = real;
  ui.score.textContent = fmt(Math.round(shownScore));
  ui.bar.style.width = `${Math.min(100, (shownScore / target) * 100)}%`;
  ui.maxchain.textContent = `${revealedMaxChain}連鎖`;
  ui.moves.textContent = String(game?.moves ?? 0);

  // 1手戻すボタン（ネクスト列の下に置く）
  const inPlay = mode === 'playing' && !!game;
  ui.undo.hidden = !inPlay;
  if (inPlay) {
    ui.undo.disabled = !canUndo();
    const slot = renderer.sideSlot();
    const h = ui.undo.offsetHeight;
    ui.undo.style.left = `${slot.left}px`;
    ui.undo.style.top = `${slot.bottom - h}px`;
    ui.undo.style.width = `${slot.width}px`;
    // 早送りは「1手戻す」の上に置く。連打の勢いで1手戻してしまわないよう、間を空ける
    ui.fast.hidden = !chaining;
    ui.fast.setAttribute('aria-pressed', String(fastForward));
    ui.fast.style.left = `${slot.left}px`;
    ui.fast.style.width = `${slot.width}px`;
    ui.fast.style.top = `${slot.bottom - h - 24 - ui.fast.offsetHeight}px`;
  } else {
    ui.fast.hidden = true;
  }
  ui.resultUndo.hidden = !(mode === 'result' && game?.finished === 'dead' && game.canUndo());
}

let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(50, now - last);
  last = now;
  keyboard.update(now);
  processAnimation(now);
  processEnd(now);
  updateHud(now, dt);
  renderer.render(
    {
      field: game ? game.field : emptyField,
      anim,
      current: game && !game.finished ? game.current() : null,
      cursor,
      nexts: game ? game.nexts() : [],
      ghost: !!game && !game.finished,
      cancelHint,
    },
    now,
    dt,
  );
  if (pad.enabled) pad.update(game && !game.finished ? game.current() : null, canControl());
  requestAnimationFrame(frame);
}

// メニュー中に盤面に飾りとして並べる宝石
const emptyField = Field.fromRows([
  '......',
  '......',
  '......',
  '......',
  '......',
  '......',
  '......',
  '3.....',
  '20...1',
  '201.31',
  '120331',
  '112002',
]);

// ---------- オーバーレイ ----------
type OverlayName = 'menu' | 'options' | 'ranking' | 'result';
function showOverlay(name: OverlayName | null): void {
  ui.menu.hidden = name !== 'menu';
  ui.options.hidden = name !== 'options';
  ui.ranking.hidden = name !== 'ranking';
  ui.result.hidden = name !== 'result';
  if (name === 'menu') $('start').focus();
}

/** saved は保存した結果。窒息のときと、保存できなかったときは null */
function showResult(kind: 'cleared' | 'dead', elapsed: number, saved: SubmitResult | null): void {
  if (!game) return;
  const rank = saved?.rank;
  const prevBest = saved?.prevBest?.timeMs;
  const prevSeedBest = saved?.prevSeedBest?.timeMs;
  mode = 'result';
  const kindEl = $('result-kind');
  kindEl.textContent = kind === 'cleared' ? (rank === 1 ? 'NEW RECORD' : 'CLEAR') : '窒息';
  kindEl.classList.toggle('dead', kind === 'dead');
  $('result-time').textContent = formatTime(elapsed);
  const delta = $('result-delta');
  delta.className = 'result-delta';
  if (kind === 'cleared' && !saved) {
    delta.textContent = '記録を保存できませんでした';
    delta.classList.add('worse');
  } else if (kind === 'cleared') {
    const parts: string[] = [];
    if (prevBest !== undefined) {
      const d = elapsed - prevBest;
      parts.push(`ベスト ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
      delta.classList.add(d <= 0 ? 'better' : 'worse');
    } else {
      parts.push('初記録');
      delta.classList.add('better');
    }
    if (prevSeedBest !== undefined) {
      const d = elapsed - prevSeedBest;
      parts.push(`このシード ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
    }
    if (rank) parts.push(`${rank}位`);
    delta.textContent = parts.join('　');
  } else {
    delta.textContent = game.canUndo() ? `1手戻すと +${CONFIG.UNDO_PENALTY_MS / 1000}秒で続行できます` : '記録なし';
    delta.classList.add('worse');
  }
  $('result-target').textContent = fmt(target);
  $('result-score').textContent = fmt(game.score);
  $('result-seed').textContent = String(game.seed);
  $('result-chain').textContent = `${game.maxChain}連鎖`;
  $('result-moves').textContent = String(game.moves);
  $('result-undos').textContent = String(game.undos);
  showOverlay('result');
  $('retry').focus();
}

// ---------- メニューの組み立て ----------
function renderTargets(): void {
  ui.targets.replaceChildren(
    ...CONFIG.TARGETS.map((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.textContent = targetLabel(t);
      b.setAttribute('aria-pressed', String(t === target));
      b.addEventListener('click', () => {
        target = t;
        renderTargets();
      });
      return b;
    }),
  );
}

function setSeedMode(m: 'random' | 'fixed'): void {
  seedMode = m;
  ui.seedRandom.setAttribute('aria-pressed', String(m === 'random'));
  ui.seedFixed.setAttribute('aria-pressed', String(m === 'fixed'));
  ui.seedInput.disabled = m === 'random';
  if (m === 'fixed') ui.seedInput.focus();
}

function renderHowto(): void {
  const arrow =
    '<b>キーボード</b>　<kbd>←</kbd><kbd>→</kbd> 移動　<kbd>Z</kbd><kbd>X</kbd> 回転　<kbd>↓</kbd>/<kbd>↑</kbd> 設置';
  const direct =
    '<b>キーボード</b>　<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 子ぷよの向き　<kbd>H</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd><kbd>;</kbd><kbd>\'</kbd> その列に設置';
  const touch = {
    single:
      '<b>タッチ</b>　列をタップで縦置き、フリックで子ぷよの向き。盤面の外まで引っぱるか2本目の指でタップすると取り消し（マウスは右クリック）',
    twohand:
      '<b>タッチ（両手）</b>　左半分を横にスワイプで列、右半分をフリックで子ぷよの向き。右を離すと設置、左を先に離すと取り消し（左は押したままでよい）',
    buttons: '<b>タッチ（ボタン）</b>　盤面の下のボタンで置き方を選び、離すと設置。ボタンの外までずらして離すと取り消し',
    swipe:
      '<b>タッチ（スワイプ）</b>　指を左右に動かして列、上か下にスワイプで設置。画面の左半分をタップで左回転、右半分をタップで右回転（列を決めている指を触れたままでもタップできる）',
  }[options.touchScheme];
  const common = `${touch}<br><b>連鎖中</b>　タイムは止まる。早送りボタンか<kbd>Space</kbd>で早送り<br><kbd>Q</kbd> 1手戻す(+5秒)　<kbd>R</kbd> リトライ　<kbd>N</kbd> 新しいシード　<kbd>Esc</kbd> メニュー`;
  const key = options.controlScheme === 'arrow' ? arrow : direct;
  ui.howto.innerHTML = `${key}<br>${common}`;
  ui.keyhelp.innerHTML = `${key.replace('<b>キーボード</b>　', '')}<br><kbd>Q</kbd>/<kbd>BS</kbd> 1手戻す(+5秒)<br><kbd>R</kbd> リトライ　<kbd>N</kbd> 新シード<br><kbd>Esc</kbd> メニュー`;
}

function applyOptions(): void {
  keyboard.scheme = options.controlScheme;
  pointer.threshold = options.flickThreshold;
  pointer.enabled = options.touchScheme === 'single';
  twoHand.enabled = options.touchScheme === 'twohand';
  twoHand.threshold = options.flickThreshold;
  twoHand.columnStep = options.columnStep;
  pad.enabled = options.touchScheme === 'buttons';
  $('pad').hidden = !pad.enabled;
  swipe.enabled = options.touchScheme === 'swipe';
  swipe.columnStep = options.columnStep;
  document.body.classList.toggle('swipe-mode', swipe.enabled);
  setGemMarks(options.gemMarks);
  pad.refresh();
  sound.setVolume(options.sfxVolume);
  for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    b.setAttribute('aria-pressed', String(b.dataset.value === options.controlScheme));
  }
  for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnCol));
  }
  for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnRot));
  }
  for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    b.setAttribute('aria-pressed', String(b.dataset.value === options.touchScheme));
  }
  markSelected('opt-marks', options.gemMarks ? 'on' : 'off');
  const step = $<HTMLInputElement>('opt-step');
  step.value = String(options.columnStep);
  $('opt-step-out').textContent = `${options.columnStep}px`;
  $('opt-step-group').hidden = options.touchScheme !== 'twohand' && options.touchScheme !== 'swipe';
  const flick = $<HTMLInputElement>('opt-flick');
  flick.value = String(options.flickThreshold);
  $('opt-flick-out').textContent = `${options.flickThreshold}px`;
  const speed = $<HTMLInputElement>('opt-speed');
  speed.value = String(options.chainSpeed);
  $('opt-speed-out').textContent = `${options.chainSpeed}倍`;
  const vol = $<HTMLInputElement>('opt-volume');
  vol.value = String(options.sfxVolume);
  $('opt-volume-out').textContent = `${Math.round(options.sfxVolume * 100)}%`;
  renderHowto();
  saveOptions(options);
}

/** 押したものだけが選ばれた状態になるよう、ボタンの列の表示を合わせる */
function markSelected(id: string, value: string): void {
  for (const b of $(id).querySelectorAll<HTMLButtonElement>('.seg-btn')) {
    b.setAttribute('aria-pressed', String(b.dataset.value === value));
  }
}

const chart = new HistoryChart<SavedRun>($<HTMLCanvasElement>('rank-chart'), (r) => {
  const d = r && new Date(r.date);
  $('chart-detail').textContent =
    r && d
      ? `${formatTime(r.timeMs)}　${d.toLocaleDateString('ja-JP')} ${d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}　シード ${r.seed}　${r.maxChain}連鎖　${r.moves}手　戻し ${r.undos ?? 0}`
      : '点をタップすると、その回の記録が出ます';
});

async function renderRanking(): Promise<void> {
  ui.rankTabs.replaceChildren(
    ...CONFIG.TARGETS.map((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'seg-btn';
      b.textContent = targetLabel(t);
      b.setAttribute('aria-pressed', String(t === rankTarget));
      b.addEventListener('click', () => {
        rankTarget = t;
        void renderRanking();
      });
      return b;
    }),
  );
  ui.rankNote.hidden = configSignature() === 'default';
  markSelected('rank-view', rankView);
  markSelected('rank-rule', rankOld ? 'old' : 'now');
  markSelected('chart-days', chartDays);
  $('rank-list').hidden = rankView !== 'list';
  $('rank-graph').hidden = rankView !== 'graph';

  // 読み込んでいる間に別のタブが選ばれたら、古いほうの結果は捨てる
  const request = ++rankRequest;
  try {
    const [old, runs] = await Promise.all([
      hasOldRuns(),
      rankView === 'list' ? getTop(rankTarget, rankOld, 10) : getHistory(rankTarget, rankOld),
    ]);
    if (request !== rankRequest) return;
    $('rank-rule').hidden = !old;
    if (rankView === 'list') renderRankList(runs);
    else renderRankGraph(runs);
  } catch {
    if (request === rankRequest) rankStatus('記録を読み込めませんでした。プライベートモードでは保存できないことがあります', true);
  }
}

function renderRankGraph(runs: SavedRun[]): void {
  const days = chartDays === 'all' ? null : Number(chartDays);
  chart.set(runs, days);
  const best = bestSteps(runs).at(-1);
  $('chart-summary').textContent = best
    ? `この期間 ${fmt(chart.count)}回　全部で ${fmt(runs.length)}回　自己ベスト ${formatTime(best.timeMs)}`
    : 'まだ記録がありません。クリアすると、ここに点が増えていきます';
  $('chart-body').hidden = !best;
}

function rankStatus(text: string, bad = false): void {
  const el = $('rank-status');
  el.textContent = text;
  el.classList.toggle('bad', bad);
}

function renderRankList(list: SavedRun[]): void {
  if (list.length === 0) {
    ui.rankBody.innerHTML = '<tr><td class="empty" colspan="7">まだ記録がありません。最初の1本を走ろう。</td></tr>';
    return;
  }
  ui.rankBody.replaceChildren(
    ...list.map((r, i) => {
      const tr = document.createElement('tr');
      if (i === 0) tr.className = 'top';
      const d = new Date(r.date);
      const cells = [
        String(i + 1),
        formatTime(r.timeMs),
        String(r.seed),
        `${r.maxChain}`,
        String(r.moves),
        String(r.undos ?? 0),
        `${d.getMonth() + 1}/${d.getDate()}`,
      ];
      for (const c of cells) {
        const td = document.createElement('td');
        td.textContent = c;
        tr.append(td);
      }
      return tr;
    }),
  );
}

// ---------- イベント ----------
ui.seedRandom.addEventListener('click', () => setSeedMode('random'));
ui.seedFixed.addEventListener('click', () => setSeedMode('fixed'));
$('start').addEventListener('click', () => startGame(chosenSeed()));
$('open-options').addEventListener('click', () => showOverlay('options'));
$('close-options').addEventListener('click', () => showOverlay('menu'));
$('open-ranking').addEventListener('click', () => {
  rankTarget = target;
  rankStatus('');
  void renderRanking();
  showOverlay('ranking');
});
$('close-ranking').addEventListener('click', () => showOverlay('menu'));
$('ranking').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn[data-value]');
  if (!b) return;
  const value = b.dataset.value!;
  if (b.parentElement!.id === 'rank-view') rankView = value as typeof rankView;
  if (b.parentElement!.id === 'rank-rule') rankOld = value === 'old';
  if (b.parentElement!.id === 'chart-days') chartDays = value;
  void renderRanking();
});
$('export-records').addEventListener('click', async () => {
  try {
    const { text, count } = await exportRecords();
    if (!count) return rankStatus('書き出す記録がありません');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = `dopapuyo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    rankStatus(`${fmt(count)}件の記録を書き出しました`);
  } catch {
    rankStatus('書き出せませんでした', true);
  }
});
const importFile = $<HTMLInputElement>('import-file');
$('import-records').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0];
  importFile.value = ''; // 同じファイルをもう一度選べるように
  if (!file) return;
  try {
    const added = await importRecords(await file.text());
    rankStatus(added ? `${fmt(added)}件の記録を読み込みました` : '新しい記録はありませんでした');
    await renderRanking();
  } catch (e) {
    rankStatus(e instanceof Error && e.message ? e.message : '読み込めませんでした', true);
  }
});
$('retry').addEventListener('click', () => handlers.retry());
$('new-seed').addEventListener('click', () => handlers.newSeed());
$('to-menu').addEventListener('click', goMenu);
ui.undo.addEventListener('click', undo);
// 押した瞬間に効かせる
ui.fast.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  startFastForward();
});
ui.resultUndo.addEventListener('click', undo);

for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
  b.addEventListener('click', () => {
    options = { ...options, controlScheme: b.dataset.value as Options['controlScheme'] };
    applyOptions();
  });
}
for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
  b.addEventListener('click', () => {
    options = { ...options, spawnCol: b.dataset.value as Options['spawnCol'] };
    applyOptions();
  });
}
for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
  b.addEventListener('click', () => {
    options = { ...options, spawnRot: b.dataset.value as Options['spawnRot'] };
    applyOptions();
  });
}
for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
  b.addEventListener('click', () => {
    options = { ...options, touchScheme: b.dataset.value as Options['touchScheme'] };
    applyOptions();
  });
}
$('opt-marks').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn');
  if (!b) return;
  options = { ...options, gemMarks: b.dataset.value === 'on' };
  applyOptions();
});
$<HTMLInputElement>('opt-step').addEventListener('input', (e) => {
  options = { ...options, columnStep: Number((e.target as HTMLInputElement).value) };
  applyOptions();
});
$<HTMLInputElement>('opt-flick').addEventListener('input', (e) => {
  options = { ...options, flickThreshold: Number((e.target as HTMLInputElement).value) };
  applyOptions();
});
$<HTMLInputElement>('opt-speed').addEventListener('input', (e) => {
  options = { ...options, chainSpeed: Number((e.target as HTMLInputElement).value) };
  applyOptions();
});
$<HTMLInputElement>('opt-volume').addEventListener('input', (e) => {
  options = { ...options, sfxVolume: Number((e.target as HTMLInputElement).value) };
  applyOptions();
  sound.unlock();
  sound.pop(3);
});
const clearBtn = $<HTMLButtonElement>('clear-records');
clearBtn.addEventListener('click', async () => {
  if (clearBtn.dataset.armed === 'true') {
    clearBtn.dataset.armed = 'false';
    clearBtn.textContent = await clearRecords().then(
      () => '削除しました',
      () => '削除できませんでした',
    );
    return;
  }
  clearBtn.dataset.armed = 'true';
  clearBtn.textContent = 'もう一度押すと削除';
  window.setTimeout(() => {
    if (clearBtn.dataset.armed !== 'true') return;
    clearBtn.dataset.armed = 'false';
    clearBtn.textContent = '記録をすべて削除';
  }, 3000);
});

new ResizeObserver(() => renderer.resize()).observe($('stage'));

// ---------- オフライン対応（PWA） ----------
// 新しい版が届いても、遊んでいる途中では切り替えない。メニュー画面に戻ったときに再読み込みして切り替える
let updateReady = false;
const updateSW = registerSW({
  onNeedRefresh() {
    updateReady = true;
    applyUpdateIfIdle();
  },
});

function applyUpdateIfIdle(): void {
  if (updateReady && mode === 'menu') void updateSW(true);
}

// ---------- 起動 ----------
renderTargets();
applyOptions();
showOverlay('menu');
requestAnimationFrame(frame);
