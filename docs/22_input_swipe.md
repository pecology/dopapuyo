# src/input/swipe.ts

タッチ操作の**スワイプ方式**。右手で列を決めて下スワイプで置き、左手で回転ボタンを押す。

- 画面の右半分で指を左右に動かすと、置き先の列が動く（`columnStep` px で1列）。指を離しても列はそのまま
- 下にさっとスワイプすると、その列に置く
- 回転は画面左下の「左回転」「右回転」ボタン

下スワイプの途中で指が横にぶれて列がずれないよう、次の3つを組み合わせている。
1. **遊び**: 列の境目を少し越えないと隣の列に移らない。境目のあたりで列が行ったり来たりしない
2. **方向ロック**: 下向きの動きが一定を超えたら、そこから先の横の動きは無視する
3. **巻き戻し**: 置く列は、下向きに動き始めた瞬間の列にする。スワイプの出だしの斜めのぶれで隣の列に移っていても、元に戻る

**L1–3**

```ts
  1 | import { COLS } from '../config';
  2 | import type { ControlHandlers } from './controls';
  3 | 
```

列の数と、`main.ts` にお願いする操作の一覧（`ControlHandlers`、`controls.ts` 参照）を読み込む。

**L4–10**

```ts
  4 | /** 列の切り替わりの遊び（列の幅に対する割合）。境目を少し越えないと隣の列に移らない */
  5 | const HYSTERESIS = 0.3;
  6 | /** 下向きにこれだけ動いたら「下スワイプ」とみなして列を固定する（px） */
  7 | const LOCK_DY = 24;
  8 | /** 列を固定してから、さらにここまで下に動いたら設置する（px、指を置いた所からではなく下向きに動き始めた所から） */
  9 | const DROP_DY = 48;
 10 | 
```

調整用の定数。
- `HYSTERESIS = 0.3` … 遊びの大きさ。列の幅の3割ぶん、境目を越えないと隣の列に移らない。
- `LOCK_DY = 24` … 下向きに24px動いたら「下スワイプ」とみなして、列を固定する（方向ロック）。
- `DROP_DY = 48` … 下向きに48px動いたら置く。指を置いた所からではなく、下向きに動き始めた所から測る。

**L11–16**

```ts
 11 | interface Sample {
 12 |   x: number;
 13 |   y: number;
 14 |   col: number;
 15 | }
 16 | 
```

指の位置と、その時点の列をまとめた形。

**L17–43**

```ts
 17 | /**
 18 |  * スワイプ方式（タッチ）: 右手で列と設置、左手は回転ボタン。
 19 |  * - 画面の右半分で指を左右に動かすと列が動く（columnStep px で1列）。指を離しても列はそのまま
 20 |  * - 下にスワイプすると設置する
 21 |  * - スワイプ途中の列ずれを防ぐため、次の3つを組み合わせる
 22 |  *   1. 遊び: 列の境目を少し越えないと隣の列に移らない（境目で行ったり来たりしない）
 23 |  *   2. 方向ロック: 下向きの動きが一定を超えたら、そこから先の横の動きは無視する
 24 |  *   3. 巻き戻し: 置く列は、下向きに動き始めた瞬間の列にする（スワイプの出だしの斜めのぶれを打ち消す）
 25 |  * - 回転は画面下の「左回転」「右回転」ボタン
 26 |  */
 27 | export class SwipeControl {
 28 |   enabled = false;
 29 |   columnStep = 32;
 30 |   private active: {
 31 |     id: number;
 32 |     x0: number;
 33 |     col0: number;
 34 |     col: number;
 35 |     /** 下向きに動き始めた所。下向きでない動きがあるたびに今の位置に置き直す */
 36 |     downFrom: Sample;
 37 |     last: Sample;
 38 |     /** 方向ロック中なら、置く列 */
 39 |     locked: number | null;
 40 |   } | null = null;
 41 |   /** 設置した後もまだ触れている指（離すまで無視する） */
 42 |   private ignored = new Set<number>();
 43 | 
```

- `enabled` … スワイプ方式を選んでいるときだけ true。
- `columnStep` … 何px横に動かすと1列動くか（オプションで変えられる）。
- `active` … 今触れている指。
  - `x0` / `col0` … 指を置いたときの x 座標と列。列はここからの横の距離で決める。
  - `col` … 今の列。
  - `downFrom` … 下向きに動き始めた所。下向きでない動き（横や上）があるたびに、今の位置に置き直す。
  - `last` … 1つ前の位置（下向きに動いているかを調べるのに使う）。
  - `locked` … 方向ロック中なら、置く列。ロックしていなければ `null`。
- `ignored` … 置いた後もまだ画面に触れている指。離すまで無視する。

## 準備 constructor

**L44–67**

```ts
 44 |   constructor(
 45 |     area: HTMLElement,
 46 |     rotateLeft: HTMLElement,
 47 |     rotateRight: HTMLElement,
 48 |     private h: ControlHandlers,
 49 |   ) {
 50 |     area.addEventListener('pointerdown', (e) => this.onDown(e));
 51 |     area.addEventListener('pointermove', (e) => this.onMove(e));
 52 |     area.addEventListener('pointerup', (e) => this.onUp(e));
 53 |     area.addEventListener('pointercancel', (e) => this.onUp(e));
 54 |     for (const [el, dir] of [
 55 |       [rotateLeft, -1],
 56 |       [rotateRight, 1],
 57 |     ] as const) {
 58 |       el.addEventListener('pointerdown', (e) => {
 59 |         if (!this.enabled) return;
 60 |         e.preventDefault();
 61 |         // 押した瞬間に回す（離すのを待たない）
 62 |         if (this.h.canControl()) this.h.rotate(dir);
 63 |       });
 64 |       el.addEventListener('contextmenu', (e) => e.preventDefault());
 65 |     }
 66 |   }
 67 | 
```

- L50–53: 指の動きは、画面全体（`area`、`main.ts` は `#app` を渡す）で見る。盤面の上でも、その下の帯の上でもスワイプできる。
- L54–65: 回転ボタン。指を置いた瞬間に回す（離すのを待たない）ので、素早く何回も押せる。`as const` は「この配列の中身を書き換えない値として扱う」指定で、`dir` の型が `-1 | 1` になる。

## 指を置いたとき onDown

**L68–82**

```ts
 68 |   private onDown(e: PointerEvent): void {
 69 |     if (!this.enabled || this.active || e.button === 2) return;
 70 |     const target = e.target as HTMLElement;
 71 |     // ボタン（回転・1手戻すなど）やメニュー画面の上では何もしない
 72 |     if (target.closest('button, .overlay')) return;
 73 |     // 右半分だけ。左半分は回転ボタンを押す手の場所
 74 |     if (e.clientX < window.innerWidth / 2) return;
 75 |     if (!this.h.canControl()) return;
 76 |     e.preventDefault();
 77 |     (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
 78 |     const col = this.h.cursor().col;
 79 |     const s = { x: e.clientX, y: e.clientY, col };
 80 |     this.active = { id: e.pointerId, x0: e.clientX, col0: col, col, downFrom: s, last: s, locked: null };
 81 |   }
 82 | 
```

- L72: ボタン（回転・1手戻すなど）やメニュー画面の上を触ったときは何もしない。`closest` は「自分か、自分を囲む要素のうち、条件に合う一番近いもの」を探す。
- L74: 画面の右半分だけ。左半分は回転ボタンを押す手の場所。
- L75: 連鎖の演出中などは受け付けない。
- L77: 指が要素の外に出ても、離すまでイベントが届くようにする。
- L78–80: 今の列を起点として、触れている指を記録する。

## 指を動かしたとき onMove

**L83–117**

```ts
 83 |   private onMove(e: PointerEvent): void {
 84 |     const a = this.active;
 85 |     if (!a || a.id !== e.pointerId) return;
 86 |     const x = e.clientX;
 87 |     const y = e.clientY;
 88 | 
 89 |     if (a.locked === null) {
 90 |       // 遊びを付けて列を決める。p は「指の位置を列の単位で表した値」
 91 |       const p = a.col0 + (x - a.x0) / this.columnStep;
 92 |       let col = a.col;
 93 |       while (col < COLS - 1 && p > col + 0.5 + HYSTERESIS) col++;
 94 |       while (col > 0 && p < col - 0.5 - HYSTERESIS) col--;
 95 |       a.col = col;
 96 | 
 97 |       // 下向きに動いていなければ、「下向きに動き始めた所」を今の位置に置き直す
 98 |       if (y <= a.last.y) a.downFrom = { x, y, col: a.col };
 99 |       const dy = y - a.downFrom.y;
100 |       const dx = Math.abs(x - a.downFrom.x);
101 |       if (dy >= LOCK_DY && dy > dx * 2) {
102 |         // 方向ロック。置く列は、下向きに動き始めた瞬間の列に戻す
103 |         a.locked = a.downFrom.col;
104 |         a.col = a.locked;
105 |       }
106 |     }
107 |     a.last = { x, y, col: a.col };
108 |     this.h.preview(a.col, this.h.cursor().rot, false);
109 | 
110 |     if (a.locked !== null && y - a.downFrom.y >= DROP_DY) {
111 |       const col = a.locked;
112 |       this.active = null;
113 |       this.ignored.add(a.id);
114 |       if (this.h.canControl()) this.h.pointerPlace(col, this.h.cursor().rot);
115 |     }
116 |   }
117 | 
```

- L89: 方向ロック中でなければ、列を決め直し、下スワイプかどうかを調べる。
- L91: `p` … 指の位置を「列の単位」で表した値。たとえば起点が3列目で、1列ぶん（`columnStep`）右に動かせば4列目。
- L92–95: **遊び**。`p` が「今の列 ＋ 0.5 ＋ 遊び」を超えたら右の列へ、「今の列 − 0.5 − 遊び」を下回ったら左の列へ移る。境目（今の列 ± 0.5）ちょうどでは移らないので、境目のあたりで指が少し揺れても列が行ったり来たりしない。
- L98: 下向きに動いていない（前より上か同じ高さ）なら、「下向きに動き始めた所」を今の位置にする。こうすると `downFrom` は、いま続いている下向きの動きが始まった所を指す。
- L99–105: **方向ロック**。下向きに動き始めた所から、下に24px以上、しかも横の動きの2倍より大きく動いたら、下スワイプとみなす。置く列は、**下向きに動き始めた瞬間の列**に戻す（**巻き戻し**）。下スワイプの出だしで指が斜めにぶれて隣の列に移っていても、ここで元の列に戻る。
- L107–108: 置き先のプレビューを出す。ロック後は横に動かしても列は変わらない。
- L110–115: ロック後、下向きに動き始めた所から48px以上下に動いたら、その列に置く。指はまだ触れているので `ignored` に入れ、離したときに何もしないようにする。

## 指を離したとき onUp

**L118–125**

```ts
118 |   private onUp(e: PointerEvent): void {
119 |     if (this.ignored.delete(e.pointerId)) return;
120 |     const a = this.active;
121 |     if (!a || a.id !== e.pointerId) return;
122 |     this.active = null;
123 |     // 置かずに離したときは、列はその位置のまま（もう一度触って下スワイプすれば置ける）
124 |   }
125 | }
```

置いた後の指なら、覚えていたのを消して終わり。置かずに離したときは、列はその位置のまま。もう一度右半分に触れて下にスワイプすれば、その列に置ける。
