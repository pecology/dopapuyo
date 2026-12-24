export type ControlScheme = 'arrow' | 'direct';
export type SpawnMode = 'reset' | 'keep';
/** タッチ操作: 片手（タップ列＋フリック）／両手（左で列・右で向き）／ボタン（置き方22パターンのボタン）／スワイプ（左右で列・上下スワイプで設置・左右半分のタップで回転） */
export type TouchScheme = 'single' | 'twohand' | 'buttons' | 'swipe';

export interface Options {
  controlScheme: ControlScheme;
  /** 置いた後の次ペアの列（3列目に戻す／引き継ぐ） */
  spawnCol: SpawnMode;
  /** 置いた後の次ペアの子ぷよの向き（上に戻す／引き継ぐ） */
  spawnRot: SpawnMode;
  touchScheme: TouchScheme;
  /** フリック判定のしきい値（px） */
  flickThreshold: number;
  /** 両手モード・スワイプ方式で1列動かすのに必要なスワイプ距離（px） */
  columnStep: number;
  /** 連鎖の速さ（倍率）。連鎖中はタイムが止まるので、記録の有利不利には関係しない */
  chainSpeed: number;
  /** 色を形でも見分けられるよう、ぷよに印を付けるか */
  gemMarks: boolean;
  /** 効果音の音量 0〜1 */
  sfxVolume: number;
}

const OPTIONS_KEY = 'dopapuyo.options.v1';

export const DEFAULT_OPTIONS: Options = {
  controlScheme: 'arrow',
  spawnCol: 'reset',
  spawnRot: 'reset',
  touchScheme: 'single',
  flickThreshold: 24,
  columnStep: 32,
  chainSpeed: 1,
  gemMarks: false,
  sfxVolume: 0.7,
};

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 保存できない環境（プライベートモードなど）では保存しない
  }
}

export function loadOptions(): Options {
  const saved = read<Partial<Options> & { spawnMode?: SpawnMode }>(OPTIONS_KEY, {});
  // 列と向きを別々に設定できるようになる前の保存形式（spawnMode が両方を兼ねていた）
  const { spawnMode, ...rest } = saved;
  const legacy = spawnMode ? { spawnCol: spawnMode, spawnRot: spawnMode } : {};
  return { ...DEFAULT_OPTIONS, ...legacy, ...rest };
}

export function saveOptions(o: Options): void {
  write(OPTIONS_KEY, o);
}
