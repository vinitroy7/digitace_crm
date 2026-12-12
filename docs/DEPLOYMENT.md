# Digitace CRM — Self-Hosted Production Deployment Guide

## 1. Prerequisites
- Ubuntu 22.04 / 24.04 LTS or Debian VPS (min 2 vCPU, 4 GB RAM)
- Docker & Docker Compose v2
- Domain pointed to server IP (e.g. `crm.digitacetechsolutions.com`)

## 2. Environment Setup
1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```
2. Set strong production secrets for `SQL_PASSWORD`, `SQL_ADMIN_PASSWORD`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY`, and `GEMINI_API_KEY`.

## 3. Build, Migrate & Launch
```bash
docker compose up -d --build postgres
docker compose run --rm crm_app npm run db:push
docker compose up -d
```

## 4. SSL Certificate Setup (Let's Encrypt)
```bash
docker run --rm -v ./certbot/conf:/etc/letsencrypt -v ./certbot/www:/var/www/certbot certbot/certbot certonly --webroot -w /var/www/certbot -d crm.digitacetechsolutions.com
docker compose restart nginx
```

## 5. Automated Daily Backups
Add to `crontab -e`:
```cron
0 2 * * * /opt/digitace-crm/scripts/backup-db.sh >> /var/log/digitace-backup.log 2>&1
```

## 6. Troubleshooting
- **502 Bad Gateway**: Check `docker compose logs crm_app` and verify PostgreSQL health (`docker compose ps`).
- **Database Migration Errors**: Ensure `SQL_HOST=postgres` and `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` match `.env`.
- **Webhook Failures**: Review `Integrations -> Integration Sync & Webhook Event Logs` in the CRM UI.
