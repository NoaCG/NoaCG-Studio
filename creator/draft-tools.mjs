// Fixed-function stdio MCP. The model addresses three named source slots, never
// a filesystem path. The CLI's Studio browser context keeps drafts off the network
// and never authenticates to a production. No third-party code executes in Node.
import { readFile, writeFile, mkdir, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkExport } from './verify-export.mjs';
import {
  BridgeClient,
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Server,
  StdioServerTransport,
  closeBrowser,
  withTimeout,
  unzipTo,
  zipDirectory,
  packageEntries,
  shootValidateFrames,
  viewingFrame,
  shootEvents,
  TERMINAL_ARGS,
  ografBench,
} from './dist/draft-cli.mjs';

const text = (value) => ({ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) });
const picture = async (image) => ({
  type: 'image',
  mimeType: 'image/jpeg',
  data: Buffer.from(await viewingFrame(image)).toString('base64'),
});
const tool = (name, description, properties = {}, required = []) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required, additionalProperties: false },
});
const string = { type: 'string' };
const file = { type: 'string', enum: ['html', 'css', 'js'] };
const topics = [
  'contract',
  'control',
  'critique',
  'design-notes',
  'package',
  'validator',
  'recipes/timer',
  'match-board',
  'production-board',
];
const tools = [
  tool(
    'docs',
    'Read the shared NoaCG authoring references, especially contract section 5 for new state machines.',
    {
      topic: { type: 'string', enum: topics },
      offset: { type: 'integer', minimum: 0 },
    },
    ['topic'],
  ),
  tool(
    'catalog',
    'List available types, get fields and all designs with type, or look up a font by family.',
    { type: string, font: string },
  ),
  tool(
    'scaffold',
    'Start once. Choose a type and optional design, or fields (label, kind e.g. text/number/hidden, value) for a custom graphic. Edit its markup, CSS and JS freely afterwards.',
    {
      name: string,
      type: string,
      design: string,
      fields: { type: 'array', items: { type: 'object' } },
      values: { type: 'object' },
    },
    ['name'],
  ),
  tool(
    'source',
    'Read a draft source. Offset and length count characters. Use find to jump to a code fragment.',
    {
      file,
      offset: { type: 'integer' },
      length: { type: 'integer' },
      find: string,
    },
    ['file'],
  ),
  tool(
    'edit',
    'Write a complete source file, or set before to replace one exact occurrence with content. Preserve SPX metadata, editable fields, IDs and the runtime interpreter.',
    {
      file,
      before: string,
      content: string,
    },
    ['file', 'content'],
  ),
  tool(
    'check',
    'Validate this revision, inspect its controls and look at the off, on-air, stress, action and out frames. Review the pictures, fix errors and check again after any edit.',
  ),
  tool(
    'play',
    'Test the current revision. Events after Take, e.g. ["next","goalA","f1=3","out"]. Returns a picture. Use atMs to inspect motion after the last operation.',
    {
      events: { type: 'array', items: string },
      atMs: { type: 'integer', minimum: 0, maximum: 60000 },
    },
    ['events'],
  ),
];
const shot = (bridge, template, events, atMs, values = null) =>
  shootEvents(bridge, template, { events, atMs, state: 'onair', values, args: TERMINAL_ARGS });
async function readDraft(bridge, dir) {
  const pkg = await bridge.readPackage(await zipDirectory(dir), 'draft.zip');
  if (!pkg.imported)
    throw Error('Studio could not find the editable graphic. Check the HTML and SPX definition.');
  return (await bridge.normalize(pkg.imported.template)).template;
}

// Same check for MCP authoring and for a local package supplied by an outside agent.
export async function inspectDraft(bridge, dir, evidence, review) {
  const template = review?.template ?? (await readDraft(bridge, dir));
  const validation = await bridge.validate(template);
  const inspection = await bridge.inspect({ template });
  const report = { ok: false, validation: validation.text, inspection };
  const frames = [];
  const passed = validation.ok && validation.bench?.ok;
  // A safe graphic can fail the layout bench. Show those broken frames too,
  // but never export or checkpoint the failed revision.
  if (passed || (review && validation.gate.ok && validation.bench && !validation.benchSkipped)) {
    const walk = await shootValidateFrames(bridge, template, {
      maxStateFrames: 5,
      walkUntil: Date.now() + 25000,
    });
    frames.push(...walk.frames);
    for (const [i, values] of (review?.samples || []).entries()) {
      const sample = await shot(bridge, template, [], undefined, values);
      frames.push({ name: 'Dashboard record ' + (i + 1), image: sample.image });
    }
    report.unshot = walk.unshot;
    if (walk.failure) report.failure = walk.failure;
  }
  if (passed) {
    const out = await shot(bridge, template, ['out'], 2500);
    frames.push({ name: 'out', image: out.image });
    const bytes = await bridge.exportPackage(template);
    const { ograf } = await bridge.readPackage(bytes, 'export.zip');
    if (!ograf) throw Error('Export is missing its OGraf manifest.');
    const playback = await ografBench(bridge, ograf, await packageEntries(bytes), { screenshot: true });
    report.ograf = { steps: playback.steps, errors: [...ograf.errors, ...playback.errors] };
    if (playback.screenshot) frames.push({ name: 'OGraf', image: playback.screenshot });
    try {
      await checkExport(bytes);
      report.lifecycle = { clearBeforePlay: true, visibleAfterPlay: true, clearAfterStop: true };
    } catch (error) {
      report.failure = error.message;
    }
    report.ok = !report.failure && !report.ograf.errors.length && !!playback.screenshot;
    if (evidence) await writeFile(path.join(evidence, 'export.zip'), bytes, { flag: 'wx' });
  }
  if (evidence) {
    await writeFile(path.join(evidence, 'report.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
    await writeFile(path.join(evidence, 'template.json'), JSON.stringify(template), { flag: 'wx' });
    for (const [i, f] of frames.entries()) {
      await writeFile(path.join(evidence, i + '-' + f.name.replace(/[^\w-]/g, '_') + '.png'), f.image, {
        flag: 'wx',
      });
    }
  }
  return { template, report, frames };
}

export async function draftServer(dir) {
  const root = path.join(dir, 'graphic');
  const input = JSON.parse(await readFile(path.join(dir, 'input.json'), 'utf8'));
  const server = new Server({ name: 'noacg', version: '1.0.0' }, { capabilities: { tools: {} } });
  const stage = (name) => writeFile(path.join(dir, 'stage'), name);
  const checked = path.join(dir, 'checked.json');
  const invalidate = async () => {
    // A subsequent edit invalidates the current verdict, but the previous
    // complete, checked source remains recoverable for this turn only.
    try {
      await rename(checked, path.join(dir, 'previous.json'));
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
    }
    await stage('edit');
  };
  let files,
    client,
    inspected = false;
  const reviewing = !!input.reviewSamples;
  // Evaluate the exact original object with the candidate CSS. Re-importing a
  // package here could rewrite its HTML, assets or defaults during a layout fix.
  const reviewTemplate = async () => ({
    ...input.template,
    css: await readFile(path.join(root, files.css), 'utf8'),
  });
  async function seed(template, bridge) {
    const paths = await unzipTo(await bridge.exportPackage(template), root);
    const html = paths.find((p) => p.endsWith('.html') && p !== 'controlpanel.html');
    if (!html || !paths.includes('css/template.css') || !paths.includes('js/template.js'))
      throw Error('The graphic needs editable NoaCG sources.');
    files = { html, css: 'css/template.css', js: 'js/template.js' };
    if (reviewing) await writeFile(path.join(root, files.css), template.css || '');
  }
  async function call(name, args) {
    if (name === 'docs') {
      if (!topics.includes(args.topic)) throw Error('Unknown reference.');
      const content = await readFile(
        new URL('./dist/skill/noacg-graphic/references/' + args.topic + '.md', import.meta.url),
        'utf8',
      );
      const start = Math.max(0, Number(args.offset) || 0);
      return [
        text(
          content.slice(start, start + 18000) +
            (content.length > start + 18000 ? '\nContinue at offset ' + (start + 18000) : ''),
        ),
      ];
    }
    if (name === 'reference_image' && input.reference) {
      const [header, data] = input.reference.split(',');
      const mimeType = header.slice(5, -7);
      const blocks = [{ type: 'image', mimeType, data }];
      if (args.copyToDraft === true) {
        if (!files) throw Error('Open the source or scaffold the graphic before copying a logo.');
        const asset =
          'images/creator-reference.' +
          { 'image/png': 'png', 'image/webp': 'webp', 'image/jpeg': 'jpg' }[mimeType];
        await invalidate();
        await mkdir(path.join(root, 'images'), { recursive: true });
        await writeFile(path.join(root, asset), Buffer.from(data, 'base64'), { flag: 'wx' });
        blocks.push(text('Use the unmodified asset at ' + asset));
      }
      return blocks;
    }
    if (!client) {
      await stage('start');
      client = await BridgeClient.connect({ timeoutMs: 10000 });
    }
    if (name === 'catalog') {
      if (args.font)
        return [
          text(
            (await client.fonts())
              .filter((f) => f.family.toLowerCase().includes(args.font.toLowerCase()))
              .slice(0, 4),
          ),
        ];
      const types = await client.types();
      return [text(args.type ? types.filter((t) => t.id === args.type) : types.map((t) => t.id))];
    }
    if (input.template && !files) await seed(input.template, client);
    if (name === 'scaffold') {
      if (files) throw Error('This draft already has a graphic. Edit its sources.');
      if (!args.type && (!Array.isArray(args.fields) || !args.fields.length || args.fields.length > 100))
        throw Error('Provide either type or 1 to 100 fields.');
      const { name: title, type, design, fields, values } = args;
      const { template, notes } = await client.scaffold(
        type ? { name: title, type, design, values } : { name: title, fields },
      );
      await invalidate();
      await seed(template, client);
      return [text({ notes, files })];
    }
    if (!files) throw Error('Call scaffold to start a new graphic.');
    if (name === 'source' || name === 'edit') {
      if (typeof args.file !== 'string' || !Object.hasOwn(files, args.file))
        throw Error('Choose html, css, or js.');
      if (reviewing && name === 'edit') {
        if (args.file !== 'css') throw Error('Visual review can only edit CSS.');
        if (!inspected) throw Error('Run check to inspect the original frames before editing.');
      }
      const target = path.join(root, files[args.file]);
      const old = await readFile(target, 'utf8');
      if (name === 'source') {
        const start = args.find ? old.indexOf(args.find) : Math.max(0, Number(args.offset) || 0);
        if (start < 0) throw Error('Fragment not found.');
        const part = old.slice(start, start + Math.max(1, Math.min(24000, Number(args.length) || 16000)));
        return [
          text('Characters ' + start + ' to ' + (start + part.length) + ' of ' + old.length + '\n' + part),
        ];
      }
      if (typeof args.content !== 'string') throw Error('Expected source text.');
      let next = args.content;
      if (args.before !== undefined) {
        if (
          typeof args.before !== 'string' ||
          !args.before ||
          !old.includes(args.before) ||
          old.indexOf(args.before) !== old.lastIndexOf(args.before)
        )
          throw Error('The requested text must match exactly once. Read source again.');
        next = old.replace(args.before, () => args.content);
      }
      if (Buffer.byteLength(next) > 2_000_000) throw Error('A source must stay under 2 MB.');
      await invalidate();
      await writeFile(target, next);
      return [text('Updated ' + args.file + '. Run check after the last edit.')];
    }
    if (name === 'check') {
      await invalidate();
      await stage('check');
      const { template, report, frames } = await inspectDraft(
        client,
        root,
        undefined,
        reviewing ? { template: await reviewTemplate(), samples: input.reviewSamples } : undefined,
      );
      inspected = true;
      const content = [text(report)];
      for (const f of frames) content.push(text(f.state || f.name), await picture(f.image));
      if (report.ok && !expired) {
        const pending = path.join(dir, 'checking.json');
        await writeFile(pending, JSON.stringify(template));
        if (expired) throw Error('This inspection expired.');
        await rename(pending, checked);
        await stage('ready');
      }
      return content;
    }
    if (name === 'play') {
      if (
        !Array.isArray(args.events) ||
        args.events.length > 32 ||
        !args.events.every((e) => typeof e === 'string') ||
        (args.atMs !== undefined && (!Number.isInteger(args.atMs) || args.atMs < 0 || args.atMs > 60000))
      )
        throw Error('Use up to 32 events and 0 through 60,000 milliseconds.');
      await stage('play');
      const t = reviewing ? await reviewTemplate() : await readDraft(client, root);
      const gate = await client.validate(t, { bench: false });
      if (!gate.gate.ok) throw Error(gate.text);
      const result = await shot(client, t, args.events, args.atMs);
      return [text({ ran: result.ran, atMs: result.atMs }), await picture(result.image)];
    }
    throw Error('Unknown draft tool.');
  }
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: input.reference
      ? [
          ...tools,
          tool(
            'reference_image',
            'View the producer’s attached image. After starting the package, set copyToDraft to include an exact logo in images/.',
            { copyToDraft: { type: 'boolean' } },
          ),
        ]
      : tools,
  }));
  // A concurrent edit must never leave a successful check for another revision.
  let queue = Promise.resolve(),
    expired = false;
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const run = queue.then(async () => {
      try {
        if (expired) throw Error('This inspection expired. Stop and start a fresh draft.');
        const content = await withTimeout(
          call(params.name, params.arguments || {}),
          95000,
          'Studio inspection',
          async () => {
            expired = true;
            await closeBrowser();
            await rm(checked, { force: true });
          },
        );
        return { content };
      } catch (err) {
        return { isError: true, content: [text((err.message || 'Draft tool failed.').slice(0, 4000))] };
      }
    });
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  });
  server.onclose = () => void closeBrowser();
  return server;
}

export async function runTools([mode, dir, origin, evidence]) {
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin))
    throw Error('Start Creator on local loopback first.');
  process.env.NOACG_URL = origin;
  if (mode === '--stdio') {
    const server = await draftServer(dir);
    process.stdin.once('end', () => void server.close());
    return server.connect(
      new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 3_000_000 }),
    );
  }
  if (mode !== '--check' || !evidence)
    throw Error('Usage: node creator/draft-tools.mjs --check package local-origin evidence-folder');
  await mkdir(evidence, { recursive: true });
  if ((await readdir(evidence)).length) throw Error('Choose a new folder for the inspection results.');
  try {
    const bridge = await BridgeClient.connect();
    const { report } = await withTimeout(
      inspectDraft(bridge, dir, evidence),
      95000,
      'Studio inspection',
      closeBrowser,
    );
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await closeBrowser();
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  await runTools(process.argv.slice(2));
