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
  2 | import { LINK_DOWN, LINK_LEFT, LINK_RIGHT, LINK_UP, linkMask, type Bond, type FusedGroup } from '../core/bonds';
  3 | import type { ChainStep } from '../core/chain';
  4 | import type { TurnClock } from '../core/clock';
  5 | import { CHILD_DX, Field, clampPlacement, type Move, type Rotation } from '../core/field';
  6 | import type { TurnResult } from '../core/game';
  7 | import type { Pair } from '../core/tsumo';
  8 | import {
  9 |   CRYSTAL_SCALE,
 10 |   CRYSTAL_VARIANTS,
 11 |   clearGemCache,
 12 |   crystalSprite,
 13 |   drawSparkle,
 14 |   gemSprite,
 15 |   gemStyle,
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

**L73–93**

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
 91 | /** 光が塊の中を1マス伝わる時間 */
 92 | const FUSE_WAVE_MS = 35;
 93 | 
```

`Fusion` … 同じ色が噛み合って結晶になる演出1つぶん。どのかたまりか（`group`、`core/bonds.ts`）、始まった時刻、継ぎ目から噴き出す針の形（`needles`）。
- `FUSE_SNAP_MS = 50` … 少し離れた位置から「ガキッ」と噛み合うまでの時間。
- `FUSE_GLOW_MS = 300` … 噛み合った後の光と針が消えるまで。
- `NEEDLE_MS = 45` … 針が伸びきるまで。短いほど鋭く刺さる感じになる。
- `CRACK = 0.35` … 消えるとき、ひびが走ってから砕けるまで。消去演出（`CHAIN_POP_MS`）の35%。
- `MAX_PARTICLES = 500` … 破片の数の上限。大連鎖でもカクつかないようにする。
- `FUSE_WAVE_MS = 35` … 光がかたまりの中を1マス伝わる時間。

どれも盤面に重ねるだけなので、待ち時間は増えない。

**L94–101**

```ts
 94 | /** 盤面の上の操作ペア表示エリア（軸ぷよは常に中段） */
 95 | const SPAWN_ROWS = 3;
 96 | const NEXT_W = 1.7;
 97 | const GAP = 0.4;
 98 | const PAD = 0.3;
 99 | 
100 | const key = (x: number, y: number) => y * COLS + x;
101 | 
```

単位はすべて「マス何個ぶん」。
- `SPAWN_ROWS = 3` … 盤面の上にある、操作中ペアを表示する3段ぶんの空間。軸ぷよを中段に固定するために3段ある。
- `NEXT_W = 1.7` … ネクスト列の幅。
- `GAP = 0.4` … 盤面とネクストの間の隙間。
- `PAD = 0.3` … 周りの余白。
- `key` … (x, y) を1つの数値にする関数（`field.ts` と同じ考え方）。

## Renderer クラスの状態

**L102–128**

```ts
102 | export class Renderer {
103 |   private g: CanvasRenderingContext2D;
104 |   private dpr = 1;
105 |   private w = 0;
106 |   private h = 0;
107 |   /** 1マスの大きさ（CSS px） */
108 |   s = 32;
109 |   private fx = 0;
110 |   private fy = 0;
111 |   private nx = 0;
112 |   private particles: Particle[] = [];
113 |   private popups: Popup[] = [];
114 |   private fusions: Fusion[] = [];
115 |   /** マスごとの結晶の形。固まるたびに乱数で選び直す */
116 |   private variants = new Map<number, number>();
117 |   /** 消えているマスのひびの入り方。砕けた破片と同じ形 */
118 |   private cracks = new Map<number, Point[][]>();
119 |   /** 全マスを描いた後に重ねる絵 */
120 |   private later: (() => void)[] = [];
121 |   private shakeUntil = 0;
122 |   private shakeAmp = 0;
123 |   private flashUntil = 0;
124 |   private flashStart = 0;
125 |   private bannerText = '';
126 |   private bannerUntil = 0;
127 |   private bannerStart = 0;
128 | 
```

- `g` … 描画用のコンテキスト。
- `dpr` … **デバイスピクセル比**。スマホや高解像度ディスプレイでは、CSS の 1px が実際には 2〜3 ピクセルある。canvas をその倍率で大きく作っておかないとぼやけるので、この値を使う。
- `w, h` … canvas の CSS 上の幅と高さ。
- `s` … 1マスの大きさ（CSS px）。画面サイズから毎回計算する。
- `fx, fy` … 盤面の左上の位置。`nx` … ネクスト列の左端。
- 以降はエフェクト用: 粒の一覧、ポップアップの一覧、揺れの終了時刻と強さ、フラッシュの開始・終了時刻、バナーの文字と表示期間。

**L129–133**

```ts
129 |   constructor(private canvas: HTMLCanvasElement) {
130 |     this.g = canvas.getContext('2d')!;
131 |     this.resize();
132 |   }
133 | 
```

コンストラクタ。`private canvas` と書くと、引数をそのまま private プロパティにする省略記法。描画コンテキストを取って、最初のレイアウト計算をする。

## 画面サイズに合わせる resize

**L134–151**

```ts
134 |   resize(): void {
135 |     const rect = this.canvas.getBoundingClientRect();
136 |     this.dpr = Math.min(window.devicePixelRatio || 1, 2);
137 |     this.w = rect.width;
138 |     this.h = rect.height;
139 |     this.canvas.width = Math.round(rect.width * this.dpr);
140 |     this.canvas.height = Math.round(rect.height * this.dpr);
141 |     const unitsW = COLS + GAP + NEXT_W + PAD * 2;
142 |     const unitsH = VISIBLE_ROWS + SPAWN_ROWS + PAD * 2;
143 |     this.s = Math.max(8, Math.floor(Math.min(this.w / unitsW, this.h / unitsH)));
144 |     const contentW = this.s * (COLS + GAP + NEXT_W);
145 |     const contentH = this.s * (VISIBLE_ROWS + SPAWN_ROWS);
146 |     this.fx = Math.round((this.w - contentW) / 2);
147 |     this.fy = Math.round((this.h - contentH) / 2 + this.s * SPAWN_ROWS);
148 |     this.nx = this.fx + this.s * (COLS + GAP);
149 |     clearGemCache();
150 |   }
151 | 
```

画面サイズが変わるたびに呼ばれる（`main.ts` の `ResizeObserver`）。
- L135: `getBoundingClientRect()` で canvas が画面上で実際に何px×何pxで表示されているかを取る。
- L136: デバイスピクセル比。上限2にしているのは、3倍の端末でも描画が重くなりすぎないため。
- L139–140: canvas の内部の解像度を、表示サイズ×倍率にする。これでくっきり描ける。
- L141–142: 必要な広さを「マス何個ぶん」で計算。横は 盤面6＋隙間＋ネクスト＋余白、縦は 盤面12＋上の3段＋余白。
- L143: 縦横どちらにも収まる最大のマスの大きさ。`Math.floor` で整数にしてにじみを防ぎ、`Math.max(8, ...)` で極端に小さくならないようにする。
- L144–148: 中身全体を画面の中央に置くように、盤面とネクストの位置を決める。`fy` は上の3段ぶん下げた位置。
- L149: マスの大きさが変わったので、宝石の絵を描き直させる。

**L152–156**

```ts
152 |   /** ネクスト列の下端あたり（CSS px、canvas 基準）。1手戻すボタンの配置に使う */
153 |   sideSlot(): { left: number; bottom: number; width: number } {
154 |     return { left: this.nx, bottom: this.fy + this.s * VISIBLE_ROWS, width: this.s * NEXT_W };
155 |   }
156 | 
```

`sideSlot()` … ネクスト列の下端の位置。「1手戻す」ボタン（HTMLのボタン）を canvas の上に重ねて置くとき、どこに置けばいいかを `main.ts` に教える。

**L157–165**

```ts
157 |   /** 盤面から十分離れた位置か（ここで離すとキャンセル）。上方向は子ぷよの向き操作に使うので含めない */
158 |   isOutside(clientX: number, clientY: number): boolean {
159 |     const rect = this.canvas.getBoundingClientRect();
160 |     const x = clientX - rect.left;
161 |     const y = clientY - rect.top;
162 |     const s = this.s;
163 |     return x < this.fx - s || x > this.fx + s * (COLS + 1) || y > this.fy + s * (VISIBLE_ROWS + 0.5);
164 |   }
165 | 
```

`isOutside()` … タッチ位置が「盤面から十分離れた場所」か。離すとキャンセルになる範囲の判定。
- `clientX/Y` は画面全体での座標なので、canvas の左上を引いて canvas 内の座標にする。
- 盤面の左右に1マス以上はみ出すか、盤面の下端より半マス以上下ならキャンセル範囲。上方向は「子ぷよを上に向ける」フリックに使うので含めない。

**L166–175**

```ts
166 |   /** 画面座標から列（0〜5）を求める。盤面の外なら null */
167 |   columnAt(clientX: number, clientY: number): number | null {
168 |     const rect = this.canvas.getBoundingClientRect();
169 |     const x = clientX - rect.left;
170 |     const y = clientY - rect.top;
171 |     if (y < this.fy - this.s * SPAWN_ROWS - this.s || y > this.fy + this.s * VISIBLE_ROWS + this.s) return null;
172 |     if (x < this.fx - this.s * 0.6 || x > this.fx + this.s * (COLS + 0.2)) return null;
173 |     return Math.min(COLS - 1, Math.max(0, Math.floor((x - this.fx) / this.s)));
174 |   }
175 | 
```

`columnAt()` … タッチ位置が何列目か。盤面から大きく外れていれば `null`（反応しない）。
- L171: 縦は、上の3段エリアのさらに1マス上から、盤面の下1マスまでを受け付ける。
- L172: 横は、盤面の少し外側まで受け付ける（端の列を押しやすくするため）。
- L173: `(x - 盤面の左端) / マスの大きさ` を切り捨てると列番号。0〜5 の範囲に収める。

**L176–182**

```ts
176 |   private cellX(x: number): number {
177 |     return this.fx + x * this.s;
178 |   }
179 |   private cellY(y: number): number {
180 |     return this.fy + (VISIBLE_ROWS - 1 - y) * this.s;
181 |   }
182 | 
```

盤面座標 → 画面座標の変換。
- `cellX(x)` … 列 x の左端。
- `cellY(y)` … 段 y の上端。y は下が0なので、`(12 - 1 - y)` で上下をひっくり返している。

## エフェクトのきっかけ onPop

**L183–197**

```ts
183 |   // ---------- エフェクトのきっかけ（アプリから呼ぶ） ----------
184 | 
185 |   /** rate は連鎖の速さ。砕ける瞬間を、消える演出に合わせるのに使う */
186 |   onPop(step: ChainStep, now: number, rate = 1): void {
187 |     const wait = (CONFIG.CHAIN_POP_MS * CRACK) / rate / 1000;
188 |     this.cracks.clear();
189 |     const s = this.s;
190 |     let sx = 0;
191 |     let sy = 0;
192 |     step.cleared.forEach((c, i) => {
193 |       const px = this.cellX(c.x) + s / 2;
194 |       const py = this.cellY(c.y) + s / 2;
195 |       sx += px;
196 |       sy += py;
197 |       const st = gemStyle(step.clearedColors[i]);
```

1連鎖ぶんが消える瞬間に `main.ts` から呼ばれ、破片・ポップアップ・揺れ・フラッシュを仕込む。実際に動かして描くのは毎フレームの `render()`。
- L190–191: 消えたマスの位置の合計（あとで平均＝中心を出し、ポップアップの位置にする）。
- L192: 消えたマスを1つずつ処理。
- L193–194: そのマスの中心の画面座標。

**L198–222**

```ts
198 |       const pieces = shatter(Math.random);
199 |       this.cracks.set(key(c.x, c.y), pieces);
200 |       const power = 1 + Math.min(step.chain, 12) * 0.06;
201 |       for (const piece of pieces) {
202 |         const [mx, my] = centroid(piece);
203 |         // 割れた所から外へ。外側の破片ほど勢いよく飛ぶ
204 |         const a = Math.atan2(my, mx) + (Math.random() - 0.5) * 0.7;
205 |         const v = s * (2 + Math.hypot(mx, my) * 11 + Math.random() * 3) * power;
206 |         this.particles.push({
207 |           x: px + mx * s,
208 |           y: py + my * s,
209 |           vx: Math.cos(a) * v,
210 |           vy: Math.sin(a) * v - s * 2.4,
211 |           life: -wait,
212 |           maxLife: 0.45 + Math.random() * 0.4,
213 |           size: 0,
214 |           color: [st.light, st.mid, st.mid, st.dark][Math.floor(Math.random() * 4)],
215 |           kind: 'glass',
216 |           rot: 0,
217 |           vr: (Math.random() - 0.5) * 16,
218 |           shape: piece.map(([x, y]): Point => [(x - mx) * s, (y - my) * s]),
219 |           tumble: 0,
220 |           vt: 6 + Math.random() * 16,
221 |         });
222 |       }
```

消えた宝石を、ガラスのように割って飛ばす。
- L198: 割れ方を乱数で作る（`render/shapes.ts`）。ひびを描くときにも同じ形を使うので、`cracks` に覚えておく。
- L204, L205: 割れた所から外へ飛ばす。外側の破片ほど、連鎖が進むほど勢いよく。
- `life: -wait` … ひびが走っている間は待たせ、砕ける瞬間に飛び出させる。
- `shape` … 破片の形。重心を原点にしておくと、その場で回せる。
- `tumble` / `vt` … 裏返りながら回る角度と速さ。

**L223–257**

```ts
223 |       // 細かいガラスの粉
224 |       const shards = 4 + Math.min(step.chain, 8);
225 |       for (let k = 0; k < shards; k++) {
226 |         const a = Math.random() * Math.PI * 2;
227 |         const v = (2 + Math.random() * 6) * s * power;
228 |         this.particles.push({
229 |           x: px,
230 |           y: py,
231 |           vx: Math.cos(a) * v,
232 |           vy: Math.sin(a) * v - s * 1.2,
233 |           life: -wait,
234 |           maxLife: 0.25 + Math.random() * 0.35,
235 |           size: s * (0.03 + Math.random() * 0.05),
236 |           color: Math.random() < 0.5 ? '#ffffff' : st.light,
237 |           kind: 'shard',
238 |           rot: Math.random() * Math.PI,
239 |           vr: (Math.random() - 0.5) * 20,
240 |         });
241 |       }
242 |       for (let k = 0; k < 2; k++) {
243 |         this.particles.push({
244 |           x: px + (Math.random() - 0.5) * s,
245 |           y: py + (Math.random() - 0.5) * s,
246 |           vx: (Math.random() - 0.5) * s,
247 |           vy: -s * (0.5 + Math.random()),
248 |           life: 0,
249 |           maxLife: 0.5 + Math.random() * 0.3,
250 |           size: s * (0.15 + Math.random() * 0.12),
251 |           color: '#fff',
252 |           kind: 'spark',
253 |           rot: 0,
254 |           vr: 0,
255 |         });
256 |       }
257 |     });
```

- 細かいガラスの粉と、白い光の粒も一緒に飛ばす。

**L258–269**

```ts
258 |     this.particles.splice(0, this.particles.length - MAX_PARTICLES);
259 |     const n = step.cleared.length;
260 |     this.popups.push({ x: sx / n, y: sy / n, chain: step.chain, score: step.score, born: now, allClearBonus: step.allClearBonusApplied });
261 |     // 揺れは控えめに: 連鎖数に比例して少しずつ強くし、上限を低めに抑える
262 |     this.shakeAmp = Math.min(s * 0.16, s * (0.015 + 0.008 * step.chain));
263 |     this.shakeUntil = now + 90 + Math.min(step.chain, 10) * 12;
264 |     if (step.chain >= 7) {
265 |       this.flashStart = now;
266 |       this.flashUntil = now + 90 + step.chain * 8;
267 |     }
268 |   }
269 | 
```

- L260: ポップアップを、消えたマスの中心（平均位置）に出す。
- L262: 揺れの強さ。連鎖数に比例して少しずつ強くし、最大でもマスの16%に抑える。
- L263: 揺れる時間。連鎖数に応じて少し長く（10連鎖で頭打ち）。
- L264–267: 7連鎖以上で画面全体を白く光らせる。

## 噛み合ったとき onFuse

**L270–328**

```ts
270 |   /** 同じ色がつながって結晶になった。塊が大きいほど派手に */
271 |   onFuse(group: FusedGroup, now: number): void {
272 |     const s = this.s;
273 |     const power = Math.min(1, (group.cells.length - 1) / 4);
274 |     // かたまりごと結晶し直す
275 |     for (const c of group.cells) this.variants.set(key(c.x, c.y), Math.floor(Math.random() * CRYSTAL_VARIANTS));
276 |     const needles = group.bonds.map((b) => {
277 |       const along = b.x === b.px ? 0 : Math.PI / 2;
278 |       return Array.from({ length: 9 + Math.round(power * 5) }, (_, i) => {
279 |         // 最初の2本は継ぎ目に沿ってまっすぐ長く、残りは継ぎ目の向きに寄せてばらばらに
280 |         const main = i < 2;
281 |         const spread = main ? 0.12 : 1.9;
282 |         return {
283 |           angle: along + (i % 2) * Math.PI + (Math.random() - 0.5) * spread,
284 |           length: main ? 1.15 + Math.random() * 0.35 + power * 0.6 : 0.4 + Math.random() * (0.55 + power * 0.5),
285 |           width: main ? 0.05 : 0.02 + Math.random() * 0.03,
286 |         };
287 |       });
288 |     });
289 |     this.fusions.push({ group, born: now, needles });
290 |     const st = gemStyle(group.color);
291 |     for (const b of group.bonds) {
292 |       const { x, y } = this.seamCenter(b);
293 |       // 継ぎ目に沿って破片が飛ぶ
294 |       const along = b.x === b.px ? 0 : Math.PI / 2;
295 |       const count = 5 + Math.round(power * 5);
296 |       for (let i = 0; i < count; i++) {
297 |         const a = along + (i % 2) * Math.PI + (Math.random() - 0.5) * 0.9;
298 |         const v = s * (2.2 + Math.random() * 3) * (0.8 + power * 0.5);
299 |         this.particles.push({
300 |           x,
301 |           y,
302 |           vx: Math.cos(a) * v,
303 |           vy: Math.sin(a) * v,
304 |           // life が負の間は、噛み合うまで待っている
305 |           life: -FUSE_SNAP_MS / 1000,
306 |           maxLife: 0.18 + Math.random() * 0.16,
307 |           size: s * (0.05 + Math.random() * 0.07),
308 |           color: i % 3 === 0 ? '#ffffff' : st.light,
309 |           kind: 'shard',
310 |           rot: Math.random() * Math.PI,
311 |           vr: (Math.random() - 0.5) * 24,
312 |         });
313 |       }
314 |     }
315 |     // 連鎖の揺れより強くはしない
316 |     if (now >= this.shakeUntil) {
317 |       this.shakeAmp = s * (0.02 + 0.025 * power);
318 |       this.shakeUntil = now + FUSE_SNAP_MS + 50;
319 |     }
320 |   }
321 | 
322 |   private seamCenter(b: Bond): { x: number; y: number } {
323 |     return {
324 |       x: (this.cellX(b.x) + this.cellX(b.px)) / 2 + this.s / 2,
325 |       y: (this.cellY(b.y) + this.cellY(b.py)) / 2 + this.s / 2,
326 |     };
327 |   }
328 | 
```

`main.ts` が、着地して新しいつながりができた瞬間に呼ぶ。
- L273: かたまりが大きいほど派手にする（2個で0.25、5個以上で1）。
- L275: かたまりの全マスの形を乱数で選び直す。くっつくたびに、全体が結晶し直して見える。
- L276: 継ぎ目から噴き出す針を決める。最初の2本は継ぎ目に沿って長く、残りは角度も長さもばらばら。
- 継ぎ目に沿って破片も飛ばす。`life` をマイナスから始めて、噛み合う瞬間まで待たせる。
- 連鎖の揺れの最中でなければ、画面を少しだけ揺らす。

`seamCenter` … つながった2マスのちょうど真ん中の位置。

**L329–334**

```ts
329 |   banner(text: string, now: number, ms = 900): void {
330 |     this.bannerText = text;
331 |     this.bannerStart = now;
332 |     this.bannerUntil = now + ms;
333 |   }
334 | 
```

`banner()` … 画面中央に大きな文字を一定時間出す（「ALL CLEAR」「CLEAR!」「+5秒」など）。`ms = 900` は省略時の表示時間。

**L335–344**

```ts
335 |   clearEffects(): void {
336 |     this.particles = [];
337 |     this.popups = [];
338 |     this.fusions = [];
339 |     this.cracks.clear();
340 |     this.shakeUntil = 0;
341 |     this.flashUntil = 0;
342 |     this.bannerUntil = 0;
343 |   }
344 | 
```

`clearEffects()` … エフェクトを全部消す。リトライや1手戻すのときに、前の破片が残らないようにする。

## 毎フレームの描画 render

**L345–352**

```ts
345 |   // ---------- 描画 ----------
346 | 
347 |   render(st: RenderState, now: number, dt: number): void {
348 |     const g = this.g;
349 |     g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
350 |     g.clearRect(0, 0, this.w, this.h);
351 |     this.fusions = this.fusions.filter((f) => now - f.born < FUSE_SNAP_MS + FUSE_GLOW_MS + 12 * FUSE_WAVE_MS);
352 | 
```

- 引数: 描くもの `st`、現在時刻 `now`（ミリ秒）、前のフレームからの経過時間 `dt`。
- L349: `setTransform(dpr, 0, 0, dpr, 0, 0)` で「以降の座標をすべて dpr 倍する」設定にする。これで、この後は CSS px で考えて描くだけで高解像度に描ける。
- L350: 前のフレームの絵を全部消す。

**L353–362**

```ts
353 |     let ox = 0;
354 |     let oy = 0;
355 |     if (now < this.shakeUntil) {
356 |       const k = (this.shakeUntil - now) / 250;
357 |       ox = (Math.random() - 0.5) * this.shakeAmp * Math.min(1, k) * 2;
358 |       oy = (Math.random() - 0.5) * this.shakeAmp * Math.min(1, k) * 2;
359 |     }
360 |     g.save();
361 |     g.translate(ox, oy);
362 | 
```

画面揺れ。
- L356: 揺れの残り時間から、終わりに近づくほど弱める係数を作る。
- L357–358: 毎フレームランダムな方向に少しずらす量。
- L360–361: `save()` で設定を保存してから `translate` で全体をずらす。これ以降に描くものがすべてずれる＝画面が揺れて見える。

**L363–376**

```ts
363 |     this.drawWell(now);
364 | 
365 |     // 盤面
366 |     g.save();
367 |     g.beginPath();
368 |     // 上は落ちてくるぷよを隠すため盤面どおり。横と下は、結晶の角や針が枠から飛び出せるよう広げる
369 |     const out = this.s;
370 |     g.rect(this.fx - out, this.fy, this.s * COLS + out * 2, this.s * VISIBLE_ROWS + out);
371 |     g.clip();
372 |     if (st.anim) this.drawAnimation(st.anim, now);
373 |     else this.drawStatic(st.field, now);
374 |     if (!st.anim && st.ghost && st.current && !st.cancelHint) this.drawGhost(st.field, st.current, st.cursor);
375 |     g.restore();
376 | 
```

- L363: 盤面の背景（枠や窒息マーク）。
- L366–371: **クリッピング**。盤面の四角形を「ここからはみ出した部分は描かない」範囲に設定する。落ちてくるぷよが盤面より上で見えたり、13段目のぷよが見えたりしないようにするため。
- L372–373: アニメーション中ならそれを、そうでなければ静止した盤面を描く。
- L374: 置き先プレビュー。アニメーション中やキャンセル表示中は出さない。
- L375: クリッピングを解除。

**L377–386**

```ts
377 |     // 操作中のペア
378 |     if (!st.anim && st.current) this.drawCurrent(st.current, st.cursor, now);
379 |     if (st.cancelHint) this.drawCancelHint();
380 |     this.drawNext(st.nexts);
381 | 
382 |     this.updateParticles(dt);
383 |     this.drawParticles();
384 |     this.drawPopups(now);
385 |     g.restore();
386 | 
```

- L378: 操作中のペア（盤面の上の3段エリア、クリッピングの外）。
- L379: 「× 離すとキャンセル」。
- L380: ネクスト。
- L382–384: 破片を動かしてから描き、ポップアップを描く。
- L385: 揺れのずらしを解除。

**L387–394**

```ts
387 |     if (now < this.flashUntil) {
388 |       const p = (now - this.flashStart) / (this.flashUntil - this.flashStart);
389 |       g.fillStyle = `rgba(255,255,255,${0.22 * (1 - p)})`;
390 |       g.fillRect(0, 0, this.w, this.h);
391 |     }
392 |     this.drawBanner(now);
393 |   }
394 | 
```

- L387–391: フラッシュ中なら、画面全体に白を重ねる。時間とともに薄くする。揺れの外で描くので、揺れの影響を受けない。
- L392: 中央の大きな文字。

## 盤面の背景 drawWell

**L395–402**

```ts
395 |   private drawWell(now: number): void {
396 |     const g = this.g;
397 |     const s = this.s;
398 |     const x = this.fx;
399 |     const y = this.fy;
400 |     const w = s * COLS;
401 |     const h = s * VISIBLE_ROWS;
402 | 
```

盤面の背景、列の区切り線、窒息マーク、枠を描く。
- L398–401: 盤面の左上 (x, y) と幅・高さを、短い名前の変数に入れておく。

**L403–418**

```ts
403 |     // 宝石箱のベルベット
404 |     const bg = g.createLinearGradient(0, y, 0, y + h);
405 |     bg.addColorStop(0, '#1a1830');
406 |     bg.addColorStop(1, '#100f1f');
407 |     g.fillStyle = bg;
408 |     g.fillRect(x, y, w, h);
409 |     // 列のうっすらした区切り
410 |     g.strokeStyle = 'rgba(180,170,230,0.05)';
411 |     g.lineWidth = 1;
412 |     for (let c = 1; c < COLS; c++) {
413 |       g.beginPath();
414 |       g.moveTo(x + c * s + 0.5, y);
415 |       g.lineTo(x + c * s + 0.5, y + h);
416 |       g.stroke();
417 |     }
418 |     // 窒息点のマーク
```

- L404–408: 上から下へ、少しだけ暗くなる縦方向のグラデーションで背景を塗る（宝石箱の内張りのイメージ）。
- L410–417: 列の境目にごく薄い縦線。`+ 0.5` は、1pxの線をピクセルの境目ではなく真ん中に引いてにじませないための小技。

**L419–429**

```ts
419 |     const dx = this.cellX(DEATH_COL) + s / 2;
420 |     const dy = this.cellY(VISIBLE_ROWS - 1) + s / 2;
421 |     const r = s * 0.18;
422 |     g.strokeStyle = `rgba(255,110,140,${0.35 + 0.1 * Math.sin(now / 400)})`;
423 |     g.lineWidth = Math.max(1.5, s * 0.05);
424 |     g.beginPath();
425 |     g.moveTo(dx - r, dy - r);
426 |     g.lineTo(dx + r, dy + r);
427 |     g.moveTo(dx + r, dy - r);
428 |     g.lineTo(dx - r, dy + r);
429 |     g.stroke();
```

窒息点（3列目12段目）の × マーク。
- L419–421: マスの中心と、× の大きさ。
- L422: 不透明度を `Math.sin(now / 400)` で時間とともに揺らし、ゆっくり明滅させる。
- L424–429: 2本の斜め線で × を描く。

**L430–444**

```ts
430 |     // 枠
431 |     g.strokeStyle = 'rgba(214,190,140,0.55)';
432 |     g.lineWidth = 1.5;
433 |     g.strokeRect(x - 1, y - 1, w + 2, h + 2);
434 |     // 出現エリアの床線
435 |     g.strokeStyle = 'rgba(214,190,140,0.18)';
436 |     g.setLineDash([3, 5]);
437 |     g.beginPath();
438 |     g.moveTo(x, y - 0.5);
439 |     g.lineTo(x + w, y - 0.5);
440 |     g.stroke();
441 |     g.setLineDash([]);
442 |   }
443 | 
444 |   private drawGem(color: number, px: number, py: number, scale = 1, alpha = 1, mask = 0, variant = 0): void {
```

- L431–433: 盤面の外枠。くすんだ金色。
- L435–441: 盤面の上端に点線。`setLineDash([3, 5])` は「3px描いて5px空ける」点線の設定。使い終わったら `setLineDash([])` で実線に戻す。

## 宝石を1個描く drawGem

**L445–455**

```ts
445 |     const s = this.s;
446 |     const size = Math.round(s * this.dpr);
447 |     const g = this.g;
448 |     if (alpha !== 1) g.globalAlpha = alpha;
449 |     // つながっていなければ丸い宝石、つながっていればマスからはみ出す結晶
450 |     const sprite = mask ? crystalSprite(color, mask, variant, size) : gemSprite(color, size);
451 |     const d = s * scale * (mask ? CRYSTAL_SCALE : 1);
452 |     g.drawImage(sprite, px + (s - d) / 2, py + (s - d) / 2, d, d);
453 |     if (alpha !== 1) g.globalAlpha = 1;
454 |   }
455 | 
```

- `scale` … 大きさの倍率（消えるときに膨らませる）。`alpha` … 不透明度（置き先プレビューは半透明）。
- `mask` … どの向きとつながっているか（0なら丸い宝石）。`variant` … 結晶の形の番号。
- L446, L450: 実際のピクセル数の大きさで絵を取り出す（キャッシュがあればそれ）。結晶の絵はマスより大きいので、その分だけ大きく貼る。
- L448, L453: 不透明度を変えたら、描いた後に必ず1に戻す。
- L451–452: 拡大・縮小しても中心がずれないよう、マスの中央に合わせて貼り付ける。`drawImage(画像, x, y, 幅, 高さ)`。

## 静止した盤面 drawStatic

**L456–482**

```ts
456 |   private drawStatic(field: Field, now: number, skip = new Set<number>(), popping?: Map<number, number>): void {
457 |     const skipped = (x: number, y: number) => skip.has(key(x, y));
458 |     // 噛み合う直前のマス: まだつながっていない向きと、相手から離れているずれ
459 |     const opening = new Map<number, { mask: number; dx: number; dy: number }>();
460 |     for (const f of this.fusions) {
461 |       const t = (now - f.born) / FUSE_SNAP_MS;
462 |       if (t >= 1) continue;
463 |       const gap = this.s * 0.18 * (1 - t * t * t * t);
464 |       for (const b of f.group.bonds) {
465 |         const dx = b.px - b.x;
466 |         const dy = b.py - b.y;
467 |         const [mine, theirs] =
468 |           dx > 0
469 |             ? [LINK_RIGHT, LINK_LEFT]
470 |             : dx < 0
471 |               ? [LINK_LEFT, LINK_RIGHT]
472 |               : dy < 0
473 |                 ? [LINK_DOWN, LINK_UP]
474 |                 : [LINK_UP, LINK_DOWN];
475 |         const o = opening.get(key(b.x, b.y)) ?? { mask: 0, dx: 0, dy: 0 };
476 |         opening.set(key(b.x, b.y), { mask: o.mask | mine, dx: o.dx - dx * gap, dy: o.dy + dy * gap });
477 |         const p = opening.get(key(b.px, b.py)) ?? { mask: 0, dx: 0, dy: 0 };
478 |         opening.set(key(b.px, b.py), { ...p, mask: p.mask | theirs });
479 |       }
480 |     }
481 | 
482 |     for (let x = 0; x < COLS; x++) {
```

盤面のぷよを全部描く。アニメーション中は、消える途中のマス（`popping`）と描かないマス（`skip`）を指定して呼ばれる。
- `popping?: Map<number, number>` … マス番号 → 消える進み具合（0〜1）。
- L459: いま噛み合おうとしているマスを集める。まだつながっていない向き（`mask`）と、相手から離れているずれ（`dx, dy`）を持つ。
- L463: ずれの大きさ。`t` を4回掛けるので、はじめはゆっくり、最後に一気に縮んで「ガキッ」とぶつかる。
- L467: 動いてきた側から見た向きと、相手から見た向き（必ず反対になる）。

**L483–498**

```ts
483 |       const h = Math.min(field.height(x), VISIBLE_ROWS);
484 |       for (let y = 0; y < h; y++) {
485 |         const k = key(x, y);
486 |         if (skip.has(k)) continue;
487 |         const c = field.get(x, y)!;
488 |         const o = popping ? undefined : opening.get(k);
489 |         const px = this.cellX(x) + (o?.dx ?? 0);
490 |         const py = this.cellY(y) + (o?.dy ?? 0);
491 |         const mask = linkMask(field, x, y, skipped) & ~(o?.mask ?? 0);
492 |         const p = popping?.get(k);
493 |         if (p !== undefined) {
494 |           this.drawPopping(c, px, py, p, mask, k);
495 |           continue;
496 |         }
497 |         this.drawGem(c, px, py, 1, 1, mask, this.variant(k));
498 |         if (mask & LINK_RIGHT && mask & LINK_UP) this.drawCore(field, x, y, c, skipped);
```

1マスずつ描く。
- L486: 描かないマスなら飛ばす。
- L491: どの向きとつながっているか。噛み合う前の向きは `& ~` で取り除くので、噛み合う瞬間に丸い宝石から結晶へ切り替わる。
- L493: 消える途中のマスなら、専用の描き方をして次へ。
- L497: つながりと、そのマスに決まっている形で描く。

**L499–510**

```ts
499 |         // ときどき走るきらめき
500 |         const phase = ((x * 7.13 + y * 3.71 + c * 1.9) % 4.7) * 1000;
501 |         const t = (now + phase) % 4200;
502 |         if (t < 260) {
503 |           const a = Math.sin((t / 260) * Math.PI);
504 |           drawSparkle(this.g, px + this.s * 0.3, py + this.s * 0.28, this.s * 0.22, a * 0.9);
505 |         }
506 |       }
507 |     }
508 |     this.drawFusions(field, now, skipped, popping);
509 |   }
510 | 
```

ときどき宝石がキラッと光る演出。
- L500: マスごとにずらし量 `phase` を決める。位置と色から計算するだけなので、同じマスは毎回同じずれになり、ランダムに見えるのに点滅しない。
- L501: 4.2秒周期のうち、今どこにいるか。
- L502–504: 周期の最初の0.26秒だけ光る。`Math.sin(0〜π)` で、0 → 1 → 0 と滑らかに明るくなって消える。

## 結晶のすき間を埋める drawCore

**L511–533**

```ts
511 |   private variant(k: number): number {
512 |     return this.variants.get(k) ?? k % CRYSTAL_VARIANTS;
513 |   }
514 | 
515 |   /** 2×2 で固まったとき、4マスの真ん中にできるすき間を小さな結晶で埋める */
516 |   private drawCore(field: Field, x: number, y: number, c: number, skipped: (x: number, y: number) => boolean): void {
517 |     if (!(linkMask(field, x + 1, y, skipped) & LINK_UP) || !(linkMask(field, x, y + 1, skipped) & LINK_RIGHT)) return;
518 |     const g = this.g;
519 |     const cx = this.cellX(x + 1);
520 |     const cy = this.cellY(y);
521 |     const r = this.s * 0.16;
522 |     this.later.push(() => {
523 |       g.fillStyle = gemStyle(c).light;
524 |       g.beginPath();
525 |       g.moveTo(cx, cy - r);
526 |       g.lineTo(cx + r, cy);
527 |       g.lineTo(cx, cy + r);
528 |       g.lineTo(cx - r, cy);
529 |       g.closePath();
530 |       g.fill();
531 |     });
532 |   }
533 | 
```

`variant(k)` … そのマスの結晶の形の番号。まだ決まっていなければ、マスの番号から決める（毎回同じになるので、ちらつかない）。

2×2 に固まると、4つの結晶の真ん中にすき間ができる。そこを明るい小さなひし形で埋める。
隣のマスを後から描くと隠れてしまうので、描く処理を `later` に入れておき、全部のマスを描いた後にまとめて実行する。

## 噛み合った後の光 drawFusions

**L534–596**

```ts
534 |   /** 噛み合った後の光: 塊の中を伝わる輝き、継ぎ目の閃光、結晶の針 */
535 |   private drawFusions(
536 |     field: Field,
537 |     now: number,
538 |     skipped: (x: number, y: number) => boolean,
539 |     popping?: Map<number, number>,
540 |   ): void {
541 |     // 隣のマスを描き終えてからでないと隠れるもの
542 |     for (const draw of this.later) draw();
543 |     this.later = [];
544 | 
545 |     const g = this.g;
546 |     const s = this.s;
547 |     const gone = (x: number, y: number, c: number) =>
548 |       skipped(x, y) || popping?.has(key(x, y)) || y >= field.height(x) || field.get(x, y) !== c;
549 |     g.save();
550 |     g.globalCompositeOperation = 'lighter';
551 |     for (const f of this.fusions) {
552 |       const { color, cells, bonds } = f.group;
553 |       const power = Math.min(1, (cells.length - 1) / 4);
554 |       const e = now - f.born - FUSE_SNAP_MS;
555 |       if (e < 0) continue;
556 |       for (const c of cells) {
557 |         const t = (e - c.dist * FUSE_WAVE_MS) / FUSE_GLOW_MS;
558 |         if (t < 0 || t >= 1 || gone(c.x, c.y, color)) continue;
559 |         const a = (1 - t) * (1 - t);
560 |         const mask = linkMask(field, c.x, c.y, skipped);
561 |         // 同じ絵を加算で重ねて、結晶そのものを内側から光らせる
562 |         const v = this.variant(key(c.x, c.y));
563 |         this.drawGem(color, this.cellX(c.x), this.cellY(c.y), 1, a, mask, v);
564 |         this.drawGem(color, this.cellX(c.x), this.cellY(c.y), 1, a * (0.5 + 0.5 * power), mask, v);
565 |       }
566 |       const t = e / FUSE_GLOW_MS;
567 |       if (t >= 1) continue;
568 |       const grow = Math.min(1, e / NEEDLE_MS);
569 |       bonds.forEach((b, i) => {
570 |         if (gone(b.x, b.y, color) || gone(b.px, b.py, color)) return;
571 |         const { x, y } = this.seamCenter(b);
572 |         g.globalAlpha = Math.pow(1 - t, 1.5);
573 |         f.needles[i].forEach((n, k) => {
574 |           g.fillStyle = k < 4 ? '#ffffff' : gemStyle(color).light;
575 |           this.needle(x, y, n.angle, s * n.length * grow, s * n.width);
576 |         });
577 |       });
578 |     }
579 |     g.restore();
580 |   }
581 | 
582 |   /** 根元のすぐ先が一番太く、そこから長く細くとがる結晶の針 */
583 |   private needle(x: number, y: number, angle: number, length: number, width: number): void {
584 |     const g = this.g;
585 |     const cos = Math.cos(angle);
586 |     const sin = Math.sin(angle);
587 |     const k = length * 0.1;
588 |     g.beginPath();
589 |     g.moveTo(x, y);
590 |     g.lineTo(x + cos * k - sin * width, y + sin * k + cos * width);
591 |     g.lineTo(x + cos * length, y + sin * length);
592 |     g.lineTo(x + cos * k + sin * width, y + sin * k - cos * width);
593 |     g.closePath();
594 |     g.fill();
595 |   }
596 | 
```

- L547: もう消えたか、別の色に変わったマスか。そのマスには光を描かない。
- L557: 新しいつながりから遠いマスほど遅れて光る。これで光がかたまりの中を伝わっていくように見える。
- L562: 同じ形の絵を「足し算」の合成で重ねて、結晶を内側から光らせる。
- L568: 針が伸びる進み具合。
- L573: `onFuse` で決めた針を描く。盤面の枠からはみ出してもよい。

`needle` … 根元のすぐ先が一番太く、そこから長く細くとがる針1本。

## 消える瞬間 drawPopping

**L597–635**

```ts
597 |   /** 消えるぷよ。白いひびが一気に走り、次の瞬間には砕けてなくなる（破片は onPop が飛ばす） */
598 |   private drawPopping(color: number, px: number, py: number, p: number, mask: number, k: number): void {
599 |     const g = this.g;
600 |     const s = this.s;
601 |     const cx = px + s / 2;
602 |     const cy = py + s / 2;
603 |     if (p >= CRACK) {
604 |       // 砕けた瞬間の閃光
605 |       const t = (p - CRACK) / (1 - CRACK);
606 |       g.save();
607 |       g.globalCompositeOperation = 'lighter';
608 |       g.globalAlpha = (1 - t) * (1 - t) * 0.7;
609 |       const flash = g.createRadialGradient(cx, cy, 0, cx, cy, s * 0.75);
610 |       flash.addColorStop(0, '#ffffff');
611 |       flash.addColorStop(1, 'rgba(255,255,255,0)');
612 |       g.fillStyle = flash;
613 |       g.fillRect(px - s * 0.25, py - s * 0.25, s * 1.5, s * 1.5);
614 |       g.restore();
615 |       return;
616 |     }
617 |     const t = p / CRACK;
618 |     this.drawGem(color, px, py, 1, 1, mask, this.variant(k));
619 |     g.save();
620 |     g.translate(cx, cy);
621 |     g.scale(s, s);
622 |     g.strokeStyle = '#ffffff';
623 |     g.globalAlpha = 0.5 + 0.5 * t;
624 |     g.lineWidth = 0.035;
625 |     g.lineJoin = 'miter';
626 |     g.beginPath();
627 |     for (const piece of this.cracks.get(k) ?? []) {
628 |       // ひびは割れた点から外へ伸びていく。縁はなぞらず、割れ目だけを描く
629 |       const crack = piece.length === 3 ? piece : piece.slice(0, 2);
630 |       crack.forEach(([x, y], i) => (i ? g.lineTo(x * t, y * t) : g.moveTo(x * t, y * t)));
631 |     }
632 |     g.stroke();
633 |     g.restore();
634 |   }
635 | 
```

`p` は 0（消え始め）〜 1（消え終わり）。
- L603: 砕けた後。宝石はもう描かず、閃光だけを出す。飛び散る破片は `onPop` が作ったもの。
- L617: 砕ける前。宝石の上に、割れた点から外へ伸びていく白いひびを描く。
- `globalCompositeOperation = 'lighter'` … 色を「足し算」で重ねる合成方法。重なるほど明るくなるので、光っている感じが出る。

## 落ちているぷよ drawMovers

**L636–644**

```ts
636 |   private drawMovers(moves: Move[], elapsed: number, msPerRow: number): void {
637 |     for (const m of moves) {
638 |       if (m.vanished) continue;
639 |       const fallen = msPerRow > 0 ? elapsed / msPerRow : Infinity;
640 |       const y = Math.max(m.toY, m.fromY - fallen);
641 |       this.drawGem(m.color, this.cellX(m.x), this.fy + (VISIBLE_ROWS - 1 - y) * this.s);
642 |     }
643 |   }
644 | 
```

- `elapsed` … 落ち始めてからの経過時間、`msPerRow` … 1段落ちるのにかかる時間。
- L639: 何段ぶん落ちたか。時間が0の設定なら一瞬で着地（`Infinity` は無限大）。
- L640: 落ち始めの段から落ちた段数を引く。ただし着地点より下には行かない。段が小数になるので、マスの途中にいる状態が描ける＝滑らかに落ちる。
- L641: 小数の段を画面の座標に変換して描く。

## 1手のアニメーション drawAnimation

**L645–654**

```ts
645 |   private drawAnimation(anim: TurnAnimation, now: number): void {
646 |     const e = anim.clock.elapsed;
647 |     const tl = anim.turn.timeline;
648 |     if (e < tl.placeEnd) {
649 |       this.drawStatic(anim.before, now);
650 |       this.g.save();
651 |       this.drawMovers(anim.turn.placeMoves, e, CONFIG.PLACE_FALL_MS_PER_ROW);
652 |       this.g.restore();
653 |       return;
654 |     }
```

経過時間 `e`（`anim.clock.elapsed`）と時刻表を比べて、「今どの場面か」を判定して描く。時間を巻き戻したり飛ばしたりしても、その時刻の絵が正しく描ける作り。
- L648–654: 置いたぷよの落下中。置く前の盤面を描き、その上に落ちているぷよを描く。（L650 と L652 の save/restore は描画設定を変えていないので実質的な意味はなく、消しても動作は変わらない。）

**L655–662**

```ts
655 |     const steps = anim.turn.chain.steps;
656 |     for (let i = 0; i < steps.length; i++) {
657 |       const t = tl.steps[i];
658 |       const frame = anim.frames[i];
659 |       if (e < t.popStart) {
660 |         this.drawStatic(frame, now);
661 |         return;
662 |       }
```

連鎖ごとに場面を判定する。
- L657–658: i連鎖目の時刻と、その連鎖の前の盤面。
- L659–662: まだ消え始めていない（連鎖間の小休止）なら、その盤面をそのまま描く。

**L663–668**

```ts
663 |       if (e < t.fallStart) {
664 |         const p = CONFIG.CHAIN_POP_MS > 0 ? (e - t.popStart) / CONFIG.CHAIN_POP_MS : 1;
665 |         const popping = new Map(steps[i].cleared.map((c) => [key(c.x, c.y), p] as [number, number]));
666 |         this.drawStatic(frame, now, new Set(), popping);
667 |         return;
668 |       }
```

消えている最中。
- L664: 消える進み具合 0〜1。
- L665: 消えるマスそれぞれに進み具合を対応づけた Map を作る。`as [number, number]` は「2要素の組」だと TypeScript に教えるための書き方。

**L669–679**

```ts
669 |       if (e < t.fallEnd) {
670 |         const skip = new Set(steps[i].cleared.map((c) => key(c.x, c.y)));
671 |         for (const m of steps[i].falls) skip.add(key(m.x, m.fromY));
672 |         this.drawStatic(frame, now, skip);
673 |         this.drawMovers(steps[i].falls, e - t.fallStart, CONFIG.CHAIN_FALL_MS_PER_ROW);
674 |         return;
675 |       }
676 |     }
677 |     this.drawStatic(anim.frames[anim.frames.length - 1], now);
678 |   }
679 | 
```

消えた後に落ちている最中。
- L670–671: 描かないマス＝消えたマスと、落ちているぷよの元の位置。
- L672–673: 残っているぷよを描き、落ちているぷよを途中の位置に描く。
- L677: 全部の連鎖が終わっていれば、最後の盤面を描く。

**L680–684**

```ts
680 |   private pairCells(cursor: Cursor): { ax: number; cx: number } {
681 |     const ax = clampPlacement(cursor.x, cursor.rot);
682 |     return { ax, cx: ax + CHILD_DX[cursor.rot] };
683 |   }
684 | 
```

`pairCells()` … カーソルから、軸ぷよの列と子ぷよの列を求める。

## 置き先プレビュー drawGhost

**L685–700**

```ts
685 |   private drawGhost(field: Field, pair: Pair, cursor: Cursor): void {
686 |     const probe = field.clone();
687 |     const moves = probe.place(pair, cursor.x, cursor.rot);
688 |     for (const m of moves) {
689 |       if (m.vanished || m.toY >= VISIBLE_ROWS) continue;
690 |       const px = this.cellX(m.x);
691 |       const py = this.cellY(m.toY);
692 |       this.drawGem(m.color, px, py, 0.9, 0.32);
693 |       this.g.strokeStyle = 'rgba(255,255,255,0.35)';
694 |       this.g.lineWidth = 1;
695 |       this.g.beginPath();
696 |       this.g.arc(px + this.s / 2, py + this.s / 2, this.s * 0.44, 0, Math.PI * 2);
697 |       this.g.stroke();
698 |     }
699 |   }
700 | 
```

- L686–687: 盤面を複製して試しに置いてみる。本物の盤面は変わらない。
- L689: 消えるぷよや、12段目より上に乗るぷよは描かない。
- L692: 少し小さく（0.9倍）、半透明（0.32）で描く。
- L693–697: 白い細い円で輪郭をつけて、本物のぷよと区別しやすくする。

## 操作中のペア drawCurrent

**L701–717**

```ts
701 |   private drawCurrent(pair: Pair, cursor: Cursor, now: number): void {
702 |     const s = this.s;
703 |     const { ax, cx } = this.pairCells(cursor);
704 |     // 軸ぷよは常に中段に固定し、子ぷよだけを向きに応じて上下左右に出す
705 |     const axisY = this.fy - 2 * s;
706 |     const childY = cursor.rot === 0 ? axisY - s : cursor.rot === 2 ? axisY + s : axisY;
707 |     this.drawGem(pair.child, this.cellX(cx), childY);
708 |     this.drawGem(pair.axis, this.cellX(ax), axisY);
709 |     // 軸ぷよの目印
710 |     const g = this.g;
711 |     g.strokeStyle = `rgba(255,236,190,${0.65 + 0.25 * Math.sin(now / 180)})`;
712 |     g.lineWidth = Math.max(1.5, s * 0.06);
713 |     g.beginPath();
714 |     g.arc(this.cellX(ax) + s / 2, axisY + s / 2, s * 0.49, 0, Math.PI * 2);
715 |     g.stroke();
716 |   }
717 | 
```

盤面の上の3段エリアに、今置こうとしているペアを描く。
- L705: 軸ぷよは常に中段（盤面の上端から2マス上）に固定。
- L706: 子ぷよは、上向きなら1段上、下向きなら1段下、横向きなら同じ段。
- L707–708: 子ぷよ → 軸ぷよの順に描く。
- L711: 軸ぷよの目印のリング。`Math.sin(now / 180)` で明るさを揺らして脈打つように見せる。

## キャンセル表示 drawCancelHint

**L718–740**

```ts
718 |   private drawCancelHint(): void {
719 |     const g = this.g;
720 |     const s = this.s;
721 |     const cx = this.fx + (s * COLS) / 2;
722 |     const cy = this.fy + s * 3;
723 |     g.save();
724 |     g.fillStyle = 'rgba(14,13,26,0.82)';
725 |     g.strokeStyle = 'rgba(255,143,168,0.8)';
726 |     g.lineWidth = 1.5;
727 |     const w = s * 4.6;
728 |     const h = s * 1.5;
729 |     g.beginPath();
730 |     g.roundRect(cx - w / 2, cy - h / 2, w, h, s * 0.25);
731 |     g.fill();
732 |     g.stroke();
733 |     g.textAlign = 'center';
734 |     g.textBaseline = 'middle';
735 |     g.fillStyle = '#ff8fa8';
736 |     g.font = `700 ${Math.round(s * 0.42)}px "Zen Kaku Gothic New", sans-serif`;
737 |     g.fillText('× 離すとキャンセル', cx, cy);
738 |     g.restore();
739 |   }
740 | 
```

盤面の上のほうに「× 離すとキャンセル」の札を出す。
- L730: `roundRect(x, y, 幅, 高さ, 角の丸み)` で角の丸い四角形。
- L733–734: 文字を中心揃え・上下中央揃えにする。
- L736: フォント指定。CSS の `font` と同じ書き方（太さ 大きさ 書体名）。

## ネクスト drawNext

**L741–761**

```ts
741 |   private drawNext(nexts: Pair[]): void {
742 |     const g = this.g;
743 |     const s = this.s;
744 |     g.fillStyle = 'rgba(214,190,140,0.75)';
745 |     g.font = `600 ${Math.max(10, Math.round(s * 0.34))}px "Chakra Petch", "Zen Kaku Gothic New", sans-serif`;
746 |     g.textAlign = 'left';
747 |     g.textBaseline = 'top';
748 |     g.fillText('NEXT', this.nx, this.fy - s * SPAWN_ROWS);
749 |     let y = this.fy - s * (SPAWN_ROWS - 0.55);
750 |     nexts.forEach((p, i) => {
751 |       const scale = i === 0 ? 1 : 0.72;
752 |       const ps = s * scale;
753 |       const x = this.nx + (i === 0 ? 0 : s * 0.1);
754 |       g.fillStyle = 'rgba(30,28,56,0.8)';
755 |       g.fillRect(x - 3, y - 3, ps + 6, ps * 2 + 6);
756 |       this.drawGemSized(p.child, x, y, ps);
757 |       this.drawGemSized(p.axis, x, y + ps, ps);
758 |       y += ps * 2 + s * 0.45;
759 |     });
760 |   }
761 | 
```

- L744–748: 「NEXT」の文字を、上の3段エリアの上端の高さに書く。
- L750–759: ネクストを上から順に描く。1つ目は等倍、2つ目は0.72倍の小さめ。子ぷよが上、軸ぷよが下（実際に出てくるときの向き）。
- L755: 宝石の後ろに暗い四角を敷く。
- L758: 次のペアを描く位置へ下げる。

**L762–766**

```ts
762 |   private drawGemSized(color: number, x: number, y: number, size: number): void {
763 |     const sprite = gemSprite(color, Math.round(this.s * this.dpr));
764 |     this.g.drawImage(sprite, x, y, size, size);
765 |   }
766 | 
```

`drawGemSized()` … 好きな大きさで宝石を描く（ネクスト用）。絵は盤面と同じ大きさのものを縮小して使う。

## 破片を動かす updateParticles

**L767–784**

```ts
767 |   private updateParticles(dt: number): void {
768 |     const sec = dt / 1000;
769 |     for (const p of this.particles) {
770 |       p.life += sec;
771 |       if (p.life < 0) continue;
772 |       p.x += p.vx * sec;
773 |       p.y += p.vy * sec;
774 |       if (p.kind === 'shard') p.vy += this.s * 9 * sec;
775 |       if (p.kind === 'glass') {
776 |         p.vy += this.s * 20 * sec;
777 |         p.tumble! += p.vt! * sec;
778 |       }
779 |       p.vx *= 1 - 1.5 * sec;
780 |       p.rot += p.vr * sec;
781 |     }
782 |     this.particles = this.particles.filter((p) => p.life < p.maxLife);
783 |   }
784 | 
```

簡単な物理計算。`dt` はミリ秒なので秒に直して使う。
- L770: 経過時間を足す。
- L772–773: 位置 += 速度 × 時間。
- L774–778: 破片は重力で下向きに加速する。ガラスの破片は重く、裏返りながら落ちる。
- L779: 横方向は空気抵抗のように少しずつ減速。
- L780: 回転。
- L782: 寿命が来た粒を取り除く。`filter` は条件を満たす要素だけを残した新しい配列を作る。

## 破片を描く drawParticles

**L785–813**

```ts
785 |   private drawParticles(): void {
786 |     const g = this.g;
787 |     for (const p of this.particles) {
788 |       if (p.life < 0) continue;
789 |       const a = 1 - p.life / p.maxLife;
790 |       if (p.shape) {
791 |         this.drawGlass(p, a);
792 |         continue;
793 |       }
794 |       if (p.kind === 'spark') {
795 |         drawSparkle(g, p.x, p.y, p.size * (0.6 + a * 0.6), a);
796 |         continue;
797 |       }
798 |       g.save();
799 |       g.globalAlpha = a;
800 |       g.translate(p.x, p.y);
801 |       g.rotate(p.rot);
802 |       g.fillStyle = p.color;
803 |       g.beginPath();
804 |       g.moveTo(0, -p.size);
805 |       g.lineTo(p.size * 0.6, 0);
806 |       g.lineTo(0, p.size);
807 |       g.lineTo(-p.size * 0.6, 0);
808 |       g.closePath();
809 |       g.fill();
810 |       g.restore();
811 |     }
812 |   }
813 | 
```

- L789: 残り寿命の割合を不透明度にして、だんだん消えていくようにする。
- L794–797: 白い光の粒は十字のきらめきで描く。
- L798–810: 色付きの破片はひし形。`translate` で破片の位置に原点を移し、`rotate` で回してから、原点を中心にひし形を描く。こうすると回転の計算を自分で書かずに済む。

**L814–832**

```ts
814 |   /** ガラスの破片。数が多いので、座標は自分で計算して描画設定の切り替えを減らす */
815 |   private drawGlass(p: Particle, a: number): void {
816 |     const g = this.g;
817 |     // 薄い板が裏返りながら飛ぶように、横幅を伸び縮みさせる。正面を向いた瞬間だけ光る
818 |     const face = Math.cos(p.tumble!);
819 |     const cos = Math.cos(p.rot);
820 |     const sin = Math.sin(p.rot);
821 |     g.globalAlpha = Math.min(1, a * 3) * 0.9;
822 |     g.fillStyle = face > 0.94 && p.life > 0.08 ? '#ffffff' : p.color;
823 |     g.beginPath();
824 |     for (const [x, y] of p.shape!) g.lineTo(p.x + x * face * cos - y * sin, p.y + x * face * sin + y * cos);
825 |     g.closePath();
826 |     g.fill();
827 |     g.strokeStyle = 'rgba(255,255,255,0.65)';
828 |     g.lineWidth = 1;
829 |     g.stroke();
830 |     g.globalAlpha = 1;
831 |   }
832 | 
```

`drawGlass` … ガラスの破片1つ。
- L818: 横幅を伸び縮みさせると、薄い板が裏返りながら飛んでいるように見える。
- L822: ちょうど正面を向いた瞬間だけ白く光らせる。
- 破片は数が多いので、`save` や `rotate` を使わず、回した後の座標を自分で計算して軽くしている。
- 消える直前まで透けさせない。ガラスらしい硬さが残る。

## 連鎖のポップアップ drawPopups

**L833–846**

```ts
833 |   private drawPopups(now: number): void {
834 |     const g = this.g;
835 |     const s = this.s;
836 |     const LIFE = 700;
837 |     this.popups = this.popups.filter((p) => now - p.born < LIFE);
838 |     for (const p of this.popups) {
839 |       const t = (now - p.born) / LIFE;
840 |       const a = t < 0.7 ? 1 : 1 - (t - 0.7) / 0.3;
841 |       const rise = s * 0.8 * Math.sqrt(t);
842 |       const big = Math.min(1.9, 0.9 + p.chain * 0.07);
843 |       const pop = t < 0.12 ? 0.6 + (t / 0.12) * 0.4 : 1;
844 |       const x = Math.min(Math.max(p.x, this.fx + s * 1.6), this.fx + s * (COLS - 1.6));
845 |       const y = p.y - rise;
846 |       g.save();
```

- L836–837: 表示時間は0.7秒。過ぎたものは取り除く。
- L839: 進み具合 0〜1。
- L840: 70%までは不透明、そこから消えていく。
- L841: 上に浮かぶ量。`Math.sqrt` を使うと、最初は速く後でゆっくりになる。
- L842: 連鎖数が多いほど文字を大きく（最大1.9倍）。
- L843: 出た瞬間だけ小さい状態からポンと大きくなる。
- L844: 文字が盤面からはみ出さないよう、横位置を内側に収める。

**L847–870**

```ts
847 |       g.globalAlpha = a;
848 |       g.textAlign = 'center';
849 |       g.textBaseline = 'middle';
850 |       g.font = `400 ${Math.round(s * 0.62 * big * pop)}px "Dela Gothic One", "Zen Kaku Gothic New", sans-serif`;
851 |       g.lineWidth = Math.max(2, s * 0.12);
852 |       g.strokeStyle = 'rgba(10,8,24,0.85)';
853 |       g.fillStyle = p.chain >= 10 ? '#ffe28a' : p.chain >= 5 ? '#ffd0f0' : '#ffffff';
854 |       const label = `${p.chain}連鎖`;
855 |       g.strokeText(label, x, y);
856 |       g.fillText(label, x, y);
857 |       g.font = `600 ${Math.round(s * 0.36)}px "Chakra Petch", sans-serif`;
858 |       const sc = `+${p.score.toLocaleString('en-US')}`;
859 |       g.strokeText(sc, x, y + s * 0.55 * big);
860 |       g.fillStyle = '#d8f6ff';
861 |       g.fillText(sc, x, y + s * 0.55 * big);
862 |       if (p.allClearBonus) {
863 |         g.fillStyle = '#9fffd6';
864 |         g.strokeText('ALL CLEAR BONUS', x, y + s * 0.95 * big);
865 |         g.fillText('ALL CLEAR BONUS', x, y + s * 0.95 * big);
866 |       }
867 |       g.restore();
868 |     }
869 |   }
870 | 
```

- L850–856: 「3連鎖」の文字。太い暗い縁取り（`strokeText`）を先に描き、その上に塗り（`fillText`）を重ねると、背景に関係なく読みやすい。色は 10連鎖以上で金、5連鎖以上でピンク、それ以外は白。
- L857–861: 「+1,280」の得点。`toLocaleString('en-US')` で3桁ごとにカンマを入れる。
- L862–866: 全消しボーナスが乗っていれば、その下に「ALL CLEAR BONUS」。

## 中央の大きな文字 drawBanner

**L871–891**

```ts
871 |   private drawBanner(now: number): void {
872 |     if (now >= this.bannerUntil) return;
873 |     const g = this.g;
874 |     const s = this.s;
875 |     const t = (now - this.bannerStart) / (this.bannerUntil - this.bannerStart);
876 |     const a = t < 0.15 ? t / 0.15 : t > 0.75 ? (1 - t) / 0.25 : 1;
877 |     const cx = this.fx + (s * COLS) / 2;
878 |     const cy = this.fy + (s * VISIBLE_ROWS) * 0.42;
879 |     g.save();
880 |     g.globalAlpha = Math.max(0, a);
881 |     g.textAlign = 'center';
882 |     g.textBaseline = 'middle';
883 |     g.font = `400 ${Math.round(s * 0.8)}px "Dela Gothic One", sans-serif`;
884 |     g.lineWidth = s * 0.16;
885 |     g.strokeStyle = 'rgba(10,8,24,0.9)';
886 |     g.fillStyle = '#ffe9a8';
887 |     g.strokeText(this.bannerText, cx, cy);
888 |     g.fillText(this.bannerText, cx, cy);
889 |     g.restore();
890 |   }
891 | }
```

- L872: 表示期間が過ぎていれば何もしない。
- L875: 進み具合 0〜1。
- L876: 最初の15%でふわっと現れ、最後の25%で消える。
- L878: 盤面の高さの42%あたり（中央より少し上）に出す。
- L883–888: ポップアップと同じく、縁取り→塗りの順で描く。
