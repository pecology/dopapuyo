# src/storage.ts

オプション（設定）を、ブラウザの **localStorage** に保存するファイル。
localStorage は、文字列を名前つきで保存できるブラウザの機能。ページを閉じても残り、外部には送られない。数MBまでで、読み書きのたびに全体を扱うので、小さな設定に向いている。数が増えていく記録は `records.ts` が IndexedDB に保存する。

**L1–5**

```ts
 1 | export type ControlScheme = 'arrow' | 'direct';
 2 | export type SpawnMode = 'reset' | 'keep';
 3 | /** タッチ操作: 片手（タップ列＋フリック）／両手（左で列・右で向き）／ボタン（置き方22パターンのボタン）／スワイプ（左右で列・上下スワイプで設置・左右半分のタップで回転） */
 4 | export type TouchScheme = 'single' | 'twohand' | 'buttons' | 'swipe';
 5 | 
```

- `ControlScheme` … キーボード操作の方式。`'arrow'`（矢印キー）か `'direct'`（直接指定）。
- `SpawnMode` … 置いた後の次ペアの開始位置を戻すか引き継ぐか。`'reset'`（戻す）か `'keep'`（引き継ぐ）。列と向きで別々に使う。
- `TouchScheme` … タッチ操作の方式。`'single'`（片手: タップした列＋フリック）、`'twohand'`（両手: 左半分で列・右半分で向き）、`'buttons'`（ボタン: 置き方22パターンのボタン）、`'swipe'`（スワイプ: 左右で列・上下スワイプで設置・左右半分のタップで回転）。

文字列リテラルのユニオン型にしておくと、`'arow'` のような打ち間違いを TypeScript が見つけてくれる。

**L6–24**

```ts
 6 | export interface Options {
 7 |   controlScheme: ControlScheme;
 8 |   /** 置いた後の次ペアの列（3列目に戻す／引き継ぐ） */
 9 |   spawnCol: SpawnMode;
10 |   /** 置いた後の次ペアの子ぷよの向き（上に戻す／引き継ぐ） */
11 |   spawnRot: SpawnMode;
12 |   touchScheme: TouchScheme;
13 |   /** フリック判定のしきい値（px） */
14 |   flickThreshold: number;
15 |   /** 両手モード・スワイプ方式で1列動かすのに必要なスワイプ距離（px） */
16 |   columnStep: number;
17 |   /** 連鎖の速さ（倍率）。連鎖中はタイムが止まるので、記録の有利不利には関係しない */
18 |   chainSpeed: number;
19 |   /** 色を形でも見分けられるよう、ぷよに印を付けるか */
20 |   gemMarks: boolean;
21 |   /** 効果音の音量 0〜1 */
22 |   sfxVolume: number;
23 | }
24 | 
```

`Options` … オプション画面で変えられる設定の形。
- `spawnCol` … 置いた後、次のペアを3列目に戻すか、直前の列を引き継ぐか。
- `spawnRot` … 置いた後、次のペアの子ぷよを上に戻すか、直前の向きを引き継ぐか。列とは別に選べる。
- `columnStep` … 両手モードとスワイプ方式で、指を何px横に動かすと1列動くか。
- `chainSpeed` … 連鎖の速さ（0.5〜3倍）。連鎖中はタイムが止まるので、速くしても遅くしても記録には影響しない。
- `gemMarks` … 色を形でも見分けられるよう、ぷよに印を付けるか。

**L25–26**

```ts
25 | const OPTIONS_KEY = 'dopapuyo.options.v1';
26 | 
```

保存に使う名前（キー）。`.v1` を付けておくと、将来保存の形を変えたときに `.v2` にして、古いデータと混ざらないようにできる。

**L27–38**

```ts
27 | export const DEFAULT_OPTIONS: Options = {
28 |   controlScheme: 'arrow',
29 |   spawnCol: 'reset',
30 |   spawnRot: 'reset',
31 |   touchScheme: 'single',
32 |   flickThreshold: 24,
33 |   columnStep: 32,
34 |   chainSpeed: 1,
35 |   gemMarks: false,
36 |   sfxVolume: 0.7,
37 | };
38 | 
```

オプションの初期値。

## 読み書きの土台

**L39–46**

```ts
39 | function read<T>(key: string, fallback: T): T {
40 |   try {
41 |     const raw = localStorage.getItem(key);
42 |     return raw ? (JSON.parse(raw) as T) : fallback;
43 |   } catch {
44 |     return fallback;
45 |   }
46 | }
```

`read<T>(key, fallback)` … localStorage から読んで JSON として復元する。
- `<T>` は**ジェネリクス**。呼ぶ側が `read<Options>(...)` のように「何の型として読むか」を指定できる。
- L41: 保存されていなければ `getItem` は `null` を返す。
- L42: あれば `JSON.parse` でオブジェクトに戻す。なければ `fallback`（代わりの値）を返す。
- `try { ... } catch { ... }` … 中でエラーが起きたら `catch` に飛ぶ。プライベートモードや、保存が禁止された環境では localStorage を触るだけでエラーになることがあるので、そのときも `fallback` を返してゲームを止めない。

**L47–55**

```ts
47 | 
48 | function write(key: string, value: unknown): void {
49 |   try {
50 |     localStorage.setItem(key, JSON.stringify(value));
51 |   } catch {
52 |     // 保存できない環境（プライベートモードなど）では保存しない
53 |   }
54 | }
55 | 
```

`write(key, value)` … `JSON.stringify` でオブジェクトを文字列にして保存する。失敗しても何もしない（設定が残らないだけでゲームは続けられる）。
`value: unknown` は「何でも受け取る、ただし中身は確かめずには使えない」型。保存するだけなので中身を気にしない。

**L56–63**

```ts
56 | export function loadOptions(): Options {
57 |   const saved = read<Partial<Options> & { spawnMode?: SpawnMode }>(OPTIONS_KEY, {});
58 |   // 列と向きを別々に設定できるようになる前の保存形式（spawnMode が両方を兼ねていた）
59 |   const { spawnMode, ...rest } = saved;
60 |   const legacy = spawnMode ? { spawnCol: spawnMode, spawnRot: spawnMode } : {};
61 |   return { ...DEFAULT_OPTIONS, ...legacy, ...rest };
62 | }
63 | 
```

`loadOptions()` … 保存されたオプションを読み込む。
`{ ...DEFAULT_OPTIONS, ...保存された値 }` は、**スプレッド構文**でオブジェクトを合成する書き方。後に書いたほうが優先されるので、「初期値の上に、保存されている項目だけ上書き」になる。
将来オプション項目を増やしても、古い保存データには無い項目が初期値で埋まる。`Partial<Options>` は「Options の項目がそろっていなくてもよい」型。
- L59: 以前は列と向きをまとめて `spawnMode` という1つの項目で保存していた。`const { spawnMode, ...rest } = saved` は、`spawnMode` だけ取り出し、残りを `rest` にまとめる書き方（分割代入）。
- L60: 古い `spawnMode` があれば、その値を列と向きの両方に引き継ぐ。
- L61: 初期値 → 古い形式からの引き継ぎ → 新しい形式で保存された値、の順に上書きする。次に保存するときは新しい形式で書かれるので、`spawnMode` は消える。


**L64–66**

```ts
64 | export function saveOptions(o: Options): void {
65 |   write(OPTIONS_KEY, o);
66 | }
```

`saveOptions()` … オプションを保存する。

