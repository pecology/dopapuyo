# src/core/bonds.ts

隣り合う同じ色の**つながり**を調べるファイル。見た目のためだけに使い、消える判定（`chain.ts`）には関わらない。

**L1–16**

```ts
  1 | import { COLS, VISIBLE_ROWS } from '../config';
  2 | import type { Field, Move } from './field';
  3 | 
  4 | /** つながっている向き。足し合わせて1マスの状態を 0〜15 で表す */
  5 | export const LINK_RIGHT = 1;
  6 | export const LINK_DOWN = 2;
  7 | export const LINK_LEFT = 4;
  8 | export const LINK_UP = 8;
  9 | 
 10 | const SIDES: [number, number, number][] = [
 11 |   [1, 0, LINK_RIGHT],
 12 |   [0, -1, LINK_DOWN],
 13 |   [-1, 0, LINK_LEFT],
 14 |   [0, 1, LINK_UP],
 15 | ];
 16 | 
```

つながっている向きを、1・2・4・8 の数で表す。足し合わせると、どの組み合わせも 0〜15 の1つの数になる（右と上なら 1 + 8 = 9）。
`SIDES` は、4方向の「x の差・y の差・向きの数」の表。

**L17–32**

```ts
 17 | /** 新しくできたつながり。(x, y) が動いてきた側、(px, py) が相手 */
 18 | export interface Bond {
 19 |   x: number;
 20 |   y: number;
 21 |   px: number;
 22 |   py: number;
 23 | }
 24 | 
 25 | /** 新しいつながりを含む、同じ色のかたまり */
 26 | export interface FusedGroup {
 27 |   color: number;
 28 |   bonds: Bond[];
 29 |   /** かたまりの全マス。dist は新しいつながりからの距離（光が伝わる順番に使う） */
 30 |   cells: { x: number; y: number; dist: number }[];
 31 | }
 32 | 
```

- `Bond` … 新しくできたつながり1つ。
- `FusedGroup` … 新しいつながりを含むかたまり。`dist` は新しいつながりから何マス離れているかで、光が伝わる順番に使う。

**L33–38**

```ts
 33 | /** 画面に見えている範囲の色。空・範囲外は null（13段目はつながらない） */
 34 | function colorAt(field: Field, x: number, y: number): number | null {
 35 |   if (x < 0 || x >= COLS || y < 0 || y >= Math.min(field.height(x), VISIBLE_ROWS)) return null;
 36 |   return field.get(x, y) ?? null;
 37 | }
 38 | 
```

マスの色を調べる。盤面の外、空のマス、画面に見えない13段目は `null`。

**L39–49**

```ts
 39 | /** 1マスがどの向きに同じ色とつながっているか */
 40 | export function linkMask(field: Field, x: number, y: number, skip?: (x: number, y: number) => boolean): number {
 41 |   const c = colorAt(field, x, y);
 42 |   if (c === null) return 0;
 43 |   let mask = 0;
 44 |   for (const [dx, dy, bit] of SIDES) {
 45 |     if (colorAt(field, x + dx, y + dy) === c && !skip?.(x + dx, y + dy)) mask |= bit;
 46 |   }
 47 |   return mask;
 48 | }
 49 | 
```

1マスについて、4方向を調べて向きの数を足し合わせる。`mask |= bit` は「その向きの印を付ける」。`skip` で、描かないマスを無視できる。

## 新しいつながりを探す findFusions

**L50–78**

```ts
 50 | /**
 51 |  * 着地した直後の盤面から、新しくできたつながりを同じ色のかたまりごとに求める。
 52 |  * 一緒に同じ段数だけ落ちたぷよどうしは、落ちる前から隣り合っていたので数えない（wasPair が true の設置時は数える）。
 53 |  */
 54 | export function findFusions(field: Field, moves: Move[], wasPair: boolean): FusedGroup[] {
 55 |   const id = (x: number, y: number) => y * COLS + x;
 56 |   const fell = new Map<number, number>();
 57 |   for (const m of moves) if (!m.vanished && m.toY < VISIBLE_ROWS) fell.set(id(m.x, m.toY), m.fromY - m.toY);
 58 | 
 59 |   const bonds: Bond[] = [];
 60 |   const seen = new Set<string>();
 61 |   for (const cell of fell.keys()) {
 62 |     const x = cell % COLS;
 63 |     const y = Math.floor(cell / COLS);
 64 |     const c = colorAt(field, x, y);
 65 |     if (c === null) continue;
 66 |     for (const [dx, dy] of SIDES) {
 67 |       const px = x + dx;
 68 |       const py = y + dy;
 69 |       if (colorAt(field, px, py) !== c) continue;
 70 |       const other = id(px, py);
 71 |       if (!wasPair && fell.get(other) === fell.get(cell)) continue;
 72 |       const k = `${Math.min(cell, other)}-${Math.max(cell, other)}`;
 73 |       if (seen.has(k)) continue;
 74 |       seen.add(k);
 75 |       bonds.push({ x, y, px, py });
 76 |     }
 77 |   }
 78 | 
```

- `fell` … 今落ちてきたぷよの位置と、落ちた段数。
- 落ちてきたマスの4方向を見て、同じ色ならつながりとして記録する。
- 連鎖で同じ段数だけ落ちた隣どうしは、落ちる前からつながっていたので数えない。置いたとき（`wasPair`）は、2個組どうしもつながりに数える。
- `seen` で、同じつながりを両側から2回数えるのを防ぐ。

**L79–113**

```ts
 79 |   // 新しいつながりから幅優先で広げ、かたまりと距離を求める
 80 |   const groups: FusedGroup[] = [];
 81 |   const done = new Set<number>();
 82 |   for (const b of bonds) {
 83 |     if (done.has(id(b.x, b.y))) continue;
 84 |     const color = colorAt(field, b.x, b.y)!;
 85 |     const member = new Set<number>([id(b.x, b.y)]);
 86 |     for (const m of member) {
 87 |       const mx = m % COLS;
 88 |       const my = Math.floor(m / COLS);
 89 |       for (const [dx, dy] of SIDES) if (colorAt(field, mx + dx, my + dy) === color) member.add(id(mx + dx, my + dy));
 90 |     }
 91 |     for (const m of member) done.add(m);
 92 |     const own = bonds.filter((o) => member.has(id(o.x, o.y)));
 93 |     const dist = new Map<number, number>();
 94 |     for (const o of own) {
 95 |       dist.set(id(o.x, o.y), 0);
 96 |       dist.set(id(o.px, o.py), 0);
 97 |     }
 98 |     for (const [m, d] of dist) {
 99 |       const mx = m % COLS;
100 |       const my = Math.floor(m / COLS);
101 |       for (const [dx, dy] of SIDES) {
102 |         const n = id(mx + dx, my + dy);
103 |         if (colorAt(field, mx + dx, my + dy) === color && !dist.has(n)) dist.set(n, d + 1);
104 |       }
105 |     }
106 |     groups.push({
107 |       color,
108 |       bonds: own,
109 |       cells: [...dist].map(([m, d]) => ({ x: m % COLS, y: Math.floor(m / COLS), dist: d })),
110 |     });
111 |   }
112 |   return groups;
113 | }
```

つながりを、かたまりごとにまとめる。
- `member` … かたまりの全マス。`Set` を `for...of` で回している途中に足した要素も後で回ってくるので、これだけで端まで広がる。
- `dist` … 新しいつながりを0として、隣へ1ずつ増やしながら広げる（**幅優先探索**）。
