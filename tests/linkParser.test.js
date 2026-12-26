import { describe, it, expect } from 'vitest';
import {
  maskCodeBlocks,
  extractWikiLinks,
  extractTags,
  parseLinks,
} from '../src/core/linkParser.js';

describe('extractWikiLinks', () => {
  it('提取基本 [[双链]]', () => {
    const text = '参考 [[Alpha]] 和 [[Beta]]。';
    expect(extractWikiLinks(text)).toEqual(['Alpha', 'Beta']);
  });

  it('对双链去重（保留首次出现顺序）', () => {
    const text = '[[A]] 再来 [[B]] 还是 [[A]]';
    expect(extractWikiLinks(text)).toEqual(['A', 'B']);
  });

  it('对双链 trim 首尾空白', () => {
    const text = '[[  Foo  ]] 与 [[Bar]]';
    expect(extractWikiLinks(text)).toEqual(['Foo', 'Bar']);
  });

  it('忽略空双链 [[ ]]', () => {
    const text = '[[ ]] 和 [[Valid]]';
    expect(extractWikiLinks(text)).toEqual(['Valid']);
  });

  it('忽略行内代码块中的双链', () => {
    const text = '`[[inside-code]]` 与 [[outside]]';
    expect(extractWikiLinks(text)).toEqual(['outside']);
  });

  it('忽略围栏代码块中的双链', () => {
    const text = '```\n[[code-link]]\n```\n[[real]]';
    expect(extractWikiLinks(text)).toEqual(['real']);
  });
});

describe('extractTags', () => {
  it('提取基本 #标签', () => {
    const text = '这是 #标签 和 #anotherTag。';
    expect(extractTags(text)).toEqual(['标签', 'anotherTag']);
  });

  it('标签去重', () => {
    const text = '#a #b #a';
    expect(extractTags(text)).toEqual(['a', 'b']);
  });

  it('忽略 Markdown 标题语法 "# 标题"', () => {
    const text = '# 这是标题\n正文 #real';
    expect(extractTags(text)).toEqual(['real']);
  });

  it('忽略行内与围栏代码块中的标签', () => {
    const text = '`#codeTag`\n```\n#fenceTag\n```\n#realTag';
    expect(extractTags(text)).toEqual(['realTag']);
  });

  it('不把纯标点后的 # 当标签', () => {
    const text = '版本 #1 与 #tag 以及 #。';
    expect(extractTags(text)).toEqual(['tag']);
  });
});

describe('parseLinks', () => {
  it('同时返回 links 与 tags', () => {
    const text = '[[NoteA]] 标记 #xyz';
    expect(parseLinks(text)).toEqual({ links: ['NoteA'], tags: ['xyz'] });
  });
});

describe('maskCodeBlocks', () => {
  it('将代码块内容替换为空格，保留换行', () => {
    const text = '```js\nconst a = 1;\n```';
    const masked = maskCodeBlocks(text);
    expect(masked).not.toContain('const');
    expect(masked.split('\n').length).toBe(3);
  });
});
