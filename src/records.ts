import { configSignature } from './config';
import type { ControlScheme } from './storage';

export interface RunRecord {
  timeMs: number;
  seed: number;
  maxChain: number;
  moves: number;
  /** 1手戻した回数 */
  undos?: number;
  date: string;
  controlScheme: ControlScheme;
}

/** どの条件で出した記録か。条件が違う記録どうしはタイムを比べられない */
export interface SavedRun extends RunRecord {
  target: number;
  /** 配ぷよとタイムの測り方の版 */
  rule: number;
  /** 設定定数の署名（configSignature） */
  sig: string;
}

/** 今の版。4: 連鎖中はタイムを止める（1〜3 は連鎖中もタイムが進む。違いは配ぷよの作り方） */
export const RULE = 4;
const OLD_RULES = [1, 2, 3];

const DB_NAME = 'dopapuyo';
const LEGACY_KEY = (rule: number) => `dopapuyo.records.v${rule}`;

/** データベースの1件。uid が同じものは同じ記録とみなす（読み込みを繰り返しても増えない） */
interface Row extends SavedRun {
  uid: string;
  board: string;
}

const boardOf = (rule: number, sig: string, target: number) => `${rule}|${sig}|${target}`;

function toRow(r: SavedRun): Row {
  const board = boardOf(r.rule, r.sig, r.target);
  return { ...r, board, uid: `${board}|${r.date}|${r.seed}|${r.timeMs}` };
}

// ---------- 形の確認（引っ越し・読み込みで使う） ----------

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** 記録として正しい形なら、必要な項目だけを取り出して返す */
export function parseRun(v: unknown): SavedRun | null {
  if (typeof v !== 'object' || v === null) return null;
  const r = v as Record<string, unknown>;
  if (![r.timeMs, r.seed, r.maxChain, r.moves, r.target, r.rule].every(isCount)) return null;
  if (typeof r.date !== 'string' || Number.isNaN(Date.parse(r.date)) || typeof r.sig !== 'string') return null;
  return {
    timeMs: r.timeMs as number,
    seed: r.seed as number,
    maxChain: r.maxChain as number,
    moves: r.moves as number,
    undos: isCount(r.undos) ? r.undos : 0,
    // 日付順に並べられるよう、書き方をそろえる
    date: new Date(r.date).toISOString(),
    controlScheme: r.controlScheme === 'direct' ? 'direct' : 'arrow',
    target: r.target as number,
    rule: r.rule as number,
    sig: r.sig,
  };
}

/** localStorage に保存していた頃の記録（上位10件とシードごとのベスト）を取り出す */
export function parseLegacy(json: string | null, rule: number): SavedRun[] {
  let store: { top?: Record<string, unknown[]>; seedBest?: Record<string, unknown> };
  try {
    store = JSON.parse(json ?? '{}') ?? {};
  } catch {
    return [];
  }
  const found = new Map<string, SavedRun>();
  const add = (v: unknown, sig: string, target: string) => {
    const run = parseRun({ ...(v as object), sig, target: Number(target), rule });
    if (run) found.set(toRow(run).uid, run);
  };
  // キーは「署名|目標点」「署名|目標点|シード」。署名にも | が入ることがあるので後ろから分ける
  for (const [k, list] of Object.entries(store.top ?? {})) {
    const cut = k.lastIndexOf('|');
    if (Array.isArray(list)) for (const v of list) add(v, k.slice(0, cut), k.slice(cut + 1));
  }
  for (const [k, v] of Object.entries(store.seedBest ?? {})) {
    const parts = k.split('|');
    add(v, parts.slice(0, -2).join('|'), parts[parts.length - 2]);
  }
  return [...found.values()];
}

/** 書き出したファイルの中身を読む。どぱぷよの記録ファイルでなければエラー */
export function parseBackup(text: string): SavedRun[] {
  let data: { app?: unknown; records?: unknown };
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('どぱぷよの記録ファイルではありません');
  }
  if (data?.app !== 'dopapuyo' || !Array.isArray(data.records)) throw new Error('どぱぷよの記録ファイルではありません');
  return data.records.map(parseRun).filter((r) => r !== null);
}

// ---------- データベース ----------

const result = <T>(req: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= connect().catch((e) => {
    opening = null; // 次に使うときにもう一度試す
    throw e;
  });
  return opening;
}

async function connect(): Promise<IDBDatabase> {
  const req = indexedDB.open(DB_NAME, 1);
  req.onupgradeneeded = () => {
    const runs = req.result.createObjectStore('runs', { keyPath: 'uid' });
    runs.createIndex('time', ['board', 'timeMs']);
    runs.createIndex('date', ['board', 'date']);
    runs.createIndex('seed', ['board', 'seed', 'timeMs']);
    req.result.createObjectStore('meta');
  };
  const db = await result(req);
  db.onversionchange = () => {
    db.close();
    opening = null;
  };
  await migrate(db);
  return db;
}

/** 初めて開いたときに一度だけ、localStorage の記録を写す。元のデータは消さない */
async function migrate(db: IDBDatabase): Promise<void> {
  const tx = db.transaction(['runs', 'meta'], 'readwrite');
  const done = finished(tx);
  if (!(await result(tx.objectStore('meta').get('migrated')))) {
    for (const rule of [...OLD_RULES, RULE]) {
      for (const run of parseLegacy(localStorage.getItem(LEGACY_KEY(rule)), rule)) {
        tx.objectStore('runs').put(toRow(run));
      }
    }
    tx.objectStore('meta').put(true, 'migrated');
  }
  await done;
}

/** board で始まる索引の範囲。keys はその続き */
const within = (board: string, ...keys: (string | number)[]) =>
  IDBKeyRange.bound([board, ...keys], [board, ...keys, []]);

const boards = (target: number, old: boolean) =>
  (old ? OLD_RULES : [RULE]).map((rule) => boardOf(rule, configSignature(), target));

/** タイムの速い順に limit 件 */
export async function getTop(target: number, old: boolean, limit: number): Promise<SavedRun[]> {
  const index = (await open()).transaction('runs').objectStore('runs').index('time');
  const lists = await Promise.all(boards(target, old).map((b) => result<Row[]>(index.getAll(within(b), limit))));
  return lists
    .flat()
    .sort((a, b) => a.timeMs - b.timeMs)
    .slice(0, limit);
}

/** 全部の記録を日付順に */
export async function getHistory(target: number, old: boolean): Promise<SavedRun[]> {
  const index = (await open()).transaction('runs').objectStore('runs').index('date');
  const lists = await Promise.all(boards(target, old).map((b) => result<Row[]>(index.getAll(within(b)))));
  return lists.flat().sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** 連鎖中もタイムが進む、以前の測り方の記録があるか */
export async function hasOldRuns(): Promise<boolean> {
  const index = (await open()).transaction('runs').objectStore('runs').index('time');
  return (await result(index.count(IDBKeyRange.upperBound([`${RULE}`], true)))) > 0;
}

export interface SubmitResult {
  /** これまでの全記録の中での順位（1始まり） */
  rank: number;
  /** 記録前の全体ベスト */
  prevBest?: RunRecord;
  /** 記録前のこのシードのベスト */
  prevSeedBest?: RunRecord;
}

export async function submitRecord(target: number, rec: RunRecord): Promise<SubmitResult> {
  const db = await open();
  const row = toRow({ ...rec, target, rule: RULE, sig: configSignature() });
  const tx = db.transaction('runs', 'readwrite');
  const done = finished(tx);
  const runs = tx.objectStore('runs');
  const [prevBest, prevSeedBest, faster] = await Promise.all([
    result<Row | undefined>(runs.index('time').get(within(row.board))),
    result<Row | undefined>(runs.index('seed').get(within(row.board, row.seed))),
    result(runs.index('time').count(IDBKeyRange.bound([row.board], [row.board, row.timeMs], false, true))),
  ]);
  runs.put(row);
  await done;
  // 端末の空きが減っても自動で消されないよう頼んでおく（断られても保存はできている）
  void navigator.storage?.persist?.().catch(() => false);
  return { rank: faster + 1, prevBest, prevSeedBest };
}

/** 全部の記録をファイルに書き出す文字列にする */
export async function exportRecords(): Promise<{ text: string; count: number }> {
  const rows = await result<Row[]>((await open()).transaction('runs').objectStore('runs').getAll());
  const records = rows.map(({ uid: _uid, board: _board, ...run }) => run);
  return { text: JSON.stringify({ app: 'dopapuyo', format: 1, records }), count: records.length };
}

/** 書き出したファイルを読み込む。今ある記録は残し、増えた件数を返す */
export async function importRecords(text: string): Promise<number> {
  const incoming = parseBackup(text);
  const tx = (await open()).transaction('runs', 'readwrite');
  const done = finished(tx);
  const runs = tx.objectStore('runs');
  const before = await result(runs.count());
  for (const run of incoming) runs.put(toRow(run));
  const after = await result(runs.count());
  await done;
  return after - before;
}

/** すべて削除する。引っ越し前に localStorage へ残した分も消す */
export async function clearRecords(): Promise<void> {
  const tx = (await open()).transaction('runs', 'readwrite');
  const done = finished(tx);
  tx.objectStore('runs').clear();
  await done;
  for (const rule of [...OLD_RULES, RULE]) localStorage.removeItem(LEGACY_KEY(rule));
}
