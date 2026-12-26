/**
 * physics.js
 *
 * 力导向图布局引擎（无重型图谱库，核心手写）。
 *
 * 力模型：
 *  - 库仑斥力：任意两节点间相互排斥，与距离平方成反比；
 *  - 胡克引力：有边相连的节点间相互吸引，与边长差成正比（弹簧）；
 *  - 中心重力：将节点拉向画布中心，避免图散开；
 *  - 阻尼：每步按比例衰减速度，使系统收敛。
 *
 * 所有计算均保证不产生 NaN（对距离为 0、除零等情况做保护）。
 */

/**
 * 物理模拟配置项（可选覆盖默认值）。
 * @typedef {Object} PhysicsOptions
 * @property {number} [repulsion] 库仑斥力系数
 * @property {number} [springLength] 弹簧理想长度
 * @property {number} [springStrength] 胡克引力系数
 * @property {number} [gravity] 中心重力系数
 * @property {number} [damping] 阻尼系数（0~1，每步速度保留比例）
 * @property {number} [maxVelocity] 速度上限（防止数值爆炸）
 */

const DEFAULT_OPTIONS = {
  repulsion: 5000,
  springLength: 120,
  springStrength: 0.02,
  gravity: 0.03,
  damping: 0.85,
  maxVelocity: 50,
};

/**
 * 计算两点间距离，最小返回 1e-6 以避免除零。
 * @param {number} ax
 * @param {number} ay
 * @param {number} bx
 * @param {number} by
 * @returns {number}
 */
function safeDistance(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  const d = Math.sqrt(dx * dx + dy * dy);
  return d < 1e-6 ? 1e-6 : d;
}

/**
 * 初始化节点位置（若节点尚无 x/y 坐标，则赋予随机初始位置）。
 * @param {Array} nodes 节点数组（含或含 x/y）
 * @param {Object} [options]
 * @param {number} [options.width] 画布宽度
 * @param {number} [options.height] 画布高度
 * @returns {Array} 初始化后的节点数组
 */
export function initPositions(nodes, { width = 800, height = 600 } = {}) {
  return nodes.map((n) => {
    if (typeof n.x === 'number' && typeof n.y === 'number') {
      return { ...n };
    }
    return {
      ...n,
      x: Math.random() * width,
      y: Math.random() * height,
    };
  });
}

/**
 * 执行单步力导向迭代。
 * 直接修改传入的节点数组（携带 x/y/vx/vy），返回新的节点数组。
 * @param {Array} nodes 节点数组（每项含 x/y，可选 vx/vy）
 * @param {Array} edges 边数组（每项含 source/target，为节点 id）
 * @param {PhysicsOptions} [opts]
 * @returns {Array} 更新后的节点数组（含 x/y/vx/vy）
 */
export function step(nodes, edges, opts = {}) {
  const options = { ...DEFAULT_OPTIONS, ...opts };
  const W = options.width ?? 800;
  const H = options.height ?? 600;
  const cx = W / 2;
  const cy = H / 2;

  // 建立 id -> index 映射
  const index = new Map();
  nodes.forEach((n, i) => index.set(n.id, i));

  // 初始化速度
  const working = nodes.map((n) => ({
    ...n,
    vx: typeof n.vx === 'number' ? n.vx : 0,
    vy: typeof n.vy === 'number' ? n.vy : 0,
  }));

  const n = working.length;

  // 累计力数组
  const fx = new Array(n).fill(0);
  const fy = new Array(n).fill(0);

  // 1) 库仑斥力：O(n^2) 两两作用
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = working[i];
      const b = working[j];
      const d = safeDistance(a.x, a.y, b.x, b.y);
      const force = options.repulsion / (d * d);
      const ux = (a.x - b.x) / d;
      const uy = (a.y - b.y) / d;
      fx[i] += ux * force;
      fy[i] += uy * force;
      fx[j] -= ux * force;
      fy[j] -= uy * force;
    }
  }

  // 2) 胡克引力（弹簧）：仅作用于有边相连的节点
  for (const edge of edges) {
    const i = index.get(edge.source);
    const j = index.get(edge.target);
    if (i === undefined || j === undefined) continue;
    if (i === j) continue;
    const a = working[i];
    const b = working[j];
    const d = safeDistance(a.x, a.y, b.x, b.y);
    const displacement = d - options.springLength;
    const force = options.springStrength * displacement;
    const ux = (b.x - a.x) / d;
    const uy = (b.y - a.y) / d;
    fx[i] += ux * force;
    fy[i] += uy * force;
    fx[j] -= ux * force;
    fy[j] -= uy * force;
  }

  // 3) 中心重力
  for (let i = 0; i < n; i++) {
    const a = working[i];
    fx[i] += (cx - a.x) * options.gravity;
    fy[i] += (cy - a.y) * options.gravity;
  }

  // 4) 应用力、限速、阻尼，更新位置
  for (let i = 0; i < n; i++) {
    let vx = (working[i].vx + fx[i]) * options.damping;
    let vy = (working[i].vy + fy[i]) * options.damping;

    // 限速
    const speed = Math.sqrt(vx * vx + vy * vy);
    if (speed > options.maxVelocity) {
      const scale = options.maxVelocity / speed;
      vx *= scale;
      vy *= scale;
    }

    working[i].vx = vx;
    working[i].vy = vy;
    working[i].x += vx;
    working[i].y += vy;
  }

  return working;
}

/**
 * 计算系统当前能量（用于收敛判定）。
 * 能量 = 所有节点速度平方之和。
 * @param {Array} nodes 节点数组（含 vx/vy）
 * @returns {number}
 */
export function energy(nodes) {
  let e = 0;
  for (const node of nodes) {
    const vx = typeof node.vx === 'number' ? node.vx : 0;
    const vy = typeof node.vy === 'number' ? node.vy : 0;
    e += vx * vx + vy * vy;
  }
  return e;
}

/**
 * 判断布局是否已收敛（能量低于阈值）。
 * @param {Array} nodes 节点数组（含 vx/vy）
 * @param {number} [threshold] 能量阈值，默认 0.1
 * @returns {boolean}
 */
export function isConverged(nodes, threshold = 0.1) {
  return energy(nodes) < threshold;
}

/**
 * 完整运行力导向布局直至收敛或达到最大迭代次数。
 * @param {Array} nodes 节点数组
 * @param {Array} edges 边数组
 * @param {PhysicsOptions & { maxIterations?: number, threshold?: number }} [opts]
 * @returns {{ nodes: Array, iterations: number, converged: boolean }}
 */
export function layout(nodes, edges, opts = {}) {
  const { maxIterations = 500, threshold = 0.1, ...physicsOpts } = opts;
  let current = initPositions(nodes, physicsOpts);
  let converged = false;
  let iterations = 0;

  for (let i = 0; i < maxIterations; i++) {
    current = step(current, edges, physicsOpts);
    iterations = i + 1;
    if (isConverged(current, threshold)) {
      converged = true;
      break;
    }
  }

  return { nodes: current, iterations, converged };
}

export { DEFAULT_OPTIONS };
