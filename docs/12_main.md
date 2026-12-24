# src/main.ts

アプリ全体を組み立てて動かす、一番上のファイル。`index.html` から最初に読み込まれる。

担当していること:
- 画面の状態（メニュー／プレイ中／結果）の切り替え
- 入力（controls.ts）から頼まれた操作を、ゲーム（game.ts）に伝える
- **時間の管理**。いつ始まったか、演出中で操作できないのはいつまでか、いつ終わったか、ペナルティはいくらか
- 毎フレームの処理（演出のきっかけを出す、HUDを更新する、描画を頼む）
- メニュー・オプション・ランキング・結果画面の中身を作る

時刻はすべて `performance.now()` で取る。ページを開いてからの経過ミリ秒で、小数まで正確。`Date.now()` と違い、パソコンの時計を合わせ直しても影響されない。

## 読み込み

**L1–32**

```ts
  1 | import './style.css';
  2 | import { registerSW } from 'virtual:pwa-register';
  3 | import { CONFIG, configSignature } from './config';
  4 | import { sound } from './audio/sound';
  5 | import { findFusions } from './core/bonds';
  6 | import { advanceClock } from './core/clock';
  7 | import { Field, clampPlacement, type Rotation } from './core/field';
  8 | import { Game } from './core/game';
  9 | import { randomSeed } from './core/tsumo';
 10 | import { Keyboard, Pointer, TwoHand, type ControlHandlers } from './input/controls';
 11 | import { ButtonPad } from './input/pad';
 12 | import { SwipeControl } from './input/swipe';
 13 | import {
 14 |   clearRecords,
 15 |   exportRecords,
 16 |   getHistory,
 17 |   getTop,
 18 |   hasOldRuns,
 19 |   importRecords,
 20 |   submitRecord,
 21 |   type RunRecord,
 22 |   type SavedRun,
 23 |   type SubmitResult,
 24 | } from './records';
 25 | import { HistoryChart, bestSteps } from './render/history';
 26 | import { Renderer, type Cursor, type TurnAnimation } from './render/renderer';
 27 | import {
 28 |   loadOptions,
 29 |   saveOptions,
 30 |   type Options,
 31 | } from './storage';
 32 | 
```

- L1: CSS を読み込む。Vite がこれを見てページにスタイルを適用する（`vite-env.d.ts` の宣言で TypeScript にも CSS の import を許可している）。
- L2: オフライン対応（PWA）の登録をする関数。`virtual:pwa-register` は実際のファイルではなく、ビルドの道具（vite-plugin-pwa）がその場で用意するモジュール。
- L3–31: 各ファイルから必要なものを読み込む。`import { ... } from` を複数行に分けて書くこともできる。L11 の `ButtonPad` はボタン方式、L12 の `SwipeControl` はスワイプ方式のタッチ操作。

## 画面の部品を取ってくる

**L33–35**

```ts
 33 | // ---------- DOM ----------
 34 | const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
 35 | const canvas = $<HTMLCanvasElement>('board');
```

- L34: `$` という短い名前の関数を作る。`document.getElementById(id)` で HTML の部品を id で探す。
  - `<T extends HTMLElement = HTMLElement>` はジェネリクス。`$<HTMLButtonElement>('undo')` のように書くと「ボタンとして」取り出せて、ボタン専用の機能（`disabled` など）が使える。何も書かなければ普通の HTML 要素。
  - `as T` は「この型だと思って扱ってよい」という指定。
- L35: 盤面を描く canvas。

**L36–62**

```ts
 36 | const ui = {
 37 |   time: $('time'),
 38 |   score: $('score'),
 39 |   target: $('target'),
 40 |   bar: $('bar'),
 41 |   seed: $('seed'),
 42 |   maxchain: $('maxchain'),
 43 |   moves: $('moves'),
 44 |   keyhelp: $('keyhelp'),
 45 |   penalty: $('penalty'),
 46 |   undo: $<HTMLButtonElement>('undo'),
 47 |   fast: $<HTMLButtonElement>('fast'),
 48 |   resultUndo: $<HTMLButtonElement>('result-undo'),
 49 |   menu: $('menu'),
 50 |   options: $('options'),
 51 |   ranking: $('ranking'),
 52 |   result: $('result'),
 53 |   targets: $('targets'),
 54 |   seedRandom: $<HTMLButtonElement>('seed-random'),
 55 |   seedFixed: $<HTMLButtonElement>('seed-fixed'),
 56 |   seedInput: $<HTMLInputElement>('seed-input'),
 57 |   howto: $('howto'),
 58 |   rankTabs: $('rank-tabs'),
 59 |   rankBody: $('rank-body'),
 60 |   rankNote: $('rank-note'),
 61 | };
 62 | 
```

よく使う画面の部品をまとめて取り出し、`ui.time` のような名前で使えるようにしておく。毎回 `getElementById` するより速く、書くのも楽。

## 表示用の小さな関数

**L63–71**

```ts
 63 | // ---------- 表示用ユーティリティ ----------
 64 | export function formatTime(ms: number): string {
 65 |   const cs = Math.floor(Math.max(0, ms) / 10);
 66 |   const m = Math.floor(cs / 6000);
 67 |   const s = Math.floor((cs % 6000) / 100);
 68 |   const c = cs % 100;
 69 |   return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
 70 | }
 71 | const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
```

`formatTime(ms)` … ミリ秒を `1:23.45` の形にする。
- L65: 1/100秒単位（センチ秒）に直す。`Math.max(0, ms)` で負にならないようにする。
- L66: 分 = 6000センチ秒ごとに1。
- L67: 秒 = 分を除いた残りを100で割る。
- L68: 1/100秒の部分。
- L69: `padStart(2, '0')` で、1桁なら頭に0をつけて2桁にする（`5` → `05`）。

**L72–74**

```ts
 72 | const fmt = (n: number) => n.toLocaleString('en-US');
 73 | const targetLabel = (t: number) => (t >= 10_000 ? `${t / 10_000}万` : fmt(t));
 74 | 
```

- `wait(ms)` … 指定した時間が過ぎるのを待つ（`await` で使う）。
- `fmt(n)` … 3桁ごとにカンマ（`100000` → `100,000`）。
- `targetLabel(t)` … 目標点を「10万」「1000万」のような日本語表記にする。

## アプリの状態

**L75–77**

```ts
 75 | // ---------- 状態 ----------
 76 | type Mode = 'menu' | 'playing' | 'result';
 77 | 
```

`Mode` … 今どの画面か。`'menu'`（メニュー）、`'playing'`（プレイ中）、`'result'`（結果画面）。

**L78–108**

```ts
 78 | let options: Options = loadOptions();
 79 | let mode: Mode = 'menu';
 80 | let target = CONFIG.TARGETS[0];
 81 | let seedMode: 'random' | 'fixed' = 'random';
 82 | let game: Game | null = null;
 83 | let cursor: Cursor = { x: 2, rot: 0 };
 84 | let anim: TurnAnimation | null = null;
 85 | let firedPops = 0;
 86 | let firedLands = 0;
 87 | let startAt = 0;
 88 | /** この連鎖を早送りしているか（連鎖が終わると元に戻る） */
 89 | let fastForward = false;
 90 | /** 連鎖でタイムを止めていた時間の合計 */
 91 | let frozenMs = 0;
 92 | let endAt: number | null = null;
 93 | let endHandled = false;
 94 | let shownScore = 0;
 95 | let revealedScore = 0;
 96 | let revealedMaxChain = 0;
 97 | /** 1手戻したぶんの合計ペナルティ */
 98 | let penaltyMs = 0;
 99 | /** タッチ/マウスで「離すとキャンセル」の位置にいる */
100 | let cancelHint = false;
101 | let rankTarget = target;
102 | let rankView: 'list' | 'graph' = 'list';
103 | /** 以前の測り方（連鎖中もタイムが進む）の記録を見ているか */
104 | let rankOld = false;
105 | /** グラフの期間。日数か 'all' */
106 | let chartDays = '30';
107 | let rankRequest = 0;
108 | 
```

アプリ全体で使う変数。`let` なので途中で値が変わる。
- `options` … オプション設定。起動時に保存データから読み込む。
- `target` … 選んでいる目標点。`seedMode` … シードの選び方。
- `game` … 今のゲーム。メニュー中は `null`。
- `cursor` … 操作中ペアの位置と向き。
- `anim` … 再生中の1手のアニメーション。`firedPops` … そのうち何連鎖目まで「消えた瞬間の処理」を済ませたか。
- `startAt` … ゲーム開始時刻。
- `firedLands` … 何回目の着地まで「噛み合った瞬間の処理」を済ませたか。
- `fastForward` … この連鎖を早送りしているか。`frozenMs` … 連鎖でタイムを止めていた時間の合計。
- `endAt` … ゲームが終わる（最後の連鎖が終わる）時刻。まだなら `null`。`endHandled` … 終了処理を済ませたか。
- `shownScore` … 画面に出しているスコア（カウントアップ演出のため、本当の値に向かって少しずつ増える）。
- `revealedScore` … 演出上、もう明かしてよいスコア。ゲームの内部では置いた瞬間に連鎖の点数まで確定しているが、画面では連鎖が消えるたびに足していきたいので、別に持っている。
- `revealedMaxChain` … 同じ考え方で、表示用の最大連鎖。
- `penaltyMs` … 1手戻したペナルティの合計。
- `cancelHint` … 「離すとキャンセル」表示中か。
- `rankTarget` … ランキング画面で選んでいる目標点。`rankView` … 一覧かグラフか。`rankOld` … 以前の測り方の記録を見ているか。`chartDays` … グラフの期間。`rankRequest` … 記録を読み込んだ回数（古い結果を捨てるため）。

**L109–110**

```ts
109 | const renderer = new Renderer(canvas);
110 | 
```

描画担当を作る。

## ゲーム操作

**L111–117**

```ts
111 | // ---------- ゲーム操作 ----------
112 | function canControl(): boolean {
113 |   // 次のフレームを待たずに、連鎖が終わった瞬間から操作できるようにする
114 |   processAnimation(performance.now());
115 |   return mode === 'playing' && !!game && !game.finished && !anim;
116 | }
117 | 
```

`canControl()` … 操作を受け付けてよいか。プレイ中で、ゲームがあって、終わっていなくて、演出が終わっている。先に `processAnimation` を呼び、次のフレームを待たずに連鎖が終わった瞬間から操作できるようにする。`!!game` は「game が null でなければ true」にする書き方。

## ゲーム開始 startGame

**L118–143**

```ts
118 | function startGame(seed: number): void {
119 |   sound.unlock();
120 |   game = new Game(seed, target);
121 |   cursor = { x: 2, rot: 0 };
122 |   anim = null;
123 |   firedPops = 0;
124 |   firedLands = 0;
125 |   fastForward = false;
126 |   frozenMs = 0;
127 |   endAt = null;
128 |   endHandled = false;
129 |   shownScore = 0;
130 |   revealedScore = 0;
131 |   revealedMaxChain = 0;
132 |   penaltyMs = 0;
133 |   cancelHint = false;
134 |   ui.penalty.hidden = true;
135 |   ui.score.style.minWidth = `${fmt(target).length}ch`;
136 |   renderer.clearEffects();
137 |   mode = 'playing';
138 |   showOverlay(null);
139 |   ui.seed.textContent = String(seed);
140 |   ui.target.textContent = fmt(target);
141 |   startAt = performance.now();
142 | }
143 | 
```

- L119: 音を使えるようにする（ボタンやキーを押した直後なのでブラウザが許可してくれる）。
- L120: 新しいゲームを作る。
- L121–134: 状態をすべて初期化。
- L135: スコアの表示幅を、目標点の桁数ぶん確保する（`ch` は数字1文字ぶんの幅）。点数が増えて桁が増えても横にずれないようにするため。
- L136–140: エフェクトを消し、プレイ中にして、画面の上に重なっている画面を全部閉じ、シードと目標点を表示。
- L141: 最後に開始時刻を記録。準備の処理時間がタイムに入らないよう、一番最後に取る。

**L144–150**

```ts
144 | function canUndo(): boolean {
145 |   if (!game || !game.canUndo() || anim) return false;
146 |   if (mode === 'playing') return true;
147 |   // 窒息した直後（結果画面）からも戻せる
148 |   return mode === 'result' && game.finished === 'dead';
149 | }
150 | 
```

`canUndo()` … 今1手戻せるか。演出中は不可。プレイ中なら可、結果画面なら窒息したときだけ可。

## 1手戻す undo

**L151–177**

```ts
151 | function undo(): void {
152 |   if (!game || !canUndo()) return;
153 |   const now = performance.now();
154 |   const prev = game.undo();
155 |   if (!prev) return;
156 |   penaltyMs += CONFIG.UNDO_PENALTY_MS;
157 |   cursor = { x: clampPlacement(prev.x, prev.rot), rot: prev.rot };
158 |   anim = null;
159 |   endAt = null;
160 |   endHandled = false;
161 |   revealedScore = game.score;
162 |   shownScore = game.score;
163 |   revealedMaxChain = game.maxChain;
164 |   renderer.clearEffects();
165 |   renderer.banner(`+${CONFIG.UNDO_PENALTY_MS / 1000}秒`, now, 600);
166 |   ui.penalty.hidden = false;
167 |   ui.penalty.textContent = `ペナルティ +${formatTime(penaltyMs)}`;
168 |   ui.penalty.classList.remove('flash');
169 |   void ui.penalty.offsetWidth;
170 |   ui.penalty.classList.add('flash');
171 |   sound.undo();
172 |   if (mode === 'result') {
173 |     mode = 'playing';
174 |     showOverlay(null);
175 |   }
176 | }
177 | 
```

- L154: ゲームに1手戻してもらう。置いていた位置と向きが返ってくる。
- L156: ペナルティを加算。タイム表示は「経過時間 + penaltyMs」なので、これで +5秒になる。
- L157: カーソルを取り消した手の位置へ。置き直しやすくするため。
- L158–163: アニメーションと終了状態を解除し、表示用のスコアなどをゲームの値に合わせる。
- L164–165: エフェクトを消して、中央に「+5秒」を出す。
- L166–170: ペナルティ表示を更新し、点滅アニメーションをかけ直す。CSS アニメーションは同じクラスを付け直しても再生されないので、一度外し、`offsetWidth` を読んでブラウザに「外した状態」を確定させてから（**リフロー**を起こす小技）付け直している。
- L172–175: 結果画面（窒息）から戻した場合は、プレイ中に戻して結果画面を閉じる。

**L178–185**

```ts
178 | function chosenSeed(): number {
179 |   if (seedMode === 'fixed') {
180 |     const v = Math.floor(Number(ui.seedInput.value));
181 |     if (v >= 1 && v <= CONFIG.SEED_COUNT) return v;
182 |   }
183 |   return randomSeed();
184 | }
185 | 
```

`chosenSeed()` … メニューの設定からシードを決める。番号指定で、入力が 1〜65536 の範囲ならその番号。それ以外（ランダム、または入力が空・範囲外）はランダム。

## 1手置く placeAt

**L186–191**

```ts
186 | function placeAt(x: number, rot: Rotation): void {
187 |   if (!game || !canControl()) return;
188 |   const now = performance.now();
189 |   const before: Field = game.field.clone();
190 |   const turn = game.place(x, rot);
191 | 
```

- L187: 操作できなければ何もしない。
- L189: 置く前の盤面を複製しておく（アニメーションで使う）。
- L190: ゲームに置いてもらう。この1行で連鎖の計算まで全部終わる。

**L192–201**

```ts
192 |   // アニメーション用に各段階の盤面を作る
193 |   const f = before.clone();
194 |   f.place(turn.pair, x, rot);
195 |   const frames = [f.clone()];
196 |   for (const step of turn.chain.steps) {
197 |     f.removeAndFall(step.cleared);
198 |     frames.push(f.clone());
199 |   }
200 |   anim = { turn, before, frames, clock: { elapsed: 0, at: now, frozen: 0 } };
201 |   fastForward = false;
```

アニメーション用に、各段階の盤面を作り直す。
- 置く前の盤面の複製に同じように置き（`frames[0]`）、各連鎖の消去を順に再現して、そのたびに複製を記録する。
- ゲーム本体は最後の盤面しか持っていないので、途中の盤面はこうして作る。
- L200: アニメーションの情報をまとめる。`clock` は、いま0ミリ秒目という状態から始める。

**L202–210**

```ts
202 |   firedPops = 0;
203 |   firedLands = 0;
204 |   sound.place();
205 | 
206 |   const nextRot = options.spawnRot === 'keep' ? rot : 0;
207 |   const nextX = options.spawnCol === 'keep' ? x : 2;
208 |   cursor = { x: clampPlacement(nextX, nextRot), rot: nextRot };
209 | }
210 | 
```

- 演出が終わるまで（`anim` がある間）は操作できない。
- L206–208: 次のペアの開始位置。向きと列はオプションで別々に決める。向きは「上に戻す」なら 0、「引き継ぐ」なら今置いた向き。列は「戻す」なら3列目（`2`）、「引き継ぐ」なら今置いた列。最後に `clampPlacement` で、横向きのときに盤面からはみ出さない列に直す。

## 入力に渡す操作の一覧 handlers

**L211–224**

```ts
211 | const handlers: ControlHandlers = {
212 |   canControl,
213 |   move(dx) {
214 |     const min = cursor.rot === 3 ? 1 : 0;
215 |     const max = cursor.rot === 1 ? 4 : 5;
216 |     const nx = cursor.x + dx;
217 |     if (nx < min || nx > max) return false;
218 |     cursor = { ...cursor, x: nx };
219 |     sound.move();
220 |     return true;
221 |   },
222 |   moveToWall(dx) {
223 |     while (handlers.move(dx));
224 |   },
```

`controls.ts` の `ControlHandlers` の形どおりに、実際の処理を書いたオブジェクト。`canControl,` は `canControl: canControl` の省略形。
- `move(dx)` … カーソルを左右に動かす。向きによって動ける範囲が違う（子が左なら1列目より左には行けない、子が右なら5列目まで）。動けたら移動音を鳴らして true。
- `moveToWall(dx)` … 動けなくなるまで `move` をくり返す。`while (条件);` は中身のない while で、条件の関数を呼ぶこと自体が処理になっている。

**L225–239**

```ts
225 |   rotate(dir) {
226 |     const rot = ((cursor.rot + dir + 4) % 4) as Rotation;
227 |     cursor = { x: clampPlacement(cursor.x, rot), rot };
228 |     sound.rotate();
229 |   },
230 |   setRotation(rot) {
231 |     cursor = { x: clampPlacement(cursor.x, rot), rot };
232 |   },
233 |   place() {
234 |     placeAt(cursor.x, cursor.rot);
235 |   },
236 |   placeAt(col) {
237 |     cursor = { ...cursor, x: col };
238 |     placeAt(col, cursor.rot);
239 |   },
```

- `rotate(dir)` … 向きを回す。`+ 4` してから `% 4` するのは、左回転で -1 になったときに `3` に戻すため（`-1 % 4` は JavaScript では `-1` になってしまう）。回した後に壁からはみ出すなら `clampPlacement` で内側にずらす（壁蹴り）。
- `setRotation(rot)` … 向きを直接指定（直接指定方式）。
- `place()` … 今のカーソル位置に置く。
- `placeAt(col)` … 指定した列に置く（直接指定方式の HJKL;'）。

**L240–254**

```ts
240 |   preview(col, rot, outside) {
241 |     cursor = { x: col, rot };
242 |     cancelHint = outside;
243 |   },
244 |   cancelled() {
245 |     cancelHint = false;
246 |     sound.cancel();
247 |   },
248 |   pointerPlace(col, rot) {
249 |     placeAt(col, rot);
250 |   },
251 |   cursor() {
252 |     return { col: cursor.x, rot: cursor.rot };
253 |   },
254 |   undo,
```

- `preview` … タッチ中、カーソルを指の位置と向きに合わせ、キャンセル表示のオンオフを覚える。
- `cancelled` … キャンセル音を鳴らす。
- `pointerPlace` … タッチで置く。
- `cursor` … 今のカーソルの列と向きを返す。両手モードが、指を置いたときの起点にする。
- `undo,` … 上で定義した `undo` 関数をそのまま渡す。


**L255–277**

```ts
255 |   retry() {
256 |     if (mode === 'menu' || !game) return;
257 |     startGame(game.seed);
258 |   },
259 |   newSeed() {
260 |     if (mode === 'menu') return;
261 |     startGame(randomSeed());
262 |   },
263 |   menu() {
264 |     // オプション・ランキングはメニューから開くので、閉じてメニューに戻る
265 |     if (!ui.options.hidden || !ui.ranking.hidden) {
266 |       showOverlay('menu');
267 |       return;
268 |     }
269 |     goMenu();
270 |   },
271 |   start() {
272 |     if (isChaining()) startFastForward();
273 |     else if (mode === 'menu' && ui.options.hidden && ui.ranking.hidden) startGame(chosenSeed());
274 |     else if (mode === 'result') startGame(game ? game.seed : chosenSeed());
275 |   },
276 | };
277 | 
```

- `retry` … 同じシードで最初から。メニュー中は何もしない。
- `newSeed` … ランダムな新しいシードで最初から。
- `menu`（Esc）… オプションやランキングを開いていればメニューに戻るだけ。そうでなければ（プレイ中・結果画面）メニューへ。
- `start`（Enter / Space）… 連鎖中なら早送り。メニュー画面ならゲーム開始。結果画面なら同じシードでもう一度。

**L278–288**

```ts
278 | const keyboard = new Keyboard(handlers);
279 | const pointer = new Pointer(
280 |   canvas,
281 |   (x, y) => renderer.columnAt(x, y),
282 |   (x, y) => renderer.isOutside(x, y),
283 |   handlers,
284 | );
285 | const twoHand = new TwoHand(canvas, handlers);
286 | const pad = new ButtonPad($('pad'), handlers);
287 | const swipe = new SwipeControl($('app'), handlers);
288 | 
```

キーボードとタッチの入力を作る。タッチには、列を求める関数と盤面外を判定する関数を renderer から渡す（`(x, y) => renderer.columnAt(x, y)` のように包んで渡す）。
タッチは片手モード（`Pointer`）・両手モード（`TwoHand`）・ボタン方式（`ButtonPad`）・スワイプ方式（`SwipeControl`）の4つを作っておき、オプションで選んだものだけを有効にする（下の `applyOptions`）。
- ボタン方式は盤面の下の `#pad` にボタンを並べる。
- スワイプ方式は、画面全体（`#app`）で指の動きとタップを見る。

**L289–297**

```ts
289 | function goMenu(): void {
290 |   mode = 'menu';
291 |   game = null;
292 |   anim = null;
293 |   renderer.clearEffects();
294 |   showOverlay('menu');
295 |   applyUpdateIfIdle();
296 | }
297 | 
```

`goMenu()` … メニューに戻る。ゲームを捨てて、エフェクトも消す。
新しい版が届いていれば、ここで切り替える（下の「オフライン対応」の `applyUpdateIfIdle`）。

## 連鎖の速さと早送り

**L298–317**

```ts
298 | /** 連鎖の途中か（この間はタイムが止まり、早送りできる） */
299 | function isChaining(): boolean {
300 |   if (!anim) return false;
301 |   const tl = anim.turn.timeline;
302 |   return tl.steps.length > 0 && anim.clock.elapsed >= tl.placeEnd && anim.clock.elapsed < tl.total;
303 | }
304 | 
305 | /** 今の連鎖の速さ（倍率） */
306 | function chainRate(): number {
307 |   return options.chainSpeed * (fastForward ? CONFIG.FAST_FORWARD_RATE : 1);
308 | }
309 | 
310 | function startFastForward(): void {
311 |   if (!anim || !isChaining()) return;
312 |   // ここまでは元の速さで進めてから切り替える
313 |   processAnimation(performance.now());
314 |   fastForward = true;
315 | }
316 | 
317 | // ---------- 1フレームごとの処理 ----------
```

- `isChaining()` … 連鎖の途中か。置いたぷよが落ち終わってから、最後の連鎖が終わるまで。
- `startFastForward()` … この連鎖の残りを早送りする。先に `processAnimation` で今の時刻まで進めておき、そこから先だけを速くする。
- `chainRate()` … 今の連鎖の速さ。オプションの「連鎖の速さ」に、早送り中なら `FAST_FORWARD_RATE`（4倍）を掛けたもの。

**L318–324**

```ts
318 | function advanceAnimation(now: number): void {
319 |   if (!anim) return;
320 |   const before = anim.clock.frozen;
321 |   advanceClock(anim.clock, anim.turn.timeline, now, chainRate());
322 |   frozenMs += anim.clock.frozen - before;
323 | }
324 | 
```

アニメーションを今の時刻まで進める（`core/clock.ts`）。連鎖で止まっていた時間を `frozenMs` に足しておき、タイムから引く。

## 毎フレーム: 演出のきっかけ processAnimation

**L325–343**

```ts
325 | function processAnimation(now: number): void {
326 |   if (!anim || !game) return;
327 |   advanceAnimation(now);
328 |   const e = anim.clock.elapsed;
329 |   const steps = anim.turn.chain.steps;
330 |   const tl = anim.turn.timeline;
331 |   // 着地するたびに、新しくつながった同じ色を結晶にする（0: 設置、i: i連鎖目の落下）
332 |   while (firedLands <= steps.length && e >= (firedLands ? tl.steps[firedLands - 1].fallEnd : tl.placeEnd)) {
333 |     fuse(firedLands, now);
334 |     firedLands++;
335 |   }
336 |   while (firedPops < steps.length && e >= tl.steps[firedPops].popStart) {
337 |     const step = steps[firedPops];
338 |     renderer.onPop(step, now, chainRate());
339 |     sound.pop(step.chain);
340 |     revealedScore += step.score;
341 |     revealedMaxChain = Math.max(revealedMaxChain, step.chain);
342 |     firedPops++;
343 |   }
```

アニメーションの経過時間を見て、「着地した瞬間」「1連鎖が消える瞬間」を過ぎていたら、その瞬間の処理を1回だけ行う。
- L332: 着地するたびに `fuse` を呼ぶ。0番目は置いたとき、それ以降は各連鎖の落下が終わったとき。
- L336: まだ処理していない連鎖のうち、消え始めの時刻を過ぎたものを順に処理する。1フレームの間に2つ過ぎていても取りこぼさないよう `while` にしている。破片などのエフェクト、キィン音、スコアの加算（表示用）、最大連鎖の更新を行う。

**L344–354**

```ts
344 |   if (e >= tl.total) {
345 |     if (anim.turn.chain.allClear) {
346 |       renderer.banner('ALL CLEAR', now);
347 |       sound.allClear();
348 |     }
349 |     revealedScore = game.score;
350 |     if (anim.turn.cleared || anim.turn.dead) endAt = anim.clock.at;
351 |     anim = null;
352 |   }
353 | }
354 | 
```

演出が全部終わったら:
- 全消しなら「ALL CLEAR」の表示と音。
- 表示用スコアを本当の値に合わせる（念のため）。
- この手でクリアか窒息したなら、演出が終わった瞬間を終了時刻 `endAt` にする。連鎖中のタイムは止まっているので、最後の連鎖の長さは結果に影響しない。
- アニメーションを終える。

## 同じ色が噛み合ったとき fuse

**L355–370**

```ts
355 | function fuse(land: number, now: number): void {
356 |   if (!anim) return;
357 |   const steps = anim.turn.chain.steps;
358 |   const moves = land ? steps[land - 1].falls : anim.turn.placeMoves;
359 |   // このあとすぐ消えるかたまりは、消える演出にまかせる
360 |   const popping = new Set(steps[land]?.cleared.map((c) => `${c.x},${c.y}`));
361 |   const groups = findFusions(anim.frames[land], moves, land === 0).filter(
362 |     ({ cells }) => !popping.has(`${cells[0].x},${cells[0].y}`),
363 |   );
364 |   groups.forEach((group, i) => {
365 |     renderer.onFuse(group, now);
366 |     // 2つ以上のかたまりが同時にできたら「ガキンガキン」と少しずらす。噛み合う瞬間に合わせて鳴らす
367 |     if (i < 3) sound.fuse(group.cells.length, 0.03 + i * 0.07);
368 |   });
369 | }
370 | 
```

新しくつながったかたまりを探し（`core/bonds.ts` の `findFusions`）、結晶になる演出と「ガキン」の音を出す。
- L360: 着地してすぐ消えるかたまりは、消える演出にまかせて何もしない。
- L367: 同時に2つ以上できたら、音を0.07秒ずつずらして「ガキンガキン」と鳴らす。最初の0.03秒は、絵が噛み合う瞬間に合わせるため。

## 毎フレーム: 終了の処理 processEnd

**L371–386**

```ts
371 | function processEnd(now: number): void {
372 |   if (!game || endAt === null || endHandled || now < endAt) return;
373 |   endHandled = true;
374 |   const elapsed = endAt - startAt - frozenMs + penaltyMs;
375 |   if (game.finished === 'cleared') {
376 |     sound.clear();
377 |     renderer.banner('CLEAR!', now, 1100);
378 |     const rec: RunRecord = {
379 |       timeMs: Math.round(elapsed),
380 |       seed: game.seed,
381 |       maxChain: game.maxChain,
382 |       moves: game.moves,
383 |       undos: game.undos,
384 |       date: new Date().toISOString(),
385 |       controlScheme: options.controlScheme,
386 |     };
```

終了時刻を過ぎたら一度だけ実行する。
- L372: ゲームがない、終わる予定がない、処理済み、まだ時刻前、のどれかなら何もしない。
- L374: **最終タイム** ＝ 終了時刻 − 開始時刻 − 連鎖で止めた時間 ＋ ペナルティ。
- L376–377: クリアの音と「CLEAR!」表示。
- L378: 保存する記録を作る。

**L387–404**

```ts
387 |     const g = game;
388 |     // 保存が終わらなくても結果は出す
389 |     const saved = Promise.race([submitRecord(target, rec), wait(3000).then(() => null)]).catch(() => null);
390 |     void Promise.all([saved, wait(750)]).then(([res]) => {
391 |       if (game !== g || !g.finished) return;
392 |       showResult('cleared', elapsed, res);
393 |     });
394 |   } else {
395 |     sound.dead();
396 |     renderer.banner('窒息…', now, 1100);
397 |     const g = game;
398 |     window.setTimeout(() => {
399 |       if (game !== g || !g.finished) return;
400 |       showResult('dead', elapsed, null);
401 |     }, 750);
402 |   }
403 | }
404 | 
```

- L389: 記録を保存する。3秒待っても終わらなければ、あきらめて結果を出す。
- L390: 保存と0.75秒の両方が終わったら結果画面を出す（「CLEAR!」の演出を見せるため）。
  - L391: その0.75秒の間にリトライなどで別のゲームになっていたり、1手戻して終了状態が解除されていたりしたら、結果画面は出さない。`g` に今のゲームを控えておき、比べている。
- L394–402: 窒息した場合。記録は残さず、結果画面だけ出す。

## 毎フレーム: 画面上部の表示 updateHud

**L405–418**

```ts
405 | function updateHud(now: number, dt: number): void {
406 |   const chaining = isChaining();
407 |   const until = endAt ?? (chaining && anim ? anim.clock.at : now);
408 |   const elapsed = mode === 'menu' ? 0 : until - startAt - frozenMs + penaltyMs;
409 |   ui.time.textContent = formatTime(game ? elapsed : 0);
410 |   ui.time.classList.toggle('frozen', chaining);
411 |   const real = revealedScore;
412 |   shownScore += (real - shownScore) * Math.min(1, dt / 70);
413 |   if (Math.abs(real - shownScore) < 1) shownScore = real;
414 |   ui.score.textContent = fmt(Math.round(shownScore));
415 |   ui.bar.style.width = `${Math.min(100, (shownScore / target) * 100)}%`;
416 |   ui.maxchain.textContent = `${revealedMaxChain}連鎖`;
417 |   ui.moves.textContent = String(game?.moves ?? 0);
418 | 
```

- L407: 表示するタイム。終わっていれば終了時刻まで、連鎖中なら最後に進めた時刻まで、それ以外は現在時刻まで。そこから連鎖で止めた時間を引き、ペナルティを足す。
- L410: 連鎖中はタイムを水色にして、止まっていることを知らせる。
- L412: 表示スコアを、本当の値との差の一部ずつ近づける（カウントアップ演出）。`dt / 70` で、フレームの間隔に関係なく約70msで追いつく。
- L413: 差が1未満になったらぴったり合わせる。
- L415: 目標点に対する進み具合のバーの長さ（最大100%）。

**L419–440**

```ts
419 |   // 1手戻すボタン（ネクスト列の下に置く）
420 |   const inPlay = mode === 'playing' && !!game;
421 |   ui.undo.hidden = !inPlay;
422 |   if (inPlay) {
423 |     ui.undo.disabled = !canUndo();
424 |     const slot = renderer.sideSlot();
425 |     const h = ui.undo.offsetHeight;
426 |     ui.undo.style.left = `${slot.left}px`;
427 |     ui.undo.style.top = `${slot.bottom - h}px`;
428 |     ui.undo.style.width = `${slot.width}px`;
429 |     // 早送りは「1手戻す」の上に置く。連打の勢いで1手戻してしまわないよう、間を空ける
430 |     ui.fast.hidden = !chaining;
431 |     ui.fast.setAttribute('aria-pressed', String(fastForward));
432 |     ui.fast.style.left = `${slot.left}px`;
433 |     ui.fast.style.width = `${slot.width}px`;
434 |     ui.fast.style.top = `${slot.bottom - h - 24 - ui.fast.offsetHeight}px`;
435 |   } else {
436 |     ui.fast.hidden = true;
437 |   }
438 |   ui.resultUndo.hidden = !(mode === 'result' && game?.finished === 'dead' && game.canUndo());
439 | }
440 | 
```

「1手戻す」と「早送り」ボタンの表示。早送りは連鎖中だけ出す。連打の勢いで「1手戻す」（+5秒）を押してしまわないよう、間を24px空けて上に置く。
- L420–421: プレイ中だけ表示。
- L423: 戻せないとき（演出中など）は押せない状態に。
- L424–428: canvas の上に重ねたボタンを、ネクスト列の下端に合わせて置く。canvas の大きさは画面によって変わるので、毎フレーム renderer に位置を聞いて合わせている。
- L438: 結果画面の「1手戻して続ける」ボタンは、窒息して戻せるときだけ表示。

## メインループ frame

**L441–465**

```ts
441 | let last = performance.now();
442 | function frame(now: number): void {
443 |   const dt = Math.min(50, now - last);
444 |   last = now;
445 |   keyboard.update(now);
446 |   processAnimation(now);
447 |   processEnd(now);
448 |   updateHud(now, dt);
449 |   renderer.render(
450 |     {
451 |       field: game ? game.field : emptyField,
452 |       anim,
453 |       current: game && !game.finished ? game.current() : null,
454 |       cursor,
455 |       nexts: game ? game.nexts() : [],
456 |       ghost: !!game && !game.finished,
457 |       cancelHint,
458 |     },
459 |     now,
460 |     dt,
461 |   );
462 |   if (pad.enabled) pad.update(game && !game.finished ? game.current() : null, canControl());
463 |   requestAnimationFrame(frame);
464 | }
465 | 
```

1フレームごとに呼ばれる関数。
- L443: 前のフレームからの経過時間。タブを裏に回していた後などに大きな値になると破片が吹っ飛ぶので、最大50msに抑える。
- L445–448: 長押しの移動 → 演出のきっかけ → 終了の処理 → 上部の表示、の順に更新。
- L449–461: 描画担当に「今描くもの」を渡して描いてもらう。メニュー中は飾りの盤面 `emptyField` を描く。
- L462: ボタン方式のときは、ボタンに描くペアの色と、押せるかどうかを更新する。
- L463: `requestAnimationFrame(frame)` … 「次に画面を描き替えるタイミングで、もう一度 frame を呼んで」とブラウザに頼む。これで画面のリフレッシュレート（多くは60回/秒）に合わせてループし続ける。

**L466–481**

```ts
466 | // メニュー中に盤面に飾りとして並べる宝石
467 | const emptyField = Field.fromRows([
468 |   '......',
469 |   '......',
470 |   '......',
471 |   '......',
472 |   '......',
473 |   '......',
474 |   '......',
475 |   '3.....',
476 |   '20...1',
477 |   '201.31',
478 |   '120331',
479 |   '112002',
480 | ]);
481 | 
```

メニュー画面の背景に置く飾りの盤面。`Field.fromRows` に画面の見た目どおりの文字列で書いている。
`const` は宣言より前で使うとエラーになるが、`frame()` が実際に呼ばれるのはファイルの最後（L790）より後なので問題ない。

## 画面の切り替え showOverlay

**L482–491**

```ts
482 | // ---------- オーバーレイ ----------
483 | type OverlayName = 'menu' | 'options' | 'ranking' | 'result';
484 | function showOverlay(name: OverlayName | null): void {
485 |   ui.menu.hidden = name !== 'menu';
486 |   ui.options.hidden = name !== 'options';
487 |   ui.ranking.hidden = name !== 'ranking';
488 |   ui.result.hidden = name !== 'result';
489 |   if (name === 'menu') $('start').focus();
490 | }
491 | 
```

メニュー・オプション・ランキング・結果のうち、指定したものだけを表示し、残りを隠す。`null` なら全部隠す（プレイ画面だけになる）。
HTML 要素の `hidden` を true にすると非表示になる。メニューを開いたときは、Enter ですぐ始められるようスタートボタンにフォーカスを当てる。

## 結果画面 showResult

**L492–508**

```ts
492 | /** saved は保存した結果。窒息のときと、保存できなかったときは null */
493 | function showResult(kind: 'cleared' | 'dead', elapsed: number, saved: SubmitResult | null): void {
494 |   if (!game) return;
495 |   const rank = saved?.rank;
496 |   const prevBest = saved?.prevBest?.timeMs;
497 |   const prevSeedBest = saved?.prevSeedBest?.timeMs;
498 |   mode = 'result';
499 |   const kindEl = $('result-kind');
500 |   kindEl.textContent = kind === 'cleared' ? (rank === 1 ? 'NEW RECORD' : 'CLEAR') : '窒息';
501 |   kindEl.classList.toggle('dead', kind === 'dead');
502 |   $('result-time').textContent = formatTime(elapsed);
503 |   const delta = $('result-delta');
504 |   delta.className = 'result-delta';
505 |   if (kind === 'cleared' && !saved) {
506 |     delta.textContent = '記録を保存できませんでした';
507 |     delta.classList.add('worse');
508 |   } else if (kind === 'cleared') {
```

- 引数: 種類（クリア／窒息）、タイム、保存した結果（順位と、これまでのベスト）。
- 見出しは、1位なら「NEW RECORD」。
- `classList.toggle('dead', 条件)` … 条件が真ならクラスを付け、偽なら外す。窒息なら赤い見出しにする。
- 差分表示のクラスをいったんリセットする。

**L509–527**

```ts
509 |     const parts: string[] = [];
510 |     if (prevBest !== undefined) {
511 |       const d = elapsed - prevBest;
512 |       parts.push(`ベスト ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
513 |       delta.classList.add(d <= 0 ? 'better' : 'worse');
514 |     } else {
515 |       parts.push('初記録');
516 |       delta.classList.add('better');
517 |     }
518 |     if (prevSeedBest !== undefined) {
519 |       const d = elapsed - prevSeedBest;
520 |       parts.push(`このシード ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
521 |     }
522 |     if (rank) parts.push(`${rank}位`);
523 |     delta.textContent = parts.join('　');
524 |   } else {
525 |     delta.textContent = game.canUndo() ? `1手戻すと +${CONFIG.UNDO_PENALTY_MS / 1000}秒で続行できます` : '記録なし';
526 |     delta.classList.add('worse');
527 |   }
```

- クリアの場合: ベストとの差を「ベスト −0:01.23」の形で作る。速ければ（差が0以下）緑、遅ければ赤。初めての記録なら「初記録」。シード別ベストとの差、順位も並べて、全角スペースでつなぐ。
- 窒息の場合: 1手戻せるなら「1手戻すと +5秒で続行できます」と案内する。

**L528–537**

```ts
528 |   $('result-target').textContent = fmt(target);
529 |   $('result-score').textContent = fmt(game.score);
530 |   $('result-seed').textContent = String(game.seed);
531 |   $('result-chain').textContent = `${game.maxChain}連鎖`;
532 |   $('result-moves').textContent = String(game.moves);
533 |   $('result-undos').textContent = String(game.undos);
534 |   showOverlay('result');
535 |   $('retry').focus();
536 | }
537 | 
```

目標点・スコア・シード・最大連鎖・手数・戻した回数を表示して、結果画面を開く。Enter ですぐリトライできるようリトライボタンにフォーカス。

## メニューの組み立て

**L538–555**

```ts
538 | // ---------- メニューの組み立て ----------
539 | function renderTargets(): void {
540 |   ui.targets.replaceChildren(
541 |     ...CONFIG.TARGETS.map((t) => {
542 |       const b = document.createElement('button');
543 |       b.type = 'button';
544 |       b.className = 'seg-btn';
545 |       b.textContent = targetLabel(t);
546 |       b.setAttribute('aria-pressed', String(t === target));
547 |       b.addEventListener('click', () => {
548 |         target = t;
549 |         renderTargets();
550 |       });
551 |       return b;
552 |     }),
553 |   );
554 | }
555 | 
```

`renderTargets()` … 目標点のボタンを作り直す。
- `replaceChildren(...)` … 中身を丸ごと入れ替える。`...配列` で配列の要素を引数として並べて渡す。
- 各目標点についてボタンを作り（`document.createElement('button')`）、選ばれているものには `aria-pressed="true"` を付ける。CSS はこの属性を見て金色の「選択中」の見た目にする。`aria-pressed` は読み上げソフトにも「押されている」と伝わる。
- クリックされたら、その目標点を選んで作り直す。

**L556–563**

```ts
556 | function setSeedMode(m: 'random' | 'fixed'): void {
557 |   seedMode = m;
558 |   ui.seedRandom.setAttribute('aria-pressed', String(m === 'random'));
559 |   ui.seedFixed.setAttribute('aria-pressed', String(m === 'fixed'));
560 |   ui.seedInput.disabled = m === 'random';
561 |   if (m === 'fixed') ui.seedInput.focus();
562 | }
563 | 
```

`setSeedMode(m)` … シードの選び方を切り替える。ランダムなら番号の入力欄を無効にし、番号指定なら入力欄にカーソルを移す。

**L564–583**

```ts
564 | function renderHowto(): void {
565 |   const arrow =
566 |     '<b>キーボード</b>　<kbd>←</kbd><kbd>→</kbd> 移動　<kbd>Z</kbd><kbd>X</kbd> 回転　<kbd>↓</kbd>/<kbd>↑</kbd> 設置';
567 |   const direct =
568 |     '<b>キーボード</b>　<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 子ぷよの向き　<kbd>H</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd><kbd>;</kbd><kbd>\'</kbd> その列に設置';
569 |   const touch = {
570 |     single:
571 |       '<b>タッチ</b>　列をタップで縦置き、フリックで子ぷよの向き。盤面の外まで引っぱるか2本目の指でタップすると取り消し（マウスは右クリック）',
572 |     twohand:
573 |       '<b>タッチ（両手）</b>　左半分を横にスワイプで列、右半分をフリックで子ぷよの向き。右を離すと設置、左を先に離すと取り消し（左は押したままでよい）',
574 |     buttons: '<b>タッチ（ボタン）</b>　盤面の下のボタンで置き方を選び、離すと設置。ボタンの外までずらして離すと取り消し',
575 |     swipe:
576 |       '<b>タッチ（スワイプ）</b>　指を左右に動かして列、上か下にスワイプで設置。画面の左半分をタップで左回転、右半分をタップで右回転（列を決めている指を触れたままでもタップできる）',
577 |   }[options.touchScheme];
578 |   const common = `${touch}<br><b>連鎖中</b>　タイムは止まる。早送りボタンか<kbd>Space</kbd>で早送り<br><kbd>Q</kbd> 1手戻す(+5秒)　<kbd>R</kbd> リトライ　<kbd>N</kbd> 新しいシード　<kbd>Esc</kbd> メニュー`;
579 |   const key = options.controlScheme === 'arrow' ? arrow : direct;
580 |   ui.howto.innerHTML = `${key}<br>${common}`;
581 |   ui.keyhelp.innerHTML = `${key.replace('<b>キーボード</b>　', '')}<br><kbd>Q</kbd>/<kbd>BS</kbd> 1手戻す(+5秒)<br><kbd>R</kbd> リトライ　<kbd>N</kbd> 新シード<br><kbd>Esc</kbd> メニュー`;
582 | }
583 | 
```

`renderHowto()` … 遊び方の説明文を、今の操作方式に合わせて作る。メニュー画面用（`howto`）と、PCのプレイ画面右側用（`keyhelp`）の2か所。`<kbd>` はキーボードのキーを表す HTML の要素で、CSS でキーっぽい見た目にしている。
- L569–577: タッチの説明は、片手・両手・ボタン・スワイプの4方式から選ぶ。`{ single: …, twohand: …, … }[options.touchScheme]` は、オブジェクトを作ってすぐに今の方式の名前で取り出す書き方。

## オプションの反映 applyOptions

**L584–625**

```ts
584 | function applyOptions(): void {
585 |   keyboard.scheme = options.controlScheme;
586 |   pointer.threshold = options.flickThreshold;
587 |   pointer.enabled = options.touchScheme === 'single';
588 |   twoHand.enabled = options.touchScheme === 'twohand';
589 |   twoHand.threshold = options.flickThreshold;
590 |   twoHand.columnStep = options.columnStep;
591 |   pad.enabled = options.touchScheme === 'buttons';
592 |   $('pad').hidden = !pad.enabled;
593 |   swipe.enabled = options.touchScheme === 'swipe';
594 |   swipe.columnStep = options.columnStep;
595 |   document.body.classList.toggle('swipe-mode', swipe.enabled);
596 |   sound.setVolume(options.sfxVolume);
597 |   for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
598 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.controlScheme));
599 |   }
600 |   for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
601 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnCol));
602 |   }
603 |   for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
604 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnRot));
605 |   }
606 |   for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
607 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.touchScheme));
608 |   }
609 |   const step = $<HTMLInputElement>('opt-step');
610 |   step.value = String(options.columnStep);
611 |   $('opt-step-out').textContent = `${options.columnStep}px`;
612 |   $('opt-step-group').hidden = options.touchScheme !== 'twohand' && options.touchScheme !== 'swipe';
613 |   const flick = $<HTMLInputElement>('opt-flick');
614 |   flick.value = String(options.flickThreshold);
615 |   $('opt-flick-out').textContent = `${options.flickThreshold}px`;
616 |   const speed = $<HTMLInputElement>('opt-speed');
617 |   speed.value = String(options.chainSpeed);
618 |   $('opt-speed-out').textContent = `${options.chainSpeed}倍`;
619 |   const vol = $<HTMLInputElement>('opt-volume');
620 |   vol.value = String(options.sfxVolume);
621 |   $('opt-volume-out').textContent = `${Math.round(options.sfxVolume * 100)}%`;
622 |   renderHowto();
623 |   saveOptions(options);
624 | }
625 | 
```

オプションが変わるたびに呼ぶ。
- L585–596: 入力・音に設定を反映。タッチは片手（`pointer`）・両手（`twoHand`）・ボタン（`pad`）・スワイプ（`swipe`）のどれか1つだけを `enabled` にする。ボタン方式のときはボタン（`#pad`）を表示する。スワイプ方式のときは `body` に `swipe-mode` クラスを付ける（CSS で、上部の表示の上でスワイプしてもページが動かないようにする）。
- L597–608: 操作方式・次のペアの列・子ぷよの向き・タッチ操作のボタンの選択状態を更新。`querySelectorAll('.seg-btn')` でその中のボタンを全部取り、`data-value` 属性（HTML の `data-value="arrow"`。JavaScript からは `dataset.value`）と比べる。
- L609–621: スライダーの位置と、横の数値表示（連鎖の速さは「1.5倍」の形）を更新。「1列動かす距離」のスライダーは両手モードとスワイプ方式のときだけ表示する（`hidden`）。
- L622–623: 説明文を作り直して、設定を保存。

## ランキング画面 renderRanking

**L626–632**

```ts
626 | /** 押したものだけが選ばれた状態になるよう、ボタンの列の表示を合わせる */
627 | function markSelected(id: string, value: string): void {
628 |   for (const b of $(id).querySelectorAll<HTMLButtonElement>('.seg-btn')) {
629 |     b.setAttribute('aria-pressed', String(b.dataset.value === value));
630 |   }
631 | }
632 | 
```

`markSelected` … ボタンの列のうち、`data-value` が今の値と同じものだけを選ばれた見た目にする。

**L633–640**

```ts
633 | const chart = new HistoryChart<SavedRun>($<HTMLCanvasElement>('rank-chart'), (r) => {
634 |   const d = r && new Date(r.date);
635 |   $('chart-detail').textContent =
636 |     r && d
637 |       ? `${formatTime(r.timeMs)}　${d.toLocaleDateString('ja-JP')} ${d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}　シード ${r.seed}　${r.maxChain}連鎖　${r.moves}手　戻し ${r.undos ?? 0}`
638 |       : '点をタップすると、その回の記録が出ます';
639 | });
640 | 
```

グラフ（`render/history.ts`）を作る。点が選ばれたら、その回の日時・タイム・シードなどを下に文字で出す。

**L641–678**

```ts
641 | async function renderRanking(): Promise<void> {
642 |   ui.rankTabs.replaceChildren(
643 |     ...CONFIG.TARGETS.map((t) => {
644 |       const b = document.createElement('button');
645 |       b.type = 'button';
646 |       b.className = 'seg-btn';
647 |       b.textContent = targetLabel(t);
648 |       b.setAttribute('aria-pressed', String(t === rankTarget));
649 |       b.addEventListener('click', () => {
650 |         rankTarget = t;
651 |         void renderRanking();
652 |       });
653 |       return b;
654 |     }),
655 |   );
656 |   ui.rankNote.hidden = configSignature() === 'default';
657 |   markSelected('rank-view', rankView);
658 |   markSelected('rank-rule', rankOld ? 'old' : 'now');
659 |   markSelected('chart-days', chartDays);
660 |   $('rank-list').hidden = rankView !== 'list';
661 |   $('rank-graph').hidden = rankView !== 'graph';
662 | 
663 |   // 読み込んでいる間に別のタブが選ばれたら、古いほうの結果は捨てる
664 |   const request = ++rankRequest;
665 |   try {
666 |     const [old, runs] = await Promise.all([
667 |       hasOldRuns(),
668 |       rankView === 'list' ? getTop(rankTarget, rankOld, 10) : getHistory(rankTarget, rankOld),
669 |     ]);
670 |     if (request !== rankRequest) return;
671 |     $('rank-rule').hidden = !old;
672 |     if (rankView === 'list') renderRankList(runs);
673 |     else renderRankGraph(runs);
674 |   } catch {
675 |     if (request === rankRequest) rankStatus('記録を読み込めませんでした。プライベートモードでは保存できないことがあります', true);
676 |   }
677 | }
678 | 
```

記録の読み込みには少し時間がかかるので、`async` / `await` で終わるのを待つ。
- 目標点のタブを作り、一覧とグラフのどちらを出すかを切り替える。
- L664: 読み込むたびに番号を付ける。待っている間に別のタブが押されたら、番号が変わっているので古い結果を捨てる。
- L666: 「以前の記録があるか」と記録を同時に読む。一覧は上位10件、グラフは全部。
- 保存できない環境では、その旨を表示する。

**L679–694**

```ts
679 | function renderRankGraph(runs: SavedRun[]): void {
680 |   const days = chartDays === 'all' ? null : Number(chartDays);
681 |   chart.set(runs, days);
682 |   const best = bestSteps(runs).at(-1);
683 |   $('chart-summary').textContent = best
684 |     ? `この期間 ${fmt(chart.count)}回　全部で ${fmt(runs.length)}回　自己ベスト ${formatTime(best.timeMs)}`
685 |     : 'まだ記録がありません。クリアすると、ここに点が増えていきます';
686 |   $('chart-body').hidden = !best;
687 | }
688 | 
689 | function rankStatus(text: string, bad = false): void {
690 |   const el = $('rank-status');
691 |   el.textContent = text;
692 |   el.classList.toggle('bad', bad);
693 | }
694 | 
```

- `renderRankGraph` … 選ばれた期間でグラフを描き、回数と自己ベストを出す。記録がなければグラフを隠す。
- `rankStatus` … 書き出しや読み込みの結果、エラーを画面の下に出す。

**L695–723**

```ts
695 | function renderRankList(list: SavedRun[]): void {
696 |   if (list.length === 0) {
697 |     ui.rankBody.innerHTML = '<tr><td class="empty" colspan="7">まだ記録がありません。最初の1本を走ろう。</td></tr>';
698 |     return;
699 |   }
700 |   ui.rankBody.replaceChildren(
701 |     ...list.map((r, i) => {
702 |       const tr = document.createElement('tr');
703 |       if (i === 0) tr.className = 'top';
704 |       const d = new Date(r.date);
705 |       const cells = [
706 |         String(i + 1),
707 |         formatTime(r.timeMs),
708 |         String(r.seed),
709 |         `${r.maxChain}`,
710 |         String(r.moves),
711 |         String(r.undos ?? 0),
712 |         `${d.getMonth() + 1}/${d.getDate()}`,
713 |       ];
714 |       for (const c of cells) {
715 |         const td = document.createElement('td');
716 |         td.textContent = c;
717 |         tr.append(td);
718 |       }
719 |       return tr;
720 |     }),
721 |   );
722 | }
723 | 
```

上位10件の表を作る。1位の行は `top` クラスで金色にする。セルの文字は `textContent` で入れるので、HTML として解釈されず安全。`getMonth()` は0始まり（1月が0）なので1を足す。

## ボタンなどのイベント

**L724–784**

```ts
724 | // ---------- イベント ----------
725 | ui.seedRandom.addEventListener('click', () => setSeedMode('random'));
726 | ui.seedFixed.addEventListener('click', () => setSeedMode('fixed'));
727 | $('start').addEventListener('click', () => startGame(chosenSeed()));
728 | $('open-options').addEventListener('click', () => showOverlay('options'));
729 | $('close-options').addEventListener('click', () => showOverlay('menu'));
730 | $('open-ranking').addEventListener('click', () => {
731 |   rankTarget = target;
732 |   rankStatus('');
733 |   void renderRanking();
734 |   showOverlay('ranking');
735 | });
736 | $('close-ranking').addEventListener('click', () => showOverlay('menu'));
737 | $('ranking').addEventListener('click', (e) => {
738 |   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn[data-value]');
739 |   if (!b) return;
740 |   const value = b.dataset.value!;
741 |   if (b.parentElement!.id === 'rank-view') rankView = value as typeof rankView;
742 |   if (b.parentElement!.id === 'rank-rule') rankOld = value === 'old';
743 |   if (b.parentElement!.id === 'chart-days') chartDays = value;
744 |   void renderRanking();
745 | });
746 | $('export-records').addEventListener('click', async () => {
747 |   try {
748 |     const { text, count } = await exportRecords();
749 |     if (!count) return rankStatus('書き出す記録がありません');
750 |     const a = document.createElement('a');
751 |     a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
752 |     a.download = `dopapuyo-${new Date().toISOString().slice(0, 10)}.json`;
753 |     a.click();
754 |     window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
755 |     rankStatus(`${fmt(count)}件の記録を書き出しました`);
756 |   } catch {
757 |     rankStatus('書き出せませんでした', true);
758 |   }
759 | });
760 | const importFile = $<HTMLInputElement>('import-file');
761 | $('import-records').addEventListener('click', () => importFile.click());
762 | importFile.addEventListener('change', async () => {
763 |   const file = importFile.files?.[0];
764 |   importFile.value = ''; // 同じファイルをもう一度選べるように
765 |   if (!file) return;
766 |   try {
767 |     const added = await importRecords(await file.text());
768 |     rankStatus(added ? `${fmt(added)}件の記録を読み込みました` : '新しい記録はありませんでした');
769 |     await renderRanking();
770 |   } catch (e) {
771 |     rankStatus(e instanceof Error && e.message ? e.message : '読み込めませんでした', true);
772 |   }
773 | });
774 | $('retry').addEventListener('click', () => handlers.retry());
775 | $('new-seed').addEventListener('click', () => handlers.newSeed());
776 | $('to-menu').addEventListener('click', goMenu);
777 | ui.undo.addEventListener('click', undo);
778 | // 押した瞬間に効かせる
779 | ui.fast.addEventListener('pointerdown', (e) => {
780 |   e.preventDefault();
781 |   startFastForward();
782 | });
783 | ui.resultUndo.addEventListener('click', undo);
784 | 
```

各ボタンが押されたときの処理を登録する。`addEventListener('click', 関数)`。早送りだけは、指を離すのを待たず押した瞬間に効くよう `pointerdown` にしている。

**L785–802**

```ts
785 | for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
786 |   b.addEventListener('click', () => {
787 |     options = { ...options, controlScheme: b.dataset.value as Options['controlScheme'] };
788 |     applyOptions();
789 |   });
790 | }
791 | for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
792 |   b.addEventListener('click', () => {
793 |     options = { ...options, spawnCol: b.dataset.value as Options['spawnCol'] };
794 |     applyOptions();
795 |   });
796 | }
797 | for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
798 |   b.addEventListener('click', () => {
799 |     options = { ...options, spawnRot: b.dataset.value as Options['spawnRot'] };
800 |     applyOptions();
801 |   });
802 | }
```

オプションの操作方式・次のペアの列・子ぷよの向きのボタン。押されたら、そのボタンの値で設定を更新して反映する。


**L803–812**

```ts
803 | for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
804 |   b.addEventListener('click', () => {
805 |     options = { ...options, touchScheme: b.dataset.value as Options['touchScheme'] };
806 |     applyOptions();
807 |   });
808 | }
809 | $<HTMLInputElement>('opt-step').addEventListener('input', (e) => {
810 |   options = { ...options, columnStep: Number((e.target as HTMLInputElement).value) };
811 |   applyOptions();
812 | });
```

タッチ操作（片手／両手）のボタンと、両手モードで1列動かす距離のスライダー。作り方は上と同じ。

**L813–826**

```ts
813 | $<HTMLInputElement>('opt-flick').addEventListener('input', (e) => {
814 |   options = { ...options, flickThreshold: Number((e.target as HTMLInputElement).value) };
815 |   applyOptions();
816 | });
817 | $<HTMLInputElement>('opt-speed').addEventListener('input', (e) => {
818 |   options = { ...options, chainSpeed: Number((e.target as HTMLInputElement).value) };
819 |   applyOptions();
820 | });
821 | $<HTMLInputElement>('opt-volume').addEventListener('input', (e) => {
822 |   options = { ...options, sfxVolume: Number((e.target as HTMLInputElement).value) };
823 |   applyOptions();
824 |   sound.unlock();
825 |   sound.pop(3);
826 | });
```

スライダー。`input` イベントは、つまみを動かしている最中にも何度も届く。
音量スライダーは、動かすたびにキィン音を鳴らして音量を確かめられるようにしている。

## 記録の全削除（2回押し）

**L827–845**

```ts
827 | const clearBtn = $<HTMLButtonElement>('clear-records');
828 | clearBtn.addEventListener('click', async () => {
829 |   if (clearBtn.dataset.armed === 'true') {
830 |     clearBtn.dataset.armed = 'false';
831 |     clearBtn.textContent = await clearRecords().then(
832 |       () => '削除しました',
833 |       () => '削除できませんでした',
834 |     );
835 |     return;
836 |   }
837 |   clearBtn.dataset.armed = 'true';
838 |   clearBtn.textContent = 'もう一度押すと削除';
839 |   window.setTimeout(() => {
840 |     if (clearBtn.dataset.armed !== 'true') return;
841 |     clearBtn.dataset.armed = 'false';
842 |     clearBtn.textContent = '記録をすべて削除';
843 |   }, 3000);
844 | });
845 | 
```

記録を読み終わるまで待つので、削除も `async` で行う。
うっかり消さないよう、1回目は「もう一度押すと削除」に変わるだけ。3秒以内にもう一度押すと削除する。
`dataset.armed` は HTML の `data-armed` 属性。押せる状態かどうかを要素自体に覚えさせ、CSS でも見た目を変えている。

**L846–847**

```ts
846 | new ResizeObserver(() => renderer.resize()).observe($('stage'));
847 | 
```

`ResizeObserver` … 指定した要素の大きさが変わったら知らせてくれる仕組み。盤面のエリアの大きさが変わるたびにレイアウトを計算し直す。

## オフライン対応（PWA）

一度ページを開くと、ブラウザが **Service Worker**（ページとは別に裏で動く小さなプログラム）を登録し、ゲームに必要なファイルを端末に保存する。次からはネットにつながっていなくても、保存したファイルで遊べる。Service Worker 本体（`sw.js`）はビルドの道具（vite-plugin-pwa）が自動で作る。設定は `vite.config.ts`。

**L848–861**

```ts
848 | // ---------- オフライン対応（PWA） ----------
849 | // 新しい版が届いても、遊んでいる途中では切り替えない。メニュー画面に戻ったときに再読み込みして切り替える
850 | let updateReady = false;
851 | const updateSW = registerSW({
852 |   onNeedRefresh() {
853 |     updateReady = true;
854 |     applyUpdateIfIdle();
855 |   },
856 | });
857 | 
858 | function applyUpdateIfIdle(): void {
859 |   if (updateReady && mode === 'menu') void updateSW(true);
860 | }
861 | 
```

- L851–856: `registerSW` で Service Worker を登録する。新しい版（ゲームを更新して公開し直したもの）が見つかると `onNeedRefresh` が呼ばれる。
- L850, L853: 新しい版が届いたことを覚えておく。
- L858–860: `applyUpdateIfIdle()` … メニュー画面にいるときだけ、新しい版に切り替える。`updateSW(true)` は新しい Service Worker を有効にしてページを再読み込みする。遊んでいる途中に再読み込みされるとタイムも盤面も消えてしまうので、プレイ中は待って、メニューに戻ったとき（`goMenu`）に切り替える。
- `void` … 「戻り値（Promise）は待たない」ことをはっきり書くための印。

## 起動

**L862–866**

```ts
862 | // ---------- 起動 ----------
863 | renderTargets();
864 | applyOptions();
865 | showOverlay('menu');
866 | requestAnimationFrame(frame);
```

ページを開いたときに1回だけ実行される部分。目標点のボタンを作り、オプションを反映し、メニューを開き、メインループを始める。
