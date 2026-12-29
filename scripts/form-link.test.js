/**
 * FCCV-114 — the form opened from an order's own link, in a real browser. Zero dependencies:
 *
 *   node --test scripts/form-link.test.js        (needs Chrome; CHROME_PATH if it is not in the usual place)
 *
 * Nothing leaves this machine: the page comes from a local server, every other request is caught in the browser and
 * answered here, and Chrome gets no network of its own.
 */

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const CHROME = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
  .find(p => p && fs.existsSync(p));
const TOKEN = 'made-up_'.repeat(5);
const ORDER = {
  order_number: 'OR187', event_name: 'Expo <img src=x onerror=window.hacked=1>', event_start: '2027-01-05', event_end: '2027-01-07', organization: 'Acme',
  contact_name: 'Jane Doe', email: 'jane@example.com', phone: '555 0100', ship_to_city: 'Austin', ship_to_state: 'TX', ipads: 12,
};
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

let site, chrome, profile, socket;
const pending = new Map();
let nextId = 0;
let listener = () => {};

const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++nextId;
  pending.set(id, { resolve, reject });
  socket.send(JSON.stringify({ id, method, params, sessionId }));
});

test.before(async () => {
  if (!CHROME) return;
  site = http.createServer((req, res) => {
    const file = path.join(ROOT, path.basename(new URL(req.url, 'http://x').pathname) || 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'text/plain' }).end(fs.readFileSync(file));
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));

  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dcr-form-'));
  chrome = spawn(CHROME, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0', '--proxy-server=127.0.0.1:9',
    '--window-size=1200,900', `--user-data-dir=${profile}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((resolve, reject) => {
    let out = '';
    chrome.stderr.on('data', (d) => { out += d; const m = out.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
    chrome.on('exit', () => reject(new Error('Chrome did not start')));
  });
  socket = new WebSocket(address);
  await new Promise(resolve => socket.addEventListener('open', resolve));
  socket.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) { listener(m); return; }
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
  });
});

test.after(async () => {
  socket?.close();
  if (chrome) { const gone = new Promise(resolve => chrome.on('exit', resolve)); chrome.kill(); await gone; }
  site?.close();
  // Chrome's helpers can still be writing for a moment. A folder left in /tmp is no failed test.
  try { if (profile) fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* left there */ }
});

/**
 * Opens the form in a clean browser context. `prefill` and `submit` answer: [status, body], 'fail' for no answer.
 * `delay`: how long the prefill takes, in ms.
 * `requests` has every request the page made, its own files too; `log` every console line.
 */
async function open(query, { prefill = [200, ORDER], delay = 0, submit = [200, { status: 'pending_review', id: 'dcr-1' }] } = {}) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = (method, params) => send(method, params, sessionId);
  const requests = [];
  const log = [];
  const cors = [{ name: 'Access-Control-Allow-Origin', value: '*' }, { name: 'Access-Control-Allow-Headers', value: 'authorization, content-type, accept' }];

  listener = async (m) => {
    if (m.sessionId !== sessionId) return;
    if (m.method === 'Runtime.consoleAPICalled') log.push(JSON.stringify(m.params.args));
    if (m.method === 'Runtime.exceptionThrown') log.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails));
    if (m.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = m.params;
    const url = new URL(request.url);
    requests.push({ method: request.method, url: request.url, headers: request.headers, body: request.postData || '' });
    if (url.hostname === '127.0.0.1') { page('Fetch.continueRequest', { requestId }); return; }
    const answer = request.method === 'OPTIONS' ? [204, '']
      : url.pathname.endsWith('/config-request-form') ? prefill
        : url.pathname === '/api/dcr/submit' ? submit
          : url.pathname.endsWith('/upload') ? [200, { ok: true }] : [404, {}];
    if (answer === prefill) await wait(delay);
    if (answer === 'fail') { page('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }); return; }
    page('Fetch.fulfillRequest', {
      requestId, responseCode: answer[0], responseHeaders: [...cors, { name: 'Content-Type', value: 'application/json' }],
      body: Buffer.from(typeof answer[1] === 'string' ? answer[1] : JSON.stringify(answer[1])).toString('base64'),
    });
  };
  await page('Runtime.enable');
  await page('Page.enable');
  await page('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

  const run = async (expression) => {
    const { result, exceptionDetails } = await page('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    return result.value;
  };
  const until = async (expression) => {
    for (let i = 0; i < 100; i++) {
      if (await run(expression).catch(() => false)) return;
      await wait(50);
    }
    assert.fail('never true: ' + expression);
  };
  const address = `http://127.0.0.1:${site.address().port}/`;
  await page('Page.navigate', { url: address + query });
  await until("document.readyState === 'complete' && !!document.querySelector('#btnNext')");

  return { run, until, requests, log, page, address, close: () => send('Target.disposeBrowserContext', { browserContextId }) };
}

const value = id => `document.getElementById('${id}').value`;
const noteShown = "!document.getElementById('linkNote').hidden && !/Loading/.test(document.getElementById('linkNote').textContent)";
const note = "document.getElementById('linkNote').textContent";
const outside = form => form.requests.filter(r => !r.url.startsWith(form.address));
const submissions = form => form.requests.filter(r => r.method === 'POST' && r.url.endsWith('/api/dcr/submit'));

/** Fills in what is still required, chooses the custom flow, attaches files and submits. */
async function submit(form, files = 0) {
  await form.run(`(() => {
    const set = (id, v) => { const el = document.getElementById(id); if (!el.value) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } };
    set('orderNumber', 'OR1'); set('eventDates', 'Jan 1'); set('companyName', 'Beta'); set('primaryContactName', 'Bob'); set('contactEmail', 'bob@example.com'); set('contactPhone', '1');
    const attach = (zone, name) => {
      const input = document.querySelector('[data-file-id="' + zone + '"] input[type=file]');
      const list = new DataTransfer(); list.items.add(new File(['x'], name, { type: name.endsWith('.png') ? 'image/png' : 'text/csv' }));
      input.files = list.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    ${files ? "attach('wallpaperArtwork', 'logo.png'); attach('appLoginCredentials', 'logins.csv');" : ''}
    document.getElementById('auth1').checked = true;
    document.getElementById('btnSubmit').disabled = false;
    document.getElementById('btnSubmit').click();
  })()`);
  for (let i = 0; i < 100 && !submissions(form).length; i++) await wait(50);
  assert.equal(submissions(form).length, 1);
  return JSON.parse(submissions(form)[0].body);
}

const options = { skip: CHROME ? false : 'no Chrome on this machine' };

test('a valid link fills the form in, marks the fields, and each can be changed', options, async () => {
  const form = await open('?r=' + TOKEN);
  await form.until(noteShown);

  assert.deepEqual(await form.run(`[${['orderNumber', 'eventName', 'eventDates', 'companyName', 'primaryContactName', 'contactEmail', 'contactPhone', 'venueName'].map(value).join(', ')}]`),
    ['OR187', ORDER.event_name, 'Jan 5, 2027 - Jan 7, 2027', 'Acme', 'Jane Doe', 'jane@example.com', '555 0100', '']);
  assert.match(await form.run(note), /12 iPads, ships to Austin, TX/);
  assert.equal(await form.run("document.querySelectorAll('.cmi-from-order:not([hidden])').length"), 7);
  if (process.env.SCREENSHOT) fs.writeFileSync(process.env.SCREENSHOT, Buffer.from((await form.page('Page.captureScreenshot')).data, 'base64'));

  await form.run("(() => { const f = document.getElementById('companyName'); f.value = 'Other'; f.dispatchEvent(new Event('input', { bubbles: true })); })()");
  assert.equal(await form.run("document.querySelector('label[for=companyName] .cmi-from-order').hidden"), true);
  const body = await submit(form);
  assert.equal(body.company, 'Other');
  assert.equal(body.orderNumber, 'OR187');
  assert.equal(body.linkToken, TOKEN);
  await form.close();
});

test('the token is only in the page address, the prefill and the submission', options, async () => {
  const form = await open('?x=1&r=' + TOKEN);
  await form.until(noteShown);
  assert.equal(await form.run('location.href'), form.address + '?x=1');
  await submit(form, 2);
  for (let i = 0; i < 100 && !form.requests.some(r => r.url.endsWith('/upload')); i++) await wait(50);

  const withToken = form.requests.filter(r => JSON.stringify(r).includes(TOKEN));
  assert.deepEqual(withToken.map(r => [r.method, new URL(r.url).pathname]), [['GET', '/'], ['GET', '/api/nextgen/config-request-form'], ['POST', '/api/dcr/submit']]);
  assert.equal(withToken[1].headers.Authorization, 'Bearer ' + TOKEN);
  assert.ok(!withToken[1].url.includes(TOKEN));
  await form.run("document.getElementById('eventName').dispatchEvent(new Event('input', { bubbles: true }))");
  await wait(1200); // the draft is saved after a second
  const kept = await form.run('JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, history.state, document.documentElement.outerHTML])');
  assert.ok(!kept.includes(TOKEN));
  assert.ok(!form.log.join('\n').includes(TOKEN));
  assert.deepEqual(form.log.filter(l => l.startsWith('EXCEPTION')), []);
  await form.close();
});

test('an unknown or old link, a malformed one, and NextGen being down: an empty form that works, with a short note', options, async () => {
  for (const [query, prefill, text] of [
    ['?r=' + TOKEN, [404, { error: 'not_found' }], /no longer active/],
    ['?r=%3Cb%3Ex', [200, ORDER], /no longer active/],
    ['?r=' + TOKEN, [429, {}], /couldn't load/],
    ['?r=' + TOKEN, [200, 'not json'], /couldn't load/],
    ['?r=' + TOKEN, 'fail', /couldn't load/],
  ]) {
    const form = await open(query, { prefill });
    await form.until(noteShown);
    assert.match(await form.run(note), text);
    assert.equal(await form.run(value('orderNumber') + ' + ' + value('contactEmail')), '');
    assert.equal(await form.run('location.search'), '');
    assert.equal((await submit(form)).company, 'Beta');
    await form.close();
  }
});

test('without a link nothing changes: no note, NextGen is not asked, no token is sent', options, async () => {
  const form = await open('');
  await wait(300);
  assert.equal(await form.run("document.getElementById('linkNote').hidden"), true);
  const body = await submit(form);
  assert.ok(!outside(form).some(r => r.url.includes('config-request-form')));
  assert.ok(!('linkToken' in body));
  await form.close();
});

test('the receipt counts the fields and files that are sent', options, async () => {
  const form = await open('');
  const body = await submit(form, 2);
  const { fieldsSent, filesSent, formVersion, linkToken, ...fields } = body;
  assert.equal(fieldsSent, Object.keys(fields).length);
  assert.ok(fieldsSent > 10);
  assert.equal(filesSent, 2);
  assert.match(formVersion, /^[\w.+-]{1,40}$/);
  for (let i = 0; i < 100 && !form.requests.some(r => r.url.endsWith('/upload')); i++) await wait(50);
  assert.equal(form.requests.filter(r => r.url.endsWith('/api/dcr/dcr-1/upload')).length, 1);
  await form.close();
});

test('the Google Sheets copy, used when the Command Center is down, has no token', options, async () => {
  const form = await open('?r=' + TOKEN, { submit: 'fail' });
  await form.until(noteShown);
  await submit(form);
  const copy = () => form.requests.find(r => r.url.startsWith('https://script.google.com/'));
  for (let i = 0; i < 100 && !copy(); i++) await wait(50);
  assert.equal(JSON.parse(copy().body).orderNumber, 'OR187');
  assert.ok(!JSON.stringify(copy()).includes(TOKEN));
  await form.close();
});

test('what the customer typed while the order was loading stays', options, async () => {
  const form = await open('?r=' + TOKEN, { delay: 700 });
  assert.match(await form.run(note), /Loading/);
  await form.run("document.getElementById('companyName').value = 'Typed'");
  await form.until(noteShown);
  assert.deepEqual(await form.run(`[${value('companyName')}, ${value('primaryContactName')}]`), ['Typed', 'Jane Doe']);
  await form.close();
});

test('the review shows HTML in an order as text', options, async () => {
  const form = await open('?r=' + TOKEN);
  await form.until(noteShown);
  await form.run("document.querySelector('input[name=configPackage][value=\"POS Mode\"]').click()");
  await form.run("(() => { for (let i = 0; i < 3; i++) document.getElementById('btnNext').click(); })()");
  if (await form.run("document.getElementById('step-6').classList.contains('active')")) {
    assert.ok((await form.run("document.getElementById('reviewSummary').textContent")).includes(ORDER.event_name));
    assert.equal(await form.run("document.querySelectorAll('#reviewSummary img').length"), 0);
  } else {
    assert.fail('the review was not reached');
  }
  assert.equal(await form.run('window.hacked === undefined'), true);
  await form.close();
});
