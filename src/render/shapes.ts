import { LINK_DOWN, LINK_LEFT, LINK_RIGHT, LINK_UP } from '../core/bonds';

/** マスの中心を (0, 0)、1マスの幅を 1 とした点 */
export type Point = [number, number];

/** 種から決まった順に 0〜1 の数を出す乱数（同じ種なら同じ形になる） */
export function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 結晶の角がマスの外へはみ出してよい長さ */
export const OVERHANG = 0.16;

/** 結晶の外形。seam はその点から次の点までが、隣とつながる継ぎ目か */
export interface Outline {
  points: Point[];
  seam: boolean[];
}

/**
 * いびつな結晶の外形を乱数で作る。
 * つながっている側はマスの端より少し先まで伸ばして隣と噛み合わせ、
 * つながっていない側は、とがった角をばらばらの長さで突き出させる。
 */
export function crystalOutline(mask: number, rand: () => number): Outline {
  const between = (a: number, b: number) => a + (b - a) * rand();
  const points: Point[] = [];
  const seam: boolean[] = [];
  [LINK_RIGHT, LINK_DOWN, LINK_LEFT, LINK_UP].forEach((bit, side, all) => {
    // 右向きの座標で作ってから、辺の向きに回す
    const add = (far: number, w: number, isSeam = false) => {
      const [x, y] = [far, w];
      points.push(side === 0 ? [x, y] : side === 1 ? [-y, x] : side === 2 ? [-x, -y] : [y, -x]);
      seam.push(isSeam);
    };
    const linked = (mask & bit) !== 0;
    if (linked) {
      add(0.52, -between(0.3, 0.42), true);
      add(0.52, between(0.3, 0.42));
    } else {
      // 1本の長い角と、その横の短い角
      const tip = between(-0.2, 0.2);
      const long = between(0.47, 0.5 + OVERHANG);
      const flip = rand() < 0.5 ? -1 : 1;
      const spikes: Point[] = [
        [between(0.35, 0.42), tip - 0.13],
        [long, tip],
        [between(0.34, 0.4), tip + 0.1],
      ];
      if (rand() < 0.6) spikes.push([between(0.42, 0.5), tip + between(0.15, 0.2)]);
      const placed = flip > 0 ? spikes : spikes.map(([f, w]): Point => [f, -w]).reverse();
      for (const [f, w] of placed) add(f, w);
    }
    // 次の辺との間の角。両方つながっていれば、すき間が空かないよう外へ寄せる
    const next = (mask & all[(side + 1) % 4]) !== 0;
    const c = linked && next ? between(0.4, 0.47) : between(0.28, 0.39);
    add(c + between(-0.03, 0.03), c + between(-0.03, 0.03));
  });
  return { points, seam };
}

/**
 * ガラスの割れ方を乱数で作る。中心から少しずれた1点からひびが放射状に走り、
 * 途中でもう1周割れて、内側は三角形、外側は四角形の破片になる。
 */
export function shatter(rand: () => number): Point[][] {
  const cx = (rand() - 0.5) * 0.26;
  const cy = (rand() - 0.5) * 0.26;
  const rays = 7 + Math.floor(rand() * 3);
  const inner: Point[] = [];
  const outer: Point[] = [];
  const turn = rand() * Math.PI * 2;
  for (let i = 0; i < rays; i++) {
    const a = turn + ((i + (rand() - 0.5) * 0.7) / rays) * Math.PI * 2;
    // 外側の点は宝石の縁の上に置く
    const edge: Point = [Math.cos(a) * 0.46, Math.sin(a) * 0.46];
    const k = 0.2 + rand() * 0.55;
    outer.push(edge);
    inner.push([cx + (edge[0] - cx) * k, cy + (edge[1] - cy) * k]);
  }
  const shards: Point[][] = [];
  for (let i = 0; i < rays; i++) {
    const j = (i + 1) % rays;
    shards.push([[cx, cy], inner[i], inner[j]], [inner[i], outer[i], outer[j], inner[j]]);
  }
  return shards;
}

export function centroid(points: Point[]): Point {
  const n = points.length;
  return [points.reduce((s, p) => s + p[0], 0) / n, points.reduce((s, p) => s + p[1], 0) / n];
}
