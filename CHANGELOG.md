# Changelog

## 0.1.12

- Images as AVIF: `format: 'avif'` makes the smallest files at the same
  quality, for web pages. `signedUrls.create` take it too. An AVIF can be at most
  20 megapixels, and social platforms don't take them.
- Videos as MOV and MKV: the same video as the MP4, for programs that ask for
  one of these files.
- Up to 50 sizes in one call: `response.sizes` takes 50 sizes instead of 10, and
  a call makes at most 50 pages in all (pages × sizes). `RenderOutputFile.size`
  says which size a file in the render log was made at.

## 0.1.11

- PDFs for a print shop: `response.pdf` takes `outlineText`, which draws the
  text as shapes, so that the file has no fonts.

## 0.1.10

- Templates: `designs.duplicate` copies one of your templates or a library
  template, `designs.update` renames it or moves it to another folder, and
  `designs.delete` deletes it for good.
- Brand library: `client.assets` lists, uploads (a file or a public URL),
  changes and deletes your logos, pictures, videos, audio and fonts, and
  `assets.createColor` adds a named color. `BrandAsset` has `hex` for colors,
  and `family`, `weight` and `style` for fonts.
- Social posts: `social.posts.update` changes a scheduled post or a draft: its
  time, caption, accounts or picture. `SocialPostInput.scheduledAt` can be
  `null`, which takes the time off.
- PDFs for a print shop: `response.pdf` takes `bleed` (such as `'3mm'`) and
  `cropMarks`.
- Styled words: a text value can have HTML tags (`Save <b>50%</b> today`), or
  `**words**` on a layer with styled words. It comes from the API; documented
  in the README.

## 0.1.9

- Folders: `designs.list` and `designs.iterate` take `folder`, the name
  (ignoring case) or id of a folder on the app's Templates page, and return
  only the templates in it. It works with your own templates, not with
  `source: 'library'`. A folder that doesn't exist is a `NotFoundError`, whose
  message names your folders.
- `Design.folder` (`DesignFolder`: `id`, `name`) is the folder a template is
  in, or `null`. `designs.list`, `iterate` and `get` have it; webhook events
  leave it out.

## 0.1.8

- Facebook first comment: `options.facebook.firstComment`
  (`FacebookPostOptions`, up to 1,250 characters) is posted as the Page's
  comment right after the post. It works only for Pages whose account has
  `firstComment: true`. If it can't be posted, the post still goes out, with a
  warning.
- `SocialAccount.firstComment`: whether posts to the account can have a first
  comment. Always `true` for LinkedIn; for a Facebook Page, `true` when it was
  connected with permission to comment.
- Long text: `warnings` also says when a value is too long for its text box,
  and about how many characters fit. `shrinkToFit` text that would still be cut
  off now goes below `minFontSize`, down to 12 px. Both come from the API;
  documented in the README.

## 0.1.7

- Threads: `SocialPlatform` has `threads` (a Threads profile), with its
  options (`ThreadsPostOptions`: `altText`, `replyControl`, `topicTag`,
  `aiGenerated`) and its own caption in `captions.threads`.
- Repeating groups: `TemplateParameter.repeat` is `true` for a repeating
  group, listed as a `table` parameter whose `columns` are its fields. Its key
  takes a list of items, an object per item keyed by field.
- `photo.autoCrop` (any image key): `true` crops this render's picture around
  its faces and main subject. Documented in the README and the
  `Modifications` type.

## 0.1.6

- Posting credits: `SocialPostTarget.credits` is what each account's post
  spent (`null` before it goes out, or when a failed or canceled post gave
  them back), and `SocialTargetIssues.credits` is what it will spend.

## 0.1.5

- `TemplateParameter` has the type `voiceover`: a video template's voiceover
  script, which each render fills with its values. `voiceover` replaces the
  script for one render (`null`: no voice); `voiceover.voice` and
  `voiceover.speed` change the voice and its speed.

## 0.1.4

- Tables: a modification value can be a list of rows for a table key
  (`TableRow`: an object keyed by column, with `_row` and `_indent`, or the
  cells in column order). A table's key also takes text, one row per line.
- `TemplateParameter` has the type `table`, with `columns` (`TableColumnInfo`:
  key, title, and `image` or `qr` for picture and QR code columns) and the
  sample `rows`.

## 0.1.3

- Save renders to your own storage: the new response option
  `storage: { connection, folder? }` also saves the files to an S3 or R2
  bucket, an Azure Blob Storage container or a Google Drive folder. It works
  with every response type, with `sizes`, with render jobs and with
  `renderFile()`.
- The answer's `storage` says what was saved and where: the connection, the
  provider, `succeeded` or `failed`, and each file's path and link. A failed
  upload never fails the render. You get `status: "failed"`, the reason in
  `error`, and a warning. With `renderFile()`, you get only the warning.
- `storageConnections.list()` and `storageConnections.get(id)` read your
  storage connections (`GET /storage-connections`), so you can find their
  ids. You add connections on the app's Storage page. The API never returns
  their secrets.
- New types: `StorageOptions`, `StorageResult`, `StorageProvider` and
  `StorageConnection`.

## 0.1.2

- `AiStatus.credits.oneTime`: true on the Free plan, whose AI credits are
  given once and don't renew at `periodEnd`.
- Data retention: `renders.deleteFiles(id)` deletes a render's stored files
  now (`DELETE /renders/{id}/files`). The render log's items have
  `filesExpireAt` (when the files are deleted, 90 days by default) and
  `filesDeleted`. On paid plans that keep files longer than 8 days, renders
  have `permanentUrls` and log files a `permanentUrl`: links that work for as
  long as the file is kept.
- Workflows: a `notion` source (rows from a Notion database) and a
  `notion_update` step that writes each render back to its Notion row.
- Videos: the formats `webm` and `gif`, and the response options
  `frameRate`, `length`, `from`, `to`, `splitPages` and `transition` (one
  transition between every page, or `none`). `quality` now works for videos
  too. With `splitPages`, the answer's `durations` gives each video's length.
  Subtitle cues can carry `words` (`{ start, end }` for each word), and
  `subtitles: "auto"` makes the subtitles from the video's own sound.
- File names and PDF info: `response.name` names the files (the answer's
  `name` is the cleaned name). `response.pdf` sets a PDF's `title`,
  `author`, `subject` and `keywords`, and `dpi` sets its paper size.
- `renderFile()`: renders one image or a PDF and returns the file itself
  (`response.type: "file"`): the bytes as a `Buffer`, the content type, the
  file name, and the render's id, credits, pages, time, AI credits and
  warnings from the `X-Render-*` headers. `render()` now refuses
  `response.type: "file"` before sending, and points to `renderFile()`.
- Render jobs: `renderJobs.list()` and `iterate()` (`GET /render-jobs`, with
  a `status` filter), and `renderJobs.cancel(id)` for a job that is still
  queued. A job has a `tag` (your own text, sent with the render request;
  `null` when none) and can end `canceled`. The `webhookUrl` callback can be
  `render.canceled`.
- `renderJobs.wait()` and `renderAndWait()` keep polling only while a job is
  `queued` or `running`. A canceled job throws the new
  `RenderJobCanceledError`; a status this version doesn't know throws an
  `SDKError` at once, instead of waiting until the timeout.
- `lang` works on its own (free: uppercase and line breaks follow the
  language), and `translateNote` tells `translate` what the design is about.

## 0.1.1

No code changes. The first version published through npm trusted publishing:
no npm token is used, and every version carries a signed provenance statement.

## 0.1.0

The first release.

- Render templates to PNG, JPEG, WebP, PDF and MP4: carousels, Smart Resize
  (one size or several), translation, link lifetimes (`expiresIn`), and the
  experimental PDF options `cmyk` and `compress`.
- Render jobs: `renderAsync`, `renderAndWait`, `renderJobs.get` and `wait`.
- Templates: list, search and get your own and the template library's;
  design new ones with AI (`designs.generate`, `generateAsync`, `designJobs`).
- The render log, signed render URLs.
- Workflows: list, get, create, update, delete, run (and wait), runs, cancel,
  a new incoming webhook URL.
- Social: accounts, posts (create, list, get, cancel, retry) and analytics
  (overview, daily, insights).
- AI tools: remove a background, transcribe speech into subtitles, AI status.
- Webhook subscriptions, and signature checks for deliveries
  (`constructWebhookEvent`, `verifyWebhookSignature`).
- Typed errors, retries for rate limits and safe calls, no runtime dependencies.
