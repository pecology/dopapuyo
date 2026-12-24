# src/render/renderer.ts

画面に盤面を描くファイル。毎フレーム（1秒に約60回）`render()` が呼ばれ、そのたびに画面を消して全部描き直す。

担当していること:
- 盤面・操作中のペア・置き先プレビュー・ネクストの描画
- 1手ぶんのアニメーション（落下 → 消去 → 落下…）を、経過時間から「今どの瞬間か」を計算して描く
- 砕ける破片、連鎖数のポップアップ、画面揺れ、フラッシュ、中央の大きな文字（バナー）
- タッチ位置から列を求める計算

**座標の約束**: ここでは2種類の座標が出てくる。
- 盤面の座標（`x` 列、`y` 段。y は下が0）
- 画面のピクセル座標（左上が0、下に行くほど大きい）

`cellX` / `cellY` が盤面の座標を画面の座標に変換する。

**L1–18**

```ts
  1 | import { COLS, CONFIG, DEATH_COL, VISIBLE_ROWS } from '../config';
  2 | import { bondKey, splitGroups, type Bond, type Cell, type FusedGroup } from '../core/bonds';
  3 | import type { ChainStep } from '../core/chain';
  4 | import type { TurnClock } from '../core/clock';
  5 | import { CHILD_DX, Field, clampPlacement, type Move, type Rotation } from '../core/field';
  6 | import type { TurnResult } from '../core/game';
  7 | import type { Pair } from '../core/tsumo';
  8 | import {
  9 |   CRYSTAL_VARIANTS,
 10 |   clearGemCache,
 11 |   crystalSprite,
 12 |   drawSparkle,
 13 |   gemSprite,
 14 |   gemStyle,
 15 |   type Crystal,
 16 | } from './gems';
 17 | import { centroid, shatter, type Point } from './shapes';
 18 | 
```

必要なものを読み込む。盤面の寸法、連鎖・1手の結果の型、盤面クラス、宝石の絵を作る関数など。

## 描画に渡すデータの型

**L19–27**

```ts
 19 | export interface TurnAnimation {
 20 |   turn: TurnResult;
 21 |   /** 設置前の盤面 */
 22 |   before: Field;
 23 |   /** frames[0]: 設置直後 / frames[i]: i連鎖目の消去・落下後 */
 24 |   frames: Field[];
 25 |   clock: TurnClock;
 26 | }
 27 | 
```

`TurnAnimation` … 再生中の1手ぶんのアニメーション。
- `turn` … `Game.place()` が返した結果（時刻表つき）。
- `before` … 置く前の盤面。
- `frames` … 各段階の盤面のスナップショット。`frames[0]` が置いた直後、`frames[1]` が1連鎖目を消して詰めた後…。`main.ts` が作って渡す。
- `clock` … どこまで進んだか（`core/clock.ts`）。連鎖の速さや早送りはここに反映される。

**L28–32**

```ts
 28 | export interface Cursor {
 29 |   x: number;
 30 |   rot: Rotation;
 31 | }
 32 | 
```

`Cursor` … 操作中ペアの位置（軸ぷよの列）と向き。

**L33–44**

```ts
 33 | export interface RenderState {
 34 |   field: Field;
 35 |   anim: TurnAnimation | null;
 36 |   current: Pair | null;
 37 |   cursor: Cursor;
 38 |   nexts: Pair[];
 39 |   /** 置き先プレビューを出すか */
 40 |   ghost: boolean;
 41 |   /** 指が盤面の外にあり、離すとキャンセルになる */
 42 |   cancelHint: boolean;
 43 | }
 44 | 
```

`RenderState` … `render()` に毎フレーム渡す「今描くべきもの」一式。描画クラスはゲームの状態を自分では持たず、毎回これを受け取って描くだけにしている。
- `anim` … 再生中のアニメーション。なければ `null`（静止状態）。
- `current` … 操作中のペア。ゲームが終わっていれば `null`。
- `ghost` … 置き先プレビューを出すか。
- `cancelHint` … 「× 離すとキャンセル」を出すか。

**L45–63**

```ts
 45 | interface Particle {
 46 |   x: number;
 47 |   y: number;
 48 |   vx: number;
 49 |   vy: number;
 50 |   life: number;
 51 |   maxLife: number;
 52 |   size: number;
 53 |   color: string;
 54 |   kind: 'shard' | 'spark' | 'glass';
 55 |   rot: number;
 56 |   vr: number;
 57 |   /** ガラスの破片の形（重心が原点、px） */
 58 |   shape?: Point[];
 59 |   /** ガラスの破片が裏返りながら回る角度と速さ */
 60 |   tumble?: number;
 61 |   vt?: number;
 62 | }
 63 | 
```

`Particle` … 破片や光の粒1つぶん。
- `x, y` 位置、`vx, vy` 速度（1秒あたりのピクセル）。
- `life` 経過秒、`maxLife` 寿命。寿命が来たら消す。
- `kind` … `'glass'`（割れたガラスの破片）、`'shard'`（細かい粉、重力で落ちる）、`'spark'`（白い光、ふわっと上がる）。
- `rot, vr` … 破片の回転角と回転速度。

**L64–72**

```ts
 64 | interface Popup {
 65 |   x: number;
 66 |   y: number;
 67 |   chain: number;
 68 |   score: number;
 69 |   born: number;
 70 |   allClearBonus: boolean;
 71 | }
 72 | 
```

`Popup` … 「3連鎖 +1,280」のような浮かび上がる文字。`born` は出た時刻。

## 噛み合う演出の型と時間

**L73–91**

```ts
 73 | /** 噛み合う瞬間の演出。born は噛み合い始めた時刻 */
 74 | interface Fusion {
 75 |   group: FusedGroup;
 76 |   born: number;
 77 |   /** 継ぎ目ごとに噴き出す結晶の針。角度・長さ（マス単位）・太さは毎回ばらばら */
 78 |   needles: { angle: number; length: number; width: number }[][];
 79 | }
 80 | 
 81 | /** 離れた位置から噛み合うまでの時間 */
 82 | const FUSE_SNAP_MS = 50;
 83 | /** 噛み合った後の光と針が消えるまでの時間 */
 84 | const FUSE_GLOW_MS = 300;
 85 | /** 針が伸びきるまでの時間 */
 86 | const NEEDLE_MS = 45;
 87 | /** 消えるとき、ひびが走ってから砕けるまで（消去演出の時間に対する割合） */
 88 | const CRACK = 0.35;
 89 | /** 破片の数の上限。大連鎖でも重くならないよう、古いものから消す */
 90 | const MAX_PARTICLES = 500;
 91 | 
```

`Fusion` … 同じ色が噛み合って結晶になる演出1つぶん。どのかたまりか（`group`、`core/bonds.ts`）、始まった時刻、継ぎ目から噴き出す針の形（`needles`）。
- `FUSE_SNAP_MS = 50` … 少し離れた位置から「ガキッ」と噛み合うまでの時間。
- `FUSE_GLOW_MS = 300` … 噛み合った後の光と針が消えるまで。
- `NEEDLE_MS = 45` … 針が伸びきるまで。短いほど鋭く刺さる感じになる。
- `CRACK = 0.35` … 消えるとき、ひびが走ってから砕けるまで。消去演出（`CHAIN_POP_MS`）の35%。
- `MAX_PARTICLES = 500` … 破片の数の上限。大連鎖でもカクつかないようにする。

どれも盤面に重ねるだけなので、待ち時間は増えない。

**L92–99**

```ts
 92 | /** 盤面の上の操作ペア表示エリア（軸ぷよは常に中段） */
 93 | const SPAWN_ROWS = 3;
 94 | const NEXT_W = 1.7;
 95 | const GAP = 0.4;
 96 | const PAD = 0.3;
 97 | 
 98 | const key = (x: number, y: number) => y * COLS + x;
 99 | 
```

単位はすべて「マス何個ぶん」。
- `SPAWN_ROWS = 3` … 盤面の上にある、操作中ペアを表示する3段ぶんの空間。軸ぷよを中段に固定するために3段ある。
- `NEXT_W = 1.7` … ネクスト列の幅。
- `GAP = 0.4` … 盤面とネクストの間の隙間。
- `PAD = 0.3` … 周りの余白。
- `key` … (x, y) を1つの数値にする関数（`field.ts` と同じ考え方）。

## Renderer クラスの状態

**L100–124**

```ts
100 | export class Renderer {
101 |   private g: CanvasRenderingContext2D;
102 |   private dpr = 1;
103 |   private w = 0;
104 |   private h = 0;
105 |   /** 1マスの大きさ（CSS px） */
106 |   s = 32;
107 |   private fx = 0;
108 |   private fy = 0;
109 |   private nx = 0;
110 |   private particles: Particle[] = [];
111 |   private popups: Popup[] = [];
112 |   private fusions: Fusion[] = [];
113 |   /** マスごとに覚えておく結晶の形の番号。かたまりの形には、その最初のマスの番号を使う */
114 |   private variants = new Map<number, number>();
115 |   /** 消えているマスのひびの入り方。砕けた破片と同じ形 */
116 |   private cracks = new Map<number, Point[][]>();
117 |   private shakeUntil = 0;
118 |   private shakeAmp = 0;
119 |   private flashUntil = 0;
120 |   private flashStart = 0;
121 |   private bannerText = '';
122 |   private bannerUntil = 0;
123 |   private bannerStart = 0;
124 | 
```

- `g` … 描画用のコンテキスト。
- `dpr` … **デバイスピクセル比**。スマホや高解像度ディスプレイでは、CSS の 1px が実際には 2〜3 ピクセルある。canvas をその倍率で大きく作っておかないとぼやけるので、この値を使う。
- `w, h` … canvas の CSS 上の幅と高さ。
- `s` … 1マスの大きさ（CSS px）。画面サイズから毎回計算する。
- `fx, fy` … 盤面の左上の位置。`nx` … ネクスト列の左端。
- 以降はエフェクト用: 粒の一覧、ポップアップの一覧、揺れの終了時刻と強さ、フラッシュの開始・終了時刻、バナーの文字と表示期間。

**L125–129**

```ts
125 |   constructor(private canvas: HTMLCanvasElement) {
126 |     this.g = canvas.getContext('2d')!;
127 |     this.resize();
128 |   }
129 | 
```

コンストラクタ。`private canvas` と書くと、引数をそのまま private プロパティにする省略記法。描画コンテキストを取って、最初のレイアウト計算をする。

## 画面サイズに合わせる resize

**L130–147**

```ts
130 |   resize(): void {
131 |     const rect = this.canvas.getBoundingClientRect();
132 |     this.dpr = Math.min(window.devicePixelRatio || 1, 2);
133 |     this.w = rect.width;
134 |     this.h = rect.height;
135 |     this.canvas.width = Math.round(rect.width * this.dpr);
136 |     this.canvas.height = Math.round(rect.height * this.dpr);
137 |     const unitsW = COLS + GAP + NEXT_W + PAD * 2;
138 |     const unitsH = VISIBLE_ROWS + SPAWN_ROWS + PAD * 2;
139 |     this.s = Math.max(8, Math.floor(Math.min(this.w / unitsW, this.h / unitsH)));
140 |     const contentW = this.s * (COLS + GAP + NEXT_W);
141 |     const contentH = this.s * (VISIBLE_ROWS + SPAWN_ROWS);
142 |     this.fx = Math.round((this.w - contentW) / 2);
143 |     this.fy = Math.round((this.h - contentH) / 2 + this.s * SPAWN_ROWS);
144 |     this.nx = this.fx + this.s * (COLS + GAP);
145 |     clearGemCache();
146 |   }
147 | 
```

画面サイズが変わるたびに呼ばれる（`main.ts` の `ResizeObserver`）。
- L131: `getBoundingClientRect()` で canvas が画面上で実際に何px×何pxで表示されているかを取る。
- L132: デバイスピクセル比。上限2にしているのは、3倍の端末でも描画が重くなりすぎないため。
- L135–136: canvas の内部の解像度を、表示サイズ×倍率にする。これでくっきり描ける。
- L137–138: 必要な広さを「マス何個ぶん」で計算。横は 盤面6＋隙間＋ネクスト＋余白、縦は 盤面12＋上の3段＋余白。
- L139: 縦横どちらにも収まる最大のマスの大きさ。`Math.floor` で整数にしてにじみを防ぎ、`Math.max(8, ...)` で極端に小さくならないようにする。
- L140–144: 中身全体を画面の中央に置くように、盤面とネクストの位置を決める。`fy` は上の3段ぶん下げた位置。
- L145: マスの大きさが変わったので、宝石の絵を描き直させる。

**L148–152**

```ts
148 |   /** ネクスト列の下端あたり（CSS px、canvas 基準）。1手戻すボタンの配置に使う */
149 |   sideSlot(): { left: number; bottom: number; width: number } {
150 |     return { left: this.nx, bottom: this.fy + this.s * VISIBLE_ROWS, width: this.s * NEXT_W };
151 |   }
152 | 
```

`sideSlot()` … ネクスト列の下端の位置。「1手戻す」ボタン（HTMLのボタン）を canvas の上に重ねて置くとき、どこに置けばいいかを `main.ts` に教える。

**L153–161**

```ts
153 |   /** 盤面から十分離れた位置か（ここで離すとキャンセル）。上方向は子ぷよの向き操作に使うので含めない */
154 |   isOutside(clientX: number, clientY: number): boolean {
155 |     const rect = this.canvas.getBoundingClientRect();
156 |     const x = clientX - rect.left;
157 |     const y = clientY - rect.top;
158 |     const s = this.s;
159 |     return x < this.fx - s || x > this.fx + s * (COLS + 1) || y > this.fy + s * (VISIBLE_ROWS + 0.5);
160 |   }
161 | 
```

`isOutside()` … タッチ位置が「盤面から十分離れた場所」か。離すとキャンセルになる範囲の判定。
- `clientX/Y` は画面全体での座標なので、canvas の左上を引いて canvas 内の座標にする。
- 盤面の左右に1マス以上はみ出すか、盤面の下端より半マス以上下ならキャンセル範囲。上方向は「子ぷよを上に向ける」フリックに使うので含めない。

**L162–171**

```ts
162 |   /** 画面座標から列（0〜5）を求める。盤面の外なら null */
163 |   columnAt(clientX: number, clientY: number): number | null {
164 |     const rect = this.canvas.getBoundingClientRect();
165 |     const x = clientX - rect.left;
166 |     const y = clientY - rect.top;
167 |     if (y < this.fy - this.s * SPAWN_ROWS - this.s || y > this.fy + this.s * VISIBLE_ROWS + this.s) return null;
168 |     if (x < this.fx - this.s * 0.6 || x > this.fx + this.s * (COLS + 0.2)) return null;
169 |     return Math.min(COLS - 1, Math.max(0, Math.floor((x - this.fx) / this.s)));
170 |   }
171 | 
```

`columnAt()` … タッチ位置が何列目か。盤面から大きく外れていれば `null`（反応しない）。
- L167: 縦は、上の3段エリアのさらに1マス上から、盤面の下1マスまでを受け付ける。
- L168: 横は、盤面の少し外側まで受け付ける（端の列を押しやすくするため）。
- L169: `(x - 盤面の左端) / マスの大きさ` を切り捨てると列番号。0〜5 の範囲に収める。

**L172–178**

```ts
172 |   private cellX(x: number): number {
173 |     return this.fx + x * this.s;
174 |   }
175 |   private cellY(y: number): number {
176 |     return this.fy + (VISIBLE_ROWS - 1 - y) * this.s;
177 |   }
178 | 
```

盤面座標 → 画面座標の変換。
- `cellX(x)` … 列 x の左端。
- `cellY(y)` … 段 y の上端。y は下が0なので、`(12 - 1 - y)` で上下をひっくり返している。

## エフェクトのきっかけ onPop

**L179–193**

```ts
179 |   // ---------- エフェクトのきっかけ（アプリから呼ぶ） ----------
180 | 
181 |   /** rate は連鎖の速さ。砕ける瞬間を、消える演出に合わせるのに使う */
182 |   onPop(step: ChainStep, now: number, rate = 1): void {
183 |     const wait = (CONFIG.CHAIN_POP_MS * CRACK) / rate / 1000;
184 |     this.cracks.clear();
185 |     const s = this.s;
186 |     let sx = 0;
187 |     let sy = 0;
188 |     step.cleared.forEach((c, i) => {
189 |       const px = this.cellX(c.x) + s / 2;
190 |       const py = this.cellY(c.y) + s / 2;
191 |       sx += px;
192 |       sy += py;
193 |       const st = gemStyle(step.clearedColors[i]);
```

1連鎖ぶんが消える瞬間に `main.ts` から呼ばれ、破片・ポップアップ・揺れ・フラッシュを仕込む。実際に動かして描くのは毎フレームの `render()`。
- L186–187: 消えたマスの位置の合計（あとで平均＝中心を出し、ポップアップの位置にする）。
- L188: 消えたマスを1つずつ処理。
- L189–190: そのマスの中心の画面座標。

**L194–218**

```ts
194 |       const pieces = shatter(Math.random);
195 |       this.cracks.set(key(c.x, c.y), pieces);
196 |       const power = 1 + Math.min(step.chain, 12) * 0.06;
197 |       for (const piece of pieces) {
198 |         const [mx, my] = centroid(piece);
199 |         // 割れた所から外へ。外側の破片ほど勢いよく飛ぶ
200 |         const a = Math.atan2(my, mx) + (Math.random() - 0.5) * 0.7;
201 |         const v = s * (2 + Math.hypot(mx, my) * 11 + Math.random() * 3) * power;
202 |         this.particles.push({
203 |           x: px + mx * s,
204 |           y: py + my * s,
205 |           vx: Math.cos(a) * v,
206 |           vy: Math.sin(a) * v - s * 2.4,
207 |           life: -wait,
208 |           maxLife: 0.45 + Math.random() * 0.4,
209 |           size: 0,
210 |           color: [st.light, st.mid, st.mid, st.dark][Math.floor(Math.random() * 4)],
211 |           kind: 'glass',
212 |           rot: 0,
213 |           vr: (Math.random() - 0.5) * 16,
214 |           shape: piece.map(([x, y]): Point => [(x - mx) * s, (y - my) * s]),
215 |           tumble: 0,
216 |           vt: 6 + Math.random() * 16,
217 |         });
218 |       }
```

消えた宝石を、ガラスのように割って飛ばす。
- L194: 割れ方を乱数で作る（`render/shapes.ts`）。ひびを描くときにも同じ形を使うので、`cracks` に覚えておく。
- L200, L201: 割れた所から外へ飛ばす。外側の破片ほど、連鎖が進むほど勢いよく。
- `life: -wait` … ひびが走っている間は待たせ、砕ける瞬間に飛び出させる。
- `shape` … 破片の形。重心を原点にしておくと、その場で回せる。
- `tumble` / `vt` … 裏返りながら回る角度と速さ。

**L219–253**

```ts
219 |       // 細かいガラスの粉
220 |       const shards = 4 + Math.min(step.chain, 8);
221 |       for (let k = 0; k < shards; k++) {
222 |         const a = Math.random() * Math.PI * 2;
223 |         const v = (2 + Math.random() * 6) * s * power;
224 |         this.particles.push({
225 |           x: px,
226 |           y: py,
227 |           vx: Math.cos(a) * v,
228 |           vy: Math.sin(a) * v - s * 1.2,
229 |           life: -wait,
230 |           maxLife: 0.25 + Math.random() * 0.35,
231 |           size: s * (0.03 + Math.random() * 0.05),
232 |           color: Math.random() < 0.5 ? '#ffffff' : st.light,
233 |           kind: 'shard',
234 |           rot: Math.random() * Math.PI,
235 |           vr: (Math.random() - 0.5) * 20,
236 |         });
237 |       }
238 |       for (let k = 0; k < 2; k++) {
239 |         this.particles.push({
240 |           x: px + (Math.random() - 0.5) * s,
241 |           y: py + (Math.random() - 0.5) * s,
242 |           vx: (Math.random() - 0.5) * s,
243 |           vy: -s * (0.5 + Math.random()),
244 |           life: 0,
245 |           maxLife: 0.5 + Math.random() * 0.3,
246 |           size: s * (0.15 + Math.random() * 0.12),
247 |           color: '#fff',
248 |           kind: 'spark',
249 |           rot: 0,
250 |           vr: 0,
251 |         });
252 |       }
253 |     });
```

- 細かいガラスの粉と、白い光の粒も一緒に飛ばす。

**L254–265**

```ts
254 |     this.particles.splice(0, this.particles.length - MAX_PARTICLES);
255 |     const n = step.cleared.length;
256 |     this.popups.push({ x: sx / n, y: sy / n, chain: step.chain, score: step.score, born: now, allClearBonus: step.allClearBonusApplied });
257 |     // 揺れは控えめに: 連鎖数に比例して少しずつ強くし、上限を低めに抑える
258 |     this.shakeAmp = Math.min(s * 0.16, s * (0.015 + 0.008 * step.chain));
259 |     this.shakeUntil = now + 90 + Math.min(step.chain, 10) * 12;
260 |     if (step.chain >= 7) {
261 |       this.flashStart = now;
262 |       this.flashUntil = now + 90 + step.chain * 8;
263 |     }
264 |   }
265 | 
```

- L256: ポップアップを、消えたマスの中心（平均位置）に出す。
- L258: 揺れの強さ。連鎖数に比例して少しずつ強くし、最大でもマスの16%に抑える。
- L259: 揺れる時間。連鎖数に応じて少し長く（10連鎖で頭打ち）。
- L260–263: 7連鎖以上で画面全体を白く光らせる。

**L266–271**

```ts
266 |   /** 連鎖の落下が終わった。落ちたかたまりが同じ形のままでいるよう、形の番号も一緒に動かす */
267 |   onLand(moves: Move[]): void {
268 |     const moved = moves.map((m) => [key(m.x, m.toY), this.variant(key(m.x, m.fromY))] as const);
269 |     for (const [k, v] of moved) this.variants.set(k, v);
270 |   }
271 | 
```

`onLand` … 連鎖でかたまりが落ちた後、形の番号を新しい位置へ移す。落ちる前後で結晶の形が変わらないようにするため。

## 噛み合ったとき onFuse

**L272–330**

```ts
272 |   /** 同じ色がつながって結晶になった。塊が大きいほど派手に */
273 |   onFuse(group: FusedGroup, now: number): void {
274 |     const s = this.s;
275 |     const power = Math.min(1, (group.cells.length - 1) / 4);
276 |     // かたまりごと結晶し直す
277 |     for (const c of group.cells) this.variants.set(key(c.x, c.y), Math.floor(Math.random() * CRYSTAL_VARIANTS));
278 |     const needles = group.bonds.map((b) => {
279 |       const along = b.x === b.px ? 0 : Math.PI / 2;
280 |       return Array.from({ length: 9 + Math.round(power * 5) }, (_, i) => {
281 |         // 最初の2本は継ぎ目に沿ってまっすぐ長く、残りは継ぎ目の向きに寄せてばらばらに
282 |         const main = i < 2;
283 |         const spread = main ? 0.12 : 1.9;
284 |         return {
285 |           angle: along + (i % 2) * Math.PI + (Math.random() - 0.5) * spread,
286 |           length: main ? 1.15 + Math.random() * 0.35 + power * 0.6 : 0.4 + Math.random() * (0.55 + power * 0.5),
287 |           width: main ? 0.05 : 0.02 + Math.random() * 0.03,
288 |         };
289 |       });
290 |     });
291 |     this.fusions.push({ group, born: now, needles });
292 |     const st = gemStyle(group.color);
293 |     for (const b of group.bonds) {
294 |       const { x, y } = this.seamCenter(b);
295 |       // 継ぎ目に沿って破片が飛ぶ
296 |       const along = b.x === b.px ? 0 : Math.PI / 2;
297 |       const count = 5 + Math.round(power * 5);
298 |       for (let i = 0; i < count; i++) {
299 |         const a = along + (i % 2) * Math.PI + (Math.random() - 0.5) * 0.9;
300 |         const v = s * (2.2 + Math.random() * 3) * (0.8 + power * 0.5);
301 |         this.particles.push({
302 |           x,
303 |           y,
304 |           vx: Math.cos(a) * v,
305 |           vy: Math.sin(a) * v,
306 |           // life が負の間は、噛み合うまで待っている
307 |           life: -FUSE_SNAP_MS / 1000,
308 |           maxLife: 0.18 + Math.random() * 0.16,
309 |           size: s * (0.05 + Math.random() * 0.07),
310 |           color: i % 3 === 0 ? '#ffffff' : st.light,
311 |           kind: 'shard',
312 |           rot: Math.random() * Math.PI,
313 |           vr: (Math.random() - 0.5) * 24,
314 |         });
315 |       }
316 |     }
317 |     // 連鎖の揺れより強くはしない
318 |     if (now >= this.shakeUntil) {
319 |       this.shakeAmp = s * (0.02 + 0.025 * power);
320 |       this.shakeUntil = now + FUSE_SNAP_MS + 50;
321 |     }
322 |   }
323 | 
324 |   private seamCenter(b: Bond): { x: number; y: number } {
325 |     return {
326 |       x: (this.cellX(b.x) + this.cellX(b.px)) / 2 + this.s / 2,
327 |       y: (this.cellY(b.y) + this.cellY(b.py)) / 2 + this.s / 2,
328 |     };
329 |   }
330 | 
```

`main.ts` が、着地して新しいつながりができた瞬間に呼ぶ。
- L275: かたまりが大きいほど派手にする（2個で0.25、5個以上で1）。
- L277: 形の番号を乱数で選び直す。くっつくたびに、全体が結晶し直して見える。
- L278: 継ぎ目から噴き出す針を決める。最初の2本は継ぎ目に沿って長く、残りは角度も長さもばらばら。
- 継ぎ目に沿って破片も飛ばす。`life` をマイナスから始めて、噛み合う瞬間まで待たせる。
- 連鎖の揺れの最中でなければ、画面を少しだけ揺らす。

`seamCenter` … つながった2マスのちょうど真ん中の位置。

**L331–336**

```ts
331 |   banner(text: string, now: number, ms = 900): void {
332 |     this.bannerText = text;
333 |     this.bannerStart = now;
334 |     this.bannerUntil = now + ms;
335 |   }
336 | 
```

`banner()` … 画面中央に大きな文字を一定時間出す（「ALL CLEAR」「CLEAR!」「+5秒」など）。`ms = 900` は省略時の表示時間。

**L337–346**

```ts
337 |   clearEffects(): void {
338 |     this.particles = [];
339 |     this.popups = [];
340 |     this.fusions = [];
341 |     this.cracks.clear();
342 |     this.shakeUntil = 0;
343 |     this.flashUntil = 0;
344 |     this.bannerUntil = 0;
345 |   }
346 | 
```

`clearEffects()` … エフェクトを全部消す。リトライや1手戻すのときに、前の破片が残らないようにする。

## 毎フレームの描画 render

**L347–354**

```ts
347 |   // ---------- 描画 ----------
348 | 
349 |   render(st: RenderState, now: number, dt: number): void {
350 |     const g = this.g;
351 |     g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
352 |     g.clearRect(0, 0, this.w, this.h);
353 |     this.fusions = this.fusions.filter((f) => now - f.born < FUSE_SNAP_MS + FUSE_GLOW_MS);
354 | 
```

- 引数: 描くもの `st`、現在時刻 `now`（ミリ秒）、前のフレームからの経過時間 `dt`。
- L351: `setTransform(dpr, 0, 0, dpr, 0, 0)` で「以降の座標をすべて dpr 倍する」設定にする。これで、この後は CSS px で考えて描くだけで高解像度に描ける。
- L352: 前のフレームの絵を全部消す。

**L355–364**

```ts
355 |     let ox = 0;
356 |     let oy = 0;
357 |     if (now < this.shakeUntil) {
358 |       const k = (this.shakeUntil - now) / 250;
359 |       ox = (Math.random() - 0.5) * this.shakeAmp * Math.min(1, k) * 2;
360 |       oy = (Math.random() - 0.5) * this.shakeAmp * Math.min(1, k) * 2;
361 |     }
362 |     g.save();
363 |     g.translate(ox, oy);
364 | 
```

画面揺れ。
- L358: 揺れの残り時間から、終わりに近づくほど弱める係数を作る。
- L359–360: 毎フレームランダムな方向に少しずらす量。
- L362–363: `save()` で設定を保存してから `translate` で全体をずらす。これ以降に描くものがすべてずれる＝画面が揺れて見える。

**L365–378**

```ts
365 |     this.drawWell(now);
366 | 
367 |     // 盤面
368 |     g.save();
369 |     g.beginPath();
370 |     // 上は落ちてくるぷよを隠すため盤面どおり。横と下は、結晶の角や針が枠から飛び出せるよう広げる
371 |     const out = this.s;
372 |     g.rect(this.fx - out, this.fy, this.s * COLS + out * 2, this.s * VISIBLE_ROWS + out);
373 |     g.clip();
374 |     if (st.anim) this.drawAnimation(st.anim, now);
375 |     else this.drawStatic(st.field, now);
376 |     if (!st.anim && st.ghost && st.current && !st.cancelHint) this.drawGhost(st.field, st.current, st.cursor);
377 |     g.restore();
378 | 
```

- L365: 盤面の背景（枠や窒息マーク）。
- L368–373: **クリッピング**。盤面の四角形を「ここからはみ出した部分は描かない」範囲に設定する。落ちてくるぷよが盤面より上で見えたり、13段目のぷよが見えたりしないようにするため。
- L374–375: アニメーション中ならそれを、そうでなければ静止した盤面を描く。
- L376: 置き先プレビュー。アニメーション中やキャンセル表示中は出さない。
- L377: クリッピングを解除。

**L379–388**

```ts
379 |     // 操作中のペア
380 |     if (!st.anim && st.current) this.drawCurrent(st.current, st.cursor, now);
381 |     if (st.cancelHint) this.drawCancelHint();
382 |     this.drawNext(st.nexts);
383 | 
384 |     this.updateParticles(dt);
385 |     this.drawParticles();
386 |     this.drawPopups(now);
387 |     g.restore();
388 | 
```

- L380: 操作中のペア（盤面の上の3段エリア、クリッピングの外）。
- L381: 「× 離すとキャンセル」。
- L382: ネクスト。
- L384–386: 破片を動かしてから描き、ポップアップを描く。
- L387: 揺れのずらしを解除。

**L389–396**

```ts
389 |     if (now < this.flashUntil) {
390 |       const p = (now - this.flashStart) / (this.flashUntil - this.flashStart);
391 |       g.fillStyle = `rgba(255,255,255,${0.22 * (1 - p)})`;
392 |       g.fillRect(0, 0, this.w, this.h);
393 |     }
394 |     this.drawBanner(now);
395 |   }
396 | 
```

- L389–393: フラッシュ中なら、画面全体に白を重ねる。時間とともに薄くする。揺れの外で描くので、揺れの影響を受けない。
- L394: 中央の大きな文字。

## 盤面の背景 drawWell

**L397–404**

```ts
397 |   private drawWell(now: number): void {
398 |     const g = this.g;
399 |     const s = this.s;
400 |     const x = this.fx;
401 |     const y = this.fy;
402 |     const w = s * COLS;
403 |     const h = s * VISIBLE_ROWS;
404 | 
```

盤面の背景、列の区切り線、窒息マーク、枠を描く。
- L400–403: 盤面の左上 (x, y) と幅・高さを、短い名前の変数に入れておく。

**L405–420**

```ts
405 |     // 宝石箱のベルベット
406 |     const bg = g.createLinearGradient(0, y, 0, y + h);
407 |     bg.addColorStop(0, '#1a1830');
408 |     bg.addColorStop(1, '#100f1f');
409 |     g.fillStyle = bg;
410 |     g.fillRect(x, y, w, h);
411 |     // 列のうっすらした区切り
412 |     g.strokeStyle = 'rgba(180,170,230,0.05)';
413 |     g.lineWidth = 1;
414 |     for (let c = 1; c < COLS; c++) {
415 |       g.beginPath();
416 |       g.moveTo(x + c * s + 0.5, y);
417 |       g.lineTo(x + c * s + 0.5, y + h);
418 |       g.stroke();
419 |     }
420 |     // 窒息点のマーク
```

- L406–410: 上から下へ、少しだけ暗くなる縦方向のグラデーションで背景を塗る（宝石箱の内張りのイメージ）。
- L412–419: 列の境目にごく薄い縦線。`+ 0.5` は、1pxの線をピクセルの境目ではなく真ん中に引いてにじませないための小技。

**L421–431**

```ts
421 |     const dx = this.cellX(DEATH_COL) + s / 2;
422 |     const dy = this.cellY(VISIBLE_ROWS - 1) + s / 2;
423 |     const r = s * 0.18;
424 |     g.strokeStyle = `rgba(255,110,140,${0.35 + 0.1 * Math.sin(now / 400)})`;
425 |     g.lineWidth = Math.max(1.5, s * 0.05);
426 |     g.beginPath();
427 |     g.moveTo(dx - r, dy - r);
428 |     g.lineTo(dx + r, dy + r);
429 |     g.moveTo(dx + r, dy - r);
430 |     g.lineTo(dx - r, dy + r);
431 |     g.stroke();
```

窒息点（3列目12段目）の × マーク。
- L421–423: マスの中心と、× の大きさ。
- L424: 不透明度を `Math.sin(now / 400)` で時間とともに揺らし、ゆっくり明滅させる。
- L426–431: 2本の斜め線で × を描く。

**L432–445**

```ts
432 |     // 枠
433 |     g.strokeStyle = 'rgba(214,190,140,0.55)';
434 |     g.lineWidth = 1.5;
435 |     g.strokeRect(x - 1, y - 1, w + 2, h + 2);
436 |     // 出現エリアの床線
437 |     g.strokeStyle = 'rgba(214,190,140,0.18)';
438 |     g.setLineDash([3, 5]);
439 |     g.beginPath();
440 |     g.moveTo(x, y - 0.5);
441 |     g.lineTo(x + w, y - 0.5);
442 |     g.stroke();
443 |     g.setLineDash([]);
444 |   }
445 | 
```

- L433–435: 盤面の外枠。くすんだ金色。
- L437–443: 盤面の上端に点線。`setLineDash([3, 5])` は「3px描いて5px空ける」点線の設定。使い終わったら `setLineDash([])` で実線に戻す。

## 結晶を描く

**L446–479**

```ts
446 |   /** 1個だけのぷよ。(px, py) はマスの左上 */
447 |   private drawGem(color: number, px: number, py: number, scale = 1, alpha = 1): void {
448 |     this.drawCrystal(gemSprite(color, Math.round(this.s * this.dpr)), px, py, scale, alpha);
449 |   }
450 | 
451 |   /** (px, py) は、かたまりの一番左の列・一番上の段のマスの左上 */
452 |   private drawCrystal(c: Crystal, px: number, py: number, scale = 1, alpha = 1, s = this.s): void {
453 |     const g = this.g;
454 |     const w = (c.cols + c.margin * 2) * s;
455 |     const h = (c.rows + c.margin * 2) * s;
456 |     if (alpha !== 1) g.globalAlpha = alpha;
457 |     g.drawImage(
458 |       c.image,
459 |       px - c.margin * s + (w * (1 - scale)) / 2,
460 |       py - c.margin * s + (h * (1 - scale)) / 2,
461 |       w * scale,
462 |       h * scale,
463 |     );
464 |     if (alpha !== 1) g.globalAlpha = 1;
465 |   }
466 | 
467 |   /** つながったかたまりを1つの結晶として描く。dx, dy は本来の位置からのずれ（px） */
468 |   private drawGroup(color: number, cells: Cell[], dx = 0, dy = 0, alpha = 1): void {
469 |     const left = Math.min(...cells.map((c) => c.x));
470 |     const top = Math.max(...cells.map((c) => c.y));
471 |     const size = Math.round(this.s * this.dpr);
472 |     const shape = cells.map((c): Point => [c.x - left, top - c.y]);
473 |     const sprite =
474 |       cells.length === 1
475 |         ? gemSprite(color, size)
476 |         : crystalSprite(color, shape, this.variant(key(cells[0].x, cells[0].y)), size);
477 |     this.drawCrystal(sprite, this.cellX(left) + dx, this.cellY(top) + dy, 1, alpha);
478 |   }
479 | 
```

- `drawGem` … 1個だけのぷよ。`scale` は大きさの倍率、`alpha` は不透明度（置き先プレビューは半透明）。
- `drawCrystal` … 結晶の絵を貼る。絵には角がはみ出すための余白（`margin`）があるので、その分だけ左上へずらす。拡大・縮小しても中心はずれない。
- `drawGroup` … つながったかたまりを1つの結晶として描く。いちばん左の列と上の段を基準にマスの並びを直し、`crystalSprite` に渡す。形の番号は、かたまりの最初のマスのものを使う。

## 静止した盤面 drawStatic

**L480–520**

```ts
480 |   private drawStatic(field: Field, now: number, skip = new Set<number>(), popping?: Map<number, number>): void {
481 |     const skipped = (x: number, y: number) => skip.has(key(x, y));
482 |     // 噛み合う直前: まだつながっていない継ぎ目と、動いてきたマスが相手から離れているずれ
483 |     const cut = new Set<string>();
484 |     const shift = new Map<number, { dx: number; dy: number }>();
485 |     for (const f of this.fusions) {
486 |       const t = (now - f.born) / FUSE_SNAP_MS;
487 |       if (t >= 1) continue;
488 |       const gap = this.s * 0.18 * (1 - t * t * t * t);
489 |       for (const b of f.group.bonds) {
490 |         cut.add(bondKey(b, { x: b.px, y: b.py }));
491 |         const o = shift.get(key(b.x, b.y)) ?? { dx: 0, dy: 0 };
492 |         shift.set(key(b.x, b.y), { dx: o.dx - (b.px - b.x) * gap, dy: o.dy + (b.py - b.y) * gap });
493 |       }
494 |     }
495 | 
496 |     for (const { color, cells } of splitGroups(field, skipped, cut)) {
497 |       const first = cells[0];
498 |       const p = popping?.get(key(first.x, first.y));
499 |       if (p !== undefined) {
500 |         this.drawPopping(color, cells, p);
501 |         continue;
502 |       }
503 |       const o = cells.map((c) => shift.get(key(c.x, c.y))).find((v) => v) ?? { dx: 0, dy: 0 };
504 |       this.drawGroup(color, cells, o.dx, o.dy);
505 |       // ときどき走るきらめき
506 |       const phase = ((first.x * 7.13 + first.y * 3.71 + color * 1.9) % 4.7) * 1000;
507 |       const t = (now + phase) % 4200;
508 |       if (t < 260) {
509 |         const a = Math.sin((t / 260) * Math.PI);
510 |         const s = this.s;
511 |         drawSparkle(this.g, this.cellX(first.x) + s * 0.3, this.cellY(first.y) + s * 0.28, s * 0.22, a * 0.9);
512 |       }
513 |     }
514 |     this.drawFusions(field, now, skipped, popping);
515 |   }
516 | 
517 |   private variant(k: number): number {
518 |     return this.variants.get(k) ?? k % CRYSTAL_VARIANTS;
519 |   }
520 | 
```

盤面のぷよを、かたまりごとに描く。アニメーション中は、消える途中のマス（`popping`）と描かないマス（`skip`）を指定して呼ばれる。
- L483: まだ噛み合っていない継ぎ目。ここでは別々の結晶として描く。
- L488: 動いてきたほうを相手から離しておくずれ。`t` を4回掛けるので、はじめはゆっくり、最後に一気に縮んで「ガキッ」とぶつかる。
- L496: 盤面をかたまりに分け（`core/bonds.ts`）、1つずつ描く。
- L499: 消える途中のかたまりなら、専用の描き方をする。
- L506: ときどきキラッと光る演出。位置と色からずらし量を決めるので、光る時刻がばらける。

`variant(k)` … そのマスの形の番号。まだ決まっていなければ、マスの番号から決める（毎回同じになるので、ちらつかない）。

## 噛み合った後の光 drawFusions

**L521–573**

```ts
521 |   /** 噛み合った後の光: かたまり全体の輝きと、継ぎ目から噴き出す結晶の針 */
522 |   private drawFusions(
523 |     field: Field,
524 |     now: number,
525 |     skipped: (x: number, y: number) => boolean,
526 |     popping?: Map<number, number>,
527 |   ): void {
528 |     const g = this.g;
529 |     const s = this.s;
530 |     g.save();
531 |     g.globalCompositeOperation = 'lighter';
532 |     for (const f of this.fusions) {
533 |       const { color, cells, bonds } = f.group;
534 |       const e = now - f.born - FUSE_SNAP_MS;
535 |       const t = e / FUSE_GLOW_MS;
536 |       // 光っている間に消えたり形が変わったりしたら、もう描かない
537 |       const gone = cells.some(
538 |         ({ x, y }) => skipped(x, y) || popping?.has(key(x, y)) || y >= field.height(x) || field.get(x, y) !== color,
539 |       );
540 |       if (t < 0 || t >= 1 || gone) continue;
541 |       const power = Math.min(1, (cells.length - 1) / 4);
542 |       // 同じ絵を加算で重ねて、結晶全体を内側から光らせる
543 |       const a = (1 - t) * (1 - t);
544 |       this.drawGroup(color, cells, 0, 0, a);
545 |       this.drawGroup(color, cells, 0, 0, a * (0.5 + 0.5 * power));
546 |       const grow = Math.min(1, e / NEEDLE_MS);
547 |       bonds.forEach((b, i) => {
548 |         const { x, y } = this.seamCenter(b);
549 |         g.globalAlpha = Math.pow(1 - t, 1.5);
550 |         f.needles[i].forEach((n, k) => {
551 |           g.fillStyle = k < 4 ? '#ffffff' : gemStyle(color).light;
552 |           this.needle(x, y, n.angle, s * n.length * grow, s * n.width);
553 |         });
554 |       });
555 |     }
556 |     g.restore();
557 |   }
558 | 
559 |   /** 根元のすぐ先が一番太く、そこから長く細くとがる結晶の針 */
560 |   private needle(x: number, y: number, angle: number, length: number, width: number): void {
561 |     const g = this.g;
562 |     const cos = Math.cos(angle);
563 |     const sin = Math.sin(angle);
564 |     const k = length * 0.1;
565 |     g.beginPath();
566 |     g.moveTo(x, y);
567 |     g.lineTo(x + cos * k - sin * width, y + sin * k + cos * width);
568 |     g.lineTo(x + cos * length, y + sin * length);
569 |     g.lineTo(x + cos * k + sin * width, y + sin * k - cos * width);
570 |     g.closePath();
571 |     g.fill();
572 |   }
573 | 
```

- L537: 光っている間に、かたまりが消えたり形が変わったりしたら、もう描かない。
- 同じ絵を「足し算」の合成で重ねて、かたまり全体を内側から光らせる。
- L546: 針が伸びる進み具合。
- L550: `onFuse` で決めた針を描く。盤面の枠からはみ出してもよい。

`needle` … 根元のすぐ先が一番太く、そこから長く細くとがる針1本。

## 消える瞬間 drawPopping

**L574–612**

```ts
574 |   /** 消えるかたまり。白いひびが一気に走り、次の瞬間には砕けてなくなる（破片は onPop が飛ばす） */
575 |   private drawPopping(color: number, cells: Cell[], p: number): void {
576 |     const g = this.g;
577 |     const s = this.s;
578 |     if (p < CRACK) this.drawGroup(color, cells);
579 |     for (const c of cells) {
580 |       const cx = this.cellX(c.x) + s / 2;
581 |       const cy = this.cellY(c.y) + s / 2;
582 |       g.save();
583 |       if (p < CRACK) {
584 |         const t = p / CRACK;
585 |         g.translate(cx, cy);
586 |         g.scale(s, s);
587 |         g.strokeStyle = '#ffffff';
588 |         g.globalAlpha = 0.5 + 0.5 * t;
589 |         g.lineWidth = 0.035;
590 |         g.lineJoin = 'miter';
591 |         g.beginPath();
592 |         for (const piece of this.cracks.get(key(c.x, c.y)) ?? []) {
593 |           // ひびは割れた点から外へ伸びていく。縁はなぞらず、割れ目だけを描く
594 |           const crack = piece.length === 3 ? piece : piece.slice(0, 2);
595 |           crack.forEach(([x, y], i) => (i ? g.lineTo(x * t, y * t) : g.moveTo(x * t, y * t)));
596 |         }
597 |         g.stroke();
598 |       } else {
599 |         // 砕けた瞬間の閃光
600 |         const t = (p - CRACK) / (1 - CRACK);
601 |         g.globalCompositeOperation = 'lighter';
602 |         g.globalAlpha = (1 - t) * (1 - t) * 0.7;
603 |         const flash = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.75);
604 |         flash.addColorStop(0, '#ffffff');
605 |         flash.addColorStop(1, 'rgba(255,255,255,0)');
606 |         g.fillStyle = flash;
607 |         g.fillRect(cx - s * 0.75, cy - s * 0.75, s * 1.5, s * 1.5);
608 |       }
609 |       g.restore();
610 |     }
611 |   }
612 | 
```

`p` は 0（消え始め）〜 1（消え終わり）。
- L578: 砕けるまでは、かたまりを1つの結晶のまま描く。
- L584: 割れた点から外へ伸びていく白いひびを重ねる。
- L600: 砕けた後は閃光だけを出す。飛び散る破片は `onPop` が作ったもの。
- `globalCompositeOperation = 'lighter'` … 色を「足し算」で重ねる合成方法。重なるほど明るくなるので、光っている感じが出る。

## 落ちているぷよ drawMovers / drawFalls

**L613–638**

```ts
613 |   private drawMovers(moves: Move[], elapsed: number, msPerRow: number): void {
614 |     for (const m of moves) {
615 |       if (m.vanished) continue;
616 |       const fallen = msPerRow > 0 ? elapsed / msPerRow : Infinity;
617 |       const y = Math.max(m.toY, m.fromY - fallen);
618 |       this.drawGem(m.color, this.cellX(m.x), this.fy + (VISIBLE_ROWS - 1 - y) * this.s);
619 |     }
620 |   }
621 | 
622 |   /** 連鎖の落下。同じ段数だけ落ちるかたまりは、ばらさずに1つの結晶のまま落とす */
623 |   private drawFalls(frame: Field, falls: Move[], elapsed: number): void {
624 |     const drop = new Map(falls.map((m) => [key(m.x, m.fromY), m.fromY - m.toY]));
625 |     const fallen = CONFIG.CHAIN_FALL_MS_PER_ROW > 0 ? elapsed / CONFIG.CHAIN_FALL_MS_PER_ROW : Infinity;
626 |     for (const d of new Set(drop.values())) {
627 |       for (const { color, cells } of splitGroups(frame, (x, y) => drop.get(key(x, y)) !== d)) {
628 |         this.drawGroup(color, cells, 0, Math.min(d, fallen) * this.s);
629 |       }
630 |     }
631 |     // 13段目から落ちてくるぷよは、画面の外にいる間はつながらない
632 |     this.drawMovers(
633 |       falls.filter((m) => m.fromY >= VISIBLE_ROWS),
634 |       elapsed,
635 |       CONFIG.CHAIN_FALL_MS_PER_ROW,
636 |     );
637 |   }
638 | 
```

- `drawMovers` … 1個ずつ落とす。置いたときの2個組に使う。L616 は何段ぶん落ちたか（時間が0の設定なら一瞬で着地）。段が小数になるので、滑らかに落ちる。
- `drawFalls` … 連鎖の落下。同じ段数だけ落ちるものどうしでかたまりに分け、1つの結晶のまま落とす。落ちるたびにばらばらになって見えるのを防ぐ。

## 1手のアニメーション drawAnimation

**L639–648**

```ts
639 |   private drawAnimation(anim: TurnAnimation, now: number): void {
640 |     const e = anim.clock.elapsed;
641 |     const tl = anim.turn.timeline;
642 |     if (e < tl.placeEnd) {
643 |       this.drawStatic(anim.before, now);
644 |       this.g.save();
645 |       this.drawMovers(anim.turn.placeMoves, e, CONFIG.PLACE_FALL_MS_PER_ROW);
646 |       this.g.restore();
647 |       return;
648 |     }
```

経過時間 `e`（`anim.clock.elapsed`）と時刻表を比べて、「今どの場面か」を判定して描く。時間を巻き戻したり飛ばしたりしても、その時刻の絵が正しく描ける作り。
- L642–648: 置いたぷよの落下中。置く前の盤面を描き、その上に落ちているぷよを描く。（L644 と L646 の save/restore は描画設定を変えていないので実質的な意味はなく、消しても動作は変わらない。）

**L649–656**

```ts
649 |     const steps = anim.turn.chain.steps;
650 |     for (let i = 0; i < steps.length; i++) {
651 |       const t = tl.steps[i];
652 |       const frame = anim.frames[i];
653 |       if (e < t.popStart) {
654 |         this.drawStatic(frame, now);
655 |         return;
656 |       }
```

連鎖ごとに場面を判定する。
- L651–652: i連鎖目の時刻と、その連鎖の前の盤面。
- L653–656: まだ消え始めていない（連鎖間の小休止）なら、その盤面をそのまま描く。

**L657–662**

```ts
657 |       if (e < t.fallStart) {
658 |         const p = CONFIG.CHAIN_POP_MS > 0 ? (e - t.popStart) / CONFIG.CHAIN_POP_MS : 1;
659 |         const popping = new Map(steps[i].cleared.map((c) => [key(c.x, c.y), p] as [number, number]));
660 |         this.drawStatic(frame, now, new Set(), popping);
661 |         return;
662 |       }
```

消えている最中。
- L658: 消える進み具合 0〜1。
- L659: 消えるマスそれぞれに進み具合を対応づけた Map を作る。`as [number, number]` は「2要素の組」だと TypeScript に教えるための書き方。

**L663–673**

```ts
663 |       if (e < t.fallEnd) {
664 |         const skip = new Set(steps[i].cleared.map((c) => key(c.x, c.y)));
665 |         for (const m of steps[i].falls) skip.add(key(m.x, m.fromY));
666 |         this.drawStatic(frame, now, skip);
667 |         this.drawFalls(frame, steps[i].falls, e - t.fallStart);
668 |         return;
669 |       }
670 |     }
671 |     this.drawStatic(anim.frames[anim.frames.length - 1], now);
672 |   }
673 | 
```

消えた後に落ちている最中。
- L664–665: 描かないマス＝消えたマスと、落ちているぷよの元の位置。
- L666–667: 残っているぷよを描き、落ちているぷよを途中の位置に描く。
- L671: 全部の連鎖が終わっていれば、最後の盤面を描く。

**L674–678**

```ts
674 |   private pairCells(cursor: Cursor): { ax: number; cx: number } {
675 |     const ax = clampPlacement(cursor.x, cursor.rot);
676 |     return { ax, cx: ax + CHILD_DX[cursor.rot] };
677 |   }
678 | 
```

`pairCells()` … カーソルから、軸ぷよの列と子ぷよの列を求める。

## 置き先プレビュー drawGhost

**L679–694**

```ts
679 |   private drawGhost(field: Field, pair: Pair, cursor: Cursor): void {
680 |     const probe = field.clone();
681 |     const moves = probe.place(pair, cursor.x, cursor.rot);
682 |     for (const m of moves) {
683 |       if (m.vanished || m.toY >= VISIBLE_ROWS) continue;
684 |       const px = this.cellX(m.x);
685 |       const py = this.cellY(m.toY);
686 |       this.drawGem(m.color, px, py, 0.9, 0.32);
687 |       this.g.strokeStyle = 'rgba(255,255,255,0.35)';
688 |       this.g.lineWidth = 1;
689 |       this.g.beginPath();
690 |       this.g.arc(px + this.s / 2, py + this.s / 2, this.s * 0.44, 0, Math.PI * 2);
691 |       this.g.stroke();
692 |     }
693 |   }
694 | 
```

- L680–681: 盤面を複製して試しに置いてみる。本物の盤面は変わらない。
- L683: 消えるぷよや、12段目より上に乗るぷよは描かない。
- L686: 少し小さく（0.9倍）、半透明（0.32）で描く。
- L687–691: 白い細い円で輪郭をつけて、本物のぷよと区別しやすくする。

## 操作中のペア drawCurrent

**L695–711**

```ts
695 |   private drawCurrent(pair: Pair, cursor: Cursor, now: number): void {
696 |     const s = this.s;
697 |     const { ax, cx } = this.pairCells(cursor);
698 |     // 軸ぷよは常に中段に固定し、子ぷよだけを向きに応じて上下左右に出す
699 |     const axisY = this.fy - 2 * s;
700 |     const childY = cursor.rot === 0 ? axisY - s : cursor.rot === 2 ? axisY + s : axisY;
701 |     this.drawGem(pair.child, this.cellX(cx), childY);
702 |     this.drawGem(pair.axis, this.cellX(ax), axisY);
703 |     // 軸ぷよの目印
704 |     const g = this.g;
705 |     g.strokeStyle = `rgba(255,236,190,${0.65 + 0.25 * Math.sin(now / 180)})`;
706 |     g.lineWidth = Math.max(1.5, s * 0.06);
707 |     g.beginPath();
708 |     g.arc(this.cellX(ax) + s / 2, axisY + s / 2, s * 0.49, 0, Math.PI * 2);
709 |     g.stroke();
710 |   }
711 | 
```

盤面の上の3段エリアに、今置こうとしているペアを描く。
- L699: 軸ぷよは常に中段（盤面の上端から2マス上）に固定。
- L700: 子ぷよは、上向きなら1段上、下向きなら1段下、横向きなら同じ段。
- L701–702: 子ぷよ → 軸ぷよの順に描く。
- L705: 軸ぷよの目印のリング。`Math.sin(now / 180)` で明るさを揺らして脈打つように見せる。

## キャンセル表示 drawCancelHint

**L712–734**

```ts
712 |   private drawCancelHint(): void {
713 |     const g = this.g;
714 |     const s = this.s;
715 |     const cx = this.fx + (s * COLS) / 2;
716 |     const cy = this.fy + s * 3;
717 |     g.save();
718 |     g.fillStyle = 'rgba(14,13,26,0.82)';
719 |     g.strokeStyle = 'rgba(255,143,168,0.8)';
720 |     g.lineWidth = 1.5;
721 |     const w = s * 4.6;
722 |     const h = s * 1.5;
723 |     g.beginPath();
724 |     g.roundRect(cx - w / 2, cy - h / 2, w, h, s * 0.25);
725 |     g.fill();
726 |     g.stroke();
727 |     g.textAlign = 'center';
728 |     g.textBaseline = 'middle';
729 |     g.fillStyle = '#ff8fa8';
730 |     g.font = `700 ${Math.round(s * 0.42)}px "Zen Kaku Gothic New", sans-serif`;
731 |     g.fillText('× 離すとキャンセル', cx, cy);
732 |     g.restore();
733 |   }
734 | 
```

盤面の上のほうに「× 離すとキャンセル」の札を出す。
- L724: `roundRect(x, y, 幅, 高さ, 角の丸み)` で角の丸い四角形。
- L727–728: 文字を中心揃え・上下中央揃えにする。
- L730: フォント指定。CSS の `font` と同じ書き方（太さ 大きさ 書体名）。

## ネクスト drawNext

**L735–755**

```ts
735 |   private drawNext(nexts: Pair[]): void {
736 |     const g = this.g;
737 |     const s = this.s;
738 |     g.fillStyle = 'rgba(214,190,140,0.75)';
739 |     g.font = `600 ${Math.max(10, Math.round(s * 0.34))}px "Chakra Petch", "Zen Kaku Gothic New", sans-serif`;
740 |     g.textAlign = 'left';
741 |     g.textBaseline = 'top';
742 |     g.fillText('NEXT', this.nx, this.fy - s * SPAWN_ROWS);
743 |     let y = this.fy - s * (SPAWN_ROWS - 0.55);
744 |     nexts.forEach((p, i) => {
745 |       const scale = i === 0 ? 1 : 0.72;
746 |       const ps = s * scale;
747 |       const x = this.nx + (i === 0 ? 0 : s * 0.1);
748 |       g.fillStyle = 'rgba(30,28,56,0.8)';
749 |       g.fillRect(x - 3, y - 3, ps + 6, ps * 2 + 6);
750 |       this.drawGemSized(p.child, x, y, ps);
751 |       this.drawGemSized(p.axis, x, y + ps, ps);
752 |       y += ps * 2 + s * 0.45;
753 |     });
754 |   }
755 | 
```

- L738–742: 「NEXT」の文字を、上の3段エリアの上端の高さに書く。
- L744–753: ネクストを上から順に描く。1つ目は等倍、2つ目は0.72倍の小さめ。子ぷよが上、軸ぷよが下（実際に出てくるときの向き）。
- L749: 宝石の後ろに暗い四角を敷く。
- L752: 次のペアを描く位置へ下げる。

**L756–759**

```ts
756 |   private drawGemSized(color: number, x: number, y: number, size: number): void {
757 |     this.drawCrystal(gemSprite(color, Math.round(this.s * this.dpr)), x, y, 1, 1, size);
758 |   }
759 | 
```

`drawGemSized()` … 好きな大きさで宝石を描く（ネクスト用）。絵は盤面と同じ大きさのものを縮小して使う。

## 破片を動かす updateParticles

**L760–777**

```ts
760 |   private updateParticles(dt: number): void {
761 |     const sec = dt / 1000;
762 |     for (const p of this.particles) {
763 |       p.life += sec;
764 |       if (p.life < 0) continue;
765 |       p.x += p.vx * sec;
766 |       p.y += p.vy * sec;
767 |       if (p.kind === 'shard') p.vy += this.s * 9 * sec;
768 |       if (p.kind === 'glass') {
769 |         p.vy += this.s * 20 * sec;
770 |         p.tumble! += p.vt! * sec;
771 |       }
772 |       p.vx *= 1 - 1.5 * sec;
773 |       p.rot += p.vr * sec;
774 |     }
775 |     this.particles = this.particles.filter((p) => p.life < p.maxLife);
776 |   }
777 | 
```

簡単な物理計算。`dt` はミリ秒なので秒に直して使う。
- L763: 経過時間を足す。
- L765–766: 位置 += 速度 × 時間。
- L767–771: 破片は重力で下向きに加速する。ガラスの破片は重く、裏返りながら落ちる。
- L772: 横方向は空気抵抗のように少しずつ減速。
- L773: 回転。
- L775: 寿命が来た粒を取り除く。`filter` は条件を満たす要素だけを残した新しい配列を作る。

## 破片を描く drawParticles

**L778–806**

```ts
778 |   private drawParticles(): void {
779 |     const g = this.g;
780 |     for (const p of this.particles) {
781 |       if (p.life < 0) continue;
782 |       const a = 1 - p.life / p.maxLife;
783 |       if (p.shape) {
784 |         this.drawGlass(p, a);
785 |         continue;
786 |       }
787 |       if (p.kind === 'spark') {
788 |         drawSparkle(g, p.x, p.y, p.size * (0.6 + a * 0.6), a);
789 |         continue;
790 |       }
791 |       g.save();
792 |       g.globalAlpha = a;
793 |       g.translate(p.x, p.y);
794 |       g.rotate(p.rot);
795 |       g.fillStyle = p.color;
796 |       g.beginPath();
797 |       g.moveTo(0, -p.size);
798 |       g.lineTo(p.size * 0.6, 0);
799 |       g.lineTo(0, p.size);
800 |       g.lineTo(-p.size * 0.6, 0);
801 |       g.closePath();
802 |       g.fill();
803 |       g.restore();
804 |     }
805 |   }
806 | 
```

- L782: 残り寿命の割合を不透明度にして、だんだん消えていくようにする。
- L787–790: 白い光の粒は十字のきらめきで描く。
- L791–803: 色付きの破片はひし形。`translate` で破片の位置に原点を移し、`rotate` で回してから、原点を中心にひし形を描く。こうすると回転の計算を自分で書かずに済む。

**L807–825**

```ts
807 |   /** ガラスの破片。数が多いので、座標は自分で計算して描画設定の切り替えを減らす */
808 |   private drawGlass(p: Particle, a: number): void {
809 |     const g = this.g;
810 |     // 薄い板が裏返りながら飛ぶように、横幅を伸び縮みさせる。正面を向いた瞬間だけ光る
811 |     const face = Math.cos(p.tumble!);
812 |     const cos = Math.cos(p.rot);
813 |     const sin = Math.sin(p.rot);
814 |     g.globalAlpha = Math.min(1, a * 3) * 0.9;
815 |     g.fillStyle = face > 0.94 && p.life > 0.08 ? '#ffffff' : p.color;
816 |     g.beginPath();
817 |     for (const [x, y] of p.shape!) g.lineTo(p.x + x * face * cos - y * sin, p.y + x * face * sin + y * cos);
818 |     g.closePath();
819 |     g.fill();
820 |     g.strokeStyle = 'rgba(255,255,255,0.65)';
821 |     g.lineWidth = 1;
822 |     g.stroke();
823 |     g.globalAlpha = 1;
824 |   }
825 | 
```

`drawGlass` … ガラスの破片1つ。
- L811: 横幅を伸び縮みさせると、薄い板が裏返りながら飛んでいるように見える。
- L815: ちょうど正面を向いた瞬間だけ白く光らせる。
- 破片は数が多いので、`save` や `rotate` を使わず、回した後の座標を自分で計算して軽くしている。
- 消える直前まで透けさせない。ガラスらしい硬さが残る。

## 連鎖のポップアップ drawPopups

**L826–839**

```ts
826 |   private drawPopups(now: number): void {
827 |     const g = this.g;
828 |     const s = this.s;
829 |     const LIFE = 700;
830 |     this.popups = this.popups.filter((p) => now - p.born < LIFE);
831 |     for (const p of this.popups) {
832 |       const t = (now - p.born) / LIFE;
833 |       const a = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
834 |       const rise = s * 0.8 * Math.sqrt(t);
835 |       const big = Math.min(1.9, 0.9 + p.chain * 0.07);
836 |       const pop = t < 0.12 ? 0.6 + (t / 0.12) * 0.4 : 1;
837 |       const x = Math.min(Math.max(p.x, this.fx + s * 1.6), this.fx + s * (COLS - 1.6));
838 |       const y = p.y - rise;
839 |       g.save();
```

- L829–830: 表示時間は0.7秒。過ぎたものは取り除く。
- L832: 進み具合 0〜1。
- L833: 70%までは不透明、そこから消えていく。
- L834: 上に浮かぶ量。`Math.sqrt` を使うと、最初は速く後でゆっくりになる。
- L835: 連鎖数が多いほど文字を大きく（最大1.9倍）。
- L836: 出た瞬間だけ小さい状態からポンと大きくなる。
- L837: 文字が盤面からはみ出さないよう、横位置を内側に収める。

**L840–863**

```ts
840 |       g.globalAlpha = a;
841 |       g.textAlign = 'center';
842 |       g.textBaseline = 'middle';
843 |       g.font = `400 ${Math.round(s * 0.62 * big * pop)}px "Dela Gothic One", "Zen Kaku Gothic New", sans-serif`;
844 |       g.lineWidth = Math.max(2, s * 0.12);
845 |       g.strokeStyle = 'rgba(10,8,24,0.85)';
846 |       g.fillStyle = p.chain >= 10 ? '#ffe28a' : p.chain >= 5 ? '#ffd0f0' : '#ffffff';
847 |       const label = `${p.chain}連鎖`;
848 |       g.strokeText(label, x, y);
849 |       g.fillText(label, x, y);
850 |       g.font = `600 ${Math.round(s * 0.36)}px "Chakra Petch", sans-serif`;
851 |       const sc = `+${p.score.toLocaleString('en-US')}`;
852 |       g.strokeText(sc, x, y + s * 0.55 * big);
853 |       g.fillStyle = '#d8f6ff';
854 |       g.fillText(sc, x, y + s * 0.55 * big);
855 |       if (p.allClearBonus) {
856 |         g.fillStyle = '#9fffd6';
857 |         g.strokeText('ALL CLEAR BONUS', x, y + s * 0.95 * big);
858 |         g.fillText('ALL CLEAR BONUS', x, y + s * 0.95 * big);
859 |       }
860 |       g.restore();
861 |     }
862 |   }
863 | 
```

- L843–849: 「3連鎖」の文字。太い暗い縁取り（`strokeText`）を先に描き、その上に塗り（`fillText`）を重ねると、背景に関係なく読みやすい。色は 10連鎖以上で金、5連鎖以上でピンク、それ以外は白。
- L850–854: 「+1,280」の得点。`toLocaleString('en-US')` で3桁ごとにカンマを入れる。
- L855–859: 全消しボーナスが乗っていれば、その下に「ALL CLEAR BONUS」。

## 中央の大きな文字 drawBanner

**L864–884**

```ts
864 |   private drawBanner(now: number): void {
865 |     if (now >= this.bannerUntil) return;
866 |     const g = this.g;
867 |     const s = this.s;
868 |     const t = (now - this.bannerStart) / (this.bannerUntil - this.bannerStart);
869 |     const a = t < 0.15 ? t / 0.15 : t > 0.75 ? (1 - t) / 0.25 : 1;
870 |     const cx = this.fx + (s * COLS) / 2;
871 |     const cy = this.fy + (s * VISIBLE_ROWS) * 0.42;
872 |     g.save();
873 |     g.globalAlpha = Math.max(0, a);
874 |     g.textAlign = 'center';
875 |     g.textBaseline = 'middle';
876 |     g.font = `400 ${Math.round(s * 0.8)}px "Dela Gothic One", sans-serif`;
877 |     g.lineWidth = s * 0.16;
878 |     g.strokeStyle = 'rgba(10,8,24,0.9)';
879 |     g.fillStyle = '#ffe9a8';
880 |     g.strokeText(this.bannerText, cx, cy);
881 |     g.fillText(this.bannerText, cx, cy);
882 |     g.restore();
883 |   }
884 | }
```

- L865: 表示期間が過ぎていれば何もしない。
- L868: 進み具合 0〜1。
- L869: 最初の15%でふわっと現れ、最後の25%で消える。
- L871: 盤面の高さの42%あたり（中央より少し上）に出す。
- L876–881: ポップアップと同じく、縁取り→塗りの順で描く。
