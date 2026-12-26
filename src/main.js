/**
 * main.js —— MindGraph 应用入口
 *
 * 组装存储层、图谱引擎、三栏 UI + 左侧图标导航：
 *  - 首次打开自动写入示例笔记；
 *  - 构建图谱并启动 Canvas 星图；
 *  - 侧栏文件夹树 / 编辑器 / 全局搜索 / 设置面板；
 *  - 右键菜单、快捷键、导入导出、多视图切换。
 */

import * as db from './storage/db.js';
import { buildGraph, getBacklinks } from './core/graphBuilder.js';
import { parseLinks } from './core/linkParser.js';
import { GraphCanvas, colorFor, TAG_PALETTE } from './ui/graphCanvas.js';
import { initSidebar } from './ui/sidebar.js';
import { initEditor } from './ui/editor.js';

async function main() {
  const sidebarEl = document.getElementById('sidebar');
  const editorEl = document.getElementById('editor');
  const canvasEl = document.getElementById('graph-canvas');

  // 首次打开写入示例笔记
  await db.seedIfEmpty();

  // 状态
  let notes = await db.getAllNotes();
  let activeId = notes.length ? notes[0].id : null;
  let sidebarVisible = true;
  let editorVisible = true;

  // 标签 -> 颜色 的自定义映射（用户为标签指定的颜色），localStorage 持久化
  let tagColors = loadTagColors();

  const saver = db.createDebouncedSaver(500);

  // ---- 星图引擎 ----
  const graph = new GraphCanvas(canvasEl, {
    onNodeClick: (node) => {
      if (node.isGhost) {
        graph.setLocalFocus(node.id);
        return;
      }
      openNote(node.id);
    },
    onNodeContextMenu: (node, x, y) => {
      showNodeContextMenu(node, x, y);
    },
    onGhostDblClick: (node) => {
      createNoteFromGhost(node.id);
    },
    onBlankClick: () => {
      // 单击空白处退出局部图聚焦
      graph.clearFocus();
      graph.setLocalFocus(null);
    },
    onHoverChange: (id) => {
      // 悬停时在底部显示节点名（可选）
    },
  });
  graph.setTagColorMap(tagColors);

  // ---- 侧栏 ----
  const sidebar = initSidebar(sidebarEl, {
    onCreate: (x, y) => promptNewNote(x, y),
    onDelete: (id) => deleteNote(id),
    onExportAll: () => db.exportAllAsMarkdown(notes),
    onSearch: (term) => {
      graph.setSearch(term);
    },
    onSelect: (id) => openNote(id),
    onToggleGraph: () => toggleSidebar(),
    onFilterTag: (tag) => {
      graph.setSearch(tag ? `#${tag}` : '');
      sidebar.renderList(notes, activeId);
    },
    onMore: (x, y) => showMoreMenu(x, y),
    onToggleView: () => toggleEditor(),
    onCreateFolder: () => createFolder(),
    onRenameFolder: (folder) => renameFolder(folder),
    onFolderMenu: (folder, x, y) => showFolderMenu(folder, x, y),
    onNoteMenu: (id, x, y) => showNoteMenu(id, x, y),
  });

  // ---- 编辑器 ----
  const editor = initEditor(editorEl, {
    onChange: (content) => {
      if (!activeId) return;
      const note = notes.find((n) => n.id === activeId);
      if (!note) return;
      note.content = content;
      saver.save(note);
      // 输入时不要整图重建（会导致节点随机跳位、疯狂抖动），
      // 只更新图谱结构：若双链/标签没有变化，则不触碰图。
      rebuildGraphInPlace();
    },
    onTitleChange: (title) => {
      if (!activeId) return;
      const note = notes.find((n) => n.id === activeId);
      if (!note) return;
      note.title = title;
      saver.save(note);
      graph.updateNode(note);
      sidebar.renderList(notes, activeId);
    },
    onTagsChange: (tags) => {
      if (!activeId) return;
      const note = notes.find((n) => n.id === activeId);
      if (!note) return;
      note.tags = tags;
      saver.save(note);
      rebuildGraphInPlace();
      sidebar.renderList(notes, activeId);
      renderLegend();
    },
    onWikiLink: (target) => {
      const found = notes.find((n) => n.title === target || n.id === target);
      if (found) openNote(found.id);
      else createNoteFromGhost(target);
    },
    getLinkSuggestions: () => notes.map((n) => n.title || n.id),
  });

  // ---- HUD ----
  const hudReset = document.getElementById('hud-reset');
  const hudPause = document.getElementById('hud-pause');
  const hudFocus = document.getElementById('hud-focus');
  const hudToggleEditor = document.getElementById('hud-toggle-editor');
  hudReset.addEventListener('click', () => graph.resetView());
  hudPause.addEventListener('click', () => {
    const paused = graph.togglePause();
    hudPause.textContent = paused ? '▶' : '⏸';
    hudPause.classList.toggle('active', paused);
  });
  hudFocus.addEventListener('click', () => {
    graph.clearFocus();
    graph.setLocalFocus(null);
  });
  hudToggleEditor.addEventListener('click', () => toggleEditor());

  // ---- 核心操作 ----

  function openNote(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    activeId = id;
    editor.setNote(note);
    sidebar.renderList(notes, id);
    renderBacklinks(note);
  }

  async function createNote(folder) {
    // 未选中任何文件夹时，默认落到「00-灵感库」
    const targetFolder = folder || '00-灵感库';
    const id = db.newId();
    const note = {
      id,
      title: '新笔记',
      folder: targetFolder,
      content: '# 新笔记\n\n从 [[MindGraph 主页]] 出发，写下第一句话。',
      tags: [],
    };
    await db.putNote(note);
    await refreshNotes();
    rebuildGraph(true);
    renderLegend();
    openNote(id);
    editor.focus();
  }

  // 点击「＋新建笔记」时弹出文件夹选择菜单，让用户明确选择目标文件夹。
  function promptNewNote(x, y) {
    const folders = Array.from(new Set(notes.map((n) => n.folder).filter(Boolean))).sort();
    if (folders.length === 0) {
      createNote('00-灵感库');
      return;
    }
    showMenu(
      folders.map((f) => ({ label: f, action: 'new-in-folder', arg: f })),
      x,
      y
    );
  }

  // 从某篇笔记派生一篇「关联笔记」，自动写入源笔记双链，使新节点一出生就连线。
  async function createLinkedNote(sourceId) {
    const source = notes.find((n) => n.id === sourceId);
    if (!source) return;
    const id = db.newId();
    const sourceTitle = source.title || source.id;
    const note = {
      id,
      title: '新笔记',
      folder: source.folder || '00-灵感库',
      content: `# 新笔记\n\n关联自 [[${sourceTitle}]]\n\n在这里继续写…`,
      tags: [],
    };
    await db.putNote(note);
    await refreshNotes();
    rebuildGraph(true);
    renderLegend();
    openNote(id);
    editor.focus();
  }

  async function createNoteFromGhost(name) {
    const existing = notes.find((n) => n.title === name);
    if (existing) {
      openNote(existing.id);
      return;
    }
    const id = db.newId();
    const note = {
      id,
      title: name,
      folder: '00-灵感库',
      content: `# ${name}\n\n由幽灵节点创建。补全它，让它成为星图中真正的一员。`,
      tags: [],
    };
    await db.putNote(note);
    await refreshNotes();
    rebuildGraph(true);
    renderLegend();
    openNote(id);
  }

  let lastDeletedNote = null; // 最近删除的笔记（用于撤销）
  let undoTimer = null;

  async function deleteNote(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    // 删除前确认，避免误删
    const ok = await confirmDialog('删除笔记', `确定删除「${note.title || note.id}」吗？此操作可通过下方「撤销」恢复。`);
    if (!ok) return;

    await db.deleteNote(id);
    lastDeletedNote = note;
    await refreshNotes();
    if (activeId === id) {
      activeId = notes.length ? notes[0].id : null;
      if (activeId) openNote(activeId);
      else editor.setNote({ title: '', content: '', tags: [] });
    }
    rebuildGraph(true);
    renderLegend();
    sidebar.renderList(notes, activeId);

    // 提示可撤销
    toast(`已删除「${note.title || note.id}」`, {
      actionLabel: '撤销',
      onAction: async () => {
        if (!lastDeletedNote || lastDeletedNote.id !== id) return;
        await db.putNote(lastDeletedNote);
        lastDeletedNote = null;
        await refreshNotes();
        rebuildGraph(true);
        renderLegend();
        sidebar.renderList(notes, activeId);
        toast('已恢复');
      },
    });
  }

  async function refreshNotes() {
    notes = await db.getAllNotes();
  }

  function renderBacklinks(note) {
    const { nodes } = buildGraph(notes, { parseLinks });
    const backlinks = getBacklinks(nodes, note.id);
    const refs = backlinks
      .map((bid) => notes.find((n) => n.id === bid))
      .filter(Boolean)
      .map((n) => ({ id: n.id, title: n.title }));
    editor.renderBacklinks(refs);
  }

  function rebuildGraph(refit = false) {
    const built = buildGraph(notes, { parseLinks });
    graph.setGraph(built);
    if (refit) graph.resetView();
  }

  // 输入/改标签时使用：图谱结构可能随 [[双链]]、#标签 变化，
  // 但已存在节点的位置必须保留，只更新标签/度数/连线，
  // 避免整图随机跳位造成的「疯狂抖动」。
  // setGraph 内部已做增量处理：只有真正新增/删除的节点才会唤醒物理。
  function rebuildGraphInPlace() {
    const built = buildGraph(notes, { parseLinks });
    graph.setGraph(built);
  }

  // ---- 文件夹操作 ----

  async function createFolder() {
    const name = prompt('新文件夹名称：');
    if (!name || !name.trim()) return;
    const folder = name.trim();
    // 创建一个空文件夹 = 新建一篇笔记放入该文件夹？更合理：直接建笔记到该文件夹
    await createNote(folder);
    toast(`已创建文件夹「${folder}」并新建笔记`);
  }

  async function renameFolder(folder) {
    const name = prompt(`重命名文件夹「${folder}」为：`, folder);
    if (!name || !name.trim() || name.trim() === folder) return;
    const count = await db.renameFolder(folder, name.trim());
    await refreshNotes();
    sidebar.renderList(notes, activeId);
    renderLegend();
    rebuildGraph(true);
    toast(`已重命名，更新 ${count} 篇笔记`);
  }

  async function moveNoteToFolder(id, folder) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    note.folder = folder;
    await db.putNote(note);
    await refreshNotes();
    sidebar.renderList(notes, activeId);
    renderLegend();
    rebuildGraph(true);
    toast(`已移动到「${folder}」`);
  }

  // ---- 标签颜色选择器 ----

  let pickerTag = null; // 当前正在改色的标签
  let pickerResolve = null;

  // 弹出标签颜色选择器，为「该标签」全局指定颜色。
  // 用 setTimeout 延迟弹出，避免点击菜单项的 click 事件冒泡到 document 时，
  // 立即触发关闭选择器的逻辑（否则刚弹出就被关掉）。
  function showTagColorPicker(tag) {
    const menu = document.getElementById('context-menu');
    const rect = menu.getBoundingClientRect();
    setTimeout(() => {
      pickerTag = tag;
      const picker = document.getElementById('tag-color-picker');
      const swatches = document.getElementById('tcp-swatches');
      document.getElementById('tcp-title').textContent = `设置「${tag}」的颜色`;

      // 渲染色板
      const current = tagColors[tag] || '';
      swatches.innerHTML = TAG_PALETTE.map((hex) => {
        const sel = hex.toLowerCase() === String(current).toLowerCase() ? ' selected' : '';
        return `<div class="tcp-swatch${sel}" data-hex="${hex}" style="background:${hex}"></div>`;
      }).join('');

      picker.classList.remove('hidden');
      const pr = picker.getBoundingClientRect();
      let px = rect.left;
      let py = rect.bottom + 6;
      if (px + pr.width > window.innerWidth) px = window.innerWidth - pr.width - 12;
      if (py + pr.height > window.innerHeight) py = rect.top - pr.height - 6;
      picker.style.left = `${Math.max(8, px)}px`;
      picker.style.top = `${Math.max(8, py)}px`;
    }, 0);
  }

  // 应用标签颜色：hex 为 null 表示「恢复自动」（移除自定义色）
  function applyTagColor(hex) {
    if (!pickerTag) return;
    if (hex) {
      tagColors[pickerTag] = hex;
    } else {
      delete tagColors[pickerTag];
    }
    saveTagColors();
    // 标签颜色只在「按标签」着色模式下可见：改色后自动切到按标签模式，
    // 并同步设置面板的下拉框，让用户立即看到效果。
    if (graph.colorMode !== 'tag') {
      graph.setColorMode('tag');
      const sel = document.getElementById('set-color-mode');
      if (sel) sel.value = 'tag';
    }
    graph.setTagColorMap(tagColors);
    renderLegend();
    toast(hex ? `标签「${pickerTag}」已改色` : `标签「${pickerTag}」已恢复自动`);
  }

  function closeTagColorPicker() {
    document.getElementById('tag-color-picker').classList.add('hidden');
    pickerTag = null;
  }

  // ---- 右键菜单 ----

  let contextMenu = null;
  function closeMenu() {
    if (contextMenu) {
      contextMenu.classList.add('hidden');
      contextMenu = null;
    }
  }

  function showMenu(items, x, y) {
    closeMenu();
    const menu = document.getElementById('context-menu');
    menu.innerHTML = items
      .map((it) => {
        if (it.action === '__header__') {
          return `<div class="ctx-header">${escapeHtml(it.label)}</div>`;
        }
        return `<button class="ctx-item${it.danger ? ' danger' : ''}" data-action="${it.action}" data-arg="${escapeHtml(it.arg || '')}">${it.icon ? it.icon + ' ' : ''}${escapeHtml(it.label)}</button>`;
      })
      .join('');
    menu.classList.remove('hidden');
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;
    // 防止溢出
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) menu.style.left = `${x - rect.width}px`;
    if (rect.bottom > window.innerHeight) menu.style.top = `${y - rect.height}px`;
    contextMenu = menu;
  }

  function showFolderMenu(folder, x, y) {
    showMenu(
      [
        { label: '重命名文件夹', action: 'rename-folder', arg: folder },
        { label: '新建笔记到此文件夹', action: 'new-in-folder', arg: folder },
      ],
      x,
      y
    );
  }

  function showNoteMenu(id, x, y) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    const folders = Array.from(new Set(notes.map((n) => n.folder).filter(Boolean))).sort();
    showMenu(
      [
        { label: '新建关联笔记', action: 'new-linked', arg: id },
        { label: '重命名笔记', action: 'rename-note', arg: id },
        { label: '导出此笔记 (.md)', action: 'export-note', arg: id },
        ...folders
          .filter((f) => f !== note.folder)
          .map((f) => ({ label: `移动到「${f}」`, action: 'move-note', arg: `${id}\u0000${f}` })),
        { label: '删除笔记', action: 'delete-note', arg: id, danger: true },
      ],
      x,
      y
    );
  }

  // 图谱节点（球）右键菜单：真实笔记 → 新建关联笔记 / 打开 / 按标签着色；幽灵节点 → 创建笔记。
  function showNodeContextMenu(node, x, y) {
    if (node.isGhost) {
      showMenu(
        [
          { label: `创建笔记「${node.label}」并关联`, action: 'create-ghost', arg: node.id },
        ],
        x,
        y
      );
      return;
    }
    const note = notes.find((n) => n.id === node.id);
    const tags = (note && note.tags) || [];
    // 「标签着色」子菜单：列出该笔记的所有标签，点击后弹出颜色选择器，
    // 为「该标签」全局指定颜色（所有带此标签的节点一起变色）。
    const colorItems =
      tags.length > 0
        ? [
            { label: '── 标签着色 ──', action: '__header__' },
            ...tags.map((t) => ({
              label: `  设置「${t}」的颜色`,
              action: 'pick-tag-color',
              arg: t,
            })),
          ]
        : [];
    showMenu(
      [
        { label: '打开笔记', action: 'open-note', arg: node.id },
        { label: '新建关联笔记', action: 'new-linked', arg: node.id },
        ...colorItems,
      ],
      x,
      y
    );
  }

  // 「更多」按钮：弹出一个菜单，而不是直接触发导出。
  // 用 setTimeout 延迟弹出，避免点击事件冒泡到 document 的 click 监听
  // 时立即触发 closeMenu，导致菜单刚弹出就被关闭。
  function showMoreMenu(x, y) {
    setTimeout(() => {
      showMenu(
        [
          { label: '导出全部 .md', action: 'export-all-md' },
          { label: '导出 JSON 备份', action: 'export-all-json' },
          { label: '复制分享链接', action: 'share-link' },
        ],
        x,
        y
      );
    }, 0);
  }

  document.getElementById('context-menu').addEventListener('click', (e) => {
    const btn = e.target.closest('.ctx-item');
    if (!btn) return;
    const action = btn.dataset.action;
    const arg = btn.dataset.arg;
    handleMenuAction(action, arg);
    closeMenu();
  });
  document.addEventListener('click', () => closeMenu());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeMenu();
      closeTagColorPicker();
      // 退出局部图聚焦（点击幽灵节点进入的聚焦模式）
      graph.clearFocus();
      graph.setLocalFocus(null);
    }
  });

  function handleMenuAction(action, arg) {
    switch (action) {
      case 'rename-folder':
        renameFolder(arg);
        break;
      case 'new-in-folder':
        createNote(arg);
        break;
      case 'new-linked':
        createLinkedNote(arg);
        break;
      case 'pick-tag-color':
        showTagColorPicker(arg);
        break;
      case 'open-note':
        openNote(arg);
        break;
      case 'create-ghost':
        createNoteFromGhost(arg);
        break;
      case 'rename-note':
        renameNote(arg);
        break;
      case 'export-note':
        exportNote(arg);
        break;
      case 'move-note': {
        const [id, folder] = arg.split('\u0000');
        moveNoteToFolder(id, folder);
        break;
      }
      case 'delete-note':
        deleteNote(arg);
        break;
      case 'export-all-md':
        exportAllMarkdown();
        break;
      case 'export-all-json':
        db.exportAllAsJSON(notes);
        break;
      case 'share-link':
        shareGraph();
        break;
      default:
        break;
    }
  }

  async function renameNote(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    const name = prompt('重命名笔记：', note.title);
    if (!name || !name.trim()) return;
    note.title = name.trim();
    await db.putNote(note);
    await refreshNotes();
    graph.updateNode(note);
    sidebar.renderList(notes, activeId);
    if (activeId === id) editor.setNote(note);
  }

  function exportNote(id) {
    const note = notes.find((n) => n.id === id);
    if (note) db.downloadNoteAsMarkdown(note);
  }

  // ---- 侧栏折叠 ----

  function toggleSidebar() {
    sidebarVisible = !sidebarVisible;
    document.body.classList.toggle('sidebar-collapsed', !sidebarVisible);
    recenterAfterLayout();
  }

  function toggleEditor() {
    editorVisible = !editorVisible;
    document.body.classList.toggle('editor-collapsed', !editorVisible);
    recenterAfterLayout();
  }

  // 折叠/展开侧栏或编辑器后，等 CSS grid 重排完成再居中，
  // 避免在旧画布尺寸下 fitView 导致图谱偏离视野中心。
  function recenterAfterLayout() {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => graph.resetView());
    });
  }

  // ---- 底部工具栏功能 ----

  function exportAllMarkdown() {
    db.exportAllAsMarkdown(notes);
  }

  function shareGraph() {
    const url = window.location.href;
    const done = () => toast('链接已复制到剪贴板');
    const fallback = () => {
      // 剪贴板不可用时的兜底：选中文字让用户手动复制
      const ta = document.createElement('textarea');
      ta.value = url;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        toast('链接已复制到剪贴板');
      } catch {
        toast(`分享链接：${url}`);
      }
      document.body.removeChild(ta);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done).catch(fallback);
    } else {
      fallback();
    }
  }

  // ---- 轻量提示 ----
  let toastTimer = null;
  function toast(msg, opts = {}) {
    let el = document.getElementById('toast');
    const { actionLabel, onAction } = opts;
    if (actionLabel && onAction) {
      el.innerHTML = `<span>${escapeHtml(msg)}</span><button class="toast-action" data-toast-action>${escapeHtml(actionLabel)}</button>`;
      const btn = el.querySelector('[data-toast-action]');
      btn.addEventListener('click', () => {
        onAction();
        el.classList.remove('show');
      });
    } else {
      el.textContent = msg;
    }
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
  }

  // ---- 确认对话框 ----
  let confirmResolve = null;
  function confirmDialog(title, message) {
    const dialog = document.getElementById('confirm-dialog');
    document.getElementById('confirm-title').textContent = title;
    document.getElementById('confirm-msg').textContent = message;
    dialog.classList.remove('hidden');
    return new Promise((resolve) => {
      confirmResolve = resolve;
    });
  }
  document.getElementById('confirm-cancel').addEventListener('click', () => {
    document.getElementById('confirm-dialog').classList.add('hidden');
    if (confirmResolve) { confirmResolve(false); confirmResolve = null; }
  });
  document.getElementById('confirm-ok').addEventListener('click', () => {
    document.getElementById('confirm-dialog').classList.add('hidden');
    if (confirmResolve) { confirmResolve(true); confirmResolve = null; }
  });

  // ---- 标签颜色选择器事件 ----
  document.getElementById('tcp-swatches').addEventListener('click', (e) => {
    const sw = e.target.closest('.tcp-swatch');
    if (!sw) return;
    applyTagColor(sw.dataset.hex);
    closeTagColorPicker();
  });
  document.getElementById('tcp-auto').addEventListener('click', () => {
    applyTagColor(null);
    closeTagColorPicker();
  });
  document.getElementById('tcp-close').addEventListener('click', () => {
    closeTagColorPicker();
  });
  // 点击弹窗外任意处关闭
  document.addEventListener('click', (e) => {
    const picker = document.getElementById('tag-color-picker');
    if (!picker.classList.contains('hidden') && !picker.contains(e.target)) {
      closeTagColorPicker();
    }
  });

  // ---- 颜色图例 ----
  function renderLegend() {
    const legendEl = document.getElementById('graph-legend');
    if (!legendEl) return;
    const mode = graph.colorMode;
    if (mode === 'none') {
      legendEl.innerHTML = '';
      return;
    }
    const groups = new Map();
    notes.forEach((n) => {
      const key =
        mode === 'tag'
          ? n.colorTag || (n.tags && n.tags[0]) || '未分组'
          : n.folder || '未分组';
      if (!groups.has(key)) groups.set(key, 0);
      groups.set(key, groups.get(key) + 1);
    });
    legendEl.innerHTML = Array.from(groups.entries())
      .map(([key, c]) => {
        // 标签模式优先用用户自定义的标签颜色
        const custom = mode === 'tag' ? tagColors[key] : null;
        const col = custom
          ? { fill: custom, stroke: custom }
          : colorFor(key);
        return `<div class="legend-item"><span class="legend-dot" style="background:${col.fill}"></span><span class="legend-label">${escapeHtml(key)}</span><span class="legend-count">${c}</span></div>`;
      })
      .join('');
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ---- 左侧图标导航 + 视图切换 ----

  const railBtns = document.querySelectorAll('.rail-btn');
  const searchPanel = document.getElementById('search-panel');
  const settingsPanel = document.getElementById('settings-panel');
  let currentView = 'graph';

  railBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const view = btn.dataset.view;
      setView(view);
    });
  });

  function setView(view) {
    // 侧栏 / 编辑器开关是即时动作，不改变当前视图
    if (view === 'toggle-sidebar') {
      toggleSidebar();
      return;
    }
    if (view === 'toggle-editor') {
      toggleEditor();
      return;
    }

    // 「文档列表」= 展开并聚焦侧栏（列表就在侧栏里），同时收起搜索/设置面板
    if (view === 'list') {
      document.body.classList.remove('sidebar-collapsed');
      sidebarVisible = true;
      searchPanel.classList.add('hidden');
      settingsPanel.classList.add('hidden');
      currentView = 'list';
      railBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === 'list'));
      document.getElementById('search-input')?.focus();
      return;
    }

    // 「关系图谱」= 收起搜索/设置面板、恢复侧栏，并重置星图视角以聚焦图谱
    if (view === 'graph') {
      document.body.classList.remove('sidebar-collapsed');
      sidebarVisible = true;
      searchPanel.classList.add('hidden');
      settingsPanel.classList.add('hidden');
      currentView = 'graph';
      railBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === 'graph'));
      requestAnimationFrame(() => graph.resetView());
      return;
    }

    currentView = view;
    railBtns.forEach((b) => b.classList.toggle('active', b.dataset.view === view));

    // 搜索 / 设置面板：覆盖侧栏列，显示时隐藏侧栏
    const isSearch = view === 'search';
    const isSettings = view === 'settings';
    searchPanel.classList.toggle('hidden', !isSearch);
    settingsPanel.classList.toggle('hidden', !isSettings);

    // 搜索/设置视图下隐藏侧栏；graph/list 视图下显示侧栏
    if (isSearch || isSettings) {
      document.body.classList.add('sidebar-collapsed');
      sidebarVisible = false;
    } else {
      document.body.classList.remove('sidebar-collapsed');
      sidebarVisible = true;
    }

    if (isSearch) {
      document.getElementById('global-search-input').focus();
    }
    requestAnimationFrame(() => graph.resetView());
  }

  // ---- 全局搜索 ----

  const globalSearchInput = document.getElementById('global-search-input');
  const searchResults = document.getElementById('search-results');
  const searchCount = document.getElementById('search-count');

  globalSearchInput.addEventListener('input', () => {
    renderSearchResults(globalSearchInput.value);
  });

  function renderSearchResults(term) {
    const t = term.trim().toLowerCase();
    if (!t) {
      searchResults.innerHTML = '';
      searchCount.textContent = '';
      return;
    }
    const results = notes.filter((n) => {
      const title = (n.title || '').toLowerCase();
      const content = (n.content || '').toLowerCase();
      const tags = (n.tags || []).join(' ').toLowerCase();
      return title.includes(t) || content.includes(t) || tags.includes(t);
    });
    searchCount.textContent = `${results.length} 条结果`;
    if (!results.length) {
      searchResults.innerHTML = '<div class="muted search-empty">没有匹配的笔记</div>';
      return;
    }
    searchResults.innerHTML = results
      .map((n) => {
        const snippet = makeSnippet(n.content || '', t);
        return `
          <div class="search-result" data-id="${escapeHtml(n.id)}">
            <div class="search-result-title">${highlight(n.title || '未命名', t)}</div>
            <div class="search-result-snippet">${highlight(snippet, t)}</div>
            <div class="search-result-meta">${escapeHtml(n.folder || '未分组')}</div>
          </div>`;
      })
      .join('');
    searchResults.querySelectorAll('.search-result').forEach((r) => {
      r.addEventListener('click', () => {
        openNote(r.dataset.id);
        setView('graph');
      });
    });
  }

  function makeSnippet(content, term) {
    const idx = content.toLowerCase().indexOf(term);
    if (idx < 0) return content.slice(0, 80);
    const start = Math.max(0, idx - 30);
    const end = Math.min(content.length, idx + term.length + 50);
    return (start > 0 ? '…' : '') + content.slice(start, end) + (end < content.length ? '…' : '');
  }

  function highlight(text, term) {
    if (!term) return escapeHtml(text);
    const esc = escapeHtml(text);
    const escTerm = escapeHtml(term);
    const re = new RegExp(escTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    return esc.replace(re, (m) => `<mark>${m}</mark>`);
  }

  // ---- 设置面板 ----

  const setPhysics = document.getElementById('set-toggle-physics');
  const setLabels = document.getElementById('set-toggle-labels');
  const setColorMode = document.getElementById('set-color-mode');
  const setTheme = document.getElementById('set-theme');

  setPhysics.classList.add('on'); // 默认开启

  setPhysics.addEventListener('click', () => {
    const paused = graph.togglePause();
    setPhysics.classList.toggle('on', !paused);
    hudPause.textContent = paused ? '▶' : '⏸';
  });

  setLabels.addEventListener('click', () => {
    const on = setLabels.classList.toggle('on');
    graph.setShowLabels(on);
  });

  setColorMode.addEventListener('change', () => {
    graph.setColorMode(setColorMode.value);
    renderLegend();
  });

  setTheme.addEventListener('change', () => {
    const isDark = setTheme.value === 'dark';
    document.body.classList.toggle('dark', isDark);
    graph.setTheme(isDark);
    persistSetting('theme', setTheme.value);
  });

  document.getElementById('set-export-json').addEventListener('click', () => {
    db.exportAllAsJSON(notes);
  });
  document.getElementById('set-import-json').addEventListener('click', () => {
    document.getElementById('set-import-file').click();
  });
  document.getElementById('set-import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const text = await file.text();
    try {
      const imported = db.parseImportedJSON(text);
      await db.putNotes(imported);
      await refreshNotes();
      rebuildGraph(true);
      renderLegend();
      sidebar.renderList(notes, activeId);
      toast(`已导入 ${imported.length} 篇笔记`);
    } catch (err) {
      toast('导入失败：JSON 格式错误');
    }
    e.target.value = '';
  });

  document.getElementById('set-import-md').addEventListener('click', () => {
    document.getElementById('set-import-md-file').click();
  });
  document.getElementById('set-import-md-file').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const imported = [];
    for (const file of files) {
      const content = await file.text();
      const title = file.name.replace(/\.(md|markdown|txt)$/i, '');
      imported.push({
        id: db.newId(),
        title,
        folder: '',
        content,
        tags: db.extractTagsFromContent(content),
      });
    }
    await db.putNotes(imported);
    await refreshNotes();
    rebuildGraph(true);
    renderLegend();
    sidebar.renderList(notes, activeId);
    toast(`已导入 ${imported.length} 个 .md 文件`);
    e.target.value = '';
  });

  document.getElementById('set-export-all').addEventListener('click', () => {
    db.exportAllAsMarkdown(notes);
  });

  // 重置示例数据：清空并重新载入完整示例知识库（需二次确认）
  document.getElementById('set-reset-seed').addEventListener('click', async () => {
    const ok = await confirmDialog(
      '重置示例数据',
      '将清空当前所有笔记，并重新载入完整的示例知识库（约 21 篇）。此操作不可撤销，确定继续吗？'
    );
    if (!ok) return;
    await db.resetToSeed();
    await refreshNotes();
    activeId = notes.length ? notes[0].id : null;
    rebuildGraph(true);
    renderLegend();
    sidebar.renderList(notes, activeId);
    if (activeId) openNote(activeId);
    else editor.setNote({ title: '', content: '', tags: [] });
    toast('已重置示例数据');
  });

  function persistSetting(key, value) {
    try {
      localStorage.setItem(`mindgraph:${key}`, value);
    } catch (_) {}
  }

  function loadSetting(key, def) {
    try {
      return localStorage.getItem(`mindgraph:${key}`) ?? def;
    } catch (_) {
      return def;
    }
  }

  // 读取「标签→颜色」映射（localStorage 存 JSON）
  function loadTagColors() {
    try {
      const raw = localStorage.getItem('mindgraph:tagColors');
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  }

  function saveTagColors() {
    try {
      localStorage.setItem('mindgraph:tagColors', JSON.stringify(tagColors));
    } catch (_) {}
  }

  // ---- 快捷键 ----

  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'n') {
      e.preventDefault();
      createNote();
    } else if (mod && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      setView('search');
      document.getElementById('global-search-input').focus();
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      saver.flush().then(() => toast('已保存'));
    } else if (e.key === ' ' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
      e.preventDefault();
      const paused = graph.togglePause();
      hudPause.textContent = paused ? '▶' : '⏸';
    } else if (e.key.toLowerCase() === 'r' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA') {
      graph.resetView();
    }
  });

  // ---- 启动 ----
  // 恢复主题设置
  const savedTheme = loadSetting('theme', 'light');
  setTheme.value = savedTheme;
  document.body.classList.toggle('dark', savedTheme === 'dark');
  graph.setTheme(savedTheme === 'dark');

  rebuildGraph(true);
  graph.mount();
  sidebar.renderList(notes, activeId);
  renderLegend();
  if (activeId) openNote(activeId);
  else editor.setNote({ title: '', content: '', tags: [] });

  // 卸载前 flush 防抖保存
  window.addEventListener('beforeunload', () => {
    saver.flush();
  });
}

main().catch((e) => console.error('[MindGraph] init failed', e));
