# AWS Deployment, Admin Onboarding, and Wallet/P2P Testing Guide

This guide covers a clean production deployment on AWS (**S3 + CloudFront** for `web/` and **one EC2 instance with Docker Compose** for `postgres`, `api`, `engine`, and `caddy`), onboarding the client as `SUPER_ADMIN` with their real email, and testing every live wallet and P2P flow on BSC Testnet.

---

## 1. Architecture Overview

```mermaid
flowchart LR
  User["Browser (Customer / Merchant / Admin)"] -->|"HTTPS (app.yourdomain.com)"| CF["AWS CloudFront + ACM SSL"]
  CF -->|"Static SPA /* (OAC)"| S3["Amazon S3 (Private Bucket: web/dist)"]
  User -->|"HTTPS + WSS (api.yourdomain.com)"| Proxy["EC2 :443 (Caddy SSL)"]

  subgraph EC2["Single EC2 Instance (Docker Compose + Elastic IP)"]
    Proxy -->|"HTTP :3001 + WS /p2p"| API["Container: api (NestJS, 1 instance)"]
    API -->|"TCP :5432 (Docker network)"| PG["Container: postgres (Postgres 16)"]
    API -->|"HTTP :8000 (Docker network)"| ENG["Container: engine / Rooter (1 worker)"]
    ENG -->|"Signed Webhook POST /api/internal/fulfillment/*"| API
    PG <-->|"Named Volume"| VolPG["EBS: pg_data"]
    ENG <-->|"Named Volume (/app/data)"| VolEng["EBS: engine_data"]
  end

  PG -.->|"Daily cron pg_dump"| S3Bak["S3 Backups Bucket"]
  API -->|"HTTPS + WSS"| BSC["NodeReal BSC Testnet"]
  API -->|"HTTPS"| EXT["Resend / CoinDCX / A1Topup"]
  ENG -->|"Headless Chromium"| ROOTER["shop.rooter.gg"]
```

### Mandatory Codebase Constraints

- **Run `engine` as 1 container with 1 worker.** Its Playwright pool, account lock, and asyncio queue live in memory (`engine/Dockerfile`, `docker-compose.yml`). Persist `/app/data` on a Docker volume.
- **Run `api` as 1 container in v1.** Scheduled jobs (`JobsService` in `api/src/jobs/jobs.module.ts`), store catalogue cache (`api/src/store/catalogue.service.ts`), and `/p2p` Socket.IO (`api/src/p2p/p2p.gateway.ts`) run in-process without a Redis adapter.
- **Skip Redis in AWS for v1.** Nothing in `api/src/` reads `REDIS_URL` yet.
- **Keep `postgres` and `engine` off the public internet.** Expose only ports `80` and `443` via Caddy.
- **Do not run `demo:seed` or `seed:accounts` in production.** Both scripts refuse non-local databases (`api/scripts/local-db.ts`) and require `OTP_STATIC_DEV`, which `api` rejects when `NODE_ENV=production` (`api/src/auth/v1/email-otp.service.ts`).

---

## 2. Clean AWS Deployment (from the `prod` Branch)

### 2.0 Push the `prod` Branch

The `prod` branch contains `api/Dockerfile`, `Caddyfile`, `docker-compose.prod.yml`, `.dockerignore`, `engine/.dockerignore`, and `*.env.prod` in `.gitignore`. Push `prod` to your remote before provisioning EC2:

```bash
git push -u origin prod
```

### 2.1 Provision EC2 and DNS

1. Launch an **Ubuntu 24.04 LTS** EC2 instance:
   - **Size:** `t3.medium` (2 vCPU, 4 GB RAM) minimum; `t3.large` (8 GB RAM) recommended because `engine` runs headless Chromium.
   - **Disk:** `40 GB gp3` EBS volume.
2. Attach an **Elastic IP** to the EC2 instance (needed for stable DNS and A1Topup IP whitelisting).
3. Configure the **EC2 Security Group**:
   - Allow inbound TCP `80` and `443` from `0.0.0.0/0`.
   - Allow inbound TCP `22` (SSH) **only from your IP**.
   - Do **not** open `5432`, `3001`, or `8000`.
4. Create an `A` DNS record for `api.yourdomain.com` pointing to the EC2 Elastic IP.

### 2.2 Install Docker on EC2

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in, then clone the `prod` branch to `/opt/fundfusion`:

```bash
sudo mkdir -p /opt/fundfusion && sudo chown "$USER":"$USER" /opt/fundfusion
git clone --branch prod --single-branch <YOUR_REPO_URL> /opt/fundfusion
```

### 2.3 Production Files Committed on `prod`

These files are already committed on `prod` (do **not** commit `.env` or `*.env.prod` files):

#### `api/Dockerfile`

`nest build` emits `main.js` at `api/dist/src/main.js`, so the container starts `node api/dist/src/main`.

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json
RUN npm ci --workspace=api --include-workspace-root

COPY api api
RUN npm run build --workspace=api

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY api/package.json api/package.json
COPY web/package.json web/package.json
RUN npm ci --omit=dev --workspace=api --include-workspace-root

COPY --from=builder /app/api/dist ./api/dist
COPY --from=builder /app/api/drizzle ./api/drizzle
COPY --from=builder /app/api/drizzle.config.ts ./api/drizzle.config.ts

EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "api/dist/src/main"]
```

#### `Caddyfile`

Caddy provisions Let's Encrypt HTTPS automatically and forwards WebSocket upgrades (`/p2p`).

```caddyfile
{$API_DOMAIN} {
    reverse_proxy api:3001
}
```

#### `docker-compose.prod.yml`

```yaml
services:
  postgres:
    image: postgres:16-alpine
    container_name: fundfusion-postgres
    restart: unless-stopped
    environment:
      POSTGRES_USER: ${POSTGRES_USER}
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD}
      POSTGRES_DB: ${POSTGRES_DB}
    volumes:
      - fundfusion_pg:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U ${POSTGRES_USER} -d ${POSTGRES_DB}"]
      interval: 5s
      timeout: 5s
      retries: 10

  engine:
    build: ./engine
    container_name: fundfusion-engine
    restart: unless-stopped
    shm_size: "1gb"
    env_file:
      - ./engine/.env.prod
    volumes:
      - fundfusion_engine:/app/data

  api:
    build:
      context: .
      dockerfile: api/Dockerfile
    container_name: fundfusion-api
    restart: unless-stopped
    depends_on:
      postgres:
        condition: service_healthy
    env_file:
      - ./api/.env.prod

  caddy:
    image: caddy:2-alpine
    container_name: fundfusion-caddy
    restart: unless-stopped
    depends_on:
      - api
    ports:
      - "80:80"
      - "443:443"
    environment:
      API_DOMAIN: ${API_DOMAIN}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  fundfusion_pg:
  fundfusion_engine:
  caddy_data:
  caddy_config:
```

### 2.4 Create Production Environment Files

#### `/opt/fundfusion/.env`

```bash
API_DOMAIN=api.yourdomain.com
POSTGRES_USER=fundfusion
POSTGRES_PASSWORD=<STRONG_RANDOM_PASSWORD>
POSTGRES_DB=fundfusion_prod
```

#### `/opt/fundfusion/api/.env.prod`

```bash
NODE_ENV=production
PORT=3001
WEB_ORIGIN=https://app.yourdomain.com
TRUST_PROXY_HOPS=1

DATABASE_URL=postgresql://fundfusion:<STRONG_RANDOM_PASSWORD>@postgres:5432/fundfusion_prod

JWT_ACCESS_SECRET=<64_CHAR_RANDOM_SECRET>
JWT_REFRESH_SECRET=<64_CHAR_RANDOM_SECRET>
JWT_ACCESS_TTL=15m
JWT_REFRESH_TTL=7d

JOBS_ENABLED=true

# Generate each with: node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
GIFTCARD_ENCRYPTION_KEYS=k1:<BASE64_32_BYTE_KEY>
GIFTCARD_FINGERPRINT_KEY=<DIFFERENT_BASE64_32_BYTE_KEY>

# BSC Testnet (NodeReal)
BSC_RPC_HTTP_URL=<NODEREAL_HTTP_URL>
BSC_RPC_WS_URL=<NODEREAL_WSS_URL>
BSC_HD_SEED="<YOUR_TESTNET_MNEMONIC>"
USDT_CONTRACT_ADDRESS=<TESTNET_USDT_CONTRACT>

# Email (Resend) — MAIL_FROM must use a domain verified in Resend so real user emails deliver
RESEND_API_KEY=<RESEND_API_KEY>
MAIL_FROM="FundFusion <noreply@mail.yourdomain.com>"

# Optional Google Sign-In (omit to hide Google button)
# GOOGLE_CLIENT_ID=<GOOGLE_CLIENT_ID>

# Internal Rooter Engine
ROOTER_BASE_URL=http://engine:8000
ROOTER_WEBSITE_SECRET=<SECRET_A>
ROOTER_ADMIN_SECRET=<SECRET_B>
ROOTER_WEBHOOK_SECRET=<SECRET_C>
STORE_CALLBACK_URL=http://api:3001/api/internal/fulfillment/order-callback

# Recharge (sandbox until release gate 5.4.4 passes)
A1TOPUP_TOKEN=<A1TOPUP_TOKEN>
A1TOPUP_BASE_URL=https://business.a1topup.com/sandbox
```

#### `/opt/fundfusion/engine/.env.prod`

```bash
ROOTER_BASE_URL=https://shop.rooter.gg
DRY_RUN=true
STRICT_TOPUP_MANUAL_REVIEW=false

WEBSITE_API_SECRET=<SECRET_A>
ADMIN_API_SECRET=<SECRET_B>
WEBHOOK_SIGNING_SECRET=<SECRET_C>
# Generate with: python3 -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
VOUCHER_ENCRYPTION_KEY=<FERNET_KEY>

ALLOWED_WEBHOOK_HOSTS=api
ADMIN_ALERT_WEBHOOK_URL=http://api:3001/api/internal/fulfillment/admin-alert

ENABLE_TELEGRAM_BOT=false
DATA_DIR=/app/data
API_HOST=0.0.0.0
API_PORT=8000
```

> **Email delivery check:** If `MAIL_FROM` is unset, Resend defaults to `onboarding@resend.dev`, which **rejects every recipient except the Resend account owner** (`api/src/auth/v1/email.module.ts`). Verify your domain in Resend (SPF + DKIM) before onboarding the client or test users.

### 2.5 Start Database, Run Migrations, and Boot All Containers

1. Start Postgres first:
   ```bash
   cd /opt/fundfusion
   docker compose --env-file .env -f docker-compose.prod.yml up -d --wait postgres
   ```
2. Apply all Drizzle migrations (`api/drizzle/0000`–`0031`):
   ```bash
   docker run --rm --network fundfusion_default \
     -v /opt/fundfusion:/app -w /app \
     -e DATABASE_URL="postgresql://fundfusion:<STRONG_RANDOM_PASSWORD>@postgres:5432/fundfusion_prod" \
     node:22-alpine sh -c "npm ci --workspace=api --include-workspace-root && npx drizzle-kit migrate --config api/drizzle.config.ts"
   ```
3. Build and start `engine`, `api`, and `caddy`:
   ```bash
   docker compose --env-file .env -f docker-compose.prod.yml up -d --build
   ```
4. Verify API health and disabled Swagger:
   ```bash
   curl -i https://api.yourdomain.com/api/health   # expect 200
   curl -i https://api.yourdomain.com/api/docs     # expect 404
   ```

### 2.6 Deploy Frontend (`web/`) to S3 + CloudFront

1. From a clean checkout of the `prod` branch, build the static SPA with the production API URL:
   ```bash
   git checkout prod && git pull origin prod
   npm ci --workspace=web --include-workspace-root
   VITE_API_URL=https://api.yourdomain.com/api/v1 npm run build --workspace web
   ```
2. Create a private **Amazon S3 bucket** (keep **Block all public access** enabled) and upload `web/dist/`:
   ```bash
   aws s3 sync web/dist/ s3://<frontend-bucket>/ --delete --exclude "index.html" --cache-control "public,max-age=31536000,immutable"
   aws s3 cp web/dist/index.html s3://<frontend-bucket>/index.html --cache-control "no-cache,no-store,must-revalidate"
   ```
3. Create a **CloudFront Distribution**:
   - Origin: your S3 bucket using **Origin Access Control (OAC)** (apply the generated policy to S3).
   - Viewer protocol policy: **Redirect HTTP to HTTPS**.
   - Alternate domain name (CNAME): `app.yourdomain.com` with an **ACM SSL certificate in `us-east-1`**.
   - **Custom Error Responses** (required for React Router `BrowserRouter`):
     - `403` -> Response page `/index.html`, HTTP Response Code `200`.
     - `404` -> Response page `/index.html`, HTTP Response Code `200`.
4. Point `app.yourdomain.com` DNS to the CloudFront domain.
5. If `GOOGLE_CLIENT_ID` is set, add `https://app.yourdomain.com` under **Authorized JavaScript origins** in Google Cloud Console.

### 2.7 Configure Postgres Backups on EC2

1. Create a private, versioned S3 bucket (for example `fundfusion-db-backups`) and attach an EC2 IAM role permitting `s3:PutObject` to it.
2. Add a daily cron job (`crontab -e`) on EC2:
   ```bash
   0 2 * * * docker exec fundfusion-postgres pg_dump -U fundfusion -Fc fundfusion_prod | gzip > /tmp/db-$(date +\%F).dump.gz && aws s3 cp /tmp/db-$(date +\%F).dump.gz s3://fundfusion-db-backups/postgres/ && rm -f /tmp/db-$(date +\%F).dump.gz
   ```
3. Enable daily **EBS snapshots** via AWS Data Lifecycle Manager (DLM).

### 2.8 Updating `prod` Later (Redeploy Flow)

When releasing new changes:

1. Merge the tested branch into `prod` and push `origin prod`.
2. On EC2 (`/opt/fundfusion`), pull `prod`, run any new Drizzle migrations, and rebuild containers:
   ```bash
   cd /opt/fundfusion
   git pull --ff-only origin prod
   # If api/drizzle/ changed, run migrations first:
   docker run --rm --network fundfusion_default \
     -v /opt/fundfusion:/app -w /app \
     -e DATABASE_URL="postgresql://fundfusion:<STRONG_RANDOM_PASSWORD>@postgres:5432/fundfusion_prod" \
     node:22-alpine sh -c "npm ci --workspace=api --include-workspace-root && npx drizzle-kit migrate --config api/drizzle.config.ts"
   docker compose --env-file .env -f docker-compose.prod.yml up -d --build
   ```
3. Rebuild `web/` from `prod`, sync `web/dist/` to S3, and invalidate `/index.html` in CloudFront:
   ```bash
   aws cloudfront create-invalidation --distribution-id <DIST_ID> --paths "/index.html"
   ```

---

## 3. Onboarding the Client as Admin (`SUPER_ADMIN`) with Real Email

There is deliberately **no UI or API route** to promote a user to `SUPER_ADMIN` (`api/scripts/seed-accounts.ts`). Follow these steps once on the clean database:

### Step 3.1 Bootstrap Roles and Capabilities (`POST /api/v1/admin/seed`)

1. Temporarily add `ALLOW_SEED=true` to `/opt/fundfusion/api/.env.prod` and recreate `api`:
   ```bash
   docker compose --env-file .env -f docker-compose.prod.yml up -d api
   curl -X POST https://api.yourdomain.com/api/v1/admin/seed
   ```
2. **Immediately remove `ALLOW_SEED=true`** from `/opt/fundfusion/api/.env.prod` and recreate `api`:
   ```bash
   docker compose --env-file .env -f docker-compose.prod.yml up -d api
   ```

### Step 3.2 Client Registers Normally

1. Client opens `https://app.yourdomain.com/register` and signs up with their **real email** (`client@domain.com`), display name, and strong password.
2. Client enters the 6-digit OTP emailed via Resend at `/verify-otp`.
3. Client lands on `/enrol` (`MfaEnrollPage`), scans the TOTP secret into Google Authenticator / 1Password / Authy, and confirms the 6-digit TOTP code.

### Step 3.3 Grant `SUPER_ADMIN` Role in PostgreSQL

Run this on EC2 against the `fundfusion-postgres` container (replace `client@domain.com` with the client's exact email):

```bash
docker exec -i fundfusion-postgres psql -U fundfusion -d fundfusion_prod <<'SQL'
INSERT INTO user_role (user_id, role_id)
SELECT u.id, r.id
FROM "user" u, role r
WHERE lower(u.email) = lower('client@domain.com')
  AND r.name = 'SUPER_ADMIN'
ON CONFLICT DO NOTHING;

-- Verify the role is attached:
SELECT u.email, r.name AS role
FROM "user" u
JOIN user_role ur ON ur.user_id = u.id
JOIN role r ON r.id = ur.role_id
WHERE lower(u.email) = lower('client@domain.com');
SQL
```

### Step 3.4 Verify Admin Access

1. Client **logs out** and **logs back in** at `https://app.yourdomain.com/login` (email OTP required on login).
2. Client lands on `https://app.yourdomain.com/admin/dashboard`.
3. Client checks `/admin/settings`, `/admin/users`, `/admin/wallets`, and `/admin/ledger`.

---

## 4. Onboarding Test Customer and Merchant Accounts

Create two more real-email accounts (use `+` aliases like `you+customer@domain.com` and `you+merchant@domain.com` if your email provider supports them, or two separate inboxes). Open them in **two separate browser profiles** (one for Customer, one for Merchant):

1. **Customer account:**
   - Register at `/register` -> verify email OTP -> enroll TOTP at `/enrol`.
   - Customer lands on `/customer/dashboard`.
2. **Merchant account:**
   - Register at `/register` -> verify email OTP -> enroll TOTP at `/enrol`.
   - Open a merchant desk via the API (using the merchant's JWT access token from browser `localStorage['nx.access']`):
     ```bash
     curl -X POST https://api.yourdomain.com/api/v1/p2p/merchant/desk \
       -H "Authorization: Bearer <MERCHANT_ACCESS_TOKEN>" \
       -H "Content-Type: application/json" \
       -d '{"deskName":"Test Desk"}'
     ```
   - Log out and log back in as the merchant -> lands on `/merchant/dashboard`.

---

## 5. Pre-Flight Checks Before Testing Wallet and P2P Flows

Check these four preconditions on EC2 before sending any testnet USDT (`docs/MANUAL-TESTING-SELL-AND-WITHDRAW.md`):

1. **Confirm `JOBS_ENABLED=true` and chain logs are active:**
   ```bash
   docker logs fundfusion-api | grep -E "PostgreSQL connected|Watching|JobsService"
   ```
2. **Verify testnet gas and hot wallet balances (`api/src/chain/derivation.ts`):**
   - **Gas wallet** (`m/44'/60'/0'/1/0`) must hold **tBNB** (pays gas for sweeps and tops up hot wallet).
   - **Hot wallet** (`m/44'/60'/0'/2/0`) must hold **tBNB** and test USDT (withdrawals broadcast from the hot wallet).
3. **Check `chain_cursor` is near the finalized BSC Testnet head:**
   ```bash
   docker exec -i fundfusion-postgres psql -U fundfusion -d fundfusion_prod -c \
     "SELECT bn.code, cc.last_scanned_block FROM chain_cursor cc JOIN blockchain_network bn ON bn.id = cc.network_id;"
   ```
   On a brand-new database with zero deposits, the watcher starts at the finalized head automatically (`api/src/chain/chain.config.ts`). If `api` was stopped for hours, wait for `scanDeposits` (500 blocks every 5 s) to catch up before testing deposits.
4. **Optional: Lower withdrawal address cooldown for fast testing:**
   - By default, a newly allowlisted withdrawal address waits **24 hours** before withdrawal (`withdrawal.addressCooldownHours`).
   - In `/admin/settings` (or via `PUT /api/v1/admin/settings/withdrawal.addressCooldownHours`), set it to `0` with a reason (for example `"testnet QA pass"`).
   - **Restore it to `24` after testing.**

---

## 6. Complete Wallet & P2P Transaction Test Matrix

Test every live transaction flow in the order below. Record transaction hashes and order IDs as you go.

> **Important scope note:** In the customer UI, `/customer/wallet/send` calls the removed prototype route `POST /api/wallet/send` (`404` per `api/test/removed-routes.e2e-spec.ts`). Real on-chain outbound transfers use **`/customer/wallet/withdraw`** (`POST /api/v1/wallet/withdrawals`).

### 6.1 Wallet Flows (Customer + Merchant + Admin)

| # | Flow | Where to Run | Expected Result & Ledger Verification |
|---|---|---|---|
| **W1** | **Deposit Address Derivation** | Customer -> `/customer/wallet/deposit`<br>Merchant -> `/merchant/wallet` | Each account receives a unique BEP-20 deposit address (`m/44'/60'/0'/0/{index}`). |
| **W2** | **On-Chain USDT Deposit (Testnet)** | Send test USDT (for example `150` USDT to Customer and `150` USDT to Merchant) from MetaMask on BSC Testnet (Chain ID `97`). | Deposit shows pending, then after **15 confirmations** `DepositWatcherService` credits `availableUsdt` (`150.000000000000000000`). Entry appears in `/customer/transactions`. |
| **W3** | **Deposit Sweep to Hot Wallet** | Wait up to 5 min for `SweepService` tick (`sweeps` job). | Deposit address USDT balance drops to `0` on BscScan Testnet; hot wallet (`m/44'/60'/0'/2/0`) balance rises by the swept amount. |
| **W4** | **Payment Methods (UPI / Bank)** | Customer -> `/customer/profile` (or `/customer/payment-methods`)<br>Merchant -> `/merchant/payment-methods` | Add at least one UPI ID (validated via `POST /api/v1/wallet/payment-methods/validate-upi`) or Bank account, set default, and test deleting a secondary method. |
| **W5** | **Withdrawal Address Allowlist** | Customer -> `/customer/wallet/addresses` or `/customer/wallet/withdraw` | Add a destination BSC address (`POST /api/v1/wallet/allowlist`). Confirm it appears in the allowlist (and respects `withdrawal.addressCooldownHours`). |
| **W6** | **Withdrawal Request + TOTP Gate** | Customer -> `/customer/wallet/withdraw` | Submit a withdrawal (for example `20` USDT) with a fresh 6-digit TOTP code. Customer `availableUsdt` drops by `20`, and `lockedUsdt` rises by `20`. |
| **W7** | **Admin Withdrawal Approval & Payout** | Admin -> `/admin/withdrawals` | Admin approves the withdrawal (`POST /api/v1/admin/withdrawals/:id/approve`). `PayoutService` broadcasts the BEP-20 transfer from the hot wallet; status moves to `SENT`, Tx hash is recorded, and `lockedUsdt` clears. |
| **W8** | **Admin Withdrawal Rejection** | Customer requests a `5` USDT withdrawal -> Admin rejects at `/admin/withdrawals` (`POST /api/v1/admin/withdrawals/:id/reject` with reason). | Status becomes `REJECTED`; `5` USDT returns from `lockedUsdt` back to `availableUsdt`. |

---

### 6.2 P2P Flows (Customer + Merchant + Admin)

Use **Browser Profile 1 (Customer)** and **Browser Profile 2 (Merchant)** side by side.

| # | Flow | Step-by-Step Actions | Expected Result & Ledger Verification |
|---|---|---|---|
| **P1** | **P2P SELL (Customer sells USDT -> receives INR)** | 1. **Customer** at `/customer/sell`: request quote (`POST /api/v1/p2p/quotes`, e.g. `100` USDT), choose saved UPI/bank payee, confirm order with TOTP.<br>2. **Merchant** at `/merchant/available-orders`: verify live WebSocket broadcast appears, click **Accept**.<br>3. **Merchant** at `/merchant/orders/:id`: view customer's frozen payee, send INR off-platform, submit UTR.<br>4. **Customer** at `/customer/orders/:id`: verify UTR, click **Confirm Receipt**. | 1. Order starts at `AWAITING_MERCHANT`; customer `100` USDT moves `available` -> `locked`.<br>2. On accept, order becomes `ACCEPTED`; merchant `100` USDT moves `available` -> `bonded`.<br>3. On UTR, order becomes `PAYMENT_SUBMITTED`.<br>4. On confirm, order becomes `COMPLETED`; merchant receives net USDT (for example `97`), platform revenue gets fee (`3`), bond releases. |
| **P2** | **P2P BUY (Customer buys USDT -> pays INR)** | 1. **Customer** at `/customer/buy`: request quote (e.g. `20` USDT) and confirm with TOTP.<br>2. **Merchant** at `/merchant/available-orders`: click **Accept** (merchant's default payee freezes onto the order).<br>3. **Customer** at `/customer/orders/:id`: view merchant's frozen payee, send INR, submit UTR.<br>4. **Merchant** at `/merchant/orders/:id`: verify UTR, click **Confirm Receipt**. | 1. Order starts at `AWAITING_MERCHANT`.<br>2. On accept, merchant `20` USDT moves `available` -> `bonded`.<br>3. On UTR, order becomes `PAYMENT_SUBMITTED`.<br>4. On confirm, order becomes `COMPLETED`; customer `availableUsdt` increases by `20`, merchant bond clears. |
| **P3** | **Order Dispute & Admin Resolution** | 1. Start a P2P Sell or Buy order and have Merchant accept it.<br>2. Raise a dispute (`POST /api/v1/p2p/orders/:id/dispute` or via order screen), **or** wait for the order window to expire (escalates to `DISPUTED`).<br>3. **Admin (`SUPER_ADMIN`)** at `/admin/disputes`: open dispute and resolve (`RELEASE` or `REFUND`) with a typed reason. | Timeout never releases escrow automatically. Resolution writes an audited journal, updates `order` to terminal status, and releases/refunds locked & bonded USDT cleanly. |
| **P4** | **Negative / Security Checks** | 1. Confirm an order without `Idempotency-Key` (API test).<br>2. Try accepting an order with the same user who created it.<br>3. Have two merchants accept the same order simultaneously. | 1. Rejected `400`.<br>2. Rejected `403 SELF_DEALING_REFUSED`.<br>3. First gets `201`, second gets `409 ORDER_ALREADY_ASSIGNED`. |

---

### 6.3 Admin Ledger, Custody & Reconciliation Check (After Testing)

After completing **W1–W8** and **P1–P4**, verify financial integrity in the Admin panel and API logs:

1. Open `/admin/dashboard`, `/admin/ledger`, `/admin/wallets`, and `/admin/audit-logs`.
2. Check that every wallet action, settings change, withdrawal approval/rejection, and dispute resolution created an entry in `audit_log`.
3. Check the daily `reconciliation` job output (or `/admin/wallets` custody summary from `GET /api/v1/admin/custody`):
   - `unbalancedJournals` must be **`0`**.
   - `drift` (on-chain custody minus ledger total) must be within tolerance (`<= 0.01 USDT`).
4. Restore `withdrawal.addressCooldownHours` back to `24` in `/admin/settings`.
