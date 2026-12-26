/**
 * markdown.js
 *
 * 极简 Markdown 渲染器（无重型编辑器库，核心手写）。
 * 支持：
 *  - 标题（# ~ ######）
 *  - 加粗 **text**
 *  - 斜体 *text*
 *  - 围栏代码块（```lang ... ```）
 *  - 行内代码 `code`
 *  - 无序列表（- / * / +）
 *  - 有序列表（1. 2. 3.）
 *  - 任务清单（- [ ] / - [x]）
 *  - 表格（| a | b | 配分隔行）
 *  - 水平分割线（---）
 *  - 段落
 *  - [[双链]] 渲染为可点击、高亮的内链（返回结构化 token，供上层绑定事件）
 *  - XSS 防护：所有用户文本经 HTML 转义后再注入
 */

/**
 * 转义 HTML 特殊字符，防止 XSS。
 * @param {string} str 原始字符串
 * @returns {string} 转义后的字符串
 */
export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 渲染行内内容：
 *  - [[双链]] -> 高亮可点击内链
 *  - `行内代码` -> <code>
 *  - **加粗** -> <strong>
 *  - *斜体* -> <em>
 * 其余文本转义输出。
 * @param {string} text 行内文本
 * @param {{ onWikiLink?: (target: string) => string }} [opts]
 * @returns {string} 渲染后的 HTML 片段
 */
export function renderInline(text, opts = {}) {
  // 先整体转义，再在安全文本上匹配特殊语法（[[...]] 内容也需转义）
  let result = '';
  // 使用正则拆分：优先级 行内代码 > 双链 > 加粗 > 斜体
  const regex = /(`[^`]+`|\[\[[^\[\]]+\]\]|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    // 前缀普通文本转义
    result += escapeHtml(text.slice(lastIndex, match.index));

    const token = match[0];

    if (token.startsWith('`') && token.endsWith('`') && token.length >= 2) {
      const code = token.slice(1, -1);
      result += `<code>${escapeHtml(code)}</code>`;
    } else if (token.startsWith('[[') && token.endsWith(']]')) {
      const target = token.slice(2, -2).trim();
      const label = escapeHtml(target);
      // 允许外部自定义链接渲染（如绑定 data-target 或 href）
      if (typeof opts.onWikiLink === 'function') {
        result += opts.onWikiLink(target);
      } else {
        result += `<a class="wiki-link" href="#${encodeURIComponent(target)}" data-target="${escapeHtml(target)}">${label}</a>`;
      }
    } else if (token.startsWith('**') && token.endsWith('**')) {
      const inner = token.slice(2, -2);
      result += `<strong>${renderInline(inner, opts)}</strong>`;
    } else if (token.startsWith('*') && token.endsWith('*')) {
      const inner = token.slice(1, -1);
      result += `<em>${renderInline(inner, opts)}</em>`;
    } else {
      result += escapeHtml(token);
    }

    lastIndex = regex.lastIndex;
  }

  result += escapeHtml(text.slice(lastIndex));
  return result;
}

/**
 * 渲染一段 Markdown 文本为 HTML。
 * @param {string} markdown Markdown 源文本
 * @param {{ onWikiLink?: (target: string) => string }} [opts]
 * @returns {string} 渲染后的 HTML
 */
export function renderMarkdown(markdown, opts = {}) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const html = [];
  let inFence = false;
  let fenceLang = '';
  let fenceBuffer = [];

  const closeFence = () => {
    const code = fenceBuffer.join('\n');
    const langAttr = fenceLang ? ` class="language-${escapeHtml(fenceLang)}"` : '';
    html.push(`<pre><code${langAttr}>${escapeHtml(code)}</code></pre>`);
    fenceBuffer = [];
    fenceLang = '';
    inFence = false;
  };

  let paragraph = [];
  let tableBuffer = [];

  const flushTable = () => {
    if (tableBuffer.length === 0) return;
    const rows = tableBuffer
      .map((l) =>
        l
          .replace(/^\s*\|\s*/, '')
          .replace(/\s*\|\s*$/, '')
          .split('|')
          .map((c) => c.trim())
      )
      .filter((cells) => cells.some((c) => c !== ''));
    if (rows.length === 0) {
      tableBuffer = [];
      return;
    }
    // 检测分隔行（由 -、: 组成）
    let header = rows[0];
    let body = rows.slice(1);
    if (
      body.length > 0 &&
      body[0].every((c) => /^:?-+:?$/.test(c))
    ) {
      body = body.slice(1);
    } else {
      header = null;
      body = rows;
    }
    const renderRow = (cells, tag) => {
      const inner = cells.map((c) => `<${tag}>${renderInline(c, opts)}</${tag}>`).join('');
      return `<tr>${inner}</tr>`;
    };
    let out = '<table>';
    if (header) out += `<thead>${renderRow(header, 'th')}</thead>`;
    out += `<tbody>${body.map((r) => renderRow(r, 'td')).join('')}</tbody></table>`;
    html.push(out);
    tableBuffer = [];
  };

  const flushParagraph = () => {
    flushTable();
    if (paragraph.length > 0) {
      const content = paragraph.join(' ');
      html.push(`<p>${renderInline(content, opts)}</p>`);
      paragraph = [];
    }
  };

  const flushList = (items, ordered) => {
    if (items.length === 0) return;
    const tag = ordered ? 'ol' : 'ul';
    const itemsHtml = items
      .map((item) => `<li>${renderInline(item, opts)}</li>`)
      .join('');
    html.push(`<${tag}>${itemsHtml}</${tag}>`);
  };

  const flushTaskList = (items) => {
    if (items.length === 0) return;
    const itemsHtml = items
      .map((t) => {
        const checked = t.checked ? ' checked' : '';
        return `<li class="task-item"><input type="checkbox" disabled${checked}><span>${renderInline(t.text, opts)}</span></li>`;
      })
      .join('');
    html.push(`<ul class="task-list">${itemsHtml}</ul>`);
  };

  let listItems = [];
  let listOrdered = false;
  let inList = false;

  let taskItems = [];
  let inTaskList = false;

  const flushListBuffer = () => {
    flushTable();
    if (inList) {
      flushList(listItems, listOrdered);
      listItems = [];
      inList = false;
    }
    if (inTaskList) {
      flushTaskList(taskItems);
      taskItems = [];
      inTaskList = false;
    }
  };

  for (const line of lines) {
    // 围栏代码块
    if (line.trim().startsWith('```') || line.trim().startsWith('~~~')) {
      if (!inFence) {
        flushParagraph();
        flushListBuffer();
        inFence = true;
        fenceLang = line.trim().slice(3).trim();
        fenceBuffer = [];
      } else {
        closeFence();
      }
      continue;
    }

    if (inFence) {
      fenceBuffer.push(line);
      continue;
    }

    // 标题
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      flushParagraph();
      flushListBuffer();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2], opts)}</h${level}>`);
      continue;
    }

    // 任务清单
    const task = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
    if (task) {
      flushParagraph();
      flushListBuffer();
      if (!inTaskList) inTaskList = true;
      taskItems.push({ checked: task[1].toLowerCase() === 'x', text: task[2] });
      continue;
    }

    // 水平分割线
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      flushListBuffer();
      html.push('<hr>');
      continue;
    }

    // 表格行（以 | 开头，含至少一个 |）
    if (line.trim().startsWith('|') && line.trim().includes('|')) {
      // 注意：不要在这里 flushParagraph，否则会触发 flushTable 把连续表格行拆散。
      // 表格由后续的非表格块触发 flushTable（见 flushParagraph / 结尾）。
      tableBuffer.push(line.trim());
      continue;
    }

    // 无序列表
    const ul = line.match(/^\s*[-*+]\s+(.*)$/);
    if (ul) {
      flushParagraph();
      if (!inList || listOrdered) {
        flushListBuffer();
        inList = true;
        listOrdered = false;
      }
      listItems.push(ul[1]);
      continue;
    }

    // 有序列表
    const ol = line.match(/^\s*\d+\.\s+(.*)$/);
    if (ol) {
      flushParagraph();
      if (!inList || !listOrdered) {
        flushListBuffer();
        inList = true;
        listOrdered = true;
      }
      listItems.push(ol[1]);
      continue;
    }

    // 空行：结束段落与列表
    if (line.trim() === '') {
      flushParagraph();
      flushListBuffer();
      continue;
    }

    // 普通文本行，累积为段落
    flushListBuffer();
    paragraph.push(line.trim());
  }

  flushParagraph();
  flushListBuffer();
  if (inFence) closeFence();

  return html.join('\n');
}

/**
 * 便捷：将双链渲染为带 data-target 属性的可点击高亮元素。
 * @param {string} target 双链目标
 * @returns {string} HTML 片段
 */
export function wikiLinkHtml(target) {
  const label = escapeHtml(target);
  return `<a class="wiki-link" href="#${encodeURIComponent(target)}" data-target="${label}">${label}</a>`;
}
