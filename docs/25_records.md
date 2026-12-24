# src/records.ts

クリアした記録を **IndexedDB** に保存するファイル。IndexedDB は、ブラウザに入っている大量のデータ向けの保存場所。1件ずつ書けて容量も大きいので、万単位の記録を残せる。外部には送られず、オフラインでも使える。

**L1–23**

```ts
  1 | import { configSignature } from './config';
  2 | import type { ControlScheme } from './storage';
  3 | 
  4 | export interface RunRecord {
  5 |   timeMs: number;
  6 |   seed: number;
  7 |   maxChain: number;
  8 |   moves: number;
  9 |   /** 1手戻した回数 */
 10 |   undos?: number;
 11 |   date: string;
 12 |   controlScheme: ControlScheme;
 13 | }
 14 | 
 15 | /** どの条件で出した記録か。条件が違う記録どうしはタイムを比べられない */
 16 | export interface SavedRun extends RunRecord {
 17 |   target: number;
 18 |   /** 配ぷよとタイムの測り方の版 */
 19 |   rule: number;
 20 |   /** 設定定数の署名（configSignature） */
 21 |   sig: string;
 22 | }
 23 | 
```

- `RunRecord` … 1回クリアした記録。
- `SavedRun` … それに、どの条件で出した記録か（目標点・測り方の版・設定の署名）を足したもの。条件が違う記録どうしはタイムを比べられない。

**L24–43**

```ts
 24 | /** 今の版。4: 連鎖中はタイムを止める（1〜3 は連鎖中もタイムが進む。違いは配ぷよの作り方） */
 25 | export const RULE = 4;
 26 | const OLD_RULES = [1, 2, 3];
 27 | 
 28 | const DB_NAME = 'dopapuyo';
 29 | const LEGACY_KEY = (rule: number) => `dopapuyo.records.v${rule}`;
 30 | 
 31 | /** データベースの1件。uid が同じものは同じ記録とみなす（読み込みを繰り返しても増えない） */
 32 | interface Row extends SavedRun {
 33 |   uid: string;
 34 |   board: string;
 35 | }
 36 | 
 37 | const boardOf = (rule: number, sig: string, target: number) => `${rule}|${sig}|${target}`;
 38 | 
 39 | function toRow(r: SavedRun): Row {
 40 |   const board = boardOf(r.rule, r.sig, r.target);
 41 |   return { ...r, board, uid: `${board}|${r.date}|${r.seed}|${r.timeMs}` };
 42 | }
 43 | 
```

- `RULE` … 配ぷよやタイムの測り方を変えるたびに上げる版。
- `uid` … 記録ごとの名前。条件・日時・シード・タイムをつないで作るので、同じ記録は必ず同じ名前になり、二重に保存されない。
- `board` … 比べられる記録のまとまり。順位はこの中で付ける。

## 形の確認

**L44–68**

```ts
 44 | // ---------- 形の確認（引っ越し・読み込みで使う） ----------
 45 | 
 46 | const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
 47 | 
 48 | /** 記録として正しい形なら、必要な項目だけを取り出して返す */
 49 | export function parseRun(v: unknown): SavedRun | null {
 50 |   if (typeof v !== 'object' || v === null) return null;
 51 |   const r = v as Record<string, unknown>;
 52 |   if (![r.timeMs, r.seed, r.maxChain, r.moves, r.target, r.rule].every(isCount)) return null;
 53 |   if (typeof r.date !== 'string' || Number.isNaN(Date.parse(r.date)) || typeof r.sig !== 'string') return null;
 54 |   return {
 55 |     timeMs: r.timeMs as number,
 56 |     seed: r.seed as number,
 57 |     maxChain: r.maxChain as number,
 58 |     moves: r.moves as number,
 59 |     undos: isCount(r.undos) ? r.undos : 0,
 60 |     // 日付順に並べられるよう、書き方をそろえる
 61 |     date: new Date(r.date).toISOString(),
 62 |     controlScheme: r.controlScheme === 'direct' ? 'direct' : 'arrow',
 63 |     target: r.target as number,
 64 |     rule: r.rule as number,
 65 |     sig: r.sig,
 66 |   };
 67 | }
 68 | 
```

外から来たデータは壊れているかもしれないので、1つずつ確かめる。
- `parseRun` … 数であるべき項目が数か、日付として読めるかを調べ、必要な項目だけを取り出す。おかしければ `null`。

**L69–93**

```ts
 69 | /** localStorage に保存していた頃の記録（上位10件とシードごとのベスト）を取り出す */
 70 | export function parseLegacy(json: string | null, rule: number): SavedRun[] {
 71 |   let store: { top?: Record<string, unknown[]>; seedBest?: Record<string, unknown> };
 72 |   try {
 73 |     store = JSON.parse(json ?? '{}') ?? {};
 74 |   } catch {
 75 |     return [];
 76 |   }
 77 |   const found = new Map<string, SavedRun>();
 78 |   const add = (v: unknown, sig: string, target: string) => {
 79 |     const run = parseRun({ ...(v as object), sig, target: Number(target), rule });
 80 |     if (run) found.set(toRow(run).uid, run);
 81 |   };
 82 |   // キーは「署名|目標点」「署名|目標点|シード」。署名にも | が入ることがあるので後ろから分ける
 83 |   for (const [k, list] of Object.entries(store.top ?? {})) {
 84 |     const cut = k.lastIndexOf('|');
 85 |     if (Array.isArray(list)) for (const v of list) add(v, k.slice(0, cut), k.slice(cut + 1));
 86 |   }
 87 |   for (const [k, v] of Object.entries(store.seedBest ?? {})) {
 88 |     const parts = k.split('|');
 89 |     add(v, parts.slice(0, -2).join('|'), parts[parts.length - 2]);
 90 |   }
 91 |   return [...found.values()];
 92 | }
 93 | 
```

`parseLegacy` … 以前の保存形式を読む。同じ記録が「上位10件」と「シードごとのベスト」の両方に入っているので、`uid` で1つにまとめる。

**L94–105**

```ts
 94 | /** 書き出したファイルの中身を読む。どぱぷよの記録ファイルでなければエラー */
 95 | export function parseBackup(text: string): SavedRun[] {
 96 |   let data: { app?: unknown; records?: unknown };
 97 |   try {
 98 |     data = JSON.parse(text);
 99 |   } catch {
100 |     throw new Error('どぱぷよの記録ファイルではありません');
101 |   }
102 |   if (data?.app !== 'dopapuyo' || !Array.isArray(data.records)) throw new Error('どぱぷよの記録ファイルではありません');
103 |   return data.records.map(parseRun).filter((r) => r !== null);
104 | }
105 | 
```

`parseBackup` … 書き出したファイルを読む。どぱぷよのファイルでなければエラーにし、壊れた行だけなら飛ばす。

## データベースを開く

**L106–129**

```ts
106 | // ---------- データベース ----------
107 | 
108 | const result = <T>(req: IDBRequest<T>) =>
109 |   new Promise<T>((resolve, reject) => {
110 |     req.onsuccess = () => resolve(req.result);
111 |     req.onerror = () => reject(req.error);
112 |   });
113 | 
114 | const finished = (tx: IDBTransaction) =>
115 |   new Promise<void>((resolve, reject) => {
116 |     tx.oncomplete = () => resolve();
117 |     tx.onabort = () => reject(tx.error);
118 |   });
119 | 
120 | let opening: Promise<IDBDatabase> | null = null;
121 | 
122 | function open(): Promise<IDBDatabase> {
123 |   opening ??= connect().catch((e) => {
124 |     opening = null; // 次に使うときにもう一度試す
125 |     throw e;
126 |   });
127 |   return opening;
128 | }
129 | 
```

IndexedDB は「頼んでおいて、終わったら知らせが来る」形なので、`await` で待てるように `result`（1つの操作）と `finished`（ひとまとまりの操作＝トランザクション）で包む。
`open` は、初めて使うときに1回だけ開き、以後は同じものを使い回す。失敗したら次にもう一度試す。

**L130–147**

```ts
130 | async function connect(): Promise<IDBDatabase> {
131 |   const req = indexedDB.open(DB_NAME, 1);
132 |   req.onupgradeneeded = () => {
133 |     const runs = req.result.createObjectStore('runs', { keyPath: 'uid' });
134 |     runs.createIndex('time', ['board', 'timeMs']);
135 |     runs.createIndex('date', ['board', 'date']);
136 |     runs.createIndex('seed', ['board', 'seed', 'timeMs']);
137 |     req.result.createObjectStore('meta');
138 |   };
139 |   const db = await result(req);
140 |   db.onversionchange = () => {
141 |     db.close();
142 |     opening = null;
143 |   };
144 |   await migrate(db);
145 |   return db;
146 | }
147 | 
```

`connect` … データベースを開く。初めてなら `onupgradeneeded` で保存場所と**索引**を作る。索引は本の索引と同じで、「このまとまりをタイム順に」「日付順に」と、全部を調べずに取り出せる。万単位でも速いのはこのおかげ。

**L148–162**

```ts
148 | /** 初めて開いたときに一度だけ、localStorage の記録を写す。元のデータは消さない */
149 | async function migrate(db: IDBDatabase): Promise<void> {
150 |   const tx = db.transaction(['runs', 'meta'], 'readwrite');
151 |   const done = finished(tx);
152 |   if (!(await result(tx.objectStore('meta').get('migrated')))) {
153 |     for (const rule of [...OLD_RULES, RULE]) {
154 |       for (const run of parseLegacy(localStorage.getItem(LEGACY_KEY(rule)), rule)) {
155 |         tx.objectStore('runs').put(toRow(run));
156 |       }
157 |     }
158 |     tx.objectStore('meta').put(true, 'migrated');
159 |   }
160 |   await done;
161 | }
162 | 
```

`migrate` … localStorage の記録を写す。写し終えた印と記録を同じトランザクションで書くので、途中で失敗しても半端に終わらない。元のデータは消さない。

## 記録を取り出す

**L163–169**

```ts
163 | /** board で始まる索引の範囲。keys はその続き */
164 | const within = (board: string, ...keys: (string | number)[]) =>
165 |   IDBKeyRange.bound([board, ...keys], [board, ...keys, []]);
166 | 
167 | const boards = (target: number, old: boolean) =>
168 |   (old ? OLD_RULES : [RULE]).map((rule) => boardOf(rule, configSignature(), target));
169 | 
```

- `within` … 索引の中の「このまとまり」の範囲。配列はどの数や文字よりも後ろに並ぶ決まりなので、`[]` を終わりの印に使う。
- `boards` … 今の測り方なら1つ、以前の記録なら3つの版をまとめて見る。

**L170–192**

```ts
170 | /** タイムの速い順に limit 件 */
171 | export async function getTop(target: number, old: boolean, limit: number): Promise<SavedRun[]> {
172 |   const index = (await open()).transaction('runs').objectStore('runs').index('time');
173 |   const lists = await Promise.all(boards(target, old).map((b) => result<Row[]>(index.getAll(within(b), limit))));
174 |   return lists
175 |     .flat()
176 |     .sort((a, b) => a.timeMs - b.timeMs)
177 |     .slice(0, limit);
178 | }
179 | 
180 | /** 全部の記録を日付順に */
181 | export async function getHistory(target: number, old: boolean): Promise<SavedRun[]> {
182 |   const index = (await open()).transaction('runs').objectStore('runs').index('date');
183 |   const lists = await Promise.all(boards(target, old).map((b) => result<Row[]>(index.getAll(within(b)))));
184 |   return lists.flat().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
185 | }
186 | 
187 | /** 連鎖中もタイムが進む、以前の測り方の記録があるか */
188 | export async function hasOldRuns(): Promise<boolean> {
189 |   const index = (await open()).transaction('runs').objectStore('runs').index('time');
190 |   return (await result(index.count(IDBKeyRange.upperBound([`${RULE}`], true)))) > 0;
191 | }
192 | 
```

- `getTop` … 速い順に上位だけ。
- `getHistory` … グラフ用に全部を日付順で。
- `hasOldRuns` … 以前の測り方の記録があるか。

## 記録を保存する submitRecord

**L193–219**

```ts
193 | export interface SubmitResult {
194 |   /** これまでの全記録の中での順位（1始まり） */
195 |   rank: number;
196 |   /** 記録前の全体ベスト */
197 |   prevBest?: RunRecord;
198 |   /** 記録前のこのシードのベスト */
199 |   prevSeedBest?: RunRecord;
200 | }
201 | 
202 | export async function submitRecord(target: number, rec: RunRecord): Promise<SubmitResult> {
203 |   const db = await open();
204 |   const row = toRow({ ...rec, target, rule: RULE, sig: configSignature() });
205 |   const tx = db.transaction('runs', 'readwrite');
206 |   const done = finished(tx);
207 |   const runs = tx.objectStore('runs');
208 |   const [prevBest, prevSeedBest, faster] = await Promise.all([
209 |     result<Row | undefined>(runs.index('time').get(within(row.board))),
210 |     result<Row | undefined>(runs.index('seed').get(within(row.board, row.seed))),
211 |     result(runs.index('time').count(IDBKeyRange.bound([row.board], [row.board, row.timeMs], false, true))),
212 |   ]);
213 |   runs.put(row);
214 |   await done;
215 |   // 端末の空きが減っても自動で消されないよう頼んでおく（断られても保存はできている）
216 |   void navigator.storage?.persist?.().catch(() => false);
217 |   return { rank: faster + 1, prevBest, prevSeedBest };
218 | }
219 | 
```

保存する前に、これまでのベスト・このシードのベスト・自分より速い記録の数を調べ、それから書き込む。順位は「速い記録の数 + 1」。
`persist()` は、端末の空きが減ってもデータを自動で消さないようブラウザに頼む機能。

## 書き出し・読み込み・削除

**L220–247**

```ts
220 | /** 全部の記録をファイルに書き出す文字列にする */
221 | export async function exportRecords(): Promise<{ text: string; count: number }> {
222 |   const rows = await result<Row[]>((await open()).transaction('runs').objectStore('runs').getAll());
223 |   const records = rows.map(({ uid: _uid, board: _board, ...run }) => run);
224 |   return { text: JSON.stringify({ app: 'dopapuyo', format: 1, records }), count: records.length };
225 | }
226 | 
227 | /** 書き出したファイルを読み込む。今ある記録は残し、増えた件数を返す */
228 | export async function importRecords(text: string): Promise<number> {
229 |   const incoming = parseBackup(text);
230 |   const tx = (await open()).transaction('runs', 'readwrite');
231 |   const done = finished(tx);
232 |   const runs = tx.objectStore('runs');
233 |   const before = await result(runs.count());
234 |   for (const run of incoming) runs.put(toRow(run));
235 |   const after = await result(runs.count());
236 |   await done;
237 |   return after - before;
238 | }
239 | 
240 | /** すべて削除する。引っ越し前に localStorage へ残した分も消す */
241 | export async function clearRecords(): Promise<void> {
242 |   const tx = (await open()).transaction('runs', 'readwrite');
243 |   const done = finished(tx);
244 |   tx.objectStore('runs').clear();
245 |   await done;
246 |   for (const rule of [...OLD_RULES, RULE]) localStorage.removeItem(LEGACY_KEY(rule));
247 | }
```

- `exportRecords` … 全部の記録を JSON の文字列にする。
- `importRecords` … 今ある記録に足す。同じ記録は上書きになるので増えない。前後の件数の差が、新しく増えた数。
- `clearRecords` … すべて消す。引っ越し前の localStorage の分も消す。
