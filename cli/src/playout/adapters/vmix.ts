// The vMix adapter as the Bridge runs it: ./vmixLogic.ts over vMix's TCP API, with the media folder and the kept
// inputs of this computer.

import { readClipLength } from '../vmixClipLength.js';
import { createVmixMedia } from '../vmixMedia.js';
import { newVmixBrowser, vmixOutputAddress, vmixOutputId, vmixOutputStore, vmixRedirectRequest } from '../vmixOutputs.js';
import type { VmixOutputStore } from '../vmixState.js';
import { parseVmixXml, VmixConnection } from '../vmixTcp.js';
import { vmixAdapterOver, type VmixAdapter, type VmixParts } from './vmixLogic.js';

export * from './vmixLogic.js';

export function createVmixAdapter({ greetingMs, replyMs, outputs, media, mediaFile, clipLength, ...rest }:
  Partial<Pick<VmixParts, 'media' | 'clipLength' | 'port' | 'timeoutMs' | 'ownershipProblem' | 'clock' | 'log'>> &
  { greetingMs?: number; replyMs?: number; outputs?: VmixOutputStore; mediaFile?: string } = {}): VmixAdapter {
  return vmixAdapterOver({
    ...rest,
    line: (port) => new VmixConnection(port, { greetingMs, replyMs }),
    readXml: parseVmixXml,
    media: media ?? createVmixMedia({ file: mediaFile, ownershipProblem: rest.ownershipProblem }),
    output: { address: vmixOutputAddress, id: vmixOutputId, newBrowser: newVmixBrowser, redirectRequest: vmixRedirectRequest, store: outputs ?? vmixOutputStore() },
    clipLength: clipLength ?? readClipLength,
  });
}
