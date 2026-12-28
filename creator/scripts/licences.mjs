// The licences of everything that goes out with Creator, as one text. A part whose licence nobody has
// looked at stops the build.
import fs from 'node:fs';
import path from 'node:path';

const FREE = new Set(['MIT', 'ISC', 'Apache-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'Unlicense', '(MIT OR GPL-3.0-or-later)', '(MIT AND Zlib)', 'Python-2.0', 'BlueOak-1.0.0']);

/** Every package below a node_modules folder. */
export function packages(folder) {
  const found = [];
  for (const file of fs.readdirSync(folder, { recursive: true })) {
    const place = file.split(path.sep);
    if (place.at(-1) !== 'package.json') continue;
    // The name of the package's folder, straight below a node_modules.
    const dir = place.slice(0, -1);
    const depth = dir.at(-2)?.startsWith('@') ? 2 : 1;
    if (dir.length < depth || (dir.length > depth && dir.at(-depth - 1) !== 'node_modules')) continue;
    const { name, version, license } = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8'));
    if (!name || !version) continue;
    const at = path.join(folder, ...dir);
    const texts = fs.readdirSync(at).filter((one) => /^(licen[cs]e|copying|notice|thirdpartynotices)/i.test(one)).sort();
    found.push({ name, version, license, text: texts.map((one) => fs.readFileSync(path.join(at, one), 'utf8').trim()).join('\n\n') });
  }
  return found.sort((one, other) => one.name.localeCompare(other.name, 'en') || one.version.localeCompare(other.version, 'en'));
}

export function licences(folder) {
  const all = packages(folder);
  const unknown = all.filter(({ name, license }) => !FREE.has(license));
  if (unknown.length) throw new Error(`Look at these licences first: ${unknown.map(({ name, license }) => `${name} (${license ?? 'none named'})`).join(', ')}`);
  return [
    'NoaCG Creator contains the work of others. This is each part with its licence.',
    '',
    'Electron and Chromium: LICENSE.electron.txt and LICENSES.chromium.html in this folder.',
    'IBM Plex Sans: resources\\app\\app\\ui\\ibm-plex-sans-LICENSE.txt.',
    'Dictation, only when it was downloaded: sherpa-onnx and Silero VAD (Apache-2.0 and MIT), and the speech model Parakeet TDT 0.6B v3 by NVIDIA (CC BY 4.0, https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3). It was changed: converted and reduced to 8 bits by the makers of sherpa-onnx, and packed for the download. The licence: https://creativecommons.org/licenses/by/4.0/legalcode.en.',
    'The page of noacg.studio: bridge-licences.txt in its folder in resources\\app\\page.',
    '',
    ...all.flatMap(({ name, version, license, text }) => ['-'.repeat(80), `${name} ${version}: ${license}`, '', text || `This package names its licence, ${license}, and brings no text of it.`, '']),
  ].join('\n').replace(/\r?\n/g, '\r\n');
}
