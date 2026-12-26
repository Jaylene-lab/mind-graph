/**
 * graphCanvas.js
 *
 * 简约高级的浅色 Canvas 图谱引擎（零重型库，核心手写）。
 *
 * 特性：
 *  - 米白/浅灰底色，无网格，无星尘粒子（或极少量）；
 *  - 节点为精致实心小圆点 + 细环，高度数枢纽稍大，无发光球；
 *  - 幽灵节点极细虚线空心圆；
 *  - 连线为低透明浅灰细线，悬停/聚焦时才高亮关联路径；
 *  - 节点去重与标签防重叠，标签字号小、字距拉开、低缩放自动隐藏；
 *  - Retina/DPR 清晰渲染、滚轮中心缩放、平移、拖拽甩动、HUD。
 *
 * 依赖 src/core/physics.js 做力导向布局。
 */

import { step } from '../core/physics.js';

// 分组色系：按文件夹/簇分配（Obsidian 分组着色风格）
const GROUP_PALETTE = [
  { fill: '#94a3b8', stroke: '#64748b' }, // 灰（默认/未分组）
  { fill: '#60a5fa', stroke: '#3b82f6' }, // 蓝
  { fill: '#fb923c', stroke: '#ea580c' }, // 橙
  { fill: '#f472b6', stroke: '#db2777' }, // 粉
  { fill: '#34d399', stroke: '#10b981' }, // 绿
  { fill: '#a78bfa', stroke: '#7c3aed' }, // 紫
  { fill: '#fbbf24', stroke: '#d97706' }, // 琥珀
  { fill: '#22d3ee', stroke: '#0891b2' }, // 青
];

const GHOST_COLOR = { fill: 'rgba(148,163,184,0)', stroke: '#cbd5e1' }; // 幽灵：极淡空心

// 供「标签着色」颜色选择器使用的预设色板（含一个「自动」项）。
// 与 GROUP_PALETTE 同源，用户可为每个标签指定其中一个颜色。
export const TAG_PALETTE = [
  '#94a3b8', // 灰
  '#60a5fa', // 蓝
  '#fb923c', // 橙
  '#f472b6', // 粉
  '#34d399', // 绿
  '#a78bfa', // 紫
  '#fbbf24', // 琥珀
  '#22d3ee', // 青
  '#ef4444', // 红
  '#f97316', // 深橙
  '#8b5cf6', // 深紫
  '#10b981', // 深绿
];

// 深色主题下的分组色系（暗底上更亮的点缀色）
const GROUP_PALETTE_DARK = [
  { fill: '#64748b', stroke: '#94a3b8' }, // 灰
  { fill: '#7dd3fc', stroke: '#38bdf8' }, // 冰蓝
  { fill: '#fdba74', stroke: '#fb923c' }, // 暖橙
  { fill: '#f9a8d4', stroke: '#f472b6' }, // 粉
  { fill: '#6ee7b7', stroke: '#34d399' }, // 绿
  { fill: '#c4b5fd', stroke: '#a78bfa' }, // 紫
  { fill: '#fde68a', stroke: '#fbbf24' }, // 琥珀
  { fill: '#67e8f9', stroke: '#22d3ee' }, // 青
];

const FOCUS_DIM = 0.08; // 聚焦模式下无关元素透明度
const STAR_COUNT = 0; // 浅色主题去掉星尘

/**
 * 根据字符串（folder / id）哈希分配稳定的分组颜色。
 * @param {string} key
 * @returns {{fill: string, stroke: string}}
 */
export function colorFor(key) {
  if (key == null || key === '') return GROUP_PALETTE[0];
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h * 31 + key.charCodeAt(i)) >>> 0;
  }
  return GROUP_PALETTE[h % GROUP_PALETTE.length];
}

/**
 * 深色主题下的分组颜色（暗底上更亮的点缀色）。
 * @param {string} key
 * @returns {{fill: string, stroke: string}}
 */
export function colorForDark(key) {
  if (key == null || key === '') return GROUP_PALETTE_DARK[0];
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = (h * 31 + key.charCodeAt(i)) >>> 0;
  }
  return GROUP_PALETTE_DARK[h % GROUP_PALETTE_DARK.length];
}

/**
 * 将 hex 色值转为 { fill, stroke } 结构；stroke 取同色略深（简单加深）。
 * @param {string} hex
 * @returns {{fill: string, stroke: string}}
 */
function hexToColor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!m) return { fill: hex || '#94a3b8', stroke: '#64748b' };
  const v = parseInt(m[1], 16);
  const r = (v >> 16) & 255;
  const g = (v >> 8) & 255;
  const b = v & 255;
  const dark = (x) => Math.max(0, Math.round(x * 0.72));
  const toHex = (x) => x.toString(16).padStart(2, '0');
  return {
    fill: `#${m[1]}`,
    stroke: `#${toHex(dark(r))}${toHex(dark(g))}${toHex(dark(b))}`,
  };
}

/**
 * 星图引擎。传入 canvas 与初始数据，调用 mount 后开始渲染循环。
 */
export class GraphCanvas {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {Object} callbacks { onNodeClick, onGhostDblClick, onHoverChange }
   */
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;

    // 视口变换
    this.camera = { x: 0, y: 0, scale: 1 };
    this.minScale = 0.2;
    this.maxScale = 4;

    // 数据
    this.nodes = [];
    this.edges = [];
    this.nodeIndex = new Map();

    // 交互状态
    this.paused = false;
    this.hoverId = null;
    this.focusId = null;
    this.dragging = null; // { id, offsetX, offsetY, vx, vy, lastX, lastY }
    this.panning = null; // { startX, startY, camX, camY }
    this.searchTerm = '';

    // 显示与着色配置
    this.colorMode = 'folder'; // folder | tag | none
    this.showLabels = false; // 是否默认显示全部标签
    this.localFocusId = null; // 局部图中心节点（只看其及邻居）
    this.isDark = false; // 深色主题
    this.tagColorMap = new Map(); // 标签 -> {fill,stroke} 自定义颜色映射（用户为标签指定颜色）

    // 星尘粒子
    this.stars = [];
    this._initStars();

    this._raf = null;
    this._running = false;
    this._lastTick = 0;
    this._settled = false; // 物理是否已收敛（收敛后暂停计算，避免每帧微幅抖动）

    this._bindEvents();
  }

  _initStars() {
    this.stars = [];
    const w = () => this.canvas.width / (window.devicePixelRatio || 1);
    const h = () => this.canvas.height / (window.devicePixelRatio || 1);
    for (let i = 0; i < STAR_COUNT; i++) {
      this.stars.push({
        x: Math.random() * (w() || 1000),
        y: Math.random() * (h() || 800),
        r: Math.random() * 1.4 + 0.3,
        tw: Math.random() * Math.PI * 2,
        speed: Math.random() * 0.0008 + 0.0002,
      });
    }
  }

  /**
   * 加载图谱数据（nodes/edges），初始化物理位置。
   * @param {{ nodes: Array, edges: Array }} graph
   */
  setGraph(graph) {
    // 保留既有节点的位置：只对「新出现的节点」赋予初始位置。
    // 这样输入时重建图不会让整张图跳到随机位置。
    const prevPos = new Map();
    if (this.nodeIndex) {
      for (const n of this.nodes) prevPos.set(n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy });
    }

    this.nodes = graph.nodes.map((n) => ({ ...n }));
    this.edges = graph.edges.map((e) => ({ ...e }));
    this.nodeIndex = new Map();
    for (const n of this.nodes) this.nodeIndex.set(n.id, n);

    // 记录本次新增节点，用于唤醒物理并重排
    const newIds = [];

    const cx = this._viewWidth() / 2;
    const cy = this._viewHeight() / 2;
    const count = this.nodes.length || 1;
    this.nodes.forEach((n, i) => {
      const prev = prevPos.get(n.id);
      if (prev) {
        n.x = prev.x;
        n.y = prev.y;
        n.vx = prev.vx || 0;
        n.vy = prev.vy || 0;
      } else {
        // 新节点：放在已有节点质心附近，避免跳到很远的地方
        if (i === 0 && prevPos.size === 0) {
          const angle = (i / count) * Math.PI * 2;
          const radius = Math.min(this._viewWidth(), this._viewHeight()) * 0.32;
          n.x = cx + Math.cos(angle) * radius + (Math.random() - 0.5) * 40;
          n.y = cy + Math.sin(angle) * radius + (Math.random() - 0.5) * 40;
        } else {
          n.x = cx + (Math.random() - 0.5) * 60;
          n.y = cy + (Math.random() - 0.5) * 60;
        }
        n.vx = 0;
        n.vy = 0;
        newIds.push(n.id);
      }
      if (!n._color) {
        n._color = n.isGhost ? GHOST_COLOR : this._colorForNode(n);
      }
    });

    // 结构未变化（无新节点）时不重排；有新节点才唤醒物理
    if (newIds.length) {
      this._settled = false;
    }
    // 节点被移除时也唤醒一次，让剩余节点重新舒展
    if (prevPos.size !== this.nodes.length) {
      this._settled = false;
    }

    // 修复白屏：重建图后，若局部聚焦节点已不存在（例如幽灵节点被「创建笔记」转正、
    // 其 id 已变为真实笔记 id），则悬空的 localFocusId 会让 _isInLocalView 对几乎所有
    // 节点返回 false，导致整张图淡出到近乎透明（视觉上就是「白屏」）。这里自动清除。
    if (this.localFocusId && !this.nodeIndex.has(this.localFocusId)) {
      this.localFocusId = null;
    }
  }

  /**
   * 更新某节点（如笔记保存后 title 变化）。
   * @param {Object} note
   */
  updateNode(note) {
    const n = this.nodeIndex.get(note.id);
    if (n) {
      n.label = note.title ?? n.label;
    }
  }

  /**
   * 启动渲染循环。
   */
  mount() {
    if (this._running) return;
    this._running = true;
    this._lastTick = performance.now();
    const loop = (now) => {
      if (!this._running) return;
      const dt = Math.min(now - this._lastTick, 64);
      this._lastTick = now;
      this._update(dt);
      this._draw();
      this._raf = requestAnimationFrame(loop);
    };
    this._raf = requestAnimationFrame(loop);
  }

  /**
   * 停止渲染循环。
   */
  unmount() {
    this._running = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = null;
  }

  // ---- 视口辅助 ----

  _viewWidth() {
    return this.canvas.clientWidth || this.canvas.width;
  }

  _viewHeight() {
    return this.canvas.clientHeight || this.canvas.height;
  }

  _resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  _fitView() {
    if (!this.nodes.length) return;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const n of this.nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minY = Math.min(minY, n.y);
      maxY = Math.max(maxY, n.y);
    }
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const vw = this._viewWidth();
    const vh = this._viewHeight();
    const scale = Math.min(vw / (w + 120), vh / (h + 120));
    this.camera.scale = Math.max(this.minScale, Math.min(scale, 1.4));
    this.camera.x = vw / 2 - ((minX + maxX) / 2) * this.camera.scale;
    this.camera.y = vh / 2 - ((minY + maxY) / 2) * this.camera.scale;
  }

  // ---- 坐标变换 ----

  _screenToWorld(sx, sy) {
    return {
      x: (sx - this.camera.x) / this.camera.scale,
      y: (sy - this.camera.y) / this.camera.scale,
    };
  }

  _worldToScreen(x, y) {
    return {
      x: x * this.camera.scale + this.camera.x,
      y: y * this.camera.scale + this.camera.y,
    };
  }

  // ---- 交互事件 ----

  _bindEvents() {
    const c = this.canvas;

    c.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });

    c.addEventListener('mousedown', (e) => this._onMouseDown(e));
    window.addEventListener('mousemove', (e) => this._onMouseMove(e));
    window.addEventListener('mouseup', (e) => this._onMouseUp(e));

    c.addEventListener('dblclick', (e) => this._onDblClick(e));

    c.addEventListener('mousemove', (e) => this._onHover(e));

    c.addEventListener('contextmenu', (e) => this._onContextMenu(e));

    // 触摸：单指平移
    c.addEventListener('touchstart', (e) => this._onTouchStart(e), { passive: false });
    c.addEventListener('touchmove', (e) => this._onTouchMove(e), { passive: false });
    c.addEventListener('touchend', (e) => this._onTouchEnd(e));

    window.addEventListener('resize', () => this._resize());
    this._resize();
  }

  _clientPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  _onWheel(e) {
    e.preventDefault();
    const { x: mx, y: my } = this._clientPos(e);
    const world = this._screenToWorld(mx, my);
    const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
    const next = Math.max(this.minScale, Math.min(this.maxScale, this.camera.scale * factor));
    this.camera.x = mx - world.x * next;
    this.camera.y = my - world.y * next;
    this.camera.scale = next;
  }

  _hitNode(sx, sy) {
    // 从后往前（上层节点优先）
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      const p = this._worldToScreen(n.x, n.y);
      const r = this._nodeRadius(n) + 4;
      const dx = sx - p.x;
      const dy = sy - p.y;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  }

  _onMouseDown(e) {
    // 右键（button===2）仅用于弹出上下文菜单，不进入拖拽/点击逻辑，
    // 避免右键后松开时被 _onMouseUp 误判为「点击」而触发 onNodeClick。
    if (e.button === 2) return;
    const { x, y } = this._clientPos(e);
    const node = this._hitNode(x, y);
    if (node) {
      const world = this._screenToWorld(x, y);
      this.dragging = {
        id: node.id,
        offsetX: world.x - node.x,
        offsetY: world.y - node.y,
        lastX: x,
        lastY: y,
        vx: 0,
        vy: 0,
        // 记录按下位置与命中的节点，用于区分「点击」与「拖拽」
        startX: x,
        startY: y,
        nodeId: node.id,
        moved: false,
      };
      node.vx = 0;
      node.vy = 0;
    } else {
      this.panning = { startX: x, startY: y, camX: this.camera.x, camY: this.camera.y, moved: false };
    }
  }

  _onMouseMove(e) {
    const { x, y } = this._clientPos(e);
    if (this.dragging) {
      // 位移超过阈值则判定为拖拽（而非点击）
      const dx = x - this.dragging.startX;
      const dy = y - this.dragging.startY;
      if (!this.dragging.moved && dx * dx + dy * dy > 9) {
        this.dragging.moved = true;
      }
      const world = this._screenToWorld(x, y);
      const node = this.nodeIndex.get(this.dragging.id);
      if (node) {
        const nx = world.x - this.dragging.offsetX;
        const ny = world.y - this.dragging.offsetY;
        this.dragging.vx = nx - node.x;
        this.dragging.vy = ny - node.y;
        node.x = nx;
        node.y = ny;
      }
      this.dragging.lastX = x;
      this.dragging.lastY = y;
    } else if (this.panning) {
      const dx = x - this.panning.startX;
      const dy = y - this.panning.startY;
      if (!this.panning.moved && dx * dx + dy * dy > 9) {
        this.panning.moved = true;
      }
      this.camera.x = this.panning.camX + (x - this.panning.startX);
      this.camera.y = this.panning.camY + (y - this.panning.startY);
    }
  }

  _onMouseUp() {
    if (this.dragging) {
      const wasClick = !this.dragging.moved;
      const nodeId = this.dragging.nodeId;
      const node = this.nodeIndex.get(this.dragging.id);
      if (node) {
        node.vx = this.dragging.vx * 0.6;
        node.vy = this.dragging.vy * 0.6;
      }
      this.dragging = null;
      // 甩动后唤醒物理，让布局自然收敛一次
      this._settled = false;

      // 没有拖拽位移 → 视为「点击」，触发节点点击回调（打开笔记）
      if (wasClick && this.callbacks.onNodeClick) {
        const clicked = this.nodeIndex.get(nodeId);
        if (clicked) this.callbacks.onNodeClick(clicked);
      }
    }
    // 单击空白（未拖拽平移）→ 若处于局部图聚焦，则退出聚焦
    if (this.panning && !this.panning.moved && this.localFocusId && this.callbacks.onBlankClick) {
      this.callbacks.onBlankClick();
    }
    this.panning = null;
  }

  _onDblClick(e) {
    const { x, y } = this._clientPos(e);
    const node = this._hitNode(x, y);
    if (node && node.isGhost && this.callbacks.onGhostDblClick) {
      this.callbacks.onGhostDblClick(node);
    }
  }

  _onContextMenu(e) {
    e.preventDefault();
    const { x, y } = this._clientPos(e);
    const node = this._hitNode(x, y);
    if (node && this.callbacks.onNodeContextMenu) {
      // 用屏幕坐标（clientX/clientY）方便上层定位菜单
      this.callbacks.onNodeContextMenu(node, e.clientX, e.clientY);
    }
  }

  _onHover(e) {
    const { x, y } = this._clientPos(e);
    const node = this._hitNode(x, y);
    const id = node ? node.id : null;
    if (id !== this.hoverId) {
      this.hoverId = id;
      if (this.callbacks.onHoverChange) this.callbacks.onHoverChange(id);
    }
  }

  _onTouchStart(e) {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      const rect = this.canvas.getBoundingClientRect();
      this.panning = {
        startX: t.clientX - rect.left,
        startY: t.clientY - rect.top,
        camX: this.camera.x,
        camY: this.camera.y,
      };
    }
  }

  _onTouchMove(e) {
    if (e.touches.length === 1 && this.panning) {
      e.preventDefault();
      const t = e.touches[0];
      const rect = this.canvas.getBoundingClientRect();
      const x = t.clientX - rect.left;
      const y = t.clientY - rect.top;
      this.camera.x = this.panning.camX + (x - this.panning.startX);
      this.camera.y = this.panning.camY + (y - this.panning.startY);
    }
  }

  _onTouchEnd() {
    this.panning = null;
  }

  // ---- 公开控制 ----

  resetView() {
    // 先同步最新画布尺寸（折叠侧栏/编辑器后 clientWidth 可能已变化），
    // 再按当前节点包围盒居中，确保视图跟随面板缩放自动回到中心。
    this._resize();
    this._fitView();
  }

  togglePause() {
    this.paused = !this.paused;
    return this.paused;
  }

  setSearch(term) {
    this.searchTerm = (term || '').trim().toLowerCase();
  }

  focusNode(id) {
    this.focusId = id;
  }

  clearFocus() {
    this.focusId = null;
  }

  /**
   * 点击节点：普通节点跳转笔记；幽灵节点进入聚焦模式。
   */
  handleClickAt(sx, sy) {
    const node = this._hitNode(sx, sy);
    if (!node) return;
    if (node.isGhost) {
      this.focusId = node.id;
      return;
    }
    if (this.callbacks.onNodeClick) this.callbacks.onNodeClick(node);
  }

  // ---- 物理与更新 ----

  _update(dt) {
    // 星尘漂移
    for (const s of this.stars) {
      s.tw += s.speed * dt;
    }

    if (this.paused) return;
    if (this.dragging) return; // 拖拽中交给手动，物理暂停
    if (this._settled) return; // 已收敛：暂停物理，避免每帧微幅抖动

    // 每帧跑几步物理以加速收敛
    const steps = 2;
    for (let i = 0; i < steps; i++) {
      this.nodes = step(this.nodes, this.edges, {
        width: this._viewWidth() / Math.max(this.camera.scale, 0.4),
        height: this._viewHeight() / Math.max(this.camera.scale, 0.4),
        repulsion: 3200,
        springLength: 90,
        springStrength: 0.04,
        gravity: 0.03,
        damping: 0.85,
        maxVelocity: 22,
      });
    }
    this._rebuildIndex();

    // 能量足够低即判定收敛，此后停止物理计算，彻底消除抖动
    const e = this._energy();
    if (e < 0.5) {
      this._settled = true;
    }
  }

  // 计算当前系统动能（速度平方和），用于收敛判定
  _energy() {
    let e = 0;
    for (const n of this.nodes) {
      e += (n.vx || 0) * (n.vx || 0) + (n.vy || 0) * (n.vy || 0);
    }
    return e;
  }

  _rebuildIndex() {
    this.nodeIndex = new Map();
    for (const n of this.nodes) this.nodeIndex.set(n.id, n);
  }

  // ---- 着色与过滤 ----

  /**
   * 根据当前 colorMode 计算节点颜色。
   * @param {Object} n
   * @returns {{fill: string, stroke: string}}
   */
  _colorForNode(n) {
    if (n.isGhost) return GHOST_COLOR;
    const c = this.isDark ? colorForDark : colorFor;
    if (this.colorMode === 'none') {
      return this.isDark
        ? { fill: '#94a3b8', stroke: '#cbd5e1' }
        : { fill: '#64748b', stroke: '#475569' };
    }
    if (this.colorMode === 'tag') {
      // 优先使用用户为该笔记指定的「着色标签」（多标签时自行选择），
      // 否则退回第一个标签。
      const t = n.colorTag || (n.tags && n.tags[0]) || '';
      if (!t) return this.isDark ? GROUP_PALETTE_DARK[0] : GROUP_PALETTE[0];
      // 若用户为该标签指定过自定义颜色，则优先使用（全局「标签→颜色」映射）
      const custom = this.tagColorMap.get(t);
      if (custom) return custom;
      return c(t);
    }
    return c(n.folder ?? n.id);
  }

  /**
   * 设置主题（浅色/深色），并重新分配节点颜色。
   * @param {boolean} isDark
   */
  setTheme(isDark) {
    this.isDark = !!isDark;
    for (const n of this.nodes) {
      if (!n.isGhost) n._color = this._colorForNode(n);
    }
  }

  /**
   * 设置分组着色模式。
   * @param {'folder'|'tag'|'none'} mode
   */
  setColorMode(mode) {
    this.colorMode = mode;
    for (const n of this.nodes) {
      if (!n.isGhost) n._color = this._colorForNode(n);
    }
  }

  /**
   * 设置标签→颜色映射（用户为标签指定的自定义颜色）。
   * 传入 plain object { tag: '#hex' }，内部换算为 {fill,stroke} 存储。
   * @param {Object<string, string>} map 标签 -> hex 色值
   */
  setTagColorMap(map) {
    this.tagColorMap = new Map();
    if (map) {
      for (const [tag, hex] of Object.entries(map)) {
        this.tagColorMap.set(tag, hexToColor(hex));
      }
    }
    for (const n of this.nodes) {
      if (!n.isGhost) n._color = this._colorForNode(n);
    }
  }

  /**
   * 设置是否默认显示全部标签。
   * @param {boolean} show
   */
  setShowLabels(show) {
    this.showLabels = show;
  }

  /**
   * 设置局部图中心节点（只看该节点及其一阶邻居）。
   * @param {string|null} id
   */
  setLocalFocus(id) {
    this.localFocusId = id;
  }

  /**
   * 判断节点是否在当前局部图范围内可见。
   * @param {Object} n
   */
  _isInLocalView(n) {
    if (!this.localFocusId) return true;
    if (n.id === this.localFocusId) return true;
    // 局部图：中心节点的一阶邻居也可见（基于 localFocusId，而非另一套 focusId）
    for (const e of this.edges) {
      if (e.source === this.localFocusId && e.target === n.id) return true;
      if (e.target === this.localFocusId && e.source === n.id) return true;
    }
    return false;
  }

  // ---- 绘制 ----

  _nodeRadius(n) {
    const degree = n.degree || 0;
    const base = 3;
    const r = base + Math.min(degree, 12) * 0.6;
    if (this.hoverId === n.id) return r * 1.6;
    return r;
  }

  _isFocusedNeighbor(id) {
    if (!this.focusId) return false;
    if (id === this.focusId) return true;
    const edges = this.edges;
    for (const e of edges) {
      if (e.source === this.focusId && e.target === id) return true;
      if (e.target === this.focusId && e.source === id) return true;
    }
    return false;
  }

  _alphaForNode(n) {
    // 局部图：范围外的节点淡出
    if (!this._isInLocalView(n)) return FOCUS_DIM;
    if (!this.focusId) return 1;
    if (this.searchTerm) return this._matches(n) ? 1 : FOCUS_DIM;
    if (this._isFocusedNeighbor(n.id)) return 1;
    return FOCUS_DIM;
  }

  _matches(n) {
    if (!this.searchTerm) return true;
    const label = (n.label || '').toLowerCase();
    const tags = (n.tags || []).join(' ').toLowerCase();
    return label.includes(this.searchTerm) || tags.includes(this.searchTerm);
  }

  _draw() {
    const ctx = this.ctx;
    const w = this._viewWidth();
    const h = this._viewHeight();
    this._resize();

    this._drawBackground(ctx, w, h);
    this._drawStars(ctx, w, h);

    ctx.save();
    ctx.translate(this.camera.x, this.camera.y);
    ctx.scale(this.camera.scale, this.camera.scale);

    this._drawEdges(ctx);
    this._drawNodes(ctx);
    this._drawLabels(ctx);

    ctx.restore();
  }

  _drawBackground(ctx, w, h) {
    // 背景色跟随主题：浅色米白 / 深色深蓝黑
    ctx.fillStyle = this.isDark ? '#0a0d14' : '#f7f8fa';
    ctx.fillRect(0, 0, w, h);
  }

  _drawStars() {
    // 浅色主题：不绘制星尘
  }

  _drawEdges(ctx) {
    const edges = this.edges;
    const hasHover = !!this.hoverId;
    const hasFocus = !!this.focusId;

    for (const e of edges) {
      const a = this.nodeIndex.get(e.source);
      const b = this.nodeIndex.get(e.target);
      if (!a || !b) continue;

      // 局部图：范围外的边淡出
      if (!this._isInLocalView(a) && !this._isInLocalView(b)) {
        continue;
      }
      if (this.localFocusId && !this._isInLocalView(a) && !this._isInLocalView(b)) {
        continue;
      }
      if (this.localFocusId) {
        // 局部图只画与中心直接相关的边
        if (a.id !== this.localFocusId && b.id !== this.localFocusId) continue;
      }

      // 是否与当前悬停/聚焦节点直接相连
      const adjacentToHover =
        hasHover && (e.source === this.hoverId || e.target === this.hoverId);
      const adjacentToFocus =
        hasFocus &&
        (this._isFocusedNeighbor(e.source) && this._isFocusedNeighbor(e.target));

      // 低透明度细线为默认态；悬停/聚焦时才高亮
      let alpha = 0.28;
      let width = 0.7;
      if (adjacentToHover || adjacentToFocus) {
        alpha = 0.65;
        width = 1.2;
      } else if (hasFocus || (hasHover && !adjacentToHover)) {
        alpha = FOCUS_DIM;
      } else if (this.searchTerm) {
        const hit = this._matches(a) && this._matches(b);
        alpha = hit ? 0.5 : FOCUS_DIM;
      }

      const sx = a.x;
      const sy = a.y;
      const tx = b.x;
      const ty = b.y;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = this.isDark ? 'rgba(148,163,184,1)' : '#94a3b8';
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(tx, ty);
      ctx.stroke();
      ctx.restore();
    }
  }

  _drawNodes(ctx) {
    for (const n of this.nodes) {
      this._drawNode(ctx, n);
    }
  }

  _drawNode(ctx, n) {
    const x = n.x;
    const y = n.y;
    const r = this._nodeRadius(n);
    const alpha = this._alphaForNode(n);
    const color = n._color || this._colorForNode(n);

    ctx.save();
    ctx.globalAlpha = alpha;

    if (n.isGhost) {
      // 幽灵节点：极细虚线空心圆，无填充
      ctx.strokeStyle = color.stroke;
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(x, y, r + 1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    } else {
      // 纯净实心小圆点（Obsidian 风格，无描边无光晕）
      ctx.fillStyle = color.fill;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  /**
   * 标签单独一层绘制，用于防重叠与智能显隐。
   * 注意：本方法在 ctx 已完成 translate+scale 之后调用，
   * 因此直接用节点世界坐标（n.x, n.y），不得再次乘 camera.scale。
   * 字号按 1/scale 反向补偿，使屏幕上的文字大小恒定。
   */
  _drawLabels(ctx) {
    // 高缩放时显示全部标签（或设置开启）
    const showAll = this.showLabels || this.camera.scale > 1.1;

    const candidates = this.nodes.filter((n) => {
      if (this.hoverId === n.id || this.focusId === n.id) return true;
      if (showAll && !n.isGhost) return true;
      return false;
    });

    // 按 degree 降序，优先显示重要标签
    candidates.sort((a, b) => (b.degree || 0) - (a.degree || 0));

    const placed = []; // 已放置标签的世界坐标矩形，用于防重叠
    // 屏幕恒定字号，再除以 scale 换算到世界坐标
    const fontSizeScreen = 11;
    const fontSize = fontSizeScreen / this.camera.scale;

    for (const n of candidates) {
      const alpha = this._alphaForNode(n);
      if (alpha < 0.5) continue;

      // 世界坐标（已处于变换后的坐标系）
      const wx = n.x;
      const wy = n.y;
      const r = this._nodeRadius(n);

      const label = n.label || n.id;
      ctx.save();
      ctx.font = `${fontSize}px -apple-system, "Segoe UI", system-ui, sans-serif`;
      const w = ctx.measureText(label).width;
      ctx.restore();

      const boxX = wx - w / 2;
      const boxY = wy + r + 4;
      const boxW = w;
      const boxH = fontSize + 4;

      // 防重叠：与已放置标签碰撞则跳过
      let overlap = false;
      for (const p of placed) {
        if (
          boxX < p.x + p.w &&
          boxX + boxW > p.x &&
          boxY < p.y + p.h &&
          boxY + boxH > p.y
        ) {
          overlap = true;
          break;
        }
      }
      if (overlap) continue;
      placed.push({ x: boxX, y: boxY, w: boxW, h: boxH });

      ctx.save();
      ctx.globalAlpha = Math.max(alpha, 0.5);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.font = `${fontSize}px -apple-system, "Segoe UI", system-ui, sans-serif`;

      ctx.fillStyle = this.isDark ? 'rgba(203,213,225,0.9)' : 'rgba(51,65,85,0.9)';
      ctx.fillText(label, wx, boxY);
      ctx.restore();
    }
  }

  /**
   * 将 hex 颜色转为带透明度的 rgba 字符串。
   * @param {string} hex
   * @param {number} a
   */
  _withAlpha(hex, a) {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (!m) return hex;
    const v = parseInt(m[1], 16);
    const r = (v >> 16) & 255;
    const g = (v >> 8) & 255;
    const b = v & 255;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }
}
