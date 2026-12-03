# Security

## Supported versions

Security fixes target the latest `0.1.x` release. Update to the latest patch
release before reporting an issue. Earlier release lines and unreleased commits
do not have a separate maintenance commitment.

## Reporting a vulnerability

Keep vulnerability details private while maintainers assess the report. Use
[GitHub private vulnerability reporting](https://github.com/bifrost0x/homegrid/security/advisories/new)
to contact the maintainer. If that option is unavailable, ask a maintainer for a
private reporting channel without posting exploit details.
Do not open a public issue containing a vulnerability or send sensitive material
until a private channel has been established.

Include the affected version, deployment method, expected behavior, observed
behavior, and a minimal reproduction using synthetic data. Describe the access
an attacker needs and the impact you observed. Remove passwords, session cookies,
tokens, private service URLs, database files, and personal data from the report.
Dashboard exports can disclose internal service names and addresses even when
they contain no authentication secrets; treat them as sensitive configuration.

Maintainers will assess reports and coordinate fixes and disclosure as capacity
allows. There is no guaranteed response deadline or formal security certification.

## Deployment guidance

Use HTTPS at a trusted reverse proxy and enable secure cookies when serving over
HTTPS. Protect access to the dashboard, its data volume, backups, and exports.
Sessions expire after seven days without use and always 30 days after sign-in.
Background polls of an open dashboard (undo and status) do not count as use;
changing the password signs out every other session.
Keep dependencies and the container image updated.

Sign-in attempts are limited to ten per client address within five minutes;
IPv6 clients share one limit per /64 network, and a successful sign-in clears
the count. Clients behind one address, such as a NAT or a reverse proxy missing
from `HOMEGRID_TRUSTED_PROXIES`, share one limit. The server log records sign-ins, failed sign-ins, sign-outs,
administrator setup, password changes and configuration imports as JSON lines
with an `event` field and the client address, never passwords, session tokens
or CSRF tokens. Tools such as fail2ban or CrowdSec can act on
`"event":"auth.login_failed"`. Set `HOMEGRID_TRUSTED_PROXIES` behind a reverse
proxy so the log and the limit see the browser's address. HomeGrid reads every
`X-Forwarded-For` header line as one list and takes the last address that is
not a trusted proxy, so a client cannot choose its address by sending its own
header. Sign-in requests are read before they take one of the two password
verification slots, and a request turned away because both are busy does not
count as an attempt.

A forgotten password is reset from the host with
`docker exec homegrid /homegrid reset-password`. It prints a new random
password once and signs out every session; see the Docker guide. The sign-in
limit lives in the running server, so after a lockout wait five minutes or
restart the container before signing in with it. Do not publish real `.env`
files, database files, or private screenshots in issues or pull requests.

See the deployment and security notes in [README.md](README.md) for configuration
and the current security boundaries.

## Outbound requests

HomeGrid sends no telemetry and has no cloud dependency. The server makes
outbound requests in two cases only, both to the services behind URLs the
administrator entered.

Optional status checks (`GET /api/status`) are off by default. Once the
administrator enables them, each application URL receives one `HEAD` request
without cookies, credentials or its query string at most once a minute while a
dashboard asks for status. A query string can carry tokens or select an
action, and the path alone shows whether the service answers. Checks use the
same address policy as icon lookups, follow no redirects, never read a
response body, verify certificates (a certificate that fails verification still
shows that the service answers), stop after four seconds per URL and ten
seconds per sweep, and run at most eight at a time. Only up, down or unknown is reported, and no history is stored.
Loopback addresses are refused like for icon lookups, so services entered as
`localhost` or `127.0.0.1` always show as unknown.

Icon lookups happen at a service URL the administrator enters
(`POST /api/icons/discover`). They are authenticated and CSRF-protected,
limited to HTTP(S) without credentials, refuse loopback, link-local, multicast,
broadcast and unspecified addresses after DNS resolution (so DNS rebinding cannot
redirect them), and stay on the service the administrator entered: the page,
its manifest, its icon links and up to three redirects are only fetched from the
entered hostname and port, or over HTTPS on any port of that hostname when the
entered URL uses HTTP. Links and redirects to other hosts, other ports or from
HTTPS to HTTP are not followed, so a page cannot make HomeGrid contact other
devices on its network, and a sign-in portal on another host yields no icon.
Lookups ignore proxy environment variables, verify TLS certificates, and stop
after 12 seconds. Only PNG, JPEG,
GIF, WebP and ICO icons are decoded; SVG is never fetched. The result is
re-encoded as PNG before it is stored.
