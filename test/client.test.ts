import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, before, describe, it } from 'node:test';
import { BRAND, Client, NotFoundError, JamFrame, SDKError, VERSION, fileUrls, normalizeBaseUrl, type StorageConnection } from '../src/index.js';
import { design, designDetail, post } from './fixtures.js';
import { startMockServer, type MockServer } from './mock-server.js';

let server: MockServer;
let client: Client;

before(async () => {
  server = await startMockServer();
  client = new Client({ apiKey: 'jf_live_test', baseUrl: server.url, maxRetries: 0 });
});
afterEach(() => server.reset());
after(() => server.close());

const last = () => server.requests.at(-1)!;
const page = <T>(items: T[], nextCursor: string | null = null) => ({
  pagination: { nextCursor, hasMore: nextCursor !== null },
  items,
});

describe('client setup', () => {
  it('normalises the base URL to the API root', () => {
    assert.equal(normalizeBaseUrl('https://api.example.com'), 'https://api.example.com/v1');
    assert.equal(normalizeBaseUrl('https://api.example.com/'), 'https://api.example.com/v1');
    assert.equal(normalizeBaseUrl('https://api.example.com/v1/'), 'https://api.example.com/v1');
    assert.equal(normalizeBaseUrl('http://localhost:3100'), 'http://localhost:3100/v1');
    // The older address keeps working as given.
    assert.equal(normalizeBaseUrl('https://app.example.com/api/v1/'), 'https://app.example.com/api/v1');
    assert.throws(() => normalizeBaseUrl('ftp://x'), SDKError);
    assert.throws(() => normalizeBaseUrl('not a url'), SDKError);
  });

  it('defaults to production and reads the environment', () => {
    const saved = { key: process.env[BRAND.apiKeyEnv], url: process.env[BRAND.baseUrlEnv] };
    try {
      delete process.env[BRAND.apiKeyEnv];
      delete process.env[BRAND.baseUrlEnv];
      assert.throws(() => new Client(), /No API key/);
      process.env[BRAND.apiKeyEnv] = 'jf_live_env';
      assert.equal(new Client().baseUrl, `${BRAND.defaultBaseUrl}/v1`);
      process.env[BRAND.baseUrlEnv] = 'http://localhost:3100';
      assert.equal(new Client().baseUrl, 'http://localhost:3100/v1');
    } finally {
      if (saved.key === undefined) delete process.env[BRAND.apiKeyEnv];
      else process.env[BRAND.apiKeyEnv] = saved.key;
      if (saved.url === undefined) delete process.env[BRAND.baseUrlEnv];
      else process.env[BRAND.baseUrlEnv] = saved.url;
    }
  });

  it('sends the bearer key, Accept and a User-Agent', async () => {
    server.on('POST', '/auth', { body: { workspaceId: 'ws_1', username: 'Jane' } });
    const custom = new Client({ apiKey: 'jf_live_test', baseUrl: server.url, userAgent: 'my-app/2.0' });
    assert.deepEqual(await custom.whoami(), { workspaceId: 'ws_1', username: 'Jane' });
    const { headers } = last();
    assert.equal(headers.authorization, 'Bearer jf_live_test');
    assert.equal(headers.accept, 'application/json');
    assert.match(String(headers['user-agent']), new RegExp(`^my-app/2\\.0 ${BRAND.userAgentPrefix}/${VERSION.replace(/\./g, '\\.')} node/`));
  });

  it('exports the client under the product name too', () => {
    assert.equal(JamFrame, Client);
  });

  it('keeps VERSION equal to package.json', () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    assert.equal(VERSION, pkg.version);
  });
});

describe('designs', () => {
  it('lists with source, q, cursor and limit', async () => {
    server.on('GET', '/designs', { body: { designs: [{ ...design, animated: true }], pagination: { nextCursor: null, hasMore: false } } });
    const res = await client.designs.list({ source: 'library', q: 'promo reel', cursor: 'c1', limit: 50 });
    assert.equal(res.designs[0]!.id, 'tpl_1');
    assert.equal(res.designs[0]!.pages, 3);
    assert.equal(res.designs[0]!.animated, true);
    assert.equal(last().query.get('source'), 'library');
    assert.equal(last().query.get('q'), 'promo reel');
    assert.equal(last().query.get('cursor'), 'c1');
    assert.equal(last().query.get('limit'), '50');
  });

  it('lists and iterates one folder', async () => {
    const folder = { id: 'fld_1', name: 'Sunny Bakery' };
    server.on('GET', '/designs', (req) => {
      const p = req.query.get('cursor') === null ? page([{ ...design, id: 'a', folder }], 'a') : page([{ ...design, id: 'b', folder }]);
      return { body: { designs: p.items, pagination: p.pagination } };
    });
    const first = await client.designs.list({ folder: 'Sunny Bakery', q: 'poster' });
    assert.deepEqual(first.designs[0]!.folder, folder);
    assert.deepEqual([...last().query.entries()], [['q', 'poster'], ['folder', 'Sunny Bakery']]);
    const ids: string[] = [];
    for await (const d of client.designs.iterate({ folder: 'fld_1' })) ids.push(d.id);
    assert.deepEqual(ids, ['a', 'b']);
    assert.deepEqual(server.requests.slice(1).map((r) => [r.query.get('folder'), r.query.get('cursor')]), [['fld_1', null], ['fld_1', 'a']]);
  });

  it('a folder that does not exist is a NotFoundError with the API message', async () => {
    const message = 'No folder "Bakery" in this workspace. Its folders: "Sunny Bakery".';
    server.on('GET', '/designs', { status: 404, body: { error: 'NOT_FOUND', message } });
    await assert.rejects(client.designs.list({ folder: 'Bakery' }), (err) => err instanceof NotFoundError && err.message.includes(message));
  });

  it('duplicates, with a name and folder or without a body', async () => {
    server.on('POST', '/designs/tpl_1/duplicate', { status: 201, body: { design: { ...designDetail, id: 'tpl_2' } } });
    const copy = await client.designs.duplicate('tpl_1', { name: 'Spring menu', folder: 'Sunny Bakery' });
    assert.equal(copy.id, 'tpl_2');
    assert.deepEqual(last().body, { name: 'Spring menu', folder: 'Sunny Bakery' });
    // An empty object would be refused.
    for (const place of [undefined, {}, { name: undefined }]) {
      await client.designs.duplicate('tpl_1', place);
      assert.equal(last().body || undefined, undefined);
    }
    await client.designs.duplicate('tpl_1', { folder: null });
    assert.deepEqual(last().body, { folder: null });
  });

  it('renames, moves and deletes', async () => {
    server.on('PATCH', '/designs/tpl_1', { body: { design: designDetail } });
    assert.equal((await client.designs.update('tpl_1', { name: 'Summer menu' })).id, designDetail.id);
    assert.deepEqual(last().body, { name: 'Summer menu' });
    await client.designs.update('tpl_1', { folder: null });
    assert.deepEqual(last().body, { folder: null });
    server.on('DELETE', '/designs/tpl_1', { status: 204 });
    assert.equal(await client.designs.delete('tpl_1'), undefined);
    assert.equal(last().method, 'DELETE');
  });

  it('omits unset query parameters', async () => {
    server.on('GET', '/designs', { body: { designs: [], pagination: { nextCursor: null, hasMore: false } } });
    await client.designs.list();
    assert.equal([...last().query.keys()].length, 0);
  });

  it('iterates across pages', async () => {
    server.on('GET', '/designs', (req) => {
      const cursor = req.query.get('cursor');
      const p = cursor === null ? page([{ ...design, id: 'a' }, { ...design, id: 'b' }], 'b') : page([{ ...design, id: 'c' }]);
      return { body: { designs: p.items, pagination: p.pagination } };
    });
    const ids: string[] = [];
    for await (const d of client.designs.iterate({ source: 'library', q: 'coffee', limit: 2 })) ids.push(d.id);
    assert.deepEqual(ids, ['a', 'b', 'c']);
    assert.deepEqual(
      server.requests.map((r) => [r.query.get('cursor'), r.query.get('source'), r.query.get('q'), r.query.get('limit')]),
      [
        [null, 'library', 'coffee', '2'],
        ['b', 'library', 'coffee', '2'],
      ],
    );
  });

  it('gets one design (unwrapped) and encodes the id', async () => {
    server.on('GET', '/designs/a%20b', { body: { design: designDetail } });
    const d = await client.designs.get('a b');
    assert.equal(d.pages, 3);
    assert.equal(d.sizes[0]!.id, 'story');
    assert.equal(last().path, '/v1/designs/a%20b');
  });
});

describe('renders log', () => {
  it('lists with filters and iterates', async () => {
    const item = { id: 'ren_1', createdAt: '', designId: 'tpl_1', designName: 'x', source: 'api', format: 'png', pages: 1, credits: 1, status: 'succeeded', durationMs: 10, outputs: [], error: null, cached: false };
    const totals = { periodStart: '', periodEnd: '', creditsUsed: 1, creditsQuota: 100, creditsRemaining: 99, workspaceCreditsUsed: 1 };
    server.on(
      'GET',
      '/renders',
      { body: { renders: [item], pagination: { nextCursor: 'ren_1', hasMore: true }, totals } },
      { body: { renders: [{ ...item, id: 'ren_2' }], pagination: { nextCursor: null, hasMore: false }, totals } },
    );
    const first = await client.renders.list({ status: 'succeeded', designId: 'tpl_1', limit: 1 });
    assert.equal(first.totals.creditsRemaining, 99);
    assert.equal(last().query.get('status'), 'succeeded');
    assert.equal(last().query.get('designId'), 'tpl_1');
    const ids: string[] = [];
    for await (const r of client.renders.iterate({ status: 'succeeded' })) ids.push(r.id);
    assert.deepEqual(ids, ['ren_2']);
  });

  it('gets one render (unwrapped) and encodes the id', async () => {
    const item = { id: 'ren 1', createdAt: '', designId: 'tpl_1', designName: 'x', source: 'api', format: 'png', pages: 1, credits: 1, status: 'succeeded', durationMs: 10, outputs: [{ url: 'https://cdn.example.com/r/1.png', page: 1 }], error: null, cached: false };
    server.on('GET', '/renders/ren%201', { body: { render: item } });
    const render = await client.renders.get('ren 1');
    assert.equal(render.outputs[0]!.url, 'https://cdn.example.com/r/1.png');
    assert.equal(last().path, '/v1/renders/ren%201');
  });

  it('turns a 404 into a NotFoundError', async () => {
    server.on('GET', '/renders/nope', { status: 404, body: { error: 'NOT_FOUND', message: 'Render nope not found in this workspace' } });
    await assert.rejects(client.renders.get('nope'), NotFoundError);
  });
});

describe('storage connections', () => {
  const s3: StorageConnection = {
    id: 'sc_1',
    name: 'Invoices bucket',
    provider: 's3',
    folder: 'invoices',
    bucket: 'acme-invoices',
    region: 'eu-west-1',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretTail: 'KEY1',
    createdAt: '2026-12-01T09:00:00.000Z',
    lastUsedAt: null,
  };
  const drive: StorageConnection = {
    id: 'sc 2',
    name: 'Team Drive',
    provider: 'google_drive',
    folder: 'JamFrame renders',
    googleAccount: { id: 'wc_1', email: 'team@example.com', status: 'active' },
    createdAt: '2026-12-01T09:05:00.000Z',
    lastUsedAt: '2026-12-01T09:12:31.000Z',
  };

  it('lists every connection (unwrapped)', async () => {
    server.on('GET', '/storage-connections', { body: { connections: [s3, drive] } });
    const connections = await client.storageConnections.list();
    assert.deepEqual(connections, [s3, drive]);
    assert.equal(last().method, 'GET');
    assert.equal(last().path, '/v1/storage-connections');
  });

  it('gets one connection (unwrapped) and encodes the id', async () => {
    server.on('GET', '/storage-connections/sc%202', { body: { connection: drive } });
    const connection = await client.storageConnections.get('sc 2');
    assert.equal(connection.provider, 'google_drive');
    assert.equal(connection.googleAccount?.email, 'team@example.com');
    assert.equal(last().path, '/v1/storage-connections/sc%202');
  });

  it('turns a 404 into a NotFoundError', async () => {
    server.on('GET', '/storage-connections/nope', { status: 404, body: { error: 'NOT_FOUND', message: 'Storage connection nope not found in this workspace' } });
    const e = await client.storageConnections.get('nope').catch((x) => x);
    assert.ok(e instanceof NotFoundError);
    assert.equal(e.message, 'Storage connection nope not found in this workspace');
  });
});

describe('signed URLs', () => {
  it('creates and rotates', async () => {
    server.on('POST', '/signed-urls', (req) => ({
      body: { data: { url: 'https://app.example.com/r/s/x.png', templateId: req.body.templateId, format: 'png', expiresAt: '2026-12-01T00:00:00.000Z' } },
    }));
    const signed = await client.signedUrls.create({ templateId: 'tpl_1', modifications: { title: 'Hi' }, expiresIn: 60 });
    assert.equal(signed.data.templateId, 'tpl_1');
    assert.deepEqual(last().body, { templateId: 'tpl_1', modifications: { title: 'Hi' }, expiresIn: 60 });
    server.on('POST', '/signed-urls/rotate-key', { body: { data: { rotatedAt: '2026-11-09T15:20:00.000Z' } } });
    assert.deepEqual(await client.signedUrls.rotateKey(), { rotatedAt: '2026-11-09T15:20:00.000Z' });
  });
});

describe('social', () => {
  it('lists accounts', async () => {
    server.on('GET', '/social/accounts', { body: { accounts: [{ id: 'acc_1', platform: 'x', platformName: 'X', name: 'acme', status: 'active', sandbox: true, createdAt: '' }] } });
    const accounts = await client.social.accounts.list();
    assert.equal(accounts[0]!.sandbox, true);
  });

  it('changes a scheduled post, and takes its time off with null', async () => {
    server.on('PATCH', '/social/posts/post_1', { body: { post, checks: [] } });
    const { post: changed, checks } = await client.social.posts.update('post_1', { scheduledAt: '2026-11-12T09:00', timezone: 'Europe/Paris' });
    assert.equal(changed.id, 'post_1');
    assert.deepEqual(checks, []);
    assert.deepEqual(last().body, { scheduledAt: '2026-11-12T09:00', timezone: 'Europe/Paris' });
    await client.social.posts.update('post_1', { scheduledAt: null });
    assert.deepEqual(last().body, { scheduledAt: null });
  });

  it('creates, lists, gets, cancels and retries posts', async () => {
    server.on('POST', '/social/posts', { status: 201, body: { post, checks: [] } });
    const created = await client.social.posts.create({ renderId: 'ren_1', accounts: ['acc_1'], caption: 'Spring sale', scheduledAt: '2026-11-10T09:00', timezone: 'Europe/Paris' });
    assert.equal(created.post.id, 'post_1');
    assert.deepEqual(last().body, { renderId: 'ren_1', accounts: ['acc_1'], caption: 'Spring sale', scheduledAt: '2026-11-10T09:00', timezone: 'Europe/Paris' });

    server.on('GET', '/social/posts', { body: { posts: [post], pagination: { nextCursor: null, hasMore: false } } });
    const list = await client.social.posts.list({ status: 'queue', limit: 10 });
    assert.equal(list.posts.length, 1);
    assert.equal(last().query.get('status'), 'queue');
    const all = [];
    for await (const p of client.social.posts.iterate()) all.push(p);
    assert.equal(all.length, 1);

    server.on('GET', '/social/posts/post_1', { body: { post } });
    assert.equal((await client.social.posts.get('post_1')).targets[0]!.platform, 'linkedin');

    server.on('POST', '/social/posts/post_1/cancel', { body: { post: { ...post, status: 'canceled' } } });
    assert.equal((await client.social.posts.cancel('post_1')).status, 'canceled');

    server.on('POST', '/social/posts/post_1/retry', { body: { post } });
    await client.social.posts.retry('post_1', { targetId: 'tgt_1' });
    assert.deepEqual(last().body, { targetId: 'tgt_1' });
    await client.social.posts.retry('post_1');
    assert.deepEqual(last().body, {});
  });
});

describe('brand library', () => {
  const asset = { id: 'ast_1', kind: 'image', name: 'Logo', url: 'https://cdn.example.com/logo.png', mimeType: 'image/png', size: 10, createdAt: '', tags: ['logo'], meta: null };

  it('lists with filters, and iterates across pages', async () => {
    server.on('GET', '/assets', (req) => {
      const p = req.query.get('cursor') === null ? page([asset], 'ast_1') : page([{ ...asset, id: 'ast_2' }]);
      return { body: { assets: p.items, pagination: p.pagination } };
    });
    const first = await client.assets.list({ kind: 'image', tag: 'logo', q: 'white', limit: 1 });
    assert.equal(first.assets[0]!.name, 'Logo');
    assert.deepEqual([...last().query.entries()], [['kind', 'image'], ['tag', 'logo'], ['q', 'white'], ['limit', '1']]);
    const ids: string[] = [];
    for await (const a of client.assets.iterate({ tag: 'logo' })) ids.push(a.id);
    assert.deepEqual(ids, ['ast_1', 'ast_2']);
  });

  it('uploads from a URL as JSON, and a file as multipart', async () => {
    server.on('POST', '/assets/upload', { status: 201, body: { asset } });
    assert.equal((await client.assets.upload({ url: 'https://example.com/logo.png', name: 'Logo', tags: ['logo', 'acme.com'] })).id, 'ast_1');
    assert.deepEqual(last().body, { url: 'https://example.com/logo.png', name: 'Logo', tags: ['logo', 'acme.com'] });

    await client.assets.upload({ file: Buffer.from('FONTDATA'), filename: 'acme.woff2', kind: 'font', family: 'Acme', weight: 700, tags: ['logo', 'acme.com'] });
    const { headers, body } = last();
    assert.match(String(headers['content-type']), /^multipart\/form-data; boundary=/);
    assert.match(body, /name="file"; filename="acme.woff2"/);
    assert.match(body, /FONTDATA/);
    assert.match(body, /name="tags"\r\n\r\nlogo,acme\.com/);
    assert.match(body, /name="weight"\r\n\r\n700/);
  });

  it('adds a color, gets, changes and deletes', async () => {
    const color = { ...asset, kind: 'color', url: '#e11d48', hex: '#e11d48', mimeType: null, size: null };
    server.on('POST', '/assets/colors', { status: 201, body: { asset: color } });
    assert.equal((await client.assets.createColor({ hex: '#e11d48', name: 'Brand red' })).hex, '#e11d48');
    assert.deepEqual(last().body, { hex: '#e11d48', name: 'Brand red' });
    server.on('GET', '/assets/ast_1', { body: { asset } });
    assert.equal((await client.assets.get('ast_1')).kind, 'image');
    server.on('PATCH', '/assets/ast_1', { body: { asset: { ...asset, tags: [] } } });
    assert.deepEqual((await client.assets.update('ast_1', { tags: [] })).tags, []);
    assert.deepEqual(last().body, { tags: [] });
    server.on('DELETE', '/assets/ast_1', { status: 204 });
    assert.equal(await client.assets.delete('ast_1'), undefined);
  });
});

describe('webhook subscriptions', () => {
  const sub = { id: 'sub_1', url: 'https://example.com/h', events: ['render.completed'], status: 'active', secretTail: 'wxyz', failureCount: 0, lastFiredAt: null, createdAt: '', updatedAt: '' };

  it('covers every endpoint', async () => {
    server.on('POST', '/webhooks/subscriptions', { status: 201, body: { subscription: sub, signingSecret: 'wh_sec_1' } });
    const created = await client.webhooks.subscriptions.create({ url: 'https://example.com/h', events: ['render.completed'] });
    assert.equal(created.signingSecret, 'wh_sec_1');
    assert.deepEqual(last().body, { url: 'https://example.com/h', events: ['render.completed'] });

    server.on('GET', '/webhooks/subscriptions', { body: { subscriptions: [sub], pagination: { nextCursor: null, hasMore: false } } });
    assert.equal((await client.webhooks.subscriptions.list({ limit: 5 })).subscriptions.length, 1);
    const ids = [];
    for await (const s of client.webhooks.subscriptions.iterate()) ids.push(s.id);
    assert.deepEqual(ids, ['sub_1']);

    server.on('GET', '/webhooks/subscriptions/sub_1', { body: { subscription: sub } });
    assert.equal((await client.webhooks.subscriptions.get('sub_1')).secretTail, 'wxyz');

    server.on('POST', '/webhooks/subscriptions/sub_1/test', { status: 202, body: { delivery: { id: 'd1', eventType: 'render.completed', createdAt: '' }, sample: { id: 'whe_1', type: 'render.completed', createdAt: '', data: {} } } });
    assert.equal((await client.webhooks.subscriptions.test('sub_1', 'render.completed')).delivery.id, 'd1');
    assert.deepEqual(last().body, { eventType: 'render.completed' });

    server.on('POST', '/webhooks/subscriptions/sub_1/rotate-secret', { body: { subscription: sub, signingSecret: 'wh_sec_2' } });
    assert.equal((await client.webhooks.subscriptions.rotateSecret('sub_1')).signingSecret, 'wh_sec_2');

    server.on('DELETE', '/webhooks/subscriptions/sub_1', { status: 204 });
    assert.equal(await client.webhooks.subscriptions.delete('sub_1'), undefined);
    assert.equal(last().method, 'DELETE');
  });
});

describe('fileUrls', () => {
  it('flattens every content shape', () => {
    assert.deepEqual(fileUrls('a'), ['a']);
    assert.deepEqual(fileUrls(['a', 'b']), ['a', 'b']);
    assert.deepEqual(
      fileUrls([
        { size: 'story', name: 'Story', width: 1, height: 1, pages: [1], url: 's1' },
        { size: 'square', name: 'Square', width: 1, height: 1, pages: [1, 2], urls: ['q1', 'q2'] },
      ]),
      ['s1', 'q1', 'q2'],
    );
  });
});
