/**
 * 宝石ぷよの描画。色ごとにカット（面の数）を変えて、色だけでなく形でも見分けられるようにする。
 * 色数を増やしても破綻しないよう、6色目以降は既存の色を回転させて使う。
 */

import { OVERHANG, crystalCore, crystalOutline, inset, seeded, type Point } from './shapes';

export interface GemStyle {
  name: string;
  light: string;
  mid: string;
  dark: string;
  /** 見分け用の印の角の数。カットの面の数（この2倍）にも使う */
  facets: number;
  /** 最初の面の向き（ラジアン） */
  turn: number;
}

export const GEMS: GemStyle[] = [
  { name: 'ruby', light: '#ff8aa3', mid: '#e0234b', dark: '#5c0719', facets: 8, turn: Math.PI / 8 },
  { name: 'emerald', light: '#8af5c6', mid: '#12b878', dark: '#033f26', facets: 4, turn: 0 },
  { name: 'sapphire', light: '#93c0ff', mid: '#2f66e8', dark: '#0a1d5c', facets: 3, turn: -Math.PI / 2 },
  { name: 'topaz', light: '#ffe9a3', mid: '#f0b41e', dark: '#6b4100', facets: 6, turn: 0 },
  { name: 'amethyst', light: '#e2bdff', mid: '#9a4de6', dark: '#33105e', facets: 5, turn: -Math.PI / 2 },
];

export function gemStyle(color: number): GemStyle {
  return GEMS[color % GEMS.length];
}

/** つながった結晶の形の種類の数（つながり方ごと） */
export const CRYSTAL_VARIANTS = 12;
/** 覚えておく絵の上限。形の種類が多いので、古いものから捨てる */
const CACHE_LIMIT = 200;
const cache = new Map<string, Crystal>();
/** 色を形でも見分けられるよう、中央に角の数の違う印を付けるか */
let marks = false;

export function setGemMarks(on: boolean): void {
  if (on !== marks) cache.clear();
  marks = on;
}

/** 結晶の周りににじむ光の幅（マス単位） */
const GLOW = 0.1;

export interface Crystal {
  image: HTMLCanvasElement;
  /** 絵の周りの余白（マス単位）。角がマスからはみ出すぶん */
  margin: number;
  /** 余白を除いた大きさ（マス単位） */
  cols: number;
  rows: number;
}

/**
 * 同じ色でつながったかたまり1つぶんの結晶。1個だけのぷよも、小さな結晶として同じ描き方をする。
 * 縁に斜めの面を1周つけ、その内側を、重心から放射状に広がる大きな面で割る。
 * cells は左上を (0, 0) とするマスの並び、size は1マスの実ピクセル、variant は形の番号。
 */
export function crystalSprite(color: number, cells: Point[], variant: number, size: number): Crystal {
  const key = `${color}/${variant}@${size}:${cells.map(String).sort().join(' ')}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const margin = OVERHANG + GLOW;
  const cols = Math.max(...cells.map((c) => c[0])) + 1;
  const rows = Math.max(...cells.map((c) => c[1])) + 1;
  const image = document.createElement('canvas');
  image.width = Math.ceil((cols + margin * 2) * size);
  image.height = Math.ceil((rows + margin * 2) * size);
  const g = image.getContext('2d')!;
  const st = gemStyle(color);
  const rand = seeded(variant * 977 + cells.length * 131 + color * 17 + 5);
  const loops = crystalOutline(cells, rand);
  // 面が集まる点。L字のくぼみに寄りすぎないよう、周りに少し余裕を取る
  const [cx, cy] = crystalCore(cells, 0.2);
  // 以降は1マスを 1 とした座標で描く
  g.scale(size, size);
  g.translate(margin + 0.5, margin + 0.5);
  const px = Math.max(1 / size, 0.02);
  const trace = (points: Point[]) => {
    points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
  };
  const shape = (paths: Point[][]) => {
    g.beginPath();
    paths.forEach(trace);
  };
  // a から b へ進む辺の、外側を向いた面の明るさ（-1〜1）。左上を向くほど明るい
  const light = (a: Point, b: Point) => {
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    return (dx - dy) / (Math.hypot(dx, dy) || 1) / Math.SQRT2;
  };
  const facet = (points: Point[], lit: number, strength: number) => {
    g.globalAlpha = Math.min(1, Math.abs(lit)) * strength;
    g.fillStyle = lit > 0 ? '#ffffff' : st.dark;
    shape([points]);
    g.fill();
    g.globalAlpha = 1;
  };
  const pairs = (points: Point[]) => points.map((a, i): [Point, Point] => [a, points[(i + 1) % points.length]]);
  // 縁の内側の形と、その内側の平らな上面
  const inner = loops.map((points) => inset(points, 0.09));
  const top = loops.map((points) => inset(points, 0.21));

  // 地の色。かたまり全体に1つの明暗をつけ、縁から同じ色の光をにじませる
  const body = g.createLinearGradient(-0.5, -0.5, cols - 0.5, rows - 0.5);
  body.addColorStop(0, st.light);
  body.addColorStop(0.22, st.mid);
  body.addColorStop(0.6, st.mid);
  body.addColorStop(1, st.dark);
  g.fillStyle = st.mid;
  g.shadowColor = st.mid;
  g.shadowBlur = GLOW * size;
  shape(loops);
  g.fill();
  g.shadowBlur = 0;
  g.globalAlpha = 0.8;
  g.fillStyle = body;
  g.fill();
  g.globalAlpha = 1;

  // 中: 重心から縁へ広がる大きな面
  g.save();
  shape(inner);
  g.clip();
  const far = cols + rows;
  const cuts = st.facets * 2;
  // 等間隔だと風車のように見えるので、面の境目の角度を少しずつずらす
  const angles = Array.from({ length: cuts }, (_, i) => st.turn + ((i + (rand() - 0.5) * 0.45) / cuts) * Math.PI * 2);
  const ray = (i: number): Point => {
    const a = angles[i % cuts];
    return [cx + Math.cos(a) * far, cy + Math.sin(a) * far];
  };
  // 縁とは明るさを逆にして、くり抜いたような奥行きを出す。隣の面とは交互に明暗をつける
  const lits = angles.map((_, i) => -0.4 * light(ray(i), ray(i + 1)) + (i % 2 ? 0.34 : -0.42) + (rand() - 0.5) * 0.3);
  const fan = (shift: number, strength: number) =>
    lits.forEach((_, i) => facet([[cx, cy], ray(i), ray(i + 1)], lits[(i + shift) % cuts], strength));
  fan(0, 0.75);
  // 上面は明暗を1つずらして弱く重ねる。段の境目で光が折れ曲がって見える
  g.save();
  shape(top);
  g.clip();
  g.fillStyle = st.mid;
  g.globalAlpha = 0.72;
  g.fill();
  g.globalAlpha = 1;
  fan(1, 0.5);
  g.restore();
  // 奥で光っているような明るさ
  const reach = 0.35 + 0.12 * cells.length;
  const deep = g.createRadialGradient(cx, cy, 0, cx, cy, reach);
  deep.addColorStop(0, st.light);
  deep.addColorStop(1, 'rgba(255,255,255,0)');
  g.globalAlpha = 0.4;
  g.fillStyle = deep;
  g.fillRect(-1, -1, cols + 1, rows + 1);
  // 斜めに走る光の帯。太いものと細いものを並べる
  g.globalAlpha = 0.14;
  g.fillStyle = '#ffffff';
  const slide = cx + cy - 0.42 + (rand() - 0.5) * 0.1;
  for (const [at, width] of [
    [slide, 0.2],
    [slide + 0.28, 0.06],
  ]) {
    shape([[[at + far, -far], [at + width + far, -far], [at + width - far, far], [at - far, far]]]); // prettier-ignore
    g.fill();
  }
  g.restore();

  // 縁: 外形と内側の形の間を、辺ごとの斜めの面で埋める。左上は光り、右下は沈む
  loops.forEach((points, k) =>
    pairs(points).forEach(([a, b], i) => {
      facet([a, b, inner[k][(i + 1) % points.length], inner[k][i]], light(a, b), 0.85);
    }),
  );
  // 上面のふち。左上の辺だけ強く光らせる
  g.lineWidth = px * 0.8;
  for (const [a, b] of top.flatMap(pairs)) {
    g.strokeStyle = `rgba(255,255,255,${(0.35 + 0.5 * Math.max(0, light(a, b))).toFixed(2)})`;
    g.beginPath();
    g.moveTo(...a);
    g.lineTo(...b);
    g.stroke();
  }
  g.strokeStyle = 'rgba(255,255,255,0.4)';
  g.lineWidth = px * 0.7;
  shape(inner);
  loops.forEach((points, k) =>
    points.forEach(([x, y], i) => {
      g.moveTo(x, y);
      g.lineTo(...inner[k][i]);
    }),
  );
  g.stroke();

  if (marks) {
    const r = Math.min(0.32, 0.18 + 0.03 * cells.length);
    const mark = Array.from({ length: st.facets }, (_, i): Point => {
      const a = st.turn + (i / st.facets) * Math.PI * 2;
      return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
    });
    shape([mark]);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fill();
    g.strokeStyle = st.dark;
    g.lineWidth = px * 2;
    g.stroke();
  }

  // 縁取り
  g.lineJoin = 'miter';
  g.strokeStyle = st.dark;
  g.lineWidth = px * 1.4;
  shape(loops);
  g.stroke();

  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  const crystal = { image, margin, cols, rows };
  cache.set(key, crystal);
  return crystal;
}

/** 1個だけのぷよの絵。どこに出ても同じ形にする */
export const gemSprite = (color: number, size: number): Crystal => crystalSprite(color, [[0, 0]], 0, size);

/** 4方向のきらめき（スパークル） */
export function drawSparkle(g: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number): void {
  if (alpha <= 0) return;
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = '#ffffff';
  g.beginPath();
  const s = size;
  const w = size * 0.18;
  g.moveTo(x, y - s);
  g.quadraticCurveTo(x + w, y - w, x + s, y);
  g.quadraticCurveTo(x + w, y + w, x, y + s);
  g.quadraticCurveTo(x - w, y + w, x - s, y);
  g.quadraticCurveTo(x - w, y - w, x, y - s);
  g.fill();
  g.restore();
}

export function clearGemCache(): void {
  cache.clear();
}
