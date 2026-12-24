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
 13 |   /** 見分け用の印の角の数。カットの面の数（この2倍）にも使う */
 14 |   facets: number;
 15 |   /** 最初の面の向き（ラジアン） */
 16 |   turn: number;
 17 | }
 18 | 
```

`GemStyle` … 1色ぶんの見た目。明るい色・本体の色・暗い色の3段階と、カットの面の数・見分け用の印の角の数（`facets`）と向き（`turn`）。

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

**L31–55**

```ts
 31 | /** つながった結晶の形の種類の数（つながり方ごと） */
 32 | export const CRYSTAL_VARIANTS = 12;
 33 | /** 覚えておく絵の上限。形の種類が多いので、古いものから捨てる */
 34 | const CACHE_LIMIT = 200;
 35 | const cache = new Map<string, Crystal>();
 36 | /** 色を形でも見分けられるよう、中央に角の数の違う印を付けるか */
 37 | let marks = false;
 38 | 
 39 | export function setGemMarks(on: boolean): void {
 40 |   if (on !== marks) cache.clear();
 41 |   marks = on;
 42 | }
 43 | 
 44 | /** 結晶の周りににじむ光の幅（マス単位） */
 45 | const GLOW = 0.1;
 46 | 
 47 | export interface Crystal {
 48 |   image: HTMLCanvasElement;
 49 |   /** 絵の周りの余白（マス単位）。角がマスからはみ出すぶん */
 50 |   margin: number;
 51 |   /** 余白を除いた大きさ（マス単位） */
 52 |   cols: number;
 53 |   rows: number;
 54 | }
 55 | 
```

- `CRYSTAL_VARIANTS` … 同じつながり方でも、形を12種類用意する。
- `CACHE_LIMIT` … 覚えておく絵は200枚まで。超えたら古いものから捨てる。
- `marks` … 見分け用の印を付けるか。`setGemMarks` で切り替えると、覚えた絵を捨てて作り直す。
- `Crystal` … 絵と、その大きさ（マス何個ぶんか）。角がはみ出し、光もにじむ（`GLOW`）ので、周りに余白がある。

## 結晶の絵を作る crystalSprite

**L56–81**

```ts
 56 | /**
 57 |  * 同じ色でつながったかたまり1つぶんの結晶。1個だけのぷよも、小さな結晶として同じ描き方をする。
 58 |  * 縁に斜めの面を1周つけ、その内側を、重心から放射状に広がる大きな面で割る。
 59 |  * cells は左上を (0, 0) とするマスの並び、size は1マスの実ピクセル、variant は形の番号。
 60 |  */
 61 | export function crystalSprite(color: number, cells: Point[], variant: number, size: number): Crystal {
 62 |   const key = `${color}/${variant}@${size}:${cells.map(String).sort().join(' ')}`;
 63 |   const hit = cache.get(key);
 64 |   if (hit) return hit;
 65 | 
 66 |   const margin = OVERHANG + GLOW;
 67 |   const cols = Math.max(...cells.map((c) => c[0])) + 1;
 68 |   const rows = Math.max(...cells.map((c) => c[1])) + 1;
 69 |   const image = document.createElement('canvas');
 70 |   image.width = Math.ceil((cols + margin * 2) * size);
 71 |   image.height = Math.ceil((rows + margin * 2) * size);
 72 |   const g = image.getContext('2d')!;
 73 |   const st = gemStyle(color);
 74 |   const rand = seeded(variant * 977 + cells.length * 131 + color * 17 + 5);
 75 |   const loops = crystalOutline(cells, rand);
 76 |   // 面が集まる点。L字のくぼみに寄りすぎないよう、周りに少し余裕を取る
 77 |   const [cx, cy] = crystalCore(cells, 0.2);
 78 |   // 以降は1マスを 1 とした座標で描く
 79 |   g.scale(size, size);
 80 |   g.translate(margin + 0.5, margin + 0.5);
 81 |   const px = Math.max(1 / size, 0.02);
```

- `key` … 色・形の番号・大きさ・マスの並び。同じ組み合わせなら、前に描いた絵を返す。
- `loops` … かたまり全体の外形。`cx, cy` … 面が集まる点（ほぼ重心）。
- L79: 1マスを 1 とした座標で描けるようにする。

**L82–106**

```ts
 82 |   const trace = (points: Point[]) => {
 83 |     points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
 84 |     g.closePath();
 85 |   };
 86 |   const shape = (paths: Point[][]) => {
 87 |     g.beginPath();
 88 |     paths.forEach(trace);
 89 |   };
 90 |   // a から b へ進む辺の、外側を向いた面の明るさ（-1〜1）。左上を向くほど明るい
 91 |   const light = (a: Point, b: Point) => {
 92 |     const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
 93 |     return (dx - dy) / (Math.hypot(dx, dy) || 1) / Math.SQRT2;
 94 |   };
 95 |   const facet = (points: Point[], lit: number, strength: number) => {
 96 |     g.globalAlpha = Math.min(1, Math.abs(lit)) * strength;
 97 |     g.fillStyle = lit > 0 ? '#ffffff' : st.dark;
 98 |     shape([points]);
 99 |     g.fill();
100 |     g.globalAlpha = 1;
101 |   };
102 |   const pairs = (points: Point[]) => points.map((a, i): [Point, Point] => [a, points[(i + 1) % points.length]]);
103 |   // 縁の内側の形と、その内側の平らな上面
104 |   const inner = loops.map((points) => inset(points, 0.09));
105 |   const top = loops.map((points) => inset(points, 0.21));
106 | 
```

描くときに使う小さな関数。
- `trace` … 点を順につなぐ。`shape` … いくつかの形をまとめてなぞる。
- `light` … 辺がどちらを向いているかから、面の明るさを決める。左上を向くほど明るい。
- `facet` … 1つの面を、明るければ白、暗ければ暗い色で重ねる。
- `pairs` … 点の並びを、辺（両端の2点）の並びに直す。
- `inner` … 外形を内側へ縮めた形。外形との間が、縁の斜めの面になる。`top` … さらに内側の、平らな上面。

### 地の色

**L107–123**

```ts
107 |   // 地の色。かたまり全体に1つの明暗をつけ、縁から同じ色の光をにじませる
108 |   const body = g.createLinearGradient(-0.5, -0.5, cols - 0.5, rows - 0.5);
109 |   body.addColorStop(0, st.light);
110 |   body.addColorStop(0.22, st.mid);
111 |   body.addColorStop(0.6, st.mid);
112 |   body.addColorStop(1, st.dark);
113 |   g.fillStyle = st.mid;
114 |   g.shadowColor = st.mid;
115 |   g.shadowBlur = GLOW * size;
116 |   shape(loops);
117 |   g.fill();
118 |   g.shadowBlur = 0;
119 |   g.globalAlpha = 0.8;
120 |   g.fillStyle = body;
121 |   g.fill();
122 |   g.globalAlpha = 1;
123 | 
```

かたまり全体に1つの明暗（左上が明るく、右下が暗い）をつける。マスごとに塗らないので、1つの石に見える。
`shadowBlur` は本来は影をぼかす機能。影の色を結晶と同じ色にすると、縁から光がにじんでいるように見える。

### 中の面と光

**L124–150**

```ts
124 |   // 中: 重心から縁へ広がる大きな面
125 |   g.save();
126 |   shape(inner);
127 |   g.clip();
128 |   const far = cols + rows;
129 |   const cuts = st.facets * 2;
130 |   // 等間隔だと風車のように見えるので、面の境目の角度を少しずつずらす
131 |   const angles = Array.from({ length: cuts }, (_, i) => st.turn + ((i + (rand() - 0.5) * 0.45) / cuts) * Math.PI * 2);
132 |   const ray = (i: number): Point => {
133 |     const a = angles[i % cuts];
134 |     return [cx + Math.cos(a) * far, cy + Math.sin(a) * far];
135 |   };
136 |   // 縁とは明るさを逆にして、くり抜いたような奥行きを出す。隣の面とは交互に明暗をつける
137 |   const lits = angles.map((_, i) => -0.4 * light(ray(i), ray(i + 1)) + (i % 2 ? 0.34 : -0.42) + (rand() - 0.5) * 0.3);
138 |   const fan = (shift: number, strength: number) =>
139 |     lits.forEach((_, i) => facet([[cx, cy], ray(i), ray(i + 1)], lits[(i + shift) % cuts], strength));
140 |   fan(0, 0.75);
141 |   // 上面は明暗を1つずらして弱く重ねる。段の境目で光が折れ曲がって見える
142 |   g.save();
143 |   shape(top);
144 |   g.clip();
145 |   g.fillStyle = st.mid;
146 |   g.globalAlpha = 0.72;
147 |   g.fill();
148 |   g.globalAlpha = 1;
149 |   fan(1, 0.5);
150 |   g.restore();
```

重心から縁へ、放射状に広がる面を並べる。
- `angles` … 面の境目の角度。等間隔だと風車のように見えるので、乱数で少しずつずらす。
- `lits` … 面ごとの明るさ。隣の面と交互に明暗をつける。
- `fan(shift, strength)` … 全部の面を塗る。
- 上面（`top`）の内側だけ、明暗を1つずらして弱く塗り直す。段の境目で光が折れ曲がったように見え、平らな上面とその周りの光る面に分かれる。

**L151–171**

```ts
151 |   // 奥で光っているような明るさ
152 |   const reach = 0.35 + 0.12 * cells.length;
153 |   const deep = g.createRadialGradient(cx, cy, 0, cx, cy, reach);
154 |   deep.addColorStop(0, st.light);
155 |   deep.addColorStop(1, 'rgba(255,255,255,0)');
156 |   g.globalAlpha = 0.4;
157 |   g.fillStyle = deep;
158 |   g.fillRect(-1, -1, cols + 1, rows + 1);
159 |   // 斜めに走る光の帯。太いものと細いものを並べる
160 |   g.globalAlpha = 0.14;
161 |   g.fillStyle = '#ffffff';
162 |   const slide = cx + cy - 0.42 + (rand() - 0.5) * 0.1;
163 |   for (const [at, width] of [
164 |     [slide, 0.2],
165 |     [slide + 0.28, 0.06],
166 |   ]) {
167 |     shape([[[at + far, -far], [at + width + far, -far], [at + width - far, far], [at - far, far]]]); // prettier-ignore
168 |     g.fill();
169 |   }
170 |   g.restore();
171 | 
```

- `deep` … 奥で光っているような明るさ。
- `slide` … 斜めに走る光の帯。磨いた石の表面に光が映ったように見せる。

### 縁の斜めの面

**L172–197**

```ts
172 |   // 縁: 外形と内側の形の間を、辺ごとの斜めの面で埋める。左上は光り、右下は沈む
173 |   loops.forEach((points, k) =>
174 |     pairs(points).forEach(([a, b], i) => {
175 |       facet([a, b, inner[k][(i + 1) % points.length], inner[k][i]], light(a, b), 0.85);
176 |     }),
177 |   );
178 |   // 上面のふち。左上の辺だけ強く光らせる
179 |   g.lineWidth = px * 0.8;
180 |   for (const [a, b] of top.flatMap(pairs)) {
181 |     g.strokeStyle = `rgba(255,255,255,${(0.35 + 0.5 * Math.max(0, light(a, b))).toFixed(2)})`;
182 |     g.beginPath();
183 |     g.moveTo(...a);
184 |     g.lineTo(...b);
185 |     g.stroke();
186 |   }
187 |   g.strokeStyle = 'rgba(255,255,255,0.4)';
188 |   g.lineWidth = px * 0.7;
189 |   shape(inner);
190 |   loops.forEach((points, k) =>
191 |     points.forEach(([x, y], i) => {
192 |       g.moveTo(x, y);
193 |       g.lineTo(...inner[k][i]);
194 |     }),
195 |   );
196 |   g.stroke();
197 | 
```

外形と内側の形の間を、辺ごとに四角形で埋める。左上を向いた面は光り、右下を向いた面は沈むので、厚みのあるカット石に見える。角どうしも細い線で結ぶ。上面のふちは、左上の辺だけ強く光らせる。

### 見分け用の印

**L198–211**

```ts
198 |   if (marks) {
199 |     const r = Math.min(0.32, 0.18 + 0.03 * cells.length);
200 |     const mark = Array.from({ length: st.facets }, (_, i): Point => {
201 |       const a = st.turn + (i / st.facets) * Math.PI * 2;
202 |       return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
203 |     });
204 |     shape([mark]);
205 |     g.fillStyle = 'rgba(255,255,255,0.85)';
206 |     g.fill();
207 |     g.strokeStyle = st.dark;
208 |     g.lineWidth = px * 2;
209 |     g.stroke();
210 |   }
211 | 
```

オプションで選んだときだけ、中央に白い印を付ける。角の数が色ごとに違うので、色の見分けがつきにくい人でも形で区別できる。ふだんは石の見た目を優先して付けない。

**L212–224**

```ts
212 |   // 縁取り
213 |   g.lineJoin = 'miter';
214 |   g.strokeStyle = st.dark;
215 |   g.lineWidth = px * 1.4;
216 |   shape(loops);
217 |   g.stroke();
218 | 
219 |   if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
220 |   const crystal = { image, margin, cols, rows };
221 |   cache.set(key, crystal);
222 |   return crystal;
223 | }
224 | 
```

外側を暗い線で縁取り、隣の結晶との境目をはっきりさせる。最後に絵を覚えておく。

**L225–227**

```ts
225 | /** 1個だけのぷよの絵。どこに出ても同じ形にする */
226 | export const gemSprite = (color: number, size: number): Crystal => crystalSprite(color, [[0, 0]], 0, size);
227 | 
```

`gemSprite` … 1個だけのぷよ。操作中・ネクスト・ボタンのどこに出ても、同じ形にする。

## きらめき drawSparkle

**L228–245**

```ts
228 | /** 4方向のきらめき（スパークル） */
229 | export function drawSparkle(g: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number): void {
230 |   if (alpha <= 0) return;
231 |   g.save();
232 |   g.globalAlpha = alpha;
233 |   g.fillStyle = '#ffffff';
234 |   g.beginPath();
235 |   const s = size;
236 |   const w = size * 0.18;
237 |   g.moveTo(x, y - s);
238 |   g.quadraticCurveTo(x + w, y - w, x + s, y);
239 |   g.quadraticCurveTo(x + w, y + w, x, y + s);
240 |   g.quadraticCurveTo(x - w, y + w, x - s, y);
241 |   g.quadraticCurveTo(x - w, y - w, x, y - s);
242 |   g.fill();
243 |   g.restore();
244 | }
245 | 
```

十字に光るきらめきを描く。
- `quadraticCurveTo` で、上・右・下・左の先端を内側にくぼんだ曲線でつなぎ、細くとがった十字の形にする。
- `save` / `restore` で、透明度などの設定を元に戻す。

**L246–248**

```ts
246 | export function clearGemCache(): void {
247 |   cache.clear();
248 | }
```

`clearGemCache()` … 覚えた絵を捨てる。画面の大きさが変わると、宝石の大きさも変わって作り直しになるため。
