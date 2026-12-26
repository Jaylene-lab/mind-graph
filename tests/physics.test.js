import { describe, it, expect } from 'vitest';
import {
  initPositions,
  step,
  energy,
  isConverged,
  layout,
} from '../src/core/physics.js';

describe('initPositions', () => {
  it('为缺少坐标的节点分配随机位置', () => {
    const nodes = [{ id: 'a' }, { id: 'b' }];
    const out = initPositions(nodes, { width: 800, height: 600 });
    for (const n of out) {
      expect(typeof n.x).toBe('number');
      expect(typeof n.y).toBe('number');
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.x).toBeLessThanOrEqual(800);
      expect(n.y).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeLessThanOrEqual(600);
    }
  });

  it('保留已有坐标', () => {
    const nodes = [{ id: 'a', x: 10, y: 20 }];
    const out = initPositions(nodes, { width: 800, height: 600 });
    expect(out[0].x).toBe(10);
    expect(out[0].y).toBe(20);
  });
});

describe('step', () => {
  it('单步迭代后位置为有限数值（无 NaN）', () => {
    const nodes = [
      { id: 'a', x: 100, y: 100 },
      { id: 'b', x: 200, y: 200 },
      { id: 'c', x: 300, y: 300 },
    ];
    const edges = [{ source: 'a', target: 'b' }];
    const out = step(nodes, edges);
    for (const n of out) {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
      expect(Number.isFinite(n.vx)).toBe(true);
      expect(Number.isFinite(n.vy)).toBe(true);
    }
  });

  it('两个重叠节点不产生 NaN（除零保护）', () => {
    const nodes = [
      { id: 'a', x: 100, y: 100 },
      { id: 'b', x: 100, y: 100 },
    ];
    const edges = [{ source: 'a', target: 'b' }];
    const out = step(nodes, edges);
    for (const n of out) {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
    }
  });

  it('斥力使两节点相互远离（无引力边时距离增大）', () => {
    const a = { id: 'a', x: 100, y: 100 };
    const b = { id: 'b', x: 120, y: 100 };
    const nodes = [a, b];
    const before = Math.hypot(a.x - b.x, a.y - b.y);
    const out = step(nodes, [], { damping: 1.0, gravity: 0 });
    const after = Math.hypot(out[0].x - out[1].x, out[0].y - out[1].y);
    expect(after).toBeGreaterThan(before);
  });

  it('引力使相连节点相互靠近', () => {
    const a = { id: 'a', x: 0, y: 0 };
    const b = { id: 'b', x: 300, y: 0 };
    const nodes = [a, b];
    const edges = [{ source: 'a', target: 'b' }];
    const before = Math.hypot(a.x - b.x, a.y - b.y);
    const out = step(nodes, edges, { damping: 1.0, gravity: 0, repulsion: 0 });
    const after = Math.hypot(out[0].x - out[1].x, out[0].y - out[1].y);
    expect(after).toBeLessThan(before);
  });

  it('阻尼降低系统能量', () => {
    const nodes = [
      { id: 'a', x: 0, y: 0, vx: 10, vy: 10 },
      { id: 'b', x: 100, y: 100, vx: -5, vy: -5 },
    ];
    const before = energy(nodes);
    const out = step(nodes, [], { damping: 0.5, gravity: 0, repulsion: 0 });
    expect(energy(out)).toBeLessThan(before);
  });
});

describe('energy / isConverged', () => {
  it('静止节点能量为 0 且判定收敛', () => {
    const nodes = [{ id: 'a', x: 0, y: 0, vx: 0, vy: 0 }];
    expect(energy(nodes)).toBe(0);
    expect(isConverged(nodes)).toBe(true);
  });

  it('高速节点判定未收敛', () => {
    const nodes = [{ id: 'a', x: 0, y: 0, vx: 100, vy: 100 }];
    expect(isConverged(nodes)).toBe(false);
  });
});

describe('layout', () => {
  it('完整运行后返回节点、迭代次数与收敛标志', () => {
    const nodes = [
      { id: 'a', x: 100, y: 100 },
      { id: 'b', x: 200, y: 200 },
      { id: 'c', x: 300, y: 300 },
    ];
    const edges = [
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ];
    const result = layout(nodes, edges, {
      maxIterations: 200,
      threshold: 0.1,
      damping: 0.85,
    });
    expect(result.nodes).toHaveLength(3);
    expect(result.iterations).toBeGreaterThan(0);
    expect(result.iterations).toBeLessThanOrEqual(200);
    expect(typeof result.converged).toBe('boolean');
    for (const n of result.nodes) {
      expect(Number.isFinite(n.x)).toBe(true);
      expect(Number.isFinite(n.y)).toBe(true);
    }
  });

  it('孤立单节点布局不产生 NaN', () => {
    const result = layout([{ id: 'a' }], [], { maxIterations: 50 });
    const n = result.nodes[0];
    expect(Number.isFinite(n.x)).toBe(true);
    expect(Number.isFinite(n.y)).toBe(true);
  });
});
