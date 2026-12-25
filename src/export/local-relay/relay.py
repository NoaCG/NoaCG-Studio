#!/usr/bin/env python3
# NoaCG local relay v1 (macOS / Linux) -- double-click "start-controller.command" (macOS) or
# run ./start-controller.sh instead of running this directly. Serves this package's files
# over http://localhost:<port>/ and relays control commands between the control panel and the
# graphics through a tiny ordered log, so a panel in your browser can drive a graphic loaded
# in OBS/vMix (separate browser engines that a BroadcastChannel can never cross).
# Python 3 standard library only.
#
# Protocol v1 (shared with relay.ps1 -- keep them in agreement):
#   GET  /relay/ping           -> {"ok":true,"v":1,"head":N,"log":L,"folder":"<which package folder>"}
#   GET  /relay/head           -> {"head":N,"log":L}
#   GET  /relay/log?after=N    -> {"rows":[{"id","at","graphic","stream","msg"}...],"head":N,"log":L} (max 500)
#   POST /relay/send           -> body {"graphic","msg","stream"?} or {"items":[...]} -> {"head":N}
#   anything else              -> a file from this folder (the package is the web root)
# "at" is when the row was sent, in milliseconds. L tells one log from another: the "at" of its
# first row, 0 while it is empty.
# Rows persist to relay-log.jsonl beside this script, so a relay restart keeps the history. A relay
# that was off for NEW_SHOW_HOURS or longer starts a new show: the old log is moved aside to
# relay-log.previous.jsonl and the graphics start clean. The log file's modified time says when a
# relay last ran: a running relay renews it at least every minute.
# relay-port.txt holds the port, so a second start opens the relay that is already running.
# Only this computer is answered, and only this package's own pages may send: see Handler.allowed.

import hashlib
import http.client
import json
import os
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
LOG_FILE = os.path.join(ROOT, 'relay-log.jsonl')
PORT_FILE = os.path.join(ROOT, 'relay-port.txt')
USUAL_PORT = 8787
# Tells this folder's relay from another package's, without giving pages the path.
FOLDER = hashlib.sha256(os.path.realpath(ROOT).encode('utf-8', 'surrogateescape')).hexdigest()[:16]
PREVIOUS_FILE = os.path.join(ROOT, 'relay-log.previous.jsonl')
NEW_SHOW_HOURS = 2

ROWS = []
HEAD = 0
# Whether the ids only ever rise, which lets a read find its first row without scanning them all.
# A log two relays wrote to at once may not.
ORDERED = True
LOCK = threading.Lock()

NEW_SHOW = False

TYPES = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8', '.md': 'text/plain; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
    '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf',
    '.webm': 'video/webm', '.mp4': 'video/mp4', '.txt': 'text/plain; charset=utf-8', '.csv': 'text/csv',
}

# The operator page: the production CONTROLLER when the package has one, else the
# aggregated show panel, else the single graphic's panel.
if os.path.exists(os.path.join(ROOT, 'controller.html')):
    PANEL = 'controller.html'
elif os.path.exists(os.path.join(ROOT, 'show_controlpanel.html')):
    PANEL = 'show_controlpanel.html'
else:
    PANEL = 'controlpanel.html'


def load_log():
    """Runs once the port is this relay's: a relay still running here keeps its log, even one whose
    file looks old because the computer slept."""
    global HEAD, ORDERED, NEW_SHOW
    try:
        if os.path.getsize(LOG_FILE) and time.time() - os.path.getmtime(LOG_FILE) >= NEW_SHOW_HOURS * 3600:
            os.replace(LOG_FILE, PREVIOUS_FILE)
            NEW_SHOW = True
            os.utime(PREVIOUS_FILE)  # so it carries on as it was if someone puts it back
    except OSError:
        pass  # no log yet, or it cannot be moved: carry on with what is there
    if not os.path.exists(LOG_FILE):
        return
    with open(LOG_FILE, 'r', encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                row = json.loads(line)
                ROWS.append(row)
                row_id = int(row.get('id', 0))
                ORDERED = ORDERED and row_id > HEAD
                HEAD = max(HEAD, row_id)
            except ValueError:
                pass


def log_id():
    return (ROWS[0].get('at') or 0) if ROWS else 0


def keep_log_fresh():
    while True:
        try:
            os.utime(LOG_FILE)
        except OSError:
            pass  # nothing sent yet, or the file is held: the next round tries again
        time.sleep(5)  # short, as this stops counting while the computer sleeps


def append_row(item):
    global HEAD
    with LOCK:
        HEAD += 1
        row = {
            'id': HEAD,
            'at': int(time.time() * 1000),
            'graphic': str(item.get('graphic', '')),
            'stream': str(item.get('stream') or 'program'),
            'msg': item.get('msg'),
        }
        ROWS.append(row)
        with open(LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(json.dumps(row, separators=(',', ':')) + '\n')
        return row


def rows_after(after):
    """The rows after an id, at most 500. Every open graphic asks ten times a second, so this
    must not scan the whole log, which is never trimmed."""
    if after >= HEAD:
        return []
    if not ORDERED:
        return [r for r in ROWS if r['id'] > after][:500]
    low, high = 0, len(ROWS)
    while low < high:
        mid = (low + high) // 2
        if ROWS[mid]['id'] > after:
            high = mid
        else:
            low = mid + 1
    return ROWS[low:low + 500]


class Handler(BaseHTTPRequestHandler):
    # Each page keeps its connection instead of opening one per read. Nagle is off because an answer
    # over the write buffer goes out in two parts, and the second would wait about 40 ms for the
    # other side to acknowledge the first.
    protocol_version = 'HTTP/1.1'
    wbufsize = -1
    disable_nagle_algorithm = True

    def log_message(self, *args):  # keep the terminal readable for operators
        pass

    def send_json(self, obj, status=200):
        body = json.dumps(obj, separators=(',', ':')).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        """This relay is for one computer: the socket is on its loopback address, and the request
        must name it. Only this package's own pages may press; a program that is not a browser
        sends no Origin and is let through."""
        host = self.headers.get('Host') or ''
        if host.rsplit(':', 1)[0].lower() not in ('localhost', '127.0.0.1'):
            return False
        origin = self.headers.get('Origin')
        return self.command != 'POST' or not origin or origin.lower() == 'http://' + host.lower()

    def refuse(self):
        return self.send_json({'error': 'only for this computer'}, 403)

    def do_GET(self):
        if not self.allowed():
            return self.refuse()
        url = urlparse(self.path)
        if url.path == '/relay/ping':
            return self.send_json({'ok': True, 'v': 1, 'head': HEAD, 'log': log_id(), 'folder': FOLDER})
        if url.path == '/relay/head':
            return self.send_json({'head': HEAD, 'log': log_id()})
        if url.path == '/relay/log':
            after = 0
            q = parse_qs(url.query).get('after')
            if q:
                try:
                    after = int(q[0])
                except ValueError:
                    after = 0
            with LOCK:
                out, head, log = rows_after(after), HEAD, log_id()
            return self.send_json({'rows': out, 'head': head, 'log': log})
        # Static: this folder is the web root. Resolve inside it only (no .. escapes).
        rel = url.path.lstrip('/') or PANEL
        full = os.path.realpath(os.path.join(ROOT, rel))
        if not full.startswith(os.path.join(os.path.realpath(ROOT), '')) or not os.path.isfile(full):
            return self.send_json({'error': 'not found'}, 404)
        ext = os.path.splitext(full)[1].lower()
        with open(full, 'rb') as f:
            body = f.read()
        self.send_response(200)
        self.send_header('Content-Type', TYPES.get(ext, 'application/octet-stream'))
        # An operator page belongs to nobody else's page.
        if full.lower().endswith(('controller.html', 'controlpanel.html')):
            self.send_header('X-Frame-Options', 'SAMEORIGIN')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        url = urlparse(self.path)
        # Read even when it is refused: left behind, it would be taken for the next request.
        body = self.rfile.read(int(self.headers.get('Content-Length') or 0))
        if not self.allowed():
            return self.refuse()
        if url.path != '/relay/send':
            return self.send_json({'error': 'not found'}, 404)
        try:
            parsed = json.loads(body.decode('utf-8'))
        except ValueError:
            return self.send_json({'error': 'bad json'}, 400)
        items = parsed.get('items') if isinstance(parsed, dict) and 'items' in parsed else [parsed]
        for item in items:
            if isinstance(item, dict):
                append_row(item)
        return self.send_json({'head': HEAD})


FALLBACK = '  (OBS scene fallback, see GETTING-ON-AIR.md)'


def sources():
    """What the window lists for each graphic: its address part, from the package's manifest."""
    try:
        with open(os.path.join(ROOT, 'payload.json'), 'r', encoding='utf-8') as f:
            return [g['source'] + (FALLBACK if g.get('fallback') else '') for g in json.load(f)['graphics']]
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return []


def is_this_package(port):
    """Whether this same folder's relay already answers on the port."""
    connection = http.client.HTTPConnection('127.0.0.1', port, timeout=2)
    try:
        connection.request('GET', '/relay/ping', headers={'Host': 'localhost:%d' % port})
        response = connection.getresponse()
        # A relay's answer is short and says so; another program's may never end.
        if int(response.getheader('Content-Length') or 0) not in range(1, 1000):
            return False
        return json.loads(response.read().decode('utf-8')).get('folder') == FOLDER
    except (OSError, ValueError, AttributeError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def last_port():
    try:
        with open(PORT_FILE, 'r', encoding='utf-8') as f:
            port = int(f.read())
            return port if 0 < port < 65536 else None
    except (OSError, ValueError):
        return None


def open_panel(port):
    if os.path.exists(os.path.join(ROOT, PANEL)):
        webbrowser.open('http://localhost:%d/%s' % (port, PANEL))


def already_running(port):
    # A second relay would have its own controller, which reaches none of the sources in OBS or
    # vMix: they listen to the first one.
    print('The controller is already running at http://localhost:%d/' % port)
    print('It is open in your browser again. You can close this window; keep the first one open.')
    sys.stdout.flush()
    open_panel(port)


def main():
    first = int(sys.argv[1]) if len(sys.argv) > 1 else USUAL_PORT
    last = last_port()
    if last and is_this_package(last):
        return already_running(last)
    server = None
    for port in range(first, first + 40):
        try:
            server = ThreadingHTTPServer(('localhost', port), Handler)
            break
        except OSError:
            if is_this_package(port):
                return already_running(port)
    if server is None:
        print('No free port between %d and %d.' % (first, first + 39))
        sys.exit(1)
    try:
        with open(PORT_FILE, 'w', encoding='utf-8') as f:
            f.write(str(port))
    except OSError:
        pass
    load_log()
    print('NoaCG local relay v1 -- http://localhost:%d/' % port)
    print('Keep this window open. Ctrl+C stops it.')
    others = ' or '.join(str(p) for p in sorted({first, last or first} - {port}))
    if others:
        print('')
        print('NOTE: this controller is on port %d, not %s.' % (port, others))
        print('Sources saved in OBS or vMix with %s show nothing. Change them to the addresses below.' % others)
        print('')
    print('Load the graphics in OBS or vMix at exactly these addresses:')
    for source in sources():
        print('  http://localhost:%d/%s' % (port, source))
    if NEW_SHOW:
        print('New show. The last one is kept in relay-log.previous.jsonl. A picture still up from it stays until you take it off.')
    elif HEAD:
        print('Carrying on: what was on air comes back.')
    sys.stdout.flush()
    threading.Thread(target=keep_log_fresh, daemon=True).start()
    # Beside the serving, not before it: a slow browser start would leave a second start unanswered.
    threading.Thread(target=open_panel, args=(port,), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
