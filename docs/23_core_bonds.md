# src/core/bonds.ts

隣り合う同じ色の**つながり**を調べるファイル。見た目のためだけに使い、消える判定（`chain.ts`）には関わらない。

**L1–21**

```ts
  1 | import { COLS, VISIBLE_ROWS } from '../config';
  2 | import type { Field, Move } from './field';
  3 | 
  4 | export interface Cell {
  5 |   x: number;
  6 |   y: number;
  7 | }
  8 | 
  9 | /** 新しくできたつながり。(x, y) が動いてきた側、(px, py) が相手 */
 10 | export interface Bond extends Cell {
 11 |   px: number;
 12 |   py: number;
 13 | }
 14 | 
 15 | /** 新しいつながりを含む、同じ色のかたまり */
 16 | export interface FusedGroup {
 17 |   color: number;
 18 |   bonds: Bond[];
 19 |   cells: Cell[];
 20 | }
 21 | 
```

- `Cell` … マスの位置。
- `Bond` … 新しくできたつながり1つ。
- `FusedGroup` … 新しいつながりを含むかたまり。

**L22–42**

```ts
 22 | const SIDES = [
 23 |   [1, 0],
 24 |   [0, -1],
 25 |   [-1, 0],
 26 |   [0, 1],
 27 | ];
 28 | 
 29 | const id = (x: number, y: number) => y * COLS + x;
 30 | 
 31 | /** 2マスのつながりの名前（どちらから見ても同じ） */
 32 | export const bondKey = (a: Cell, b: Cell) => {
 33 |   const [i, j] = [id(a.x, a.y), id(b.x, b.y)];
 34 |   return i < j ? `${i}-${j}` : `${j}-${i}`;
 35 | };
 36 | 
 37 | /** 画面に見えている範囲の色。空・範囲外は null（13段目はつながらない） */
 38 | function colorAt(field: Field, x: number, y: number): number | null {
 39 |   if (x < 0 || x >= COLS || y < 0 || y >= Math.min(field.height(x), VISIBLE_ROWS)) return null;
 40 |   return field.get(x, y) ?? null;
 41 | }
 42 | 
```

- `SIDES` … 右・下・左・上の、x と y の差。
- `id` … マスの位置を1つの数にする。
- `bondKey` … 2マスのつながりの名前。小さい番号を先に書くので、どちらから見ても同じ名前になる。
- `colorAt` … マスの色。盤面の外、空のマス、画面に見えない13段目は `null`。

## かたまりに分ける splitGroups

**L43–75**

```ts
 43 | /**
 44 |  * 盤面のぷよを、同じ色でつながったかたまりに分ける（1個だけのものも含む）。
 45 |  * cut に入っているつながりは、まだつながっていないものとして扱う。skip のマスは無視する。
 46 |  */
 47 | export function splitGroups(
 48 |   field: Field,
 49 |   skip?: (x: number, y: number) => boolean,
 50 |   cut?: Set<string>,
 51 | ): { color: number; cells: Cell[] }[] {
 52 |   const groups: { color: number; cells: Cell[] }[] = [];
 53 |   const done = new Set<number>();
 54 |   for (let x = 0; x < COLS; x++) {
 55 |     for (let y = 0; y < VISIBLE_ROWS; y++) {
 56 |       const color = colorAt(field, x, y);
 57 |       if (color === null || done.has(id(x, y)) || skip?.(x, y)) continue;
 58 |       done.add(id(x, y));
 59 |       const cells: Cell[] = [{ x, y }];
 60 |       // 回している途中に足したマスも後で回ってくるので、これで端まで広がる
 61 |       for (const c of cells) {
 62 |         for (const [dx, dy] of SIDES) {
 63 |           const n = { x: c.x + dx, y: c.y + dy };
 64 |           if (colorAt(field, n.x, n.y) !== color || done.has(id(n.x, n.y))) continue;
 65 |           if (skip?.(n.x, n.y) || cut?.has(bondKey(c, n))) continue;
 66 |           done.add(id(n.x, n.y));
 67 |           cells.push(n);
 68 |         }
 69 |       }
 70 |       groups.push({ color, cells });
 71 |     }
 72 |   }
 73 |   return groups;
 74 | }
 75 | 
```

左下のマスから順に見て、まだ調べていないぷよがあれば、同じ色の隣をたどって広げていく。1個だけのぷよも、1マスのかたまりとして返す。描くときは、ここで返したかたまり1つを1つの結晶にする。
- L59: `for...of` で回している途中に足したマスも後で回ってくるので、これだけで端まで広がる。
- `skip` … 無視するマス（消えたマスや落ちている途中のマス）。
- `cut` … まだつながっていないことにする継ぎ目。噛み合う直前の、離れている姿を描くのに使う。

## 新しいつながりを探す findFusions

**L76–101**

```ts
 76 | /**
 77 |  * 着地した直後の盤面から、新しくできたつながりを同じ色のかたまりごとに求める。
 78 |  * 一緒に同じ段数だけ落ちたぷよどうしは、落ちる前から隣り合っていたので数えない（wasPair が true の設置時は数える）。
 79 |  */
 80 | export function findFusions(field: Field, moves: Move[], wasPair: boolean): FusedGroup[] {
 81 |   const fell = new Map<number, number>();
 82 |   for (const m of moves) if (!m.vanished) fell.set(id(m.x, m.toY), m.fromY - m.toY);
 83 | 
 84 |   return splitGroups(field)
 85 |     .map(({ color, cells }) => {
 86 |       const bonds = new Map<string, Bond>();
 87 |       for (const c of cells) {
 88 |         const drop = fell.get(id(c.x, c.y));
 89 |         if (drop === undefined) continue;
 90 |         for (const [dx, dy] of SIDES) {
 91 |           const n = { x: c.x + dx, y: c.y + dy };
 92 |           if (colorAt(field, n.x, n.y) !== color) continue;
 93 |           if (!wasPair && fell.get(id(n.x, n.y)) === drop) continue;
 94 |           const k = bondKey(c, n);
 95 |           if (!bonds.has(k)) bonds.set(k, { ...c, px: n.x, py: n.y });
 96 |         }
 97 |       }
 98 |       return { color, cells, bonds: [...bonds.values()] };
 99 |     })
100 |     .filter((g) => g.bonds.length > 0);
101 | }
```

- `fell` … 今落ちてきたぷよの位置と、落ちた段数。
- かたまりごとに、落ちてきたマスの4方向を見て、同じ色ならつながりとして記録する。`Map` に名前で入れるので、同じつながりを両側から2回数えない。
- 連鎖で同じ段数だけ落ちた隣どうしは、落ちる前からつながっていたので数えない。置いたとき（`wasPair`）は、2個組どうしもつながりに数える。
- 新しいつながりのないかたまりは取り除く。
