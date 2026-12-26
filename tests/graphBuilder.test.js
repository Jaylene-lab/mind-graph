import { describe, it, expect } from 'vitest';
import { buildGraph, getBacklinks } from '../src/core/graphBuilder.js';
import { parseLinks } from '../src/core/linkParser.js';

describe('buildGraph', () => {
  it('生成 nodes 与 edges', () => {
    const notes = [
      { id: 'a', title: 'A', content: '链接 [[b]]' },
      { id: 'b', title: 'B', content: '' },
    ];
    const graph = buildGraph(notes, { parseLinks });
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toEqual({ source: 'a', target: 'b' });
  });

  it('为被引用但未定义的节点创建幽灵节点 isGhost', () => {
    const notes = [
      { id: 'a', title: 'A', content: '链接 [[ghost]]' },
    ];
    const graph = buildGraph(notes, { parseLinks });
    const ghost = graph.nodes.find((n) => n.id === 'ghost');
    expect(ghost).toBeDefined();
    expect(ghost.isGhost).toBe(true);
    expect(graph.nodes.find((n) => n.id === 'a').isGhost).toBe(false);
  });

  it('正确计算 degree（无向度）', () => {
    const notes = [
      { id: 'a', title: 'A', content: '[[b]] [[c]]' },
      { id: 'b', title: 'B', content: '' },
      { id: 'c', title: 'C', content: '' },
    ];
    const graph = buildGraph(notes, { parseLinks });
    const a = graph.nodes.find((n) => n.id === 'a');
    const b = graph.nodes.find((n) => n.id === 'b');
    expect(a.degree).toBe(2);
    expect(b.degree).toBe(1);
  });

  it('去重重复边（同一对节点只记一条边）', () => {
    const notes = [
      { id: 'a', title: 'A', content: '[[b]] 再说一次 [[b]]' },
      { id: 'b', title: 'B', content: '' },
    ];
    const graph = buildGraph(notes, { parseLinks });
    expect(graph.edges).toHaveLength(1);
  });

  it('构建反向链接索引 backlinks', () => {
    const notes = [
      { id: 'a', title: 'A', content: '[[b]]' },
      { id: 'c', title: 'C', content: '[[b]]' },
      { id: 'b', title: 'B', content: '' },
    ];
    const graph = buildGraph(notes, { parseLinks });
    const b = graph.nodes.find((n) => n.id === 'b');
    expect(b.backlinks.sort()).toEqual(['a', 'c']);
    expect(getBacklinks(graph.nodes, 'b').sort()).toEqual(['a', 'c']);
  });

  it('保留笔记自带 tags', () => {
    const notes = [
      { id: 'a', title: 'A', content: '', tags: ['x', 'y'] },
    ];
    const graph = buildGraph(notes, { parseLinks });
    expect(graph.nodes[0].tags).toEqual(['x', 'y']);
  });
});
