# jamframe (Node.js / TypeScript)

The Node.js and TypeScript client for the [JamFrame](https://jamframe.com)
API: render your templates to images, carousels, PDFs and videos, design
new templates with AI, run workflows, post to social accounts and read their
analytics, and verify webhooks.

- Node 18.17 or later. ESM, with TypeScript types.
- No runtime dependencies: native `fetch`, `node:crypto` for webhooks.
- Typed methods for every API-key endpoint, cursor iterators, typed errors.
- Retries 429s (honouring `Retry-After`) on every call, and 5xx answers and
  network errors on idempotent calls only.

API reference: [app.jamframe.com/docs/api](https://app.jamframe.com/docs/api)
(the OpenAPI spec is [app.jamframe.com/openapi.yaml](https://app.jamframe.com/openapi.yaml)).
The [Python SDK](https://github.com/JamFrame-com/jamframe-python) has the same surface.

## Install

```sh
npm install jamframe
```

## Quick start

Create an API key in the app under **Developers → API Keys** (`jf_live_…`).

```ts
import { JamFrame } from 'jamframe';

const client = new JamFrame({ apiKey: process.env.JAMFRAME_API_KEY });
// or: new JamFrame() reads JAMFRAME_API_KEY (and JAMFRAME_BASE_URL)

const { data, warnings } = await client.render({
  templateId: 'clx8m2k3p0001abcd1234efgh',
  modifications: { title: 'Summer sale ends Sunday', 'title.color': '#FF4D4F' },
  response: { format: 'png', scale: 2 },
});
console.log(data.content, data.credits, warnings);
```

`JamFrame` and `Client` are the same class (and the default export).

| Option | Default | |
| --- | --- | --- |
| `apiKey` | `JAMFRAME_API_KEY` | Required. |
| `baseUrl` | `JAMFRAME_BASE_URL`, then `https://api.jamframe.com` | The API's origin or its root (`…/v1`); both work, and so does the older `https://app.jamframe.com/api/v1`. |
| `timeoutMs` | `120000` | Per request. A synchronous MP4 render can take 90 s. |
| `maxRetries` | `2` | See [Retries](#retries). |
| `maxRetryDelayMs` | `60000` | A longer `Retry-After` isn't waited for. |
| `fetch` | global `fetch` | Your own fetch (proxies, instrumentation). |
| `userAgent` | | Prepended to the `User-Agent`, e.g. `my-app/1.2`. |
| `defaultHeaders` | | Sent with every request. |

Every method takes `{ signal, timeoutMs, maxRetries }` as its last argument.

## Templates

```ts
// Your workspace's templates, newest first (one page).
const { designs, pagination } = await client.designs.list({ limit: 50 });

// Every template, page after page.
for await (const design of client.designs.iterate()) console.log(design.name);

// The template library (ready-made templates any workspace can render).
for await (const preset of client.designs.iterate({ source: 'library' })) console.log(preset.id, preset.name);

// A picker's search box: names containing the text, ignoring case (either source).
// Each design has its page count and `animated` (a video template: render it as mp4).
const { designs: reels } = await client.designs.list({ source: 'library', q: 'reel' });
reels.map((d) => `${d.name} · ${d.pages} page(s)${d.animated ? ' · video' : ''}`);

// One folder of the app's Templates page, by its name (ignoring case) or id. Your own templates only.
for await (const d of client.designs.iterate({ folder: 'Sunny Bakery' })) console.log(d.name, d.folder?.name);

// What a template takes: parameters (keys for `modifications`), page count, saved sizes.
const design = await client.designs.get('clx8m2k3p0002abcd1234efgh');
design.parameters; // [{ key: 'title', type: 'text', pages: [1, 2, 3], example: '…' }, …]
design.sizes;      // [{ id: 'story', name: 'Story / Reel', width: 1080, height: 1920 }]
```

### Copy, rename, move and delete

```ts
// A copy to work with, of your own template or of one from the library.
const copy = await client.designs.duplicate(templateId, { name: 'Spring menu', folder: 'Sunny Bakery' });
// Without a name, the copy of "Poster" is "Poster (copy)", in the same folder.
await client.designs.duplicate(templateId);

await client.designs.update(copy.id, { name: 'Summer menu' }); // the folder stays
await client.designs.update(copy.id, { folder: null });        // out of its folder

// For good: there is no undo. Workflows and scheduled posts that use it fail from then on.
await client.designs.delete(copy.id);
```

A folder is one of the app's Templates page, by its name (ignoring case) or
id. One that doesn't exist is a `NotFoundError`, whose message names yours.

### Design a template with AI

```ts
// Waits for the design (usually 10–40 s); 10 to 30 AI credits, refunded if it fails.
const job = await client.designs.generate({
  prompt: 'Announce our summer sale, 30% off everything this weekend. Bold and playful.',
  size: 'instagram-portrait', // or 'linkedin-carousel' with pages: 5, or '1200x630'
  // brand: false, or { colors: ['#0b1f4d', '#ff6b5b'], fonts: ['Poppins'] }; default: your brand library
});
job.design.id;         // render it like any other template
job.design.parameters; // [{ key: 'title', … }, { key: 'photo', … }]
job.design.editorUrl;  // open it in the editor

// Or start it and come back later (pass webhookUrl to be called when it ends).
const { jobId } = await client.designs.generateAsync({ prompt: 'A teaser video for our app launch', video: true });
const done = await client.designJobs.wait(jobId);
```

A failed generation throws `DesignJobFailedError` (`.code`, `.message`, `.job`).

## Brand library

Your logos, pictures, videos, audio, fonts and colors, as the editor shows
them. These calls use no credits.

```ts
import { readFile } from 'node:fs/promises';

// Add a file from your disk, or from a public URL.
const logo = await client.assets.upload({ file: await readFile('logo.png'), filename: 'logo.png', name: 'Logo on white', tags: ['logo', 'acme.com'] });
const font = await client.assets.upload({ url: 'https://example.com/brand/Acme-Bold.woff2', kind: 'font' });
await client.assets.createColor({ hex: '#e11d48', name: 'Brand red', tags: ['acme.com'] });

// An asset's `url` fills an image, video or audio parameter; a font's `family` works with `.fontFamily`.
await client.render({ templateId, modifications: { logo: logo.url, 'title.fontFamily': font.family! } });

// Find them by kind, tag or text.
for await (const asset of client.assets.iterate({ kind: 'image', tag: 'logo' })) console.log(asset.name, asset.url);

await client.assets.update(logo.id, { tags: ['logo', 'spring-2027'] }); // replaces the whole list
await client.assets.delete(logo.id); // for good: templates that use it show an empty place
```

Images can be up to 10 MB (SVG 5 MB), videos 100 MB and 5 minutes, audio
30 MB and fonts 2 MB. A workspace can upload 120 files per 10 minutes.

## Rendering

Modification keys: `title` sets every layer with that key and every
`{{title}}` placeholder; `page2@title` only on page 2; `title.color` (also
`.fontSize`, `.hidden`, `.fill`, `.opacity`, …) overrides a style; `audio`,
`audio.volume`, `subtitles` and `subtitles.style.<field>` change a video's
sound and subtitles; `voiceover`, `voiceover.voice` and `voiceover.speed`
change what its voiceover says and how; a table's key takes its rows and a
repeating group's key its items (see "Tables"); `photo.autoCrop: true` crops
this render's picture around its faces and main subject (free). Keys that
match nothing come back in `warnings`.

Text can have some of its words in another style, with HTML tags: `<b>`,
`<i>`, `<u>`, `<s>`, and `<span style="…">` for a color, font or size. On a
layer that already has styled words in the template, `**words**` gives them
that style:

```ts
await client.render({ templateId, modifications: { headline: 'Save <b>50%</b> <span style="color: #e11d48">today</span>' } });
await client.render({ templateId, modifications: { headline: 'Save **50%** today' } });
```

A value too long for its text box is also in `warnings`, with about how many
characters fit. With `title.shrinkToFit: true` the text shrinks to its
`title.minFontSize`, and below that, down to 12 px, if it would still be cut
off.

```ts
// A carousel: one URL per page.
const carousel = await client.render({
  templateId: 'clx8m2k3p0002abcd1234efgh',
  modifications: { title: '5 ways to brew better coffee', 'page2@title': '1. Grind just before brewing' },
  response: { format: 'jpeg', quality: 90 },
});
carousel.data.content; // ['https://…-p1.jpg', 'https://…-p2.jpg', 'https://…-p3.jpg']

// A library template by its slug, as a PDF of pages 1 and 2, with links that work for an hour.
await client.render({ templateId: 'tool-quote-card-paper', response: { format: 'pdf', includePages: [1, 2] }, expiresIn: 3600 });

// Smart Resize: one size …
await client.render({ templateId, response: { format: 'png', size: 'story' } });
// … or up to 50 in one call (content is one entry per size; a template with 5 pages takes 10 sizes).
const sized = await client.render({ templateId, response: { format: 'png', sizes: ['original', 'story', '1200x630'] } });
sized.data.content; // [{ size: 'original', width, height, url }, { size: 'story', … }, …]
sized.data.urls;    // every file's link in one list

// AVIF: the smallest images, for web pages (social platforms don't take them).
await client.render({ templateId, response: { format: 'avif' } });

// Name the files, and give a PDF its title, author and keywords.
await client.render({
  templateId,
  response: { format: 'pdf', name: 'Invoice 1042', pdf: { title: 'Invoice 1042', author: 'Acme Ltd', keywords: ['invoice'] } },
});

// For a print shop: 3 mm of bleed past the cut on every side, and marks that show where to cut.
await client.render({ templateId, response: { format: 'pdf', pdf: { dpi: 300, bleed: '3mm', cropMarks: true } } });
// It wants no fonts in the file? Draw the text as shapes (it can't be selected or searched any more).
await client.render({ templateId, response: { format: 'pdf', pdf: { bleed: '3mm', outlineText: true } } });

// Translate every text layer with AI (AI credits; cached per text and language).
await client.render({ templateId, translate: true, lang: 'es', translateNote: 'real estate listing', ai: { onError: 'fallback' } });
// `lang` on its own is free: it changes no text, but uppercase and line breaks follow the language.
await client.render({ templateId, lang: 'tr' });

// Any content shape, flattened to a list of URLs.
import { fileUrls } from 'jamframe';
fileUrls(sized.data.content);
```

Credits: 1 per image or PDF page (per size with `sizes`), 1 per second of
video, charged only when the render succeeds. File links work for
`expiresIn` seconds (5 minutes by default, at most 7 days; `data.expiresAt`
says until when).

**Experimental, PDF only:** `response.cmyk` (`true`, or `{ profile: 'gracol2013' }`)
converts the colours to CMYK for print, and `response.compress` (`true`, or
`{ preset: 'printer' }`) makes the file smaller. Their options and output may
still change.

### Tables

A table's key takes its rows: a list of objects keyed by column, or text with
one row per line and cells split by `|`. `GET /designs/{id}` lists a table as
a parameter of type `table`, with its `columns` and sample `rows`. A table can
add pages for long lists, and its columns can work values out with formulas,
like the library invoices' amounts from `qty * rate`.

```ts
// A library invoice: the items go into its table; it adds pages when they don't fit.
await client.render({
  templateId: 'doc-invoice',
  modifications: {
    client: 'Corner Café',
    currency: 'EUR',
    items: [
      { description: 'Menu board redesign', qty: 1, rate: 450 },
      { _row: 'group', description: 'Photos' },
      { description: 'Retouching', _indent: 1, qty: 30, rate: 8 },
    ],
    total: '€690.00',
  },
  response: { format: 'pdf' },
});
```

`_row: 'group'` makes a heading across the table, `_row: 'subtotal'` a bold
row with a line above, and `_indent` (1 to 3) moves a row in. At most 500 rows.

A repeating group (a product card, a team member, an address label) draws its
layers once per item. Its key takes the items like a table's key takes rows,
an object per item keyed by field (`{{ row.name }}` in the group's texts).
`GET /designs/{id}` lists it as a `table` parameter with `repeat: true`.

```ts
await client.render({
  templateId,
  modifications: {
    products: [
      { name: 'Boston fern', price: 12, photo: 'https://example.com/fern.jpg' },
      { name: 'Snake plant', price: 18, photo: 'https://example.com/snake.jpg' },
    ],
    'photo.autoCrop': true,
  },
});
```

### The file itself

`renderFile()` gives you the file's bytes instead of a link. Nothing is
stored. It works for one image or one PDF.

```ts
import { writeFile } from 'node:fs/promises';

const file = await client.renderFile({ templateId, response: { format: 'pdf', name: 'invoice-1042' } });
await writeFile(file.fileName ?? 'render.pdf', file.data); // file.data is a Buffer
file.contentType; // 'application/pdf'
file.fileName;    // 'invoice-1042.pdf' (without a name: the render id)
file.renderId, file.credits, file.pages, file.durationMs, file.warnings;
```

A render that would make more than one image is a `BadRequestError`: pick
one page with `includePages`, or render a PDF. Videos can't be sent this way.
`response.pdf.dpi` sets a PDF's paper size: a 2480×3508 design with
`dpi: 300` prints as A4.

### Videos and render jobs

```ts
// Simplest: render() waits. The API answers an MP4 within 90 s, or hands
// back a job, which render() then polls (up to waitTimeoutMs).
const video = await client.render(
  { templateId, modifications: { audio: 'https://example.com/upbeat.mp3', 'audio.volume': 0.6 }, response: { format: 'mp4' } },
  { waitTimeoutMs: 10 * 60_000, onProgress: (job) => console.log(job.progress) },
);
video.data.content;  // the MP4 URL
video.data.duration; // seconds

// A template's voiceover script says this render's values ({{price}}), in
// another voice here. 'voiceover' sends new words: a paragraph per page.
await client.render({ templateId, modifications: { price: '$29', 'voiceover.voice': 'Puck' }, response: { format: 'mp4' } });

// Also 'mov' and 'mkv' (the same video in another kind of file), 'webm' and 'gif'. Optional: frameRate, quality, length, from / to,
// splitPages (one video per page: content is a list, durations each length)
// and transition (one transition between every page, or 'none').
await client.render({ templateId, response: { format: 'gif', splitPages: true, length: 3, transition: 'fade' } });

// Queue it and get the job id at once …
const { jobId } = await client.renderAsync({
  templateId,
  response: { format: 'mp4', subtitles: 'vtt' },
  webhookUrl: 'https://hooks.example.com/render-done', // optional callback when it ends
  tag: 'order-1042', // optional: your own text, returned as the job's tag
});

// … poll it yourself …
const job = await client.renderJobs.get(jobId);

// … or wait for it (polls after 1 s, then 1.5× longer each time, at most 5 s apart).
const done = await client.renderJobs.wait(jobId, { timeoutMs: 10 * 60_000 });
done.result.content;

// Queue and wait in one call.
const finished = await client.renderAndWait({ templateId, response: { format: 'png' } });
```

A failed job throws `RenderJobFailedError` (`.code`, `.message`, `.job`; it
cost nothing). Waiting longer than `timeoutMs` throws `WaitTimeoutError`
(`.jobId`, `.lastJob`); the job keeps running and can be waited on again.

#### Tag a job

Send `tag` (up to 1,024 characters, such as your order id) with a render job.
It comes back as `job.tag` in `renderJobs.get()`, in the job list, in the
`webhookUrl` callback and in `render.*` webhook events. It's `null` when you
didn't send one. Only render jobs take it (`async`, or a video): a
synchronous image or PDF render with a `tag` is a `BadRequestError`.

#### List jobs

```ts
// One page, newest first. Filter by status: queued, running, succeeded, failed or canceled.
const { jobs, pagination } = await client.renderJobs.list({ status: 'queued', limit: 50 });

// Every job, page after page.
for await (const job of client.renderJobs.iterate({ status: 'failed' })) console.log(job.id, job.tag, job.error);
```

#### Cancel a job

```ts
const canceled = await client.renderJobs.cancel(jobId); // canceled.status === 'canceled'
```

You can cancel a job only while it's `queued`. Nothing is rendered and
nothing is charged. A job that already started or ended throws a
`ConflictError`. The `webhookUrl` callback gets `render.canceled`; webhook
subscriptions get no event.

Waiting on a canceled job (`renderJobs.wait()`, `renderAndWait()`) throws
`RenderJobCanceledError` (`.job`). A status this SDK version doesn't know
throws an `SDKError` at once, so a wait never hangs on it.

The `webhookUrl` callback is not signed: treat it as a hint and fetch the
job with your key, or subscribe to the signed `render.completed` and
`render.failed` events instead (see [Webhooks](#webhooks)).

### Save to your own storage

`response.storage` also saves the files to your own S3 or R2 bucket, Azure
Blob Storage container or Google Drive folder. Add the connection once on
the app's **Storage** page, then name it in a render. The files still get
their usual links.

```ts
const { data } = await client.render({
  templateId,
  response: { format: 'pdf', name: 'Invoice 1042', storage: { connection: 'sc4f1d0c3a9b2e7f6a1c5d8e09', folder: 'invoices/2026' } },
});
data.storage; // { connection, provider: 's3', status: 'succeeded', files: [{ path: 'invoices/2026/Invoice-1042.pdf', url }] }

// Find the connection ids (the API never returns their secrets).
const connections = await client.storageConnections.list(); // [{ id, name, provider, folder, … }]
const connection = await client.storageConnections.get(connections[0]!.id);
```

Without `folder`, files go to the connection's own folder (`''` is the top
of the bucket). It works with every response type, with `sizes`, with render
jobs (`job.result.storage`) and with `renderFile()`. An unknown connection
is a `BadRequestError` before anything renders. A failed upload never fails
the render: `storage.status` is `failed`, `storage.error` says why, and
`warnings` has a line about it (with `renderFile()`, only the warning).

## Render log

```ts
const { renders, totals } = await client.renders.list({ status: 'failed', designId: templateId, limit: 20 });
totals.creditsRemaining; // this period, null when unlimited
for await (const render of client.renders.iterate()) console.log(render.id, render.outputs);

// One render by id (the `renderId` of a render, or of a job's `result`).
const render = await client.renders.get(data.renderId);
render.status, render.credits, render.outputs; // [{ url, page, expiresAt }, …]
render.filesExpireAt; // when the files are deleted (Data retention, 90 days by default)

// Delete the files now. The render stays in the log, with filesDeleted: true.
await client.renders.deleteFiles(render.id);
```

## Signed URLs

```ts
const signed = await client.signedUrls.create({
  templateId,
  modifications: { title: 'How we cut render times in half' },
  response: { format: 'png' },
  expiresIn: 30 * 24 * 3600,
});
signed.data.url; // https://api.jamframe.com/r/s/….png: renders when opened, cached afterwards

await client.signedUrls.rotateKey(); // every signed URL made so far stops working
```

## Workflows

Workflows render a template for each row of a Google Sheet, a CSV or XLSX
file, an Airtable table, a Notion database or a webhook, and deliver the
files. Build them in the app (or with `workflows.create()`), then run them
from code.

```ts
const workflows = await client.workflows.list();

// Run one and wait for it to end; each row costs render credits.
const run = await client.workflows.runAndWait(workflows[0]!.id, { maxRows: 2 }); // a test run
run.status;                       // 'succeeded', 'partial', 'failed' or 'canceled' (check it: a failed run doesn't throw)
run.rows.map((row) => row.urls);  // each row's files

// A webhook-payload source: send the rows yourself.
await client.workflows.run(workflowId, { payload: [{ Quote: 'Stay curious', Author: 'Ada' }] });

for await (const r of client.workflows.runs.iterate(workflowId)) console.log(r.id, r.status);
await client.workflows.runs.cancel(workflowId, runId);
await client.workflows.update(workflowId, { status: 'active' }); // turns on its schedule or trigger
```

## Social posts

Accounts are connected in the app, which shows the networks you can
connect. Each account a post goes to spends posting credits, a monthly pool
apart from render credits (`targets[].credits` says what each spent); a
template render costs the usual render credits.

```ts
const accounts = await client.social.accounts.list();
const linkedin = accounts.find((a) => a.platform === 'linkedin' && a.status === 'active');

const { post, checks } = await client.social.posts.create({
  templateId,
  modifications: { title: 'Spring sale' },
  response: { format: 'jpeg' },
  accounts: [linkedin!.id],
  caption: 'Spring sale starts today #sale',
  scheduledAt: '2026-11-10T09:00',
  timezone: 'Europe/Paris',
  // options: { pinterest: { boardId, link }, threads: { replyControl: 'followers_only' }, tiktok: { draft: true }, buffer: { mode: 'next' } }
});

const latest = await client.social.posts.get(post.id);
latest.targets.map((t) => [t.platform, t.status, t.permalink]);

// Change a scheduled post or a draft: what you leave out stays. `scheduledAt: null` posts it now.
await client.social.posts.update(post.id, { scheduledAt: '2026-11-12T09:00', timezone: 'Europe/Paris' });

await client.social.posts.cancel(post.id);
await client.social.posts.retry(post.id); // or { targetId } for one account
for await (const p of client.social.posts.iterate({ status: 'attention' })) console.log(p.id);
```

A first comment goes up right after the post, for example with a link. LinkedIn
accounts can always have one. A Facebook Page can only when its account's
`firstComment` is `true` (it was connected with permission to comment), so
check that first:

```ts
const page = accounts.find((a) => a.platform === 'facebook' && a.firstComment);
if (page) {
  await client.social.posts.create({
    renderId,
    accounts: [page.id],
    caption: 'Spring sale starts today',
    options: { facebook: { firstComment: 'Shop the sale: https://example.com/sale' } }, // or linkedin, linkedin_page
  });
}
```

If the comment can't be posted, the post still goes out, with a warning in
`targets[].warnings`.

If any account can't take the post, nothing is created and a
`BadRequestError` lists every problem in `err.detail.targets`.

### Analytics

```ts
const range = { from: '2026-10-01', to: '2026-10-31', platform: ['instagram', 'linkedin'] };
const overview = await client.social.analytics.overview(range);
overview.totals.impressions, overview.change.engagement; // change in % from the period before
const { days } = await client.social.analytics.daily(range);
const { topPosts, bestTimes } = await client.social.analytics.insights(range);
bestTimes.bestWeekday?.name, bestTimes.bestHour;
```

A metric is `null` when the platforms in scope don't report it.

## AI tools

```ts
// Cut the subject out of a picture (a URL or a file); a transparent PNG in your brand library. 1 AI credit.
import { readFile } from 'node:fs/promises';
const cutout = await client.ai.removeBackground({ file: await readFile('product.jpg'), filename: 'product.jpg' });
await client.render({ templateId, modifications: { photo: cutout.url } });

// Subtitles from speech (a URL or a file, up to 100 MB). 1 AI credit per minute of audio.
const subs = await client.ai.transcribe({ url: 'https://example.com/voiceover.mp3', style: 'short' });
await client.render({ templateId, modifications: { subtitles: subs.cues }, response: { format: 'mp4' } });

// Whether AI is available, the prices and your AI credits this period. Free.
const { credits } = await client.ai.status();
```

`file` takes a `Buffer`, a `Uint8Array`, an `ArrayBuffer` or a `Blob`/`File`.

## Webhooks

```ts
const { subscription, signingSecret } = await client.webhooks.subscriptions.create({
  url: 'https://example.com/jamframe-webhook',
  events: ['render.completed', 'render.failed', 'social.post.published', 'workflow.run.completed'],
});
// Store signingSecret now: it is shown once. rotateSecret(id) issues a new one.
await client.webhooks.subscriptions.test(subscription.id, 'render.completed');
await client.webhooks.subscriptions.delete(subscription.id);
```

Verify deliveries against the **raw** body (re-serialised JSON has different
bytes). With Express:

```ts
import express from 'express';
import { constructWebhookEvent, WebhookSignatureError } from 'jamframe';

const app = express();
app.post('/jamframe-webhook', express.raw({ type: 'application/json' }), (req, res) => {
  let event;
  try {
    event = constructWebhookEvent(req.body, req.headers, process.env.JAMFRAME_WEBHOOK_SECRET!);
  } catch (err) {
    if (err instanceof WebhookSignatureError) return res.sendStatus(400);
    throw err;
  }
  // Deliveries are at-least-once: deduplicate on the X-Webhook-Delivery header.
  switch (event.type) {
    case 'render.completed':
      console.log(event.data.result?.content);
      break;
    case 'social.post.published':
      console.log(event.data.target.permalink);
      break;
    case 'workflow.run.completed':
      console.log(event.data.workflowName, event.data.rowsSucceeded);
      break;
  }
  res.sendStatus(204);
});
```

`verifyWebhookSignature(rawBody, headersOrSignature, secret)` returns a
boolean instead. Both take the header value or the request's headers
(`Headers`, Node's `req.headers` or a plain object), a list of secrets while
you rotate, and `{ toleranceSeconds }` (default 300). `signWebhookPayload`
makes a signature for testing your endpoint.

## Errors

Every API error is an `APIError` with `status`, `code` (the envelope's
`error` field, e.g. `QUOTA_EXCEEDED`; also readable as `.error`), `message`
(safe to show) and `detail`:

| Status | Class | Codes |
| --- | --- | --- |
| 400 | `BadRequestError` | `VALIDATION_ERROR`, `INVALID_REQUEST`, `WEBHOOK_URL_INVALID` |
| 401 | `AuthenticationError` | `MISSING_API_KEY`, `INVALID_API_KEY`, `EXPIRED_API_KEY` |
| 402 | `PaymentRequiredError` | `QUOTA_EXCEEDED`, `WORKSPACE_QUOTA_EXCEEDED`, `AI_CREDITS_EXCEEDED`, `PLAN_LIMIT_EXCEEDED`, `WEBHOOK_LIMIT_REACHED` |
| 403 | `PermissionDeniedError` | `ORG_ON_HOLD`, `ORG_SUSPENDED` |
| 404 | `NotFoundError` | `NOT_FOUND` |
| 409 | `ConflictError` | `CONFLICT` |
| 422 | `UnprocessableEntityError` | a media or subtitle URL that won't load; `AI_CONTENT_REFUSED`, `AI_BAD_REQUEST` (nothing charged) |
| 429 | `RateLimitError` | `RATE_LIMITED`, `AI_RATE_LIMITED`; `.retryAfter` in seconds |
| 5xx | `InternalServerError` | `INTERNAL`, `AI_BAD_OUTPUT`, `AI_UPSTREAM_ERROR`, `AI_UNAVAILABLE`, `VIDEO_UNAVAILABLE`, `AI_TIMEOUT` (an error body that isn't JSON gives `HTTP_<status>`) |

Others: `APIConnectionError` (no answer), `APITimeoutError` (a subclass:
over `timeoutMs`), `RenderJobFailedError`, `RenderJobCanceledError`, `DesignJobFailedError`,
`WaitTimeoutError`, `WebhookSignatureError`. All extend `SDKError`.

```ts
import { PaymentRequiredError } from 'jamframe';
try {
  await client.render({ templateId });
} catch (err) {
  if (err instanceof PaymentRequiredError) console.log('Out of credits:', err.detail);
  else throw err;
}
```

## Retries

- **429** is retried on every call, renders included: the API's rate
  limiter answers before anything runs. The client waits `Retry-After` (or
  the envelope's `detail.retryAfter`); if that's longer than
  `maxRetryDelayMs` it throws the `RateLimitError` instead.
- **5xx, network errors and timeouts** are retried only for idempotent
  calls: `GET`, `DELETE`, `POST /auth`, `POST /signed-urls` (signing stores
  nothing), and workflow, template and brand library updates. Never for a
  render, an AI call, a social post or a change to one, a copy, an upload, a
  workflow run, a cancel or retry, a key rotation or a webhook
  change: a 502 may hide work that ran and was charged.
- Backoff: 0.5 s, 1 s, 2 s … capped at 8 s, with jitter (50–100 % of the
  delay). `maxRetries` (default 2) counts retries after the first attempt.

## Anything else

`client.request(method, path, { query, body })` sends any v1 call with the
same auth, errors and retries, for endpoints this version doesn't wrap.

## Development

```sh
npm install
npm run typecheck
npm test          # node:test against a scripted local mock server
npm run build     # dist/ (ESM + .d.ts)
```

`test/spec.test.ts` checks the SDK against the API spec in
[`spec/openapi.yaml`](spec/openapi.yaml): every endpoint has a method (or is
skipped on purpose), and the types have exactly the spec's fields and enum
values. `npm run spec:update` downloads the live spec; CI does that every
Monday, so a new API feature shows up as a failing check.

The live smoke test runs against a real API and is skipped unless
`JAMFRAME_SMOKE_API_KEY` is set (`JAMFRAME_SMOKE_BASE_URL` defaults to
`http://localhost:3100`). It spends 2 credits (two one-page PNG renders of a
library template), posts to a sandbox social account only if the workspace
has one, reads AI status, workflows and analytics, and creates and deletes a
webhook subscription:

```sh
JAMFRAME_SMOKE_API_KEY=jf_live_… JAMFRAME_SMOKE_BASE_URL=https://api.jamframe.com npm run test:smoke
```

## Releasing

1. Update `version` in `package.json` and `src/version.ts` (a test checks
   they match) and add the release to [CHANGELOG.md](CHANGELOG.md).
2. Commit, then tag the commit with the bare version (`0.1.1`) and push the
   tag, or create a GitHub release with that tag.
3. [`publish.yml`](.github/workflows/publish.yml) runs the checks and
   publishes to npm with provenance, through npm trusted publishing.

## License

[MIT](LICENSE)
