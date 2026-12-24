# tests/core.test.ts

ゲームのルール部分（`src/core/`）が正しく動くかを自動で確かめるテスト。`npm test` で実行する。テストには **Vitest** というツールを使う。

基本の形:
- `describe('名前', () => { ... })` … テストのグループ。
- `it('こうなるはず', () => { ... })` … テスト1つ。
- `expect(実際の値).toBe(期待する値)` … 一致しなければテスト失敗。`toEqual` は配列やオブジェクトの中身まで比べる。

画面や時間を使わないルール部分だけをテストできるのは、`game.ts` が時間を扱わない作りにしてあるおかげ。

**L1–13**

```ts
  1 | import { describe, expect, it } from 'vitest';
  2 | import { bondKey, findFusions, splitGroups } from '../src/core/bonds';
  3 | import { resolveChain } from '../src/core/chain';
  4 | import { advanceClock } from '../src/core/clock';
  5 | import { Field, clampPlacement } from '../src/core/field';
  6 | import { Game, buildTimeline } from '../src/core/game';
  7 | import { chainBonus, colorBonus, linkBonus, stepScore } from '../src/core/scoring';
  8 | import { generateTsumo } from '../src/core/tsumo';
  9 | import { CONFIG } from '../src/config';
 10 | import { parseBackup, parseLegacy, parseRun } from '../src/records';
 11 | import { bestSteps, timeTicks } from '../src/render/history';
 12 | import { OVERHANG, crystalCore, crystalOutline, inset, seeded, shatter, type Point } from '../src/render/shapes';
 13 | 
```

Vitest のテスト用関数と、テストしたい関数を読み込む。`../src/...` で1つ上のフォルダの `src` を指す。

## 得点計算

**L14–20**

```ts
 14 | describe('scoring', () => {
 15 |   it('bonus tables follow the esports (Tsu) rules', () => {
 16 |     expect([1, 2, 3, 4, 5, 19].map(chainBonus)).toEqual([0, 8, 16, 32, 64, 512]);
 17 |     expect([4, 5, 10, 11, 20].map(linkBonus)).toEqual([0, 2, 7, 10, 10]);
 18 |     expect([1, 2, 3, 4, 5].map(colorBonus)).toEqual([0, 3, 6, 12, 24]);
 19 |   });
 20 | 
```

3種類のボーナス表が仕様どおりか。`[1, 2, 3].map(chainBonus)` で、複数の入力をまとめて関数に通し、結果の配列を期待値と比べている。

**L21–24**

```ts
 21 |   it('single 4-group 1-chain scores 40 (zero bonus counts as 1)', () => {
 22 |     expect(stepScore(1, [4], 1)).toBe(40);
 23 |   });
 24 | 
```

一番小さい連鎖（1連鎖・4個・1色）はボーナス合計0だが、1として計算されて40点になるか。

**L25–32**

```ts
 25 |   it('combines chain, link and color bonuses', () => {
 26 |     expect(stepScore(2, [4], 1)).toBe(4 * 10 * 8);
 27 |     expect(stepScore(1, [5], 1)).toBe(5 * 10 * 2);
 28 |     expect(stepScore(1, [4, 4], 2)).toBe(8 * 10 * 3);
 29 |     expect(stepScore(3, [4, 6], 2)).toBe(10 * 10 * (16 + 0 + 3 + 3));
 30 |   });
 31 | });
 32 | 
```

ボーナスの組み合わせ。2連鎖、5個つながり、2色同時消し、3連鎖で4個と6個の2色同時消し。期待値は計算式をそのまま書いて、何を確かめているかわかるようにしている。

## 盤面への設置

**L33–35**

```ts
 33 | describe('field placement', () => {
 34 |   const pair = { axis: 0, child: 1 };
 35 | 
```

このグループで使うペア（軸が色0、子が色1）。

**L36–42**

```ts
 36 |   it('clamps horizontal placements inside the walls', () => {
 37 |     expect(clampPlacement(5, 1)).toBe(4);
 38 |     expect(clampPlacement(0, 3)).toBe(1);
 39 |     expect(clampPlacement(0, 0)).toBe(0);
 40 |     expect(clampPlacement(5, 2)).toBe(5);
 41 |   });
 42 | 
```

はみ出し補正。6列目で子が右なら5列目へ、1列目で子が左なら2列目へ寄せ、縦置きはそのまま。

**L43–51**

```ts
 43 |   it('stacks vertical pairs in the right order', () => {
 44 |     const up = new Field();
 45 |     up.place(pair, 2, 0);
 46 |     expect(up.cols[2]).toEqual([0, 1]);
 47 |     const down = new Field();
 48 |     down.place(pair, 2, 2);
 49 |     expect(down.cols[2]).toEqual([1, 0]);
 50 |   });
 51 | 
```

縦置きの積む順番。子が上なら下から [軸, 子]、子が下なら [子, 軸]。

**L52–59**

```ts
 52 |   it('splits horizontal pairs onto uneven columns (chigiri)', () => {
 53 |     const f = Field.fromRows(['.2....', '.2....']);
 54 |     const moves = f.place(pair, 0, 1);
 55 |     expect(f.cols[0]).toEqual([0]);
 56 |     expect(f.cols[1]).toEqual([2, 2, 1]);
 57 |     expect(moves.every((m) => !m.vanished)).toBe(true);
 58 |   });
 59 | 
```

横置きのちぎれ。2列目だけ2段高い盤面で、1・2列目に横置きすると、1列目は床に、2列目は2段の上に、それぞれ別々に落ちるか。

**L60–68**

```ts
 60 |   it('keeps puyo on the 13th row but drops anything entering the 14th', () => {
 61 |     const f = new Field();
 62 |     f.cols[0] = Array(12).fill(3);
 63 |     const moves = f.place(pair, 0, 0);
 64 |     expect(f.height(0)).toBe(13);
 65 |     expect(f.cols[0][12]).toBe(0);
 66 |     expect(moves.find((m) => m.color === 1)?.vanished).toBe(true);
 67 |   });
 68 | 
```

13段目と14段目。12段まで埋まった列に縦置きすると、軸ぷよは13段目に残り、子ぷよは14段目に入って消えるか。`?.vanished` は、見つからなかったとき（undefined）にエラーにしないための書き方。

**L69–75**

```ts
 69 |   it('ignores the 13th row when looking for groups', () => {
 70 |     // 12段目まで埋めた列の13段目に同色を並べても消えない
 71 |     const f = new Field();
 72 |     for (let x = 0; x < 4; x++) f.cols[x] = [...Array(12).fill(x % 2 ? 1 : 2), 0];
 73 |     expect(f.findGroups().some((g) => g.some((c) => c.y === 12))).toBe(false);
 74 |   });
 75 | 
```

13段目は消去の対象外か。4列とも12段まで埋め、13段目に同じ色を4つ横に並べても、13段目（y=12）を含むグループが見つからないこと。`Array(12).fill(色)` は同じ値を12個並べた配列。

**L76–87**

```ts
 76 |   it('detects death only on column 3, row 12', () => {
 77 |     const f = new Field();
 78 |     f.cols[2] = Array(11).fill(0);
 79 |     expect(f.isDead()).toBe(false);
 80 |     f.cols[2].push(1);
 81 |     expect(f.isDead()).toBe(true);
 82 |     const g = new Field();
 83 |     g.cols[0] = Array(12).fill(0);
 84 |     expect(g.isDead()).toBe(false);
 85 |   });
 86 | });
 87 | 
```

窒息判定。3列目が11段なら生存、12段で窒息。1列目が12段でも窒息にはならない。

## 連鎖の解決

**L88–105**

```ts
 88 | describe('chain resolution', () => {
 89 |   it('resolves a 2-chain and scores it', () => {
 90 |     // 1連鎖目: 色0の縦4つ / 落ちてきた色1が横の色1とつながって2連鎖目
 91 |     const f = Field.fromRows([
 92 |       '1.....', //
 93 |       '0.....',
 94 |       '0.....',
 95 |       '0111..',
 96 |       '0.....',
 97 |     ]);
 98 |     const r = resolveChain(f);
 99 |     expect(r.steps.map((s) => s.chain)).toEqual([1, 2]);
100 |     expect(r.steps[0].score).toBe(40);
101 |     expect(r.steps[1].score).toBe(4 * 10 * 8);
102 |     expect(r.totalScore).toBe(360);
103 |     expect(r.allClear).toBe(true);
104 |   });
105 | 
```

2連鎖の盤面を作って解決する。
- 1列目に色0が縦に4つ、その上に色1。2〜4列目の下に色1が3つ（`fromRows` は重力で詰めるので、見た目の位置ではなく一番下に置かれる）。
- 色0の4つが消える → 色1が落ちて、横の色1の3つとつながる → 2連鎖目で消える。
- 得点は 40 + 320 = 360。最後は盤面が空なので全消しになる。
- `'1.....', //` の `//` はコメント。整形ツールが配列を1行にまとめないようにするための目印。

**L106–113**

```ts
106 |   it('adds the all-clear bonus to the first link of the next chain', () => {
107 |     const f = Field.fromRows(['0', '0', '0', '0']);
108 |     const r = resolveChain(f, CONFIG.ALL_CLEAR_BONUS);
109 |     expect(r.steps[0].score).toBe(40 + CONFIG.ALL_CLEAR_BONUS);
110 |     expect(r.steps[0].allClearBonusApplied).toBe(true);
111 |   });
112 | });
113 | 
```

全消しボーナスを渡して解決すると、1連鎖目の得点に足されるか。

## ゲームの進行

**L114–135**

```ts
114 | describe('game flow', () => {
115 |   it('carries the all-clear bonus to the next chain', () => {
116 |     const game = new Game(1, 1_000_000);
117 |     // 盤面を直接作って全消しを起こす
118 |     game.field.cols[0] = [5, 5, 5];
119 |     const forcedPair = { axis: 5, child: 6 };
120 |     game.current = () => forcedPair;
121 |     const r = game.place(0, 0);
122 |     expect(r.chain.allClear).toBe(false); // 子ぷよ(6)が残る
123 |     game.field.cols = [[], [], [], [], [], []];
124 |     game.field.cols[0] = [7, 7, 7];
125 |     game.current = () => ({ axis: 7, child: 7 });
126 |     const r2 = game.place(0, 0);
127 |     expect(r2.chain.allClear).toBe(true);
128 |     expect(game.pendingAllClear).toBe(true);
129 |     game.field.cols[1] = [8, 8, 8];
130 |     game.current = () => ({ axis: 8, child: 9 });
131 |     const r3 = game.place(1, 0);
132 |     expect(r3.chain.steps[0].allClearBonusApplied).toBe(true);
133 |     expect(game.pendingAllClear).toBe(false);
134 |   });
135 | 
```

全消しボーナスが「次の連鎖」に持ち越されるか。
- `game.current = () => forcedPair` … テストのために、ツモを決まったペアに差し替えている（メソッドを上書きできる JavaScript の性質を使った小技）。色番号5〜9は本来のゲームでは出ない値だが、テストでは区別しやすさのために使っている。
- 1手目: 4つ消えるが子ぷよが残るので全消しではない。
- 盤面を空にして2手目: 4つ消えて全消し。ボーナス待ち状態になる。
- 3手目: 連鎖の1連鎖目にボーナスが乗り、待ち状態が解除される。

**L136–144**

```ts
136 |   it('finishes when the target is reached', () => {
137 |     const game = new Game(1, 40);
138 |     game.field.cols[0] = [5, 5, 5];
139 |     game.current = () => ({ axis: 5, child: 6 });
140 |     const r = game.place(0, 0);
141 |     expect(r.cleared).toBe(true);
142 |     expect(game.finished).toBe('cleared');
143 |   });
144 | 
```

目標点（ここでは40点）に届いたらクリアになるか。

**L145–154**

```ts
145 |   it('builds a timeline that ends at the last fall', () => {
146 |     const f = Field.fromRows(['1.....', '0.....', '0.....', '0111..', '0.....']);
147 |     const chain = resolveChain(f);
148 |     const tl = buildTimeline([], chain);
149 |     expect(tl.steps).toHaveLength(2);
150 |     expect(tl.total).toBe(tl.steps[1].fallEnd);
151 |     expect(tl.steps[1].popStart).toBe(tl.steps[0].fallEnd + CONFIG.CHAIN_GAP_MS);
152 |   });
153 | });
154 | 
```

時刻表。2連鎖なら連鎖の区切りが2つあり、全体の長さは最後の落下が終わる時刻で、2連鎖目は1連鎖目の落下終了から `CHAIN_GAP_MS` 後に始まるか。

## 配ぷよ

**L155–161**

```ts
155 | describe('tsumo', () => {
156 |   it('is deterministic per seed and loops every 128 pairs', () => {
157 |     expect(generateTsumo(123)).toEqual(generateTsumo(123));
158 |     expect(generateTsumo(123)).not.toEqual(generateTsumo(124));
159 |     expect(generateTsumo(1)).toHaveLength(128);
160 |   });
161 | 
```

同じシードなら同じ配ぷよ、違うシードなら違う配ぷよ、そして128手ぶん作られるか。

**L162–171**

```ts
162 |   it('puts exactly three colors in the first two pairs', () => {
163 |     for (const colors of [3, 4, 5]) {
164 |       for (let seed = 0; seed < 1000; seed++) {
165 |         const t = generateTsumo(seed, colors);
166 |         const set = new Set([t[0].axis, t[0].child, t[1].axis, t[1].child]);
167 |         expect(set.size).toBe(3);
168 |       }
169 |     }
170 |   });
171 | 
```

最初の2手（4個）にちょうど3色入っているか。3色・4色・5色それぞれで、シード0〜999のすべてを確かめる。

**L172–193**

```ts
172 |   it('balances colors in every 8 pairs after the opening', () => {
173 |     for (const colors of [3, 4, 5]) {
174 |       for (let seed = 0; seed < 200; seed++) {
175 |         const puyos = generateTsumo(seed, colors).flatMap((p) => [p.axis, p.child]);
176 |         const total = new Map<number, number>();
177 |         for (let block = 1; block < 16; block++) {
178 |           const counts = new Map<number, number>();
179 |           for (const c of puyos.slice(block * 16, block * 16 + 16)) {
180 |             counts.set(c, (counts.get(c) ?? 0) + 1);
181 |             total.set(c, (total.get(c) ?? 0) + 1);
182 |           }
183 |           // 16個を色数で分ける。割り切れないぶんは1色だけ1個多い
184 |           expect(counts.size).toBe(colors);
185 |           const values = [...counts.values()].sort((a, b) => a - b);
186 |           expect(values[values.length - 1] - values[0]).toBeLessThanOrEqual(1);
187 |         }
188 |         // 9〜128手目の合計は全色同じ
189 |         expect(new Set(total.values()).size).toBe(1);
190 |       }
191 |     }
192 |   });
193 | 
```

最初の8手を除いた、8手（16個）ごとの色の数。
- 各区切りに全色が入っていて、多い色と少ない色の差が1以下か（4色なら全色4個ずつ、3色・5色は1色だけ1個多い）。
- 9〜128手目の合計で、全色が同じ数か（`new Set(total.values()).size` が1＝数が1種類しかない）。
`new Map()` は「キー → 値」の対応表。ここでは「色 → 出た数」。`flatMap` は、各手を `[軸, 子]` の配列にして、それを1本の配列につなげる。

**L194–198**

```ts
194 |   it('treats seed 65536 as seed 0', () => {
195 |     expect(generateTsumo(65536)).toEqual(generateTsumo(0));
196 |   });
197 | });
198 | 
```

シード番号は 1〜65536 で選ぶが、生成には下16bit を使う。65536 は 0 と同じ配ぷよになるか。

## 1手戻す

**L199–219**

```ts
199 | describe('undo', () => {
200 |   it('restores the field, score and tsumo position', () => {
201 |     const game = new Game(77, 1_000_000);
202 |     const first = game.current();
203 |     game.place(0, 0);
204 |     game.place(1, 1);
205 |     const snapshot = game.field.cols.map((c) => [...c]);
206 |     const score = game.score;
207 |     game.place(3, 2);
208 |     expect(game.undo()).toEqual({ x: 3, rot: 2 });
209 |     expect(game.field.cols).toEqual(snapshot);
210 |     expect(game.score).toBe(score);
211 |     expect(game.moves).toBe(2);
212 |     game.undo();
213 |     game.undo();
214 |     expect(game.moves).toBe(0);
215 |     expect(game.current()).toEqual(first);
216 |     expect(game.undo()).toBeNull();
217 |     expect(game.undos).toBe(3);
218 |   });
219 | 
```

3手置いてから戻すと、盤面・スコア・手数が2手目の後に戻り、返ってくる位置と向きが3手目のものか。さらに2回戻すと最初の状態に戻って最初のペアがまた来ること、それ以上は戻せない（`null`）こと、戻した回数が3回と数えられていること。

**L220–239**

```ts
220 |   it('can undo out of a death but not out of a clear', () => {
221 |     const dead = new Game(1, 1_000_000);
222 |     dead.field.cols[2] = Array(10).fill(0).map((_, i) => i % 2);
223 |     dead.current = () => ({ axis: 2, child: 3 });
224 |     dead.place(2, 0);
225 |     expect(dead.finished).toBe('dead');
226 |     expect(dead.canUndo()).toBe(true);
227 |     dead.undo();
228 |     expect(dead.finished).toBeNull();
229 |     expect(dead.field.height(2)).toBe(10);
230 | 
231 |     const clear = new Game(1, 40);
232 |     clear.field.cols[0] = [5, 5, 5];
233 |     clear.current = () => ({ axis: 5, child: 6 });
234 |     clear.place(0, 0);
235 |     expect(clear.finished).toBe('cleared');
236 |     expect(clear.canUndo()).toBe(false);
237 |   });
238 | });
239 | 
```

窒息からは戻せて、戻すと終了状態が解除され盤面が置く前の高さに戻ること。クリアからは戻せないこと。
- `Array(10).fill(0).map((_, i) => i % 2)` … 0と1を交互に10個並べる（つながって消えないように）。

## タイムの止まり方

**L240–271**

```ts
240 | describe('clock', () => {
241 |   // 40ms で着地し、そこから 200ms 連鎖する
242 |   const chained = { placeEnd: 40, steps: [{ popStart: 40, fallStart: 190, fallEnd: 240 }], total: 240 };
243 | 
244 |   it('counts the fall but freezes the timer during the chain', () => {
245 |     const c = { elapsed: 0, at: 1000, frozen: 0 };
246 |     advanceClock(c, chained, 1030, 1);
247 |     expect(c).toEqual({ elapsed: 30, at: 1030, frozen: 0 });
248 |     advanceClock(c, chained, 1100, 1);
249 |     expect(c).toEqual({ elapsed: 100, at: 1100, frozen: 60 });
250 |     // 長く間が空いても、止めるのは連鎖が終わるまで
251 |     advanceClock(c, chained, 9000, 1);
252 |     expect(c).toEqual({ elapsed: 240, at: 1240, frozen: 200 });
253 |   });
254 | 
255 |   it('gives the same timer at any speed', () => {
256 |     for (const rate of [0.5, 1, 3, 12]) {
257 |       const c = { elapsed: 0, at: 0, frozen: 0 };
258 |       for (let now = 7; now < 1000; now += 7) advanceClock(c, chained, now, rate);
259 |       expect(c.elapsed).toBe(240);
260 |       expect(c.frozen).toBeCloseTo(200 / rate);
261 |       expect(c.at - c.frozen).toBeCloseTo(40);
262 |     }
263 |   });
264 | 
265 |   it('never freezes without a chain', () => {
266 |     const c = { elapsed: 0, at: 0, frozen: 0 };
267 |     advanceClock(c, { placeEnd: 40, steps: [], total: 40 }, 500, 2);
268 |     expect(c).toEqual({ elapsed: 40, at: 40, frozen: 0 });
269 |   });
270 | });
271 | 
```

40ms で着地し、そこから 200ms 連鎖する1手を使う。
- 落ちている間はタイムが進み、連鎖中は止まるか。長く間が空いても、止めるのは連鎖が終わるまでか。
- 連鎖の速さを0.5倍〜12倍に変えても、タイムに数える時間は同じ40msか（速さで有利不利が出ない）。`toBeCloseTo` は小数の誤差を許す比較。
- 連鎖しないときは、まったく止まらないか。

## 同じ色のつながり

**L272–298**

```ts
272 | describe('bonds', () => {
273 |   it('splits the field into groups without the hidden 13th row', () => {
274 |     const f = Field.fromRows(['01....', '00....']);
275 |     f.cols[2] = Array(13).fill(3);
276 |     const sizes = () => splitGroups(f).map((g) => [g.color, g.cells.length]);
277 |     expect(sizes()).toEqual([[0, 3], [1, 1], [3, 12]]); // prettier-ignore
278 |     // まだ噛み合っていないつながりは切り離す
279 |     const cut = new Set([bondKey({ x: 1, y: 0 }, { x: 0, y: 0 })]);
280 |     expect(splitGroups(f, undefined, cut).filter((g) => g.color === 0).map((g) => g.cells.length)).toEqual([2, 1]); // prettier-ignore
281 |   });
282 | 
283 |   it('finds the new bond and the whole group around it', () => {
284 |     const f = Field.fromRows(['000...']);
285 |     const groups = findFusions(f, [{ x: 2, color: 0, fromY: 5, toY: 0 } as never], true);
286 |     expect(groups).toHaveLength(1);
287 |     expect(groups[0].bonds).toEqual([{ x: 2, y: 0, px: 1, py: 0 }]);
288 |     expect(groups[0].cells).toHaveLength(3);
289 |   });
290 | 
291 |   it('ignores neighbors that fell together in a chain', () => {
292 |     const f = Field.fromRows(['00....']);
293 |     const moves = [0, 1].map((x) => ({ x, color: 0, fromY: 2, toY: 0 }) as never);
294 |     expect(findFusions(f, moves, false)).toHaveLength(0);
295 |     expect(findFusions(f, moves, true)).toHaveLength(1);
296 |   });
297 | });
298 | 
```

- 盤面を正しくかたまりに分けられるか。画面の外の13段目は含めず、まだ噛み合っていないつながりは切り離せるか。
- 新しくできたつながりと、それを含むかたまり全体が見つかるか。
- 一緒に落ちてきた隣どうしは、連鎖の落下では数えず、置いたときは数えるか。

## 記録の引っ越しと読み込み

**L299–325**

```ts
299 | describe('records', () => {
300 |   const run = { timeMs: 61234, seed: 5, maxChain: 9, moves: 40, undos: 1, date: '2026-12-01T10:00:00.000Z', controlScheme: 'arrow' };
301 | 
302 |   it('reads the old localStorage records once each', () => {
303 |     const other = { ...run, seed: 6, timeMs: 70000, undos: undefined };
304 |     const json = JSON.stringify({
305 |       top: { 'default|100000': [run], '150|8|300000': [other] },
306 |       seedBest: { 'default|100000|5': run, '150|8|300000|6': other },
307 |     });
308 |     expect(parseLegacy(json, 3)).toEqual([
309 |       { ...run, target: 100000, rule: 3, sig: 'default' },
310 |       { ...other, undos: 0, target: 300000, rule: 3, sig: '150|8' },
311 |     ]);
312 |     expect(parseLegacy(null, 3)).toEqual([]);
313 |     expect(parseLegacy('壊れたデータ', 3)).toEqual([]);
314 |   });
315 | 
316 |   it('rejects files that are not a backup and skips broken rows', () => {
317 |     const good = { ...run, target: 100000, rule: 4, sig: 'default' };
318 |     expect(parseBackup(JSON.stringify({ app: 'dopapuyo', records: [good, { ...good, timeMs: 'x' }, null] }))).toEqual([good]);
319 |     expect(() => parseBackup('{}')).toThrow();
320 |     expect(() => parseBackup('null')).toThrow();
321 |     expect(() => parseBackup('こんにちは')).toThrow();
322 |     expect(parseRun({ ...good, date: 'いつか' })).toBeNull();
323 |   });
324 | });
325 | 
```

- 以前 localStorage に保存した記録を、重複なく取り出せるか。設定の署名に `|` が入っていても、目標点を正しく分けられるか。
- 記録ファイルでないものはエラーにし、壊れた行だけを飛ばすか。

## 記録のグラフ

**L326–344**

```ts
326 | describe('history chart', () => {
327 |   it('keeps only the runs that beat the previous best', () => {
328 |     const runs = [90, 95, 80, 80, 85, 70].map((timeMs) => ({ timeMs, date: '' }));
329 |     expect(bestSteps(runs).map((r) => r.timeMs)).toEqual([90, 80, 70]);
330 |     expect(bestSteps([])).toEqual([]);
331 |   });
332 | 
333 |   it('covers the whole range with round ticks', () => {
334 |     for (const [min, max] of [[61234, 61234], [60000, 125000], [500, 40_000_000]]) {
335 |       const ticks = timeTicks(min, max);
336 |       expect(ticks[0]).toBeLessThanOrEqual(min);
337 |       expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(max);
338 |       expect(ticks.length).toBeGreaterThan(1);
339 |       expect(ticks.length).toBeLessThanOrEqual(8);
340 |       for (const t of ticks) expect(t % 1000).toBe(0);
341 |     }
342 |   });
343 | });
344 | 
```

- 自己ベストを更新した記録だけを取り出すか（同じタイムは更新に数えない）。
- 縦軸の目盛りが切りのよい数で、全部の記録を含むか。

## 結晶とガラスの形

**L345–416**

```ts
345 | describe('crystal and glass shapes', () => {
346 |   const area = (ps: Point[]) =>
347 |     ps.reduce((sum, [x, y], i) => sum + x * ps[(i + 1) % ps.length][1] - ps[(i + 1) % ps.length][0] * y, 0) / 2;
348 | 
349 |   it('wraps the whole group in one uneven outline', () => {
350 |     const groups: Point[][] = [
351 |       [[0, 0]],
352 |       [[0, 0], [1, 0]],
353 |       [[0, 0], [0, 1], [1, 1]],
354 |       [[0, 0], [1, 0], [0, 1], [1, 1]],
355 |     ]; // prettier-ignore
356 |     for (const cells of groups) {
357 |       const shapes = new Set<string>();
358 |       for (let seed = 0; seed < 50; seed++) {
359 |         const loops = crystalOutline(cells, seeded(seed));
360 |         expect(loops).toHaveLength(1);
361 |         shapes.add(JSON.stringify(loops));
362 |         for (const [x, y] of loops[0]) {
363 |           const out = Math.min(...cells.map((c) => Math.max(Math.abs(x - c[0]), Math.abs(y - c[1]))));
364 |           expect(out).toBeLessThanOrEqual(0.5 + OVERHANG + 1e-9);
365 |         }
366 |         expect(area(loops[0]) / cells.length).toBeGreaterThan(0.62);
367 |         expect(area(loops[0]) / cells.length).toBeLessThan(1);
368 |       }
369 |       expect(shapes.size).toBe(50);
370 |     }
371 |   });
372 | 
373 |   it('cuts straight into the inner corner of an L', () => {
374 |     const L: Point[] = [[0, 0], [0, 1], [1, 1]]; // prettier-ignore
375 |     for (let seed = 0; seed < 50; seed++) {
376 |       const [points] = crystalOutline(L, seeded(seed));
377 |       // くぼみの角は必ず同じ1点で、空いているマスの中には何も突き出さない
378 |       expect(points.some(([x, y]) => Math.abs(x - 0.45) < 1e-9 && Math.abs(y - 0.55) < 1e-9)).toBe(true);
379 |       expect(points.some(([x, y]) => x > 0.5 && y < 0.5)).toBe(false);
380 |       // 縁の内側の形も、つぶれたり裏返ったりしない
381 |       const inner = inset(points, 0.11);
382 |       expect(area(inner)).toBeGreaterThan(area(points) * 0.5);
383 |       expect(area(inner)).toBeLessThan(area(points));
384 |     }
385 |   });
386 | 
387 |   it('keeps holes and corner-only contacts separate', () => {
388 |     const ring: Point[] = [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]]; // prettier-ignore
389 |     expect(crystalOutline(ring, seeded(1)).map((l) => Math.sign(area(l))).sort()).toEqual([-1, 1]); // prettier-ignore
390 |     // 角だけで接する2マスを含む形も、1本の外周でたどれる
391 |     const bent: Point[] = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [0, 2], [1, 2]]; // prettier-ignore
392 |     expect(crystalOutline(bent, seeded(1))).toHaveLength(1);
393 |   });
394 | 
395 |   it('puts the core at the centroid, or on the nearest cell when that is outside', () => {
396 |     expect(crystalCore([[0, 0], [1, 0]])).toEqual([0.5, 0]); // prettier-ignore
397 |     expect(crystalCore([[0, 0], [1, 0], [2, 0]])).toEqual([1, 0]); // prettier-ignore
398 |     const cup: Point[] = [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2], [2, 1], [2, 0]]; // prettier-ignore
399 |     const [cupX, cupY] = crystalCore(cup, 0.25);
400 |     expect(cup.some((c) => Math.abs(c[0] - cupX) <= 0.5 && Math.abs(c[1] - cupY) <= 0.25 + 1e-9)).toBe(true);
401 |     // L字では、中央の面がくぼみに入らない所まで寄せる
402 |     const [x, y] = crystalCore([[0, 0], [0, 1], [1, 1]], 0.28); // prettier-ignore
403 |     expect(x + 0.28 <= 0.5 + 1e-9 || y - 0.28 >= 0.5 - 1e-9).toBe(true);
404 |   });
405 | 
406 |   it('breaks a gem into pieces that add up to the whole', () => {
407 |     for (let seed = 0; seed < 200; seed++) {
408 |       const pieces = shatter(seeded(seed));
409 |       expect(pieces.length).toBeGreaterThanOrEqual(14);
410 |       const total = pieces.reduce((sum, p) => sum + area(p), 0);
411 |       expect(total).toBeGreaterThan(0.45);
412 |       expect(total).toBeLessThan(Math.PI * 0.46 * 0.46);
413 |       for (const p of pieces) expect(area(p)).toBeGreaterThan(0);
414 |     }
415 |   });
416 | });
```

- かたまりを1つの外形で包めるか。L字のくぼみに何も突き出さず、縁の内側の形がつぶれないか。形が毎回違い、はみ出しが決めた長さに収まり、大きさがマスの数に見合うか。`area` は、点の並びから面積を求める計算。
- 穴のある形では外周と穴の2つの線に、角だけで接する所のある形でも1つの外周になるか。
- 面が集まる点が重心に来るか。重心が外に出る形では、近いマスの中心になるか。
- 割れた破片を全部合わせると、元の宝石とほぼ同じ大きさか。

