import { COLS } from '../config';
import type { ControlHandlers } from './controls';

/** 列の切り替わりの遊び（列の幅に対する割合）。境目を少し越えないと隣の列に移らない */
const HYSTERESIS = 0.3;
/** 下向きにこれだけ動いたら「下スワイプ」とみなして列を固定する（px） */
const LOCK_DY = 24;
/** 列を固定してから、さらにここまで下に動いたら設置する（px、指を置いた所からではなく下向きに動き始めた所から） */
const DROP_DY = 48;

interface Sample {
  x: number;
  y: number;
  col: number;
}

/**
 * スワイプ方式（タッチ）: 右手で列と設置、左手は回転ボタン。
 * - 画面の右半分で指を左右に動かすと列が動く（columnStep px で1列）。指を離しても列はそのまま
 * - 下にスワイプすると設置する
 * - スワイプ途中の列ずれを防ぐため、次の3つを組み合わせる
 *   1. 遊び: 列の境目を少し越えないと隣の列に移らない（境目で行ったり来たりしない）
 *   2. 方向ロック: 下向きの動きが一定を超えたら、そこから先の横の動きは無視する
 *   3. 巻き戻し: 置く列は、下向きに動き始めた瞬間の列にする（スワイプの出だしの斜めのぶれを打ち消す）
 * - 回転は画面下の「左回転」「右回転」ボタン
 */
export class SwipeControl {
  enabled = false;
  columnStep = 32;
  private active: {
    id: number;
    x0: number;
    col0: number;
    col: number;
    /** 下向きに動き始めた所。下向きでない動きがあるたびに今の位置に置き直す */
    downFrom: Sample;
    last: Sample;
    /** 方向ロック中なら、置く列 */
    locked: number | null;
  } | null = null;
  /** 設置した後もまだ触れている指（離すまで無視する） */
  private ignored = new Set<number>();

  constructor(
    area: HTMLElement,
    rotateLeft: HTMLElement,
    rotateRight: HTMLElement,
    private h: ControlHandlers,
  ) {
    area.addEventListener('pointerdown', (e) => this.onDown(e));
    area.addEventListener('pointermove', (e) => this.onMove(e));
    area.addEventListener('pointerup', (e) => this.onUp(e));
    area.addEventListener('pointercancel', (e) => this.onUp(e));
    for (const [el, dir] of [
      [rotateLeft, -1],
      [rotateRight, 1],
    ] as const) {
      el.addEventListener('pointerdown', (e) => {
        if (!this.enabled) return;
        e.preventDefault();
        // 押した瞬間に回す（離すのを待たない）
        if (this.h.canControl()) this.h.rotate(dir);
      });
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  private onDown(e: PointerEvent): void {
    if (!this.enabled || this.active || e.button === 2) return;
    const target = e.target as HTMLElement;
    // ボタン（回転・1手戻すなど）やメニュー画面の上では何もしない
    if (target.closest('button, .overlay')) return;
    // 右半分だけ。左半分は回転ボタンを押す手の場所
    if (e.clientX < window.innerWidth / 2) return;
    if (!this.h.canControl()) return;
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    const col = this.h.cursor().col;
    const s = { x: e.clientX, y: e.clientY, col };
    this.active = { id: e.pointerId, x0: e.clientX, col0: col, col, downFrom: s, last: s, locked: null };
  }

  private onMove(e: PointerEvent): void {
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    const x = e.clientX;
    const y = e.clientY;

    if (a.locked === null) {
      // 遊びを付けて列を決める。p は「指の位置を列の単位で表した値」
      const p = a.col0 + (x - a.x0) / this.columnStep;
      let col = a.col;
      while (col < COLS - 1 && p > col + 0.5 + HYSTERESIS) col++;
      while (col > 0 && p < col - 0.5 - HYSTERESIS) col--;
      a.col = col;

      // 下向きに動いていなければ、「下向きに動き始めた所」を今の位置に置き直す
      if (y <= a.last.y) a.downFrom = { x, y, col: a.col };
      const dy = y - a.downFrom.y;
      const dx = Math.abs(x - a.downFrom.x);
      if (dy >= LOCK_DY && dy > dx * 2) {
        // 方向ロック。置く列は、下向きに動き始めた瞬間の列に戻す
        a.locked = a.downFrom.col;
        a.col = a.locked;
      }
    }
    a.last = { x, y, col: a.col };
    this.h.preview(a.col, this.h.cursor().rot, false);

    if (a.locked !== null && y - a.downFrom.y >= DROP_DY) {
      const col = a.locked;
      this.active = null;
      this.ignored.add(a.id);
      if (this.h.canControl()) this.h.pointerPlace(col, this.h.cursor().rot);
    }
  }

  private onUp(e: PointerEvent): void {
    if (this.ignored.delete(e.pointerId)) return;
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    this.active = null;
    // 置かずに離したときは、列はその位置のまま（もう一度触って下スワイプすれば置ける）
  }
}
