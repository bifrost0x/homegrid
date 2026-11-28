# API contract

All JSON endpoints return the resource directly (arrays for lists), errors `{ "error": { "code": "validation", "message": "..." } }`. IDs are numeric. PATCH applies the fields present in the body to the stored resource: omitted fields keep their stored values, so a full editable resource still replaces every field. POST fills omitted fields with defaults (`category_id` 1, `open_in_new_tab` true, `favorite` false, `icon_color` auto). Empty DELETE responses are 204. Validation errors name the field; name, description and title limits count UTF-8 bytes (application name 100, description 500, category name 80, title 100), and tabs, line breaks and other control characters in names are replaced by spaces. Import validation errors name the entry, for example `Application 3 ("Grafana"): enter a valid hostname and port (1–65535)`. Conflict (409) messages are plain sentences. Hostnames follow browser rules: letters, digits, hyphens (also at the start or end of a label), underscores and internationalized names.

App: `{id,name,url,description,icon,category_id,sort_order,open_in_new_tab}`. Category: `{id,name,sort_order,collapsed}`. Default category id 1, name General, cannot be deleted.

Applications additionally include `favorite:boolean` (default false), persisted
by migration 002 and carried through create/update/export/import. Older backup
files without the field remain supported. The default category can be renamed;
its protected identity remains ID 1.

Settings: `{title,theme,accent,density,radius,background,blur,show_descriptions,design,wallpaper,custom_accent,background_strength,content_width,columns,group_columns,card_style,status_checks,web_search,web_search_url}`.
`status_checks` is a boolean, false when omitted. `web_search` is empty (off),
duckduckgo/startpage/brave/google/bing, or custom; `web_search_url` is empty or
an HTTP(S) URL without credentials of at most 2048 bytes containing exactly one
`%s` after the host, required when `web_search` is custom. The browser opens web searches
directly; the server never contacts a search engine.

Authenticated GET `/api/status` returns `{enabled,statuses}`. While
`status_checks` is false it contacts nothing and returns `{enabled:false,statuses:{}}`.
Otherwise `statuses` maps each application ID (as a string) to `up`, `down` or
`unknown`. Each URL is checked with one HEAD request to its scheme, host and
path (the query string is not sent), cached for one minute;
gateway errors (502, 503, 504) and connection failures are `down`, refused
addresses, unsupported URLs, example cards and unfinished checks are `unknown`.
Theme is system/light/dark; accent sage/blue/amber/rose/violet/cyan; density
comfortable/compact; radius rounded/square; background empty or a validated
`/uploads/id.ext` image path; blur and show_descriptions are booleans.
Design is the surface palette: homegrid/porcelain/dune/terracotta/rosewood/lavender/
forest/lagoon/arctic/midnight/aurora/ember/graphite/paper/nord/mocha/slate/sakura.
Wallpaper is none, one of the twelve photo IDs (the first twelve palette IDs), or a
gradient: gradient-dawn/meadow/tide/sand/blossom/mist/dusk/nebula/boreal/ember/
deepsea/carbon. Custom_accent is
empty or `#RRGGBB` (case-insensitive hex). Background_strength is
subtle/balanced/vivid; content_width focused/standard/wide/full; columns
auto/2/3/4/5/6; group_columns auto/1/2/3; card_style cards/tiles/list. All eight new
fields are strings. Omitted or empty new fields normalize to
homegrid/none/empty/subtle/standard/auto/1/cards respectively on reads, saves,
and version-1 backup import/export. Migration 005 stores group_columns auto for
new installations (no administrator yet and no stored value); existing settings
are not rewritten. Reading or exporting legacy settings does
not rewrite their stored JSON. Existing custom background uploads are preserved.
Unsupported enum values or custom accent formats return validation errors before
writes; uploaded backgrounds remain subject to the existing path validation.

GET /api/auth/session returns `{setup_required,authenticated,username,csrf_token}`. When authenticated csrf_token is supplied and mutations include X-CSRF-Token. Login/setup POST `{username,password}` returns same session object and sets cookie. Public session query returns a pre-auth CSRF token cookie and response; setup/login must send X-CSRF-Token too. All browser requests use same-origin credentials. POST logout requires token.
Sessions slide: an authenticated request that is not an `/api/auth/` mutation
and does not carry `X-HomeGrid-Background: 1` (sent by the dashboard's
periodic undo and status polls) extends the session to seven days from now, at most 30 days after sign-in, and
renews the cookie. Expiry writes happen at most once per hour per session.
Sessions older than 30 days are invalid regardless of their stored expiry.

CRUD /api/apps and /api/categories as specified. PUT /api/apps/reorder and /api/categories/reorder body `{ids:[...]}` containing ALL IDs of that resource. Application reorder also accepts optional `move:{id,category_id}` to move one application to an existing category and assign the complete order atomically with one persisted undo record. Invalid/incomplete IDs or unknown categories return 400 without changing state. Ordinary app edits can still change category via PATCH. Changing `category_id` through PATCH places the application last in its new category; deleting a category moves its applications to the end of General in their previous order. Category collapsed saved by PATCH. GET/PATCH /api/settings.

Successful application DELETE, resource reorder and settings PATCH advertise a
persisted undo token in `X-HomeGrid-Undo` without changing their existing response
statuses or bodies. Unchanged settings/order do not create records. Authenticated
GET `/api/undo` returns up to ten available `{token,label,expires_at}` records,
newest first; expiry is RFC3339 UTC. POST `/api/undo` accepts `{token}` and requires
CSRF. It restores and consumes the record atomically, returns `{ok:true}`, or 409
if expired, replayed or conflicting. Tokens expire after 30 minutes; at most 1000
records are retained. Records are not part of configuration exports.

Authenticated, CSRF-protected POST `/api/examples` returns `{ok:true}` after seeding
four clearly marked example applications only if there are no applications.
Nonempty/repeated seed requests return 409. Settings, accounts and sessions are
preserved. `example.homegrid.invalid` URLs identify configuration-only examples;
the UI does not navigate to them. `service:<id>` icons accept only the bundled service
logo IDs generated into `internal/store/service_icons_gen.go`, including
`service:jellyfin` and `service:nextcloud`.

POST /api/icons/discover `{url}` asks the service at that HTTP(S) URL for its advertised icon (page links, web manifest, `/apple-touch-icon.png`, `/favicon.ico`); every request and redirect stays on the entered hostname and port, except that an `http` URL may continue over `https` on any port of the same hostname, stores a re-encoded PNG and returns `{url, title}` (201); `url` works like an upload path and `title` is the page title (may be empty). Errors: 400 invalid URL, 404 `not_found` when no usable icon exists, 502 `unreachable` when the service cannot be contacted or its address is refused.
Authenticated GET `/api/uploads/unused` returns `{files:[{name,url,size,modified}]}`:
stored images older than 24 hours that no application icon, settings value or
unexpired undo record references. CSRF-protected POST `/api/uploads/cleanup`
`{names:[...],confirm:true}` deletes the listed names that are still unused at
that moment, ignores everything else and returns `{deleted}`. References are
read and files deleted in one database transaction, so no concurrent save,
import or undo can start using a file while it is removed.
Authenticated GET `/api/diagnostics` returns `{untrusted_proxy}`: the peer
address when the request carries forwarding headers from a peer outside
`HOMEGRID_TRUSTED_PROXIES`, otherwise empty.
POST /api/uploads multipart form field file returns `{url}`. PNG/JPEG/WebP <=5MB, max 16 million pixels, authenticated serving /uploads/. Uploads are processed one at a time (another concurrent upload gets 429); 16-bit images are stored with 8 bits per channel and CMYK JPEGs as RGB. Icons: `builtin:server`, `builtin:cloud`, `builtin:database`, `builtin:film`, `builtin:music`, `builtin:home`, `builtin:shield`, `builtin:code`, `builtin:globe`, `builtin:folder`, `builtin:network`, `builtin:hard-drive`; `favicon` for browser-only URL-origin favicon; or upload URL. No arbitrary icon URL.

GET /api/export returns `{version:1,apps:[...],categories:[...],settings:{...}}`. POST /api/import/preview body is raw backup JSON or Homarr-derived `{apps:[{name,url,category,icon,description}]}` (`description` optional; the frontend converts Homepage, Homer and Dashy YAML into this list); returns `{apps:number,categories:number,duplicates:number}`. POST /api/import/apply body `{data:<same parsed JSON>,mode:"merge"|"replace",confirm:true}`; returns `{imported:number}`. Replace preserves admin and sessions and applies the backup's settings. Merge
adds applications and categories, skips duplicate normalized URLs (scheme and
host case, default port, trailing slash and plain `#anchor` fragments are
ignored; route fragments such as `#/…` or `#!…` are kept) and leaves the
current settings unchanged, so a foreign backup cannot change the web search
address or enable status checks.

Health GET /api/health returns `{status:"ok",version,commit}`. Never exposes sensitive config.

POST `/api/auth/password` accepts `{current_password,new_password}`. It requires
an authenticated session, matching origin and CSRF token, and uses bounded
password-work concurrency and rate limiting. The new password must contain
12–1024 UTF-8 bytes. Incorrect current passwords and invalid changes return 400;
missing sessions return 401. Success atomically replaces the password hash,
invalidates all old sessions and creates a replacement session for the current
browser, returning the standard session object plus a rotated cookie/CSRF token.
Concurrent changes compare the verified hash and session inside the transaction.

Applications additionally include `icon_color`, one of `auto`, `sage`, `blue`,
`amber`, `rose`, `violet`, `cyan`. Migration 003 adds default `auto`. Omitted or
empty values in older requests/imports normalize to `auto`; unsupported values
return 400 before writes. All CRUD, ordering and backup paths preserve colors
and favorites. Built-in icon IDs are the `builtin:` identifiers in
`frontend/src/catalog.ts`, validated by `store.ValidIcon`; arbitrary icon URLs
remain disallowed.

Only embedded JS/CSS negotiate cached gzip delivery. Responses vary on
Accept-Encoding; explicit q=0 is respected. HEAD uses the selected representation
length without a body, and byte-range requests use identity. A static request
that forbids both available representations returns 406. HTML, APIs, exports and
uploads are never compressed by this feature.

Caching: content-hashed files under `/assets/` are served with
`Cache-Control: public, max-age=31536000, immutable`; other embedded files keep
`public, max-age=3600`, HTML and the web manifest `no-cache`. Embedded files
carry a strong ETag per representation (the gzip and identity encodings differ)
and answer `If-None-Match` with 304. `/uploads/<sha256>.<ext>` responses use
`private, max-age=31536000, immutable` with the hash as ETag; API responses and
failed upload requests are `no-store`.
