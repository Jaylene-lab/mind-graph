/**
 * sidebar.js
 *
 * 左侧栏：文件夹分组树（可折叠）+ 笔记列表 + 新建/删除/导出/搜索/标签过滤。
 * 支持：新建/重命名文件夹、笔记右键菜单（重命名/移动/导出/删除）、排序切换。
 */

/**
 * 渲染侧栏。
 * @param {HTMLElement} root 侧栏容器
 * @param {Object} callbacks
 *   { onCreate, onSelect, onDelete, onExportAll, onSearch, onToggleGraph,
 *     onFilterTag, onCreateFolder, onRenameFolder, onRenameNote, onMoveNote,
 *     onExportNote, onFolderMenu, onNoteMenu }
 */
export function initSidebar(root, callbacks = {}) {
  root.innerHTML = `
    <div class="sidebar-head">
      <div class="brand">
        <span class="brand-dot"></span>
        <span class="brand-name">MindGraph</span>
      </div>
      <div class="sidebar-head-actions">
        <button id="btn-new-note" class="icon-btn" title="新建笔记 (Ctrl+N)">＋</button>
        <button id="btn-new-folder" class="icon-btn" title="新建文件夹">▤</button>
        <button id="btn-toggle-graph" class="icon-btn" title="折叠侧栏">◧</button>
      </div>
    </div>
    <div class="sidebar-search">
      <input id="search-input" type="text" placeholder="搜索笔记 / 标签…" />
    </div>
    <div class="sidebar-toolbar">
      <button id="btn-new" class="btn btn-primary">＋ 新建笔记</button>
      <button id="btn-export" class="btn btn-ghost" title="一键导出全部 .md">⬇ 导出</button>
      <button id="btn-sort" class="btn btn-ghost" title="切换排序">↕ 排序</button>
    </div>
    <div id="tag-filter" class="tag-filter"></div>
    <div id="note-tree" class="note-tree"></div>
    <div class="sidebar-footer">
      <button id="btn-view-grid" class="footer-btn" title="切换视图">▦ 视图</button>
      <button id="btn-more" class="footer-btn" title="更多">···</button>
    </div>
  `;

  const tree = root.querySelector('#note-tree');
  const search = root.querySelector('#search-input');
  const btnNew = root.querySelector('#btn-new');
  const btnNewNote = root.querySelector('#btn-new-note');
  const btnNewFolder = root.querySelector('#btn-new-folder');
  const btnExport = root.querySelector('#btn-export');
  const btnToggle = root.querySelector('#btn-toggle-graph');
  const btnMore = root.querySelector('#btn-more');
  const btnViewGrid = root.querySelector('#btn-view-grid');
  const btnSort = root.querySelector('#btn-sort');
  const tagFilter = root.querySelector('#tag-filter');

  btnNew.addEventListener('click', () => {
    const r = btnNew.getBoundingClientRect();
    callbacks.onCreate && callbacks.onCreate(r.left, r.bottom);
  });
  btnNewNote.addEventListener('click', () => {
    const r = btnNewNote.getBoundingClientRect();
    callbacks.onCreate && callbacks.onCreate(r.left, r.bottom);
  });
  btnNewFolder.addEventListener('click', () => callbacks.onCreateFolder && callbacks.onCreateFolder());
  btnExport.addEventListener('click', () => callbacks.onExportAll && callbacks.onExportAll());
  btnToggle.addEventListener('click', () => callbacks.onToggleGraph && callbacks.onToggleGraph());
  btnMore.addEventListener('click', (e) => {
    const r = btnMore.getBoundingClientRect();
    callbacks.onMore && callbacks.onMore(r.left, r.bottom);
  });
  btnViewGrid.addEventListener('click', () => callbacks.onToggleView && callbacks.onToggleView());

  let debounce = null;
  search.addEventListener('input', () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      callbacks.onSearch && callbacks.onSearch(search.value);
    }, 200);
  });

  // 内部状态（闭包变量，避免 this 误用）
  let activeTag = null;
  let sortMode = 0; // 0=更新时间，1=标题，2=创建时间
  const collapsedFolders = new Set(); // 折叠状态
  let latestNotes = [];
  let latestActiveId = null;
  let currentFolder = null; // 当前选中的文件夹（新建笔记时作为目标）

  const SORT_LABELS = ['最近更新', '标题', '创建时间'];

  function renderList(notes, activeId) {
    latestNotes = notes;
    latestActiveId = activeId;

    // 汇总标签
    const allTags = new Map();
    notes.forEach((n) => {
      (n.tags || []).forEach((t) => allTags.set(t, (allTags.get(t) || 0) + 1));
    });

    // 标签过滤器
    if (allTags.size === 0) {
      tagFilter.innerHTML = '';
    } else {
      tagFilter.innerHTML = Array.from(allTags.entries())
        .map(
          ([t, c]) =>
            `<button class="tag-filter-chip${activeTag === t ? ' active' : ''}" data-tag="${escapeHtml(t)}">#${escapeHtml(t)} <span class="tag-count">${c}</span></button>`
        )
        .join('');
      tagFilter.querySelectorAll('.tag-filter-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const t = chip.dataset.tag;
          activeTag = activeTag === t ? null : t;
          callbacks.onFilterTag && callbacks.onFilterTag(activeTag);
        });
      });
    }

    // 按标签过滤
    let filtered = activeTag
      ? notes.filter((n) => (n.tags || []).includes(activeTag))
      : notes;

    // 排序
    filtered = sortNotes(filtered, sortMode);

    // 按文件夹分组
    const folders = new Map();
    const noFolder = [];
    filtered.forEach((n) => {
      if (n.folder) {
        if (!folders.has(n.folder)) folders.set(n.folder, []);
        folders.get(n.folder).push(n);
      } else {
        noFolder.push(n);
      }
    });

    if (!filtered.length) {
      tree.innerHTML = `<div class="note-empty">${
        activeTag ? `没有带 #${escapeHtml(activeTag)} 的笔记` : '还没有笔记，点击「新建」开始'
      }</div>`;
      return;
    }

    let html = '';

    // 未分组笔记
    noFolder.forEach((n) => {
      html += renderNoteItem(n, activeId, 0);
    });

    // 分组文件夹（可折叠）
    const folderNames = Array.from(folders.keys()).sort();
    folderNames.forEach((folder) => {
      const items = folders.get(folder);
      const isCollapsed = collapsedFolders.has(folder);
      const count = items.length;
      html += `
        <div class="folder" data-folder="${escapeHtml(folder)}">
          <div class="folder-head">
            <span class="folder-arrow">${isCollapsed ? '▸' : '▾'}</span>
            <span class="folder-name">${escapeHtml(folder)}</span>
            <span class="folder-count">${count}</span>
          </div>
          ${
            isCollapsed
              ? ''
              : `<div class="folder-body">${items.map((n) => renderNoteItem(n, activeId, 1)).join('')}</div>`
          }
        </div>`;
    });

    tree.innerHTML = html;

    // 文件夹折叠交互
    tree.querySelectorAll('.folder-head').forEach((head) => {
      head.addEventListener('click', () => {
        const folder = head.parentElement.dataset.folder;
        currentFolder = folder; // 记录当前选中文件夹
        if (collapsedFolders.has(folder)) collapsedFolders.delete(folder);
        else collapsedFolders.add(folder);
        renderList(latestNotes, latestActiveId);
      });
      head.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        callbacks.onFolderMenu && callbacks.onFolderMenu(folder, e.clientX, e.clientY);
      });
    });

    // 笔记项交互
    tree.querySelectorAll('.note-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('.note-del')) return;
        // 记录该笔记所在文件夹，作为后续「新建笔记」的默认目标
        const n = latestNotes.find((x) => x.id === item.dataset.id);
        if (n && n.folder) currentFolder = n.folder;
        callbacks.onSelect && callbacks.onSelect(item.dataset.id);
      });
      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        callbacks.onNoteMenu && callbacks.onNoteMenu(item.dataset.id, e.clientX, e.clientY);
      });
    });
    tree.querySelectorAll('.note-del').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        callbacks.onDelete && callbacks.onDelete(btn.dataset.del);
      });
    });
  }

  btnSort.addEventListener('click', () => {
    sortMode = (sortMode + 1) % 3;
    toast(`${SORT_LABELS[sortMode]}`);
    renderList(latestNotes, latestActiveId);
  });

  // 轻量提示（复用）
  function toast(msg) {
    let el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 1200);
  }

  return {
    /**
     * 渲染文件夹分组树 + 标签过滤。
     * @param {Array} notes
     * @param {string|null} activeId
     */
    renderList,

    getSortMode() {
      return sortMode;
    },
  };
}

function sortNotes(notes, mode) {
  const arr = notes.slice();
  if (mode === 1) {
    arr.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'zh'));
  } else if (mode === 2) {
    arr.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } else {
    arr.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  return arr;
}

function renderNoteItem(n, activeId, depth) {
  const tags = (n.tags || [])
    .slice(0, 3)
    .map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`)
    .join('');
  const active = n.id === activeId ? ' active' : '';
  const pad = depth > 0 ? ' style="padding-left:24px"' : '';
  return `
    <div class="note-item${active}" data-id="${n.id}"${pad}>
      <div class="note-item-main">
        <div class="note-title">${escapeHtml(n.title)}</div>
        <div class="note-meta">${tags}</div>
      </div>
      <button class="note-del" data-del="${n.id}" title="删除">×</button>
    </div>`;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
