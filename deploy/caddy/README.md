# Shared Caddy proxy

Copy this directory to `/srv/caddy` on the Ubuntu server. It is a separate
Compose project shared by every site's web container. Run as `noah` with Docker
access (membership in the docker group grants root-level control of the host).
Point each domain's DNS A record at the VPS; add an AAAA record only if IPv6 is
configured and reachable. Allow inbound SSH, TCP 80/443 and UDP 443 on the host
and provider firewall. Only this proxy publishes Docker ports.

Create the shared network once:

```sh
docker network create proxy
cd /srv/caddy
docker compose -f compose.yml config --quiet
docker compose -f compose.yml up -d
docker compose -f compose.yml logs --tail=100 caddy
```

Caddy obtains and renews HTTPS certificates automatically. Keep its `/data` and
`/config` named volumes across upgrades; do not run `down -v`. Dispatch must be
running for the upstream to respond; until then its site returns 502.

To add a project, attach only that project's web service to the external
`proxy` network, give it a unique container name or network alias, and add a
site block using the commented example in `Caddyfile`. Its API and database
stay on project-private networks with no published ports. Edit the server's
shared Caddyfile rather than replacing other projects' site blocks.

Validate and reload after editing (no container restart needed):

```sh
cd /srv/caddy
docker compose -f compose.yml exec caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker compose -f compose.yml exec caddy caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

See [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https) and
[reverse proxy configuration](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy).
