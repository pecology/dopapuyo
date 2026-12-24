# src/render/gems.ts

ぷよの絵を作るファイル。1個だけのぷよも、つながったかたまりも、**1つの結晶**として同じ描き方をする。
1回描いた絵は覚えておき（キャッシュ）、次からは貼り付けるだけにして軽くする。

**L1–6**

```ts
  1 | /**
  2 |  * 宝石ぷよの描画。色ごとにカット（面の数）を変えて、色だけでなく形でも見分けられるようにする。
  3 |  * 色数を増やしても破綻しないよう、6色目以降は既存の色を回転させて使う。
  4 |  */
  5 | 
  6 | import { OVERHANG, crystalCore, crystalOutline, inset, seeded, type Point } from './shapes';
```

結晶の形を作る関数を読み込む（`render/shapes.ts`）。

## 宝石の見た目の定義

**L7–18**

```ts
  7 | 
  8 | export interface GemStyle {
  9 |   name: string;
 10 |   light: string;
 11 |   mid: string;
 12 |   dark: string;
 13 |   /** 中央テーブル面の角数（色覚に頼らない識別用） */
 14 |   facets: number;
 15 |   /** テーブル面の回転（ラジアン） */
 16 |   turn: number;
 17 | }
 18 | 
```

`GemStyle` … 1色ぶんの見た目。明るい色・本体の色・暗い色の3段階と、中央の面の角の数（`facets`）と向き（`turn`）。角の数を色ごとに変えてあるので、色の見分けがつきにくい人でも形で区別できる。

**L19–26**

```ts
 19 | export const GEMS: GemStyle[] = [
 20 |   { name: 'ruby', light: '#ff8aa3', mid: '#e0234b', dark: '#5c0719', facets: 8, turn: Math.PI / 8 },
 21 |   { name: 'emerald', light: '#8af5c6', mid: '#12b878', dark: '#033f26', facets: 4, turn: 0 },
 22 |   { name: 'sapphire', light: '#93c0ff', mid: '#2f66e8', dark: '#0a1d5c', facets: 3, turn: -Math.PI / 2 },
 23 |   { name: 'topaz', light: '#ffe9a3', mid: '#f0b41e', dark: '#6b4100', facets: 6, turn: 0 },
 24 |   { name: 'amethyst', light: '#e2bdff', mid: '#9a4de6', dark: '#33105e', facets: 5, turn: -Math.PI / 2 },
 25 | ];
 26 | 
```

`GEMS` … 5色ぶんの一覧。赤=ルビー（八角形）、緑=エメラルド（四角形）、青=サファイア（三角形）、黄=トパーズ（六角形）、紫=アメジスト（五角形）。

**L27–30**

```ts
 27 | export function gemStyle(color: number): GemStyle {
 28 |   return GEMS[color % GEMS.length];
 29 | }
 30 | 
```

`gemStyle(color)` … 色番号から見た目を取り出す。`%`（割った余り）を使い、番号が一覧より大きくてもエラーにならないようにしている。

## 絵のキャッシュ

**L31–48**

```ts
 31 | /** つながった結晶の形の種類の数（つながり方ごと） */
 32 | export const CRYSTAL_VARIANTS = 12;
 33 | /** 覚えておく絵の上限。形の種類が多いので、古いものから捨てる */
 34 | const CACHE_LIMIT = 200;
 35 | const cache = new Map<string, Crystal>();
 36 | 
 37 | /** 結晶の周りににじむ光の幅（マス単位） */
 38 | const GLOW = 0.1;
 39 | 
 40 | export interface Crystal {
 41 |   image: HTMLCanvasElement;
 42 |   /** 絵の周りの余白（マス単位）。角がマスからはみ出すぶん */
 43 |   margin: number;
 44 |   /** 余白を除いた大きさ（マス単位） */
 45 |   cols: number;
 46 |   rows: number;
 47 | }
 48 | 
```

- `CRYSTAL_VARIANTS` … 同じつながり方でも、形を12種類用意する。
- `CACHE_LIMIT` … 覚えておく絵は200枚まで。超えたら古いものから捨てる。
- `Crystal` … 絵と、その大きさ（マス何個ぶんか）。角がはみ出し、光もにじむ（`GLOW`）ので、周りに余白がある。

## 結晶の絵を作る crystalSprite

**L49–75**

```ts
 49 | /**
 50 |  * 同じ色でつながったかたまり1つぶんの結晶。1個だけのぷよも、小さな結晶として同じ描き方をする。
 51 |  * 縁に斜めの面を1周つけ、その内側を、重心に1つだけ置いた中央の面へ向かう大きな面で割る。
 52 |  * cells は左上を (0, 0) とするマスの並び、size は1マスの実ピクセル、variant は形の番号。
 53 |  */
 54 | export function crystalSprite(color: number, cells: Point[], variant: number, size: number): Crystal {
 55 |   const key = `${color}/${variant}@${size}:${cells.map(String).sort().join(' ')}`;
 56 |   const hit = cache.get(key);
 57 |   if (hit) return hit;
 58 | 
 59 |   const margin = OVERHANG + GLOW;
 60 |   const cols = Math.max(...cells.map((c) => c[0])) + 1;
 61 |   const rows = Math.max(...cells.map((c) => c[1])) + 1;
 62 |   const image = document.createElement('canvas');
 63 |   image.width = Math.ceil((cols + margin * 2) * size);
 64 |   image.height = Math.ceil((rows + margin * 2) * size);
 65 |   const g = image.getContext('2d')!;
 66 |   const st = gemStyle(color);
 67 |   const rand = seeded(variant * 977 + cells.length * 131 + color * 17 + 5);
 68 |   const loops = crystalOutline(cells, rand);
 69 |   // 中央の面の大きさ。かたまりが大きいほど大きい
 70 |   const r = Math.min(0.32, 0.16 + 0.04 * cells.length);
 71 |   const [cx, cy] = crystalCore(cells, r);
 72 |   // 以降は1マスを 1 とした座標で描く
 73 |   g.scale(size, size);
 74 |   g.translate(margin + 0.5, margin + 0.5);
 75 |   const px = Math.max(1 / size, 0.02);
```

- `key` … 色・形の番号・大きさ・マスの並び。同じ組み合わせなら、前に描いた絵を返す。
- `loops` … かたまり全体の外形。`r` と `cx, cy` … 中央の面の大きさと位置。かたまりが大きいほど、面も大きくする。
- L73: 1マスを 1 とした座標で描けるようにする。

**L76–98**

```ts
 76 |   const trace = (points: Point[]) => {
 77 |     points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
 78 |     g.closePath();
 79 |   };
 80 |   const shape = (paths: Point[][]) => {
 81 |     g.beginPath();
 82 |     paths.forEach(trace);
 83 |   };
 84 |   // a から b へ進む辺の、外側を向いた面の明るさ（-1〜1）。左上を向くほど明るい
 85 |   const light = (a: Point, b: Point) => {
 86 |     const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
 87 |     return (dx - dy) / (Math.hypot(dx, dy) || 1) / Math.SQRT2;
 88 |   };
 89 |   const facet = (points: Point[], lit: number, strength: number) => {
 90 |     g.globalAlpha = Math.min(1, Math.abs(lit)) * strength;
 91 |     g.fillStyle = lit > 0 ? '#ffffff' : st.dark;
 92 |     shape([points]);
 93 |     g.fill();
 94 |     g.globalAlpha = 1;
 95 |   };
 96 |   const pairs = (points: Point[]) => points.map((a, i): [Point, Point] => [a, points[(i + 1) % points.length]]);
 97 |   const inner = loops.map((points) => inset(points, 0.09));
 98 | 
```

描くときに使う小さな関数。
- `trace` … 点を順につなぐ。`shape` … いくつかの形をまとめてなぞる。
- `light` … 辺がどちらを向いているかから、面の明るさを決める。左上を向くほど明るい。
- `facet` … 1つの面を、明るければ白、暗ければ暗い色で重ねる。
- `pairs` … 点の並びを、辺（両端の2点）の並びに直す。
- `inner` … 外形を内側へ縮めた形。外形との間が、縁の斜めの面になる。

### 地の色

**L99–115**

```ts
 99 |   // 地の色。かたまり全体に1つの明暗をつけ、縁から同じ色の光をにじませる
100 |   const body = g.createLinearGradient(-0.5, -0.5, cols - 0.5, rows - 0.5);
101 |   body.addColorStop(0, st.light);
102 |   body.addColorStop(0.22, st.mid);
103 |   body.addColorStop(0.6, st.mid);
104 |   body.addColorStop(1, st.dark);
105 |   g.fillStyle = st.mid;
106 |   g.shadowColor = st.mid;
107 |   g.shadowBlur = GLOW * size;
108 |   shape(loops);
109 |   g.fill();
110 |   g.shadowBlur = 0;
111 |   g.globalAlpha = 0.8;
112 |   g.fillStyle = body;
113 |   g.fill();
114 |   g.globalAlpha = 1;
115 | 
```

かたまり全体に1つの明暗（左上が明るく、右下が暗い）をつける。マスごとに塗らないので、1つの石に見える。
`shadowBlur` は本来は影をぼかす機能。影の色を結晶と同じ色にすると、縁から光がにじんでいるように見える。

### 中の面と光

**L116–147**

```ts
116 |   // 中: 縁の内側の角から中央へ向かう大きな面
117 |   g.save();
118 |   shape(inner);
119 |   g.clip();
120 |   const sides = inner
121 |     .flatMap(pairs)
122 |     .map(([a, b]) => ({ a, b, far: Math.hypot((a[0] + b[0]) / 2 - cx, (a[1] + b[1]) / 2 - cy) }))
123 |     .sort((p, q) => q.far - p.far);
124 |   // 縁とは明るさを逆にして、くり抜いたような奥行きを出す。隣の面との差をつけて、面をくっきり見せる
125 |   for (const { a, b } of sides) facet([[cx, cy], a, b], -0.55 * light(a, b) + (rand() - 0.6) * 0.75, 0.62);
126 |   // 奥で光っているような明るさ
127 |   const reach = 0.35 + 0.12 * cells.length;
128 |   const deep = g.createRadialGradient(cx, cy, 0, cx, cy, reach);
129 |   deep.addColorStop(0, st.light);
130 |   deep.addColorStop(1, 'rgba(255,255,255,0)');
131 |   g.globalAlpha = 0.4;
132 |   g.fillStyle = deep;
133 |   g.fillRect(-1, -1, cols + 1, rows + 1);
134 |   // 斜めに走る光の帯。太いものと細いものを並べる
135 |   g.globalAlpha = 0.14;
136 |   g.fillStyle = '#ffffff';
137 |   const slide = cx + cy - 0.42 + (rand() - 0.5) * 0.1;
138 |   for (const [at, width] of [
139 |     [slide, 0.2],
140 |     [slide + 0.28, 0.06],
141 |   ]) {
142 |     const far = cols + rows;
143 |     shape([[[at + far, -far], [at + width + far, -far], [at + width - far, far], [at - far, far]]]); // prettier-ignore
144 |     g.fill();
145 |   }
146 |   g.restore();
147 | 
```

- L119: 以降は縁の内側だけに描かれる。
- L125: 縁の内側の角から中央へ向かう大きな面。縁とは明るさを逆にすると、くり抜いたような奥行きが出る。
- L128: 中央の奥で光っているような明るさ。
- L137: 斜めに走る光の帯。磨いた石の表面に光が映ったように見せる。

### 縁の斜めの面

**L148–164**

```ts
148 |   // 縁: 外形と内側の形の間を、辺ごとの斜めの面で埋める。左上は光り、右下は沈む
149 |   loops.forEach((points, k) =>
150 |     pairs(points).forEach(([a, b], i) => {
151 |       facet([a, b, inner[k][(i + 1) % points.length], inner[k][i]], light(a, b), 0.85);
152 |     }),
153 |   );
154 |   g.strokeStyle = 'rgba(255,255,255,0.4)';
155 |   g.lineWidth = px * 0.7;
156 |   shape(inner);
157 |   loops.forEach((points, k) =>
158 |     points.forEach(([x, y], i) => {
159 |       g.moveTo(x, y);
160 |       g.lineTo(...inner[k][i]);
161 |     }),
162 |   );
163 |   g.stroke();
164 | 
```

外形と内側の形の間を、辺ごとに四角形で埋める。左上を向いた面は光り、右下を向いた面は沈むので、厚みのあるカット石に見える。角どうしも細い線で結ぶ。

### 中央の面

**L165–187**

```ts
165 |   // 中央の面。角の数は色ごとに決まっていて、色を形でも見分けられる
166 |   const table = (scale: number) =>
167 |     Array.from({ length: st.facets }, (_, i): Point => {
168 |       const a = st.turn + (i / st.facets) * Math.PI * 2;
169 |       return [cx + Math.cos(a) * r * scale, cy + Math.sin(a) * r * scale];
170 |     });
171 |   const [rim, top] = [table(1), table(0.68)];
172 |   shape([rim]);
173 |   g.fillStyle = st.mid;
174 |   g.fill();
175 |   pairs(rim).forEach(([a, b], i) => facet([a, b, top[(i + 1) % top.length], top[i]], light(a, b), 0.8));
176 |   const shine = g.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
177 |   shine.addColorStop(0, 'rgba(255,255,255,0.95)');
178 |   shine.addColorStop(0.5, 'rgba(255,255,255,0.35)');
179 |   shine.addColorStop(1, 'rgba(255,255,255,0.1)');
180 |   shape([top]);
181 |   g.fillStyle = shine;
182 |   g.fill();
183 |   g.strokeStyle = 'rgba(255,255,255,0.75)';
184 |   g.lineWidth = px * 0.8;
185 |   shape([rim]);
186 |   g.stroke();
187 | 
```

角のある面を、**かたまりに1つだけ**描く。外側（`rim`）と内側（`top`）の2段にして、間に斜めの面を付ける。角の数は色ごとに決まっているので、形でも色を見分けられる。

**L188–200**

```ts
188 |   // 縁取り
189 |   g.lineJoin = 'miter';
190 |   g.strokeStyle = st.dark;
191 |   g.lineWidth = px * 1.4;
192 |   shape(loops);
193 |   g.stroke();
194 | 
195 |   if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
196 |   const crystal = { image, margin, cols, rows };
197 |   cache.set(key, crystal);
198 |   return crystal;
199 | }
200 | 
```

外側を暗い線で縁取り、隣の結晶との境目をはっきりさせる。最後に絵を覚えておく。

**L201–203**

```ts
201 | /** 1個だけのぷよの絵。どこに出ても同じ形にする */
202 | export const gemSprite = (color: number, size: number): Crystal => crystalSprite(color, [[0, 0]], 0, size);
203 | 
```

`gemSprite` … 1個だけのぷよ。操作中・ネクスト・ボタンのどこに出ても、同じ形にする。

## きらめき drawSparkle

**L204–221**

```ts
204 | /** 4方向のきらめき（スパークル） */
205 | export function drawSparkle(g: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number): void {
206 |   if (alpha <= 0) return;
207 |   g.save();
208 |   g.globalAlpha = alpha;
209 |   g.fillStyle = '#ffffff';
210 |   g.beginPath();
211 |   const s = size;
212 |   const w = size * 0.18;
213 |   g.moveTo(x, y - s);
214 |   g.quadraticCurveTo(x + w, y - w, x + s, y);
215 |   g.quadraticCurveTo(x + w, y + w, x, y + s);
216 |   g.quadraticCurveTo(x - w, y + w, x - s, y);
217 |   g.quadraticCurveTo(x - w, y - w, x, y - s);
218 |   g.fill();
219 |   g.restore();
220 | }
221 | 
```

十字に光るきらめきを描く。
- `quadraticCurveTo` で、上・右・下・左の先端を内側にくぼんだ曲線でつなぎ、細くとがった十字の形にする。
- `save` / `restore` で、透明度などの設定を元に戻す。

**L222–224**

```ts
222 | export function clearGemCache(): void {
223 |   cache.clear();
224 | }
```

`clearGemCache()` … 覚えた絵を捨てる。画面の大きさが変わると、宝石の大きさも変わって作り直しになるため。
