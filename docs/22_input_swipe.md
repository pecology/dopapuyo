# src/input/swipe.ts

タッチ操作の**スワイプ方式**。指を左右に動かして列を決め、上か下にさっとスワイプして置き、タップで回転する。

- 指を左右に動かすと、置き先の列が動く（`columnStep` px で1列）。指を離しても列はそのまま。列を動かす指は1本だけ
- 上か下にスワイプすると、その列に置く
- 画面の左半分をタップすると左回転、右半分をタップすると右回転
- 指は何本でも同時に使える。たとえば右手で列を決めている指を触れたまま、左手でタップして回転できる

スワイプの途中で指が横にぶれて列がずれないよう、次の3つを組み合わせている。
1. **遊び**: 列の境目を少し越えないと隣の列に移らない。境目のあたりで列が行ったり来たりしない
2. **方向ロック**: 上下の動きが一定を超えたら、そこから先の横の動きは無視する
3. **巻き戻し**: 置く列は、上下に動き始めた瞬間の列にする。スワイプの出だしの斜めのぶれで隣の列に移っていても、元に戻る

**L1–3**

```ts
  1 | import { COLS } from '../config';
  2 | import type { ControlHandlers } from './controls';
  3 | 
```

列の数と、`main.ts` にお願いする操作の一覧（`ControlHandlers`、`controls.ts` 参照）を読み込む。

**L4–14**

```ts
  4 | /** 列の切り替わりの遊び（列の幅に対する割合）。境目を少し越えないと隣の列に移らない */
  5 | const HYSTERESIS = 0.3;
  6 | /** 上下にこれだけ動いたら「上下スワイプ」とみなして列を固定する（px） */
  7 | const LOCK_DY = 24;
  8 | /** 列を固定してから、さらにここまで動いたら設置する（px、指を置いた所からではなく上下に動き始めた所から） */
  9 | const DROP_DY = 48;
 10 | /** これより動かずに離したらタップ（px） */
 11 | const TAP_SLOP = 12;
 12 | /** これより短い時間で離したらタップ（ミリ秒） */
 13 | const TAP_MS = 300;
 14 | 
```

調整用の定数。
- `HYSTERESIS = 0.3` … 遊びの大きさ。列の幅の3割ぶん、境目を越えないと隣の列に移らない。
- `LOCK_DY = 24` … 上か下に24px動いたら「スワイプ」とみなして、列を固定する（方向ロック）。
- `DROP_DY = 48` … 上か下に48px動いたら置く。指を置いた所からではなく、上下に動き始めた所から測る。
- `TAP_SLOP = 12` / `TAP_MS = 300` … 12px より動かさず、0.3秒より短く離したらタップ（回転）とみなす。

**L15–20**

```ts
 15 | interface Sample {
 16 |   x: number;
 17 |   y: number;
 18 |   col: number;
 19 | }
 20 | 
```

指の位置と、その時点の列をまとめた形。

**L21–38**

```ts
 21 | interface Touch {
 22 |   id: number;
 23 |   x0: number;
 24 |   y0: number;
 25 |   t0: number;
 26 |   /** タップではなくなった（大きく動いた）か */
 27 |   moved: boolean;
 28 |   /** 列を決める指なら、その起点（指を置いた x と、そのときの列） */
 29 |   owner: { x0: number; col0: number } | null;
 30 |   /** 上下どちらかに動き続けている、その動きが始まった所 */
 31 |   vFrom: Sample;
 32 |   /** その動きの向き（1=下、-1=上、0=止まっている） */
 33 |   vDir: number;
 34 |   last: Sample;
 35 |   /** 方向ロック中なら、置く列 */
 36 |   locked: number | null;
 37 | }
 38 | 
```

触れている指1本ぶんの記録。
- `x0` / `y0` / `t0` … 指を置いた位置と時刻。タップかどうかの判定に使う。
- `moved` … 大きく動いたか。動いた指はタップにならない。
- `owner` … この指が列を決める指なら、その起点（指を置いた x と、そのときの列）。
- `vFrom` / `vDir` … いま続いている上下の動きが始まった所と、その向き（1=下、-1=上、0=止まっている）。
- `last` … 1つ前の位置。
- `locked` … 方向ロック中なら、置く列。ロックしていなければ `null`。

**L39–56**

```ts
 39 | /**
 40 |  * スワイプ方式（タッチ）: 指を左右に動かして列、上下にスワイプで設置、タップで回転。
 41 |  * - 指を左右に動かすと列が動く（columnStep px で1列）。指を離しても列はそのまま。列を動かす指は1本だけ
 42 |  * - 上か下にスワイプすると設置する
 43 |  * - 画面の左半分をタップすると左回転、右半分をタップすると右回転
 44 |  * - 指は何本でも同時に使える。列を決めている指を触れたまま、もう片方の手でタップして回転できる
 45 |  * - スワイプ途中の列ずれを防ぐため、次の3つを組み合わせる
 46 |  *   1. 遊び: 列の境目を少し越えないと隣の列に移らない（境目で行ったり来たりしない）
 47 |  *   2. 方向ロック: 上下の動きが一定を超えたら、そこから先の横の動きは無視する
 48 |  *   3. 巻き戻し: 置く列は、上下に動き始めた瞬間の列にする（スワイプの出だしの斜めのぶれを打ち消す）
 49 |  */
 50 | export class SwipeControl {
 51 |   enabled = false;
 52 |   columnStep = 32;
 53 |   private touches = new Map<number, Touch>();
 54 |   /** 設置した後もまだ触れている指（離すまで無視する） */
 55 |   private ignored = new Set<number>();
 56 | 
```

- `enabled` … スワイプ方式を選んでいるときだけ true。
- `columnStep` … 何px横に動かすと1列動くか（オプションで変えられる）。
- `touches` … いま触れている指の記録。指ごとの番号（`pointerId`）で引ける `Map`。何本でも同時に扱える。
- `ignored` … 置いた後もまだ画面に触れている指。離すまで無視する。

## 準備 constructor

**L57–66**

```ts
 57 |   constructor(
 58 |     area: HTMLElement,
 59 |     private h: ControlHandlers,
 60 |   ) {
 61 |     area.addEventListener('pointerdown', (e) => this.onDown(e));
 62 |     area.addEventListener('pointermove', (e) => this.onMove(e));
 63 |     area.addEventListener('pointerup', (e) => this.onUp(e, true));
 64 |     area.addEventListener('pointercancel', (e) => this.onUp(e, false));
 65 |   }
 66 | 
```

指の動きは、画面全体（`area`、`main.ts` は `#app` を渡す）で見る。盤面の上でも、その外でも操作できる。

## 指を置いたとき onDown

**L67–88**

```ts
 67 |   private onDown(e: PointerEvent): void {
 68 |     if (!this.enabled || e.button === 2) return;
 69 |     // ボタン（1手戻すなど）やメニュー画面の上では何もしない
 70 |     if ((e.target as HTMLElement).closest('button, .overlay')) return;
 71 |     if (!this.h.canControl()) return;
 72 |     e.preventDefault();
 73 |     (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
 74 |     const s = { x: e.clientX, y: e.clientY, col: this.h.cursor().col };
 75 |     this.touches.set(e.pointerId, {
 76 |       id: e.pointerId,
 77 |       x0: e.clientX,
 78 |       y0: e.clientY,
 79 |       t0: performance.now(),
 80 |       moved: false,
 81 |       owner: null,
 82 |       vFrom: s,
 83 |       vDir: 0,
 84 |       last: s,
 85 |       locked: null,
 86 |     });
 87 |   }
 88 | 
```

- L70: ボタン（1手戻すなど）やメニュー画面の上を触ったときは何もしない。`closest` は「自分か、自分を囲む要素のうち、条件に合う一番近いもの」を探す。
- L71: 連鎖の演出中などは受け付けない。
- L73: 指が要素の外に出ても、離すまでイベントが届くようにする。
- L74–86: 触れた指を記録する。この時点ではまだ、タップか、列を決める指か、スワイプかは分からない。

## 指を動かしたとき onMove

**L89–128**

```ts
 89 |   private onMove(e: PointerEvent): void {
 90 |     const t = this.touches.get(e.pointerId);
 91 |     if (!t) return;
 92 |     const x = e.clientX;
 93 |     const y = e.clientY;
 94 |     if (!t.moved && Math.hypot(x - t.x0, y - t.y0) >= TAP_SLOP) t.moved = true;
 95 | 
 96 |     if (t.locked === null) {
 97 |       // 横に動いた最初の指が、列を決める指になる（ほかに列を決めている指がないとき）
 98 |       if (!t.owner && t.moved && Math.abs(x - t.x0) > Math.abs(y - t.y0) && !this.ownerTouch()) {
 99 |         t.owner = { x0: t.x0, col0: this.h.cursor().col };
100 |       }
101 |       if (t.owner) this.moveColumn(t, x);
102 | 
103 |       // 上下の同じ向きの動きが途切れたら、「上下に動き始めた所」を今の位置に置き直す
104 |       const dir = Math.sign(y - t.last.y);
105 |       if (dir === 0 || dir !== t.vDir) {
106 |         t.vFrom = { ...t.last };
107 |         t.vDir = dir;
108 |       }
109 |       const dy = Math.abs(y - t.vFrom.y);
110 |       const dx = Math.abs(x - t.vFrom.x);
111 |       if (t.vDir !== 0 && dy >= LOCK_DY && dy > dx * 2) {
112 |         // 方向ロック。置く列は、上下に動き始めた瞬間の列に戻す
113 |         t.locked = t.vFrom.col;
114 |         this.h.preview(t.locked, this.h.cursor().rot, false);
115 |       }
116 |     }
117 |     t.last = { x, y, col: this.h.cursor().col };
118 | 
119 |     if (t.locked !== null && Math.abs(y - t.vFrom.y) >= DROP_DY) {
120 |       const col = t.locked;
121 |       this.touches.delete(t.id);
122 |       this.ignored.add(t.id);
123 |       if (this.h.canControl()) this.h.pointerPlace(col, this.h.cursor().rot);
124 |       // 置いた後に触れている指は、続けて次のペアにも使えるよう起点を置き直す
125 |       for (const other of this.touches.values()) this.restart(other);
126 |     }
127 |   }
128 | 
```

- L94: 12px 以上動いたら、タップではなくなる。
- L98–100: 横向きに動いた最初の指が、**列を決める指**になる（ほかに列を決めている指がないときだけ）。そのときの列を起点にする。
- L101: 列を決める指なら、列を動かす（下の `moveColumn`）。
- L104–108: 上下の同じ向きの動きが途切れたら（止まった、または向きが変わった）、「上下に動き始めた所」を1つ前の位置にする。こうすると `vFrom` は、いま続いている上下の動きが始まった所を指す。
- L109–115: **方向ロック**。上下に動き始めた所から、24px以上、しかも横の動きの2倍より大きく動いたら、スワイプとみなす。置く列は、**上下に動き始めた瞬間の列**に戻す（**巻き戻し**）。スワイプの出だしで指が斜めにぶれて隣の列に移っていても、ここで元の列に戻る。ロックした後は横に動かしても列は変わらない。
- L119–126: ロック後、上下に動き始めた所から48px以上動いたら、その列に置く。上でも下でもよい。この指は `ignored` に入れ、離したときに何もしないようにする。まだ触れているほかの指（たとえば列を決めていた別の指）は、次のペアにも続けて使えるよう起点を置き直す（下の `restart`）。

## 指を離したとき onUp

**L129–140**

```ts
129 |   private onUp(e: PointerEvent, commit: boolean): void {
130 |     if (this.ignored.delete(e.pointerId)) return;
131 |     const t = this.touches.get(e.pointerId);
132 |     if (!t) return;
133 |     this.touches.delete(e.pointerId);
134 |     // タップなら回転。画面の左半分なら左回転、右半分なら右回転
135 |     if (commit && !t.moved && performance.now() - t.t0 < TAP_MS && this.h.canControl()) {
136 |       this.h.rotate(e.clientX < window.innerWidth / 2 ? -1 : 1);
137 |     }
138 |     // 置かずに離したときは、列はその位置のまま（もう一度上下にスワイプすれば置ける）
139 |   }
140 | 
```

- L130: 置いた後の指なら、覚えていたのを消して終わり。
- L135–137: **タップなら回転**。指を離した位置が画面の左半分なら左回転、右半分なら右回転。ほかの指が触れていても関係なく回転できる。
- 置かずに離したときは、列はその位置のまま。もう一度上下にスワイプすれば、その列に置ける。

## 列を動かす moveColumn

**L141–150**

```ts
141 |   /** 遊びを付けて列を決める。p は「指の位置を列の単位で表した値」 */
142 |   private moveColumn(t: Touch, x: number): void {
143 |     const o = t.owner!;
144 |     const p = o.col0 + (x - o.x0) / this.columnStep;
145 |     let col = this.h.cursor().col;
146 |     while (col < COLS - 1 && p > col + 0.5 + HYSTERESIS) col++;
147 |     while (col > 0 && p < col - 0.5 - HYSTERESIS) col--;
148 |     if (col !== this.h.cursor().col) this.h.preview(col, this.h.cursor().rot, false);
149 |   }
150 | 
```

`p` … 指の位置を「列の単位」で表した値。たとえば起点が3列目で、1列ぶん（`columnStep`）右に動かせば4列目。
**遊び**として、`p` が「今の列 ＋ 0.5 ＋ 遊び」を超えたら右の列へ、「今の列 − 0.5 − 遊び」を下回ったら左の列へ移る。境目（今の列 ± 0.5）ちょうどでは移らないので、境目のあたりで指が少し揺れても列が行ったり来たりしない。
列が変わったときだけ、置き先の表示を更新する。

**L151–155**

```ts
151 |   private ownerTouch(): Touch | undefined {
152 |     for (const t of this.touches.values()) if (t.owner) return t;
153 |     return undefined;
154 |   }
155 | 
```

いま列を決めている指を探す。なければ `undefined`。

**L156–166**

```ts
156 |   /** 設置した後、まだ触れている指の起点を今の位置と次のペアの列に置き直す */
157 |   private restart(t: Touch): void {
158 |     const col = this.h.cursor().col;
159 |     t.t0 = 0; // 置く前から触れていた指は、離してもタップにしない
160 |     t.moved = true;
161 |     t.locked = null;
162 |     t.vDir = 0;
163 |     t.vFrom = { ...t.last, col };
164 |     if (t.owner) t.owner = { x0: t.last.x, col0: col };
165 |   }
166 | }
```

置いた後、まだ触れている指の記録を「今から始めた指」のように置き直す。
- その指はもうタップにはしない（置く前から触れていたので、離したときに回転してしまわないように）。
- 列を決める指なら、今の位置と次のペアの列を起点にする。そのまま横に動かせば、次のペアの列を決められる。
