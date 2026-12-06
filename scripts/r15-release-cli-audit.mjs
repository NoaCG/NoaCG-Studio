import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const [bundleDir, receiptDir, tarball] = process.argv.slice(2);
const gsap = readFileSync('src/assets/gsap.min.js');
const hash = data => createHash('sha256').update(data).digest('hex');
const paths = (root, relative = '') => readdirSync(join(root, relative), { withFileTypes: true })
  .flatMap(file => file.isDirectory() ? paths(root, join(relative, file.name)) : [join(relative, file.name)]);
const copy = process.env.R15_PIN;
const files = paths(bundleDir).map(path => {
  const buffer = readFileSync(join(bundleDir, path));
  return { path, sha256: hash(buffer), bytes: buffer.length, vendoredGsap: buffer.includes(gsap),
    possibleAgplRuntime: /\.(c|m)?js$/.test(path) && /GNU AFFERO GENERAL PUBLIC LICENSE|SPDX-License-Identifier:\s*AGPL-/i.test(buffer.toString()) };
});
const lock = JSON.parse(readFileSync('cli/package-lock.json', 'utf8'));
const dependencies = Object.entries(lock.packages).filter(([path, meta]) => path && !meta.dev && !meta.devOptional).map(([path, meta]) => {
  const pkg = JSON.parse(readFileSync(join('cli', path, 'package.json'), 'utf8'));
  return { name: pkg.name, version: pkg.version, license: pkg.license ?? pkg.licenses ?? null, integrity: meta.integrity ?? null };
});
const receipt = { pin: copy, archiveSha256: hash(readFileSync(tarball)), files, dependencies,
  licenseFiles: files.filter(file => /(?:^|\/)(?:LICENSE|NOTICE)(?:\.|$)/i.test(file.path)).map(file => file.path),
  missingLicense: dependencies.filter(item => item.license === null),
  possibleAgplDependencies: dependencies.filter(item => /\bAGPL\b/i.test(JSON.stringify(item.license))) };
writeFileSync(join(receiptDir, 'cli-inventory.json'), JSON.stringify(receipt, null, 2));
if (files.some(file => file.vendoredGsap || file.possibleAgplRuntime) || receipt.possibleAgplDependencies.length || !receipt.licenseFiles.some(path => /LICENSE/.test(path))) process.exitCode = 1;
