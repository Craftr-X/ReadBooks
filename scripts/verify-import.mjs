#!/usr/bin/env node
/**
 * verify-import.mjs — Post-import verification for a book slug.
 *
 * Usage:
 *   node scripts/verify-import.mjs <slug> [--build]
 *
 * By default this runs structural checks only and does NOT build (finishes in
 * seconds); run `npm run build` separately once per import. Pass --build to
 * restore the old behavior of building as part of verification.
 *
 * Outputs a JSON report with pass/fail per check. Exit code 0 = all passed,
 * 1 = any failed.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collectLeafItems } from './generate-sidebar.mjs';
import { collectMarkdownFiles, normalizeTags } from './content-utils.mjs';
import { genreKeys } from '../docs/.vitepress/genres-registry.mjs';

const ROOT = resolve(import.meta.dirname, '..');

function fail(check, detail) {
  return { check, status: 'fail', detail };
}

function pass(check) {
  return { check, status: 'pass' };
}

/**
 * Extract markdown links [text](target) from content.
 */
function extractLinks(content) {
  const re = /\[(?:[^\]]*)\]\(([^)]+)\)/g;
  const links = [];
  let m;
  while ((m = re.exec(content)) !== null) {
    links.push(m[1]);
  }
  return links;
}

/**
 * Extract image references ![alt](src) from content.
 */
export function extractImages(content) {
  const re = /!\[(?:[^\]]*)\]\((<[^>\n]+>|[^)]+?)(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'))?\s*\)/g;
  const images = [];
  let m;
  while ((m = re.exec(content)) !== null) {
    const raw = m[1].trim();
    images.push(raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw);
  }
  return images;
}

/**
 * Check for residual placeholders and EPUB source links.
 */
function findResiduals(content, filePath) {
  const patterns = [
    { re: /\[图片：[^\]]*\]/g, label: '[图片：...]' },
    { re: /\[缺失资源：[^\]]*\]/g, label: '[缺失资源：...]' },
    { re: /缺失资源/g, label: '缺失资源' },
    { re: /图片未找到/g, label: '图片未找到' },
    { re: /text\d+\.html/g, label: 'text*.html' },
    { re: /filepos/g, label: 'filepos' },
  ];
  const hits = [];
  for (const { re, label } of patterns) {
    if (re.test(content)) {
      hits.push(label);
    }
  }
  return hits;
}

/**
 * Detect leftover EPUB-internal `.html` links or `filepos` anchors.
 *
 * External web URLs (http(s)://...) are stripped first so that legitimate
 * references ending in `.html` — e.g. government whitepaper pages cited in a
 * book's bibliography — are not mistaken for source EPUB links.
 */
function findSourceHtmlLinks(content) {
  const stripped = content.replace(/https?:\/\/\S+/g, '');
  const hits = [];
  if (/\.html(?:#|$|\s)/.test(stripped)) hits.push('source .html link');
  if (/filepos/.test(stripped)) hits.push('filepos');
  return hits;
}

/**
 * Parse YAML-ish frontmatter to extract aside value.
 */
function parseFrontmatter(content) {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return {};
  const yaml = match[1];
  const asideMatch = yaml.match(/aside:\s*(true|false)/);
  const sidebarMatch = yaml.match(/^sidebar:\s*(true|false)\s*$/m);
  return {
    aside: asideMatch ? asideMatch[1] === 'true' : undefined,
    sidebar: sidebarMatch ? sidebarMatch[1] === 'true' : undefined,
  };
}

function isSidebarVisible(filePath) {
  const content = readFileSync(filePath, 'utf-8');
  return parseFrontmatter(content).sidebar !== false;
}

function verify(slug, options = {}) {
  const root = options.root || ROOT;
  // 构建是显式开启项：默认只做结构自检，全站 build 由验收流程单独跑一次。
  const runBuild = options.runBuild === true;
  const booksDir = join(root, 'docs', 'books');
  const results = [];
  const bookDir = join(booksDir, slug);

  // 1. Book directory exists
  if (!existsSync(bookDir)) {
    results.push(fail('book directory exists', `${bookDir} not found`));
    return results;
  }
  results.push(pass('book directory exists'));

  // 2. index.md exists
  const indexPath = join(bookDir, 'index.md');
  if (!existsSync(indexPath)) {
    results.push(fail('index.md exists', `${indexPath} not found`));
    return results;
  }
  results.push(pass('index.md exists'));

  // 3. Chapter files exist and are numbered
  const chapterFiles = readdirSync(bookDir)
    .filter(f => /^\d{2,}-.+\.md$/.test(f))
    .sort();
  if (chapterFiles.length === 0) {
    results.push(fail('chapter files exist', 'No numbered .md files found'));
  } else {
    results.push(pass('chapter files exist'));
  }

  // 4. index.md links to all chapters
  const indexContent = readFileSync(indexPath, 'utf-8');
  const indexLinks = extractLinks(indexContent);
  const visibleChapterFiles = chapterFiles.filter(f => isSidebarVisible(join(bookDir, f)));
  const chapterBasenames = new Set(visibleChapterFiles.map(f => f.replace(/\.md$/, '')));
  const linkedChapters = new Set();
  for (const link of indexLinks) {
    // Normalize: ./01-Foo.md -> 01-Foo, /books/slug/01-Foo -> 01-Foo, etc.
    const normalized = link
      .replace(/^\.\//, '')
      .replace(/\.md$/, '')
      .replace(/^\/books\/[^/]+\//, '');
    if (chapterBasenames.has(normalized)) {
      linkedChapters.add(normalized);
    }
  }
  const unlinked = [...chapterBasenames].filter(c => !linkedChapters.has(c));
  if (unlinked.length > 0) {
    results.push(fail('index.md links to all chapters', `Missing links: ${unlinked.join(', ')}`));
  } else {
    results.push(pass('index.md links to all chapters'));
  }

  // 5. books.json contains this slug
  const booksPath = join(root, 'books.json');
  let books = [];
  try {
    books = JSON.parse(readFileSync(booksPath, 'utf-8'));
  } catch (e) {
    results.push(fail('books.json readable', e.message));
    return results;
  }
  const bookEntry = books.find(b => b.slug === slug);
  if (!bookEntry) {
    results.push(fail('books.json contains slug', `${slug} not found in books.json`));
  } else {
    results.push(pass('books.json contains slug'));
    // 5b. Category is valid
    if (bookEntry.category !== 'booklet' && bookEntry.category !== 'ebook') {
      results.push(fail('books.json category valid', `Invalid category: ${bookEntry.category}`));
    } else {
      results.push(pass('books.json category valid'));
    }
    // 5c. Genre, if present, is a valid registry key
    if (bookEntry.genre !== undefined) {
      if (!genreKeys().includes(bookEntry.genre)) {
        results.push(fail('books.json genre valid', `Invalid genre: ${bookEntry.genre} (valid: ${genreKeys().join(', ')})`));
      } else {
        results.push(pass('books.json genre valid'));
      }
    }
    // 5d. Author, if present, is a non-empty string
    if (bookEntry.author !== undefined) {
      if (typeof bookEntry.author !== 'string' || bookEntry.author.trim() === '') {
        results.push(fail('books.json author valid', `Invalid author: ${JSON.stringify(bookEntry.author)} (expected non-empty string)`));
      } else {
        results.push(pass('books.json author valid'));
      }
    }
    // 5e. Tags, if present, is a non-empty array of trimmed, unique strings
    if (bookEntry.tags !== undefined) {
      const problem = findTagsProblem(bookEntry.tags);
      if (problem) results.push(fail('books.json tags valid', problem));
      else results.push(pass('books.json tags valid'));
    }
  }

  // 6. sidebar-generated.json contains this slug
  const sidebarPath = join(root, 'sidebar-generated.json');
  let sidebar = {};
  try {
    sidebar = JSON.parse(readFileSync(sidebarPath, 'utf-8'));
  } catch (e) {
    results.push(fail('sidebar-generated.json readable', e.message));
    return results;
  }
  const sidebarKey = `/books/${slug}/`;
  const sidebarEntry = sidebar[sidebarKey];
  if (!sidebarEntry) {
    results.push(fail('sidebar contains slug', `${sidebarKey} not found`));
  } else {
    results.push(pass('sidebar contains slug'));
    // 6b. All sidebar links resolve to real files (递归遍历，兼容 collapsible 分组)
    const sidebarItems = collectLeafItems(sidebarEntry);
    const brokenLinks = [];
    for (const item of sidebarItems) {
      const link = item.link;
      if (!link) continue;
      // Convert VitePress link back to file path
      const relPath = link.replace(`/books/${slug}/`, '').replace(/^\//, '');
      const mdFile = join(bookDir, `${relPath}.md`);
      if (!existsSync(mdFile)) {
        brokenLinks.push(`${link} -> ${mdFile}`);
      }
    }
    if (brokenLinks.length > 0) {
      results.push(fail('sidebar links resolve', `Broken: ${brokenLinks.join('; ')}`));
    } else {
      results.push(pass('sidebar links resolve'));
    }
  }

  // 7. README.md contains this slug
  const readmePath = join(root, 'README.md');
  if (existsSync(readmePath)) {
    const readmeContent = readFileSync(readmePath, 'utf-8');
    if (readmeContent.includes(slug)) {
      results.push(pass('README.md contains slug'));
    } else {
      results.push(fail('README.md contains slug', `${slug} not found in README.md`));
    }
  } else {
    results.push(fail('README.md exists', 'README.md not found'));
  }

  // 8. No residual placeholders or EPUB source links
  const allMdFiles = collectMarkdownFiles(bookDir);
  const residualFiles = [];
  for (const file of allMdFiles) {
    const content = readFileSync(file, 'utf-8');
    const hits = findResiduals(content, file);
    if (hits.length > 0) {
      const rel = relative(root, file);
      residualFiles.push(`${rel}: ${hits.join(', ')}`);
    }
  }
  if (residualFiles.length > 0) {
    results.push(fail('no residual placeholders', residualFiles.join('\n')));
  } else {
    results.push(pass('no residual placeholders'));
  }

  // 9. All image references resolve to existing files
  const brokenImages = [];
  for (const file of allMdFiles) {
    const content = readFileSync(file, 'utf-8');
    const images = extractImages(content);
    const fileDir = dirname(file);
    for (const img of images) {
      // Skip external URLs
      if (img.startsWith('http://') || img.startsWith('https://')) continue;
      const imgPath = resolve(fileDir, img);
      if (!existsSync(imgPath)) {
        const rel = relative(root, file);
        brokenImages.push(`${rel}: ${img}`);
      }
    }
  }
  if (brokenImages.length > 0) {
    results.push(fail('all images resolve', brokenImages.join('\n')));
  } else {
    results.push(pass('all images resolve'));
  }

  // 10. No source .html links remaining (external http(s) URLs are allowed)
  const htmlLinkFiles = [];
  for (const file of allMdFiles) {
    const content = readFileSync(file, 'utf-8');
    if (findSourceHtmlLinks(content).length > 0) {
      const rel = relative(root, file);
      htmlLinkFiles.push(rel);
    }
  }
  if (htmlLinkFiles.length > 0) {
    results.push(fail('no source HTML links', htmlLinkFiles.join(', ')));
  } else {
    results.push(pass('no source HTML links'));
  }

  // 11. Chapter pages: aside not set to false (index.md is allowed)
  const asideViolations = [];
  for (const file of allMdFiles) {
    if (file === indexPath) continue; // index.md is exempt
    const content = readFileSync(file, 'utf-8');
    const fm = parseFrontmatter(content);
    if (fm.aside === false) {
      const rel = relative(root, file);
      asideViolations.push(rel);
    }
  }
  if (asideViolations.length > 0) {
    results.push(fail('chapters aside not false', asideViolations.join(', ')));
  } else {
    results.push(pass('chapters aside not false'));
  }

  // 12. Build passes
  if (runBuild) {
    try {
      execSync('npm run build', { cwd: root, stdio: 'pipe', timeout: 900_000 });
      results.push(pass('npm run build passes'));
    } catch (e) {
      const stderr = e.stderr ? e.stderr.toString().slice(0, 500) : '';
      results.push(fail('npm run build passes', stderr));
    }
  }

  return results;
}

// --- CLI ---

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const runBuild = argv.includes('--build');
  const slug = argv.find(a => a !== '--build');
  if (!slug) {
    console.error('Usage: node scripts/verify-import.mjs <slug> [--build]');
    process.exit(2);
  }

  const results = verify(slug, { runBuild });
  const passed = results.filter(r => r.status === 'pass').length;
  const failed = results.filter(r => r.status === 'fail').length;

  const report = {
    slug,
    passed,
    failed,
    results,
  };

  console.log(JSON.stringify(report, null, 2));

  if (failed > 0) {
    process.exit(1);
  }
}

/**
 * 校验 books.json 条目的 tags：必须是非空字符串数组，且每项已去空格、无重复。
 * 返回问题描述；合法时返回 null。抽成导出的纯函数便于 node --test 直测。
 */
export function findTagsProblem(tags) {
  if (!Array.isArray(tags)) return `tags must be an array, got ${tags === null ? 'null' : typeof tags}`;
  if (tags.length === 0) return 'tags must not be empty';
  if (tags.some(t => typeof t !== 'string' || t.trim() === '')) {
    return 'tags must contain only non-empty strings';
  }
  // normalizeTags 会去空格、去重：结果与原数组不一致说明有未修剪或重复的标签
  const normalized = normalizeTags(tags);
  if (normalized.length !== tags.length || normalized.some((t, i) => t !== tags[i])) {
    return 'tags must be trimmed and unique';
  }
  return null;
}

export { verify, findSourceHtmlLinks };
