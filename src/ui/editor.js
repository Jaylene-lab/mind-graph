/**
 * editor.js
 *
 * 右侧编辑器：标题 + 标签编辑 + Markdown 工具栏 + 编辑/预览双栏切换
 * + 字数统计 + 保存状态 + Backlinks 面板。
 */

import { renderMarkdown, wikiLinkHtml } from '../utils/markdown.js';

/**
 * 渲染编辑器。
 * @param {HTMLElement} root 编辑器容器
 * @param {Object} callbacks
 *   { onChange, onTitleChange, onTagsChange, onWikiLink, onOpenSearch }
 */
export function initEditor(root, callbacks = {}) {
  root.innerHTML = `
    <div class="editor-head">
      <div class="editor-head-top">
        <div class="editor-status" id="editor-status">就绪</div>
        <div class="editor-stats" id="editor-stats"></div>
        <div class="editor-mode" id="editor-mode">
          <button class="mode-btn active" data-mode="edit" title="编辑">
            <svg viewBox="0 0 24 24" width="14" height="14"><path d="M4 20h4L18.5 9.5a2.1 2.1 0 0 0-3-3L5 17v3z"/><path d="M13.5 6.5l3 3"/></svg>
          </button>
          <button class="mode-btn" data-mode="split" title="分屏">
            <svg viewBox="0 0 24 24" width="14" height="14"><path d="M4 5v14M20 5v14M4 12h16"/></svg>
          </button>
        </div>
      </div>
      <div class="editor-title-wrap">
        <input id="editor-title" class="editor-title" type="text" placeholder="笔记标题" />
      </div>
      <div class="editor-tags-wrap">
        <input id="editor-tags" class="editor-tags" type="text" placeholder="标签（用空格分隔，如：#方法论 #笔记）" />
      </div>
    </div>
    <div class="editor-toolbar" id="editor-toolbar">
      <button class="tb-btn" data-cmd="bold" title="加粗 (Ctrl+B)">B</button>
      <button class="tb-btn" data-cmd="italic" title="斜体 (Ctrl+I)">I</button>
      <button class="tb-btn" data-cmd="strike" title="删除线">S</button>
      <span class="tb-sep"></span>
      <button class="tb-btn" data-cmd="h1" title="一级标题">H1</button>
      <button class="tb-btn" data-cmd="h2" title="二级标题">H2</button>
      <button class="tb-btn" data-cmd="h3" title="三级标题">H3</button>
      <span class="tb-sep"></span>
      <button class="tb-btn" data-cmd="ul" title="无序列表">•≡</button>
      <button class="tb-btn" data-cmd="ol" title="有序列表">1≡</button>
      <button class="tb-btn" data-cmd="task" title="任务清单">☑</button>
      <button class="tb-btn" data-cmd="quote" title="引用">❝</button>
      <button class="tb-btn" data-cmd="code" title="行内代码">&lt;/&gt;</button>
      <button class="tb-btn" data-cmd="fence" title="代码块">▤</button>
      <button class="tb-btn" data-cmd="table" title="表格">▦</button>
      <button class="tb-btn" data-cmd="hr" title="水平分割线">—</button>
      <span class="tb-sep"></span>
      <button class="tb-btn" data-cmd="link" title="插入双链 [[ ]]">[[ ]]</button>
      <button class="tb-btn" data-cmd="tag" title="插入标签">#</button>
    </div>
    <div class="editor-body mode-edit" id="editor-body">
      <textarea id="editor-input" class="editor-input" placeholder="用 Markdown 书写，用 [[双链]] 与 #标签 织网…"></textarea>
      <div id="editor-preview" class="editor-preview markdown-body"></div>
    </div>
    <div class="editor-backlinks">
      <div class="backlinks-head">🔗 Backlinks</div>
      <div id="backlinks-body" class="backlinks-body">暂无反向链接</div>
    </div>
  `;

  const title = root.querySelector('#editor-title');
  const tags = root.querySelector('#editor-tags');
  const input = root.querySelector('#editor-input');
  const preview = root.querySelector('#editor-preview');
  const status = root.querySelector('#editor-status');
  const stats = root.querySelector('#editor-stats');
  const backlinksBody = root.querySelector('#backlinks-body');
  const modeBtns = root.querySelectorAll('.mode-btn');
  const body = root.querySelector('#editor-body');

  let statusTimer = null;
  let mode = 'edit'; // edit | split（预览模式已移除）
  let _note = null;

  title.addEventListener('input', () => {
    callbacks.onTitleChange && callbacks.onTitleChange(title.value);
  });

  tags.addEventListener('input', () => {
    const tagList = parseTags(tags.value);
    callbacks.onTagsChange && callbacks.onTagsChange(tagList);
  });

  input.addEventListener('input', () => {
    refreshPreview();
    updateStats();
    setStatus('编辑中…');
    callbacks.onChange && callbacks.onChange(input.value);
    handleLinkAutocomplete();
  });

  // 保证 textarea 右键始终弹出浏览器原生菜单（粘贴/复制/剪切/全选），
  // 不被任何自定义右键菜单或全局监听拦截。
  input.addEventListener('contextmenu', (e) => {
    e.stopPropagation();
  });

  // 模式切换
  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      modeBtns.forEach((b) => b.classList.toggle('active', b === btn));
      applyMode();
    });
  });

  function applyMode() {
    body.classList.remove('mode-edit', 'mode-split', 'mode-preview');
    body.classList.add(`mode-${mode}`);
  }

  function refreshPreview() {
    preview.innerHTML = renderMarkdown(input.value, { onWikiLink: wikiLinkHtml });
    bindWikiLinks(preview);
  }

  function updateStats() {
    const text = input.value;
    const chars = text.length;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    stats.textContent = `${words} 词 · ${chars} 字`;
  }

  // 工具栏命令
  root.querySelector('#editor-toolbar').addEventListener('click', (e) => {
    const btn = e.target.closest('.tb-btn');
    if (!btn) return;
    applyCommand(btn.dataset.cmd);
  });

  function applyCommand(cmd) {
    const el = input;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const sel = el.value.slice(start, end);
    let before = '';
    let after = '';
    let cursorOffset = 0;

    switch (cmd) {
      case 'bold':
        before = '**';
        after = '**';
        break;
      case 'italic':
        before = '*';
        after = '*';
        break;
      case 'strike':
        before = '~~';
        after = '~~';
        break;
      case 'h1':
        before = '\n# ';
        break;
      case 'h2':
        before = '\n## ';
        break;
      case 'h3':
        before = '\n### ';
        break;
      case 'ul':
        before = '\n- ';
        break;
      case 'ol':
        before = '\n1. ';
        break;
      case 'task':
        before = '\n- [ ] ';
        break;
      case 'table':
        before = '\n| 列1 | 列2 |\n| --- | --- |\n| 内容 | 内容 |\n';
        after = '';
        break;
      case 'hr':
        before = '\n---\n';
        after = '';
        break;
      case 'quote':
        before = '\n> ';
        break;
      case 'code':
        before = '`';
        after = '`';
        break;
      case 'fence':
        before = '\n```\n';
        after = '\n```\n';
        break;
      case 'link':
        before = '[[';
        after = ']]';
        break;
      case 'tag':
        before = '#';
        break;
      default:
        return;
    }

    // 占位文字：让插入效果更明显（选中后可直接覆盖输入）
    let placeholder = '';
    if (!sel) {
      if (cmd === 'link') placeholder = '笔记名';
      else if (cmd === 'tag') placeholder = '标签';
      else if (cmd === 'fence') placeholder = '在这里写代码…';
      else if (cmd === 'code') placeholder = '代码';
    }

    const insert = before + (sel || placeholder) + after;
    el.value = el.value.slice(0, start) + insert + el.value.slice(end);
    const newPos = start + before.length;
    const newEnd = newPos + (sel ? sel.length : placeholder.length);
    el.setSelectionRange(newPos, newEnd);
    el.focus();
    // 触发 input
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }

  // ---- 双链自动补全 ----

  // 补全菜单（挂到 body，用 fixed 定位）
  const acMenu = document.createElement('div');
  acMenu.className = 'link-autocomplete hidden';
  acMenu.id = 'link-autocomplete';
  document.body.appendChild(acMenu);

  let acVisible = false;
  let acIndex = 0;
  let acItems = [];
  let acStart = 0; // 双链 [[ 在 textarea 中的起始位置

  function handleLinkAutocomplete() {
    const pos = input.selectionStart;
    const textBefore = input.value.slice(0, pos);
    // 找到最近一个未闭合的 [[ （即 [[ 之后没有 ]]]）
    const openIdx = textBefore.lastIndexOf('[[');
    if (openIdx === -1) {
      hideAutocomplete();
      return;
    }
    const afterOpen = input.value.slice(openIdx + 2);
    const closeIdx = afterOpen.indexOf(']]');
    const segment = textBefore.slice(openIdx + 2); // [[ 之后、光标之前的内容
    // 若 [[ 已闭合，或中间含换行，则不补全
    if (closeIdx !== -1 && closeIdx < pos - openIdx - 2 + 1) {
      // 已闭合
    }
    if (closeIdx !== -1 && openIdx + 2 + closeIdx <= pos) {
      hideAutocomplete();
      return;
    }
    if (/[\n]/.test(segment)) {
      hideAutocomplete();
      return;
    }
    const query = segment.trim().toLowerCase();
    const suggestions = callbacks.getLinkSuggestions ? callbacks.getLinkSuggestions() : [];
    const matched = suggestions
      .filter((s) => !query || s.toLowerCase().includes(query))
      .slice(0, 8);
    if (!matched.length) {
      hideAutocomplete();
      return;
    }
    acItems = matched;
    acStart = openIdx;
    acIndex = 0;
    renderAutocomplete(matched, query);
    positionAutocomplete();
  }

  function renderAutocomplete(items, query) {
    acMenu.innerHTML = items
      .map((it, i) => {
        const label = highlightMatch(it, query);
        return `<div class="ac-item${i === acIndex ? ' active' : ''}" data-index="${i}">${label}</div>`;
      })
      .join('');
    acMenu.classList.remove('hidden');
    acVisible = true;
    acMenu.querySelectorAll('.ac-item').forEach((el) => {
      el.addEventListener('mousedown', (e) => {
        e.preventDefault();
        insertSuggestion(parseInt(el.dataset.index, 10));
      });
    });
  }

  function positionAutocomplete() {
    // 基于 textarea 光标位置估算（简单做法：固定到 textarea 下方）
    const rect = input.getBoundingClientRect();
    acMenu.style.top = `${rect.bottom + 4}px`;
    acMenu.style.left = `${rect.left}px`;
    acMenu.style.width = `${Math.max(rect.width, 200)}px`;
  }

  function insertSuggestion(index) {
    const item = acItems[index];
    if (item == null) return;
    const before = input.value.slice(0, acStart);
    const after = input.value.slice(input.selectionStart);
    const insert = `[[${item}]]`;
    input.value = before + insert + after;
    const newPos = acStart + insert.length;
    input.setSelectionRange(newPos, newPos);
    hideAutocomplete();
    input.focus();
    // 触发 onChange 保存
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function hideAutocomplete() {
    acMenu.classList.add('hidden');
    acVisible = false;
    acItems = [];
  }

  function highlightMatch(text, query) {
    const esc = escapeHtml(text);
    if (!query) return esc;
    const idx = text.toLowerCase().indexOf(query);
    if (idx < 0) return esc;
    const escQ = escapeHtml(query);
    return (
      esc.slice(0, idx) +
      `<mark>${text.slice(idx, idx + query.length)}</mark>` +
      esc.slice(idx + query.length)
    );
  }

  // 键盘导航（补全打开时优先处理）
  input.addEventListener('keydown', (e) => {
    if (!acVisible) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      acIndex = (acIndex + 1) % acItems.length;
      updateAcActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      acIndex = (acIndex - 1 + acItems.length) % acItems.length;
      updateAcActive();
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      insertSuggestion(acIndex);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      hideAutocomplete();
    }
  });

  function updateAcActive() {
    acMenu.querySelectorAll('.ac-item').forEach((el, i) => {
      el.classList.toggle('active', i === acIndex);
    });
  }

  // 点击别处关闭补全
  document.addEventListener('click', (e) => {
    if (!acMenu.contains(e.target) && e.target !== input) hideAutocomplete();
  });

  // 预览中的双链点击
  preview.addEventListener('click', (e) => {
    const link = e.target.closest('.wiki-link');
    if (link && callbacks.onWikiLink) {
      e.preventDefault();
      callbacks.onWikiLink(link.dataset.target);
    }
  });

  function bindWikiLinks(container) {
    container.querySelectorAll('.wiki-link').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        callbacks.onWikiLink && callbacks.onWikiLink(a.dataset.target);
      });
    });
  }

  function setStatus(text) {
    status.textContent = text;
    status.classList.add('dirty');
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      status.textContent = '已自动保存';
      status.classList.remove('dirty');
      status.classList.add('saved');
      setTimeout(() => status.classList.remove('saved'), 1200);
    }, 800);
  }

  return {
    /**
     * 设置编辑器内容（不触发 onChange）。
     * @param {Object} note
     */
    setNote(note) {
      _note = note;
      title.value = note.title || '';
      tags.value = (note.tags || []).map((t) => `#${t}`).join(' ');
      input.value = note.content || '';
      refreshPreview();
      updateStats();
    },

    /**
     * 设置保存状态提示。
     * @param {string} text
     */
    setStatus(text) {
      status.textContent = text;
    },

    /**
     * 渲染 Backlinks 面板。
     * @param {Array<{ id: string, title: string }>} backlinks
     */
    renderBacklinks(backlinks) {
      if (!backlinks.length) {
        backlinksBody.innerHTML = '<span class="muted">暂无反向链接</span>';
        return;
      }
      backlinksBody.innerHTML = backlinks
        .map(
          (b) =>
            `<button class="backlink-item" data-id="${escapeHtml(b.id)}">${escapeHtml(b.title || b.id)}</button>`
        )
        .join('');
      backlinksBody.querySelectorAll('.backlink-item').forEach((btn) => {
        btn.addEventListener('click', () => {
          callbacks.onWikiLink && callbacks.onWikiLink(btn.dataset.id);
        });
      });
    },

    /**
     * 获取当前标题与内容。
     */
    getValue() {
      return { title: title.value, content: input.value, tags: parseTags(tags.value) };
    },

    /**
     * 聚焦内容输入框。
     */
    focus() {
      input.focus();
    },
  };
}

function parseTags(str) {
  const re = /#([\p{L}_][\p{L}\p{N}_-]*)/gu;
  const tags = [];
  let m;
  while ((m = re.exec(str)) !== null) {
    if (!tags.includes(m[1])) tags.push(m[1]);
  }
  return tags;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
