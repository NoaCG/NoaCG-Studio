// EVERY CHANGE, VERSION BY VERSION: the page /changelog, made at build from the change lists that
// each tool's release already needs (its release page on GitHub is the same text). Nobody writes a
// second list. NoaCG Studio itself has no version numbers; what changes there is on /whats-new.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { escapeHtml, longDate } from './whats-new.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The tools, in the page's order. One with `needs` is listed once that page of the site exists. */
export const TOOLS = [
  { id: 'creator', name: 'NoaCG Creator', file: 'creator/CHANGELOG.md', needs: 'creator.html' },
  { id: 'bridge', name: 'NoaCG Bridge', file: 'cli/BRIDGE_CHANGELOG.md' },
  { id: 'cli', name: 'NoaCG CLI', file: 'cli/CHANGELOG.md' },
  { id: 'companion', name: 'Companion module', file: 'companion-module/CHANGELOG.md' },
];

/** So many versions of a tool stand open; the older ones are folded. */
const OPEN = 3;

/** The versions of a change list, newest first. What is not released yet is not one. */
export function versionsIn(changelog) {
  return changelog.replaceAll('\r\n', '\n').split(/^## /m).slice(1).flatMap((part) => {
    const [, version, date = null] = /^v?(\d+\.\d+\.\d+\S*)(?:\s+[-(]\s*(\d{4}-\d{2}-\d{2})\)?)?/.exec(part) ?? [];
    const text = part.slice(part.indexOf('\n') + 1).trim();
    return version && text ? [{ version, date, text }] : [];
  });
}

/** One line of text: code, bold, links and plain addresses. */
function inline(text) {
  const code = [];
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, (_, one) => `\0${code.push(one) - 1}\0`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https:\/\/[^)\s]+)\)|(?<!["=>])https:\/\/[^\s<)]*[^\s<).,;:]/g, (all, label, href) => `<a href="${href ?? all}">${label ?? all}</a>`)
    .replace(/\0(\d+)\0/g, (_, at) => `<code>${code[at]}</code>`);
}

/** The little Markdown that the change lists use: headings, paragraphs, lists of one level and blocks of commands. */
export function textHtml(text) {
  const out = [];
  let list = null; // the bullets of the list being read
  let words = null; // the lines of the paragraph being read
  const end = () => {
    if (words) out.push(`<p>${inline(words.join(' '))}</p>`);
    if (list) out.push(`<ul>${list.map((one) => `<li>${inline(one.join(' '))}</li>`).join('')}</ul>`);
    [list, words] = [null, null];
  };
  const lines = text.split('\n');
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];
    if (line.startsWith('```')) {
      end();
      const close = lines.indexOf('```', at + 1);
      if (close < 0) throw new Error('changelog: a block of commands has no end');
      out.push(`<pre><code>${escapeHtml(lines.slice(at + 1, close).join('\n'))}</code></pre>`);
      at = close;
    } else if (!line.trim()) {
      end();
    } else if (/^#{3,} /.test(line)) {
      end();
      out.push(`<h4>${inline(line.replace(/^#+ /, ''))}</h4>`);
    } else if (/^[-*] /.test(line)) {
      if (words) end();
      (list ??= []).push([line.slice(2).trim()]);
    } else if (list) {
      list.at(-1).push(line.trim());
    } else {
      (words ??= []).push(line.trim());
    }
  }
  end();
  return out.join('\n');
}

const versionHtml = (tool, { version, date, text }) =>
  `<article class="up-row cl-version" id="${tool.id}-${version}">\n` +
  `<div class="up-label"><h3>${version}</h3>${date ? `<p class="up-when"><time datetime="${date}">${longDate(date)}</time></p>` : ''}</div>\n` +
  `<div class="cl-text">\n${textHtml(text)}\n</div>\n</article>`;

/** The tools that the site shows, each with its versions. A tool without one would be an empty part of the page. */
export function loadTools(root = ROOT) {
  return TOOLS.filter(({ needs }) => !needs || existsSync(path.join(root, needs))).map((tool) => {
    const versions = versionsIn(readFileSync(path.join(root, tool.file), 'utf8'));
    if (!versions.length) throw new Error(`changelog: ${tool.file} has no version`);
    return { ...tool, versions };
  });
}

export function renderChangelogHtml(tools = loadTools()) {
  const nav = `<nav class="cl-tools" aria-label="Tools">${tools.map(({ id, name }) => `<a href="#${id}">${name}</a>`).join('')}</nav>`;
  return [nav, ...tools.map((tool) => {
    const [open, older] = [tool.versions.slice(0, OPEN), tool.versions.slice(OPEN)].map((some) => some.map((one) => versionHtml(tool, one)).join('\n'));
    return `<section class="cl-tool" id="${tool.id}">\n<h2>${tool.name}</h2>\n${open}\n` +
      `${older && `<details class="up-all"><summary>Older versions</summary>\n${older}\n</details>\n`}</section>`;
  })].join('\n');
}
