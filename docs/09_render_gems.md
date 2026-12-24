# src/render/gems.ts

宝石ぷよ1個の絵を作るファイル。HTML の **Canvas 2D**（`<canvas>` に図形を描く機能）を使う。

毎フレーム宝石を一から描くと重いので、色と大きさごとに**一度だけ小さな canvas に描いて保存（キャッシュ）**し、以降はそれを貼り付ける（スプライト方式）。

Canvas 2D の描き方の基本:
1. `beginPath()` で新しい図形を始める
2. `moveTo` / `lineTo` / `arc` などで形をなぞる
3. `fillStyle` に色を入れて `fill()`（塗る）、または `strokeStyle` を入れて `stroke()`（線を引く）

座標は左上が (0, 0)、右が +x、**下が +y**。角度はラジアン（`Math.PI` が180度）で、0 が右向き、時計回りに増える。

**L1–5**

```ts
  1 | /**
  2 |  * 宝石ぷよの描画。色ごとにカット（面の数）を変えて、色だけでなく形でも見分けられるようにする。
  3 |  * 色数を増やしても破綻しないよう、6色目以降は既存の色を回転させて使う。
  4 |  */
  5 | 
```

ファイルの説明。色覚に頼らず形でも見分けられるようにしていること、色数を増やしても動くことを書いている。

**L6–7**

```ts
  6 | import { OVERHANG, crystalOutline, seeded } from './shapes';
  7 | 
```

結晶の形を作る関数を読み込む（`render/shapes.ts`）。

## 宝石の見た目の定義

**L8–18**

```ts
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

`GemStyle` … 1色ぶんの見た目。
- `light` / `mid` / `dark` … 明るい色・本体の色・暗い色。グラデーションに使う。`'#ff8aa3'` のような書き方は16進数の色コード（赤・緑・青を2桁ずつ）。
- `facets` … 中央の面（テーブル面）の角の数。色ごとに変えて、形でも区別できるようにする。
- `turn` … その多角形を何度回して置くか。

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

5色ぶんの定義。ルビー（八角形）、エメラルド（四角）、サファイア（三角）、トパーズ（六角形）、アメジスト（五角形）。
`-Math.PI / 2` は −90度で、三角形や五角形の頂点を真上に向けるため。

**L27–30**

```ts
 27 | export function gemStyle(color: number): GemStyle {
 28 |   return GEMS[color % GEMS.length];
 29 | }
 30 | 
```

`gemStyle(color)` … 色番号から見た目を引く。`%`（余り）を使うので、色数を6以上にしても0番目から繰り返し使われ、エラーにならない。

**L31–32**

```ts
 31 | const cache = new Map<string, HTMLCanvasElement>();
 32 | 
```

描いた宝石を保存しておく入れ物。`Map` はキーと値の組を持つデータ構造で、キーは `"色@大きさ"` の文字列、値は描き終わった canvas。

## 宝石の絵を作る gemSprite

**L33–38**

```ts
 33 | /** 1マスぶんの宝石画像（size は実ピクセル） */
 34 | export function gemSprite(color: number, size: number): HTMLCanvasElement {
 35 |   const key = `${color}@${size}`;
 36 |   const hit = cache.get(key);
 37 |   if (hit) return hit;
 38 | 
```

- L35–37: すでに同じ色・同じ大きさで描いたものがあれば、それを返して終わり。

**L39–46**

```ts
 39 |   const c = document.createElement('canvas');
 40 |   c.width = c.height = size;
 41 |   const g = c.getContext('2d')!;
 42 |   const st = gemStyle(color);
 43 |   const cx = size / 2;
 44 |   const cy = size / 2;
 45 |   const r = size * 0.44;
 46 | 
```

- L39–40: 宝石1個ぶんの、画面に出さない canvas を作る。`c.width = c.height = size` は両方に同じ値を入れる書き方。
- L41: 描画用の道具（コンテキスト）を取り出す。`!` は「必ず取れる」という TypeScript への宣言。
- L43–45: 中心座標と半径。マスの大きさの44%を半径にして、隣の宝石との間に少し隙間を空ける。

**L47–56**

```ts
 47 |   // 本体: 左上から光が当たる球
 48 |   const body = g.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
 49 |   body.addColorStop(0, st.light);
 50 |   body.addColorStop(0.45, st.mid);
 51 |   body.addColorStop(1, st.dark);
 52 |   g.fillStyle = body;
 53 |   g.beginPath();
 54 |   g.arc(cx, cy, r, 0, Math.PI * 2);
 55 |   g.fill();
 56 | 
```

本体の球。
- L48: **放射グラデーション**を作る。最初の3つの数は「明るい中心」（左上に少しずらした位置・小さな半径）、後の3つは「外側の円」。こうすると左上から光が当たった球に見える。
- L49–51: 色の段階。中心は明るい色、45%で本体の色、外周で暗い色。
- L52–55: そのグラデーションで円を塗る。`arc(中心x, 中心y, 半径, 開始角, 終了角)` で 0〜2π（一周）を描く。

**L57–64**

```ts
 57 |   // カット面: 中央のテーブル面と、そこから外周へ伸びる稜線
 58 |   const n = st.facets;
 59 |   const tr = r * 0.46;
 60 |   const table: [number, number][] = [];
 61 |   for (let i = 0; i < n; i++) {
 62 |     const a = st.turn + (i / n) * Math.PI * 2;
 63 |     table.push([cx + Math.cos(a) * tr, cy + Math.sin(a) * tr]);
 64 |   }
```

カット面の準備。
- L59: テーブル面（中央の多角形）の大きさ。半径の46%。
- L60–64: 多角形の頂点を計算して配列に入れる。円周上を `n` 等分した角度 `a` で、`(cos a, sin a)` に半径を掛けると円周上の点になる（三角関数で円周上の点を求める定番の方法）。

**L65–80**

```ts
 65 |   // 稜線の間を交互に明暗で塗ってファセット感を出す
 66 |   for (let i = 0; i < n; i++) {
 67 |     const [x1, y1] = table[i];
 68 |     const [x2, y2] = table[(i + 1) % n];
 69 |     const a1 = st.turn + (i / n) * Math.PI * 2;
 70 |     const a2 = st.turn + ((i + 1) / n) * Math.PI * 2;
 71 |     g.beginPath();
 72 |     g.moveTo(x1, y1);
 73 |     g.lineTo(cx + Math.cos(a1) * r * 0.97, cy + Math.sin(a1) * r * 0.97);
 74 |     g.arc(cx, cy, r * 0.97, a1, a2);
 75 |     g.lineTo(x2, y2);
 76 |     g.closePath();
 77 |     const lightSide = Math.cos((a1 + a2) / 2 + Math.PI * 0.75); // 左上ほど明るい
 78 |     g.fillStyle = lightSide > 0 ? `rgba(255,255,255,${0.1 * lightSide})` : `rgba(0,0,0,${-0.22 * lightSide})`;
 79 |     g.fill();
 80 |   }
```

テーブル面の各辺から外周へ向かう扇形の面を、1枚ずつ明るさを変えて塗る。これで宝石のカットっぽい凹凸感が出る。
- L67–68: 辺の両端の頂点。`(i + 1) % n` で最後の頂点の次は最初の頂点に戻る。
- L69–70: その2頂点の角度。
- L71–76: 「頂点1 → 外周 → 外周に沿って弧 → 頂点2 → 閉じる」で扇形の面をなぞる。
- L77: その面の向きが左上ほど1に近く、右下ほど−1に近くなる値。`cos(角度 + 135度)` で、左上を向いた面が最大になる。
- L78: 左上向きの面は白をうっすら重ねて明るく、右下向きの面は黒を重ねて暗くする。`rgba(赤,緑,青,不透明度)` の不透明度で濃さを変えている。

**L81–92**

```ts
 81 |   // テーブル面
 82 |   const tableGrad = g.createLinearGradient(cx - tr, cy - tr, cx + tr, cy + tr);
 83 |   tableGrad.addColorStop(0, 'rgba(255,255,255,0.55)');
 84 |   tableGrad.addColorStop(1, 'rgba(255,255,255,0.08)');
 85 |   g.fillStyle = tableGrad;
 86 |   g.beginPath();
 87 |   table.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
 88 |   g.closePath();
 89 |   g.fill();
 90 |   g.strokeStyle = 'rgba(255,255,255,0.45)';
 91 |   g.lineWidth = Math.max(1, size * 0.02);
 92 |   g.stroke();
```

テーブル面（中央の平らな面）。
- L82–85: 左上から右下へ、白から透明へ変わる**線形グラデーション**。光の反射っぽく見せる。
- L87: 頂点を順になぞる。最初の点（i が0）だけ `moveTo`、残りは `lineTo`。`i ? A : B` は「i が0以外ならA」。
- L90–92: 輪郭を白い細線で描く。`Math.max(1, ...)` で小さく表示されても最低1pxの太さを確保。

**L93–102**

```ts
 93 |   // 稜線
 94 |   g.strokeStyle = 'rgba(255,255,255,0.18)';
 95 |   for (let i = 0; i < n; i++) {
 96 |     const a = st.turn + (i / n) * Math.PI * 2;
 97 |     g.beginPath();
 98 |     g.moveTo(table[i][0], table[i][1]);
 99 |     g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
100 |     g.stroke();
101 |   }
102 | 
```

稜線（テーブル面の頂点から外周へ伸びる線）を薄い白で描く。

**L103–109**

```ts
103 |   // 縁取り
104 |   g.strokeStyle = st.dark;
105 |   g.lineWidth = Math.max(1, size * 0.035);
106 |   g.beginPath();
107 |   g.arc(cx, cy, r, 0, Math.PI * 2);
108 |   g.stroke();
109 | 
```

外周の縁取り。暗い色で円の線を引いて、輪郭を締める。

**L110–118**

```ts
110 |   // 鏡面ハイライト
111 |   const hl = g.createRadialGradient(cx - r * 0.42, cy - r * 0.5, 0, cx - r * 0.42, cy - r * 0.5, r * 0.38);
112 |   hl.addColorStop(0, 'rgba(255,255,255,0.95)');
113 |   hl.addColorStop(1, 'rgba(255,255,255,0)');
114 |   g.fillStyle = hl;
115 |   g.beginPath();
116 |   g.ellipse(cx - r * 0.42, cy - r * 0.5, r * 0.36, r * 0.24, -0.6, 0, Math.PI * 2);
117 |   g.fill();
118 | 
```

鏡面ハイライト（左上の白い光）。
- L111–113: 中心が白く、外側が透明になる放射グラデーション。
- L116: `ellipse(中心x, 中心y, 横半径, 縦半径, 傾き, 開始角, 終了角)` で斜めに傾けた楕円を描く。

**L119–122**

```ts
119 |   cache.set(key, c);
120 |   return c;
121 | }
122 | 
```

描き終わった canvas をキャッシュに保存して返す。

## つながった結晶の絵を作る crystalSprite

**L123–226**

```ts
123 | /** 結晶の形の種類の数（向きの組み合わせごと） */
124 | export const CRYSTAL_VARIANTS = 12;
125 | /** 結晶の絵は、角がはみ出せるようマスより大きく作る（マスの幅に対する倍率） */
126 | export const CRYSTAL_SCALE = 1 + OVERHANG * 2 + 0.04;
127 | /** 覚えておく結晶の絵の上限。形の種類が多いので、古いものから捨てる */
128 | const CRYSTAL_CACHE = 400;
129 | const crystals = new Map<string, HTMLCanvasElement>();
130 | 
131 | /**
132 |  * つながった宝石の1マスぶん。丸い宝石が固まって、いびつな結晶になった姿。
133 |  * variant で形が変わる。絵は CRYSTAL_SCALE 倍の大きさで、中央がマスにあたる。
134 |  */
135 | export function crystalSprite(color: number, mask: number, variant: number, size: number): HTMLCanvasElement {
136 |   const key = `${color}/${mask}/${variant}@${size}`;
137 |   const hit = crystals.get(key);
138 |   if (hit) return hit;
139 | 
140 |   const c = document.createElement('canvas');
141 |   c.width = c.height = Math.ceil(size * CRYSTAL_SCALE);
142 |   const g = c.getContext('2d')!;
143 |   const st = gemStyle(color);
144 |   const rand = seeded(variant * 977 + mask * 131 + color * 17 + 1);
145 |   const { points, seam } = crystalOutline(mask, rand);
146 |   // 以降はマスの中心が原点、1マスが size の座標で描く
147 |   g.translate(c.width / 2, c.height / 2);
148 |   const pts = points.map(([x, y]) => ({ x: x * size, y: y * size }));
149 |   g.lineJoin = 'miter';
150 | 
151 |   g.fillStyle = st.mid;
152 |   g.beginPath();
153 |   pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
154 |   g.closePath();
155 |   g.fill();
156 |   // 中心から外へ向かうカット面。左上ほど明るく、面ごとに明るさをばらつかせて粗い割れ口に見せる
157 |   const mx = (rand() - 0.5) * size * 0.12;
158 |   const my = (rand() - 0.5) * size * 0.12;
159 |   pts.forEach((p, i) => {
160 |     const q = pts[(i + 1) % pts.length];
161 |     const a = Math.atan2((p.y + q.y) / 2 - my, (p.x + q.x) / 2 - mx);
162 |     const lit = Math.max(-1, Math.min(1, Math.cos(a + Math.PI * 0.75) + (rand() - 0.5) * 0.9));
163 |     g.globalAlpha = lit > 0 ? 0.12 + 0.68 * lit : -0.68 * lit;
164 |     g.fillStyle = lit > 0 ? st.light : st.dark;
165 |     g.beginPath();
166 |     g.moveTo(mx, my);
167 |     g.lineTo(p.x, p.y);
168 |     g.lineTo(q.x, q.y);
169 |     g.closePath();
170 |     g.fill();
171 |   });
172 |   g.globalAlpha = 1;
173 |   // 稜線
174 |   g.strokeStyle = 'rgba(255,255,255,0.3)';
175 |   g.lineWidth = Math.max(1, size * 0.018);
176 |   g.beginPath();
177 |   for (const p of pts) {
178 |     g.moveTo(mx, my);
179 |     g.lineTo(p.x, p.y);
180 |   }
181 |   g.stroke();
182 | 
183 |   // 中央の面は丸い宝石と同じ角数（形がいびつでも色を見分けられるように）
184 |   const table = Array.from({ length: st.facets }, (_, i) => {
185 |     const a = st.turn + (i / st.facets) * Math.PI * 2;
186 |     const r = size * (0.2 + (rand() - 0.5) * 0.04);
187 |     return { x: Math.cos(a) * r, y: Math.sin(a) * r };
188 |   });
189 |   g.beginPath();
190 |   table.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
191 |   g.closePath();
192 |   g.fillStyle = st.mid;
193 |   g.fill();
194 |   const tr = size * 0.2;
195 |   const shine = g.createLinearGradient(-tr, -tr, tr, tr);
196 |   shine.addColorStop(0, 'rgba(255,255,255,0.72)');
197 |   shine.addColorStop(1, 'rgba(255,255,255,0.08)');
198 |   g.fillStyle = shine;
199 |   g.fill();
200 |   g.strokeStyle = 'rgba(255,255,255,0.6)';
201 |   g.stroke();
202 | 
203 |   // 縁取りは外側だけ。暗い縁の内側に、左上を向いた辺だけ細い光を入れて刃のように見せる
204 |   pts.forEach((p, i) => {
205 |     if (seam[i]) return;
206 |     const q = pts[(i + 1) % pts.length];
207 |     g.strokeStyle = st.dark;
208 |     g.lineWidth = Math.max(1, size * 0.035);
209 |     g.beginPath();
210 |     g.moveTo(p.x, p.y);
211 |     g.lineTo(q.x, q.y);
212 |     g.stroke();
213 |     if (q.y - p.y - (q.x - p.x) >= 0) return;
214 |     g.strokeStyle = 'rgba(255,255,255,0.75)';
215 |     g.lineWidth = Math.max(1, size * 0.016);
216 |     g.beginPath();
217 |     g.moveTo(p.x * 0.94, p.y * 0.94);
218 |     g.lineTo(q.x * 0.94, q.y * 0.94);
219 |     g.stroke();
220 |   });
221 | 
222 |   if (crystals.size >= CRYSTAL_CACHE) crystals.delete(crystals.keys().next().value!);
223 |   crystals.set(key, c);
224 |   return c;
225 | }
226 | 
```

つながった宝石は、丸い形をやめて、いびつな結晶として描く。
- `mask` … どの向きがつながっているか（0〜15）。`variant` … 形の番号（0〜11）。同じ組み合わせなら同じ絵を使い回し、400枚を超えたら古いものから捨てる。
- 角がマスの外へはみ出すので、絵はマスより大きく作る（`CRYSTAL_SCALE`）。
- L145: 外形を乱数で作る。
- L162: カット面の明るさ。左上ほど明るくし、乱数で面ごとにばらつかせて、割れ口のような粗さを出す。
- L184: 中央の面は、丸い宝石と同じ角数にする。形がいびつでも、色を見分けられる。
- L205: 縁取りは外側だけ。左上を向いた辺には細い光を入れて、刃物のように見せる。

## きらめき drawSparkle

**L227–244**

```ts
227 | /** 4方向のきらめき（スパークル） */
228 | export function drawSparkle(g: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number): void {
229 |   if (alpha <= 0) return;
230 |   g.save();
231 |   g.globalAlpha = alpha;
232 |   g.fillStyle = '#ffffff';
233 |   g.beginPath();
234 |   const s = size;
235 |   const w = size * 0.18;
236 |   g.moveTo(x, y - s);
237 |   g.quadraticCurveTo(x + w, y - w, x + s, y);
238 |   g.quadraticCurveTo(x + w, y + w, x, y + s);
239 |   g.quadraticCurveTo(x - w, y + w, x - s, y);
240 |   g.quadraticCurveTo(x - w, y - w, x, y - s);
241 |   g.fill();
242 |   g.restore();
243 | }
244 | 
```

十字形の光（✦）を描く関数。宝石がときどき光るときや、消去時の光の粒に使う。
- `g` は描き込む先のコンテキスト。宝石の絵ではなく、メインの画面に直接描く。
- L229: 完全に透明なら描かない。
- L230 と L242: `save()` で今の描画設定（透明度など）を保存し、`restore()` で元に戻す。途中で変えた `globalAlpha` がほかの描画に影響しないようにする定番の書き方。
- L231: `globalAlpha` … これ以降に描くものの不透明度。
- L236–240: 上→右→下→左→上 と、`quadraticCurveTo`（2次ベジェ曲線）で内側にくびれた線でつなぐ。制御点を中心近く（`w` だけずらした点）に置くので、4本のトゲが鋭く伸びた形になる。

**L245–248**

```ts
245 | export function clearGemCache(): void {
246 |   cache.clear();
247 |   crystals.clear();
248 | }
```

`clearGemCache()` … キャッシュを空にする。画面サイズが変わったとき、古い大きさの絵を捨てて描き直させるために使う。
