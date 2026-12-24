/** 1マスの幅を 1 とした点。x は右、y は下が正。整数の座標がマスの中心 */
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
export const OVERHANG = 0.1;
/** 結晶の辺を、マスの端からどれだけ内側に置くか。違う色どうしのすき間と、くぼみの切り込みになる */
const INSET = 0.05;

/**
 * つながったマス全体を包む、カットした結晶の外形を作る。
 * マスの集まりの外周をたどり、辺はまっすぐ通し、出っ張った角は斜めに落とし、くぼんだ角は直角に切り込む。
 * 先端の辺だけ、真ん中を少しとがらせる。乱数は、角の落とし方ととがり具合を少し変えるのに使う。
 * 穴のあいた形では、外周と穴のふちで2つ以上の線になる。
 */
export function crystalOutline(cells: Point[], rand: () => number): Point[][] {
  const between = (...[a, b]: number[]) => a + (b - a) * rand();
  const has = new Set(cells.map(([x, y]) => `${x},${y}`));
  // 隣にマスがない辺だけを、右回りの矢印として集める。dir は 0=右 1=下 2=左 3=上へ進む向き
  const edges = new Map<string, { from: Point; dir: number }[]>();
  for (const [x, y] of cells) {
    const around: [number, number, Point][] = [
      [0, -1, [x - 0.5, y - 0.5]],
      [1, 0, [x + 0.5, y - 0.5]],
      [0, 1, [x + 0.5, y + 0.5]],
      [-1, 0, [x - 0.5, y + 0.5]],
    ];
    around.forEach(([dx, dy, from], dir) => {
      if (has.has(`${x + dx},${y + dy}`)) return;
      edges.set(`${from}`, [...(edges.get(`${from}`) ?? []), { from, dir }]);
    });
  }
  const step: Point[] = [[1, 0], [0, 1], [-1, 0], [0, -1]]; // prettier-ignore
  const single = cells.length === 1;
  const loops: Point[][] = [];
  while (edges.size) {
    // 矢印の先をつないで1周する。角どうしで接する所では右へ曲がり、同じマスのふちに沿い続ける
    const loop: { from: Point; dir: number }[] = [];
    let at = [...edges.keys()][0];
    let dir = 0;
    for (let out = edges.get(at); out; out = edges.get(at)) {
      const turn = (d: number) => (d - dir + 5) % 4; // 右折 = 2, 直進 = 1, 左折 = 0
      const next = out.reduce((a, b) => (turn(b.dir) > turn(a.dir) ? b : a));
      if (out.length === 1) edges.delete(at);
      else edges.set(at, out.filter((e) => e !== next)); // prettier-ignore
      loop.push(next);
      dir = next.dir;
      at = `${[next.from[0] + step[dir][0], next.from[1] + step[dir][1]]}`;
      if (at === `${loop[0].from}`) break;
    }
    // まっすぐ続く矢印を1本の辺にまとめる（マスの境目は形に出さない）
    const start = loop.findIndex((e, i) => e.dir !== loop[(i + loop.length - 1) % loop.length].dir);
    const sides: { from: Point; dir: number; length: number }[] = [];
    for (const e of [...loop.slice(start), ...loop.slice(0, start)]) {
      const last = sides[sides.length - 1];
      if (last?.dir === e.dir) last.length++;
      else sides.push({ ...e, length: 1 });
    }

    const convex = (i: number) => {
      const n = sides.length;
      return (sides[(i + n) % n].dir - sides[(i + n - 1) % n].dir + 4) % 4 === 1;
    };
    const points: Point[] = [];
    sides.forEach(({ from, dir: d, length }, i) => {
      const [nx, ny] = step[(d + 3) % 4]; // この辺の外向き
      const put = (along: number, out: number) =>
        points.push([from[0] + step[d][0] * along + nx * out, from[1] + step[d][1] * along + ny * out]);
      const bevel = () => INSET + (single ? between(0.16, 0.32) : between(0.12, 0.33));
      // 辺の始まり。出っ張った角なら斜めに落とした先から、くぼみなら切り込みの奥の1点から
      if (convex(i)) put(bevel(), -INSET);
      else put(-INSET, -INSET);
      // 両端が出っ張った長さ1の辺は、結晶の先端
      if (convex(i) && convex(i + 1)) {
        if (length === 1 && !single) put(between(0.4, 0.6), between(0.03, OVERHANG));
        put(length - bevel(), -INSET);
      } else if (convex(i + 1)) put(length - bevel(), -INSET);
    });
    loops.push(points);
  }
  return loops;
}

/** 外形を内側へ width だけ縮めた形。点の数と順番は同じ（縁の斜めの面を作るのに使う） */
export function inset(points: Point[], width: number): Point[] {
  const n = points.length;
  return points.map((p, i): Point => {
    const normal = (a: Point, b: Point): Point => {
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
    };
    const [ax, ay] = normal(points[(i + n - 1) % n], p);
    const [bx, by] = normal(p, points[(i + 1) % n]);
    // 隣り合う2辺をどちらも width だけ内側へずらしたときの交点
    const k = width / Math.max(0.4, 1 + ax * bx + ay * by);
    return [p[0] + (ax + bx) * k, p[1] + (ay + by) * k];
  });
}

/**
 * 面が集まる点。基本はかたまりの重心で、周りに radius だけ余裕を取る。
 * L字のように重心がくぼみに近すぎる形では、余裕が取れるまで一番近いマスの中心へ寄せる。
 */
export function crystalCore(cells: Point[], radius = 0): Point {
  const [cx, cy] = centroid(cells);
  const far = ([x, y]: Point) => Math.max(Math.abs(x - cx), Math.abs(y - cy));
  const near = cells.reduce((a, b) => (far(b) < far(a) ? b : a));
  const inside = (x: number, y: number) =>
    cells.some((c) => Math.abs(c[0] - x) <= 0.5 + 1e-9 && Math.abs(c[1] - y) <= 0.5 + 1e-9);
  for (let t = 0; t < 1; t += 0.05) {
    const x = cx + (near[0] - cx) * t;
    const y = cy + (near[1] - cy) * t;
    const corners = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j): Point => [x + i * radius, y + j * radius]));
    if (corners.every(([a, b]) => inside(a, b))) return [x, y];
  }
  return near;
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
