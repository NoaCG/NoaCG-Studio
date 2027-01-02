/**
 * Stage B of the architecture enforcement roadmap (docs/ARCHITECTURE.md §7): the dependency
 * ratchet. The `allowed` array below IS the §3 edge table - anything not matching an entry
 * fails `npm run build`. Adding a cross-domain edge therefore means editing BOTH the doc's §3
 * table and this file in the same PR. The entries marked "§6 debt" mirror the grandfathered
 * rows in docs/ARCHITECTURE.md §6 - delete the allowance together with its row when the debt
 * is paid.
 *
 * Scope is src/ only: api/, render-worker/ and player-host/ are separate programs with their
 * own tsconfigs; their sanctioned imports into src/render are outside this graph on purpose.
 */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        'The runtime module graph stays a DAG (docs/ARCHITECTURE.md §3) - break the cycle, do ' +
        'not extend it. Cycles containing an `import type` edge are tolerated: they are erased ' +
        'at compile time (the registry/type-hub patterns in export/, ai/ and templates/shared ' +
        'rely on this), so only cycles made entirely of value imports - the kind that can bite ' +
        'at module-init time - are banned.',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'creative-pilot-is-bench-only',
      severity: 'error',
      comment:
        'The Creative Mode pilot (src/ai/creative/, docs/CREATIVE_MODE_PLAN.md §10) is a ' +
        'BENCH RIG: its only callers are scripts/creative-pilot-bench.mjs and its e2e ' +
        'coverage, both outside this graph. No app module may import it - a production edge ' +
        'would put an unratified pipeline behind a user-facing button, and arm A would stop ' +
        'being the frozen control the whole comparison rests on (§8). When phase E promotes ' +
        'something out of the pilot, delete this rule together with the promotion.',
      // src/ai/spike/ is the OTHER bench rig and is exempted rather than excused: it is itself
      // unreachable from the app (the rule below), so letting it read the neutral skeleton
      // keeps two bench rigs sharing one de-anchored scaffold instead of growing a second
      // copy - it cannot put anything behind a user-facing button, which is what this rule
      // protects. Delete the exemption with the spike.
      from: { path: '^src/', pathNot: '^src/ai/(creative|spike)/' },
      to: { path: '^src/ai/creative/' },
    },
    {
      name: 'pro-phase0-spike-is-bench-only',
      severity: 'error',
      comment:
        'The NoaCG Pro Phase 0 spike (src/ai/spike/, docs/NOACG_PRO_PLAN.md §0.1) is a BENCH ' +
        'RIG: its only caller is scripts/pro-spike.mjs, outside this graph. No app module may ' +
        'import it. The plan is explicit that the wrapper either graduates into the later ' +
        'harness or is DELETED once the go/no-go verdict is recorded, and a production edge is ' +
        'how a deletable experiment stops being deletable. Phase 1 promotes deliberately, and ' +
        'deletes this rule in the same change.',
      from: { path: '^src/', pathNot: '^src/ai/spike/' },
      to: { path: '^src/ai/spike/' },
    },
    {
      name: 'wizard-import-through-its-index',
      severity: 'error',
      comment:
        'The Import-graphic capability (src/components/wizard/import/, ' +
        'docs/ARCHITECTURE.md §5) is reached through its own ' +
        'index.ts and nothing else. The point of the folder is that a change inside it stops ' +
        'touching files the other wizard capabilities share, and a deep import is how that ' +
        'stops being true: it makes an internal file part of another capability contract, so ' +
        'moving or splitting it becomes a cross-capability edit again. Two callers exist - ' +
        'the shell (CreationWizard.tsx) for the step components, and the draft (draft.ts, ' +
        'draft/core.ts) for the state and the build passes - and both take the index. Add an ' +
        'export to index.ts rather than an allowance here.',
      from: { path: '^src/', pathNot: '^src/components/wizard/import/' },
      to: {
        path: '^src/components/wizard/import/',
        // svgDefault.ts: the bridge's one door in (the bridge -> wizard/import rule below).
        pathNot: '^src/components/wizard/import/(index|svgDefault)\\.ts$',
      },
    },
    {
      name: 'wizard-template-only-from-the-walk',
      severity: 'error',
      comment:
        'The template and kit capability (src/components/wizard/template/, ' +
        'docs/ARCHITECTURE.md §5) is reached only by the walk that runs it: the shell ' +
        '(CreationWizard.tsx), its walk modules (shell/) and the steps that render it (steps/). ' +
        'It has no index.ts door because those callers are the whole list, and the folder is ' +
        'worth having only while a template change stays out of the other capabilities: an ' +
        'import from import/, ai/, draft/ or outside the wizard makes a kit file part of their ' +
        'contract. A new caller is a decision about the capability, not an allowance here.',
      from: {
        path: '^src/',
        pathNot: '^src/components/wizard/(CreationWizard\\.tsx$|shell/|steps/|template/)',
      },
      to: { path: '^src/components/wizard/template/' },
    },
  ],

  allowed: [
    // ---- generic allowances ---------------------------------------------------------------
    {
      comment: 'Everything may import the layer-0 kernel (model/, assets/) - §3 preamble',
      from: { path: '^src/' },
      to: { path: '^src/(model|assets)/' },
    },
    {
      comment: 'A domain may import itself freely',
      from: { path: '^src/([^/]+)/' },
      to: { path: '^src/$1/' },
    },
    {
      comment:
        'Everything may import entitlements/ - a layer-0 PURE contract that imports nothing ' +
        'in return (§2). It is the one answer to "what may this user do", shared by the ' +
        'browser and api/; a second copy of that answer is the bug it exists ' +
        'to prevent. Its own outgoing edges are absent from this table on purpose.',
      from: { path: '^src/' },
      to: { path: '^src/entitlements/' },
    },
    {
      comment:
        'Everything may import feedback/ - the second layer-0 PURE contract, same shape and ' +
        'same reasoning as entitlements/ (§2). It is the one vocabulary for a rating, a ' +
        'reason code and a triage state, and it has FOUR consumers that must agree: the ' +
        'browser form, the API validator, operator reporting and the CHECK constraints in ' +
        'migration 0028. Four copies of one enumeration is the bug it exists to prevent - ' +
        'the discard-reason list was already living in three places before it. It imports ' +
        'nothing in return.',
      from: { path: '^src/' },
      to: { path: '^src/feedback/' },
    },
    {
      comment:
        'Each page entry installs the door browser specs use to reach its modules ' +
        '(src/app/e2eModules.ts, which imports nothing).',
      from: { path: '^src/(output|join|ograf|bridge)/main\\.ts$' },
      to: { path: '^src/app/e2eModules\\.ts$' },
    },
    {
      comment: 'The entry files at the src root (App.tsx, main.tsx) wire the app, and reach styles/',
      from: { path: '^src/[^/]+$' },
      to: { path: '^src/' },
    },
    {
      comment:
        'Vite asset-suffix imports (?raw / ?url / ?inline) do not resolve under enhanced-resolve; the eslint layer and the build cover them',
      from: { path: '^src/' },
      to: { path: '[?](raw|url|inline)$', couldNotResolve: true },
    },

    // ---- the §3 edge table ----------------------------------------------------------------
    {
      comment: '§3: preview composition -> the pure animation migration shared with save/export, and the names of drawn colors shared with export',
      from: { path: '^src/preview/composeDocument\\.ts$' },
      to: { path: '^src/blocks/(animMigration|paints)\\.ts$' },
    },
    {
      comment: '§3: templates -> blocks (animData, animMachine, shared runtime)',
      from: { path: '^src/templates/' },
      to: { path: '^src/blocks/' },
    },
    {
      comment: '§3: blocks -> templates (preset data tables, shared/animRuntime, shared/textFit)',
      from: { path: '^src/blocks/' },
      to: { path: '^src/templates/' },
    },
    {
      comment: '§3: validation -> blocks, templates, preview',
      from: { path: '^src/validation/' },
      to: { path: '^src/(blocks|templates|preview)/' },
    },
    {
      comment: '§3: store -> blocks, validation',
      from: { path: '^src/store/' },
      to: { path: '^src/(blocks|validation)/' },
    },
    {
      comment: '§3: store -> templates (defaultTemplate only - the initial document is the first catalog variant)',
      from: { path: '^src/store/' },
      to: { path: '^src/templates/defaultTemplate\\.ts$' },
    },
    {
      comment: '§3: ai -> templates, blocks, validation, video',
      from: { path: '^src/ai/' },
      to: { path: '^src/(templates|blocks|validation|video)/' },
    },
    {
      comment: '§3: ai -> backend, getAccessToken only (proxy metering)',
      from: { path: '^src/ai/' },
      to: { path: '^src/backend/auth' },
    },
    {
      comment: '§3: video -> validation, render',
      from: { path: '^src/video/' },
      to: { path: '^src/(validation|render)/' },
    },
    {
      comment: '§3: render -> control, preview, showchat',
      from: { path: '^src/render/' },
      to: { path: '^src/(control|preview|showchat)/' },
    },
    {
      comment: '§3: render -> backend, getAccessToken only',
      from: { path: '^src/render/' },
      to: { path: '^src/backend/auth' },
    },
    {
      comment: '§3: export -> blocks, control (panel/receiver generators are the packaging seam)',
      from: { path: '^src/export/' },
      to: { path: '^src/(blocks|control)/' },
    },
    {
      comment:
        '§3: export -> validation, the production gate only. A production export is a door a ' +
        'library draft leaves through, and it is gated in the BUILDER (showExport.ts) so the ' +
        'promise "an invalid graphic cannot export" holds for every caller, not only the dialog ' +
        'that shows the verdict (docs/AGENT_SAVE.md).',
      from: { path: '^src/export/' },
      to: { path: '^src/validation/productionGate\\.ts$' },
    },
    {
      comment:
        '§3: export -> the live card\'s stylesheet, that one file only. The exported control page ' +
        'draws the production page\'s card and carries its look as text, not a copy of it (#4685).',
      from: { path: '^src/export/showExport\\.ts$' },
      to: { path: '^src/styles/live-card\\.css$' },
    },
    {
      comment: 'OGraf export -> shared deterministic virtual-clock runtime',
      from: { path: '^src/export/targets/ograf\\.ts$' },
      to: { path: '^src/render/runtimeScript\\.ts$' },
    },
    {
      comment: '§3: control -> blocks, backend',
      from: { path: '^src/control/' },
      to: { path: '^src/(blocks|backend)/' },
    },
    {
      comment:
        '§3: control -> validation, the production gate only. Publishing a production is the ' +
        'library->air boundary: publishControlShow refuses an invalid graphic before it pins ' +
        'anything to an output URL, whoever calls it (docs/AGENT_SAVE.md).',
      from: { path: '^src/control/' },
      to: { path: '^src/validation/productionGate\\.ts$' },
    },
    {
      comment:
        '§3: control -> audience, audienceBrand only. Publishing carries the production look ' +
        'into the audience plane (migration 0035 audience_state.brand) and the audience domain ' +
        'owns that shape - a copy of the mapping inside the publish path would be a second ' +
        'opinion about what a viewer page looks like, held by the module least likely to be ' +
        'edited when the join page changes.',
      from: { path: '^src/control/' },
      to: { path: '^src/audience/audienceBrand\\.ts$' },
    },
    {
      comment:
        '§3: audience -> backend. The Supabase provider is eleven slug-keyed RPCs through ' +
        'getSupabase(). It reaches no other domain, which is what keeps "nothing ' +
        'viewer-written airs without an operator" structural: there is nowhere for it to ' +
        'write a command.',
      from: { path: '^src/audience/' },
      to: { path: '^src/backend/' },
    },
    {
      comment:
        '§3: join -> audience, backend. The public join page (docs/INTERACTIVE_PLAYOUT_PLAN.md ' +
        'Phase 5) is its own MPA entry: it reads the capability off the URL, mounts ' +
        'audience/joinSurface over the Supabase provider, and feature-detects the backend. It ' +
        'reads no store, no components, no templates and no control module - a viewer page must ' +
        'not even be able to name the command log.',
      from: { path: '^src/join/' },
      to: { path: '^src/(audience|backend)/' },
    },
    {
      comment:
        '§3: the /ograf STARTERS page entry (docs/OGRAF.md). It builds real catalog templates ' +
        '(templates + the model types they carry), previews them through preview/composeDocument ' +
        '+ frameGraphic, and packages them through the OGraf export target - the point of the ' +
        'page is that its downloads ARE the exporter. It reads no store, no components, no ' +
        'backend: a static marketing surface with a build button.',
      from: { path: '^src/ograf/' },
      to: { path: '^src/(templates|model|preview|export)/' },
    },
    {
      comment:
        '§3: the /bridge page entry (docs/AGENT_CLI.md) - the platform\'s headless surface for the ' +
        '`noacg` CLI / MCP server. It composes the studio\'s OWN functions for a driver: the type ' +
        'registry + neutral scaffold (templates), the gate + bench + readiness + engine scan ' +
        '(validation), the preview document (preview), the ' +
        'dual package + OGraf reader (export), the pack wire entry (packs), and the operator-surface ' +
        'generator + OGraf contract adapter (control). It reads no store, no components, no backend: ' +
        'it holds no account and no key, and answers questions about bytes it is handed.',
      from: { path: '^src/bridge/' },
      to: { path: '^src/(templates|blocks|model|validation|preview|export|packs|control)/' },
    },
    {
      comment:
        '§3: bridge -> community, the pack checks only. An agent sharing a pack to Community packs ' +
        '(docs/AGENT_SAVE.md §8) is checked by the shelf\'s own pure checks, not a copy of them; ' +
        'the rest of community/ talks to the backend, which the bridge never reaches.',
      from: { path: '^src/bridge/' },
      to: { path: '^src/community/packChecks\\.ts$' },
    },
    {
      comment:
        '§3: bridge -> the studio SVG drop\'s defaults, svgDefault.ts only. `noacg scaffold --svg` ' +
        'builds what the studio\'s import builds by default by calling the import\'s own ' +
        'function rather than a copy of its rules; that file loads no React and no step.',
      from: { path: '^src/bridge/' },
      to: { path: '^src/components/wizard/import/svgDefault\\.ts$' },
    },
    {
      comment:
        '§3: the bridge entry -> the bundled faces, that one stylesheet only. The SVG scaffold ' +
        'measures an artwork\'s text in the faces the studio lays it out in, or --fill picks a ' +
        'different drawing than the studio\'s Fill them in (#3023).',
      from: { path: '^src/bridge/main\\.ts$' },
      to: { path: '^src/styles/bundled-faces\\.css$' },
    },
    {
      comment:
        '§3: community -> backend, validation, packs. A community pack IS a noacg-pack file ' +
        '(docs/work-specs/community-packs/spec.md D2), so the shelf builds and re-checks it through ' +
        'the one pack format rather than a second copy of it.',
      from: { path: '^src/community/' },
      to: { path: '^src/(backend|validation|packs)/' },
    },
    {
      comment:
        '§3: packs -> validation. A downloadable graphics pack goes through the ONE export ' +
        'gate before it installs - the importer refusing what export would refuse is the ' +
        'whole safety story of "install a file somebody handed you".',
      from: { path: '^src/packs/' },
      to: { path: '^src/validation/' },
    },
    {
      comment:
        '§3: packs -> templates (types/recipeTemplate only). A pack RECIPE entry names a catalog ' +
        'design instead of carrying code (docs/REMOTE_MCP_PLAN.md decision 5), and installPack ' +
        'builds it with the same function the bridge scaffold uses, so the two cannot drift.',
      from: { path: '^src/packs/' },
      to: { path: '^src/templates/types/recipeTemplate' },
    },
    {
      comment:
        '§3: packs -> control/sourceMapping only. A v3 pack carries collection recipes and live ' +
        'candidate selections (docs/work-specs/playout-election-package/spec.md, E7.2a), and the ' +
        'importer judges them with the one reader and the writer\'s own check, never a copy.',
      from: { path: '^src/packs/' },
      to: { path: '^src/control/sourceMapping\\.ts$' },
    },
    {
      comment: '§3: showchat -> backend, control',
      from: { path: '^src/showchat/' },
      to: { path: '^src/(backend|control)/' },
    },
    {
      comment:
        '§3: output -> control, preview, backend. The browser-output renderer ' +
        '(docs/CLOUD_PLAYOUT.md §3) is its own MPA entry: it resolves and follows the ' +
        'hosted-control log through control/hostedControl, composes each published graphic ' +
        'through preview/composeDocument, and feature-detects the backend. It reads no ' +
        'store, no components, no templates - the published payload is its whole world.',
      from: { path: '^src/output/' },
      to: { path: '^src/(control|preview|backend)/' },
    },
    {
      comment: '§3: components may import any lower domain (through its seam - review-time)',
      from: { path: '^src/components/' },
      to: { path: '^src/' },
    },

    // ---- §6 grandfathered debts (delete together with the doc row) ------------------------
    {
      comment: '§6 debt: model -> editor (prefs type-imports CommentVisibility)',
      from: { path: '^src/model/prefs\\.ts$' },
      to: { path: '^src/editor/commentVisibility' },
    },

    // ---- the row-1 shim (docs/ARCHITECTURE.md §6, model -> templates) - deleted together with the shim --
    {
      comment:
        'Domain row 1 shim: src/model/wizard.ts is a re-export of templates/contract.ts and ' +
        'templates/importedDesign/designTypes.ts for ONE landing, so the branches that are ' +
        'open while its importers are rewritten keep compiling. The next landing deletes the ' +
        'shim and this allowance with it; it permits no other model -> templates edge.',
      from: { path: '^src/model/wizard\\.ts$' },
      to: { path: '^src/templates/(contract|importedDesign/designTypes)\\.ts$' },
    },
  ],
  allowedSeverity: 'error',

  options: {
    doNotFollow: { path: 'node_modules' },
    includeOnly: '^src/',
    // The e2e build's module registry (scripts/e2e-module-registry.mjs) imports whatever the
    // browser specs reach, bench-only pilots included, and only the e2e build ever loads it. It is
    // test wiring outside the app's layering, the way e2e/ is.
    exclude: { path: '^src/e2eRegistry\\.ts$' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
