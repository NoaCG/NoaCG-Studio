// A certificate authority and a public log of this test's own, in the form of Sigstore's. What they sign counts only
// with their own keys, which a test puts in the place of the real ones. Nothing leaves the computer.
import { createHash, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';
import { HashAlgorithm, PublicKeyDetails, TrustedRoot } from '@sigstore/protobuf-specs';
import { fulcioHandler, initializeCA, initializeCTLog, initializeTLog } from '@sigstore/mock';
import { prove } from '../scripts/prove.mjs';

const nock = createRequire(import.meta.url)('nock');
const [CA, LOG] = ['http://ca.test', 'http://log.test'];
export const ISSUER = 'https://token.actions.githubusercontent.com';

export async function pretendSigstore() {
  const pair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const start = new Date(Date.now() - 60_000);
  const [ctlog, log] = [await initializeCTLog(pair()), await initializeTLog(LOG, pair())];
  const ca = await initializeCA(pair(), ctlog);
  const trusted = (publicKey, keyId, baseUrl) => ({ baseUrl, hashAlgorithm: HashAlgorithm.SHA2_256, logId: { keyId }, publicKey: { rawBytes: publicKey, keyDetails: PublicKeyDetails.PKIX_ECDSA_P256_SHA_256, validFor: { start } }, checkpointKeyId: undefined, operator: '' });
  const root = TrustedRoot.toJSON({
    mediaType: 'application/vnd.dev.sigstore.trustedroot+json;version=0.1',
    certificateAuthorities: [{ subject: { commonName: 'pretend', organization: 'pretend' }, uri: CA, certChain: { certificates: [{ rawBytes: Buffer.from(ca.rootCertificate) }] }, validFor: { start }, operator: '' }],
    ctlogs: [trusted(ctlog.publicKey, Buffer.from(ctlog.logID), CA)],
    tlogs: [trusted(log.publicKey, createHash('sha256').update(log.publicKey).digest(), LOG)],
    timestampAuthorities: [],
  });
  /** The real log keeps the hash and the signature of what it is given, not the whole. */
  const keep = { path: '/api/v1/log/entries', fn: async (body) => {
    const { apiVersion, kind, spec: { proposedContent: { envelope, verifiers } } } = JSON.parse(body);
    const { payload, signatures: [{ sig }] } = JSON.parse(envelope);
    const hash = (what) => ({ algorithm: 'sha256', value: createHash('sha256').update(what).digest('hex') });
    return { statusCode: 201, contentType: 'application/json', response: JSON.stringify(await log.log({ apiVersion, kind, spec: { envelopeHash: hash(envelope), payloadHash: hash(Buffer.from(payload, 'base64')), signatures: [{ signature: sig, verifier: verifiers[0] }] } })) };
  } };
  /** What GitHub would sign for these files. */
  const sign = async (maker, files, { issuer = ISSUER, predicateType } = {}) => {
    const answer = ({ fn }) => async (_uri, body) => { const { statusCode, response, contentType } = await fn(typeof body === 'string' ? body : JSON.stringify(body)); return [statusCode, response, { 'content-type': contentType ?? 'text/plain' }]; };
    for (const [at, handler] of [[CA, fulcioHandler(ca, {})], [LOG, keep]]) nock(at).post(handler.path).reply(answer(handler));
    const token = ['{"alg":"none"}', JSON.stringify({ sub: maker, iss: issuer })].map((one) => Buffer.from(one).toString('base64url')).join('.') + '.x';
    try { return await prove(files, { authority: CA, log: LOG, identity: { getToken: async () => token }, predicateType, env: {} }); } finally { nock.cleanAll(); nock.restore(); nock.activate(); }
  };
  return { root, sign };
}
