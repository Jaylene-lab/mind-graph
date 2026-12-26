/**
 * linkParser.js
 *
 * 从 Markdown 文本中提取 [[双链]] 与 #标签。
 * 规则：
 *  - 忽略行内代码块（`...`）与围栏代码块（```...```）中的内容；
 *  - 双链与标签均去重（保留首次出现顺序）；
 *  - 双链去除首尾空白，空双链 [[ ]] 不计入；
 *  - 标签必须以 # 开头且后面紧跟非空白、非标点的字符；
 *  - 忽略 Markdown 标题语法（如 "# 标题"）被误识别为标签。
 */

/**
 * 移除文本中的行内代码块与围栏代码块，替换为等长占位空白，
 * 以保留行号 / 偏移量，同时避免其中的 [[链接]] 与 #标签 被提取。
 * @param {string} text 原始 Markdown 文本
 * @returns {string} 将代码块内容替换为空格后的文本
 */
export function maskCodeBlocks(text) {
  let result = text;
  // 先处理围栏代码块（``` 或 ~~~ 开头，成对出现）
  result = result.replace(/```[\s\S]*?```/g, (match) => {
    return match.replace(/[^\n]/g, ' ');
  });
  result = result.replace(/~~~[\s\S]*?~~~/g, (match) => {
    return match.replace(/[^\n]/g, ' ');
  });
  // 再处理行内代码块（单反引号成对出现）
  result = result.replace(/`[^`]*`/g, (match) => {
    return match.replace(/[^\n]/g, ' ');
  });
  return result;
}

/**
 * 提取文本中的所有 [[双链]] 目标名。
 * @param {string} text Markdown 文本
 * @returns {string[]} 去重后的双链目标名数组（保留首次出现顺序）
 */
export function extractWikiLinks(text) {
  const masked = maskCodeBlocks(text);
  const links = [];
  const seen = new Set();
  const regex = /\[\[([^\[\]]+?)\]\]/g;
  let match;
  while ((match = regex.exec(masked)) !== null) {
    const name = match[1].trim();
    if (name === '') continue;
    if (seen.has(name)) continue;
    seen.add(name);
    links.push(name);
  }
  return links;
}

/**
 * 提取文本中的所有 #标签。
 * 标签规则：# 后紧跟的第一个字符必须为字母/数字/下划线/中文字符等，
 * 否则（如 "# 标题"、"#1" 纯数字前有标点场景）视为非标签。
 * 标签内容止于空白或标点。
 * @param {string} text Markdown 文本
 * @returns {string[]} 去重后的标签数组（不含 #，保留首次出现顺序）
 */
export function extractTags(text) {
  const masked = maskCodeBlocks(text);
  const tags = [];
  const seen = new Set();
  // # 后跟非空白且非 # 的字符序列；标签内容为连续的"非空白"字符
  const regex = /#([^\s#]+)/g;
  let match;
  while ((match = regex.exec(masked)) !== null) {
    const raw = match[1];
    // 第一个字符必须是"合法标签起始字符"：字母/数字/下划线/Unicode 字母
    const first = raw[0];
    if (!isValidTagStart(first)) continue;
    // 截断到非法字符为止（保留字母/数字/下划线/连字符/Unicode 字母/数字）
    const tag = raw.split('').filter(isValidTagChar).join('');
    if (tag === '') continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
  }
  return tags;
}

/**
 * 判断字符是否为合法的标签起始字符。
 * 要求为字母（含中文等 Unicode 字母）或下划线；
 * 排除纯数字开头（如 "#1" 版本号/编号）与纯标点（如 "# 标题"）。
 * @param {string} ch 单个字符
 * @returns {boolean}
 */
function isValidTagStart(ch) {
  if (ch === undefined) return false;
  return /[\p{L}_]/u.test(ch);
}

/**
 * 判断字符是否为合法的标签内容字符。
 * 允许字母、数字、下划线、连字符。
 * @param {string} ch 单个字符
 * @returns {boolean}
 */
function isValidTagChar(ch) {
  return /[\p{L}\p{N}_-]/u.test(ch);
}

/**
 * 一次性解析文本，同时返回双链与标签。
 * @param {string} text Markdown 文本
 * @returns {{ links: string[], tags: string[] }}
 */
export function parseLinks(text) {
  return {
    links: extractWikiLinks(text),
    tags: extractTags(text),
  };
}
