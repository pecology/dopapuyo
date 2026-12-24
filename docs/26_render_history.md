# src/render/history.ts

記録のグラフを描くファイル。横軸が日付、縦軸がタイム。1回ごとの記録を点で、自己ベストの推移を線で描く。

**L1–15**

```ts
  1 | /** 記録のグラフに必要な項目 */
  2 | export interface HistoryPoint {
  3 |   timeMs: number;
  4 |   date: string;
  5 | }
  6 | 
  7 | const DAY = 86_400_000;
  8 | /** 縦軸の目盛りの間隔の候補（秒） */
  9 | const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 36000];
 10 | 
 11 | const RUN_COLOR = '#4f86f0';
 12 | const BEST_COLOR = '#c98f1a';
 13 | const TEXT_COLOR = '#9a94b8';
 14 | const SURFACE = '#1b1830';
 15 | 
```

グラフの色と、縦軸の目盛りに使う間隔の候補。青と金は、色覚の違いがあっても見分けられる組み合わせを確かめて選んでいる。

## 計算の部分

**L16–37**

```ts
 16 | /** 自己ベストを更新した記録だけを取り出す（points は日付順） */
 17 | export function bestSteps<T extends HistoryPoint>(points: T[]): T[] {
 18 |   let best = Infinity;
 19 |   return points.filter((p) => p.timeMs < best && ((best = p.timeMs), true));
 20 | }
 21 | 
 22 | /** min〜max を含む、切りのよい時間の目盛り（ミリ秒） */
 23 | export function timeTicks(min: number, max: number, count = 5): number[] {
 24 |   const span = Math.max(1000, max - min) / 1000;
 25 |   const step = (STEPS.find((s) => span / s <= count) ?? Math.ceil(span / count / 36000) * 36000) * 1000;
 26 |   const ticks: number[] = [];
 27 |   for (let t = Math.floor(min / step) * step; ; t += step) {
 28 |     ticks.push(t);
 29 |     if (t >= max) return ticks.length > 1 ? ticks : [...ticks, t + step];
 30 |   }
 31 | }
 32 | 
 33 | const clock = (ms: number) => {
 34 |   const s = Math.round(ms / 1000);
 35 |   return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
 36 | };
 37 | 
```

- `bestSteps` … 日付順に見て、それまでで一番速い記録だけを残す。
- `timeTicks` … 目盛りが5本くらいに収まる、切りのよい間隔（5秒、30秒、1分など）を選ぶ。
- `clock` … 目盛りの文字（`1:30` の形）。

## グラフ HistoryChart

**L38–66**

```ts
 38 | /**
 39 |  * 記録のグラフ。横軸が日付、縦軸がタイム（下ほど速い）。
 40 |  * 1回ごとの記録を点で、自己ベストの推移を階段状の線で描く。点は数万件でも描けるよう canvas に描く。
 41 |  */
 42 | export class HistoryChart<T extends HistoryPoint> {
 43 |   private all: T[] = [];
 44 |   private shown: { p: T; x: number; y: number }[] = [];
 45 |   private days: number | null = null;
 46 |   private selected = -1;
 47 | 
 48 |   constructor(
 49 |     private canvas: HTMLCanvasElement,
 50 |     private onSelect: (p: T | null) => void,
 51 |   ) {
 52 |     canvas.addEventListener('pointerdown', (e) => this.pick(e));
 53 |     canvas.addEventListener('pointermove', (e) => {
 54 |       if (e.pointerType === 'mouse' || e.buttons) this.pick(e);
 55 |     });
 56 |     canvas.addEventListener('keydown', (e) => {
 57 |       const step = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0;
 58 |       if (!step || !this.shown.length) return;
 59 |       e.preventDefault();
 60 |       e.stopPropagation();
 61 |       const from = this.selected < 0 ? this.shown.length - (step > 0 ? 1 : 0) : this.selected;
 62 |       this.select(Math.min(this.shown.length - 1, Math.max(0, from + step)));
 63 |     });
 64 |     new ResizeObserver(() => this.draw()).observe(canvas);
 65 |   }
 66 | 
```

指やマウスで点を選べる。キーボードでは左右の矢印キーで1回ずつ動く。`ResizeObserver` で、大きさが変わったら描き直す。

**L67–103**

```ts
 67 |   /** points は日付順。days は最近何日ぶんを出すか（null なら全部） */
 68 |   set(points: T[], days: number | null): void {
 69 |     this.all = points;
 70 |     this.days = days;
 71 |     this.selected = -1;
 72 |     this.draw();
 73 |     this.onSelect(null);
 74 |   }
 75 | 
 76 |   /** 今の期間に入っている記録の数 */
 77 |   get count(): number {
 78 |     return this.shown.length;
 79 |   }
 80 | 
 81 |   private pick(e: PointerEvent): void {
 82 |     const rect = this.canvas.getBoundingClientRect();
 83 |     const x = e.clientX - rect.left;
 84 |     const y = e.clientY - rect.top;
 85 |     let near = -1;
 86 |     let dist = 28 * 28;
 87 |     this.shown.forEach((s, i) => {
 88 |       const d = (s.x - x) ** 2 + (s.y - y) ** 2;
 89 |       if (d <= dist) {
 90 |         dist = d;
 91 |         near = i;
 92 |       }
 93 |     });
 94 |     if (near >= 0) this.select(near);
 95 |   }
 96 | 
 97 |   private select(i: number): void {
 98 |     if (i === this.selected) return;
 99 |     this.selected = i;
100 |     this.draw();
101 |     this.onSelect(this.shown[i]?.p ?? null);
102 |   }
103 | 
```

- `set` … 記録と期間を受け取って描き直す。
- `pick` … 触った位置から28px以内で、一番近い点を選ぶ。小さい点でも選びやすくするため。

### 描く範囲を決める draw

**L104–144**

```ts
104 |   private draw(): void {
105 |     const { width: w, height: h } = this.canvas.getBoundingClientRect();
106 |     if (!w || !h) return;
107 |     const dpr = Math.min(window.devicePixelRatio || 1, 2);
108 |     this.canvas.width = Math.round(w * dpr);
109 |     this.canvas.height = Math.round(h * dpr);
110 |     const g = this.canvas.getContext('2d')!;
111 |     g.scale(dpr, dpr);
112 | 
113 |     const now = Date.now();
114 |     const start = this.days === null ? -Infinity : now - this.days * DAY;
115 |     const at = (p: T) => Date.parse(p.date);
116 |     const visible = this.all.filter((p) => at(p) >= start);
117 |     this.shown = [];
118 |     if (!visible.length) return;
119 | 
120 |     // 期間の前に出したベストも、線の出発点として使う
121 |     const steps = bestSteps(this.all);
122 |     const before = steps.filter((p) => at(p) < start).at(-1);
123 | 
124 |     const x0 = this.days === null ? at(visible[0]) : start;
125 |     const x1 = Math.max(now, at(visible[visible.length - 1]), x0 + DAY);
126 |     let min = before?.timeMs ?? Infinity;
127 |     let max = before?.timeMs ?? 0;
128 |     for (const p of visible) {
129 |       min = Math.min(min, p.timeMs);
130 |       max = Math.max(max, p.timeMs);
131 |     }
132 |     const ticks = timeTicks(min, max);
133 |     const low = ticks[0];
134 |     const high = ticks[ticks.length - 1];
135 | 
136 |     const font = '"Chakra Petch", "Zen Kaku Gothic New", sans-serif';
137 |     g.font = `500 12px ${font}`;
138 |     const left = Math.ceil(Math.max(...ticks.map((t) => g.measureText(clock(t)).width))) + 10;
139 |     const right = w - 10;
140 |     const top = 10;
141 |     const bottom = h - 24;
142 |     const px = (t: number) => left + 6 + ((t - x0) / (x1 - x0)) * (right - left - 6);
143 |     const py = (ms: number) => bottom - ((ms - low) / (high - low)) * (bottom - top);
144 | 
```

期間に入る記録だけを取り出し、縦と横の範囲を決める。期間より前に出したベストも、線の出発点として使う。
`px` は日時を横の位置に、`py` はタイムを縦の位置に変える関数。速いタイムほど下になる。

**L145–171**

```ts
145 |     // 目盛り
146 |     g.fillStyle = TEXT_COLOR;
147 |     g.strokeStyle = 'rgba(180,170,230,0.12)';
148 |     g.lineWidth = 1;
149 |     g.textAlign = 'right';
150 |     g.textBaseline = 'middle';
151 |     for (const t of ticks) {
152 |       const y = Math.round(py(t)) + 0.5;
153 |       g.beginPath();
154 |       g.moveTo(left, y);
155 |       g.lineTo(right, y);
156 |       g.stroke();
157 |       g.fillText(clock(t), left - 6, y);
158 |     }
159 |     const n = w < 420 ? 3 : 5;
160 |     const long = x1 - x0 > 300 * DAY;
161 |     g.textBaseline = 'top';
162 |     let lastLabel = '';
163 |     for (let i = 0; i < n; i++) {
164 |       const d = new Date(x0 + ((x1 - x0) * i) / (n - 1));
165 |       const label = long ? `${d.getFullYear()}/${d.getMonth() + 1}` : `${d.getMonth() + 1}/${d.getDate()}`;
166 |       if (label === lastLabel) continue;
167 |       lastLabel = label;
168 |       g.textAlign = i === 0 ? 'left' : i === n - 1 ? 'right' : 'center';
169 |       g.fillText(label, px(d.getTime()), bottom + 8);
170 |     }
171 | 
```

横線と、縦軸・横軸の文字。期間が長いときは「2026/12」、短いときは「12/24」の形にし、同じ文字が並ぶときは省く。

**L172–204**

```ts
172 |     for (const p of visible) this.shown.push({ p, x: px(at(p)), y: py(p.timeMs) });
173 |     const line: [number, number][] = before ? [[px(x0), py(before.timeMs)]] : [];
174 |     for (const p of steps.filter((q) => at(q) >= start)) {
175 |       const x = px(at(p));
176 |       if (line.length) line.push([x, line[line.length - 1][1]]);
177 |       line.push([x, py(p.timeMs)]);
178 |     }
179 |     line.push([px(x1), line[line.length - 1][1]]);
180 | 
181 |     // 少ないときは点を上に、多いときは埋もれないよう線を上に描く
182 |     const many = visible.length > 400;
183 |     if (!many) this.drawBest(g, line);
184 |     this.drawRuns(g, many);
185 |     if (many) this.drawBest(g, line);
186 | 
187 |     const s = this.shown[this.selected];
188 |     if (s) {
189 |       g.strokeStyle = 'rgba(255,255,255,0.35)';
190 |       g.lineWidth = 1;
191 |       g.beginPath();
192 |       g.moveTo(s.x, top);
193 |       g.lineTo(s.x, bottom);
194 |       g.stroke();
195 |       g.fillStyle = '#ffffff';
196 |       g.strokeStyle = SURFACE;
197 |       g.lineWidth = 2;
198 |       g.beginPath();
199 |       g.arc(s.x, s.y, 6, 0, Math.PI * 2);
200 |       g.fill();
201 |       g.stroke();
202 |     }
203 |   }
204 | 
```

点と線の位置を求めて描く。線は、更新した日に下がる**階段**の形にする。
記録が少ないときは点を上に、多いときは線が埋もれないよう線を上に描く。最後に、選んだ点へ縦線と白い印を付ける。

**L205–229**

```ts
205 |   /** 1回ごとの記録。多いときは小さく薄くして、重なりの濃さで分布が見えるようにする */
206 |   private drawRuns(g: CanvasRenderingContext2D, many: boolean): void {
207 |     g.fillStyle = RUN_COLOR;
208 |     g.globalAlpha = many ? 0.5 : 1;
209 |     for (const { x, y } of this.shown) {
210 |       g.beginPath();
211 |       g.arc(x, y, many ? 2 : 4, 0, Math.PI * 2);
212 |       g.fill();
213 |     }
214 |     g.globalAlpha = 1;
215 |   }
216 | 
217 |   /** 自己ベストの推移。点と重なっても見えるよう、背景色の縁を付ける */
218 |   private drawBest(g: CanvasRenderingContext2D, line: [number, number][]): void {
219 |     g.beginPath();
220 |     line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
221 |     g.lineJoin = 'round';
222 |     g.strokeStyle = SURFACE;
223 |     g.lineWidth = 5;
224 |     g.stroke();
225 |     g.strokeStyle = BEST_COLOR;
226 |     g.lineWidth = 2;
227 |     g.stroke();
228 |   }
229 | }
```

- `drawRuns` … 点。400回を超えたら小さく半透明にする。重なったところが濃く見え、どのタイムが多いか分かる。
- `drawBest` … 自己ベストの線。背景色の太い線を先に引き、点の上でも見えるようにする。
