// Whether a Bridge file was really made by NoaCG. The exe carries no certificate, and a checksum beside a file only
// shows a broken download. So GitHub signs, for every release, which workflow of which repository and branch made the
// file (its "build provenance", kept by Sigstore), and this checks that signature without the internet. NoaCG Creator
// does the same (creator/src/ours.mjs). It holds against somebody who can change a release, not against somebody who
// can change main, nor against a program that already runs as the same person.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { bundleFromJSON } from '@sigstore/bundle';
import { TrustedRoot } from '@sigstore/protobuf-specs';
import { toSignedEntity, toTrustMaterial, Verifier } from '@sigstore/verify';
import ROOT from './trusted-root.json' with { type: 'json' };
import { TEST } from './test.js';

/** The one workflow that releases the Bridge. Every Bridge out there compares with it: renaming the file, the branch
 *  or the repository ends the updates of all of them. */
export const MAKER = 'https://github.com/NoaCG/NoaCG-Studio/.github/workflows/release-bridge.yml@refs/heads/main';
const ISSUER = 'https://token.actions.githubusercontent.com';

export async function sumOf(file: string): Promise<string> {
  const sum = createHash('sha256');
  for await (const part of createReadStream(file)) sum.update(part as Buffer);
  return sum.digest('hex');
}

/** The checksums of the files that MAKER made under this name, which holds the version. Throws when the proof is not
 *  ours; empty when it is for other files. `root`: Sigstore's public keys. They change now and then, and a Bridge
 *  whose copy is too old shows the way to the download page instead. */
export function sumsOfOurs(proof: string, name: string, { root = TEST?.root ?? ROOT, maker = MAKER }: { root?: unknown; maker?: string } = {}): string[] {
  const bundle = bundleFromJSON(JSON.parse(proof));
  const { identity } = new Verifier(toTrustMaterial(TrustedRoot.fromJSON(root))).verify(toSignedEntity(bundle));
  // The library would take these for patterns.
  if (identity?.subjectAlternativeName !== maker || identity.extensions?.issuer !== ISSUER) throw new Error(`It was made by ${identity?.subjectAlternativeName}`);
  const { content } = bundle;
  if (content.$case !== 'dsseEnvelope' || content.dsseEnvelope.payloadType !== 'application/vnd.in-toto+json') throw new Error('The proof is of another kind');
  const { predicateType, subject } = JSON.parse(content.dsseEnvelope.payload.toString('utf8')) as { predicateType: string; subject: { name?: string; digest?: { sha256?: string } }[] };
  if (predicateType !== 'https://slsa.dev/provenance/v1') throw new Error('The proof is of another kind');
  return subject.flatMap((one) => (one.name === name && /^[0-9a-f]{64}$/.test(one.digest?.sha256 ?? '') ? [one.digest!.sha256!] : []));
}
