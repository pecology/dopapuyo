# src/render/shapes.ts

演出で使う**形**を乱数で作るファイル。いびつな結晶の外形と、宝石がガラスのように割れたときの破片。点の座標を計算するだけで、描くのは `gems.ts` と `renderer.ts`。

**L1–5**

```ts
 1 | import { LINK_DOWN, LINK_LEFT, LINK_RIGHT, LINK_UP } from '../core/bonds';
 2 | 
 3 | /** マスの中心を (0, 0)、1マスの幅を 1 とした点 */
 4 | export type Point = [number, number];
 5 | 
```

座標は、マスの中心を (0, 0)、マスの幅を 1 として考える。実際の大きさには、描くときに掛け算する。

## 乱数 seeded

**L6–16**

```ts
 6 | /** 種から決まった順に 0〜1 の数を出す乱数（同じ種なら同じ形になる） */
 7 | export function seeded(seed: number): () => number {
 8 |   let s = seed >>> 0;
 9 |   return () => {
10 |     s = (s + 0x6d2b79f5) >>> 0;
11 |     let t = Math.imul(s ^ (s >>> 15), s | 1);
12 |     t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
13 |     return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
14 |   };
15 | }
16 | 
```

種（シード）が同じなら同じ順に数を出す乱数。結晶の絵は使い回すので、同じ番号なら必ず同じ形になる必要がある。配ぷよの乱数（`core/tsumo.ts`）とは別のもので、演出を変えても配ぷよは変わらない。

**L17–25**

```ts
17 | /** 結晶の角がマスの外へはみ出してよい長さ */
18 | export const OVERHANG = 0.16;
19 | 
20 | /** 結晶の外形。seam はその点から次の点までが、隣とつながる継ぎ目か */
21 | export interface Outline {
22 |   points: Point[];
23 |   seam: boolean[];
24 | }
25 | 
```

`OVERHANG` … 結晶の角がマスからはみ出してよい長さ（マスの幅の16%）。`Outline` … 外形の点の並びと、どの辺が隣との継ぎ目か。

## いびつな結晶の外形 crystalOutline

**L26–67**

```ts
26 | /**
27 |  * いびつな結晶の外形を乱数で作る。
28 |  * つながっている側はマスの端より少し先まで伸ばして隣と噛み合わせ、
29 |  * つながっていない側は、とがった角をばらばらの長さで突き出させる。
30 |  */
31 | export function crystalOutline(mask: number, rand: () => number): Outline {
32 |   const between = (a: number, b: number) => a + (b - a) * rand();
33 |   const points: Point[] = [];
34 |   const seam: boolean[] = [];
35 |   [LINK_RIGHT, LINK_DOWN, LINK_LEFT, LINK_UP].forEach((bit, side, all) => {
36 |     // 右向きの座標で作ってから、辺の向きに回す
37 |     const add = (far: number, w: number, isSeam = false) => {
38 |       const [x, y] = [far, w];
39 |       points.push(side === 0 ? [x, y] : side === 1 ? [-y, x] : side === 2 ? [-x, -y] : [y, -x]);
40 |       seam.push(isSeam);
41 |     };
42 |     const linked = (mask & bit) !== 0;
43 |     if (linked) {
44 |       add(0.52, -between(0.3, 0.42), true);
45 |       add(0.52, between(0.3, 0.42));
46 |     } else {
47 |       // 1本の長い角と、その横の短い角
48 |       const tip = between(-0.2, 0.2);
49 |       const long = between(0.47, 0.5 + OVERHANG);
50 |       const flip = rand() < 0.5 ? -1 : 1;
51 |       const spikes: Point[] = [
52 |         [between(0.35, 0.42), tip - 0.13],
53 |         [long, tip],
54 |         [between(0.34, 0.4), tip + 0.1],
55 |       ];
56 |       if (rand() < 0.6) spikes.push([between(0.42, 0.5), tip + between(0.15, 0.2)]);
57 |       const placed = flip > 0 ? spikes : spikes.map(([f, w]): Point => [f, -w]).reverse();
58 |       for (const [f, w] of placed) add(f, w);
59 |     }
60 |     // 次の辺との間の角。両方つながっていれば、すき間が空かないよう外へ寄せる
61 |     const next = (mask & all[(side + 1) % 4]) !== 0;
62 |     const c = linked && next ? between(0.4, 0.47) : between(0.28, 0.39);
63 |     add(c + between(-0.03, 0.03), c + between(-0.03, 0.03));
64 |   });
65 |   return { points, seam };
66 | }
67 | 
```

右・下・左・上の順に、1辺ずつ点を並べていく。どの辺も「右向き」として作り、`add` が本当の向きに回す。
- つながっている側 … マスの端より少し先まで伸ばし、幅をばらつかせる。隣と段違いに噛み合う。
- つながっていない側 … 長い角を1本と、短い角を1〜2本。長さも位置も乱数で、半分の確率で左右を入れ替える。
- 最後に、次の辺との間の角を1点置く。両側ともつながっているときは、すき間が空かないよう外へ寄せる。

## ガラスの割れ方 shatter

**L68–94**

```ts
68 | /**
69 |  * ガラスの割れ方を乱数で作る。中心から少しずれた1点からひびが放射状に走り、
70 |  * 途中でもう1周割れて、内側は三角形、外側は四角形の破片になる。
71 |  */
72 | export function shatter(rand: () => number): Point[][] {
73 |   const cx = (rand() - 0.5) * 0.26;
74 |   const cy = (rand() - 0.5) * 0.26;
75 |   const rays = 7 + Math.floor(rand() * 3);
76 |   const inner: Point[] = [];
77 |   const outer: Point[] = [];
78 |   const turn = rand() * Math.PI * 2;
79 |   for (let i = 0; i < rays; i++) {
80 |     const a = turn + ((i + (rand() - 0.5) * 0.7) / rays) * Math.PI * 2;
81 |     // 外側の点は宝石の縁の上に置く
82 |     const edge: Point = [Math.cos(a) * 0.46, Math.sin(a) * 0.46];
83 |     const k = 0.2 + rand() * 0.55;
84 |     outer.push(edge);
85 |     inner.push([cx + (edge[0] - cx) * k, cy + (edge[1] - cy) * k]);
86 |   }
87 |   const shards: Point[][] = [];
88 |   for (let i = 0; i < rays; i++) {
89 |     const j = (i + 1) % rays;
90 |     shards.push([[cx, cy], inner[i], inner[j]], [inner[i], outer[i], outer[j], inner[j]]);
91 |   }
92 |   return shards;
93 | }
94 | 
```

- `cx, cy` … 割れ始める点。中心から少しずらす。
- 7〜9本のひびを、角度をばらつかせて縁まで伸ばす。
- それぞれのひびの途中に1点取ってつなぎ、もう1周割る。内側は三角形、外側は四角形の破片になる。

**L95–98**

```ts
95 | export function centroid(points: Point[]): Point {
96 |   const n = points.length;
97 |   return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
98 | }
```

`centroid` … 点の平均の位置（重心）。破片が回る中心に使う。
