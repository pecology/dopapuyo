import { COLS, VISIBLE_ROWS } from '../config';
import type { Field, Move } from './field';

export interface Cell {
  x: number;
  y: number;
}

/** 新しくできたつながり。(x, y) が動いてきた側、(px, py) が相手 */
export interface Bond extends Cell {
  px: number;
  py: number;
}

/** 新しいつながりを含む、同じ色のかたまり */
export interface FusedGroup {
  color: number;
  bonds: Bond[];
  cells: Cell[];
}

const SIDES = [
  [1, 0],
  [0, -1],
  [-1, 0],
  [0, 1],
];

const id = (x: number, y: number) => y * COLS + x;

/** 2マスのつながりの名前（どちらから見ても同じ） */
export const bondKey = (a: Cell, b: Cell) => {
  const [i, j] = [id(a.x, a.y), id(b.x, b.y)];
  return i < j ? `${i}-${j}` : `${j}-${i}`;
};

/** 画面に見えている範囲の色。空・範囲外は null（13段目はつながらない） */
function colorAt(field: Field, x: number, y: number): number | null {
  if (x < 0 || x >= COLS || y < 0 || y >= Math.min(field.height(x), VISIBLE_ROWS)) return null;
  return field.get(x, y) ?? null;
}

/**
 * 盤面のぷよを、同じ色でつながったかたまりに分ける（1個だけのものも含む）。
 * cut に入っているつながりは、まだつながっていないものとして扱う。skip のマスは無視する。
 */
export function splitGroups(
  field: Field,
  skip?: (x: number, y: number) => boolean,
  cut?: Set<string>,
): { color: number; cells: Cell[] }[] {
  const groups: { color: number; cells: Cell[] }[] = [];
  const done = new Set<number>();
  for (let x = 0; x < COLS; x++) {
    for (let y = 0; y < VISIBLE_ROWS; y++) {
      const color = colorAt(field, x, y);
      if (color === null || done.has(id(x, y)) || skip?.(x, y)) continue;
      done.add(id(x, y));
      const cells: Cell[] = [{ x, y }];
      // 回している途中に足したマスも後で回ってくるので、これで端まで広がる
      for (const c of cells) {
        for (const [dx, dy] of SIDES) {
          const n = { x: c.x + dx, y: c.y + dy };
          if (colorAt(field, n.x, n.y) !== color || done.has(id(n.x, n.y))) continue;
          if (skip?.(n.x, n.y) || cut?.has(bondKey(c, n))) continue;
          done.add(id(n.x, n.y));
          cells.push(n);
        }
      }
      groups.push({ color, cells });
    }
  }
  return groups;
}

/**
 * 着地した直後の盤面から、新しくできたつながりを同じ色のかたまりごとに求める。
 * 一緒に同じ段数だけ落ちたぷよどうしは、落ちる前から隣り合っていたので数えない（wasPair が true の設置時は数える）。
 */
export function findFusions(field: Field, moves: Move[], wasPair: boolean): FusedGroup[] {
  const fell = new Map<number, number>();
  for (const m of moves) if (!m.vanished) fell.set(id(m.x, m.toY), m.fromY - m.toY);

  return splitGroups(field)
    .map(({ color, cells }) => {
      const bonds = new Map<string, Bond>();
      for (const c of cells) {
        const drop = fell.get(id(c.x, c.y));
        if (drop === undefined) continue;
        for (const [dx, dy] of SIDES) {
          const n = { x: c.x + dx, y: c.y + dy };
          if (colorAt(field, n.x, n.y) !== color) continue;
          if (!wasPair && fell.get(id(n.x, n.y)) === drop) continue;
          const k = bondKey(c, n);
          if (!bonds.has(k)) bonds.set(k, { ...c, px: n.x, py: n.y });
        }
      }
      return { color, cells, bonds: [...bonds.values()] };
    })
    .filter((g) => g.bonds.length > 0);
}
