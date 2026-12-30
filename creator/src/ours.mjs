// Whether a file of a release was really made by NoaCG. Creator's programs carry no certificate, and a checksum
// beside a file only shows a broken download: whoever can swap the file can swap the checksum. So GitHub signs, for
// every release, which workflow of which repository and branch made the file (its "build provenance", kept by
// Sigstore). This checks that signature without the internet. It holds against somebody who can change a release,
// not against somebody who can change main.
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { bundleFromJSON } from '@sigstore/bundle';
import { TrustedRoot } from '@sigstore/protobuf-specs';
import { toSignedEntity, toTrustMaterial, Verifier } from '@sigstore/verify';

/** The one workflow that releases Creator. Every installed Creator compares with it: moving or renaming the file,
 *  the branch or the repository ends the updates of all of them. */
export const MAKER = 'https://github.com/NoaCG/NoaCG-Studio/.github/workflows/release-creator.yml@refs/heads/main';
const ISSUER = 'https://token.actions.githubusercontent.com';

/** Sigstore's public keys, from github.com/sigstore/root-signing (targets/trusted_root.json). They change now and
 *  then. A Creator whose copy is too old takes no update by itself and shows the way to the download page. */
const ROOT = new URL('trusted-root.json', import.meta.url);

export async function sumOf(file) {
  const sum = createHash('sha256');
  for await (const part of createReadStream(file)) sum.update(part);
  return sum.digest('hex');
}

/** The checksums of the files that MAKER made under this name. The name holds the version, so an older file of ours
 *  cannot pass for a newer one. Throws when the proof is not ours.
 *  @param {string} proof the text of the .sigstore.json beside the file
 *  @returns {string[]} empty when the proof is for other files */
export function sumsOfOurs(proof, name, { root = JSON.parse(readFileSync(ROOT, 'utf8')), maker = MAKER } = {}) {
  const bundle = bundleFromJSON(JSON.parse(proof));
  const { identity } = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(root))).verify(toSignedEntity(bundle));
  // The library would take these for patterns.
  if (identity?.subjectAlternativeName !== maker || identity.extensions?.issuer !== ISSUER) throw new Error(`It was made by ${identity?.subjectAlternativeName}`);
  const { content } = bundle;
  if (content.$case !== 'dsseEnvelope' || content.dsseEnvelope.payloadType !== 'application/vnd.in-toto+json') throw new Error('The proof is of another kind');
  const { predicateType, subject } = JSON.parse(content.dsseEnvelope.payload.toString('utf8'));
  if (predicateType !== 'https://slsa.dev/provenance/v1') throw new Error('The proof is of another kind');
  return subject.filter((one) => one.name === name && /^[0-9a-f]{64}$/.test(one.digest?.sha256)).map(({ digest }) => digest.sha256);
}

/** Throws unless MAKER made a file with this name and content.
 *  @param {{ name: string, sha256: string }} file */
export function mustBeOurs(proof, { name, sha256 }, options) {
  if (!sumsOfOurs(proof, name, options).includes(sha256)) throw new Error('The proof is for another file');
}
