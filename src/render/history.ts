/** 記録のグラフに必要な項目 */
export interface HistoryPoint {
  timeMs: number;
  date: string;
}

const DAY = 86_400_000;
/** 縦軸の目盛りの間隔の候補（秒） */
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18000, 36000];

const RUN_COLOR = '#4f86f0';
const BEST_COLOR = '#c98f1a';
const TEXT_COLOR = '#9a94b8';
const SURFACE = '#1b1830';

/** 自己ベストを更新した記録だけを取り出す（points は日付順） */
export function bestSteps<T extends HistoryPoint>(points: T[]): T[] {
  let best = Infinity;
  return points.filter((p) => p.timeMs < best && ((best = p.timeMs), true));
}

/** min〜max を含む、切りのよい時間の目盛り（ミリ秒） */
export function timeTicks(min: number, max: number, count = 5): number[] {
  const span = Math.max(1000, max - min) / 1000;
  const step = (STEPS.find((s) => span / s <= count) ?? Math.ceil(span / count / 36000) * 36000) * 1000;
  const ticks: number[] = [];
  for (let t = Math.floor(min / step) * step; ; t += step) {
    ticks.push(t);
    if (t >= max) return ticks.length > 1 ? ticks : [...ticks, t + step];
  }
}

const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/**
 * 記録のグラフ。横軸が日付、縦軸がタイム（下ほど速い）。
 * 1回ごとの記録を点で、自己ベストの推移を階段状の線で描く。点は数万件でも描けるよう canvas に描く。
 */
export class HistoryChart<T extends HistoryPoint> {
  private all: T[] = [];
  private shown: { p: T; x: number; y: number }[] = [];
  private days: number | null = null;
  private selected = -1;

  constructor(
    private canvas: HTMLCanvasElement,
    private onSelect: (p: T | null) => void,
  ) {
    canvas.addEventListener('pointerdown', (e) => this.pick(e));
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse' || e.buttons) this.pick(e);
    });
    canvas.addEventListener('keydown', (e) => {
      const step = e.code === 'ArrowRight' ? 1 : e.code === 'ArrowLeft' ? -1 : 0;
      if (!step || !this.shown.length) return;
      e.preventDefault();
      e.stopPropagation();
      const from = this.selected < 0 ? this.shown.length - (step > 0 ? 1 : 0) : this.selected;
      this.select(Math.min(this.shown.length - 1, Math.max(0, from + step)));
    });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }

  /** points は日付順。days は最近何日ぶんを出すか（null なら全部） */
  set(points: T[], days: number | null): void {
    this.all = points;
    this.days = days;
    this.selected = -1;
    this.draw();
    this.onSelect(null);
  }

  /** 今の期間に入っている記録の数 */
  get count(): number {
    return this.shown.length;
  }

  private pick(e: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let near = -1;
    let dist = 28 * 28;
    this.shown.forEach((s, i) => {
      const d = (s.x - x) ** 2 + (s.y - y) ** 2;
      if (d <= dist) {
        dist = d;
        near = i;
      }
    });
    if (near >= 0) this.select(near);
  }

  private select(i: number): void {
    if (i === this.selected) return;
    this.selected = i;
    this.draw();
    this.onSelect(this.shown[i]?.p ?? null);
  }

  private draw(): void {
    const { width: w, height: h } = this.canvas.getBoundingClientRect();
    if (!w || !h) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    const g = this.canvas.getContext('2d')!;
    g.scale(dpr, dpr);

    const now = Date.now();
    const start = this.days === null ? -Infinity : now - this.days * DAY;
    const at = (p: T) => Date.parse(p.date);
    const visible = this.all.filter((p) => at(p) >= start);
    this.shown = [];
    if (!visible.length) return;

    // 期間の前に出したベストも、線の出発点として使う
    const steps = bestSteps(this.all);
    const before = steps.filter((p) => at(p) < start).at(-1);

    const x0 = this.days === null ? at(visible[0]) : start;
    const x1 = Math.max(now, at(visible[visible.length - 1]), x0 + DAY);
    let min = before?.timeMs ?? Infinity;
    let max = before?.timeMs ?? 0;
    for (const p of visible) {
      min = Math.min(min, p.timeMs);
      max = Math.max(max, p.timeMs);
    }
    const ticks = timeTicks(min, max);
    const low = ticks[0];
    const high = ticks[ticks.length - 1];

    const font = '"Chakra Petch", "Zen Kaku Gothic New", sans-serif';
    g.font = `500 12px ${font}`;
    const left = Math.ceil(Math.max(...ticks.map((t) => g.measureText(clock(t)).width))) + 10;
    const right = w - 10;
    const top = 10;
    const bottom = h - 24;
    const px = (t: number) => left + 6 + ((t - x0) / (x1 - x0)) * (right - left - 6);
    const py = (ms: number) => bottom - ((ms - low) / (high - low)) * (bottom - top);

    // 目盛り
    g.fillStyle = TEXT_COLOR;
    g.strokeStyle = 'rgba(180,170,230,0.12)';
    g.lineWidth = 1;
    g.textAlign = 'right';
    g.textBaseline = 'middle';
    for (const t of ticks) {
      const y = Math.round(py(t)) + 0.5;
      g.beginPath();
      g.moveTo(left, y);
      g.lineTo(right, y);
      g.stroke();
      g.fillText(clock(t), left - 6, y);
    }
    const n = w < 420 ? 3 : 5;
    const long = x1 - x0 > 300 * DAY;
    g.textBaseline = 'top';
    let lastLabel = '';
    for (let i = 0; i < n; i++) {
      const d = new Date(x0 + ((x1 - x0) * i) / (n - 1));
      const label = long ? `${d.getFullYear()}/${d.getMonth() + 1}` : `${d.getMonth() + 1}/${d.getDate()}`;
      if (label === lastLabel) continue;
      lastLabel = label;
      g.textAlign = i === 0 ? 'left' : i === n - 1 ? 'right' : 'center';
      g.fillText(label, px(d.getTime()), bottom + 8);
    }

    for (const p of visible) this.shown.push({ p, x: px(at(p)), y: py(p.timeMs) });
    const line: [number, number][] = before ? [[px(x0), py(before.timeMs)]] : [];
    for (const p of steps.filter((q) => at(q) >= start)) {
      const x = px(at(p));
      if (line.length) line.push([x, line[line.length - 1][1]]);
      line.push([x, py(p.timeMs)]);
    }
    line.push([px(x1), line[line.length - 1][1]]);

    // 少ないときは点を上に、多いときは埋もれないよう線を上に描く
    const many = visible.length > 400;
    if (!many) this.drawBest(g, line);
    this.drawRuns(g, many);
    if (many) this.drawBest(g, line);

    const s = this.shown[this.selected];
    if (s) {
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(s.x, top);
      g.lineTo(s.x, bottom);
      g.stroke();
      g.fillStyle = '#ffffff';
      g.strokeStyle = SURFACE;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(s.x, s.y, 6, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
  }

  /** 1回ごとの記録。多いときは小さく薄くして、重なりの濃さで分布が見えるようにする */
  private drawRuns(g: CanvasRenderingContext2D, many: boolean): void {
    g.fillStyle = RUN_COLOR;
    g.globalAlpha = many ? 0.5 : 1;
    for (const { x, y } of this.shown) {
      g.beginPath();
      g.arc(x, y, many ? 2 : 4, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  }

  /** 自己ベストの推移。点と重なっても見えるよう、背景色の縁を付ける */
  private drawBest(g: CanvasRenderingContext2D, line: [number, number][]): void {
    g.beginPath();
    line.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.lineJoin = 'round';
    g.strokeStyle = SURFACE;
    g.lineWidth = 5;
    g.stroke();
    g.strokeStyle = BEST_COLOR;
    g.lineWidth = 2;
    g.stroke();
  }
}
