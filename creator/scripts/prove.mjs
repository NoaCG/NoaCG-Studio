#!/usr/bin/env node
// Writes a proof beside each file of a release: GitHub tells Sigstore which workflow runs, Sigstore signs that together with
// the name and the checksum of the file, and keeps a line about it in its public log. Then it looks at the proof the
// way an installed Creator does (src/ours.mjs), so an installer that nobody could update to is never published.
// Only for the job "publish" of release-creator.yml and "prove" of release-bridge.yml: elsewhere GitHub gives no such word.
//   node scripts/prove.mjs <NoaCG-Creator-…-Setup.exe> <NoaCG-Creator-…-mac-arm64.zip>
//   node scripts/prove.mjs --workflow=release-bridge.yml <NoaCG-Bridge-….exe>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleToJSON } from '@sigstore/bundle';
import { CIContextProvider, DEFAULT_FULCIO_URL, DEFAULT_REKOR_URL, DSSEBundleBuilder, FulcioSigner, RekorWitness } from '@sigstore/sign';
import { PROOF } from '../src/newer.mjs';
import { MAKER, mustBeOurs, sumOf } from '../src/ours.mjs';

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

/** Proves each file by itself, and writes nothing unless all of them are proven.
 *  @param {string[]} files where they are
 *  @param {object} [options] a test gives its own way to prove, and its own keys */
export async function proveAll(files, { proves = prove, keys } = {}) {
  if (!files.length) throw new Error('Name the files to prove.');
  const all = [];
  for (const at of files) {
    const file = { name: path.basename(at), sha256: await sumOf(at) };
    const proof = await proves([file]);
    mustBeOurs(proof, file, keys);
    all.push([at + PROOF, proof]);
  }
  for (const [at, proof] of all) fs.writeFileSync(at, proof);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = process.argv.slice(2).filter((one) => !one.startsWith('--workflow='));
  const workflow = process.argv.slice(2).find((one) => one.startsWith('--workflow='))?.slice(11);
  await proveAll(files, workflow && { keys: { maker: MAKER.replace('release-creator.yml', workflow) } });
  console.log(`Proven: ${files.map((at) => path.basename(at)).join(', ')}`);
}
