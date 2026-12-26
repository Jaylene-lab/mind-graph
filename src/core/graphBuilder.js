/**
 * graphBuilder.js
 *
 * 依据一组笔记（文件）构建知识图谱。
 * 输入：笔记数组，每项形如 { id, title, content, tags? }
 * 输出：{ nodes, edges }
 *  - nodes: { id, label, degree, isGhost, backlinks }
 *  - edges: { source, target }
 *
 * 概念：
 *  - 幽灵节点（isGhost）：被某篇笔记通过 [[双链]] 引用、
 *    但自身并不作为真实笔记存在的节点，用于在图中占位。
 *  - degree：节点的度（与该节点相连的边数）。
 *  - 反向链接索引（backlinks）：指向该节点的来源节点 id 列表。
 */

/**
 * 构建知识图谱。
 * @param {Array<{ id: string, title: string, content: string, tags?: string[] }>} notes 笔记数组
 * @param {{ links: string[], tags: string[] }} parser 解析函数集合（默认使用 linkParser）
 * @returns {{ nodes: Array, edges: Array }}
 */
export function buildGraph(notes, { parseLinks } = {}) {
  const nodes = [];
  const edges = [];
  const nodeIndex = new Map(); // id -> node 对象
  const titleIndex = new Map(); // title(小写去空白) -> node id，用于同名去重

  // 1) 为每篇真实笔记建立节点
  for (const note of notes) {
    const node = {
      id: note.id,
      label: note.title ?? note.id,
      folder: note.folder ?? null,
      degree: 0,
      isGhost: false,
      backlinks: [],
      tags: note.tags ?? [],
      colorTag: note.colorTag ?? null,
    };
    nodes.push(node);
    nodeIndex.set(note.id, node);
    // 标题别名索引（用于双链按标题匹配，避免重复生成幽灵节点）
    titleIndex.set(normalizeKey(node.label), note.id);
  }

  // 2) 解析每篇笔记的双链，建立边，并确保目标节点存在
  const seenEdges = new Set();

  for (const note of notes) {
    let links;
    if (parseLinks) {
      links = parseLinks(note.content).links;
    } else {
      // 兜底：仅提取 [[...]] 作为双链
      links = extractLinksFallback(note.content);
    }

    for (const target of links) {
      // 解析目标节点：优先按 id 匹配，再按标题匹配，最后才是幽灵节点
      let targetId = resolveTargetId(target, nodeIndex, titleIndex);

      if (targetId === null) {
        // 无真实节点对应，创建幽灵节点（以目标名为 id，保证同名唯一）
        targetId = target;
        if (!nodeIndex.has(targetId)) {
          const ghost = {
            id: targetId,
            label: target,
            degree: 0,
            isGhost: true,
            backlinks: [],
            tags: [],
          };
          nodes.push(ghost);
          nodeIndex.set(targetId, ghost);
        }
      }

      const source = note.id;
      const edgeKey = `${source}\u0000${targetId}`;
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);

      const sourceNode = nodeIndex.get(source);
      const targetNode = nodeIndex.get(targetId);

      edges.push({ source, target: targetId });

      sourceNode.degree += 1;
      targetNode.degree += 1;
      targetNode.backlinks.push(source);
    }
  }

  // 3) 去重 backlinks（同一来源对同一目标只算一次，边已去重，通常无需；保险起见）
  for (const node of nodes) {
    node.backlinks = Array.from(new Set(node.backlinks));
  }

  return { nodes, edges };
}

/**
 * 归一化标题为索引 key（小写 + 去空白）。
 * @param {string} s
 * @returns {string}
 */
function normalizeKey(s) {
  return String(s).toLowerCase().replace(/\s+/g, '');
}

/**
 * 解析双链目标对应的节点 id：
 *  1. 目标名精确等于某节点 id；
 *  2. 目标名匹配某真实节点的标题（同名去重）；
 *  3. 否则返回 null（交由调用方创建幽灵节点）。
 * @param {string} target 双链目标名
 * @param {Map} nodeIndex id -> node
 * @param {Map} titleIndex 归一化标题 -> id
 * @returns {string|null}
 */
function resolveTargetId(target, nodeIndex, titleIndex) {
  if (nodeIndex.has(target)) return target;
  const key = normalizeKey(target);
  if (titleIndex.has(key)) return titleIndex.get(key);
  return null;
}

/**
 * 兜底双链提取（不依赖 linkParser 时的降级实现）。
 * @param {string} content Markdown 文本
 * @returns {string[]} 双链目标名数组
 */
function extractLinksFallback(content) {
  const links = [];
  const seen = new Set();
  const regex = /\[\[([^\[\]]+?)\]\]/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    const name = match[1].trim();
    if (name === '' || seen.has(name)) continue;
    seen.add(name);
    links.push(name);
  }
  return links;
}

/**
 * 获取节点的反向链接索引。
 * @param {Array} nodes 节点数组
 * @param {string} id 节点 id
 * @returns {string[]} 指向该节点的来源节点 id 列表
 */
export function getBacklinks(nodes, id) {
  const node = nodes.find((n) => n.id === id);
  return node ? node.backlinks : [];
}
