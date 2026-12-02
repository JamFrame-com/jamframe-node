import assert from 'node:assert/strict';
import { after, afterEach, before, describe, it } from 'node:test';
import {
  BadRequestError,
  Client,
  ConflictError,
  InternalServerError,
  NotFoundError,
  RenderJobCanceledError,
  RenderJobFailedError,
  SDKError,
  WaitTimeoutError,
  type RenderJob,
  type StorageResult,
} from '../src/index.js';
import { job, renderResult } from './fixtures.js';
import { fakeTime, startMockServer, type MockServer } from './mock-server.js';

let server: MockServer;

before(async () => {
  server = await startMockServer();
});
afterEach(() => server.reset());
after(() => server.close());

function makeClient() {
  const time = fakeTime();
  const client = new Client({ apiKey: 'k', baseUrl: server.url, sleep: time.sleep, now: time.now, random: time.random });
  return { client, time };
}
const accepted = { status: 202, body: { data: { jobId: 'job_1', status: 'queued' } }, headers: { location: '/v1/render-jobs/job_1' } };
const succeeded = job({ status: 'succeeded', progress: 1, result: { ...renderResult, format: 'mp4', content: 'https://cdn/v.mp4', duration: 13 }, warnings: ['Unknown modification keys: titel'] });

describe('render()', () => {
  it('returns the synchronous result with warnings (always an array)', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { body: { data: renderResult } });
    const out = await client.render({
      templateId: 'tpl_1',
      modifications: { title: 'Hi', 'page2@title.color': '#FF0000', 'audio.volume': 0.5, badge: null },
      response: { format: 'png', size: 'story', scale: 2 },
    });
    assert.deepEqual(out, { data: renderResult, warnings: [] });
    assert.deepEqual(server.requests[0]!.body, {
      templateId: 'tpl_1',
      modifications: { title: 'Hi', 'page2@title.color': '#FF0000', 'audio.volume': 0.5, badge: null },
      response: { format: 'png', size: 'story', scale: 2 },
    });
    assert.equal(server.requests[0]!.headers['content-type'], 'application/json');
  });

  it('passes warnings and Smart Resize sizes through', async () => {
    const { client } = makeClient();
    const sized = { ...renderResult, content: [{ size: 'story', name: 'Story', width: 1080, height: 1920, pages: [1], url: 'u1' }], credits: 1 };
    server.on('POST', '/render', { body: { data: sized, warnings: ['w'] } });
    const out = await client.render({ templateId: 't', response: { sizes: ['story'] } });
    assert.deepEqual(out.warnings, ['w']);
    assert.equal((out.data.content as any)[0].url, 'u1');
  });

  it('never sends async, even if a caller slips it in', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { body: { data: renderResult } });
    await client.render({ templateId: 't', async: true } as any);
    assert.equal('async' in server.requests[0]!.body, false);
  });

  it('sends the video options, the file name and the PDF info as given', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { body: { data: { ...renderResult, format: 'gif', content: ['u1', 'u2'], durations: [3, 3], name: 'Promo' } } });
    const out = await client.render({
      templateId: 't',
      modifications: { subtitles: [{ start: 0, end: 1.2, text: 'Hello there', words: [{ start: 0, end: 0.5 }, { start: 0.6, end: 1.2 }] }] },
      response: { format: 'gif', splitPages: true, length: 3, frameRate: 12, quality: 80, transition: { type: 'flip', duration: 0.8 }, name: 'Promo' },
      lang: 'tr',
    });
    assert.deepEqual(out.data.durations, [3, 3]);
    assert.equal(out.data.name, 'Promo');
    assert.deepEqual(server.requests[0]!.body.response, {
      format: 'gif',
      splitPages: true,
      length: 3,
      frameRate: 12,
      quality: 80,
      transition: { type: 'flip', duration: 0.8 },
      name: 'Promo',
    });
    assert.deepEqual(server.requests[0]!.body.modifications.subtitles[0].words, [{ start: 0, end: 0.5 }, { start: 0.6, end: 1.2 }]);
  });

  it("sends a table's rows as given: objects, cells in column order, or text", async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { body: { data: { ...renderResult, format: 'pdf' } } });
    const items = [
      { description: 'Menu board redesign', qty: 1, rate: 450 },
      { _row: 'group', description: 'Photos' },
      { description: 'Retouching', _indent: 1, qty: 30, rate: 8 },
      ['Rush fee', 1, 150, null],
    ];
    await client.render({ templateId: 'doc-invoice', modifications: { items, currency: 'EUR', 'items.stripeColor': '#f3f4f6' }, response: { format: 'pdf' } });
    assert.deepEqual(server.requests[0]!.body.modifications, { items, currency: 'EUR', 'items.stripeColor': '#f3f4f6' });
    await client.render({ templateId: 'doc-invoice', modifications: { items: 'Menu board redesign | 1 | 450\n# Photos' } });
    assert.equal(server.requests[1]!.body.modifications.items, 'Menu board redesign | 1 | 450\n# Photos');
  });

  it("sends response.storage and reads the answer's storage", async () => {
    const { client } = makeClient();
    const storage: StorageResult = {
      connection: 'sc_1',
      provider: 's3',
      status: 'succeeded',
      files: [{ path: 'invoices/2026/Invoice-1042.pdf', url: 'https://s3.console.aws.amazon.com/s3/object/acme-invoices?prefix=invoices%2F2026%2FInvoice-1042.pdf' }],
    };
    server.on('POST', '/render', { body: { data: { ...renderResult, format: 'pdf', name: 'Invoice-1042', storage } } });
    const out = await client.render({
      templateId: 't',
      response: { format: 'pdf', name: 'Invoice 1042', storage: { connection: 'sc_1', folder: 'invoices/2026' } },
    });
    assert.deepEqual(out.data.storage, storage);
    assert.deepEqual(server.requests[0]!.body.response, {
      format: 'pdf',
      name: 'Invoice 1042',
      storage: { connection: 'sc_1', folder: 'invoices/2026' },
    });
  });

  it('reads a failed upload: the render succeeded, storage says why, with a warning', async () => {
    const { client } = makeClient();
    const storage: StorageResult = { connection: 'sc_9', provider: null, status: 'failed', files: [], error: 'The storage connection was deleted' };
    const warning = "response.storage: the files weren't saved to your storage: The storage connection was deleted. They are still in JamFrame.";
    server.on('POST', '/render', { body: { data: { ...renderResult, content: ['u1', 'u2'], pages: [1, 2], storage }, warnings: [warning] } });
    const out = await client.render({ templateId: 't', response: { storage: { connection: 'sc_9' } } });
    assert.equal(out.data.storage?.status, 'failed');
    assert.equal(out.data.storage?.provider, null);
    assert.equal(out.data.storage?.error, 'The storage connection was deleted');
    assert.deepEqual(out.warnings, [warning]);
    assert.deepEqual(server.requests[0]!.body.response, { storage: { connection: 'sc_9' } });
  });

  it('refuses response.type "file" without sending anything (use renderFile)', async () => {
    const { client } = makeClient();
    await assert.rejects(client.render({ templateId: 't', response: { type: 'file', format: 'png' } }), (e: unknown) => {
      assert.ok(e instanceof SDKError);
      assert.match(e.message, /renderFile\(\)/);
      return true;
    });
    assert.equal(server.requests.length, 0);
  });

  it('waits for the job when an MP4 comes back 202', async () => {
    const { client, time } = makeClient();
    server.on('POST', '/render', accepted);
    server.on('GET', '/render-jobs/job_1', { body: { job: job({ status: 'running', progress: 0.5 }) } }, { body: { job: succeeded } });
    const seen: number[] = [];
    const out = await client.render(
      { templateId: 't', response: { format: 'mp4' }, webhookUrl: 'https://hooks.example.com/x' },
      { onProgress: (j) => seen.push(j.progress) },
    );
    assert.equal(out.data.content, 'https://cdn/v.mp4');
    assert.equal(out.data.duration, 13);
    assert.deepEqual(out.warnings, ['Unknown modification keys: titel']);
    assert.deepEqual(seen, [0.5, 1]);
    assert.deepEqual(time.sleeps, [1000]);
    assert.equal(server.requests[0]!.body.webhookUrl, 'https://hooks.example.com/x');
  });
});

describe('renderAsync() and renderAndWait()', () => {
  it('sends async: true and returns the job id', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', accepted);
    assert.deepEqual(await client.renderAsync({ templateId: 't', webhookUrl: 'https://h.example.com' }), { jobId: 'job_1', status: 'queued' });
    assert.deepEqual(server.requests[0]!.body, { templateId: 't', webhookUrl: 'https://h.example.com', async: true });
  });

  it('sends tag with the job', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', accepted);
    await client.renderAsync({ templateId: 't', tag: 'order-1042' });
    assert.equal(server.requests[0]!.body.tag, 'order-1042');
  });

  it("sends response.storage with the job and reads the result's storage", async () => {
    const { client } = makeClient();
    server.on('POST', '/render', accepted);
    const storage: StorageResult = { connection: 'sc_1', provider: 'google_drive', status: 'succeeded', files: [{ path: 'JamFrame renders/Promo.mp4', url: 'https://drive.google.com/file/d/abc/view' }] };
    server.on('GET', '/render-jobs/job_1', { body: { job: { ...succeeded, result: { ...succeeded.result!, storage } } } });
    const done = await client.renderAndWait({ templateId: 't', response: { format: 'mp4', name: 'Promo', storage: { connection: 'sc_1' } } });
    assert.deepEqual(done.result.storage, storage);
    assert.deepEqual(server.requests[0]!.body.response, { format: 'mp4', name: 'Promo', storage: { connection: 'sc_1' } });
    assert.equal(server.requests[0]!.body.async, true);
  });

  it('complains if the API does not hand back a job', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { body: { data: renderResult } });
    await assert.rejects(client.renderAsync({ templateId: 't' }), SDKError);
  });

  it('polls with backoff (1 s ×1.5, capped at 5 s) until the job succeeds', async () => {
    const { client, time } = makeClient();
    server.on('POST', '/render', accepted);
    const running = { body: { job: job({ status: 'running', progress: 0.2 }) } };
    server.on('GET', '/render-jobs/job_1', running, running, running, running, running, running, { body: { job: succeeded } });
    const done = await client.renderAndWait({ templateId: 't', response: { format: 'mp4' } });
    assert.equal(done.status, 'succeeded');
    assert.equal(done.result.duration, 13);
    assert.deepEqual(time.sleeps, [1000, 1500, 2250, 3375, 5000, 5000]);
  });

  it('throws RenderJobFailedError with the job error', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', accepted);
    server.on('GET', '/render-jobs/job_1', {
      body: { job: job({ status: 'failed', error: { error: 'VALIDATION_ERROR', message: 'Video failed to load' } }) },
    });
    const e = await client.renderAndWait({ templateId: 't' }).catch((x) => x);
    assert.ok(e instanceof RenderJobFailedError);
    assert.equal(e.code, 'VALIDATION_ERROR');
    assert.equal(e.message, 'Video failed to load');
    assert.equal(e.job.id, 'job_1');
  });

  it('throws RenderJobCanceledError when the job was canceled', async () => {
    const { client, time } = makeClient();
    server.on('POST', '/render', accepted);
    server.on('GET', '/render-jobs/job_1', { body: { job: job({ status: 'queued' }) } }, { body: { job: job({ status: 'canceled', tag: 'order-1042' }) } });
    const e = await client.renderAndWait({ templateId: 't', tag: 'order-1042' }).catch((x) => x);
    assert.ok(e instanceof RenderJobCanceledError);
    assert.ok(e instanceof SDKError);
    assert.ok(!(e instanceof RenderJobFailedError));
    assert.equal(e.message, 'The render job was canceled. No credits were charged.');
    assert.equal(e.job.status, 'canceled');
    assert.equal(e.job.tag, 'order-1042');
    assert.deepEqual(time.sleeps, [1000]);
  });

  it('stops at once on a status it does not know, naming it', async () => {
    const { client, time } = makeClient();
    server.on('GET', '/render-jobs/job_1', { body: { job: job({ status: 'paused' as RenderJob['status'] }) } });
    const e = await client.renderJobs.wait('job_1').catch((x) => x);
    assert.ok(e instanceof SDKError);
    assert.ok(!(e instanceof WaitTimeoutError));
    assert.match(e.message, /"paused"/);
    assert.equal(server.requests.length, 1);
    assert.deepEqual(time.sleeps, []);
  });

  it('throws WaitTimeoutError after timeoutMs with the last job seen', async () => {
    const { client, time } = makeClient();
    server.on('POST', '/render', accepted);
    server.on('GET', '/render-jobs/job_1', { body: { job: job({ status: 'running', progress: 0.3 }) } });
    const e = await client.renderAndWait({ templateId: 't' }, { timeoutMs: 4000 }).catch((x) => x);
    assert.ok(e instanceof WaitTimeoutError);
    assert.equal(e.jobId, 'job_1');
    assert.equal((e.lastJob as RenderJob).progress, 0.3);
    // 1000 + 1500 = 2500, then the remaining 1500 instead of 2250.
    assert.deepEqual(time.sleeps, [1000, 1500, 1500]);
  });
});

describe('renderJobs', () => {
  it('gets a job (unwrapped)', async () => {
    const { client } = makeClient();
    server.on('GET', '/render-jobs/job_1', { body: { job: succeeded } });
    const j = await client.renderJobs.get('job_1');
    assert.equal(j.result?.renderId, 'ren_1');
  });

  it('waits on an existing job with a custom first interval', async () => {
    const { client, time } = makeClient();
    server.on('GET', '/render-jobs/job_9', { body: { job: job({ id: 'job_9', status: 'queued' }) } }, { body: { job: { ...succeeded, id: 'job_9' } } });
    const done = await client.renderJobs.wait('job_9', { pollIntervalMs: 2000 });
    assert.equal(done.id, 'job_9');
    assert.deepEqual(time.sleeps, [2000]);
  });
});

describe('renderJobs.list(), iterate() and cancel()', () => {
  const page = (jobs: RenderJob[], nextCursor: string | null = null) => ({
    body: { jobs, pagination: { nextCursor, hasMore: nextCursor !== null } },
  });

  it('lists one page with status, cursor and limit', async () => {
    const { client } = makeClient();
    server.on('GET', '/render-jobs', page([job({ tag: 'order-1042' })], 'c2'));
    const res = await client.renderJobs.list({ status: 'queued', cursor: 'c1', limit: 50 });
    assert.equal(res.jobs[0]!.tag, 'order-1042');
    assert.deepEqual(res.pagination, { nextCursor: 'c2', hasMore: true });
    const { query } = server.requests[0]!;
    assert.equal(query.get('status'), 'queued');
    assert.equal(query.get('cursor'), 'c1');
    assert.equal(query.get('limit'), '50');
  });

  it('iterates every job across pages, keeping the filter', async () => {
    const { client } = makeClient();
    server.on('GET', '/render-jobs', page([job({ id: 'j1' }), job({ id: 'j2' })], 'c2'), page([job({ id: 'j3' })]));
    const ids: string[] = [];
    for await (const j of client.renderJobs.iterate({ status: 'canceled', limit: 2 })) ids.push(j.id);
    assert.deepEqual(ids, ['j1', 'j2', 'j3']);
    assert.equal(server.requests.length, 2);
    assert.equal(server.requests[0]!.query.get('cursor'), null);
    assert.equal(server.requests[1]!.query.get('cursor'), 'c2');
    assert.equal(server.requests[1]!.query.get('status'), 'canceled');
  });

  it('cancels a queued job and returns it', async () => {
    const { client } = makeClient();
    server.on('POST', '/render-jobs/job_1/cancel', { body: { job: job({ status: 'canceled', finishedAt: '2026-12-01T10:00:00.000Z' }) } });
    const j = await client.renderJobs.cancel('job_1');
    assert.equal(j.status, 'canceled');
    assert.equal(server.requests[0]!.method, 'POST');
  });

  it('throws ConflictError when the job already started, without retrying', async () => {
    const { client } = makeClient();
    server.on('POST', '/render-jobs/job_1/cancel', { status: 409, body: { error: 'CONFLICT', message: 'The render job already started (running)' } });
    const e = await client.renderJobs.cancel('job_1').catch((x) => x);
    assert.ok(e instanceof ConflictError);
    assert.equal(e.code, 'CONFLICT');
    assert.equal(e.message, 'The render job already started (running)');
    assert.equal(server.requests.length, 1);
  });

  it('throws NotFoundError for an unknown job', async () => {
    const { client } = makeClient();
    server.on('POST', '/render-jobs/nope/cancel', { status: 404, body: { error: 'NOT_FOUND', message: 'Render job nope not found in this workspace' } });
    await assert.rejects(client.renderJobs.cancel('nope'), NotFoundError);
  });
});

describe('renderFile()', () => {
  // A PNG signature and every byte value, so a text decode would show.
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(Array.from({ length: 256 }, (_, i) => i))]);

  it('returns the bytes and the X-Render-* headers', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', {
      raw: png,
      headers: {
        'content-type': 'image/png',
        'content-disposition': 'inline; filename="Valentine-card.png"',
        'x-render-id': 'ren_7',
        'x-render-credits': '1',
        'x-render-pages': '2',
        'x-render-ms': '1840',
        // Non-ASCII arrives escaped, as the API sends it.
        'x-render-warnings': '["Unknown modification keys: titel","Caf\\u00e9 is not a layer"]',
      },
    });
    const file = await client.renderFile({
      templateId: 'tpl_1',
      modifications: { title: 'Hi' },
      response: { format: 'png', includePages: [2], name: 'Valentine card' },
    });
    assert.ok(Buffer.isBuffer(file.data));
    assert.ok(file.data.equals(png));
    assert.equal(file.contentType, 'image/png');
    assert.equal(file.fileName, 'Valentine-card.png');
    assert.equal(file.renderId, 'ren_7');
    assert.equal(file.credits, 1);
    assert.deepEqual(file.pages, [2]);
    assert.equal(file.durationMs, 1840);
    assert.equal('aiCredits' in file, false);
    assert.deepEqual(file.warnings, ['Unknown modification keys: titel', 'Café is not a layer']);
    const sent = server.requests[0]!;
    assert.deepEqual(sent.body, {
      templateId: 'tpl_1',
      modifications: { title: 'Hi' },
      response: { format: 'png', includePages: [2], name: 'Valentine card', type: 'file' },
    });
    assert.equal(sent.headers.accept, '*/*');
  });

  it('reads several pages, AI credits and a file name without warnings', async () => {
    const { client } = makeClient();
    const pdf = Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1');
    server.on('POST', '/render', {
      raw: pdf,
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': "inline; filename*=UTF-8''Caf%C3%A9-menu.pdf",
        'x-render-id': 'ren_8',
        'x-render-credits': '2',
        'x-render-pages': '1,2',
        'x-render-ms': '900',
        'x-render-ai-credits': '3',
      },
    });
    const file = await client.renderFile({ templateId: 't', response: { format: 'pdf', pdf: { title: 'Menu', dpi: 300 } }, translate: true, lang: 'fr' });
    assert.ok(file.data.equals(pdf));
    assert.equal(file.contentType, 'application/pdf');
    assert.equal(file.fileName, 'Café-menu.pdf');
    assert.deepEqual(file.pages, [1, 2]);
    assert.equal(file.credits, 2);
    assert.equal(file.aiCredits, 3);
    assert.deepEqual(file.warnings, []);
    assert.deepEqual(server.requests[0]!.body.response, { format: 'pdf', pdf: { title: 'Menu', dpi: 300 }, type: 'file' });
  });

  it('sends response.storage, and a failed upload shows up as a warning', async () => {
    const { client } = makeClient();
    const warning = 'response.storage: the files weren\'t saved to "Invoices bucket": Access Denied. They are still in JamFrame.';
    server.on('POST', '/render', {
      raw: png,
      headers: {
        'content-type': 'image/png',
        'x-render-id': 'ren_10',
        'x-render-warnings': JSON.stringify([warning]),
      },
    });
    const file = await client.renderFile({ templateId: 't', response: { format: 'png', storage: { connection: 'sc_1', folder: '' } } });
    assert.ok(file.data.equals(png));
    assert.deepEqual(file.warnings, [warning]);
    assert.deepEqual(server.requests[0]!.body.response, { format: 'png', storage: { connection: 'sc_1', folder: '' }, type: 'file' });
  });

  it('gives a null file name when there is no Content-Disposition', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { raw: png, headers: { 'content-type': 'image/png', 'x-render-id': 'ren_9' } });
    const file = await client.renderFile({ templateId: 't' });
    assert.equal(file.fileName, null);
    assert.deepEqual(file.pages, []);
    assert.deepEqual(file.warnings, []);
    assert.equal(server.requests[0]!.body.response.type, 'file');
  });

  it('throws the usual error for a JSON error answer', async () => {
    const { client } = makeClient();
    const message = 'response.type "file" returns one file, and this render makes 3 images. Pick one page with includePages, render a "pdf", or use "url"';
    server.on('POST', '/render', { status: 400, body: { error: 'VALIDATION_ERROR', message, detail: { pages: 3 } } });
    const e = await client.renderFile({ templateId: 't', response: { format: 'png' } }).catch((x) => x);
    assert.ok(e instanceof BadRequestError);
    assert.equal(e.code, 'VALIDATION_ERROR');
    assert.equal(e.message, message);
    assert.deepEqual(e.detail, { pages: 3 });
  });

  it('retries a 429 like render() does, but never a 5xx', async () => {
    const { client, time } = makeClient();
    server.on(
      'POST',
      '/render',
      { status: 429, body: { error: 'RATE_LIMITED', message: 'Slow down' }, headers: { 'retry-after': '2' } },
      { raw: png, headers: { 'content-type': 'image/png', 'x-render-id': 'ren_1' } },
    );
    assert.equal((await client.renderFile({ templateId: 't' })).renderId, 'ren_1');
    assert.deepEqual(time.sleeps, [2000]);

    server.reset();
    server.on('POST', '/render', { status: 502, body: { error: 'INTERNAL', message: 'Bad gateway' } }, { raw: png });
    await assert.rejects(client.renderFile({ templateId: 't' }), InternalServerError);
    assert.equal(server.requests.length, 1);
  });

  it('complains about a JSON answer where a file was expected', async () => {
    const { client } = makeClient();
    server.on('POST', '/render', { body: { data: renderResult } });
    await assert.rejects(client.renderFile({ templateId: 't' }), /Expected a file from POST \/render/);
  });
});
