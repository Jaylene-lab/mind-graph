/**
 * db.js
 *
 * 基于 IndexedDB 的笔记存储层（零后端）。
 * 能力：
 *  - 笔记增删改查（CRUD）；
 *  - 自动防抖保存（debouncedSave）；
 *  - 一键导出全部笔记为 .md 文件（逐个下载 + 可选打包说明）；
 *  - 首次打开自动写入示例笔记，保证开箱即有星系结构。
 */

const DB_NAME = 'mindgraph';
const DB_VERSION = 1;
const STORE = 'notes';

let dbPromise = null;

/**
 * 打开（或创建）数据库并确保 object store 存在。
 * @returns {Promise<IDBDatabase>}
 */
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

/**
 * 生成全局唯一 id（时间戳 + 随机串）。
 * @returns {string}
 */
export function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 获取全部笔记，按更新时间倒序。
 * @returns {Promise<Array>}
 */
export async function getAllNotes() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const req = store.getAll();
    req.onsuccess = () => {
      const list = req.result || [];
      list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      resolve(list);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * 按 id 获取单篇笔记。
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
export async function getNote(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * 写入（新增或更新）一篇笔记，自动补齐时间戳。
 * @param {Object} note { id, title, content, tags?, createdAt?, updatedAt? }
 * @returns {Promise<Object>} 落库后的笔记
 */
export async function putNote(note) {
  const db = await openDB();
  const now = Date.now();
  const record = {
    ...note,
    title: note.title ?? '未命名',
    content: note.content ?? '',
    updatedAt: now,
    createdAt: note.createdAt ?? now,
  };
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 删除笔记。
 * @param {string} id
 * @returns {Promise<void>}
 */
export async function deleteNote(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 获取全部文件夹名（去重、按名称排序）。
 * @returns {Promise<Array<string>>}
 */
export async function getAllFolders() {
  const notes = await getAllNotes();
  const folders = new Set();
  for (const n of notes) {
    if (n.folder) folders.add(n.folder);
  }
  return Array.from(folders).sort();
}

/**
 * 重命名文件夹：把该文件夹下所有笔记的 folder 字段更新为新名称。
 * @param {string} oldName
 * @param {string} newName
 * @returns {Promise<number>} 更新的笔记数量
 */
export async function renameFolder(oldName, newName) {
  const notes = await getAllNotes();
  const targets = notes.filter((n) => n.folder === oldName);
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    targets.forEach((n) => {
      store.put({ ...n, folder: newName, updatedAt: Date.now() });
    });
    tx.oncomplete = () => resolve(targets.length);
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 批量更新一批笔记（用于移动笔记到某文件夹等）。
 * @param {Array<Object>} notes
 * @returns {Promise<void>}
 */
export async function putNotes(notes) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    const now = Date.now();
    notes.forEach((n) => store.put({ ...n, updatedAt: now }));
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * 导出全部笔记为 JSON 字符串（含文件夹、标签等元数据）。
 * @param {Array} notes
 * @returns {string}
 */
export function exportAsJSON(notes) {
  const payload = {
    app: 'MindGraph',
    version: 1,
    exportedAt: new Date().toISOString(),
    notes: notes.map((n) => ({
      id: n.id,
      title: n.title,
      folder: n.folder || '',
      tags: n.tags || [],
      content: n.content || '',
      createdAt: n.createdAt || null,
      updatedAt: n.updatedAt || null,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 触发浏览器下载一段文本（Blob）。
 * @param {string} content
 * @param {string} filename
 * @param {string} [mime='text/plain;charset=utf-8']
 */
export function downloadText(content, filename, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 导出全部笔记为单个 JSON 文件。
 * @param {Array} notes
 */
export function exportAllAsJSON(notes) {
  const json = exportAsJSON(notes);
  const stamp = new Date().toISOString().slice(0, 10);
  downloadText(json, `mindgraph-backup-${stamp}.json`, 'application/json;charset=utf-8');
}

/**
 * 解析导入的 JSON 备份，返回笔记数组。
 * @param {string} text JSON 文本
 * @returns {Array<Object>} 规范化后的笔记数组
 * @throws {Error} 若格式非法
 */
export function parseImportedJSON(text) {
  const data = JSON.parse(text);
  const raw = Array.isArray(data) ? data : data.notes;
  if (!Array.isArray(raw)) throw new Error('JSON 中未找到 notes 数组');
  return raw
    .filter((n) => n && typeof n === 'object')
    .map((n, i) => ({
      id: typeof n.id === 'string' && n.id ? n.id : newId(),
      title: typeof n.title === 'string' ? n.title : `导入笔记 ${i + 1}`,
      folder: typeof n.folder === 'string' ? n.folder : '',
      tags: Array.isArray(n.tags) ? n.tags : [],
      content: typeof n.content === 'string' ? n.content : '',
      createdAt: typeof n.createdAt === 'number' ? n.createdAt : Date.now(),
      updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : Date.now(),
    }));
}

/**
 * 从纯文本内容提取标签（#标签），返回去重数组。
 * 复用 core/linkParser 的 parseLinks 逻辑，但为避免循环依赖，这里用轻量正则。
 * @param {string} content
 * @returns {Array<string>}
 */
export function extractTagsFromContent(content) {
  const tags = new Set();
  const re = /(?:^|[\s(（])#([\p{L}_][\p{L}\p{N}_-]*)/gu;
  let m;
  while ((m = re.exec(content || '')) !== null) {
    tags.add(m[1]);
  }
  return Array.from(tags);
}

/**
 * 创建防抖保存器。
 * 在 delay 毫秒内对同一 id 的多次调用合并为一次写入。
 * @param {number} [delay=400]
 * @returns {{ save: (note: Object) => void, flush: () => Promise<void>, pending: () => number }}
 */
export function createDebouncedSaver(delay = 400) {
  const timers = new Map();
  let latest = new Map();

  const save = (note) => {
    latest.set(note.id, note);
    if (timers.has(note.id)) clearTimeout(timers.get(note.id));
    const t = setTimeout(() => {
      timers.delete(note.id);
      const n = latest.get(note.id);
      if (n) {
        latest.delete(note.id);
        putNote(n).catch((e) => console.error('[db] save failed', e));
      }
    }, delay);
    timers.set(note.id, t);
  };

  const flush = async () => {
    for (const t of timers.values()) clearTimeout(t);
    timers.clear();
    const tasks = Array.from(latest.values()).map((n) => putNote(n));
    latest.clear();
    await Promise.all(tasks);
  };

  const pending = () => timers.size + latest.size;

  return { save, flush, pending };
}

/**
 * 导出单篇笔记为 .md 并触发浏览器下载。
 * @param {Object} note
 */
export function downloadNoteAsMarkdown(note) {
  const blob = new Blob([note.content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${sanitizeFilename(note.title || note.id)}.md`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * 一键导出全部笔记为一个合并的 .md 文件。
 *
 * 注意：不能用「逐篇 downloadNoteAsMarkdown + a.click()」实现，因为那样会在
 * 一次点击里连续触发 N 次浏览器下载，弹出 N 个保存框（浏览器会拦截或堆叠）。
 * 这里改为把所有笔记按标题分节合并成一个文件，只触发一次下载。
 *
 * @param {Array} notes
 */
export function exportAllAsMarkdown(notes) {
  const parts = notes.map((n) => {
    const title = n.title || n.id || '未命名';
    const content = n.content || '';
    return `# ${title}\n\n${content}`;
  });
  const body = parts.join('\n\n---\n\n');
  const stamp = new Date().toISOString().slice(0, 10);
  downloadText(body, `mindgraph-notes-${stamp}.md`, 'text/markdown;charset=utf-8');
}

/**
 * 将文件名中的非法字符替换为下划线。
 * @param {string} name
 * @returns {string}
 */
function sanitizeFilename(name) {
  return String(name).replace(/[\\/:*?"<>|]/g, '_').trim() || 'note';
}

/**
 * 示例笔记数据 —— 互相交织，形成星系结构。
 * 包含核心枢纽、分支簇，以及 2~3 个被引用但未创建的幽灵节点。
 */
const SEED_NOTES = [
  {
    id: 'seed-home',
    title: 'MindGraph 主页',
    folder: '00-灵感库',
    content:
      '# MindGraph 主页\n\n欢迎来到我的本地知识星系。这里用 **[[双向链接]]** 与 `#标签` 把零散的笔记连成一张可生长的图谱。\n\n## 从这里出发\n\n- [[知识管理]]：如何把信息变成资产\n- [[学习方法]]：如何高效地输入\n- [[思维模型]]：如何更好地思考\n- [[搭建第二大脑]]：一个长期项目\n\n## 阅读指引\n\n> 双击任意一个**虚线空心球**（幽灵节点），就能为它创建一篇真实笔记。\n\n标签：#索引 #入门',
    tags: ['索引', '入门'],
  },
  {
    id: 'seed-knowledge',
    title: '知识管理',
    folder: '01-项目',
    content:
      '# 知识管理\n\n把信息变成可复利的资产，而不是堆积的负担。知识管理的本质不是「收藏」，而是「连接」。\n\n## 核心方法\n\n- [[Zettelkasten]]：原子化卡片 + 双向链接\n- [[PARA 方法]]：用四个筐管理一生信息\n- [[卡片盒笔记法]]：从读到写的闭环\n\n## 三层境界\n\n1. 收集：把东西存下来（最低层）\n2. 整理：给信息分类归档\n3. 连接：让知识与知识发生化学反应\n\n> 知识只有被连接，才会生长。收藏了不等于学会了。\n\n关联：[[搭建第二大脑]] · [[思维模型]]\n\n标签：#方法论 #知识管理',
    tags: ['方法论', '知识管理'],
  },
  {
    id: 'seed-second-brain',
    title: '第二大脑',
    folder: '00-灵感库',
    content:
      '# 第二大脑\n\n一个外挂在「生物大脑」之外的数字系统，负责**记住**并**组织**所有知识，让你把有限的注意力留给「思考」。\n\n## 为什么需要\n\n- 人脑擅长思考，不擅长记忆\n- 信息过载时代，靠脑子硬记必然遗忘\n- 第二大脑 = 可检索、可关联、可复利的知识库\n\n## 搭建要点\n\n- 用 [[双向链接]] 代替文件夹层级\n- 用 [[PARA 方法]] 或 [[Zettelkasten]] 组织内容\n- 定期回顾，让旧知识参与新连接\n\n关联：[[知识管理]] · [[搭建第二大脑]]\n\n标签：#方法论 #第二大脑',
    tags: ['方法论', '第二大脑'],
  },
  {
    id: 'seed-bidirectional-link',
    title: '双向链接',
    folder: '00-灵感库',
    content:
      '# 双向链接\n\n一条链接不再只是「从 A 指向 B」，而是 **A 和 B 互相可见**。这是 [[第二大脑]] 与 [[Zettelkasten]] 的基石。\n\n## 为什么重要\n\n- 单向链接是「死胡同」，双向链接是「道路网」\n- 笔记之间自发形成网络，而非僵化的树状层级\n- 知识在连接中产生「涌现」：1 + 1 > 2\n\n## 用法\n\n在正文里用 `[[笔记标题]]` 即可建立双链；被引用的笔记会自动出现反向链接（Backlinks）。\n\n关联：[[Zettelkasten]] · [[知识管理]] · [[灵感速记]]\n\n标签：#方法论 #双向链接',
    tags: ['方法论', '双向链接'],
  },
  {
    id: 'seed-build-brain',
    title: '搭建第二大脑',
    folder: '01-项目',
    content:
      '# 搭建第二大脑\n\n一个为期数月的个人项目：用 [[MindGraph 主页]] 把散落的知识沉淀成可复利的体系。\n\n## 项目目标\n\n- [x] 选定笔记方法与工具\n- [x] 建立文件夹骨架（[[PARA 方法]]）\n- [ ] 迁移旧笔记并建立 [[双向链接]]\n- [ ] 形成每周回顾习惯\n\n## 里程碑\n\n1. 收集期：把一切可能的素材丢进来\n2. 整理期：用 [[卡片盒笔记法]] 提炼原子卡片\n3. 连接期：让卡片之间长出网络\n\n> 不要追求完美，先跑起来，再迭代。\n\n关联：[[第二大脑]] · [[知识管理]]\n\n标签：#项目 #第二大脑',
    tags: ['项目', '第二大脑'],
  },
  {
    id: 'seed-learning',
    title: '学习方法',
    folder: '02-领域',
    content:
      '# 学习方法\n\n高效学习的底层逻辑，不是「更努力」，而是「用对方法」。\n\n## 四大支柱\n\n1. [[费曼技巧]]：以教促学，逼自己讲清楚\n2. [[间隔重复]]：在遗忘临界点复习\n3. [[主动回忆]]：先回忆再核对\n4. [[刻意练习]]：走出舒适区的针对性训练\n\n## 学习金字塔\n\n被动输入（听讲、阅读）留存率最低；主动输出（教授、实践）留存率最高。\n\n关联：[[深度工作]] · [[思维模型]] · [[知识管理]]\n\n标签：#学习方法',
    tags: ['学习方法'],
  },
  {
    id: 'seed-models',
    title: '思维模型',
    folder: '03-资源',
    content:
      '# 思维模型\n\n跨学科思考的通用工具——把不同领域的好框架，拿来解决当前的问题。\n\n## 常用模型\n\n- [[第一性原理]]：回到事物本质\n- [[复利思维]]：让积累产生指数效应\n- [[反脆弱]]：从波动中获益\n- [[费曼技巧]]：用输出检验理解\n\n## 为什么需要\n\n单一学科的锤子，看什么都像钉子。多模型交叉，才能逼近真相。\n\n被 [[知识管理]] 与 [[学习方法]] 共同引用，是图谱的核心枢纽。\n\n标签：#思维模型',
    tags: ['思维模型'],
  },
  {
    id: 'seed-zettelkasten',
    title: 'Zettelkasten',
    folder: '03-资源',
    content:
      '# Zettelkasten 卡片笔记法\n\n德国社会学家卢曼发明的笔记方法：用**原子化卡片 + 双向链接**，让笔记自己长成网络。\n\n## 三条原则\n\n- 原子化：一张卡片只写一个想法\n- 用自己的话写：不是摘抄，而是转述\n- 建立连接：新卡片必须链到旧卡片\n\n## 与普通笔记的区别\n\n普通笔记是「仓库」，Zettelkasten 是「神经网络」。详见 [[卡片盒笔记法]]。\n\n关联：[[知识管理]] · [[双向链接]] · [[思维模型]]\n\n标签：#方法论 #笔记法',
    tags: ['方法论', '笔记法'],
  },
  {
    id: 'seed-slipbox',
    title: '卡片盒笔记法',
    folder: '03-资源',
    content:
      '# 卡片盒笔记法\n\n《卡片笔记写作法》提出的「从阅读到写作」闭环，是 [[Zettelkasten]] 的现代实践版。\n\n## 三种笔记\n\n1. **闪念笔记**：随手记的碎片（对应 [[灵感速记]]）\n2. **文献笔记**：读书时的摘录与转述\n3. **永久笔记**：经过思考、可长期复用的原子卡片\n\n## 核心心法\n\n写作不是从零开始，而是让已有的卡片「拼装」成文章。\n\n关联：[[Zettelkasten]] · [[知识管理]] · [[第二大脑]]\n\n标签：#方法论 #笔记法 #写作',
    tags: ['方法论', '笔记法', '写作'],
  },
  {
    id: 'seed-para',
    title: 'PARA 方法',
    folder: '01-项目',
    content:
      '# PARA 方法\n\n蒂亚戈·福特提出的信息组织法，用四个筐装下一生的信息。\n\n## 四个筐\n\n- **P**rojects 项目：有明确目标和截止时间的事\n- **A**reas 领域：需要长期维护的责任范围\n- **R**esources 资源：感兴趣的主题素材\n- **A**rchives 归档：不再活跃但需保留\n\n## 判断标准\n\n拿到一条信息，问自己：「它在哪个项目/领域里起作用？」而不是「它属于哪个分类？」\n\n> 组织是为了行动，不是为了整齐。\n\n关联：[[知识管理]] · [[搭建第二大脑]] · [[思维模型]]\n\n标签：#方法论 #组织',
    tags: ['方法论', '组织'],
  },
  {
    id: 'seed-feynman',
    title: '费曼技巧',
    folder: '02-领域',
    content:
      '# 费曼技巧\n\n用大白话把一个概念讲给别人听，讲不清的地方，就是你的知识盲区。\n\n## 四步法\n\n1. 选定概念，写下它\n2. 假装讲给一个完全不懂的人听\n3. 卡壳了 → 回去查资料，再讲\n4. 简化 + 类比，直到一句话能说清\n\n## 为什么有效\n\n它强制你从「感觉懂了」变成「真的懂了」。\n\n关联：[[学习方法]] · [[主动回忆]] · [[Zettelkasten]]\n\n标签：#学习方法 #思维模型',
    tags: ['学习方法', '思维模型'],
  },
  {
    id: 'seed-spaced',
    title: '间隔重复',
    folder: '02-领域',
    content:
      '# 间隔重复\n\n在遗忘曲线的临界点复习，用最少的次数把记忆焊牢。\n\n## 原理\n\n大脑遵循「艾宾浩斯遗忘曲线」：刚学完忘得最快，之后逐渐平缓。在快忘记时复习，记忆留存率最高。\n\n## 工具与实践\n\n- Anki、SuperMemo 等 SRS 软件\n- 复习间隔大致为：1 天 → 3 天 → 7 天 → 21 天 → 3 个月\n- 配合 [[主动回忆]] 效果更佳\n\n关联：[[学习方法]] · [[主动回忆]] · [[思维模型]]\n\n标签：#学习方法 #记忆',
    tags: ['学习方法', '记忆'],
  },
  {
    id: 'seed-active-recall',
    title: '主动回忆',
    folder: '02-领域',
    content:
      '# 主动回忆\n\n合上书本，逼自己把学过的内容「提取」出来，而不是反复重读。\n\n## 为什么有效\n\n- 重读是「识别」，会制造「我懂了」的错觉\n- 提取是「生成」，真正锻炼记忆回路\n- 每次成功提取，都让记忆更牢固\n\n## 实践方式\n\n- 学完一页，合上，默写要点\n- 用 [[间隔重复]] 卡片自测\n- 用 [[费曼技巧]] 讲出来\n\n关联：[[学习方法]] · [[间隔重复]] · [[深度工作]]\n\n标签：#学习方法 #记忆',
    tags: ['学习方法', '记忆'],
  },
  {
    id: 'seed-deep-work',
    title: '深度工作',
    folder: '02-领域',
    content:
      '# 深度工作\n\n在无干扰的专注状态下，把认知能力推向极限，创造高价值的产出。深度工作的极致状态，就是进入 [[心流]]。\n\n## 四条准则\n\n1. 拥抱无聊：别一有空就刷手机\n2. 远离社交媒体：深度需要大块时间\n3. 拥抱单调：固定时间、固定地点\n4. 量化产出：记录深度工作的时长\n\n## 深度 vs 浮浅\n\n浮浅工作（回消息、开会）难以避免，但要主动压缩占比。\n\n关联：[[学习方法]] · [[刻意练习]] · [[搭建第二大脑]]\n\n标签：#学习方法 #专注 #效率',
    tags: ['学习方法', '专注', '效率'],
  },
  {
    id: 'seed-deliberate-practice',
    title: '刻意练习',
    folder: '02-领域',
    content:
      '# 刻意练习\n\n一万小时定律的真相：不是重复一万小时，而是**有针对性的**练习一万小时。\n\n## 四要素\n\n- 明确目标：练什么，练到什么程度\n- 即时反馈：立刻知道对错\n- 走出舒适区：永远在「有点难」的区间\n- 专注投入：配合 [[深度工作]]\n\n## 关键区分\n\n「天真练习」（无脑重复）十年不如「刻意练习」一年。\n\n关联：[[学习方法]] · [[深度工作]] · [[思维模型]]\n\n标签：#学习方法 #刻意练习',
    tags: ['学习方法', '刻意练习'],
  },
  {
    id: 'seed-first-principles',
    title: '第一性原理',
    folder: '03-资源',
    content:
      '# 第一性原理\n\n剥开层层假设，回到事物最本质、不可再分的基石，再从那里向上推理。\n\n## 对比「类比思维」\n\n- 类比思维：别人怎么做，我也怎么做\n- 第一性原理：事情的本质是什么，我该怎么做\n\n## 应用\n\n马斯克做火箭：「原材料成本只占售价 2%，所以火箭可以便宜 10 倍。」\n\n关联：[[思维模型]] · [[反脆弱]] · [[复利思维]]\n\n标签：#思维模型 #本质',
    tags: ['思维模型', '本质'],
  },
  {
    id: 'seed-compounding',
    title: '复利思维',
    folder: '03-资源',
    content:
      '# 复利思维\n\n利滚利的力量：每天进步 1%，一年后是 37 倍；每天退步 1%，一年后只剩 0.03。\n\n## 复利的三个前提\n\n- 长期：时间足够长，曲线才陡峭\n- 稳定：不能中途归零（负复利同样可怕）\n- 正反馈：让收益再投入\n\n## 不止于钱\n\n知识、技能、健康、关系，都遵循复利规律。\n\n关联：[[思维模型]] · [[第一性原理]] · [[反脆弱]]\n\n标签：#思维模型 #长期主义',
    tags: ['思维模型', '长期主义'],
  },
  {
    id: 'seed-antifragile',
    title: '反脆弱',
    folder: '03-资源',
    content:
      '# 反脆弱\n\n塔勒布提出的概念：不只是「承受冲击」，而是**从波动与混乱中获益**。\n\n## 三元结构\n\n- 脆弱：波动让我受损（玻璃杯）\n- 坚韧：波动不影响我（石头）\n- 反脆弱：波动让我更强（肌肉、免疫系统）\n\n## 如何获得反脆弱\n\n- 保留冗余与备选方案\n- 小步试错，避免一次性押注\n- 杠铃策略：极度保守 + 极度激进\n\n关联：[[思维模型]] · [[复利思维]] · [[第一性原理]]\n\n标签：#思维模型 #反脆弱',
    tags: ['思维模型', '反脆弱'],
  },
  {
    id: 'seed-reading',
    title: '阅读方法论',
    folder: '02-领域',
    content:
      '# 阅读方法论\n\n读书不是「从头读到尾」，而是「带着问题去提取」。\n\n## 三步读书法\n\n1. 略读：看目录、序言，判断值不值得精读\n2. 精读：边读边做 [[卡片盒笔记法]] 的卡片笔记\n3. 输出：用 [[费曼技巧]] 讲出这本书\n\n## 黄金法则\n\n「读完一本书」不重要，「带走一个能用的点」才重要。\n\n关联：[[学习方法]] · [[卡片盒笔记法]] · [[知识管理]]\n\n标签：#学习方法 #阅读',
    tags: ['学习方法', '阅读'],
  },
  {
    id: 'seed-journal',
    title: '灵感速记',
    folder: '00-灵感库',
    content:
      '# 灵感速记\n\n随手记录闪过的念头，稍后整理到 [[知识管理]]。这里允许「杂乱」，因为灵感的半衰期极短。\n\n## 速记清单\n\n- [ ] 想到一个把 [[双向链接]] 用于写作的新方式\n- [ ] 用 [[第一性原理]] 重新审视「为什么要做笔记」\n- [ ] 阅读 [[卡片盒笔记法]] 后写一篇书摘\n\n> 先记下来，再决定它属于哪里。\n\n关联：[[第二大脑]] · [[Zettelkasten]] · [[阅读方法论]]\n\n标签：#速记 #灵感',
    tags: ['速记', '灵感'],
  },
];

/**
 * 示例数据中故意引用的、尚未创建的幽灵节点。
 * 这些节点不会出现在 SEED_NOTES 中，将由 graphBuilder 识别为 isGhost。
 * 幽灵节点：心流（由「深度工作」引用）。
 * 双击图谱上的虚线空心球即可为幽灵节点创建真实笔记。
 */
const SEED_GHOSTS = ['心流'];

/**
 * 判断数据库是否为空，若为空则写入示例笔记。
 * @returns {Promise<boolean>} 是否执行了初始化写入
 */
export async function seedIfEmpty() {
  const existing = await getAllNotes();
  if (existing.length > 0) return false;
  for (const note of SEED_NOTES) {
    await putNote(note);
  }
  return true;
}

/**
 * 清空所有笔记并重新写入示例数据（用于「重置示例数据」）。
 * @returns {Promise<number>} 写入的笔记数量
 */
export async function resetToSeed() {
  const db = await openDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  for (const note of SEED_NOTES) {
    await putNote(note);
  }
  return SEED_NOTES.length;
}

/**
 * 供测试与外部使用：导出示例数据（含幽灵节点说明）。
 */
export const SEED_DATA = {
  notes: SEED_NOTES,
  ghosts: SEED_GHOSTS,
};
