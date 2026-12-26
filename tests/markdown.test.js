import { describe, it, expect } from 'vitest';
import {
  escapeHtml,
  renderInline,
  renderMarkdown,
  wikiLinkHtml,
} from '../src/utils/markdown.js';

describe('escapeHtml', () => {
  it('转义 HTML 特殊字符', () => {
    expect(escapeHtml('<script>&"\'')).toBe(
      '&lt;script&gt;&amp;&quot;&#39;'
    );
  });
});

describe('renderInline', () => {
  it('渲染加粗', () => {
    expect(renderInline('**bold**')).toContain('<strong>bold</strong>');
  });

  it('渲染斜体', () => {
    expect(renderInline('*italic*')).toContain('<em>italic</em>');
  });

  it('渲染行内代码', () => {
    expect(renderInline('`code`')).toContain('<code>code</code>');
  });

  it('将 [[双链]] 渲染为可点击高亮内链', () => {
    const html = renderInline('看 [[Note]] 这里');
    expect(html).toContain('class="wiki-link"');
    expect(html).toContain('data-target="Note"');
    expect(html).toContain('Note');
  });

  it('自定义 onWikiLink 回调生效', () => {
    const html = renderInline('[[X]]', {
      onWikiLink: (t) => `<a data-x="${t}">${t}</a>`,
    });
    expect(html).toContain('data-x="X"');
  });
});

describe('renderMarkdown', () => {
  it('渲染标题', () => {
    expect(renderMarkdown('# 标题')).toContain('<h1>标题</h1>');
    expect(renderMarkdown('## 二级')).toContain('<h2>二级</h2>');
  });

  it('渲染无序列表', () => {
    const html = renderMarkdown('- a\n- b');
    expect(html).toContain('<ul>');
    expect(html).toContain('<li>a</li>');
    expect(html).toContain('<li>b</li>');
  });

  it('渲染有序列表', () => {
    const html = renderMarkdown('1. one\n2. two');
    expect(html).toContain('<ol>');
    expect(html).toContain('<li>one</li>');
    expect(html).toContain('<li>two</li>');
  });

  it('渲染围栏代码块并转义内容', () => {
    const html = renderMarkdown('```js\nconst a = 1;\n```');
    expect(html).toContain('<pre>');
    expect(html).toContain('<code class="language-js">');
    expect(html).toContain('const a = 1;');
  });

  it('渲染段落', () => {
    expect(renderMarkdown('普通段落')).toContain('<p>普通段落</p>');
  });

  it('渲染任务清单（未完成与已完成）', () => {
    const html = renderMarkdown('- [ ] 待办\n- [x] 已完成');
    expect(html).toContain('class="task-list"');
    expect(html).toContain('type="checkbox" disabled');
    expect(html).toContain('type="checkbox" disabled checked');
    expect(html).toContain('待办');
    expect(html).toContain('已完成');
  });

  it('渲染表格', () => {
    const html = renderMarkdown('| 名称 | 数量 |\n| --- | --- |\n| 苹果 | 3 |');
    expect(html).toContain('<table>');
    expect(html).toContain('<th>名称</th>');
    expect(html).toContain('<td>苹果</td>');
  });

  it('渲染水平分割线', () => {
    expect(renderMarkdown('段落\n\n---\n\n下一段')).toContain('<hr>');
  });
});

describe('XSS 防护', () => {
  it('转义注入的 script 标签', () => {
    const html = renderMarkdown('<script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('双链目标中的脚本也被转义', () => {
    const html = renderInline('[[<img src=x onerror=alert(1)>]]');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
  });

  it('标题与列表内容中的 HTML 被转义', () => {
    expect(renderMarkdown('# <b>hi</b>')).not.toContain('<b>');
    expect(renderMarkdown('- <i>x</i>')).not.toContain('<i>');
  });
});

describe('wikiLinkHtml', () => {
  it('返回带 data-target 的高亮内链', () => {
    const html = wikiLinkHtml('Target');
    expect(html).toContain('class="wiki-link"');
    expect(html).toContain('data-target="Target"');
  });
});
