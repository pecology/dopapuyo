import type { Timeline } from './game';

/** 1手ぶんのアニメーションがどこまで進んだか */
export interface TurnClock {
  /** アニメーションの中での経過時間（timeline と同じ単位） */
  elapsed: number;
  /** ここまで進めた現実の時刻 */
  at: number;
  /** タイムに数えない時間（連鎖していた現実の時間）の合計 */
  frozen: number;
}

/**
 * アニメーションを現実の時刻 now まで進める。
 * 設置の落下は等速で、タイムも進む。連鎖が始まってからは rate 倍速で進み、その間はタイムを止める（frozen に足す）。
 * 終わりまで進んだら、at は終わった瞬間の時刻で止まる（それより後の時間はタイムに数える）。
 */
export function advanceClock(clock: TurnClock, timeline: Timeline, now: number, rate: number): void {
  const falling = Math.min(Math.max(0, now - clock.at), Math.max(0, timeline.placeEnd - clock.elapsed));
  clock.elapsed += falling;
  clock.at += falling;
  if (clock.elapsed < timeline.placeEnd) return;

  const chaining = Math.min(Math.max(0, now - clock.at), Math.max(0, timeline.total - clock.elapsed) / rate);
  clock.elapsed = Math.min(timeline.total, clock.elapsed + chaining * rate);
  // 端数の誤差で終わりにわずかに届かないのを防ぐ
  if (timeline.total - clock.elapsed < 1e-6) clock.elapsed = timeline.total;
  clock.at += chaining;
  clock.frozen += chaining;
}
