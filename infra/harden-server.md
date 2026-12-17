# Server hardening checklist (Ubuntu VM) — run by the account owner
1. Create a non-root sudo user, disable root SSH login and password auth (`PermitRootLogin no`, `PasswordAuthentication no`).
2. Firewall: `ufw default deny incoming; ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp; ufw enable`. Postgres/Redis ports are NOT published by docker-compose.prod.yml; verify with `ss -tlnp`.
3. `apt install unattended-upgrades fail2ban`.
4. Install Docker Engine + compose plugin; `docker login ghcr.io` with a read-only (`read:packages`) token.
5. Put `.env.prod` at `/opt/app/.env.prod` with mode `600`, owner = deploy user.
6. Cron: backup nightly (see `infra/backup.sh`), and run `infra/restore-verify.sh` monthly.
7. Uptime monitoring: point an external monitor (UptimeRobot/Better Stack, free tier) at `https://$DOMAIN/health` and `https://$DOMAIN/ready`.
8. Metrics: `/metrics` is not publicly routed; scrape from inside the network with the `METRICS_TOKEN` bearer.
