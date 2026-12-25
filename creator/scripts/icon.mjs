// The window's own picture as a Windows icon. Windows takes a PNG of 256 by 256 inside an .ico as it is.
import fs from 'node:fs';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

export const ico = () => {
  const png = fs.readFileSync(new URL('../app/ui/icon.png', import.meta.url));
  const file = new Data.IconFile();
  file.icons.push({ width: 0, height: 0, colors: 0, planes: 1, bitCount: 32, data: Data.RawIconItem.from(png, 256, 256, 32) });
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
