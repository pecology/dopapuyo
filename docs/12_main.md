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

**L1–21**

```ts
  1 | import './style.css';
  2 | import { registerSW } from 'virtual:pwa-register';
  3 | import { CONFIG, configSignature } from './config';
  4 | import { sound } from './audio/sound';
  5 | import { Field, clampPlacement, type Rotation } from './core/field';
  6 | import { Game } from './core/game';
  7 | import { randomSeed } from './core/tsumo';
  8 | import { Keyboard, Pointer, TwoHand, type ControlHandlers } from './input/controls';
  9 | import { ButtonPad } from './input/pad';
 10 | import { SwipeControl } from './input/swipe';
 11 | import { Renderer, type Cursor, type TurnAnimation } from './render/renderer';
 12 | import {
 13 |   clearRecords,
 14 |   getRanking,
 15 |   loadOptions,
 16 |   saveOptions,
 17 |   submitRecord,
 18 |   type Options,
 19 |   type RunRecord,
 20 | } from './storage';
 21 | 
```

- L1: CSS を読み込む。Vite がこれを見てページにスタイルを適用する（`vite-env.d.ts` の宣言で TypeScript にも CSS の import を許可している）。
- L2: オフライン対応（PWA）の登録をする関数。`virtual:pwa-register` は実際のファイルではなく、ビルドの道具（vite-plugin-pwa）がその場で用意するモジュール。
- L3–20: 各ファイルから必要なものを読み込む。`import { ... } from` を複数行に分けて書くこともできる。L9 の `ButtonPad` はボタン方式、L10 の `SwipeControl` はスワイプ方式のタッチ操作。

## 画面の部品を取ってくる

**L22–24**

```ts
 22 | // ---------- DOM ----------
 23 | const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
 24 | const canvas = $<HTMLCanvasElement>('board');
```

- L23: `$` という短い名前の関数を作る。`document.getElementById(id)` で HTML の部品を id で探す。
  - `<T extends HTMLElement = HTMLElement>` はジェネリクス。`$<HTMLButtonElement>('undo')` のように書くと「ボタンとして」取り出せて、ボタン専用の機能（`disabled` など）が使える。何も書かなければ普通の HTML 要素。
  - `as T` は「この型だと思って扱ってよい」という指定。
- L24: 盤面を描く canvas。

**L25–50**

```ts
 25 | const ui = {
 26 |   time: $('time'),
 27 |   score: $('score'),
 28 |   target: $('target'),
 29 |   bar: $('bar'),
 30 |   seed: $('seed'),
 31 |   maxchain: $('maxchain'),
 32 |   moves: $('moves'),
 33 |   keyhelp: $('keyhelp'),
 34 |   penalty: $('penalty'),
 35 |   undo: $<HTMLButtonElement>('undo'),
 36 |   resultUndo: $<HTMLButtonElement>('result-undo'),
 37 |   menu: $('menu'),
 38 |   options: $('options'),
 39 |   ranking: $('ranking'),
 40 |   result: $('result'),
 41 |   targets: $('targets'),
 42 |   seedRandom: $<HTMLButtonElement>('seed-random'),
 43 |   seedFixed: $<HTMLButtonElement>('seed-fixed'),
 44 |   seedInput: $<HTMLInputElement>('seed-input'),
 45 |   howto: $('howto'),
 46 |   rankTabs: $('rank-tabs'),
 47 |   rankBody: $('rank-body'),
 48 |   rankNote: $('rank-note'),
 49 | };
 50 | 
```

よく使う画面の部品をまとめて取り出し、`ui.time` のような名前で使えるようにしておく。毎回 `getElementById` するより速く、書くのも楽。

## 表示用の小さな関数

**L51–58**

```ts
 51 | // ---------- 表示用ユーティリティ ----------
 52 | export function formatTime(ms: number): string {
 53 |   const cs = Math.floor(Math.max(0, ms) / 10);
 54 |   const m = Math.floor(cs / 6000);
 55 |   const s = Math.floor((cs % 6000) / 100);
 56 |   const c = cs % 100;
 57 |   return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
 58 | }
```

`formatTime(ms)` … ミリ秒を `1:23.45` の形にする。
- L53: 1/100秒単位（センチ秒）に直す。`Math.max(0, ms)` で負にならないようにする。
- L54: 分 = 6000センチ秒ごとに1。
- L55: 秒 = 分を除いた残りを100で割る。
- L56: 1/100秒の部分。
- L57: `padStart(2, '0')` で、1桁なら頭に0をつけて2桁にする（`5` → `05`）。

**L59–61**

```ts
 59 | const fmt = (n: number) => n.toLocaleString('en-US');
 60 | const targetLabel = (t: number) => (t >= 10_000 ? `${t / 10_000}万` : fmt(t));
 61 | 
```

- `fmt(n)` … 3桁ごとにカンマ（`100000` → `100,000`）。
- `targetLabel(t)` … 目標点を「10万」「1000万」のような日本語表記にする。

## アプリの状態

**L62–64**

```ts
 62 | // ---------- 状態 ----------
 63 | type Mode = 'menu' | 'playing' | 'result';
 64 | 
```

`Mode` … 今どの画面か。`'menu'`（メニュー）、`'playing'`（プレイ中）、`'result'`（結果画面）。

**L65–85**

```ts
 65 | let options: Options = loadOptions();
 66 | let mode: Mode = 'menu';
 67 | let target = CONFIG.TARGETS[0];
 68 | let seedMode: 'random' | 'fixed' = 'random';
 69 | let game: Game | null = null;
 70 | let cursor: Cursor = { x: 2, rot: 0 };
 71 | let anim: TurnAnimation | null = null;
 72 | let firedPops = 0;
 73 | let startAt = 0;
 74 | let busyUntil = 0;
 75 | let endAt: number | null = null;
 76 | let endHandled = false;
 77 | let shownScore = 0;
 78 | let revealedScore = 0;
 79 | let revealedMaxChain = 0;
 80 | /** 1手戻したぶんの合計ペナルティ */
 81 | let penaltyMs = 0;
 82 | /** タッチ/マウスで「離すとキャンセル」の位置にいる */
 83 | let cancelHint = false;
 84 | let rankTarget = target;
 85 | 
```

アプリ全体で使う変数。`let` なので途中で値が変わる。
- `options` … オプション設定。起動時に保存データから読み込む。
- `target` … 選んでいる目標点。`seedMode` … シードの選び方。
- `game` … 今のゲーム。メニュー中は `null`。
- `cursor` … 操作中ペアの位置と向き。
- `anim` … 再生中の1手のアニメーション。`firedPops` … そのうち何連鎖目まで「消えた瞬間の処理」を済ませたか。
- `startAt` … ゲーム開始時刻。
- `busyUntil` … この時刻までは演出中で操作できない。
- `endAt` … ゲームが終わる（最後の連鎖が終わる）時刻。まだなら `null`。`endHandled` … 終了処理を済ませたか。
- `shownScore` … 画面に出しているスコア（カウントアップ演出のため、本当の値に向かって少しずつ増える）。
- `revealedScore` … 演出上、もう明かしてよいスコア。ゲームの内部では置いた瞬間に連鎖の点数まで確定しているが、画面では連鎖が消えるたびに足していきたいので、別に持っている。
- `revealedMaxChain` … 同じ考え方で、表示用の最大連鎖。
- `penaltyMs` … 1手戻したペナルティの合計。
- `cancelHint` … 「離すとキャンセル」表示中か。
- `rankTarget` … ランキング画面で選んでいる目標点。

**L86–87**

```ts
 86 | const renderer = new Renderer(canvas);
 87 | 
```

描画担当を作る。

## ゲーム操作

**L88–92**

```ts
 88 | // ---------- ゲーム操作 ----------
 89 | function canControl(): boolean {
 90 |   return mode === 'playing' && !!game && !game.finished && performance.now() >= busyUntil;
 91 | }
 92 | 
```

`canControl()` … 操作を受け付けてよいか。プレイ中で、ゲームがあって、終わっていなくて、演出が終わっている。`!!game` は「game が null でなければ true」にする書き方。

## ゲーム開始 startGame

**L93–116**

```ts
 93 | function startGame(seed: number): void {
 94 |   sound.unlock();
 95 |   game = new Game(seed, target);
 96 |   cursor = { x: 2, rot: 0 };
 97 |   anim = null;
 98 |   firedPops = 0;
 99 |   busyUntil = 0;
100 |   endAt = null;
101 |   endHandled = false;
102 |   shownScore = 0;
103 |   revealedScore = 0;
104 |   revealedMaxChain = 0;
105 |   penaltyMs = 0;
106 |   cancelHint = false;
107 |   ui.penalty.hidden = true;
108 |   ui.score.style.minWidth = `${fmt(target).length}ch`;
109 |   renderer.clearEffects();
110 |   mode = 'playing';
111 |   showOverlay(null);
112 |   ui.seed.textContent = String(seed);
113 |   ui.target.textContent = fmt(target);
114 |   startAt = performance.now();
115 | }
116 | 
```

- L94: 音を使えるようにする（ボタンやキーを押した直後なのでブラウザが許可してくれる）。
- L95: 新しいゲームを作る。
- L96–107: 状態をすべて初期化。
- L108: スコアの表示幅を、目標点の桁数ぶん確保する（`ch` は数字1文字ぶんの幅）。点数が増えて桁が増えても横にずれないようにするため。
- L109–113: エフェクトを消し、プレイ中にして、画面の上に重なっている画面を全部閉じ、シードと目標点を表示。
- L114: 最後に開始時刻を記録。準備の処理時間がタイムに入らないよう、一番最後に取る。

**L117–123**

```ts
117 | function canUndo(): boolean {
118 |   if (!game || !game.canUndo() || performance.now() < busyUntil) return false;
119 |   if (mode === 'playing') return true;
120 |   // 窒息した直後（結果画面）からも戻せる
121 |   return mode === 'result' && game.finished === 'dead';
122 | }
123 | 
```

`canUndo()` … 今1手戻せるか。演出中は不可。プレイ中なら可、結果画面なら窒息したときだけ可。

## 1手戻す undo

**L124–150**

```ts
124 | function undo(): void {
125 |   if (!game || !canUndo()) return;
126 |   const now = performance.now();
127 |   const prev = game.undo();
128 |   if (!prev) return;
129 |   penaltyMs += CONFIG.UNDO_PENALTY_MS;
130 |   cursor = { x: clampPlacement(prev.x, prev.rot), rot: prev.rot };
131 |   anim = null;
132 |   endAt = null;
133 |   endHandled = false;
134 |   revealedScore = game.score;
135 |   shownScore = game.score;
136 |   revealedMaxChain = game.maxChain;
137 |   renderer.clearEffects();
138 |   renderer.banner(`+${CONFIG.UNDO_PENALTY_MS / 1000}秒`, now, 600);
139 |   ui.penalty.hidden = false;
140 |   ui.penalty.textContent = `ペナルティ +${formatTime(penaltyMs)}`;
141 |   ui.penalty.classList.remove('flash');
142 |   void ui.penalty.offsetWidth;
143 |   ui.penalty.classList.add('flash');
144 |   sound.undo();
145 |   if (mode === 'result') {
146 |     mode = 'playing';
147 |     showOverlay(null);
148 |   }
149 | }
150 | 
```

- L127: ゲームに1手戻してもらう。置いていた位置と向きが返ってくる。
- L129: ペナルティを加算。タイム表示は「経過時間 + penaltyMs」なので、これで +5秒になる。
- L130: カーソルを取り消した手の位置へ。置き直しやすくするため。
- L131–136: アニメーションと終了状態を解除し、表示用のスコアなどをゲームの値に合わせる。
- L137–138: エフェクトを消して、中央に「+5秒」を出す。
- L139–143: ペナルティ表示を更新し、点滅アニメーションをかけ直す。CSS アニメーションは同じクラスを付け直しても再生されないので、一度外し、`offsetWidth` を読んでブラウザに「外した状態」を確定させてから（**リフロー**を起こす小技）付け直している。
- L145–148: 結果画面（窒息）から戻した場合は、プレイ中に戻して結果画面を閉じる。

**L151–158**

```ts
151 | function chosenSeed(): number {
152 |   if (seedMode === 'fixed') {
153 |     const v = Math.floor(Number(ui.seedInput.value));
154 |     if (v >= 1 && v <= CONFIG.SEED_COUNT) return v;
155 |   }
156 |   return randomSeed();
157 | }
158 | 
```

`chosenSeed()` … メニューの設定からシードを決める。番号指定で、入力が 1〜65536 の範囲ならその番号。それ以外（ランダム、または入力が空・範囲外）はランダム。

## 1手置く placeAt

**L159–164**

```ts
159 | function placeAt(x: number, rot: Rotation): void {
160 |   if (!game || !canControl()) return;
161 |   const now = performance.now();
162 |   const before: Field = game.field.clone();
163 |   const turn = game.place(x, rot);
164 | 
```

- L160: 操作できなければ何もしない。
- L162: 置く前の盤面を複製しておく（アニメーションで使う）。
- L163: ゲームに置いてもらう。この1行で連鎖の計算まで全部終わる。

**L165–173**

```ts
165 |   // アニメーション用に各段階の盤面を作る
166 |   const f = before.clone();
167 |   f.place(turn.pair, x, rot);
168 |   const frames = [f.clone()];
169 |   for (const step of turn.chain.steps) {
170 |     f.removeAndFall(step.cleared);
171 |     frames.push(f.clone());
172 |   }
173 |   anim = { turn, before, frames, start: now };
```

アニメーション用に、各段階の盤面を作り直す。
- 置く前の盤面の複製に同じように置き（`frames[0]`）、各連鎖の消去を順に再現して、そのたびに複製を記録する。
- ゲーム本体は最後の盤面しか持っていないので、途中の盤面はこうして作る。
- L173: アニメーションの情報をまとめる。

**L174–183**

```ts
174 |   firedPops = 0;
175 |   busyUntil = now + turn.timeline.total;
176 |   if (turn.cleared || turn.dead) endAt = busyUntil;
177 |   sound.place();
178 | 
179 |   const nextRot = options.spawnRot === 'keep' ? rot : 0;
180 |   const nextX = options.spawnCol === 'keep' ? x : 2;
181 |   cursor = { x: clampPlacement(nextX, nextRot), rot: nextRot };
182 | }
183 | 
```

- L175: 演出が終わる時刻まで操作を止める。
- L176: この手でクリアか窒息したなら、終了時刻は演出が終わる瞬間。**タイムは最後の連鎖が終わった瞬間で確定**、という仕様はここで決まる。
- L179–181: 次のペアの開始位置。向きと列はオプションで別々に決める。向きは「上に戻す」なら 0、「引き継ぐ」なら今置いた向き。列は「戻す」なら3列目（`2`）、「引き継ぐ」なら今置いた列。最後に `clampPlacement` で、横向きのときに盤面からはみ出さない列に直す。


## 入力に渡す操作の一覧 handlers

**L184–197**

```ts
184 | const handlers: ControlHandlers = {
185 |   canControl,
186 |   move(dx) {
187 |     const min = cursor.rot === 3 ? 1 : 0;
188 |     const max = cursor.rot === 1 ? 4 : 5;
189 |     const nx = cursor.x + dx;
190 |     if (nx < min || nx > max) return false;
191 |     cursor = { ...cursor, x: nx };
192 |     sound.move();
193 |     return true;
194 |   },
195 |   moveToWall(dx) {
196 |     while (handlers.move(dx));
197 |   },
```

`controls.ts` の `ControlHandlers` の形どおりに、実際の処理を書いたオブジェクト。`canControl,` は `canControl: canControl` の省略形。
- `move(dx)` … カーソルを左右に動かす。向きによって動ける範囲が違う（子が左なら1列目より左には行けない、子が右なら5列目まで）。動けたら移動音を鳴らして true。
- `moveToWall(dx)` … 動けなくなるまで `move` をくり返す。`while (条件);` は中身のない while で、条件の関数を呼ぶこと自体が処理になっている。

**L198–212**

```ts
198 |   rotate(dir) {
199 |     const rot = ((cursor.rot + dir + 4) % 4) as Rotation;
200 |     cursor = { x: clampPlacement(cursor.x, rot), rot };
201 |     sound.rotate();
202 |   },
203 |   setRotation(rot) {
204 |     cursor = { x: clampPlacement(cursor.x, rot), rot };
205 |   },
206 |   place() {
207 |     placeAt(cursor.x, cursor.rot);
208 |   },
209 |   placeAt(col) {
210 |     cursor = { ...cursor, x: col };
211 |     placeAt(col, cursor.rot);
212 |   },
```

- `rotate(dir)` … 向きを回す。`+ 4` してから `% 4` するのは、左回転で -1 になったときに `3` に戻すため（`-1 % 4` は JavaScript では `-1` になってしまう）。回した後に壁からはみ出すなら `clampPlacement` で内側にずらす（壁蹴り）。
- `setRotation(rot)` … 向きを直接指定（直接指定方式）。
- `place()` … 今のカーソル位置に置く。
- `placeAt(col)` … 指定した列に置く（直接指定方式の HJKL;'）。

**L213–227**

```ts
213 |   preview(col, rot, outside) {
214 |     cursor = { x: col, rot };
215 |     cancelHint = outside;
216 |   },
217 |   cancelled() {
218 |     cancelHint = false;
219 |     sound.cancel();
220 |   },
221 |   pointerPlace(col, rot) {
222 |     placeAt(col, rot);
223 |   },
224 |   cursor() {
225 |     return { col: cursor.x, rot: cursor.rot };
226 |   },
227 |   undo,
```

- `preview` … タッチ中、カーソルを指の位置と向きに合わせ、キャンセル表示のオンオフを覚える。
- `cancelled` … キャンセル音を鳴らす。
- `pointerPlace` … タッチで置く。
- `cursor` … 今のカーソルの列と向きを返す。両手モードが、指を置いたときの起点にする。
- `undo,` … 上で定義した `undo` 関数をそのまま渡す。


**L228–249**

```ts
228 |   retry() {
229 |     if (mode === 'menu' || !game) return;
230 |     startGame(game.seed);
231 |   },
232 |   newSeed() {
233 |     if (mode === 'menu') return;
234 |     startGame(randomSeed());
235 |   },
236 |   menu() {
237 |     // オプション・ランキングはメニューから開くので、閉じてメニューに戻る
238 |     if (!ui.options.hidden || !ui.ranking.hidden) {
239 |       showOverlay('menu');
240 |       return;
241 |     }
242 |     goMenu();
243 |   },
244 |   start() {
245 |     if (mode === 'menu' && ui.options.hidden && ui.ranking.hidden) startGame(chosenSeed());
246 |     else if (mode === 'result') startGame(game ? game.seed : chosenSeed());
247 |   },
248 | };
249 | 
```

- `retry` … 同じシードで最初から。メニュー中は何もしない。
- `newSeed` … ランダムな新しいシードで最初から。
- `menu`（Esc）… オプションやランキングを開いていればメニューに戻るだけ。そうでなければ（プレイ中・結果画面）メニューへ。
- `start`（Enter / Space）… メニュー画面ならゲーム開始。結果画面なら同じシードでもう一度。

**L250–260**

```ts
250 | const keyboard = new Keyboard(handlers);
251 | const pointer = new Pointer(
252 |   canvas,
253 |   (x, y) => renderer.columnAt(x, y),
254 |   (x, y) => renderer.isOutside(x, y),
255 |   handlers,
256 | );
257 | const twoHand = new TwoHand(canvas, handlers);
258 | const pad = new ButtonPad($('pad'), handlers);
259 | const swipe = new SwipeControl($('app'), $('rot-left'), $('rot-right'), handlers);
260 | 
```

キーボードとタッチの入力を作る。タッチには、列を求める関数と盤面外を判定する関数を renderer から渡す（`(x, y) => renderer.columnAt(x, y)` のように包んで渡す）。
タッチは片手モード（`Pointer`）・両手モード（`TwoHand`）・ボタン方式（`ButtonPad`）・スワイプ方式（`SwipeControl`）の4つを作っておき、オプションで選んだものだけを有効にする（下の `applyOptions`）。
- ボタン方式は盤面の下の `#pad` にボタンを並べる。
- スワイプ方式は、画面全体（`#app`）の右半分で指の動きを見る。回転は `#rot-left` / `#rot-right` のボタン。

**L261–269**

```ts
261 | function goMenu(): void {
262 |   mode = 'menu';
263 |   game = null;
264 |   anim = null;
265 |   renderer.clearEffects();
266 |   showOverlay('menu');
267 |   applyUpdateIfIdle();
268 | }
269 | 
```

`goMenu()` … メニューに戻る。ゲームを捨てて、エフェクトも消す。
新しい版が届いていれば、ここで切り替える（下の「オフライン対応」の `applyUpdateIfIdle`）。


## 毎フレーム: 演出のきっかけ processAnimation

**L270–283**

```ts
270 | // ---------- 1フレームごとの処理 ----------
271 | function processAnimation(now: number): void {
272 |   if (!anim || !game) return;
273 |   const e = now - anim.start;
274 |   const steps = anim.turn.chain.steps;
275 |   const tl = anim.turn.timeline;
276 |   while (firedPops < steps.length && e >= tl.steps[firedPops].popStart) {
277 |     const step = steps[firedPops];
278 |     renderer.onPop(step, now);
279 |     sound.pop(step.chain);
280 |     revealedScore += step.score;
281 |     revealedMaxChain = Math.max(revealedMaxChain, step.chain);
282 |     firedPops++;
283 |   }
```

アニメーションの経過時間を見て、「1連鎖が消える瞬間」を過ぎていたら、その瞬間の処理を1回だけ行う。
- L276: まだ処理していない連鎖のうち、消え始めの時刻を過ぎたものを順に処理する。1フレームの間に2つ過ぎていても取りこぼさないよう `while` にしている。
- L278–282: 破片などのエフェクト、キィン音、スコアの加算（表示用）、最大連鎖の更新、処理済みの数を1つ進める。

**L284–293**

```ts
284 |   if (e >= tl.total) {
285 |     if (anim.turn.chain.allClear) {
286 |       renderer.banner('ALL CLEAR', now);
287 |       sound.allClear();
288 |     }
289 |     revealedScore = game.score;
290 |     anim = null;
291 |   }
292 | }
293 | 
```

演出が全部終わったら:
- 全消しなら「ALL CLEAR」の表示と音。
- 表示用スコアを本当の値に合わせて（念のため）、アニメーションを終える。

## 毎フレーム: 終了の処理 processEnd

**L294–310**

```ts
294 | function processEnd(now: number): void {
295 |   if (!game || endAt === null || endHandled || now < endAt) return;
296 |   endHandled = true;
297 |   const elapsed = endAt - startAt + penaltyMs;
298 |   if (game.finished === 'cleared') {
299 |     sound.clear();
300 |     renderer.banner('CLEAR!', now, 1100);
301 |     const rec: RunRecord = {
302 |       timeMs: Math.round(elapsed),
303 |       seed: game.seed,
304 |       maxChain: game.maxChain,
305 |       moves: game.moves,
306 |       undos: game.undos,
307 |       date: new Date().toISOString(),
308 |       controlScheme: options.controlScheme,
309 |     };
310 |     const res = submitRecord(target, rec);
```

終了時刻を過ぎたら一度だけ実行する。
- L295: ゲームがない、終わる予定がない、処理済み、まだ時刻前、のどれかなら何もしない。
- L297: **最終タイム** ＝ 終了時刻 − 開始時刻 ＋ ペナルティ。
- L299–300: クリアの音と「CLEAR!」表示。
- L301–310: ランキングに登録する記録を作って保存。

**L311–326**

```ts
311 |     const g = game;
312 |     window.setTimeout(() => {
313 |       if (game !== g || !g.finished) return;
314 |       showResult('cleared', elapsed, res.rank, res.prevBest?.timeMs, res.prevSeedBest?.timeMs);
315 |     }, 750);
316 |   } else {
317 |     sound.dead();
318 |     renderer.banner('窒息…', now, 1100);
319 |     const g = game;
320 |     window.setTimeout(() => {
321 |       if (game !== g || !g.finished) return;
322 |       showResult('dead', elapsed, null);
323 |     }, 750);
324 |   }
325 | }
326 | 
```

- L311–315: 0.75秒後に結果画面を出す（「CLEAR!」の演出を見せるため）。`setTimeout(関数, ミリ秒)` で、指定時間後に関数を呼ぶ。
  - L313: その0.75秒の間にリトライなどで別のゲームになっていたり、1手戻して終了状態が解除されていたりしたら、結果画面は出さない。`g` に今のゲームを控えておき、比べている。
- L316–324: 窒息した場合。記録は残さず、結果画面だけ出す。

## 毎フレーム: 画面上部の表示 updateHud

**L327–337**

```ts
327 | function updateHud(now: number, dt: number): void {
328 |   const elapsed = mode === 'menu' ? 0 : (endAt !== null && now >= endAt ? endAt : now) - startAt + penaltyMs;
329 |   ui.time.textContent = formatTime(game ? elapsed : 0);
330 |   const real = revealedScore;
331 |   shownScore += (real - shownScore) * Math.min(1, dt / 70);
332 |   if (Math.abs(real - shownScore) < 1) shownScore = real;
333 |   ui.score.textContent = fmt(Math.round(shownScore));
334 |   ui.bar.style.width = `${Math.min(100, (shownScore / target) * 100)}%`;
335 |   ui.maxchain.textContent = `${revealedMaxChain}連鎖`;
336 |   ui.moves.textContent = String(game?.moves ?? 0);
337 | 
```

- L328: 表示するタイム。終了時刻を過ぎていれば終了時刻で止め、そうでなければ現在時刻まで。どちらもペナルティを足す。
- L331: 表示スコアを、本当の値との差の一部ずつ近づける（カウントアップ演出）。`dt / 70` で、フレームの間隔に関係なく約70msで追いつく。
- L332: 差が1未満になったらぴったり合わせる。
- L334: 目標点に対する進み具合のバーの長さ（最大100%）。

**L338–351**

```ts
338 |   // 1手戻すボタン（ネクスト列の下に置く）
339 |   const inPlay = mode === 'playing' && !!game;
340 |   ui.undo.hidden = !inPlay;
341 |   if (inPlay) {
342 |     ui.undo.disabled = !canUndo();
343 |     const slot = renderer.sideSlot();
344 |     const h = ui.undo.offsetHeight;
345 |     ui.undo.style.left = `${slot.left}px`;
346 |     ui.undo.style.top = `${slot.bottom - h}px`;
347 |     ui.undo.style.width = `${slot.width}px`;
348 |   }
349 |   ui.resultUndo.hidden = !(mode === 'result' && game?.finished === 'dead' && game.canUndo());
350 | }
351 | 
```

「1手戻す」ボタンの表示。
- L339–340: プレイ中だけ表示。
- L342: 戻せないとき（演出中など）は押せない状態に。
- L343–347: canvas の上に重ねたボタンを、ネクスト列の下端に合わせて置く。canvas の大きさは画面によって変わるので、毎フレーム renderer に位置を聞いて合わせている。
- L349: 結果画面の「1手戻して続ける」ボタンは、窒息して戻せるときだけ表示。

## メインループ frame

**L352–376**

```ts
352 | let last = performance.now();
353 | function frame(now: number): void {
354 |   const dt = Math.min(50, now - last);
355 |   last = now;
356 |   keyboard.update(now);
357 |   processAnimation(now);
358 |   processEnd(now);
359 |   updateHud(now, dt);
360 |   renderer.render(
361 |     {
362 |       field: game ? game.field : emptyField,
363 |       anim,
364 |       current: game && !game.finished ? game.current() : null,
365 |       cursor,
366 |       nexts: game ? game.nexts() : [],
367 |       ghost: !!game && !game.finished,
368 |       cancelHint,
369 |     },
370 |     now,
371 |     dt,
372 |   );
373 |   if (pad.enabled) pad.update(game && !game.finished ? game.current() : null, canControl());
374 |   requestAnimationFrame(frame);
375 | }
376 | 
```

1フレームごとに呼ばれる関数。
- L354: 前のフレームからの経過時間。タブを裏に回していた後などに大きな値になると破片が吹っ飛ぶので、最大50msに抑える。
- L356–359: 長押しの移動 → 演出のきっかけ → 終了の処理 → 上部の表示、の順に更新。
- L360–372: 描画担当に「今描くもの」を渡して描いてもらう。メニュー中は飾りの盤面 `emptyField` を描く。
- L373: ボタン方式のときは、ボタンに描くペアの色と、押せるかどうかを更新する。
- L374: `requestAnimationFrame(frame)` … 「次に画面を描き替えるタイミングで、もう一度 frame を呼んで」とブラウザに頼む。これで画面のリフレッシュレート（多くは60回/秒）に合わせてループし続ける。

**L377–392**

```ts
377 | // メニュー中に盤面に飾りとして並べる宝石
378 | const emptyField = Field.fromRows([
379 |   '......',
380 |   '......',
381 |   '......',
382 |   '......',
383 |   '......',
384 |   '......',
385 |   '......',
386 |   '3.....',
387 |   '20...1',
388 |   '201.31',
389 |   '120331',
390 |   '112002',
391 | ]);
392 | 
```

メニュー画面の背景に置く飾りの盤面。`Field.fromRows` に画面の見た目どおりの文字列で書いている。
`const` は宣言より前で使うとエラーになるが、`frame()` が実際に呼ばれるのはファイルの最後（L595）より後なので問題ない。

## 画面の切り替え showOverlay

**L393–402**

```ts
393 | // ---------- オーバーレイ ----------
394 | type OverlayName = 'menu' | 'options' | 'ranking' | 'result';
395 | function showOverlay(name: OverlayName | null): void {
396 |   ui.menu.hidden = name !== 'menu';
397 |   ui.options.hidden = name !== 'options';
398 |   ui.ranking.hidden = name !== 'ranking';
399 |   ui.result.hidden = name !== 'result';
400 |   if (name === 'menu') $('start').focus();
401 | }
402 | 
```

メニュー・オプション・ランキング・結果のうち、指定したものだけを表示し、残りを隠す。`null` なら全部隠す（プレイ画面だけになる）。
HTML 要素の `hidden` を true にすると非表示になる。メニューを開いたときは、Enter ですぐ始められるようスタートボタンにフォーカスを当てる。

## 結果画面 showResult

**L403–411**

```ts
403 | function showResult(kind: 'cleared' | 'dead', elapsed: number, rank: number | null, prevBest?: number, prevSeedBest?: number): void {
404 |   if (!game) return;
405 |   mode = 'result';
406 |   const kindEl = $('result-kind');
407 |   kindEl.textContent = kind === 'cleared' ? (rank === 1 ? 'NEW RECORD' : 'CLEAR') : '窒息';
408 |   kindEl.classList.toggle('dead', kind === 'dead');
409 |   $('result-time').textContent = formatTime(elapsed);
410 |   const delta = $('result-delta');
411 |   delta.className = 'result-delta';
```

- 引数: 種類（クリア／窒息）、タイム、順位、これまでのベスト、このシードでのベスト。最後の2つは `?` 付きで省略可能。
- L407: 見出し。1位なら「NEW RECORD」。
- L408: `classList.toggle('dead', 条件)` … 条件が真ならクラスを付け、偽なら外す。窒息なら赤い見出しにする。
- L411: 差分表示のクラスをいったんリセット。

**L412–431**

```ts
412 |   if (kind === 'cleared') {
413 |     const parts: string[] = [];
414 |     if (prevBest !== undefined) {
415 |       const d = elapsed - prevBest;
416 |       parts.push(`ベスト ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
417 |       delta.classList.add(d <= 0 ? 'better' : 'worse');
418 |     } else {
419 |       parts.push('初記録');
420 |       delta.classList.add('better');
421 |     }
422 |     if (prevSeedBest !== undefined) {
423 |       const d = elapsed - prevSeedBest;
424 |       parts.push(`このシード ${d <= 0 ? '−' : '+'}${formatTime(Math.abs(d))}`);
425 |     }
426 |     if (rank) parts.push(`${rank}位`);
427 |     delta.textContent = parts.join('　');
428 |   } else {
429 |     delta.textContent = game.canUndo() ? `1手戻すと +${CONFIG.UNDO_PENALTY_MS / 1000}秒で続行できます` : '記録なし';
430 |     delta.classList.add('worse');
431 |   }
```

- クリアの場合: ベストとの差を「ベスト −0:01.23」の形で作る。速ければ（差が0以下）緑、遅ければ赤。初めての記録なら「初記録」。シード別ベストとの差、順位も並べて、全角スペースでつなぐ。
- 窒息の場合: 1手戻せるなら「1手戻すと +5秒で続行できます」と案内する。

**L432–441**

```ts
432 |   $('result-target').textContent = fmt(target);
433 |   $('result-score').textContent = fmt(game.score);
434 |   $('result-seed').textContent = String(game.seed);
435 |   $('result-chain').textContent = `${game.maxChain}連鎖`;
436 |   $('result-moves').textContent = String(game.moves);
437 |   $('result-undos').textContent = String(game.undos);
438 |   showOverlay('result');
439 |   $('retry').focus();
440 | }
441 | 
```

目標点・スコア・シード・最大連鎖・手数・戻した回数を表示して、結果画面を開く。Enter ですぐリトライできるようリトライボタンにフォーカス。

## メニューの組み立て

**L442–459**

```ts
442 | // ---------- メニューの組み立て ----------
443 | function renderTargets(): void {
444 |   ui.targets.replaceChildren(
445 |     ...CONFIG.TARGETS.map((t) => {
446 |       const b = document.createElement('button');
447 |       b.type = 'button';
448 |       b.className = 'seg-btn';
449 |       b.textContent = targetLabel(t);
450 |       b.setAttribute('aria-pressed', String(t === target));
451 |       b.addEventListener('click', () => {
452 |         target = t;
453 |         renderTargets();
454 |       });
455 |       return b;
456 |     }),
457 |   );
458 | }
459 | 
```

`renderTargets()` … 目標点のボタンを作り直す。
- `replaceChildren(...)` … 中身を丸ごと入れ替える。`...配列` で配列の要素を引数として並べて渡す。
- 各目標点についてボタンを作り（`document.createElement('button')`）、選ばれているものには `aria-pressed="true"` を付ける。CSS はこの属性を見て金色の「選択中」の見た目にする。`aria-pressed` は読み上げソフトにも「押されている」と伝わる。
- クリックされたら、その目標点を選んで作り直す。

**L460–467**

```ts
460 | function setSeedMode(m: 'random' | 'fixed'): void {
461 |   seedMode = m;
462 |   ui.seedRandom.setAttribute('aria-pressed', String(m === 'random'));
463 |   ui.seedFixed.setAttribute('aria-pressed', String(m === 'fixed'));
464 |   ui.seedInput.disabled = m === 'random';
465 |   if (m === 'fixed') ui.seedInput.focus();
466 | }
467 | 
```

`setSeedMode(m)` … シードの選び方を切り替える。ランダムなら番号の入力欄を無効にし、番号指定なら入力欄にカーソルを移す。

**L468–486**

```ts
468 | function renderHowto(): void {
469 |   const arrow =
470 |     '<b>キーボード</b>　<kbd>←</kbd><kbd>→</kbd> 移動　<kbd>Z</kbd><kbd>X</kbd> 回転　<kbd>↓</kbd>/<kbd>↑</kbd> 設置';
471 |   const direct =
472 |     '<b>キーボード</b>　<kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 子ぷよの向き　<kbd>H</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd><kbd>;</kbd><kbd>\'</kbd> その列に設置';
473 |   const touch = {
474 |     single:
475 |       '<b>タッチ</b>　列をタップで縦置き、フリックで子ぷよの向き。盤面の外まで引っぱるか2本目の指でタップすると取り消し（マウスは右クリック）',
476 |     twohand:
477 |       '<b>タッチ（両手）</b>　左半分を横にスワイプで列、右半分をフリックで子ぷよの向き。右を離すと設置、左を先に離すと取り消し（左は押したままでよい）',
478 |     buttons: '<b>タッチ（ボタン）</b>　盤面の下のボタンで置き方を選び、離すと設置。ボタンの外までずらして離すと取り消し',
479 |     swipe: '<b>タッチ（スワイプ）</b>　画面の右半分で指を左右に動かして列、下にスワイプで設置。回転は左下の「左回転」「右回転」ボタン',
480 |   }[options.touchScheme];
481 |   const common = `${touch}<br><kbd>Q</kbd> 1手戻す(+5秒)　<kbd>R</kbd> リトライ　<kbd>N</kbd> 新しいシード　<kbd>Esc</kbd> メニュー`;
482 |   const key = options.controlScheme === 'arrow' ? arrow : direct;
483 |   ui.howto.innerHTML = `${key}<br>${common}`;
484 |   ui.keyhelp.innerHTML = `${key.replace('<b>キーボード</b>　', '')}<br><kbd>Q</kbd>/<kbd>BS</kbd> 1手戻す(+5秒)<br><kbd>R</kbd> リトライ　<kbd>N</kbd> 新シード<br><kbd>Esc</kbd> メニュー`;
485 | }
486 | 
```

`renderHowto()` … 遊び方の説明文を、今の操作方式に合わせて作る。メニュー画面用（`howto`）と、PCのプレイ画面右側用（`keyhelp`）の2か所。`<kbd>` はキーボードのキーを表す HTML の要素で、CSS でキーっぽい見た目にしている。
- L473–480: タッチの説明は、片手・両手・ボタン・スワイプの4方式から選ぶ。`{ single: …, twohand: …, … }[options.touchScheme]` は、オブジェクトを作ってすぐに今の方式の名前で取り出す書き方。

## オプションの反映 applyOptions

**L487–526**

```ts
487 | function applyOptions(): void {
488 |   keyboard.scheme = options.controlScheme;
489 |   pointer.threshold = options.flickThreshold;
490 |   pointer.enabled = options.touchScheme === 'single';
491 |   twoHand.enabled = options.touchScheme === 'twohand';
492 |   twoHand.threshold = options.flickThreshold;
493 |   twoHand.columnStep = options.columnStep;
494 |   pad.enabled = options.touchScheme === 'buttons';
495 |   $('pad').hidden = !pad.enabled;
496 |   swipe.enabled = options.touchScheme === 'swipe';
497 |   swipe.columnStep = options.columnStep;
498 |   $('swipebar').hidden = !swipe.enabled;
499 |   document.body.classList.toggle('swipe-mode', swipe.enabled);
500 |   sound.setVolume(options.sfxVolume);
501 |   for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
502 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.controlScheme));
503 |   }
504 |   for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
505 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnCol));
506 |   }
507 |   for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
508 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.spawnRot));
509 |   }
510 |   for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
511 |     b.setAttribute('aria-pressed', String(b.dataset.value === options.touchScheme));
512 |   }
513 |   const step = $<HTMLInputElement>('opt-step');
514 |   step.value = String(options.columnStep);
515 |   $('opt-step-out').textContent = `${options.columnStep}px`;
516 |   $('opt-step-group').hidden = options.touchScheme !== 'twohand' && options.touchScheme !== 'swipe';
517 |   const flick = $<HTMLInputElement>('opt-flick');
518 |   flick.value = String(options.flickThreshold);
519 |   $('opt-flick-out').textContent = `${options.flickThreshold}px`;
520 |   const vol = $<HTMLInputElement>('opt-volume');
521 |   vol.value = String(options.sfxVolume);
522 |   $('opt-volume-out').textContent = `${Math.round(options.sfxVolume * 100)}%`;
523 |   renderHowto();
524 |   saveOptions(options);
525 | }
526 | 
```

オプションが変わるたびに呼ぶ。
- L488–500: 入力・音に設定を反映。タッチは片手（`pointer`）・両手（`twoHand`）・ボタン（`pad`）・スワイプ（`swipe`）のどれか1つだけを `enabled` にする。ボタン方式のときはボタン（`#pad`）を、スワイプ方式のときは回転ボタンの帯（`#swipebar`）を表示する。スワイプ方式のときは `body` に `swipe-mode` クラスを付ける（CSS で、上部の表示の上でスワイプしてもページが動かないようにする）。
- L501–512: 操作方式・次のペアの列・子ぷよの向き・タッチ操作のボタンの選択状態を更新。`querySelectorAll('.seg-btn')` でその中のボタンを全部取り、`data-value` 属性（HTML の `data-value="arrow"`。JavaScript からは `dataset.value`）と比べる。
- L513–522: スライダーの位置と、横の数値表示を更新。「1列動かす距離」のスライダーは両手モードとスワイプ方式のときだけ表示する（`hidden`）。
- L523–524: 説明文を作り直して、設定を保存。

## ランキング画面 renderRanking

**L527–543**

```ts
527 | function renderRanking(): void {
528 |   ui.rankTabs.replaceChildren(
529 |     ...CONFIG.TARGETS.map((t) => {
530 |       const b = document.createElement('button');
531 |       b.type = 'button';
532 |       b.className = 'seg-btn';
533 |       b.textContent = targetLabel(t);
534 |       b.setAttribute('aria-pressed', String(t === rankTarget));
535 |       b.addEventListener('click', () => {
536 |         rankTarget = t;
537 |         renderRanking();
538 |       });
539 |       return b;
540 |     }),
541 |   );
542 |   ui.rankNote.hidden = configSignature() === 'default';
543 |   const list = getRanking(rankTarget);
```

- L528–541: 目標点のタブを作る（目標点ボタンと同じ作り方）。
- L542: 設定定数を変えているなら「別枠の記録です」という注意を出す。
- L543: その目標点の記録を読み込む。

**L544–571**

```ts
544 |   if (list.length === 0) {
545 |     ui.rankBody.innerHTML = '<tr><td class="empty" colspan="7">まだ記録がありません。最初の1本を走ろう。</td></tr>';
546 |     return;
547 |   }
548 |   ui.rankBody.replaceChildren(
549 |     ...list.map((r, i) => {
550 |       const tr = document.createElement('tr');
551 |       if (i === 0) tr.className = 'top';
552 |       const d = new Date(r.date);
553 |       const cells = [
554 |         String(i + 1),
555 |         formatTime(r.timeMs),
556 |         String(r.seed),
557 |         `${r.maxChain}`,
558 |         String(r.moves),
559 |         String(r.undos ?? 0),
560 |         `${d.getMonth() + 1}/${d.getDate()}`,
561 |       ];
562 |       for (const c of cells) {
563 |         const td = document.createElement('td');
564 |         td.textContent = c;
565 |         tr.append(td);
566 |       }
567 |       return tr;
568 |     }),
569 |   );
570 | }
571 | 
```

- L544–547: 記録がなければ「まだ記録がありません」の行だけ出す。`innerHTML` は HTML の文字列で中身を書き換える。
- L548–569: 記録1件ごとに表の行（`tr`）を作る。1位の行には `top` クラスを付けて金色にする。
- L552: 保存していた日時の文字列から日付を作る。
- L553–561: 各列の文字。`r.undos ?? 0` は、1手戻す機能を入れる前の記録（`undos` がない）なら0と表示。`getMonth()` は0始まり（1月が0）なので1を足す。
- L562–566: セル（`td`）を作って行に追加。`textContent` で入れると、文字列が HTML として解釈されないので安全。

## ボタンなどのイベント

**L572–589**

```ts
572 | // ---------- イベント ----------
573 | ui.seedRandom.addEventListener('click', () => setSeedMode('random'));
574 | ui.seedFixed.addEventListener('click', () => setSeedMode('fixed'));
575 | $('start').addEventListener('click', () => startGame(chosenSeed()));
576 | $('open-options').addEventListener('click', () => showOverlay('options'));
577 | $('close-options').addEventListener('click', () => showOverlay('menu'));
578 | $('open-ranking').addEventListener('click', () => {
579 |   rankTarget = target;
580 |   renderRanking();
581 |   showOverlay('ranking');
582 | });
583 | $('close-ranking').addEventListener('click', () => showOverlay('menu'));
584 | $('retry').addEventListener('click', () => handlers.retry());
585 | $('new-seed').addEventListener('click', () => handlers.newSeed());
586 | $('to-menu').addEventListener('click', goMenu);
587 | ui.undo.addEventListener('click', undo);
588 | ui.resultUndo.addEventListener('click', undo);
589 | 
```

各ボタンが押されたときの処理を登録する。`addEventListener('click', 関数)`。

**L590–607**

```ts
590 | for (const b of $('opt-scheme').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
591 |   b.addEventListener('click', () => {
592 |     options = { ...options, controlScheme: b.dataset.value as Options['controlScheme'] };
593 |     applyOptions();
594 |   });
595 | }
596 | for (const b of $('opt-spawn-col').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
597 |   b.addEventListener('click', () => {
598 |     options = { ...options, spawnCol: b.dataset.value as Options['spawnCol'] };
599 |     applyOptions();
600 |   });
601 | }
602 | for (const b of $('opt-spawn-rot').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
603 |   b.addEventListener('click', () => {
604 |     options = { ...options, spawnRot: b.dataset.value as Options['spawnRot'] };
605 |     applyOptions();
606 |   });
607 | }
```

オプションの操作方式・次のペアの列・子ぷよの向きのボタン。押されたら、そのボタンの値で設定を更新して反映する。


**L608–617**

```ts
608 | for (const b of $('opt-touch').querySelectorAll<HTMLButtonElement>('.seg-btn')) {
609 |   b.addEventListener('click', () => {
610 |     options = { ...options, touchScheme: b.dataset.value as Options['touchScheme'] };
611 |     applyOptions();
612 |   });
613 | }
614 | $<HTMLInputElement>('opt-step').addEventListener('input', (e) => {
615 |   options = { ...options, columnStep: Number((e.target as HTMLInputElement).value) };
616 |   applyOptions();
617 | });
```

タッチ操作（片手／両手）のボタンと、両手モードで1列動かす距離のスライダー。作り方は上と同じ。

**L618–627**

```ts
618 | $<HTMLInputElement>('opt-flick').addEventListener('input', (e) => {
619 |   options = { ...options, flickThreshold: Number((e.target as HTMLInputElement).value) };
620 |   applyOptions();
621 | });
622 | $<HTMLInputElement>('opt-volume').addEventListener('input', (e) => {
623 |   options = { ...options, sfxVolume: Number((e.target as HTMLInputElement).value) };
624 |   applyOptions();
625 |   sound.unlock();
626 |   sound.pop(3);
627 | });
```

スライダー。`input` イベントは、つまみを動かしている最中にも何度も届く。
音量スライダーは、動かすたびにキィン音を鳴らして音量を確かめられるようにしている。

## 記録の全削除（2回押し）

**L628–643**

```ts
628 | const clearBtn = $<HTMLButtonElement>('clear-records');
629 | clearBtn.addEventListener('click', () => {
630 |   if (clearBtn.dataset.armed === 'true') {
631 |     clearRecords();
632 |     clearBtn.dataset.armed = 'false';
633 |     clearBtn.textContent = '削除しました';
634 |     return;
635 |   }
636 |   clearBtn.dataset.armed = 'true';
637 |   clearBtn.textContent = 'もう一度押すと削除';
638 |   window.setTimeout(() => {
639 |     clearBtn.dataset.armed = 'false';
640 |     clearBtn.textContent = '記録をすべて削除';
641 |   }, 3000);
642 | });
643 | 
```

うっかり消さないよう、1回目は「もう一度押すと削除」に変わるだけ。3秒以内にもう一度押すと削除する。
`dataset.armed` は HTML の `data-armed` 属性。押せる状態かどうかを要素自体に覚えさせ、CSS でも見た目を変えている。

**L644–645**

```ts
644 | new ResizeObserver(() => renderer.resize()).observe($('stage'));
645 | 
```

`ResizeObserver` … 指定した要素の大きさが変わったら知らせてくれる仕組み。盤面のエリアの大きさが変わるたびにレイアウトを計算し直す。

## オフライン対応（PWA）

一度ページを開くと、ブラウザが **Service Worker**（ページとは別に裏で動く小さなプログラム）を登録し、ゲームに必要なファイルを端末に保存する。次からはネットにつながっていなくても、保存したファイルで遊べる。Service Worker 本体（`sw.js`）はビルドの道具（vite-plugin-pwa）が自動で作る。設定は `vite.config.ts`。

**L646–659**

```ts
646 | // ---------- オフライン対応（PWA） ----------
647 | // 新しい版が届いても、遊んでいる途中では切り替えない。メニュー画面に戻ったときに再読み込みして切り替える
648 | let updateReady = false;
649 | const updateSW = registerSW({
650 |   onNeedRefresh() {
651 |     updateReady = true;
652 |     applyUpdateIfIdle();
653 |   },
654 | });
655 | 
656 | function applyUpdateIfIdle(): void {
657 |   if (updateReady && mode === 'menu') void updateSW(true);
658 | }
659 | 
```

- L649–654: `registerSW` で Service Worker を登録する。新しい版（ゲームを更新して公開し直したもの）が見つかると `onNeedRefresh` が呼ばれる。
- L648, L651: 新しい版が届いたことを覚えておく。
- L656–658: `applyUpdateIfIdle()` … メニュー画面にいるときだけ、新しい版に切り替える。`updateSW(true)` は新しい Service Worker を有効にしてページを再読み込みする。遊んでいる途中に再読み込みされるとタイムも盤面も消えてしまうので、プレイ中は待って、メニューに戻ったとき（`goMenu`）に切り替える。
- `void` … 「戻り値（Promise）は待たない」ことをはっきり書くための印。

## 起動

**L660–664**

```ts
660 | // ---------- 起動 ----------
661 | renderTargets();
662 | applyOptions();
663 | showOverlay('menu');
664 | requestAnimationFrame(frame);
```

ページを開いたときに1回だけ実行される部分。目標点のボタンを作り、オプションを反映し、メニューを開き、メインループを始める。
