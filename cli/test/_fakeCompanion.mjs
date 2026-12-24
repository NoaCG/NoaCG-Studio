// A Bitfocus Companion for tests, as real 5.1.5 answers: its variables, its press, and (when
// `subscriptions` is on) the button pictures of its Satellite port. `pages` is
// { 1: { name, buttons: { '0/0': { text?, status? } } } }; change it to change what is there.

import { createServer } from 'node:http';
import { createServer as createTcp } from 'node:net';

export async function startFakeCompanion({ pages = {}, subscriptions = true, api = '1.14.0', formats = 'rgb,png,webp' } = {}) {
  const fake = { pages, pressed: [], reads: 0, onPress: null, onRead: null, subscriptions, api, formats };
  /** Companion's own answer to a read, for an `onRead` that only delays it. */
  fake.answer = (req, res) => {
    const name = /^\/api\/variable\/internal\/(\w+)\/value$/.exec(req.url)?.[1] ?? '';
    const button = /^b_(step|text|status)_(\d+)_(\d+)_(\d+)$/.exec(name);
    const pageName = /^page_number_(\d+)_name$/.exec(name);
    const at = button && fake.pages[button[2]]?.buttons?.[`${button[3]}/${button[4]}`];
    const value = pageName ? fake.pages[pageName[1]]?.name : at && { step: '1', text: at.text, status: at.status ?? 'good' }[button[1]];
    if (value === undefined || value === null) res.writeHead(404).end('Not found');
    else res.writeHead(200).end(value);
  };
  const http = createServer((req, res) => {
    const press = /^\/api\/location\/(\d+)\/(\d+)\/(\d+)\/press$/.exec(req.url);
    if (req.method === 'POST' && press) {
      const [page, row, column] = press.slice(1);
      if (!fake.pages[page]?.buttons?.[`${row}/${column}`]) return res.writeHead(204).end();
      fake.pressed.push(`${page}/${row}/${column}`);
      if (fake.onPress) return fake.onPress(req, res);
      return res.writeHead(200).end('ok');
    }
    fake.reads += 1;
    if (fake.onRead) return fake.onRead(req, res);
    fake.answer(req, res);
  });
  const satellite = createTcp((socket) => {
    socket.on('error', () => undefined);
    socket.write(`BEGIN CompanionVersion="5.1.5" ApiVersion="${fake.api}" \n`);
    socket.write(`CAPS SUBSCRIPTIONS=${fake.subscriptions ? 1 : 0} NONSQUARE=1${fake.formats ? ` BITMAP_FORMATS="${fake.formats}"` : ''} \nPING 1\n`);
    let buffer = '';
    socket.on('data', (d) => {
      buffer += d;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        const id = /^ADD-SUB SUBID="(\w+)"/.exec(line)?.[1];
        if (!id) continue;
        const image = line.includes('BITMAP_FORMAT="png"') ? 'data:image/png;base64,AAAA' : Buffer.alloc(72 * 72 * 3, 7).toString('base64');
        socket.write(`ADD-SUB OK SUBID="${id}" \nSUB-STATE SUBID="${id}" PRESSED=0 TYPE="BUTTON" BITMAP="${image}" \n`);
      }
    });
  });
  await Promise.all([http, satellite].map((s) => new Promise((r) => s.listen(0, '127.0.0.1', r))));
  fake.address = `127.0.0.1:${http.address().port}`;
  fake.satellitePort = satellite.address().port;
  fake.close = () => {
    http.closeAllConnections();
    http.close();
    satellite.close();
  };
  return fake;
}
