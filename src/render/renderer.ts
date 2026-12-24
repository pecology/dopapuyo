import { COLS, CONFIG, DEATH_COL, VISIBLE_ROWS } from '../config';
import { LINK_DOWN, LINK_LEFT, LINK_RIGHT, LINK_UP, linkMask, type Bond, type FusedGroup } from '../core/bonds';
import type { ChainStep } from '../core/chain';
import type { TurnClock } from '../core/clock';
import { CHILD_DX, Field, clampPlacement, type Move, type Rotation } from '../core/field';
import type { TurnResult } from '../core/game';
import type { Pair } from '../core/tsumo';
import {
  CRYSTAL_SCALE,
  CRYSTAL_VARIANTS,
  clearGemCache,
  crystalSprite,
  drawSparkle,
  gemSprite,
  gemStyle,
} from './gems';
import { centroid, shatter, type Point } from './shapes';

export interface TurnAnimation {
  turn: TurnResult;
  /** 設置前の盤面 */
  before: Field;
  /** frames[0]: 設置直後 / frames[i]: i連鎖目の消去・落下後 */
  frames: Field[];
  clock: TurnClock;
}

export interface Cursor {
  x: number;
  rot: Rotation;
}

export interface RenderState {
  field: Field;
  anim: TurnAnimation | null;
  current: Pair | null;
  cursor: Cursor;
  nexts: Pair[];
  /** 置き先プレビューを出すか */
  ghost: boolean;
  /** 指が盤面の外にあり、離すとキャンセルになる */
  cancelHint: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  size: number;
  color: string;
  kind: 'shard' | 'spark' | 'glass';
  rot: number;
  vr: number;
  /** ガラスの破片の形（重心が原点、px） */
  shape?: Point[];
  /** ガラスの破片が裏返りながら回る角度と速さ */
  tumble?: number;
  vt?: number;
}

interface Popup {
  x: number;
  y: number;
  chain: number;
  score: number;
  born: number;
  allClearBonus: boolean;
}

/** 噛み合う瞬間の演出。born は噛み合い始めた時刻 */
interface Fusion {
  group: FusedGroup;
  born: number;
  /** 継ぎ目ごとに噴き出す結晶の針。角度・長さ（マス単位）・太さは毎回ばらばら */
  needles: { angle: number; length: number; width: number }[][];
}

/** 離れた位置から噛み合うまでの時間 */
const FUSE_SNAP_MS = 50;
/** 噛み合った後の光と針が消えるまでの時間 */
const FUSE_GLOW_MS = 300;
/** 針が伸びきるまでの時間 */
const NEEDLE_MS = 45;
/** 消えるとき、ひびが走ってから砕けるまで（消去演出の時間に対する割合） */
const CRACK = 0.35;
/** 破片の数の上限。大連鎖でも重くならないよう、古いものから消す */
const MAX_PARTICLES = 500;
/** 光が塊の中を1マス伝わる時間 */
const FUSE_WAVE_MS = 35;

/** 盤面の上の操作ペア表示エリア（軸ぷよは常に中段） */
const SPAWN_ROWS = 3;
const NEXT_W = 1.7;
const GAP = 0.4;
const PAD = 0.3;

const key = (x: number, y: number) => y * COLS + x;

export class Renderer {
  private g: CanvasRenderingContext2D;
  private dpr = 1;
  private w = 0;
  private h = 0;
  /** 1マスの大きさ（CSS px） */
  s = 32;
  private fx = 0;
  private fy = 0;
  private nx = 0;
  private particles: Particle[] = [];
  private popups: Popup[] = [];
  private fusions: Fusion[] = [];
  /** マスごとの結晶の形。固まるたびに乱数で選び直す */
  private variants = new Map<number, number>();
  /** 消えているマスのひびの入り方。砕けた破片と同じ形 */
  private cracks = new Map<number, Point[][]>();
  /** 全マスを描いた後に重ねる絵 */
  private later: (() => void)[] = [];
  private shakeUntil = 0;
  private shakeAmp = 0;
  private flashUntil = 0;
  private flashStart = 0;
  private bannerText = '';
  private bannerUntil = 0;
  private bannerStart = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
    this.resize();
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = rect.width;
    this.h = rect.height;
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    const unitsW = COLS + GAP + NEXT_W + PAD * 2;
    const unitsH = VISIBLE_ROWS + SPAWN_ROWS + PAD * 2;
    this.s = Math.max(8, Math.floor(Math.min(this.w / unitsW, this.h / unitsH)));
    const contentW = this.s * (COLS + GAP + NEXT_W);
    const contentH = this.s * (VISIBLE_ROWS + SPAWN_ROWS);
    this.fx = Math.round((this.w - contentW) / 2);
    this.fy = Math.round((this.h - contentH) / 2 + this.s * SPAWN_ROWS);
    this.nx = this.fx + this.s * (COLS + GAP);
    clearGemCache();
  }

  /** ネクスト列の下端あたり（CSS px、canvas 基準）。1手戻すボタンの配置に使う */
  sideSlot(): { left: number; bottom: number; width: number } {
    return { left: this.nx, bottom: this.fy + this.s * VISIBLE_ROWS, width: this.s * NEXT_W };
  }

  /** 盤面から十分離れた位置か（ここで離すとキャンセル）。上方向は子ぷよの向き操作に使うので含めない */
  isOutside(clientX: number, clientY: number): boolean {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const s = this.s;
    return x < this.fx - s || x > this.fx + s * (COLS + 1) || y > this.fy + s * (VISIBLE_ROWS + 0.5);
  }

  /** 画面座標から列（0〜5）を求める。盤面の外なら null */
  columnAt(clientX: number, clientY: number): number | null {
    const rect = this.canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (y < this.fy - this.s * SPAWN_ROWS - this.s || y > this.fy + this.s * VISIBLE_ROWS + this.s) return null;
    if (x < this.fx - this.s * 0.6 || x > this.fx + this.s * (COLS + 0.2)) return null;
    return Math.min(COLS - 1, Math.max(0, Math.floor((x - this.fx) / this.s)));
  }

  private cellX(x: number): number {
    return this.fx + x * this.s;
  }
  private cellY(y: number): number {
    return this.fy + (VISIBLE_ROWS - 1 - y) * this.s;
  }

  // ---------- エフェクトのきっかけ（アプリから呼ぶ） ----------

  /** rate は連鎖の速さ。砕ける瞬間を、消える演出に合わせるのに使う */
  onPop(step: ChainStep, now: number, rate = 1): void {
    const wait = (CONFIG.CHAIN_POP_MS * CRACK) / rate / 1000;
    this.cracks.clear();
    const s = this.s;
    let sx = 0;
    let sy = 0;
    step.cleared.forEach((c, i) => {
      const px = this.cellX(c.x) + s / 2;
      const py = this.cellY(c.y) + s / 2;
      sx += px;
      sy += py;
      const st = gemStyle(step.clearedColors[i]);
      const pieces = shatter(Math.random);
      this.cracks.set(key(c.x, c.y), pieces);
      const power = 1 + Math.min(step.chain, 12) * 0.06;
      for (const piece of pieces) {
        const [mx, my] = centroid(piece);
        // 割れた所から外へ。外側の破片ほど勢いよく飛ぶ
        const a = Math.atan2(my, mx) + (Math.random() - 0.5) * 0.7;
        const v = s * (2 + Math.hypot(mx, my) * 11 + Math.random() * 3) * power;
        this.particles.push({
          x: px + mx * s,
          y: py + my * s,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - s * 2.4,
          life: -wait,
          maxLife: 0.45 + Math.random() * 0.4,
          size: 0,
          color: [st.light, st.mid, st.mid, st.dark][Math.floor(Math.random() * 4)],
          kind: 'glass',
          rot: 0,
          vr: (Math.random() - 0.5) * 16,
          shape: piece.map(([x, y]): Point => [(x - mx) * s, (y - my) * s]),
          tumble: 0,
          vt: 6 + Math.random() * 16,
        });
      }
      // 細かいガラスの粉
      const shards = 4 + Math.min(step.chain, 8);
      for (let k = 0; k < shards; k++) {
        const a = Math.random() * Math.PI * 2;
        const v = (2 + Math.random() * 6) * s * power;
        this.particles.push({
          x: px,
          y: py,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v - s * 1.2,
          life: -wait,
          maxLife: 0.25 + Math.random() * 0.35,
          size: s * (0.03 + Math.random() * 0.05),
          color: Math.random() < 0.5 ? '#ffffff' : st.light,
          kind: 'shard',
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 20,
        });
      }
      for (let k = 0; k < 2; k++) {
        this.particles.push({
          x: px + (Math.random() - 0.5) * s,
          y: py + (Math.random() - 0.5) * s,
          vx: (Math.random() - 0.5) * s,
          vy: -s * (0.5 + Math.random()),
          life: 0,
          maxLife: 0.5 + Math.random() * 0.3,
          size: s * (0.15 + Math.random() * 0.12),
          color: '#fff',
          kind: 'spark',
          rot: 0,
          vr: 0,
        });
      }
    });
    this.particles.splice(0, this.particles.length - MAX_PARTICLES);
    const n = step.cleared.length;
    this.popups.push({ x: sx / n, y: sy / n, chain: step.chain, score: step.score, born: now, allClearBonus: step.allClearBonusApplied });
    // 揺れは控えめに: 連鎖数に比例して少しずつ強くし、上限を低めに抑える
    this.shakeAmp = Math.min(s * 0.16, s * (0.015 + 0.008 * step.chain));
    this.shakeUntil = now + 90 + Math.min(step.chain, 10) * 12;
    if (step.chain >= 7) {
      this.flashStart = now;
      this.flashUntil = now + 90 + step.chain * 8;
    }
  }

  /** 同じ色がつながって結晶になった。塊が大きいほど派手に */
  onFuse(group: FusedGroup, now: number): void {
    const s = this.s;
    const power = Math.min(1, (group.cells.length - 1) / 4);
    // かたまりごと結晶し直す
    for (const c of group.cells) this.variants.set(key(c.x, c.y), Math.floor(Math.random() * CRYSTAL_VARIANTS));
    const needles = group.bonds.map((b) => {
      const along = b.x === b.px ? 0 : Math.PI / 2;
      return Array.from({ length: 9 + Math.round(power * 5) }, (_, i) => {
        // 最初の2本は継ぎ目に沿ってまっすぐ長く、残りは継ぎ目の向きに寄せてばらばらに
        const main = i < 2;
        const spread = main ? 0.12 : 1.9;
        return {
          angle: along + (i % 2) * Math.PI + (Math.random() - 0.5) * spread,
          length: main ? 1.15 + Math.random() * 0.35 + power * 0.6 : 0.4 + Math.random() * (0.55 + power * 0.5),
          width: main ? 0.05 : 0.02 + Math.random() * 0.03,
        };
      });
    });
    this.fusions.push({ group, born: now, needles });
    const st = gemStyle(group.color);
    for (const b of group.bonds) {
      const { x, y } = this.seamCenter(b);
      // 継ぎ目に沿って破片が飛ぶ
      const along = b.x === b.px ? 0 : Math.PI / 2;
      const count = 5 + Math.round(power * 5);
      for (let i = 0; i < count; i++) {
        const a = along + (i % 2) * Math.PI + (Math.random() - 0.5) * 0.9;
        const v = s * (2.2 + Math.random() * 3) * (0.8 + power * 0.5);
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * v,
          vy: Math.sin(a) * v,
          // life が負の間は、噛み合うまで待っている
          life: -FUSE_SNAP_MS / 1000,
          maxLife: 0.18 + Math.random() * 0.16,
          size: s * (0.05 + Math.random() * 0.07),
          color: i % 3 === 0 ? '#ffffff' : st.light,
          kind: 'shard',
          rot: Math.random() * Math.PI,
          vr: (Math.random() - 0.5) * 24,
        });
      }
    }
    // 連鎖の揺れより強くはしない
    if (now >= this.shakeUntil) {
      this.shakeAmp = s * (0.02 + 0.025 * power);
      this.shakeUntil = now + FUSE_SNAP_MS + 50;
    }
  }

  private seamCenter(b: Bond): { x: number; y: number } {
    return {
      x: (this.cellX(b.x) + this.cellX(b.px)) / 2 + this.s / 2,
      y: (this.cellY(b.y) + this.cellY(b.py)) / 2 + this.s / 2,
    };
  }

  banner(text: string, now: number, ms = 900): void {
    this.bannerText = text;
    this.bannerStart = now;
    this.bannerUntil = now + ms;
  }

  clearEffects(): void {
    this.particles = [];
    this.popups = [];
    this.fusions = [];
    this.cracks.clear();
    this.shakeUntil = 0;
    this.flashUntil = 0;
    this.bannerUntil = 0;
  }

  // ---------- 描画 ----------

  render(st: RenderState, now: number, dt: number): void {
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    this.fusions = this.fusions.filter((f) => now - f.born < FUSE_SNAP_MS + FUSE_GLOW_MS + 12 * FUSE_WAVE_MS);

    let ox = 0;
    let oy = 0;
    if (now < this.shakeUntil) {
      const k = (this.shakeUntil - now) / 250;
      ox = (Math.random() - 0.5) * this.shakeAmp * Math.min(1, k) * 2;
      oy = (Math.random() - 0.5) * this.shakeAmp * Math.min(1, k) * 2;
    }
    g.save();
    g.translate(ox, oy);

    this.drawWell(now);

    // 盤面
    g.save();
    g.beginPath();
    // 上は落ちてくるぷよを隠すため盤面どおり。横と下は、結晶の角や針が枠から飛び出せるよう広げる
    const out = this.s;
    g.rect(this.fx - out, this.fy, this.s * COLS + out * 2, this.s * VISIBLE_ROWS + out);
    g.clip();
    if (st.anim) this.drawAnimation(st.anim, now);
    else this.drawStatic(st.field, now);
    if (!st.anim && st.ghost && st.current && !st.cancelHint) this.drawGhost(st.field, st.current, st.cursor);
    g.restore();

    // 操作中のペア
    if (!st.anim && st.current) this.drawCurrent(st.current, st.cursor, now);
    if (st.cancelHint) this.drawCancelHint();
    this.drawNext(st.nexts);

    this.updateParticles(dt);
    this.drawParticles();
    this.drawPopups(now);
    g.restore();

    if (now < this.flashUntil) {
      const p = (now - this.flashStart) / (this.flashUntil - this.flashStart);
      g.fillStyle = `rgba(255,255,255,${0.22 * (1 - p)})`;
      g.fillRect(0, 0, this.w, this.h);
    }
    this.drawBanner(now);
  }

  private drawWell(now: number): void {
    const g = this.g;
    const s = this.s;
    const x = this.fx;
    const y = this.fy;
    const w = s * COLS;
    const h = s * VISIBLE_ROWS;

    // 宝石箱のベルベット
    const bg = g.createLinearGradient(0, y, 0, y + h);
    bg.addColorStop(0, '#1a1830');
    bg.addColorStop(1, '#100f1f');
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);
    // 列のうっすらした区切り
    g.strokeStyle = 'rgba(180,170,230,0.05)';
    g.lineWidth = 1;
    for (let c = 1; c < COLS; c++) {
      g.beginPath();
      g.moveTo(x + c * s + 0.5, y);
      g.lineTo(x + c * s + 0.5, y + h);
      g.stroke();
    }
    // 窒息点のマーク
    const dx = this.cellX(DEATH_COL) + s / 2;
    const dy = this.cellY(VISIBLE_ROWS - 1) + s / 2;
    const r = s * 0.18;
    g.strokeStyle = `rgba(255,110,140,${0.35 + 0.1 * Math.sin(now / 400)})`;
    g.lineWidth = Math.max(1.5, s * 0.05);
    g.beginPath();
    g.moveTo(dx - r, dy - r);
    g.lineTo(dx + r, dy + r);
    g.moveTo(dx + r, dy - r);
    g.lineTo(dx - r, dy + r);
    g.stroke();
    // 枠
    g.strokeStyle = 'rgba(214,190,140,0.55)';
    g.lineWidth = 1.5;
    g.strokeRect(x - 1, y - 1, w + 2, h + 2);
    // 出現エリアの床線
    g.strokeStyle = 'rgba(214,190,140,0.18)';
    g.setLineDash([3, 5]);
    g.beginPath();
    g.moveTo(x, y - 0.5);
    g.lineTo(x + w, y - 0.5);
    g.stroke();
    g.setLineDash([]);
  }

  private drawGem(color: number, px: number, py: number, scale = 1, alpha = 1, mask = 0, variant = 0): void {
    const s = this.s;
    const size = Math.round(s * this.dpr);
    const g = this.g;
    if (alpha !== 1) g.globalAlpha = alpha;
    // つながっていなければ丸い宝石、つながっていればマスからはみ出す結晶
    const sprite = mask ? crystalSprite(color, mask, variant, size) : gemSprite(color, size);
    const d = s * scale * (mask ? CRYSTAL_SCALE : 1);
    g.drawImage(sprite, px + (s - d) / 2, py + (s - d) / 2, d, d);
    if (alpha !== 1) g.globalAlpha = 1;
  }

  private drawStatic(field: Field, now: number, skip = new Set<number>(), popping?: Map<number, number>): void {
    const skipped = (x: number, y: number) => skip.has(key(x, y));
    // 噛み合う直前のマス: まだつながっていない向きと、相手から離れているずれ
    const opening = new Map<number, { mask: number; dx: number; dy: number }>();
    for (const f of this.fusions) {
      const t = (now - f.born) / FUSE_SNAP_MS;
      if (t >= 1) continue;
      const gap = this.s * 0.18 * (1 - t * t * t * t);
      for (const b of f.group.bonds) {
        const dx = b.px - b.x;
        const dy = b.py - b.y;
        const [mine, theirs] =
          dx > 0
            ? [LINK_RIGHT, LINK_LEFT]
            : dx < 0
              ? [LINK_LEFT, LINK_RIGHT]
              : dy < 0
                ? [LINK_DOWN, LINK_UP]
                : [LINK_UP, LINK_DOWN];
        const o = opening.get(key(b.x, b.y)) ?? { mask: 0, dx: 0, dy: 0 };
        opening.set(key(b.x, b.y), { mask: o.mask | mine, dx: o.dx - dx * gap, dy: o.dy + dy * gap });
        const p = opening.get(key(b.px, b.py)) ?? { mask: 0, dx: 0, dy: 0 };
        opening.set(key(b.px, b.py), { ...p, mask: p.mask | theirs });
      }
    }

    for (let x = 0; x < COLS; x++) {
      const h = Math.min(field.height(x), VISIBLE_ROWS);
      for (let y = 0; y < h; y++) {
        const k = key(x, y);
        if (skip.has(k)) continue;
        const c = field.get(x, y)!;
        const o = popping ? undefined : opening.get(k);
        const px = this.cellX(x) + (o?.dx ?? 0);
        const py = this.cellY(y) + (o?.dy ?? 0);
        const mask = linkMask(field, x, y, skipped) & ~(o?.mask ?? 0);
        const p = popping?.get(k);
        if (p !== undefined) {
          this.drawPopping(c, px, py, p, mask, k);
          continue;
        }
        this.drawGem(c, px, py, 1, 1, mask, this.variant(k));
        if (mask & LINK_RIGHT && mask & LINK_UP) this.drawCore(field, x, y, c, skipped);
        // ときどき走るきらめき
        const phase = ((x * 7.13 + y * 3.71 + c * 1.9) % 4.7) * 1000;
        const t = (now + phase) % 4200;
        if (t < 260) {
          const a = Math.sin((t / 260) * Math.PI);
          drawSparkle(this.g, px + this.s * 0.3, py + this.s * 0.28, this.s * 0.22, a * 0.9);
        }
      }
    }
    this.drawFusions(field, now, skipped, popping);
  }

  private variant(k: number): number {
    return this.variants.get(k) ?? k % CRYSTAL_VARIANTS;
  }

  /** 2×2 で固まったとき、4マスの真ん中にできるすき間を小さな結晶で埋める */
  private drawCore(field: Field, x: number, y: number, c: number, skipped: (x: number, y: number) => boolean): void {
    if (!(linkMask(field, x + 1, y, skipped) & LINK_UP) || !(linkMask(field, x, y + 1, skipped) & LINK_RIGHT)) return;
    const g = this.g;
    const cx = this.cellX(x + 1);
    const cy = this.cellY(y);
    const r = this.s * 0.16;
    this.later.push(() => {
      g.fillStyle = gemStyle(c).light;
      g.beginPath();
      g.moveTo(cx, cy - r);
      g.lineTo(cx + r, cy);
      g.lineTo(cx, cy + r);
      g.lineTo(cx - r, cy);
      g.closePath();
      g.fill();
    });
  }

  /** 噛み合った後の光: 塊の中を伝わる輝き、継ぎ目の閃光、結晶の針 */
  private drawFusions(
    field: Field,
    now: number,
    skipped: (x: number, y: number) => boolean,
    popping?: Map<number, number>,
  ): void {
    // 隣のマスを描き終えてからでないと隠れるもの
    for (const draw of this.later) draw();
    this.later = [];

    const g = this.g;
    const s = this.s;
    const gone = (x: number, y: number, c: number) =>
      skipped(x, y) || popping?.has(key(x, y)) || y >= field.height(x) || field.get(x, y) !== c;
    g.save();
    g.globalCompositeOperation = 'lighter';
    for (const f of this.fusions) {
      const { color, cells, bonds } = f.group;
      const power = Math.min(1, (cells.length - 1) / 4);
      const e = now - f.born - FUSE_SNAP_MS;
      if (e < 0) continue;
      for (const c of cells) {
        const t = (e - c.dist * FUSE_WAVE_MS) / FUSE_GLOW_MS;
        if (t < 0 || t >= 1 || gone(c.x, c.y, color)) continue;
        const a = (1 - t) * (1 - t);
        const mask = linkMask(field, c.x, c.y, skipped);
        // 同じ絵を加算で重ねて、結晶そのものを内側から光らせる
        const v = this.variant(key(c.x, c.y));
        this.drawGem(color, this.cellX(c.x), this.cellY(c.y), 1, a, mask, v);
        this.drawGem(color, this.cellX(c.x), this.cellY(c.y), 1, a * (0.5 + 0.5 * power), mask, v);
      }
      const t = e / FUSE_GLOW_MS;
      if (t >= 1) continue;
      const grow = Math.min(1, e / NEEDLE_MS);
      bonds.forEach((b, i) => {
        if (gone(b.x, b.y, color) || gone(b.px, b.py, color)) return;
        const { x, y } = this.seamCenter(b);
        g.globalAlpha = Math.pow(1 - t, 1.5);
        f.needles[i].forEach((n, k) => {
          g.fillStyle = k < 4 ? '#ffffff' : gemStyle(color).light;
          this.needle(x, y, n.angle, s * n.length * grow, s * n.width);
        });
      });
    }
    g.restore();
  }

  /** 根元のすぐ先が一番太く、そこから長く細くとがる結晶の針 */
  private needle(x: number, y: number, angle: number, length: number, width: number): void {
    const g = this.g;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const k = length * 0.1;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + cos * k - sin * width, y + sin * k + cos * width);
    g.lineTo(x + cos * length, y + sin * length);
    g.lineTo(x + cos * k + sin * width, y + sin * k - cos * width);
    g.closePath();
    g.fill();
  }

  /** 消えるぷよ。白いひびが一気に走り、次の瞬間には砕けてなくなる（破片は onPop が飛ばす） */
  private drawPopping(color: number, px: number, py: number, p: number, mask: number, k: number): void {
    const g = this.g;
    const s = this.s;
    const cx = px + s / 2;
    const cy = py + s / 2;
    if (p >= CRACK) {
      // 砕けた瞬間の閃光
      const t = (p - CRACK) / (1 - CRACK);
      g.save();
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = (1 - t) * (1 - t) * 0.7;
      const flash = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.75);
      flash.addColorStop(0, '#ffffff');
      flash.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = flash;
      g.fillRect(px - s * 0.25, py - s * 0.25, s * 1.5, s * 1.5);
      g.restore();
      return;
    }
    const t = p / CRACK;
    this.drawGem(color, px, py, 1, 1, mask, this.variant(k));
    g.save();
    g.translate(cx, cy);
    g.scale(s, s);
    g.strokeStyle = '#ffffff';
    g.globalAlpha = 0.5 + 0.5 * t;
    g.lineWidth = 0.035;
    g.lineJoin = 'miter';
    g.beginPath();
    for (const piece of this.cracks.get(k) ?? []) {
      // ひびは割れた点から外へ伸びていく。縁はなぞらず、割れ目だけを描く
      const crack = piece.length === 3 ? piece : piece.slice(0, 2);
      crack.forEach(([x, y], i) => (i ? g.lineTo(x * t, y * t) : g.moveTo(x * t, y * t)));
    }
    g.stroke();
    g.restore();
  }

  private drawMovers(moves: Move[], elapsed: number, msPerRow: number): void {
    for (const m of moves) {
      if (m.vanished) continue;
      const fallen = msPerRow > 0 ? elapsed / msPerRow : Infinity;
      const y = Math.max(m.toY, m.fromY - fallen);
      this.drawGem(m.color, this.cellX(m.x), this.fy + (VISIBLE_ROWS - 1 - y) * this.s);
    }
  }

  private drawAnimation(anim: TurnAnimation, now: number): void {
    const e = anim.clock.elapsed;
    const tl = anim.turn.timeline;
    if (e < tl.placeEnd) {
      this.drawStatic(anim.before, now);
      this.g.save();
      this.drawMovers(anim.turn.placeMoves, e, CONFIG.PLACE_FALL_MS_PER_ROW);
      this.g.restore();
      return;
    }
    const steps = anim.turn.chain.steps;
    for (let i = 0; i < steps.length; i++) {
      const t = tl.steps[i];
      const frame = anim.frames[i];
      if (e < t.popStart) {
        this.drawStatic(frame, now);
        return;
      }
      if (e < t.fallStart) {
        const p = CONFIG.CHAIN_POP_MS > 0 ? (e - t.popStart) / CONFIG.CHAIN_POP_MS : 1;
        const popping = new Map(steps[i].cleared.map((c) => [key(c.x, c.y), p] as [number, number]));
        this.drawStatic(frame, now, new Set(), popping);
        return;
      }
      if (e < t.fallEnd) {
        const skip = new Set(steps[i].cleared.map((c) => key(c.x, c.y)));
        for (const m of steps[i].falls) skip.add(key(m.x, m.fromY));
        this.drawStatic(frame, now, skip);
        this.drawMovers(steps[i].falls, e - t.fallStart, CONFIG.CHAIN_FALL_MS_PER_ROW);
        return;
      }
    }
    this.drawStatic(anim.frames[anim.frames.length - 1], now);
  }

  private pairCells(cursor: Cursor): { ax: number; cx: number } {
    const ax = clampPlacement(cursor.x, cursor.rot);
    return { ax, cx: ax + CHILD_DX[cursor.rot] };
  }

  private drawGhost(field: Field, pair: Pair, cursor: Cursor): void {
    const probe = field.clone();
    const moves = probe.place(pair, cursor.x, cursor.rot);
    for (const m of moves) {
      if (m.vanished || m.toY >= VISIBLE_ROWS) continue;
      const px = this.cellX(m.x);
      const py = this.cellY(m.toY);
      this.drawGem(m.color, px, py, 0.9, 0.32);
      this.g.strokeStyle = 'rgba(255,255,255,0.35)';
      this.g.lineWidth = 1;
      this.g.beginPath();
      this.g.arc(px + this.s / 2, py + this.s / 2, this.s * 0.44, 0, Math.PI * 2);
      this.g.stroke();
    }
  }

  private drawCurrent(pair: Pair, cursor: Cursor, now: number): void {
    const s = this.s;
    const { ax, cx } = this.pairCells(cursor);
    // 軸ぷよは常に中段に固定し、子ぷよだけを向きに応じて上下左右に出す
    const axisY = this.fy - 2 * s;
    const childY = cursor.rot === 0 ? axisY - s : cursor.rot === 2 ? axisY + s : axisY;
    this.drawGem(pair.child, this.cellX(cx), childY);
    this.drawGem(pair.axis, this.cellX(ax), axisY);
    // 軸ぷよの目印
    const g = this.g;
    g.strokeStyle = `rgba(255,236,190,${0.65 + 0.25 * Math.sin(now / 180)})`;
    g.lineWidth = Math.max(1.5, s * 0.06);
    g.beginPath();
    g.arc(this.cellX(ax) + s / 2, axisY + s / 2, s * 0.49, 0, Math.PI * 2);
    g.stroke();
  }

  private drawCancelHint(): void {
    const g = this.g;
    const s = this.s;
    const cx = this.fx + (s * COLS) / 2;
    const cy = this.fy + s * 3;
    g.save();
    g.fillStyle = 'rgba(14,13,26,0.82)';
    g.strokeStyle = 'rgba(255,143,168,0.8)';
    g.lineWidth = 1.5;
    const w = s * 4.6;
    const h = s * 1.5;
    g.beginPath();
    g.roundRect(cx - w / 2, cy - h / 2, w, h, s * 0.25);
    g.fill();
    g.stroke();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#ff8fa8';
    g.font = `700 ${Math.round(s * 0.42)}px "Zen Kaku Gothic New", sans-serif`;
    g.fillText('× 離すとキャンセル', cx, cy);
    g.restore();
  }

  private drawNext(nexts: Pair[]): void {
    const g = this.g;
    const s = this.s;
    g.fillStyle = 'rgba(214,190,140,0.75)';
    g.font = `600 ${Math.max(10, Math.round(s * 0.34))}px "Chakra Petch", "Zen Kaku Gothic New", sans-serif`;
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText('NEXT', this.nx, this.fy - s * SPAWN_ROWS);
    let y = this.fy - s * (SPAWN_ROWS - 0.55);
    nexts.forEach((p, i) => {
      const scale = i === 0 ? 1 : 0.72;
      const ps = s * scale;
      const x = this.nx + (i === 0 ? 0 : s * 0.1);
      g.fillStyle = 'rgba(30,28,56,0.8)';
      g.fillRect(x - 3, y - 3, ps + 6, ps * 2 + 6);
      this.drawGemSized(p.child, x, y, ps);
      this.drawGemSized(p.axis, x, y + ps, ps);
      y += ps * 2 + s * 0.45;
    });
  }

  private drawGemSized(color: number, x: number, y: number, size: number): void {
    const sprite = gemSprite(color, Math.round(this.s * this.dpr));
    this.g.drawImage(sprite, x, y, size, size);
  }

  private updateParticles(dt: number): void {
    const sec = dt / 1000;
    for (const p of this.particles) {
      p.life += sec;
      if (p.life < 0) continue;
      p.x += p.vx * sec;
      p.y += p.vy * sec;
      if (p.kind === 'shard') p.vy += this.s * 9 * sec;
      if (p.kind === 'glass') {
        p.vy += this.s * 20 * sec;
        p.tumble! += p.vt! * sec;
      }
      p.vx *= 1 - 1.5 * sec;
      p.rot += p.vr * sec;
    }
    this.particles = this.particles.filter((p) => p.life < p.maxLife);
  }

  private drawParticles(): void {
    const g = this.g;
    for (const p of this.particles) {
      if (p.life < 0) continue;
      const a = 1 - p.life / p.maxLife;
      if (p.shape) {
        this.drawGlass(p, a);
        continue;
      }
      if (p.kind === 'spark') {
        drawSparkle(g, p.x, p.y, p.size * (0.6 + a * 0.6), a);
        continue;
      }
      g.save();
      g.globalAlpha = a;
      g.translate(p.x, p.y);
      g.rotate(p.rot);
      g.fillStyle = p.color;
      g.beginPath();
      g.moveTo(0, -p.size);
      g.lineTo(p.size * 0.6, 0);
      g.lineTo(0, p.size);
      g.lineTo(-p.size * 0.6, 0);
      g.closePath();
      g.fill();
      g.restore();
    }
  }

  /** ガラスの破片。数が多いので、座標は自分で計算して描画設定の切り替えを減らす */
  private drawGlass(p: Particle, a: number): void {
    const g = this.g;
    // 薄い板が裏返りながら飛ぶように、横幅を伸び縮みさせる。正面を向いた瞬間だけ光る
    const face = Math.cos(p.tumble!);
    const cos = Math.cos(p.rot);
    const sin = Math.sin(p.rot);
    g.globalAlpha = Math.min(1, a * 3) * 0.9;
    g.fillStyle = face > 0.94 && p.life > 0.08 ? '#ffffff' : p.color;
    g.beginPath();
    for (const [x, y] of p.shape!) g.lineTo(p.x + x * face * cos - y * sin, p.y + x * face * sin + y * cos);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.65)';
    g.lineWidth = 1;
    g.stroke();
    g.globalAlpha = 1;
  }

  private drawPopups(now: number): void {
    const g = this.g;
    const s = this.s;
    const LIFE = 700;
    this.popups = this.popups.filter((p) => now - p.born < LIFE);
    for (const p of this.popups) {
      const t = (now - p.born) / LIFE;
      const a = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
      const rise = s * 0.8 * Math.sqrt(t);
      const big = Math.min(1.9, 0.9 + p.chain * 0.07);
      const pop = t < 0.12 ? 0.6 + (t / 0.12) * 0.4 : 1;
      const x = Math.min(Math.max(p.x, this.fx + s * 1.6), this.fx + s * (COLS - 1.6));
      const y = p.y - rise;
      g.save();
      g.globalAlpha = a;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = `400 ${Math.round(s * 0.62 * big * pop)}px "Dela Gothic One", "Zen Kaku Gothic New", sans-serif`;
      g.lineWidth = Math.max(2, s * 0.12);
      g.strokeStyle = 'rgba(10,8,24,0.85)';
      g.fillStyle = p.chain >= 10 ? '#ffe28a' : p.chain >= 5 ? '#ffd0f0' : '#ffffff';
      const label = `${p.chain}連鎖`;
      g.strokeText(label, x, y);
      g.fillText(label, x, y);
      g.font = `600 ${Math.round(s * 0.36)}px "Chakra Petch", sans-serif`;
      const sc = `+${p.score.toLocaleString('en-US')}`;
      g.strokeText(sc, x, y + s * 0.55 * big);
      g.fillStyle = '#d8f6ff';
      g.fillText(sc, x, y + s * 0.55 * big);
      if (p.allClearBonus) {
        g.fillStyle = '#9fffd6';
        g.strokeText('ALL CLEAR BONUS', x, y + s * 0.95 * big);
        g.fillText('ALL CLEAR BONUS', x, y + s * 0.95 * big);
      }
      g.restore();
    }
  }

  private drawBanner(now: number): void {
    if (now >= this.bannerUntil) return;
    const g = this.g;
    const s = this.s;
    const t = (now - this.bannerStart) / (this.bannerUntil - this.bannerStart);
    const a = t < 0.15 ? t / 0.15 : t > 0.75 ? (1 - t) / 0.25 : 1;
    const cx = this.fx + (s * COLS) / 2;
    const cy = this.fy + (s * VISIBLE_ROWS) * 0.42;
    g.save();
    g.globalAlpha = Math.max(0, a);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `400 ${Math.round(s * 0.8)}px "Dela Gothic One", sans-serif`;
    g.lineWidth = s * 0.16;
    g.strokeStyle = 'rgba(10,8,24,0.9)';
    g.fillStyle = '#ffe9a8';
    g.strokeText(this.bannerText, cx, cy);
    g.fillText(this.bannerText, cx, cy);
    g.restore();
  }
}
