#!/usr/bin/env node
// Writes the proof beside an installer: GitHub tells Sigstore which workflow runs, Sigstore signs that together with
// the name and the checksum of the file, and keeps a line about it in its public log. Then it looks at the proof the
// way an installed Creator does (src/ours.mjs), so an installer that nobody could update to is never published.
// Only for the job "publish" of release-creator.yml: elsewhere GitHub gives no such word.
//   node scripts/prove.mjs <NoaCG-Creator-…-Setup.exe>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleToJSON } from '@sigstore/bundle';
import { CIContextProvider, DEFAULT_FULCIO_URL, DEFAULT_REKOR_URL, DSSEBundleBuilder, FulcioSigner, RekorWitness } from '@sigstore/sign';
import { PROOF } from '../src/newer.mjs';
import { mustBeOurs, sumOf } from '../src/ours.mjs';

/** The proof for these files, as text.
 *  @param {{ name: string, sha256: string }[]} files
 *  @param {object} [with_] a test gives its own Sigstore and its own word about who asks */
export async function prove(files, { authority = DEFAULT_FULCIO_URL, log = DEFAULT_REKOR_URL, identity = new CIContextProvider(), predicateType = 'https://slsa.dev/provenance/v1', env = process.env } = {}) {
  const { GITHUB_SERVER_URL: host, GITHUB_REPOSITORY: repository, GITHUB_WORKFLOW_REF: workflow, GITHUB_REF: ref, GITHUB_SHA: gitCommit, GITHUB_RUN_ID: run, GITHUB_RUN_ATTEMPT: attempt } = env;
  const at = `${host}/${repository}`;
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    subject: files.map(({ name, sha256 }) => ({ name, digest: { sha256 } })),
    predicateType,
    predicate: {
      buildDefinition: { buildType: 'https://actions.github.io/buildtypes/workflow/v1', externalParameters: { workflow: { ref, repository: at, path: workflow?.split('@')[0].replace(`${repository}/`, '') } }, resolvedDependencies: [{ uri: `git+${at}@${ref}`, digest: { gitCommit } }] },
      runDetails: { builder: { id: `${host}/${workflow}` }, metadata: { invocationId: `${at}/actions/runs/${run}/attempts/${attempt}` } },
    },
  };
  const builder = new DSSEBundleBuilder({ signer: new FulcioSigner({ fulcioBaseURL: authority, identityProvider: identity }), witnesses: [new RekorWitness({ rekorBaseURL: log, entryType: 'dsse' })] });
  return JSON.stringify(bundleToJSON(await builder.create({ type: 'application/vnd.in-toto+json', data: Buffer.from(JSON.stringify(statement)) })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const setup = process.argv[2];
  const file = { name: path.basename(setup), sha256: await sumOf(setup) };
  const proof = await prove([file]);
  mustBeOurs(proof, file);
  fs.writeFileSync(setup + PROOF, proof);
  console.log(`${file.name} is proven.`);
}
