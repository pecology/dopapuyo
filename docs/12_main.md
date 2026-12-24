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

**L1–33**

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
 25 | import { setGemMarks } from './render/gems';
 26 | import { HistoryChart, bestSteps } from './render/history';
 27 | import { Renderer, type Cursor, type TurnAnimation } from './render/renderer';
 28 | import {
 29 |   loadOptions,
 30 |   saveOptions,
 31 |   type Options,
 32 | } from './storage';
 33 | 
```

- L1: CSS を読み込む。Vite がこれを見てページにスタイルを適用する（`vite-env.d.ts` の宣言で TypeScript にも CSS の import を許可している）。
- L2: オフライン対応（PWA）の登録をする関数。`virtual:pwa-register` は実際のファイルではなく、ビルドの道具（vite-plugin-pwa）がその場で用意するモジュール。
- L3–32: 各ファイルから必要なものを読み込む。`import { ... } from` を複数行に分けて書くこともできる。L11 の `ButtonPad` はボタン方式、L12 の `SwipeControl` はスワイプ方式のタッチ操作。

## 画面の部品を取ってくる

**L34–36**

```ts
 34 | // ---------- DOM ----------
 35 | const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
 36 | const canvas = $<HTMLCanvasElement>('board');
```

- L35: `$` という短い名前の関数を作る。`document.getElementById(id)` で HTML の部品を id で探す。
  - `<T extends HTMLElement = HTMLElement>` はジェネリクス。`$<HTMLButtonElement>('undo')` のように書くと「ボタンとして」取り出せて、ボタン専用の機能（`disabled` など）が使える。何も書かなければ普通の HTML 要素。
  - `as T` は「この型だと思って扱ってよい」という指定。
- L36: 盤面を描く canvas。

**L37–63**

```ts
 37 | const ui = {
 38 |   time: $('time'),
 39 |   score: $('score'),
 40 |   target: $('target'),
 41 |   bar: $('bar'),
 42 |   seed: $('seed'),
 43 |   maxchain: $('maxchain'),
 44 |   moves: $('moves'),
 45 |   keyhelp: $('keyhelp'),
 46 |   penalty: $('penalty'),
 47 |   undo: $<HTMLButtonElement>('undo'),
 48 |   fast: $<HTMLButtonElement>('fast'),
 49 |   resultUndo: $<HTMLButtonElement>('result-undo'),
 50 |   menu: $('menu'),
 51 |   options: $('options'),
 52 |   ranking: $('ranking'),
 53 |   result: $('result'),
 54 |   targets: $('targets'),
 55 |   seedRandom: $<HTMLButtonElement>('seed-random'),
 56 |   seedFixed: $<HTMLButtonElement>('seed-fixed'),
 57 |   seedInput: $<HTMLInputElement>('seed-input'),
 58 |   howto: $('howto'),
 59 |   rankTabs: $('rank-tabs'),
 60 |   rankBody: $('rank-body'),
 61 |   rankNote: $('rank-note'),
 62 | };
 63 | 
```

よく使う画面の部品をまとめて取り出し、`ui.time` のような名前で使えるようにしておく。毎回 `getElementById` するより速く、書くのも楽。

## 表示用の小さな関数

**L64–72**

```ts
 64 | // ---------- 表示用ユーティリティ ----------
 65 | export function formatTime(ms: number): string {
 66 |   const cs = Math.floor(Math.max(0, ms) / 10);
 67 |   const m = Math.floor(cs / 6000);
 68 |   const s = Math.floor((cs % 6000) / 100);
 69 |   const c = cs % 100;
 70 |   return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
 71 | }
 72 | const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));
```

`formatTime(ms)` … ミリ秒を `1:23.45` の形にする。
- L66: 1/100秒単位（センチ秒）に直す。`Math.max(0, ms)` で負にならないようにする。
- L67: 分 = 6000センチ秒ごとに1。
- L68: 秒 = 分を除いた残りを100で割る。
- L69: 1/100秒の部分。
- L70: `padStart(2, '0')` で、1桁なら頭に0をつけて2桁にする（`5` → `05`）。

**L73–75**

```ts
 73 | const fmt = (n: number) => n.toLocaleString('en-US');
 74 | const targetLabel = (t: number) => (t >= 10_000 ? `${t / 10_000}万` : fmt(t));
 75 | 
```

- `wait(ms)` … 指定した時間が過ぎるのを待つ（`await` で使う）。
- `fmt(n)` … 3桁ごとにカンマ（`100000` → `100,000`）。
- `targetLabel(t)` … 目標点を「10万」「1000万」のような日本語表記にする。

## アプリの状態

**L76–78**

```ts
 76 | // ---------- 状態 ----------
 77 | type Mode = 'menu' | 'playing' | 'result';
 78 | 
```

`Mode` … 今どの画面か。`'menu'`（メニュー）、`'playing'`（プレイ中）、`'result'`（結果画面）。

**L79–109**

```ts
 79 | let options: Options = loadOptions();
 80 | let mode: Mode = 'menu';
 81 | let target = CONFIG.TARGETS[0];
 82 | let seedMode: 'random' | 'fixed' = 'random';
 83 | let game: Game | null = null;
 84 | let cursor: Cursor = { x: 2, rot: 0 };
 85 | let anim: TurnAnimation | null = null;
 86 | let firedPops = 0;
 87 | let firedLands = 0;
 88 | let startAt = 0;
 89 | /** この連鎖を早送りしているか（連鎖が終わると元に戻る） */
 90 | let fastForward = false;
 91 | /** 連鎖でタイムを止めていた時間の合計 */
 92 | let frozenMs = 0;
 93 | let endAt: number | null = null;
 94 | let endHandled = false;
 95 | let shownScore = 0;
 96 | let revealedScore = 0;
 97 | let revealedMaxChain = 0;
 98 | /** 1手戻したぶんの合計ペナルティ */
 99 | let penaltyMs = 0;
100 | /** タッチ/マウスで「離すとキャンセル」の位置にいる */
101 | let cancelHint = false;
102 | let rankTarget = target;
103 | let rankView: 'list' | 'graph' = 'list';
104 | /** 以前の測り方（連鎖中もタイムが進む）の記録を見ているか */
105 | let rankOld = false;
106 | /** グラフの期間。日数か 'all' */
107 | let chartDays = '30';
108 | let rankRequest = 0;
109 | 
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

**L110–111**

```ts
110 | const renderer = new Renderer(canvas);
111 | 
```

描画担当を作る。

## ゲーム操作

**L112–118**

```ts
112 | // ---------- ゲーム操作 ----------
113 | function canControl(): boolean {
114 |   // 次のフレームを待たずに、連鎖が終わった瞬間から操作できるようにする
115 |   processAnimation(performance.now());
116 |   return mode === 'playing' && !!game && !game.finished && !anim;
117 | }
118 | 
```

`canControl()` … 操作を受け付けてよいか。プレイ中で、ゲームがあって、終わっていなくて、演出が終わっている。先に `processAnimation` を呼び、次のフレームを待たずに連鎖が終わった瞬間から操作できるようにする。`!!game` は「game が null でなければ true」にする書き方。

## ゲーム開始 startGame

**L119–144**

```ts
119 | function startGame(seed: number): void {
120 |   sound.unlock();
121 |   game = new Game(seed, target);
122 |   cursor = { x: 2, rot: 0 };
123 |   anim = null;
124 |   firedPops = 0;
125 |   firedLands = 0;
126 |   fastForward = false;
127 |   frozenMs = 0;
128 |   endAt = null;
129 |   endHandled = false;
130 |   shownScore = 0;
131 |   revealedScore = 0;
132 |   revealedMaxChain = 0;
133 |   penaltyMs = 0;
134 |   cancelHint = false;
135 |   ui.penalty.hidden = true;
136 |   ui.score.style.minWidth = `${fmt(target).length}ch`;
137 |   renderer.clearEffects();
138 |   mode = 'playing';
139 |   showOverlay(null);
140 |   ui.seed.textContent = String(seed);
141 |   ui.target.textContent = fmt(target);
142 |   startAt = performance.now();
143 | }
144 | 
```

- L120: 音を使えるようにする（ボタンやキーを押した直後なのでブラウザが許可してくれる）。
- L121: 新しいゲームを作る。
- L122–135: 状態をすべて初期化。
- L136: スコアの表示幅を、目標点の桁数ぶん確保する（`ch` は数字1文字ぶんの幅）。点数が増えて桁が増えても横にずれないようにするため。
- L137–141: エフェクトを消し、プレイ中にして、画面の上に重なっている画面を全部閉じ、シードと目標点を表示。
- L142: 最後に開始時刻を記録。準備の処理時間がタイムに入らないよう、一番最後に取る。

**L145–151**

```ts
145 | function canUndo(): boolean {
146 |   if (!game || !game.canUndo() || anim) return false;
147 |   if (mode === 'playing') return true;
148 |   // 窒息した直後（結果画面）からも戻せる
149 |   return mode === 'result' && game.finished === 'dead';
150 | }
151 | 
```

`canUndo()` … 今1手戻せるか。演出中は不可。プレイ中なら可、結果画面なら窒息したときだけ可。

## 1手戻す undo

**L152–178**

```ts
152 | function undo(): void {
153 |   if (!game || !canUndo()) return;
154 |   const now = performance.now();
155 |   const prev = game.undo();
156 |   if (!prev) return;
157 |   penaltyMs += CONFIG.UNDO_PENALTY_MS;
158 |   cursor = { x: clampPlacement(prev.x, prev.rot), rot: prev.rot };
159 |   anim = null;
160 |   endAt = null;
161 |   endHandled = false;
162 |   revealedScore = game.score;
163 |   shownScore = game.score;
164 |   revealedMaxChain = game.maxChain;
165 |   renderer.clearEffects();
166 |   renderer.banner(`+${CONFIG.UNDO_PENALTY_MS / 1000}秒`, now, 600);
167 |   ui.penalty.hidden = false;
168 |   ui.penalty.textContent = `ペナルティ +${formatTime(penaltyMs)}`;
169 |   ui.penalty.classList.remove('flash');
170 |   void ui.penalty.offsetWidth;
171 |   ui.penalty.classList.add('flash');
172 |   sound.undo();
173 |   if (mode === 'result') {
174 |     mode = 'playing';
175 |     showOverlay(null);
176 |   }
177 | }
178 | 
```

- L155: ゲームに1手戻してもらう。置いていた位置と向きが返ってくる。
- L157: ペナルティを加算。タイム表示は「経過時間 + penaltyMs」なので、これで +5秒になる。
- L158: カーソルを取り消した手の位置へ。置き直しやすくするため。
- L159–164: アニメーションと終了状態を解除し、表示用のスコアなどをゲームの値に合わせる。
- L165–166: エフェクトを消して、中央に「+5秒」を出す。
- L167–171: ペナルティ表示を更新し、点滅アニメーションをかけ直す。CSS アニメーションは同じクラスを付け直しても再生されないので、一度外し、`offsetWidth` を読んでブラウザに「外した状態」を確定させてから（**リフロー**を起こす小技）付け直している。
- L173–176: 結果画面（窒息）から戻した場合は、プレイ中に戻して結果画面を閉じる。

**L179–186**

```ts
179 | function chosenSeed(): number {
180 |   if (seedMode === 'fixed') {
181 |     const v = Math.floor(Number(ui.seedInput.value));
182 |     if (v >= 1 && v <= CONFIG.SEED_COUNT) return v;
183 |   }
184 |   return randomSeed();
185 | }
186 | 
```

`chosenSeed()` … メニューの設定からシードを決める。番号指定で、入力が 1〜65536 の範囲ならその番号。それ以外（ランダム、または入力が空・範囲外）はランダム。

## 1手置く placeAt

**L187–192**

```ts
187 | function placeAt(x: number, rot: Rotation): void {
188 |   if (!game || !canControl()) return;
189 |   const now = performance.now();
190 |   const before: Field = game.field.clone();
191 |   const turn = game.place(x, rot);
192 | 
```

- L188: 操作できなければ何もしない。
- L190: 置く前の盤面を複製しておく（アニメーションで使う）。
- L191: ゲームに置いてもらう。この1行で連鎖の計算まで全部終わる。

**L193–202**

```ts
193 |   // アニメーション用に各段階の盤面を作る
194 |   const f = before.clone();
195 |   f.place(turn.pair, x, rot);
196 |   const frames = [f.clone()];
197 |   for (const step of turn.chain.steps) {
198 |     f.removeAndFall(step.cleared);
199 |     frames.push(f.clone());
200 |   }
201 |   anim = { turn, before, frames, clock: { elapsed: 0, at: now, frozen: 0 } };
202 |   fastForward = false;
```

アニメーション用に、各段階の盤面を作り直す。
- 置く前の盤面の複製に同じように置き（`frames[0]`）、各連鎖の消去を順に再現して、そのたびに複製を記録する。
- ゲーム本体は最後の盤面しか持っていないので、途中の盤面はこうして作る。
- L201: アニメーションの情報をまとめる。`clock` は、いま0ミリ秒目という状態から始める。

**L203–211**

```ts
203 |   firedPops = 0;
204 |   firedLands = 0;
205 |   sound.place();
206 | 
207 |   const nextRot = options.spawnRot === 'keep' ? rot : 0;
208 |   const nextX = options.spawnCol === 'keep' ? x : 2;
209 |   cursor = { x: clampPlacement(nextX, nextRot), rot: nextRot };
210 | }
211 | 
```

- 演出が終わるまで（`anim` がある間）は操作できない。
- L207–209: 次のペアの開始位置。向きと列はオプションで別々に決める。向きは「上に戻す」なら 0、「引き継ぐ」なら今置いた向き。列は「戻す」なら3列目（`2`）、「引き継ぐ」なら今置いた列。最後に `clampPlacement` で、横向きのときに盤面からはみ出さない列に直す。

## 入力に渡す操作の一覧 handlers

**L212–225**

```ts
212 | const handlers: ControlHandlers = {
213 |   canControl,
214 |   move(dx) {
215 |     const min = cursor.rot === 3 ? 1 : 0;
216 |     const max = cursor.rot === 1 ? 4 : 5;
217 |     const nx = cursor.x + dx;
218 |     if (nx < min || nx > max) return false;
219 |     cursor = { ...cursor, x: nx };
220 |     sound.move();
221 |     return true;
222 |   },
223 |   moveToWall(dx) {
224 |     while (handlers.move(dx));
225 |   },
```

`controls.ts` の `ControlHandlers` の形どおりに、実際の処理を書いたオブジェクト。`canControl,` は `canControl: canControl` の省略形。
- `move(dx)` … カーソルを左右に動かす。向きによって動ける範囲が違う（子が左なら1列目より左には行けない、子が右なら5列目まで）。動けたら移動音を鳴らして true。
- `moveToWall(dx)` … 動けなくなるまで `move` をくり返す。`while (条件);` は中身のない while で、条件の関数を呼ぶこと自体が処理になっている。

**L226–240**

```ts
226 |   rotate(dir) {
227 |     const rot = ((cursor.rot + dir + 4) % 4) as Rotation;
228 |     cursor = { x: clampPlacement(cursor.x, rot), rot };
229 |     sound.rotate();
230 |   },
231 |   setRotation(rot) {
232 |     cursor = { x: clampPlacement(cursor.x, rot), rot };
233 |   },
234 |   place() {
235 |     placeAt(cursor.x, cursor.rot);
236 |   },
237 |   placeAt(col) {
238 |     cursor = { ...cursor, x: col };
239 |     placeAt(col, cursor.rot);
240 |   },
```

- `rotate(dir)` … 向きを回す。`+ 4` してから `% 4` するのは、左回転で -1 になったときに `3` に戻すため（`-1 % 4` は JavaScript では `-1` になってしまう）。回した後に壁からはみ出すなら `clampPlacement` で内側にずらす（壁蹴り）。
- `setRotation(rot)` … 向きを直接指定（直接指定方式）。
- `place()` … 今のカーソル位置に置く。
- `placeAt(col)` … 指定した列に置く（直接指定方式の HJKL;'）。

**L241–255**

```ts
241 |   preview(col, rot, outside) {
242 |     cursor = { x: col, rot };
243 |     cancelHint = outside;
244 |   },
245 |   cancelled() {
246 |     cancelHint = false;
247 |     sound.cancel();
248 |   },
249 |   pointerPlace(col, rot) {
250 |     placeAt(col, rot);
251 |   },
252 |   cursor() {
253 |     return { col: cursor.x, rot: cursor.rot };
254 |   },
255 |   undo,
```

- `preview` … タッチ中、カーソルを指の位置と向きに合わせ、キャンセル表示のオンオフを覚える。
- `cancelled` … キャンセル音を鳴らす。
- `pointerPlace` … タッチで置く。
- `cursor` … 今のカーソルの列と向きを返す。両手モードが、指を置いたときの起点にする。
- `undo,` … 上で定義した `undo` 関数をそのまま渡す。


**L256–278**

```ts
256 |   retry() {
257 |     if (mode === 'menu' || !game) return;
258 |     startGame(game.seed);
259 |   },
260 |   newSeed() {
261 |     if (mode === 'menu') return;
262 |     startGame(randomSeed());
263 |   },
264 |   menu() {
265 |     // オプション・ランキングはメニューから開くので、閉じてメニューに戻る
266 |     if (!ui.options.hidden || !ui.ranking.hidden) {
267 |       showOverlay('menu');
268 |       return;
269 |     }
270 |     goMenu();
271 |   },
272 |   start() {
273 |     if (isChaining()) startFastForward();
274 |     else if (mode === 'menu' && ui.options.hidden && ui.ranking.hidden) startGame(chosenSeed());
275 |     else if (mode === 'result') startGame(game ? game.seed : chosenSeed());
276 |   },
277 | };
278 | 
```

- `retry` … 同じシードで最初から。メニュー中は何もしない。
- `newSeed` … ランダムな新しいシードで最初から。
- `menu`（Esc）… オプションやランキングを開いていればメニューに戻るだけ。そうでなければ（プレイ中・結果画面）メニューへ。
- `start`（Enter / Space）… 連鎖中なら早送り。メニュー画面ならゲーム開始。結果画面なら同じシードでもう一度。

**L279–289**

```ts
279 | const keyboard = new Keyboard(handlers);
280 | const pointer = new Pointer(
281 |   canvas,
282 |   (x, y) => renderer.columnAt(x, y),
283 |   (x, y) => renderer.isOutside(x, y),
284 |   handlers,
285 | );
286 | const twoHand = new TwoHand(canvas, handlers);
287 | const pad = new ButtonPad($('pad'), handlers);
288 | const swipe = new SwipeControl($('app'), handlers);
289 | 
```

キーボードとタッチの入力を作る。タッチには、列を求める関数と盤面外を判定する関数を renderer から渡す（`(x, y) => renderer.columnAt(x, y)` のように包んで渡す）。
タッチは片手モード（`Pointer`）・両手モード（`TwoHand`）・ボタン方式（`ButtonPad`）・スワイプ方式（`SwipeControl`）の4つを作っておき、オプションで選んだものだけを有効にする（下の `applyOptions`）。
- ボタン方式は盤面の下の `#pad` にボタンを並べる。
- スワイプ方式は、画面全体（`#app`）で指の動きとタップを見る。

**L290–298**

```ts
290 | function goMenu(): void {
291 |   mode = 'menu';
292 |   game = null;
293 |   anim = null;
294 |   renderer.clearEffects();
295 |   showOverlay('menu');
296 |   applyUpdateIfIdle();
297 | }
298 | 
```

`goMenu()` … メニューに戻る。ゲームを捨てて、エフェクトも消す。
新しい版が届いていれば、ここで切り替える（下の「オフライン対応」の `applyUpdateIfIdle`）。

## 連鎖の速さと早送り

**L299–318**

```ts
299 | /** 連鎖の途中か（この間はタイムが止まり、早送りできる） */
300 | function isChaining(): boolean {
301 |   if (!anim) return false;
302 |   const tl = anim.turn.timeline;
303 |   return tl.steps.length > 0 && anim.clock.elapsed >= tl.placeEnd && anim.clock.elapsed < tl.total;
304 | }
305 | 
306 | /** 今の連鎖の速さ（倍率） */
307 | function chainRate(): number {
308 |   return options.chainSpeed * (fastForward ? CONFIG.FAST_FORWARD_RATE : 1);
309 | }
310 | 
311 | function startFastForward(): void {
312 |   if (!anim || !isChaining()) return;
313 |   // ここまでは元の速さで進めてから切り替える
314 |   processAnimation(performance.now());
315 |   fastForward = true;
316 | }
317 | 
318 | // ---------- 1フレームごとの処理 ----------
```

- `isChaining()` … 連鎖の途中か。置いたぷよが落ち終わってから、最後の連鎖が終わるまで。
- `startFastForward()` … この連鎖の残りを早送りする。先に `processAnimation` で今の時刻まで進めておき、そこから先だけを速くする。
- `chainRate()` … 今の連鎖の速さ。オプションの「連鎖の速さ」に、早送り中なら `FAST_FORWARD_RATE`（4倍）を掛けたもの。

**L319–325**

```ts
319 | function advanceAnimation(now: number): void {
320 |   if (!anim) return;
321 |   const before = anim.clock.frozen;
322 |   advanceClock(anim.clock, anim.turn.timeline, now, chainRate());
323 |   frozenMs += anim.clock.frozen - before;
324 | }
325 | 
```

アニメーションを今の時刻まで進める（`core/clock.ts`）。連鎖で止まっていた時間を `frozenMs` に足しておき、タイムから引く。

## 毎フレーム: 演出のきっかけ processAnimation

**L326–344**

```ts
326 | function processAnimation(now: number): void {
327 |   if (!anim || !game) return;
328 |   advanceAnimation(now);
329 |   const e = anim.clock.elapsed;
330 |   const steps = anim.turn.chain.steps;
331 |   const tl = anim.turn.timeline;
332 |   // 着地するたびに、新しくつながった同じ色を結晶にする（0: 設置、i: i連鎖目の落下）
333 |   while (firedLands <= steps.length && e >= (firedLands ? tl.steps[firedLands - 1].fallEnd : tl.placeEnd)) {
334 |     fuse(firedLands, now);
335 |     firedLands++;
336 |   }
337 |   while (firedPops < steps.length && e >= tl.steps[firedPops].popStart) {
338 |     const step = steps[firedPops];
339 |     renderer.onPop(step, now, chainRate());
340 |     sound.pop(step.chain);
341 |     revealedScore += step.score;
342 |     revealedMaxChain = Math.max(revealedMaxChain, step.chain);
343 |     firedPops++;
344 |   }
```

アニメーションの経過時間を見て、「着地した瞬間」「1連鎖が消える瞬間」を過ぎていたら、その瞬間の処理を1回だけ行う。
- L333: 着地するたびに `fuse` を呼ぶ。0番目は置いたとき、それ以降は各連鎖の落下が終わったとき。
- L337: まだ処理していない連鎖のうち、消え始めの時刻を過ぎたものを順に処理する。1フレームの間に2つ過ぎていても取りこぼさないよう `while` にしている。破片などのエフェクト、キィン音、スコアの加算（表示用）、最大連鎖の更新を行う。

**L345–355**

```ts
345 |   if (e >= tl.total) {
346 |     if (anim.turn.chain.allClear) {
347 |       renderer.banner('ALL CLEAR', now);
348 |       sound.allClear();
349 |     }
350 |     revealedScore = game.score;
351 |     if (anim.turn.cleared || anim.turn.dead) endAt = anim.clock.at;
352 |     anim = null;
353 |   }
354 | }
355 | 
```

演出が全部終わったら:
- 全消しなら「ALL CLEAR」の表示と音。
- 表示用スコアを本当の値に合わせる（念のため）。
- この手でクリアか窒息したなら、演出が終わった瞬間を終了時刻 `endAt` にする。連鎖中のタイムは止まっているので、最後の連鎖の長さは結果に影響しない。
- アニメーションを終える。

## 同じ色が噛み合ったとき fuse

**L356–372**

```ts
356 | function fuse(land: number, now: number): void {
357 |   if (!anim) return;
358 |   const steps = anim.turn.chain.steps;
359 |   const moves = land ? steps[land - 1].falls : anim.turn.placeMoves;
360 |   if (land) renderer.onLand(moves);
361 |   // このあとすぐ消えるかたまりは、消える演出にまかせる
362 |   const popping = new Set(steps[land]?.cleared.map((c) => `${c.x},${c.y}`));
363 |   const groups = findFusions(anim.frames[land], moves, land === 0).filter(
364 |     ({ cells }) => !popping.has(`${cells[0].x},${cells[0].y}`),
365 |   );
366 |   groups.forEach((group, i) => {
367 |     renderer.onFuse(group, now);
368 |     // 2つ以上のかたまりが同時にできたら「ガキンガキン」と少しずらす。噛み合う瞬間に合わせて鳴らす
369 |     if (i < 3) sound.fuse(group.cells.length, 0.03 + i * 0.07);
370 |   });
371 | }
372 | 
```

新しくつながったかたまりを探し（`core/bonds.ts` の `findFusions`）、結晶になる演出と「ガキン」の音を出す。
- L360: 連鎖で落ちたかたまりの形を、落ちた先でも同じにする。
- L362: 着地してすぐ消えるかたまりは、消える演出にまかせて何もしない。
- L369: 同時に2つ以上できたら、音を0.07秒ずつずらして「ガキンガキン」と鳴らす。最初の0.03秒は、絵が噛み合う瞬間に合わせるため。

## 毎フレーム: 終了の処理 processEnd

**L373–388**

```ts
373 | function processEnd(now: number): void {
374 |   if (!game || endAt === null || endHandled || now < endAt) return;
375 |   endHandled = true;
376 |   const elapsed = endAt - startAt - frozenMs + penaltyMs;
377 |   if (game.finished === 'cleared') {
378 |     sound.clear();
379 |     renderer.banner('CLEAR!', now, 1100);
380 |     const rec: RunRecord = {
381 |       timeMs: Math.round(elapsed),
382 |       seed: game.seed,
383 |       maxChain: game.maxChain,
384 |       moves: game.moves,
385 |       undos: game.undos,
386 |       date: new Date().toISOString(),
387 |       controlScheme: options.controlScheme,
388 |     };
```

終了時刻を過ぎたら一度だけ実行する。
- L374: ゲームがない、終わる予定がない、処理済み、まだ時刻前、のどれかなら何もしない。
- L376: **最終タイム** ＝ 終了時刻 − 開始時刻 − 連鎖で止めた時間 ＋ ペナルティ。
- L378–379: クリアの音と「CLEAR!」表示。
- L380: 保存する記録を作る。

**L389–406**

```ts
389 |     const g = game;
390 |     // 保存が終わらなくても結果は出す
391 |     const saved = Promise.race([submitRecord(target, rec), wait(3000).then(() => null)]).catch(() => null);
392 |     void Promise.all([saved, wait(750)]).then(([res]) => {
393 |       if (game !== g || !g.finished) return;
394 |       showResult('cleared', elapsed, res);
395 |     });
396 |   } else {
397 |     sound.dead();
398 |     renderer.banner('窒息…', now, 1100);
399 |     const g = game;
400 |     window.setTimeout(() => {
401 |       if (game !== g || !g.finished) return;
402 |       showResult('dead', elapsed, null);
403 |     }, 750);
404 |   }
405 | }
406 | 
```

- L391: 記録を保存する。3秒待っても終わらなければ、あきらめて結果を出す。
- L392: 保存と0.75秒の両方が終わったら結果画面を出す（「CLEAR!」の演出を見せるため）。
  - L393: その0.75秒の間にリトライなどで別のゲームになっていたり、1手戻して終了状態が解除されていたりしたら、結果画面は出さない。`g` に今のゲームを控えておき、比べている。
- L396–404: 窒息した場合。記録は残さず、結果画面だけ出す。

## 毎フレーム: 画面上部の表示 updateHud

**L407–420**

```ts
407 | function updateHud(now: number, dt: number): void {
408 |   const chaining = isChaining();
409 |   const until = endAt ?? (chaining && anim ? anim.clock.at : now);
410 |   const elapsed = mode === 'menu' ? 0 : until - startAt - frozenMs + penaltyMs;
411 |   ui.time.textContent = formatTime(game ? elapsed : 0);
412 |   ui.time.classList.toggle('frozen', chaining);
413 |   const real = revealedScore;
414 |   shownScore += (real - shownScore) * Math.min(1, dt / 70);
415 |   if (Math.abs(real - shownScore) < 1) shownScore = real;
416 |   ui.score.textContent = fmt(Math.round(shownScore));
417 |   ui.bar.style.width = `${Math.min(100, (shownScore / target) * 100)}%`;
418 |   ui.maxchain.textContent = `${revealedMaxChain}連鎖`;
419 |   ui.moves.textContent = String(game?.moves ?? 0);
420 | 
```

- L409: 表示するタイム。終わっていれば終了時刻まで、連鎖中なら最後に進めた時刻まで、それ以外は現在時刻まで。そこから連鎖で止めた時間を引き、ペナルティを足す。
- L412: 連鎖中はタイムを水色にして、止まっていることを知らせる。
- L414: 表示スコアを、本当の値との差の一部ずつ近づける（カウントアップ演出）。`dt / 70` で、フレームの間隔に関係なく約70msで追いつく。
- L415: 差が1未満になったらぴったり合わせる。
- L417: 目標点に対する進み具合のバーの長さ（最大100%）。

**L421–442**

```ts
421 |   // 1手戻すボタン（ネクスト列の下に置く）
422 |   const inPlay = mode === 'playing' && !!game;
423 |   ui.undo.hidden = !inPlay;
424 |   if (inPlay) {
425 |     ui.undo.disabled = !canUndo();
426 |     const slot = renderer.sideSlot();
427 |     const h = ui.undo.offsetHeight;
428 |     ui.undo.style.left = `${slot.left}px`;
429 |     ui.undo.style.top = `${slot.bottom - h}px`;
430 |     ui.undo.style.width = `${slot.width}px`;
431 |     // 早送りは「1手戻す」の上に置く。連打の勢いで1手戻してしまわないよう、間を空ける
432 |     ui.fast.hidden = !chaining;
433 |     ui.fast.setAttribute('aria-pressed', String(fastForward));
434 |     ui.fast.style.left = `${slot.left}px`;
435 |     ui.fast.style.width = `${slot.width}px`;
436 |     ui.fast.style.top = `${slot.bottom - h - 24 - ui.fast.offsetHeight}px`;
437 |   } else {
438 |     ui.fast.hidden = true;
439 |   }
440 |   ui.resultUndo.hidden = !(mode === 'result' && game?.finished === 'dead' && game.canUndo());
441 | }
442 | 
```

「1手戻す」と「早送り」ボタンの表示。早送りは連鎖中だけ出す。連打の勢いで「1手戻す」（+5秒）を押してしまわないよう、間を24px空けて上に置く。
- L422–423: プレイ中だけ表示。
- L425: 戻せないとき（演出中など）は押せない状態に。
- L426–430: canvas の上に重ねたボタンを、ネクスト列の下端に合わせて置く。canvas の大きさは画面によって変わるので、毎フレーム renderer に位置を聞いて合わせている。
- L440: 結果画面の「1手戻して続ける」ボタンは、窒息して戻せるときだけ表示。

## メインループ frame

**L443–467**

```ts
443 | let last = performance.now();
444 | function frame(now: number): void {
445 |   const dt = Math.min(50, now - last);
446 |   last = now;
447 |   keyboard.update(now);
448 |   processAnimation(now);
449 |   processEnd(now);
450 |   updateHud(now, dt);
451 |   renderer.render(
452 |     {
453 |       field: game ? game.field : emptyField,
454 |       anim,
455 |       current: game && !game.finished ? game.current() : null,
456 |       cursor,
457 |       nexts: game ? game.nexts() : [],
458 |       ghost: !!game && !game.finished,
459 |       cancelHint,
460 |     },
461 |     now,
462 |     dt,
463 |   );
464 |   if (pad.enabled) pad.update(game && !game.finished ? game.current() : null, canControl());
465 |   requestAnimationFrame(frame);
466 | }
467 | 
```

1フレームごとに呼ばれる関数。
- L445: 前のフレームからの経過時間。タブを裏に回していた後などに大きな値になると破片が吹っ飛ぶので、最大50msに抑える。
- L447–450: 長押しの移動 → 演出のきっかけ → 終了の処理 → 上部の表示、の順に更新。
- L451–463: 描画担当に「今描くもの」を渡して描いてもらう。メニュー中は飾りの盤面 `emptyField` を描く。
- L464: ボタン方式のときは、ボタンに描くペアの色と、押せるかどうかを更新する。
- L465: `requestAnimationFrame(frame)` … 「次に画面を描き替えるタイミングで、もう一度 frame を呼んで」とブラウザに頼む。これで画面のリフレッシュレート（多くは60回/秒）に合わせてループし続ける。

**L468–483**

```ts
468 | // メニュー中に盤面に飾りとして並べる宝石
469 | const emptyField = Field.fromRows([
470 |   '......',
471 |   '......',
472 |   '......',
473 |   '......',
474 |   '......',
475 |   '......',
476 |   '......',
477 |   '3.....',
478 |   '20...1',
479 |   '201.31',
480 |   '120331',
481 |   '112002',
482 | ]);
483 | 
```

メニュー画面の背景に置く飾りの盤面。`Field.fromRows` に画面の見た目どおりの文字列で書いている。
`const` は宣言より前で使うとエラーになるが、`frame()` が実際に呼ばれるのはファイルの最後（L795）より後なので問題ない。

## 画面の切り替え showOverlay

**L484–493**

```ts
484 | // ---------- オーバーレイ ----------
485 | type OverlayName = 'menu' | 'options' | 'ranking' | 'result';
486 | function showOverlay(name: OverlayName | null): void {
487 |   ui.menu.hidden = name !== 'menu';
488 |   ui.options.hidden = name !== 'options';
489 |   ui.ranking.hidden = name !== 'ranking';
490 |   ui.result.hidden = name !== 'result';
491 |   if (name === 'menu') $('start').focus();
492 | }
493 | 
```

メニュー・オプション・ランキング・結果のうち、指定したものだけを表示し、残りを隠す。`null` なら全部隠す（プレイ画面だけになる）。
HTML 要素の `hidden` を true にすると非表示になる。メニューを開いたときは、Enter ですぐ始められるようスタートボタンにフォーカスを当てる。

## 結果画面 showResult

**L494–510**

```ts
494 | /** saved は保存した結果。窒息のときと、保存できなかったときは null */
495 | function showResult(kind: 'cleared' | 'dead', elapsed: number, saved: SubmitResult | null): void {
496 |   if (!game) return;
497 |   const rank = saved?.rank;
498 |   const prevBest = saved?.prevBest?.timeMs;
499 |   const prevSeedBest = saved?.prevSeedBest?.timeMs;
500 |   mode = 'result';
501 |   const kindEl = $('result-kind');
502 |   kindEl.textContent = kind === 'cleared' ? (rank === 1 ? 'NEW RECORD' : 'CLEAR') : '窒息';
503 |   kindEl.classList.toggle('dead', kind === 'dead');
504 |   $('result-time').textContent = formatTime(elapsed);
505 |   const delta = $('result-delta');
506 |   delta.className = 'result-delta';
507 |   if (kind === 'cleared' && !saved) {
508 |     delta.textContent = '記録を保存できませんでした';
509 |     delta.classList.add('worse');
510 |   } else if (kind === 'cleared') {
```

- 引数: 種類（クリア／窒息）、タイム、保存した結果（順位と、これまでのベスト）。
- 見出しは、1位なら「NEW RECORD」。
- `classList.toggle('dead', 条件)` … 条件が真ならクラスを付け、偽なら外す。窒息なら赤い見出しにする。
- 差分表示のクラスをいったんリセットする。

**L511–529**

```ts
511 |     const parts: string[] = [];
512 |     if (prevBest !== undefined) {
513 |       const d = elapsed - prevBest;
514 |       parts.push(`ベスト ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
515 |       delta.classList.add(d <= 0 ? 'better' : 'worse');
516 |     } else {
517 |       parts.push('初記録');
518 |       delta.classList.add('better');
519 |     }
520 |     if (prevSeedBest !== undefined) {
521 |       const d = elapsed - prevSeedBest;
522 |       parts.push(`このシード ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
523 |     }
524 |     if (rank) parts.push(`${rank}位`);
525 |     delta.textContent = parts.join('　');
526 |   } else {
527 |     delta.textContent = game.canUndo() ? `1手戻すと +${CONFIG.UNDO_PENALTY_MS / 1000}秒で続行できます` : '記録なし';
528 |     delta.classList.add('worse');
529 |   }
```

- クリアの場合: ベストとの差を「ベスト −0:01.23」の形で作る。速ければ（差が0以下）緑、遅ければ赤。初めての記録なら「初記録」。シード別ベストとの差、順位も並べて、全角スペースでつなぐ。
- 窒息の場合: 1手戻せるなら「1手戻すと +5秒で続行できます」と案内する。

**L530–539**

```ts
530 |   $('result-target').textContent = fmt(target);
531 |   $('result-score').textContent = fmt(game.score);
532 |   $('result-seed').textContent = String(game.seed);
533 |   $('result-chain').textContent = `${game.maxChain}連鎖`;
534 |   $('result-moves').textContent = String(game.moves);
535 |   $('result-undos').textContent = String(game.undos);
536 |   showOverlay('result');
537 |   $('retry').focus();
538 | }
539 | 
```

目標点・スコア・シード・最大連鎖・手数・戻した回数を表示して、結果画面を開く。Enter ですぐリトライできるようリトライボタンにフォーカス。

## メニューの組み立て

**L540–557**

```ts
540 | // ---------- メニューの組み立て ----------
541 | function renderTargets(): void {
542 |   ui.targets.replaceChildren(
543 |     ...CONFIG.TARGETS.map((t) => {
544 |       const b = document.createElement('button');
545 |       b.type = 'button';
546 |       b.className = 'seg-btn';
547 |       b.textContent = targetLabel(t);
548 |       b.setAttribute('aria-pressed', String(t === target));
549 |       b.addEventListener('click', () => {
550 |         target = t;
551 |         renderTargets();
552 |       });
553 |       return b;
554 |     }),
555 |   );
556 | }
557 | 
```

`renderTargets()` … 目標点のボタンを作り直す。
- `replaceChildren(...)` … 中身を丸ごと入れ替える。`...配列` で配列の要素を引数として並べて渡す。
- 各目標点についてボタンを作り（`document.createElement('button')`）、選ばれているものには `aria-pressed="true"` を付ける。CSS はこの属性を見て金色の「選択中」の見た目にする。`aria-pressed` は読み上げソフトにも「押されている」と伝わる。
- クリックされたら、その目標点を選んで作り直す。

**L558–565**

```ts
558 | function setSeedMode(m: 'random' | 'fixed'): void {
559 |   seedMode = m;
560 |   ui.seedRandom.setAttribute('aria-pressed', String(m === 'random'));
561 |   ui.seedFixed.setAttribute('aria-pressed', String(m === 'fixed'));
562 |   ui.seedInput.disabled = m === 'random';
563 |   if (m === 'fixed') ui.seedInput.focus();
564 | }
565 | 
```

`setSeedMode(m)` … シードの選び方を切り替える。ランダムなら番号の入力欄を無効にし、番号指定なら入力欄にカーソルを移す。

**L566–585**

```ts
566 | function renderHowto(): void {
567 |   const arrow =
568 |     '<b>キーボード</b>　<kbd>←</kbd><kbd>→</kbd> 移動　<kbd>Z</kbd><kbd>X</kbd> 回転　<kbd>↓</kbd>/<kbd>↑</kbd> 設置';
569 |   const direct =
570 |     '<b>キーボード</b>　<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 子ぷよの向き　<kbd>H</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd><kbd>;</kbd><kbd>\'</kbd> その列に設置';
571 |   const touch = {
572 |     single:
573 |       '<b>タッチ</b>　列をタップで縦置き、フリックで子ぷよの向き。盤面の外まで引っぱるか2本目の指でタップすると取り消し（マウスは右クリック）',
574 |     twohand:
575 |       '<b>タッチ（両手）</b>　左半分を横にスワイプで列、右半分をフリックで子ぷよの向き。右を離すと設置、左を先に離すと取り消し（左は押したままでよい）',
576 |     buttons: '<b>タッチ（ボタン）</b>　盤面の下のボタンで置き方を選び、離すと設置。ボタンの外までずらして離すと取り消し',
577 |     swipe:
578 |       '<b>タッチ（スワイプ）</b>　指を左右に動かして列、上か下にスワイプで設置。画面の左半分をタップで左回転、右半分をタップで右回転（列を決めている指を触れたままでもタップできる）',
579 |   }[options.touchScheme];
580 |   const common = `${touch}<br><b>連鎖中</b>　タイムは止まる。早送りボタンか<kbd>Space</kbd>で早送り<br><kbd>Q</kbd> 1手戻す(+5秒)　<kbd>R</kbd> リトライ　<kbd>N</kbd> 新しいシード　<kbd>Esc</kbd> メニュー`;
581 |   const key = options.controlScheme === 'arrow' ? arrow : direct;
582 |   ui.howto.innerHTML = `${key}<br>${common}`;
583 |   ui.keyhelp.innerHTML = `${key.replace('<b>キーボード</b>　', '')}<br><kbd>Q</kbd>/<kbd>BS</kbd> 1手戻す(+5秒)<br><kbd>R</kbd> リトライ　<kbd>N</kbd> 新シード<br><kbd>Esc</kbd> メニュー`;
584 | }
585 | 
```

`renderHowto()` … 遊び方の説明文を、今の操作方式に合わせて作る。メニュー画面用（`howto`）と、PCのプレイ画面右側用（`keyhelp`）の2か所。`<kbd>` はキーボードのキーを表す HTML の要素で、CSS でキーっぽい見た目にしている。
- L571–579: タッチの説明は、片手・両手・ボタン・スワイプの4方式から選ぶ。`{ single: …, twohand: …, … }[options.touchScheme]` は、オブジェクトを作ってすぐに今の方式の名前で取り出す書き方。

## オプションの反映 applyOptions

**L586–630**

```ts
586 | function applyOptions(): void {
587 |   keyboard.scheme = options.controlScheme;
588 |   pointer.threshold = options.flickThreshold;
589 |   pointer.enabled = options.touchScheme === 'single';
590 |   twoHand.enabled = options.touchScheme === 'twohand';
591 |   twoHand.threshold = options.flickThreshold;
592 |   twoHand.columnStep = options.columnStep;
593 |   pad.enabled = options.touchScheme === 'buttons';
594 |   $('pad').hidden = !pad.enabled;
595 |   swipe.enabled = options.touchScheme === 'swipe';
596 |   swipe.columnStep = options.columnStep;
597 |   document.body.classList.toggle('swipe-mode', swipe.enabled);
598 |   setGemMarks(options.gemMarks);
599 |   pad.refresh();
600 |   sound.setVolume(options.sfxVolume);
601 |   for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
602 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.controlScheme));
603 |   }
604 |   for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
605 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnCol));
606 |   }
607 |   for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
608 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnRot));
609 |   }
610 |   for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
611 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.touchScheme));
612 |   }
613 |   markSelected('opt-marks', options.gemMarks ? 'on' : 'off');
614 |   const step = $<HTMLInputElement>('opt-step');
615 |   step.value = String(options.columnStep);
616 |   $('opt-step-out').textContent = `${options.columnStep}px`;
617 |   $('opt-step-group').hidden = options.touchScheme !== 'twohand' && options.touchScheme !== 'swipe';
618 |   const flick = $<HTMLInputElement>('opt-flick');
619 |   flick.value = String(options.flickThreshold);
620 |   $('opt-flick-out').textContent = `${options.flickThreshold}px`;
621 |   const speed = $<HTMLInputElement>('opt-speed');
622 |   speed.value = String(options.chainSpeed);
623 |   $('opt-speed-out').textContent = `${options.chainSpeed}倍`;
624 |   const vol = $<HTMLInputElement>('opt-volume');
625 |   vol.value = String(options.sfxVolume);
626 |   $('opt-volume-out').textContent = `${Math.round(options.sfxVolume * 100)}%`;
627 |   renderHowto();
628 |   saveOptions(options);
629 | }
630 | 
```

オプションが変わるたびに呼ぶ。
- L587–600: 入力・音・ぷよの絵に設定を反映。印の有無が変わるとぷよの絵が変わるので、ボタンの絵も作り直す（`pad.refresh()`）。タッチは片手（`pointer`）・両手（`twoHand`）・ボタン（`pad`）・スワイプ（`swipe`）のどれか1つだけを `enabled` にする。ボタン方式のときはボタン（`#pad`）を表示する。スワイプ方式のときは `body` に `swipe-mode` クラスを付ける（CSS で、上部の表示の上でスワイプしてもページが動かないようにする）。
- L601–612: 操作方式・次のペアの列・子ぷよの向き・タッチ操作のボタンの選択状態を更新。`querySelectorAll('.seg-btn')` でその中のボタンを全部取り、`data-value` 属性（HTML の `data-value="arrow"`。JavaScript からは `dataset.value`）と比べる。
- L614–626: スライダーの位置と、横の数値表示（連鎖の速さは「1.5倍」の形）を更新。「1列動かす距離」のスライダーは両手モードとスワイプ方式のときだけ表示する（`hidden`）。
- L627–628: 説明文を作り直して、設定を保存。

## ランキング画面 renderRanking

**L631–637**

```ts
631 | /** 押したものだけが選ばれた状態になるよう、ボタンの列の表示を合わせる */
632 | function markSelected(id: string, value: string): void {
633 |   for (const b of $(id).querySelectorAll<HTMLButtonElement>('.seg-btn')) {
634 |     b.setAttribute('aria-pressed', String(b.dataset.value === value));
635 |   }
636 | }
637 | 
```

`markSelected` … ボタンの列のうち、`data-value` が今の値と同じものだけを選ばれた見た目にする。

**L638–645**

```ts
638 | const chart = new HistoryChart<SavedRun>($<HTMLCanvasElement>('rank-chart'), (r) => {
639 |   const d = r && new Date(r.date);
640 |   $('chart-detail').textContent =
641 |     r && d
642 |       ? `${formatTime(r.timeMs)}　${d.toLocaleDateString('ja-JP')} ${d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}　シード ${r.seed}　${r.maxChain}連鎖　${r.moves}手　戻し ${r.undos ?? 0}`
643 |       : '点をタップすると、その回の記録が出ます';
644 | });
645 | 
```

グラフ（`render/history.ts`）を作る。点が選ばれたら、その回の日時・タイム・シードなどを下に文字で出す。

**L646–683**

```ts
646 | async function renderRanking(): Promise<void> {
647 |   ui.rankTabs.replaceChildren(
648 |     ...CONFIG.TARGETS.map((t) => {
649 |       const b = document.createElement('button');
650 |       b.type = 'button';
651 |       b.className = 'seg-btn';
652 |       b.textContent = targetLabel(t);
653 |       b.setAttribute('aria-pressed', String(t === rankTarget));
654 |       b.addEventListener('click', () => {
655 |         rankTarget = t;
656 |         void renderRanking();
657 |       });
658 |       return b;
659 |     }),
660 |   );
661 |   ui.rankNote.hidden = configSignature() === 'default';
662 |   markSelected('rank-view', rankView);
663 |   markSelected('rank-rule', rankOld ? 'old' : 'now');
664 |   markSelected('chart-days', chartDays);
665 |   $('rank-list').hidden = rankView !== 'list';
666 |   $('rank-graph').hidden = rankView !== 'graph';
667 | 
668 |   // 読み込んでいる間に別のタブが選ばれたら、古いほうの結果は捨てる
669 |   const request = ++rankRequest;
670 |   try {
671 |     const [old, runs] = await Promise.all([
672 |       hasOldRuns(),
673 |       rankView === 'list' ? getTop(rankTarget, rankOld, 10) : getHistory(rankTarget, rankOld),
674 |     ]);
675 |     if (request !== rankRequest) return;
676 |     $('rank-rule').hidden = !old;
677 |     if (rankView === 'list') renderRankList(runs);
678 |     else renderRankGraph(runs);
679 |   } catch {
680 |     if (request === rankRequest) rankStatus('記録を読み込めませんでした。プライベートモードでは保存できないことがあります', true);
681 |   }
682 | }
683 | 
```

記録の読み込みには少し時間がかかるので、`async` / `await` で終わるのを待つ。
- 目標点のタブを作り、一覧とグラフのどちらを出すかを切り替える。
- L669: 読み込むたびに番号を付ける。待っている間に別のタブが押されたら、番号が変わっているので古い結果を捨てる。
- L671: 「以前の記録があるか」と記録を同時に読む。一覧は上位10件、グラフは全部。
- 保存できない環境では、その旨を表示する。

**L684–699**

```ts
684 | function renderRankGraph(runs: SavedRun[]): void {
685 |   const days = chartDays === 'all' ? null : Number(chartDays);
686 |   chart.set(runs, days);
687 |   const best = bestSteps(runs).at(-1);
688 |   $('chart-summary').textContent = best
689 |     ? `この期間 ${fmt(chart.count)}回　全部で ${fmt(runs.length)}回　自己ベスト ${formatTime(best.timeMs)}`
690 |     : 'まだ記録がありません。クリアすると、ここに点が増えていきます';
691 |   $('chart-body').hidden = !best;
692 | }
693 | 
694 | function rankStatus(text: string, bad = false): void {
695 |   const el = $('rank-status');
696 |   el.textContent = text;
697 |   el.classList.toggle('bad', bad);
698 | }
699 | 
```

- `renderRankGraph` … 選ばれた期間でグラフを描き、回数と自己ベストを出す。記録がなければグラフを隠す。
- `rankStatus` … 書き出しや読み込みの結果、エラーを画面の下に出す。

**L700–728**

```ts
700 | function renderRankList(list: SavedRun[]): void {
701 |   if (list.length === 0) {
702 |     ui.rankBody.innerHTML = '<tr><td class="empty" colspan="7">まだ記録がありません。最初の1本を走ろう。</td></tr>';
703 |     return;
704 |   }
705 |   ui.rankBody.replaceChildren(
706 |     ...list.map((r, i) => {
707 |       const tr = document.createElement('tr');
708 |       if (i === 0) tr.className = 'top';
709 |       const d = new Date(r.date);
710 |       const cells = [
711 |         String(i + 1),
712 |         formatTime(r.timeMs),
713 |         String(r.seed),
714 |         `${r.maxChain}`,
715 |         String(r.moves),
716 |         String(r.undos ?? 0),
717 |         `${d.getMonth() + 1}/${d.getDate()}`,
718 |       ];
719 |       for (const c of cells) {
720 |         const td = document.createElement('td');
721 |         td.textContent = c;
722 |         tr.append(td);
723 |       }
724 |       return tr;
725 |     }),
726 |   );
727 | }
728 | 
```

上位10件の表を作る。1位の行は `top` クラスで金色にする。セルの文字は `textContent` で入れるので、HTML として解釈されず安全。`getMonth()` は0始まり（1月が0）なので1を足す。

## ボタンなどのイベント

**L729–789**

```ts
729 | // ---------- イベント ----------
730 | ui.seedRandom.addEventListener('click', () => setSeedMode('random'));
731 | ui.seedFixed.addEventListener('click', () => setSeedMode('fixed'));
732 | $('start').addEventListener('click', () => startGame(chosenSeed()));
733 | $('open-options').addEventListener('click', () => showOverlay('options'));
734 | $('close-options').addEventListener('click', () => showOverlay('menu'));
735 | $('open-ranking').addEventListener('click', () => {
736 |   rankTarget = target;
737 |   rankStatus('');
738 |   void renderRanking();
739 |   showOverlay('ranking');
740 | });
741 | $('close-ranking').addEventListener('click', () => showOverlay('menu'));
742 | $('ranking').addEventListener('click', (e) => {
743 |   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn[data-value]');
744 |   if (!b) return;
745 |   const value = b.dataset.value!;
746 |   if (b.parentElement!.id === 'rank-view') rankView = value as typeof rankView;
747 |   if (b.parentElement!.id === 'rank-rule') rankOld = value === 'old';
748 |   if (b.parentElement!.id === 'chart-days') chartDays = value;
749 |   void renderRanking();
750 | });
751 | $('export-records').addEventListener('click', async () => {
752 |   try {
753 |     const { text, count } = await exportRecords();
754 |     if (!count) return rankStatus('書き出す記録がありません');
755 |     const a = document.createElement('a');
756 |     a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
757 |     a.download = `dopapuyo-${new Date().toISOString().slice(0, 10)}.json`;
758 |     a.click();
759 |     window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
760 |     rankStatus(`${fmt(count)}件の記録を書き出しました`);
761 |   } catch {
762 |     rankStatus('書き出せませんでした', true);
763 |   }
764 | });
765 | const importFile = $<HTMLInputElement>('import-file');
766 | $('import-records').addEventListener('click', () => importFile.click());
767 | importFile.addEventListener('change', async () => {
768 |   const file = importFile.files?.[0];
769 |   importFile.value = ''; // 同じファイルをもう一度選べるように
770 |   if (!file) return;
771 |   try {
772 |     const added = await importRecords(await file.text());
773 |     rankStatus(added ? `${fmt(added)}件の記録を読み込みました` : '新しい記録はありませんでした');
774 |     await renderRanking();
775 |   } catch (e) {
776 |     rankStatus(e instanceof Error && e.message ? e.message : '読み込めませんでした', true);
777 |   }
778 | });
779 | $('retry').addEventListener('click', () => handlers.retry());
780 | $('new-seed').addEventListener('click', () => handlers.newSeed());
781 | $('to-menu').addEventListener('click', goMenu);
782 | ui.undo.addEventListener('click', undo);
783 | // 押した瞬間に効かせる
784 | ui.fast.addEventListener('pointerdown', (e) => {
785 |   e.preventDefault();
786 |   startFastForward();
787 | });
788 | ui.resultUndo.addEventListener('click', undo);
789 | 
```

各ボタンが押されたときの処理を登録する。`addEventListener('click', 関数)`。早送りだけは、指を離すのを待たず押した瞬間に効くよう `pointerdown` にしている。

**L790–807**

```ts
790 | for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
791 |   b.addEventListener('click', () => {
792 |     options = { ...options, controlScheme: b.dataset.value as Options['controlScheme'] };
793 |     applyOptions();
794 |   });
795 | }
796 | for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
797 |   b.addEventListener('click', () => {
798 |     options = { ...options, spawnCol: b.dataset.value as Options['spawnCol'] };
799 |     applyOptions();
800 |   });
801 | }
802 | for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
803 |   b.addEventListener('click', () => {
804 |     options = { ...options, spawnRot: b.dataset.value as Options['spawnRot'] };
805 |     applyOptions();
806 |   });
807 | }
```

オプションの操作方式・次のペアの列・子ぷよの向きのボタン。押されたら、そのボタンの値で設定を更新して反映する。


**L808–823**

```ts
808 | for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
809 |   b.addEventListener('click', () => {
810 |     options = { ...options, touchScheme: b.dataset.value as Options['touchScheme'] };
811 |     applyOptions();
812 |   });
813 | }
814 | $('opt-marks').addEventListener('click', (e) => {
815 |   const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.seg-btn');
816 |   if (!b) return;
817 |   options = { ...options, gemMarks: b.dataset.value === 'on' };
818 |   applyOptions();
819 | });
820 | $<HTMLInputElement>('opt-step').addEventListener('input', (e) => {
821 |   options = { ...options, columnStep: Number((e.target as HTMLInputElement).value) };
822 |   applyOptions();
823 | });
```

タッチ操作（片手／両手）のボタンと、両手モードで1列動かす距離のスライダー。作り方は上と同じ。

**L824–837**

```ts
824 | $<HTMLInputElement>('opt-flick').addEventListener('input', (e) => {
825 |   options = { ...options, flickThreshold: Number((e.target as HTMLInputElement).value) };
826 |   applyOptions();
827 | });
828 | $<HTMLInputElement>('opt-speed').addEventListener('input', (e) => {
829 |   options = { ...options, chainSpeed: Number((e.target as HTMLInputElement).value) };
830 |   applyOptions();
831 | });
832 | $<HTMLInputElement>('opt-volume').addEventListener('input', (e) => {
833 |   options = { ...options, sfxVolume: Number((e.target as HTMLInputElement).value) };
834 |   applyOptions();
835 |   sound.unlock();
836 |   sound.pop(3);
837 | });
```

スライダー。`input` イベントは、つまみを動かしている最中にも何度も届く。
音量スライダーは、動かすたびにキィン音を鳴らして音量を確かめられるようにしている。

## 記録の全削除（2回押し）

**L838–856**

```ts
838 | const clearBtn = $<HTMLButtonElement>('clear-records');
839 | clearBtn.addEventListener('click', async () => {
840 |   if (clearBtn.dataset.armed === 'true') {
841 |     clearBtn.dataset.armed = 'false';
842 |     clearBtn.textContent = await clearRecords().then(
843 |       () => '削除しました',
844 |       () => '削除できませんでした',
845 |     );
846 |     return;
847 |   }
848 |   clearBtn.dataset.armed = 'true';
849 |   clearBtn.textContent = 'もう一度押すと削除';
850 |   window.setTimeout(() => {
851 |     if (clearBtn.dataset.armed !== 'true') return;
852 |     clearBtn.dataset.armed = 'false';
853 |     clearBtn.textContent = '記録をすべて削除';
854 |   }, 3000);
855 | });
856 | 
```

記録を読み終わるまで待つので、削除も `async` で行う。
うっかり消さないよう、1回目は「もう一度押すと削除」に変わるだけ。3秒以内にもう一度押すと削除する。
`dataset.armed` は HTML の `data-armed` 属性。押せる状態かどうかを要素自体に覚えさせ、CSS でも見た目を変えている。

**L857–858**

```ts
857 | new ResizeObserver(() => renderer.resize()).observe($('stage'));
858 | 
```

`ResizeObserver` … 指定した要素の大きさが変わったら知らせてくれる仕組み。盤面のエリアの大きさが変わるたびにレイアウトを計算し直す。

## オフライン対応（PWA）

一度ページを開くと、ブラウザが **Service Worker**（ページとは別に裏で動く小さなプログラム）を登録し、ゲームに必要なファイルを端末に保存する。次からはネットにつながっていなくても、保存したファイルで遊べる。Service Worker 本体（`sw.js`）はビルドの道具（vite-plugin-pwa）が自動で作る。設定は `vite.config.ts`。

**L859–872**

```ts
859 | // ---------- オフライン対応（PWA） ----------
860 | // 新しい版が届いても、遊んでいる途中では切り替えない。メニュー画面に戻ったときに再読み込みして切り替える
861 | let updateReady = false;
862 | const updateSW = registerSW({
863 |   onNeedRefresh() {
864 |     updateReady = true;
865 |     applyUpdateIfIdle();
866 |   },
867 | });
868 | 
869 | function applyUpdateIfIdle(): void {
870 |   if (updateReady && mode === 'menu') void updateSW(true);
871 | }
872 | 
```

- L862–867: `registerSW` で Service Worker を登録する。新しい版（ゲームを更新して公開し直したもの）が見つかると `onNeedRefresh` が呼ばれる。
- L861, L864: 新しい版が届いたことを覚えておく。
- L869–871: `applyUpdateIfIdle()` … メニュー画面にいるときだけ、新しい版に切り替える。`updateSW(true)` は新しい Service Worker を有効にしてページを再読み込みする。遊んでいる途中に再読み込みされるとタイムも盤面も消えてしまうので、プレイ中は待って、メニューに戻ったとき（`goMenu`）に切り替える。
- `void` … 「戻り値（Promise）は待たない」ことをはっきり書くための印。

## 起動

**L873–877**

```ts
873 | // ---------- 起動 ----------
874 | renderTargets();
875 | applyOptions();
876 | showOverlay('menu');
877 | requestAnimationFrame(frame);
```

ページを開いたときに1回だけ実行される部分。目標点のボタンを作り、オプションを反映し、メニューを開き、メインループを始める。
