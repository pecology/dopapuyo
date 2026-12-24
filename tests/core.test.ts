import { describe, expect, it } from 'vitest';
import { bondKey, findFusions, splitGroups } from '../src/core/bonds';
import { resolveChain } from '../src/core/chain';
import { advanceClock } from '../src/core/clock';
import { Field, clampPlacement } from '../src/core/field';
import { Game, buildTimeline } from '../src/core/game';
import { chainBonus, colorBonus, linkBonus, stepScore } from '../src/core/scoring';
import { generateTsumo } from '../src/core/tsumo';
import { CONFIG } from '../src/config';
import { parseBackup, parseLegacy, parseRun } from '../src/records';
import { bestSteps, timeTicks } from '../src/render/history';
import { OVERHANG, crystalCore, crystalOutline, inset, seeded, shatter, type Point } from '../src/render/shapes';

describe('scoring', () => {
  it('bonus tables follow the esports (Tsu) rules', () => {
    expect([1, 2, 3, 4, 5, 19].map(chainBonus)).toEqual([0, 8, 16, 32, 64, 512]);
    expect([4, 5, 10, 11, 20].map(linkBonus)).toEqual([0, 2, 7, 10, 10]);
    expect([1, 2, 3, 4, 5].map(colorBonus)).toEqual([0, 3, 6, 12, 24]);
  });

  it('single 4-group 1-chain scores 40 (zero bonus counts as 1)', () => {
    expect(stepScore(1, [4], 1)).toBe(40);
  });

  it('combines chain, link and color bonuses', () => {
    expect(stepScore(2, [4], 1)).toBe(4 * 10 * 8);
    expect(stepScore(1, [5], 1)).toBe(5 * 10 * 2);
    expect(stepScore(1, [4, 4], 2)).toBe(8 * 10 * 3);
    expect(stepScore(3, [4, 6], 2)).toBe(10 * 10 * (16 + 0 + 3 + 3));
  });
});

describe('field placement', () => {
  const pair = { axis: 0, child: 1 };

  it('clamps horizontal placements inside the walls', () => {
    expect(clampPlacement(5, 1)).toBe(4);
    expect(clampPlacement(0, 3)).toBe(1);
    expect(clampPlacement(0, 0)).toBe(0);
    expect(clampPlacement(5, 2)).toBe(5);
  });

  it('stacks vertical pairs in the right order', () => {
    const up = new Field();
    up.place(pair, 2, 0);
    expect(up.cols[2]).toEqual([0, 1]);
    const down = new Field();
    down.place(pair, 2, 2);
    expect(down.cols[2]).toEqual([1, 0]);
  });

  it('splits horizontal pairs onto uneven columns (chigiri)', () => {
    const f = Field.fromRows(['.2....', '.2....']);
    const moves = f.place(pair, 0, 1);
    expect(f.cols[0]).toEqual([0]);
    expect(f.cols[1]).toEqual([2, 2, 1]);
    expect(moves.every((m) => !m.vanished)).toBe(true);
  });

  it('keeps puyo on the 13th row but drops anything entering the 14th', () => {
    const f = new Field();
    f.cols[0] = Array(12).fill(3);
    const moves = f.place(pair, 0, 0);
    expect(f.height(0)).toBe(13);
    expect(f.cols[0][12]).toBe(0);
    expect(moves.find((m) => m.color === 1)?.vanished).toBe(true);
  });

  it('ignores the 13th row when looking for groups', () => {
    // 12段目まで埋めた列の13段目に同色を並べても消えない
    const f = new Field();
    for (let x = 0; x < 4; x++) f.cols[x] = [...Array(12).fill(x % 2 ? 1 : 2), 0];
    expect(f.findGroups().some((g) => g.some((c) => c.y === 12))).toBe(false);
  });

  it('detects death only on column 3, row 12', () => {
    const f = new Field();
    f.cols[2] = Array(11).fill(0);
    expect(f.isDead()).toBe(false);
    f.cols[2].push(1);
    expect(f.isDead()).toBe(true);
    const g = new Field();
    g.cols[0] = Array(12).fill(0);
    expect(g.isDead()).toBe(false);
  });
});

describe('chain resolution', () => {
  it('resolves a 2-chain and scores it', () => {
    // 1連鎖目: 色0の縦4つ / 落ちてきた色1が横の色1とつながって2連鎖目
    const f = Field.fromRows([
      '1.....', //
      '0.....',
      '0.....',
      '0111..',
      '0.....',
    ]);
    const r = resolveChain(f);
    expect(r.steps.map((s) => s.chain)).toEqual([1, 2]);
    expect(r.steps[0].score).toBe(40);
    expect(r.steps[1].score).toBe(4 * 10 * 8);
    expect(r.totalScore).toBe(360);
    expect(r.allClear).toBe(true);
  });

  it('adds the all-clear bonus to the first link of the next chain', () => {
    const f = Field.fromRows(['0', '0', '0', '0']);
    const r = resolveChain(f, CONFIG.ALL_CLEAR_BONUS);
    expect(r.steps[0].score).toBe(40 + CONFIG.ALL_CLEAR_BONUS);
    expect(r.steps[0].allClearBonusApplied).toBe(true);
  });
});

describe('game flow', () => {
  it('carries the all-clear bonus to the next chain', () => {
    const game = new Game(1, 1_000_000);
    // 盤面を直接作って全消しを起こす
    game.field.cols[0] = [5, 5, 5];
    const forcedPair = { axis: 5, child: 6 };
    game.current = () => forcedPair;
    const r = game.place(0, 0);
    expect(r.chain.allClear).toBe(false); // 子ぷよ(6)が残る
    game.field.cols = [[], [], [], [], [], []];
    game.field.cols[0] = [7, 7, 7];
    game.current = () => ({ axis: 7, child: 7 });
    const r2 = game.place(0, 0);
    expect(r2.chain.allClear).toBe(true);
    expect(game.pendingAllClear).toBe(true);
    game.field.cols[1] = [8, 8, 8];
    game.current = () => ({ axis: 8, child: 9 });
    const r3 = game.place(1, 0);
    expect(r3.chain.steps[0].allClearBonusApplied).toBe(true);
    expect(game.pendingAllClear).toBe(false);
  });

  it('finishes when the target is reached', () => {
    const game = new Game(1, 40);
    game.field.cols[0] = [5, 5, 5];
    game.current = () => ({ axis: 5, child: 6 });
    const r = game.place(0, 0);
    expect(r.cleared).toBe(true);
    expect(game.finished).toBe('cleared');
  });

  it('builds a timeline that ends at the last fall', () => {
    const f = Field.fromRows(['1.....', '0.....', '0.....', '0111..', '0.....']);
    const chain = resolveChain(f);
    const tl = buildTimeline([], chain);
    expect(tl.steps).toHaveLength(2);
    expect(tl.total).toBe(tl.steps[1].fallEnd);
    expect(tl.steps[1].popStart).toBe(tl.steps[0].fallEnd + CONFIG.CHAIN_GAP_MS);
  });
});

describe('tsumo', () => {
  it('is deterministic per seed and loops every 128 pairs', () => {
    expect(generateTsumo(123)).toEqual(generateTsumo(123));
    expect(generateTsumo(123)).not.toEqual(generateTsumo(124));
    expect(generateTsumo(1)).toHaveLength(128);
  });

  it('puts exactly three colors in the first two pairs', () => {
    for (const colors of [3, 4, 5]) {
      for (let seed = 0; seed < 1000; seed++) {
        const t = generateTsumo(seed, colors);
        const set = new Set([t[0].axis, t[0].child, t[1].axis, t[1].child]);
        expect(set.size).toBe(3);
      }
    }
  });

  it('balances colors in every 8 pairs after the opening', () => {
    for (const colors of [3, 4, 5]) {
      for (let seed = 0; seed < 200; seed++) {
        const puyos = generateTsumo(seed, colors).flatMap((p) => [p.axis, p.child]);
        const total = new Map<number, number>();
        for (let block = 1; block < 16; block++) {
          const counts = new Map<number, number>();
          for (const c of puyos.slice(block * 16, block * 16 + 16)) {
            counts.set(c, (counts.get(c) ?? 0) + 1);
            total.set(c, (total.get(c) ?? 0) + 1);
          }
          // 16個を色数で分ける。割り切れないぶんは1色だけ1個多い
          expect(counts.size).toBe(colors);
          const values = [...counts.values()].sort((a, b) => a - b);
          expect(values[values.length - 1] - values[0]).toBeLessThanOrEqual(1);
        }
        // 9〜128手目の合計は全色同じ
        expect(new Set(total.values()).size).toBe(1);
      }
    }
  });

  it('treats seed 65536 as seed 0', () => {
    expect(generateTsumo(65536)).toEqual(generateTsumo(0));
  });
});

describe('undo', () => {
  it('restores the field, score and tsumo position', () => {
    const game = new Game(77, 1_000_000);
    const first = game.current();
    game.place(0, 0);
    game.place(1, 1);
    const snapshot = game.field.cols.map((c) => [...c]);
    const score = game.score;
    game.place(3, 2);
    expect(game.undo()).toEqual({ x: 3, rot: 2 });
    expect(game.field.cols).toEqual(snapshot);
    expect(game.score).toBe(score);
    expect(game.moves).toBe(2);
    game.undo();
    game.undo();
    expect(game.moves).toBe(0);
    expect(game.current()).toEqual(first);
    expect(game.undo()).toBeNull();
    expect(game.undos).toBe(3);
  });

  it('can undo out of a death but not out of a clear', () => {
    const dead = new Game(1, 1_000_000);
    dead.field.cols[2] = Array(10).fill(0).map((_, i) => i % 2);
    dead.current = () => ({ axis: 2, child: 3 });
    dead.place(2, 0);
    expect(dead.finished).toBe('dead');
    expect(dead.canUndo()).toBe(true);
    dead.undo();
    expect(dead.finished).toBeNull();
    expect(dead.field.height(2)).toBe(10);

    const clear = new Game(1, 40);
    clear.field.cols[0] = [5, 5, 5];
    clear.current = () => ({ axis: 5, child: 6 });
    clear.place(0, 0);
    expect(clear.finished).toBe('cleared');
    expect(clear.canUndo()).toBe(false);
  });
});

describe('clock', () => {
  // 40ms で着地し、そこから 200ms 連鎖する
  const chained = { placeEnd: 40, steps: [{ popStart: 40, fallStart: 190, fallEnd: 240 }], total: 240 };

  it('counts the fall but freezes the timer during the chain', () => {
    const c = { elapsed: 0, at: 1000, frozen: 0 };
    advanceClock(c, chained, 1030, 1);
    expect(c).toEqual({ elapsed: 30, at: 1030, frozen: 0 });
    advanceClock(c, chained, 1100, 1);
    expect(c).toEqual({ elapsed: 100, at: 1100, frozen: 60 });
    // 長く間が空いても、止めるのは連鎖が終わるまで
    advanceClock(c, chained, 9000, 1);
    expect(c).toEqual({ elapsed: 240, at: 1240, frozen: 200 });
  });

  it('gives the same timer at any speed', () => {
    for (const rate of [0.5, 1, 3, 12]) {
      const c = { elapsed: 0, at: 0, frozen: 0 };
      for (let now = 7; now < 1000; now += 7) advanceClock(c, chained, now, rate);
      expect(c.elapsed).toBe(240);
      expect(c.frozen).toBeCloseTo(200 / rate);
      expect(c.at - c.frozen).toBeCloseTo(40);
    }
  });

  it('never freezes without a chain', () => {
    const c = { elapsed: 0, at: 0, frozen: 0 };
    advanceClock(c, { placeEnd: 40, steps: [], total: 40 }, 500, 2);
    expect(c).toEqual({ elapsed: 40, at: 40, frozen: 0 });
  });
});

describe('bonds', () => {
  it('splits the field into groups without the hidden 13th row', () => {
    const f = Field.fromRows(['01....', '00....']);
    f.cols[2] = Array(13).fill(3);
    const sizes = () => splitGroups(f).map((g) => [g.color, g.cells.length]);
    expect(sizes()).toEqual([[0, 3], [1, 1], [3, 12]]); // prettier-ignore
    // まだ噛み合っていないつながりは切り離す
    const cut = new Set([bondKey({ x: 1, y: 0 }, { x: 0, y: 0 })]);
    expect(splitGroups(f, undefined, cut).filter((g) => g.color === 0).map((g) => g.cells.length)).toEqual([2, 1]); // prettier-ignore
  });

  it('finds the new bond and the whole group around it', () => {
    const f = Field.fromRows(['000...']);
    const groups = findFusions(f, [{ x: 2, color: 0, fromY: 5, toY: 0 } as never], true);
    expect(groups).toHaveLength(1);
    expect(groups[0].bonds).toEqual([{ x: 2, y: 0, px: 1, py: 0 }]);
    expect(groups[0].cells).toHaveLength(3);
  });

  it('ignores neighbors that fell together in a chain', () => {
    const f = Field.fromRows(['00....']);
    const moves = [0, 1].map((x) => ({ x, color: 0, fromY: 2, toY: 0 }) as never);
    expect(findFusions(f, moves, false)).toHaveLength(0);
    expect(findFusions(f, moves, true)).toHaveLength(1);
  });
});

describe('records', () => {
  const run = { timeMs: 61234, seed: 5, maxChain: 9, moves: 40, undos: 1, date: '2026-12-01T10:00:00.000Z', controlScheme: 'arrow' };

  it('reads the old localStorage records once each', () => {
    const other = { ...run, seed: 6, timeMs: 70000, undos: undefined };
    const json = JSON.stringify({
      top: { 'default|100000': [run], '150|8|300000': [other] },
      seedBest: { 'default|100000|5': run, '150|8|300000|6': other },
    });
    expect(parseLegacy(json, 3)).toEqual([
      { ...run, target: 100000, rule: 3, sig: 'default' },
      { ...other, undos: 0, target: 300000, rule: 3, sig: '150|8' },
    ]);
    expect(parseLegacy(null, 3)).toEqual([]);
    expect(parseLegacy('壊れたデータ', 3)).toEqual([]);
  });

  it('rejects files that are not a backup and skips broken rows', () => {
    const good = { ...run, target: 100000, rule: 4, sig: 'default' };
    expect(parseBackup(JSON.stringify({ app: 'dopapuyo', records: [good, { ...good, timeMs: 'x' }, null] }))).toEqual([good]);
    expect(() => parseBackup('{}')).toThrow();
    expect(() => parseBackup('null')).toThrow();
    expect(() => parseBackup('こんにちは')).toThrow();
    expect(parseRun({ ...good, date: 'いつか' })).toBeNull();
  });
});

describe('history chart', () => {
  it('keeps only the runs that beat the previous best', () => {
    const runs = [90, 95, 80, 80, 85, 70].map((timeMs) => ({ timeMs, date: '' }));
    expect(bestSteps(runs).map((r) => r.timeMs)).toEqual([90, 80, 70]);
    expect(bestSteps([])).toEqual([]);
  });

  it('covers the whole range with round ticks', () => {
    for (const [min, max] of [[61234, 61234], [60000, 125000], [500, 40_000_000]]) {
      const ticks = timeTicks(min, max);
      expect(ticks[0]).toBeLessThanOrEqual(min);
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(max);
      expect(ticks.length).toBeGreaterThan(1);
      expect(ticks.length).toBeLessThanOrEqual(8);
      for (const t of ticks) expect(t % 1000).toBe(0);
    }
  });
});

describe('crystal and glass shapes', () => {
  const area = (ps: Point[]) =>
    ps.reduce((sum, [x, y], i) => sum + x * ps[(i + 1) % ps.length][1] - ps[(i + 1) % ps.length][0] * y, 0) / 2;

  it('wraps the whole group in one uneven outline', () => {
    const groups: Point[][] = [
      [[0, 0]],
      [[0, 0], [1, 0]],
      [[0, 0], [0, 1], [1, 1]],
      [[0, 0], [1, 0], [0, 1], [1, 1]],
    ]; // prettier-ignore
    for (const cells of groups) {
      const shapes = new Set<string>();
      for (let seed = 0; seed < 50; seed++) {
        const loops = crystalOutline(cells, seeded(seed));
        expect(loops).toHaveLength(1);
        shapes.add(JSON.stringify(loops));
        for (const [x, y] of loops[0]) {
          const out = Math.min(...cells.map((c) => Math.max(Math.abs(x - c[0]), Math.abs(y - c[1]))));
          expect(out).toBeLessThanOrEqual(0.5 + OVERHANG + 1e-9);
        }
        expect(area(loops[0]) / cells.length).toBeGreaterThan(0.62);
        expect(area(loops[0]) / cells.length).toBeLessThan(1);
      }
      expect(shapes.size).toBe(50);
    }
  });

  it('cuts straight into the inner corner of an L', () => {
    const L: Point[] = [[0, 0], [0, 1], [1, 1]]; // prettier-ignore
    for (let seed = 0; seed < 50; seed++) {
      const [points] = crystalOutline(L, seeded(seed));
      // くぼみの角は必ず同じ1点で、空いているマスの中には何も突き出さない
      expect(points.some(([x, y]) => Math.abs(x - 0.45) < 1e-9 && Math.abs(y - 0.55) < 1e-9)).toBe(true);
      expect(points.some(([x, y]) => x > 0.5 && y < 0.5)).toBe(false);
      // 縁の内側の形も、つぶれたり裏返ったりしない
      const inner = inset(points, 0.11);
      expect(area(inner)).toBeGreaterThan(area(points) * 0.5);
      expect(area(inner)).toBeLessThan(area(points));
    }
  });

  it('keeps holes and corner-only contacts separate', () => {
    const ring: Point[] = [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]]; // prettier-ignore
    expect(crystalOutline(ring, seeded(1)).map((l) => Math.sign(area(l))).sort()).toEqual([-1, 1]); // prettier-ignore
    // 角だけで接する2マスを含む形も、1本の外周でたどれる
    const bent: Point[] = [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2], [0, 2], [1, 2]]; // prettier-ignore
    expect(crystalOutline(bent, seeded(1))).toHaveLength(1);
  });

  it('puts the core at the centroid, or on the nearest cell when that is outside', () => {
    expect(crystalCore([[0, 0], [1, 0]])).toEqual([0.5, 0]); // prettier-ignore
    expect(crystalCore([[0, 0], [1, 0], [2, 0]])).toEqual([1, 0]); // prettier-ignore
    const cup: Point[] = [[0, 0], [0, 1], [0, 2], [1, 2], [2, 2], [2, 1], [2, 0]]; // prettier-ignore
    const [cupX, cupY] = crystalCore(cup, 0.25);
    expect(cup.some((c) => Math.abs(c[0] - cupX) <= 0.5 && Math.abs(c[1] - cupY) <= 0.25 + 1e-9)).toBe(true);
    // L字では、中央の面がくぼみに入らない所まで寄せる
    const [x, y] = crystalCore([[0, 0], [0, 1], [1, 1]], 0.28); // prettier-ignore
    expect(x + 0.28 <= 0.5 + 1e-9 || y - 0.28 >= 0.5 - 1e-9).toBe(true);
  });

  it('breaks a gem into pieces that add up to the whole', () => {
    for (let seed = 0; seed < 200; seed++) {
      const pieces = shatter(seeded(seed));
      expect(pieces.length).toBeGreaterThanOrEqual(14);
      const total = pieces.reduce((sum, p) => sum + area(p), 0);
      expect(total).toBeGreaterThan(0.45);
      expect(total).toBeLessThan(Math.PI * 0.46 * 0.46);
      for (const p of pieces) expect(area(p)).toBeGreaterThan(0);
    }
  });
});
