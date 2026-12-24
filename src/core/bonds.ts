import { COLS, VISIBLE_ROWS } from '../config';
import type { Field, Move } from './field';

/** つながっている向き。足し合わせて1マスの状態を 0〜15 で表す */
export const LINK_RIGHT = 1;
export const LINK_DOWN = 2;
export const LINK_LEFT = 4;
export const LINK_UP = 8;

const SIDES: [number, number, number][] = [
  [1, 0, LINK_RIGHT],
  [0, -1, LINK_DOWN],
  [-1, 0, LINK_LEFT],
  [0, 1, LINK_UP],
];

/** 新しくできたつながり。(x, y) が動いてきた側、(px, py) が相手 */
export interface Bond {
  x: number;
  y: number;
  px: number;
  py: number;
}

/** 新しいつながりを含む、同じ色のかたまり */
export interface FusedGroup {
  color: number;
  bonds: Bond[];
  /** かたまりの全マス。dist は新しいつながりからの距離（光が伝わる順番に使う） */
  cells: { x: number; y: number; dist: number }[];
}

/** 画面に見えている範囲の色。空・範囲外は null（13段目はつながらない） */
function colorAt(field: Field, x: number, y: number): number | null {
  if (x < 0 || x >= COLS || y < 0 || y >= Math.min(field.height(x), VISIBLE_ROWS)) return null;
  return field.get(x, y) ?? null;
}

/** 1マスがどの向きに同じ色とつながっているか */
export function linkMask(field: Field, x: number, y: number, skip?: (x: number, y: number) => boolean): number {
  const c = colorAt(field, x, y);
  if (c === null) return 0;
  let mask = 0;
  for (const [dx, dy, bit] of SIDES) {
    if (colorAt(field, x + dx, y + dy) === c && !skip?.(x + dx, y + dy)) mask |= bit;
  }
  return mask;
}

/**
 * 着地した直後の盤面から、新しくできたつながりを同じ色のかたまりごとに求める。
 * 一緒に同じ段数だけ落ちたぷよどうしは、落ちる前から隣り合っていたので数えない（wasPair が true の設置時は数える）。
 */
export function findFusions(field: Field, moves: Move[], wasPair: boolean): FusedGroup[] {
  const id = (x: number, y: number) => y * COLS + x;
  const fell = new Map<number, number>();
  for (const m of moves) if (!m.vanished && m.toY < VISIBLE_ROWS) fell.set(id(m.x, m.toY), m.fromY - m.toY);

  const bonds: Bond[] = [];
  const seen = new Set<string>();
  for (const cell of fell.keys()) {
    const x = cell % COLS;
    const y = Math.floor(cell / COLS);
    const c = colorAt(field, x, y);
    if (c === null) continue;
    for (const [dx, dy] of SIDES) {
      const px = x + dx;
      const py = y + dy;
      if (colorAt(field, px, py) !== c) continue;
      const other = id(px, py);
      if (!wasPair && fell.get(other) === fell.get(cell)) continue;
      const k = `${Math.min(cell, other)}-${Math.max(cell, other)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      bonds.push({ x, y, px, py });
    }
  }

  // 新しいつながりから幅優先で広げ、かたまりと距離を求める
  const groups: FusedGroup[] = [];
  const done = new Set<number>();
  for (const b of bonds) {
    if (done.has(id(b.x, b.y))) continue;
    const color = colorAt(field, b.x, b.y)!;
    const member = new Set<number>([id(b.x, b.y)]);
    for (const m of member) {
      const mx = m % COLS;
      const my = Math.floor(m / COLS);
      for (const [dx, dy] of SIDES) if (colorAt(field, mx + dx, my + dy) === color) member.add(id(mx + dx, my + dy));
    }
    for (const m of member) done.add(m);
    const own = bonds.filter((o) => member.has(id(o.x, o.y)));
    const dist = new Map<number, number>();
    for (const o of own) {
      dist.set(id(o.x, o.y), 0);
      dist.set(id(o.px, o.py), 0);
    }
    for (const [m, d] of dist) {
      const mx = m % COLS;
      const my = Math.floor(m / COLS);
      for (const [dx, dy] of SIDES) {
        const n = id(mx + dx, my + dy);
        if (colorAt(field, mx + dx, my + dy) === color && !dist.has(n)) dist.set(n, d + 1);
      }
    }
    groups.push({
      color,
      bonds: own,
      cells: [...dist].map(([m, d]) => ({ x: m % COLS, y: Math.floor(m / COLS), dist: d })),
    });
  }
  return groups;
}
