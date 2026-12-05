# HomeGrid 0.2.0

A dashboard that fits on one screen, faster quick search and a round of
security fixes for sign-in behind reverse proxies.

## Highlights

- Small groups sit side by side automatically, so a typical dashboard fits on
  one screen without scrolling. New installations start with the
  **Automatic** group layout; existing dashboards keep theirs and can switch
  under Settings → Layout.
- On phones, tiles form a home-screen icon grid and cards use two columns.
- Quick search opens with Ctrl+K, Cmd+K, `/` or simply by typing, finds
  services by address and port, and opens results in a new tab with
  Ctrl+Enter or Cmd+Enter.
- Paste an address and press Enter to add an application. Closing a filled
  form asks before discarding it.
- The welcome screen offers importing an existing Homepage, Homer, Dashy or
  HomeGrid configuration.
- A forgotten password can be reset from the host:
  `docker exec homegrid /homegrid reset-password` prints a new random password
  and signs out every session.
- The server log records sign-ins, failed sign-ins, sign-outs, password
  changes and imports with the client address, for tools such as fail2ban.

## Security

- Behind a reverse proxy that appends its own `X-Forwarded-For` line, clients
  could set the address HomeGrid used for the sign-in limit and the log. All
  header lines are now read, so the address cannot be spoofed.
- Slow or stalled sign-in requests can no longer block other sign-ins.
- The sign-in limit groups IPv6 clients by /64 network, resets after a
  successful sign-in and can no longer be filled up to refuse new clients.
- Icon discovery stays on the host that was entered and no longer follows
  redirects to other hosts.
- Image uploads need much less memory and run with their own concurrency
  limit.
- Importing with Merge no longer changes appearance, web search or status
  check settings; only Replace restores them.

## Upgrade

Back up the data volume first. The database is migrated on start; going back
to 0.1.0 afterwards is not supported, and backups that use the **Automatic**
group layout cannot be imported into 0.1.0.

The Compose file of the 0.1.0 release, and any installation with
`HOMEGRID_IMAGE` set, stays on its pinned image. Set the new version in `.env`
next to `docker-compose.yml` before pulling:

```sh
HOMEGRID_IMAGE=ghcr.io/bifrost0x/homegrid:0.2.0
```

Then pull the image and restart:

```sh
docker compose pull
docker compose up -d --wait
```

Installations that follow `latest` without a pin only need the last two
commands. New installations can download the
[Compose file](https://github.com/bifrost0x/homegrid/releases/download/v0.2.0/docker-compose-0.2.0.yml)
of this release.

Uploaded icons and backgrounds are now cached privately by the browser. After
signing out, a browser that already loaded them can still show them from its
cache.

## Known limitations

- Typing anywhere on the dashboard opens quick search; this cannot be turned
  off yet.
- On touch tablets with the card style, the favorite star is reached through
  the card menu.
- One local administrator. There is no multi-user management, external
  identity provider or plugin system.
- JSON exports contain no images; use a full data-volume backup to keep
  uploaded icons and backgrounds.

See the [changelog](https://github.com/bifrost0x/homegrid/blob/v0.2.0/CHANGELOG.md)
for every change and [SECURITY.md](https://github.com/bifrost0x/homegrid/blob/v0.2.0/SECURITY.md)
for deployment guidance.
