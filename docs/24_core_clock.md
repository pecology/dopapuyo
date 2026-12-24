# src/core/clock.ts

1手のアニメーションを進める時計。**連鎖中はタイムを止める**ためのファイル。
連鎖の速さを変えたり早送りしたりすると、「アニメーションの中の時間」と「現実の時間」がずれるので、両方をここで管理する。

**L1–12**

```ts
 1 | import type { Timeline } from './game';
 2 | 
 3 | /** 1手ぶんのアニメーションがどこまで進んだか */
 4 | export interface TurnClock {
 5 |   /** アニメーションの中での経過時間（timeline と同じ単位） */
 6 |   elapsed: number;
 7 |   /** ここまで進めた現実の時刻 */
 8 |   at: number;
 9 |   /** タイムに数えない時間（連鎖していた現実の時間）の合計 */
10 |   frozen: number;
11 | }
12 | 
```

- `elapsed` … アニメーションの中での経過時間。時刻表（`Timeline`）と比べて「今どの場面か」を決めるのに使う。
- `at` … ここまで進めた現実の時刻。
- `frozen` … 連鎖していた現実の時間。この分をタイムから引く。

## 時計を進める advanceClock

**L13–23**

```ts
13 | /**
14 |  * アニメーションを現実の時刻 now まで進める。
15 |  * 設置の落下は等速で、タイムも進む。連鎖が始まってからは rate 倍速で進み、その間はタイムを止める（frozen に足す）。
16 |  * 終わりまで進んだら、at は終わった瞬間の時刻で止まる（それより後の時間はタイムに数える）。
17 |  */
18 | export function advanceClock(clock: TurnClock, timeline: Timeline, now: number, rate: number): void {
19 |   const falling = Math.min(Math.max(0, now - clock.at), Math.max(0, timeline.placeEnd - clock.elapsed));
20 |   clock.elapsed += falling;
21 |   clock.at += falling;
22 |   if (clock.elapsed < timeline.placeEnd) return;
23 | 
```

まず、置いたぷよが落ちる時間。速さは変わらず、タイムも進む。
`Math.min` で「前回からの時間」と「着地までの残り」の短いほうだけ進める。まだ着地していなければここで終わり。

**L24–30**

```ts
24 |   const chaining = Math.min(Math.max(0, now - clock.at), Math.max(0, timeline.total - clock.elapsed) / rate);
25 |   clock.elapsed = Math.min(timeline.total, clock.elapsed + chaining * rate);
26 |   // 端数の誤差で終わりにわずかに届かないのを防ぐ
27 |   if (timeline.total - clock.elapsed < 1e-6) clock.elapsed = timeline.total;
28 |   clock.at += chaining;
29 |   clock.frozen += chaining;
30 | }
```

着地した後が連鎖。
- 残りの演出を `rate` 倍速で見せるのにかかる現実の時間は「残り ÷ rate」。前回からの時間と比べて、短いほうだけ進める。
- 進めた時間は `frozen` に足す。タブを裏に回して長く間が空いても、止まるのは連鎖が終わるまでで、その後の時間はタイムに数える。
- 割り算と掛け算で出るごく小さな誤差で、終わりに届かなくなるのを防いでいる。
