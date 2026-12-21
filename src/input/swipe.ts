import { COLS } from '../config';
import type { ControlHandlers } from './controls';

/** 列の切り替わりの遊び（列の幅に対する割合）。境目を少し越えないと隣の列に移らない */
const HYSTERESIS = 0.3;
/** 上下にこれだけ動いたら「上下スワイプ」とみなして列を固定する（px） */
const LOCK_DY = 24;
/** 列を固定してから、さらにここまで動いたら設置する（px、指を置いた所からではなく上下に動き始めた所から） */
const DROP_DY = 48;
/** これより動かずに離したらタップ（px） */
const TAP_SLOP = 12;
/** これより短い時間で離したらタップ（ミリ秒） */
const TAP_MS = 300;

interface Sample {
  x: number;
  y: number;
  col: number;
}

interface Touch {
  id: number;
  x0: number;
  y0: number;
  t0: number;
  /** タップではなくなった（大きく動いた）か */
  moved: boolean;
  /** 列を決める指なら、その起点（指を置いた x と、そのときの列） */
  owner: { x0: number; col0: number } | null;
  /** 上下どちらかに動き続けている、その動きが始まった所 */
  vFrom: Sample;
  /** その動きの向き（1=下、-1=上、0=止まっている） */
  vDir: number;
  last: Sample;
  /** 方向ロック中なら、置く列 */
  locked: number | null;
}

/**
 * スワイプ方式（タッチ）: 指を左右に動かして列、上下にスワイプで設置、タップで回転。
 * - 指を左右に動かすと列が動く（columnStep px で1列）。指を離しても列はそのまま。列を動かす指は1本だけ
 * - 上か下にスワイプすると設置する
 * - 画面の左半分をタップすると左回転、右半分をタップすると右回転
 * - 指は何本でも同時に使える。列を決めている指を触れたまま、もう片方の手でタップして回転できる
 * - スワイプ途中の列ずれを防ぐため、次の3つを組み合わせる
 *   1. 遊び: 列の境目を少し越えないと隣の列に移らない（境目で行ったり来たりしない）
 *   2. 方向ロック: 上下の動きが一定を超えたら、そこから先の横の動きは無視する
 *   3. 巻き戻し: 置く列は、上下に動き始めた瞬間の列にする（スワイプの出だしの斜めのぶれを打ち消す）
 */
export class SwipeControl {
  enabled = false;
  columnStep = 32;
  private touches = new Map<number, Touch>();
  /** 設置した後もまだ触れている指（離すまで無視する） */
  private ignored = new Set<number>();

  constructor(
    area: HTMLElement,
    private h: ControlHandlers,
  ) {
    area.addEventListener('pointerdown', (e) => this.onDown(e));
    area.addEventListener('pointermove', (e) => this.onMove(e));
    area.addEventListener('pointerup', (e) => this.onUp(e, true));
    area.addEventListener('pointercancel', (e) => this.onUp(e, false));
  }

  private onDown(e: PointerEvent): void {
    if (!this.enabled || e.button === 2) return;
    // ボタン（1手戻すなど）やメニュー画面の上では何もしない
    if ((e.target as HTMLElement).closest('button, .overlay')) return;
    if (!this.h.canControl()) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const s = { x: e.clientX, y: e.clientY, col: this.h.cursor().col };
    this.touches.set(e.pointerId, {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      t0: performance.now(),
      moved: false,
      owner: null,
      vFrom: s,
      vDir: 0,
      last: s,
      locked: null,
    });
  }

  private onMove(e: PointerEvent): void {
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    const x = e.clientX;
    const y = e.clientY;
    if (!t.moved && Math.hypot(x - t.x0, y - t.y0) >= TAP_SLOP) t.moved = true;

    if (t.locked === null) {
      // 横に動いた最初の指が、列を決める指になる（ほかに列を決めている指がないとき）
      if (!t.owner && t.moved && Math.abs(x - t.x0) > Math.abs(y - t.y0) && !this.ownerTouch()) {
        t.owner = { x0: t.x0, col0: this.h.cursor().col };
      }
      if (t.owner) this.moveColumn(t, x);

      // 上下の同じ向きの動きが途切れたら、「上下に動き始めた所」を今の位置に置き直す
      const dir = Math.sign(y - t.last.y);
      if (dir === 0 || dir !== t.vDir) {
        t.vFrom = { ...t.last };
        t.vDir = dir;
      }
      const dy = Math.abs(y - t.vFrom.y);
      const dx = Math.abs(x - t.vFrom.x);
      if (t.vDir !== 0 && dy >= LOCK_DY && dy > dx * 2) {
        // 方向ロック。置く列は、上下に動き始めた瞬間の列に戻す
        t.locked = t.vFrom.col;
        this.h.preview(t.locked, this.h.cursor().rot, false);
      }
    }
    t.last = { x, y, col: this.h.cursor().col };

    if (t.locked !== null && Math.abs(y - t.vFrom.y) >= DROP_DY) {
      const col = t.locked;
      this.touches.delete(t.id);
      this.ignored.add(t.id);
      if (this.h.canControl()) this.h.pointerPlace(col, this.h.cursor().rot);
      // 置いた後に触れている指は、続けて次のペアにも使えるよう起点を置き直す
      for (const other of this.touches.values()) this.restart(other);
    }
  }

  private onUp(e: PointerEvent, commit: boolean): void {
    if (this.ignored.delete(e.pointerId)) return;
    const t = this.touches.get(e.pointerId);
    if (!t) return;
    this.touches.delete(e.pointerId);
    // タップなら回転。画面の左半分なら左回転、右半分なら右回転
    if (commit && !t.moved && performance.now() - t.t0 < TAP_MS && this.h.canControl()) {
      this.h.rotate(e.clientX < window.innerWidth / 2 ? -1 : 1);
    }
    // 置かずに離したときは、列はその位置のまま（もう一度上下にスワイプすれば置ける）
  }

  /** 遊びを付けて列を決める。p は「指の位置を列の単位で表した値」 */
  private moveColumn(t: Touch, x: number): void {
    const o = t.owner!;
    const p = o.col0 + (x - o.x0) / this.columnStep;
    let col = this.h.cursor().col;
    while (col < COLS - 1 && p > col + 0.5 + HYSTERESIS) col++;
    while (col > 0 && p < col - 0.5 - HYSTERESIS) col--;
    if (col !== this.h.cursor().col) this.h.preview(col, this.h.cursor().rot, false);
  }

  private ownerTouch(): Touch | undefined {
    for (const t of this.touches.values()) if (t.owner) return t;
    return undefined;
  }

  /** 設置した後、まだ触れている指の起点を今の位置と次のペアの列に置き直す */
  private restart(t: Touch): void {
    const col = this.h.cursor().col;
    t.t0 = 0; // 置く前から触れていた指は、離してもタップにしない
    t.moved = true;
    t.locked = null;
    t.vDir = 0;
    t.vFrom = { ...t.last, col };
    if (t.owner) t.owner = { x0: t.last.x, col0: col };
  }
}
