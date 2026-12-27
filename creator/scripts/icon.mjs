// NoaCG's logo as the icon of the program, in the sizes that the brand kit has. A small one that is only
// made smaller from the large one gets blurred.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

/** @param {16|32|48|64|128|256|512|1024} size */
export const logo = (size) => fileURLToPath(new URL(`../../NoaCG-Brand-Kit/assets/icons/noacg-icon-dark-${size}.png`, import.meta.url));

/** Windows takes a PNG inside an .ico as it is. */
export const ico = () => {
  const file = new Data.IconFile();
  for (const size of [16, 32, 48, 64, 256]) file.icons.push({ width: size % 256, height: size % 256, colors: 0, planes: 1, bitCount: 32, data: Data.RawIconItem.from(fs.readFileSync(logo(size)), size, size, 32) });
  return file.generate();
};

/** Electron's program under Creator's name, version and icon: Windows shows these in the Task Manager,
 *  in its questions and in the properties of the file. */
export function name(program, version) {
  const exe = NtExecutable.from(fs.readFileSync(program));
  const resources = NtExecutableResource.from(exe);
  const [info] = Resource.VersionInfo.fromEntries(resources.entries);
  const [language] = info.getAllLanguagesForStringValues();
  const [major, minor, patch, alpha = 0] = version.split(/\D+/).filter(Boolean).map(Number);
  info.setFileVersion(major, minor, patch, alpha, language.lang);
  info.setProductVersion(major, minor, patch, alpha, language.lang);
  info.setStringValues(language, { ProductName: 'NoaCG Creator', FileDescription: 'NoaCG Creator', CompanyName: 'NoaCG', LegalCopyright: 'NoaCG. Contains Electron, Copyright GitHub, Inc.', OriginalFilename: 'NoaCG Creator.exe', InternalName: 'NoaCG Creator', ProductVersion: version, FileVersion: version });
  info.outputToResourceEntries(resources.entries);
  const [group] = Resource.IconGroupEntry.fromEntries(resources.entries);
  Resource.IconGroupEntry.replaceIconsForResource(resources.entries, group.id, group.lang, Data.IconFile.from(ico()).icons.map(({ data }) => data));
  resources.outputResource(exe);
  fs.writeFileSync(program, Buffer.from(exe.generate()));
}
