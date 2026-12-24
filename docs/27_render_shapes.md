# src/render/shapes.ts

演出で使う**形**を乱数で作るファイル。結晶の外形と、宝石がガラスのように割れたときの破片。点の座標を計算するだけで、描くのは `gems.ts` と `renderer.ts`。

**L1–3**

```ts
  1 | /** 1マスの幅を 1 とした点。x は右、y は下が正。整数の座標がマスの中心 */
  2 | export type Point = [number, number];
  3 | 
```

座標は、マスの幅を 1 として考える。整数の座標がマスの中心で、(1, 0) は右隣のマス。実際の大きさには、描くときに掛け算する。

## 乱数 seeded

**L4–14**

```ts
  4 | /** 種から決まった順に 0〜1 の数を出す乱数（同じ種なら同じ形になる） */
  5 | export function seeded(seed: number): () => number {
  6 |   let s = seed >>> 0;
  7 |   return () => {
  8 |     s = (s + 0x6d2b79f5) >>> 0;
  9 |     let t = Math.imul(s ^ (s >>> 15), s | 1);
 10 |     t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
 11 |     return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
 12 |   };
 13 | }
 14 | 
```

種（シード）が同じなら同じ順に数を出す乱数。結晶の絵は使い回すので、同じ番号なら必ず同じ形になる必要がある。配ぷよの乱数（`core/tsumo.ts`）とは別のもので、演出を変えても配ぷよは変わらない。

**L15–19**

```ts
 15 | /** 結晶の角がマスの外へはみ出してよい長さ */
 16 | export const OVERHANG = 0.1;
 17 | /** 結晶の辺を、マスの端からどれだけ内側に置くか。違う色どうしのすき間と、くぼみの切り込みになる */
 18 | const INSET = 0.05;
 19 | 
```

`OVERHANG` … 結晶の角がマスからはみ出してよい長さ（マスの幅の10%）。`INSET` … 辺をマスの端から少し内側に置く。違う色どうしのすき間になり、L字のくぼみもはっきり見える。

## 結晶の外形 crystalOutline

**L20–42**

```ts
 20 | /**
 21 |  * つながったマス全体を包む、カットした結晶の外形を作る。
 22 |  * マスの集まりの外周をたどり、辺はまっすぐ通し、出っ張った角は斜めに落とし、くぼんだ角は直角に切り込む。
 23 |  * 先端の辺だけ、真ん中を少しとがらせる。乱数は、角の落とし方ととがり具合を少し変えるのに使う。
 24 |  * 穴のあいた形では、外周と穴のふちで2つ以上の線になる。
 25 |  */
 26 | export function crystalOutline(cells: Point[], rand: () => number): Point[][] {
 27 |   const between = (...[a, b]: number[]) => a + (b - a) * rand();
 28 |   const has = new Set(cells.map(([x, y]) => `${x},${y}`));
 29 |   // 隣にマスがない辺だけを、右回りの矢印として集める。dir は 0=右 1=下 2=左 3=上へ進む向き
 30 |   const edges = new Map<string, { from: Point; dir: number }[]>();
 31 |   for (const [x, y] of cells) {
 32 |     const around: [number, number, Point][] = [
 33 |       [0, -1, [x - 0.5, y - 0.5]],
 34 |       [1, 0, [x + 0.5, y - 0.5]],
 35 |       [0, 1, [x + 0.5, y + 0.5]],
 36 |       [-1, 0, [x - 0.5, y + 0.5]],
 37 |     ];
 38 |     around.forEach(([dx, dy, from], dir) => {
 39 |       if (has.has(`${x + dx},${y + dy}`)) return;
 40 |       edges.set(`${from}`, [...(edges.get(`${from}`) ?? []), { from, dir }]);
 41 |     });
 42 |   }
```

マスごとに形を作るのではなく、**かたまり全体の外周**をたどって1つの形にする。
- L30: 隣にマスがない辺だけを、右回りの矢印として集める。内側の辺は集めないので、マスの境目は形に現れない。

**L43–60**

```ts
 43 |   const step: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // prettier-ignore
 44 |   const single = cells.length === 1;
 45 |   const loops: Point[][] = [];
 46 |   while (edges.size) {
 47 |     // 矢印の先をつないで1周する。角どうしで接する所では右へ曲がり、同じマスのふちに沿い続ける
 48 |     const loop: { from: Point; dir: number }[] = [];
 49 |     let at = [...edges.keys()][0];
 50 |     let dir = 0;
 51 |     for (let out = edges.get(at); out; out = edges.get(at)) {
 52 |       const turn = (d: number) => (d - dir + 5) % 4; // 右折 = 2, 直進 = 1, 左折 = 0
 53 |       const next = out.reduce((a, b) => (turn(b.dir) > turn(a.dir) ? b : a));
 54 |       if (out.length === 1) edges.delete(at);
 55 |       else edges.set(at, out.filter((e) => e !== next)); // prettier-ignore
 56 |       loop.push(next);
 57 |       dir = next.dir;
 58 |       at = `${[next.from[0] + step[dir][0], next.from[1] + step[dir][1]]}`;
 59 |       if (at === `${loop[0].from}`) break;
 60 |     }
```

矢印の先を順につないで1周する。
- L52: 角だけで接する所では行き先が2つある。右に曲がるほうを選ぶと、同じマスのふちに沿い続けられる。
- 輪のような形では、外周と穴のふちで2周ぶんになる。

**L61–73**

```ts
 61 |     // まっすぐ続く矢印を1本の辺にまとめる（マスの境目は形に出さない）
 62 |     const start = loop.findIndex((e, i) => e.dir !== loop[(i + loop.length - 1) % loop.length].dir);
 63 |     const sides: { from: Point; dir: number; length: number }[] = [];
 64 |     for (const e of [...loop.slice(start), ...loop.slice(0, start)]) {
 65 |       const last = sides[sides.length - 1];
 66 |       if (last?.dir === e.dir) last.length++;
 67 |       else sides.push({ ...e, length: 1 });
 68 |     }
 69 | 
 70 |     const convex = (i: number) => {
 71 |       const n = sides.length;
 72 |       return (sides[(i + n) % n].dir - sides[(i + n - 1) % n].dir + 4) % 4 === 1;
 73 |     };
```

まっすぐ続く矢印を1本の辺にまとめる。3マス並んでいても1本の長い辺になるので、マスの境目は形に出ない。
`convex(i)` は、その辺の始まりが出っ張った角か（くぼみなら false）。

**L74–93**

```ts
 74 |     const points: Point[] = [];
 75 |     sides.forEach(({ from, dir: d, length }, i) => {
 76 |       const [nx, ny] = step[(d + 3) % 4]; // この辺の外向き
 77 |       const put = (along: number, out: number) =>
 78 |         points.push([from[0] + step[d][0] * along + nx * out, from[1] + step[d][1] * along + ny * out]);
 79 |       const bevel = () => INSET + (single ? between(0.16, 0.32) : between(0.12, 0.33));
 80 |       // 辺の始まり。出っ張った角なら斜めに落とした先から、くぼみなら切り込みの奥の1点から
 81 |       if (convex(i)) put(bevel(), -INSET);
 82 |       else put(-INSET, -INSET);
 83 |       // 両端が出っ張った長さ1の辺は、結晶の先端
 84 |       if (convex(i) && convex(i + 1)) {
 85 |         if (length === 1 && !single) put(between(0.4, 0.6), between(0.03, OVERHANG));
 86 |         put(length - bevel(), -INSET);
 87 |       } else if (convex(i + 1)) put(length - bevel(), -INSET);
 88 |     });
 89 |     loops.push(points);
 90 |   }
 91 |   return loops;
 92 | }
 93 | 
```

辺から外形の点を作る。`put` は「辺に沿ってどれだけ進み、外へどれだけ出るか」で点を置く。
- 出っ張った角 … 斜めに落とす。落とす長さは角ごとに乱数で変えるので、機械的になりすぎない。
- くぼんだ角 … 落とさずに、直角に切り込む。L字のくぼみが一目で分かる。
- 先端の辺（両側が出っ張った、長さ1マスの辺）… 真ん中を少しとがらせて、結晶の先端らしくする。
- 長い辺 … まっすぐのまま。

## 縁の内側の形 inset

**L94–109**

```ts
 94 | /** 外形を内側へ width だけ縮めた形。点の数と順番は同じ（縁の斜めの面を作るのに使う） */
 95 | export function inset(points: Point[], width: number): Point[] {
 96 |   const n = points.length;
 97 |   return points.map((p, i): Point => {
 98 |     const normal = (a: Point, b: Point): Point => {
 99 |       const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
100 |       return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
101 |     };
102 |     const [ax, ay] = normal(points[(i + n - 1) % n], p);
103 |     const [bx, by] = normal(p, points[(i + 1) % n]);
104 |     // 隣り合う2辺をどちらも width だけ内側へずらしたときの交点
105 |     const k = width / Math.max(0.4, 1 + ax * bx + ay * by);
106 |     return [p[0] + (ax + bx) * k, p[1] + (ay + by) * k];
107 |   });
108 | }
109 | 
```

外形の各辺を `width` だけ内側へずらした形。点の数と順番が外形と同じなので、外形との間を1辺ずつ四角形で埋めれば、縁の斜めの面になる。
`normal` は、辺の内側を向いた長さ1の矢印。隣り合う2辺の矢印から、ずらした後の交点を求める。

## 面が集まる点 crystalCore

**L110–128**

```ts
110 | /**
111 |  * 面が集まる点。基本はかたまりの重心で、周りに radius だけ余裕を取る。
112 |  * L字のように重心がくぼみに近すぎる形では、余裕が取れるまで一番近いマスの中心へ寄せる。
113 |  */
114 | export function crystalCore(cells: Point[], radius = 0): Point {
115 |   const [cx, cy] = centroid(cells);
116 |   const far = ([x, y]: Point) => Math.max(Math.abs(x - cx), Math.abs(y - cy));
117 |   const near = cells.reduce((a, b) => (far(b) < far(a) ? b : a));
118 |   const inside = (x: number, y: number) =>
119 |     cells.some((c) => Math.abs(c[0] - x) <= 0.5 + 1e-9 && Math.abs(c[1] - y) <= 0.5 + 1e-9);
120 |   for (let t = 0; t < 1; t += 0.05) {
121 |     const x = cx + (near[0] - cx) * t;
122 |     const y = cy + (near[1] - cy) * t;
123 |     const corners = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j): Point => [x + i * radius, y + j * radius]));
124 |     if (corners.every(([a, b]) => inside(a, b))) return [x, y];
125 |   }
126 |   return near;
127 | }
128 | 
```

基本はかたまりの重心。`radius` は、その周りに空けておく広さ。L字では重心がくぼみに寄りすぎるので、余裕が取れるまで一番近いマスの中心へ少しずつ寄せる。

## ガラスの割れ方 shatter

**L129–155**

```ts
129 | /**
130 |  * ガラスの割れ方を乱数で作る。中心から少しずれた1点からひびが放射状に走り、
131 |  * 途中でもう1周割れて、内側は三角形、外側は四角形の破片になる。
132 |  */
133 | export function shatter(rand: () => number): Point[][] {
134 |   const cx = (rand() - 0.5) * 0.26;
135 |   const cy = (rand() - 0.5) * 0.26;
136 |   const rays = 7 + Math.floor(rand() * 3);
137 |   const inner: Point[] = [];
138 |   const outer: Point[] = [];
139 |   const turn = rand() * Math.PI * 2;
140 |   for (let i = 0; i < rays; i++) {
141 |     const a = turn + ((i + (rand() - 0.5) * 0.7) / rays) * Math.PI * 2;
142 |     // 外側の点は宝石の縁の上に置く
143 |     const edge: Point = [Math.cos(a) * 0.46, Math.sin(a) * 0.46];
144 |     const k = 0.2 + rand() * 0.55;
145 |     outer.push(edge);
146 |     inner.push([cx + (edge[0] - cx) * k, cy + (edge[1] - cy) * k]);
147 |   }
148 |   const shards: Point[][] = [];
149 |   for (let i = 0; i < rays; i++) {
150 |     const j = (i + 1) % rays;
151 |     shards.push([[cx, cy], inner[i], inner[j]], [inner[i], outer[i], outer[j], inner[j]]);
152 |   }
153 |   return shards;
154 | }
155 | 
```

- `cx, cy` … 割れ始める点。中心から少しずらす。
- 7〜9本のひびを、角度をばらつかせて縁まで伸ばす。
- それぞれのひびの途中に1点取ってつなぎ、もう1周割る。内側は三角形、外側は四角形の破片になる。

**L156–159**

```ts
156 | export function centroid(points: Point[]): Point {
157 |   const n = points.length;
158 |   return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
159 | }
```

`centroid` … 点の平均の位置（重心）。破片が回る中心と、面が集まる点に使う。
