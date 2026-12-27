#!/usr/bin/env node
// Prints the text of the release page: the section of CHANGELOG.md for the version in package.json.
// It must be the newest one.
import fs from 'node:fs';

const read = (name) => fs.readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const { version } = JSON.parse(read('package.json'));
const [, newest = ''] = read('CHANGELOG.md').split(/^## /m);
const [title, ...text] = newest.split('\n');
if (title.trim() !== version || !text.join('').trim()) {
  console.error(`CHANGELOG.md must start with a section for ${version}.`);
  process.exit(1);
}
console.log(text.join('\n').trim());
