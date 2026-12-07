// The /bridge page entry (bridge.html) - vanilla TS, no React, the /ograf pattern.
//
// It installs the bridge API on `window.noacgBridge` and says so in the page. A headless driver
// (the `noacg` CLI / MCP server, docs/AGENT_CLI.md) waits for `window.__noacgBridgeReady`, calls
// `hello()` to check the protocol version, then drives the functions through `page.evaluate`.
// The page is `noindex` and out of the sitemap: it is a tool surface, not a destination.
// Ready means callable: the type registry loads after it (bridgeApi.ts loadTypeRegistry).

import { bridgeApi, BRIDGE_V, loadTypeRegistry, type BridgeApi } from './bridgeApi';
import { installE2eModules } from '../app/e2eModules';
// The faces the studio lays text out in, so an SVG scaffold measures its layers in the same type
// as the mapping step and fills the same boxes (#3023, components/wizard/import/svgDefault.ts).
import '../styles/bundled-faces.css';

// Browser specs reach this page's modules through window.__noacgImport (src/app/e2eModules.ts).
installE2eModules();

declare global {
  interface Window {
    noacgBridge?: BridgeApi;
    __noacgBridgeReady?: boolean;
  }
}

window.noacgBridge = bridgeApi;
window.__noacgBridgeReady = true;

const status = document.getElementById('status');
if (status) status.textContent = `Bridge v${BRIDGE_V} ready.`;
// A failure here is reported by the call that needs the registry, not by the page.
loadTypeRegistry().catch(() => {});
