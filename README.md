# BulkAutopilot backend

Multi-tenant WhatsApp bulk campaigns + AI auto-reply backend. Node 18+, Express, MongoDB. Independent of Visitsly (own DB, secrets, ports, domains). Each customer connects **their own** WhatsApp Business number; there is no platform-level WhatsApp token.

## Setup
1. `npm install`
2. `cp .env.example .env` and fill every value (names only are provided; generate long random strings for JWT secrets and `ENCRYPTION_KEY`). Use a **new** database, new secrets and a new Meta app. Never reuse Visitsly values.
3. `npm run dev` (or `npm start`). Health: `GET /health`.
4. Indexes are created at startup (`autoIndex` is off).

## Meta setup (one-time, manual)
- Create a Meta app with WhatsApp + Embedded Signup; set `META_APP_ID`, `META_WHATSAPP_APP_SECRET`, `META_WHATSAPP_VERIFY_TOKEN`, `META_EMBEDDED_SIGNUP_CONFIG_ID`.
- Webhook URL: `https://<api-domain>/api/whatsapp/webhook` with your verify token, subscribed to `messages`. On each connect the backend also sets a WABA-level `override_callback_uri` pointing at this URL, so numbers on a shared WABA still reach BulkAutopilot.
- Caveat: an override on a WABA replaces whatever callback that WABA used before. Do not connect a WABA that another product (e.g. Visitsly) relies on. Use `GET /api/whatsapp/numbers/:id/diagnostics` to see what Meta currently has.

## Run / test
- `npm run test:unit` (offline, 34 tests). `TEST_MONGO_URI=mongodb://.../throwaway npm run test:integration` (needs a disposable MongoDB; skipped otherwise).
- `npm run check:routes` lists every registered route without a DB.
- `npm run set-plan -- <orgId|email> <plan>` operator CLI (no payment gateway yet).

## Deploy (nginx + pm2)
- `pm2 start ecosystem.config.js && pm2 save`; nginx sample in `deploy/nginx.conf.example`; set `NODE_ENV=production` (the app trusts one proxy hop, i.e. nginx) (the server refuses to start with missing production env, naming variables only).
- One API process runs the workers by default. To split, set `RUN_WORKERS=false` on the API and run `worker.js`.

## Design notes
- Tenant isolation: AsyncLocalStorage + global Mongoose plugin on `orgId`; cross-tenant code (webhooks, workers, auth) filters explicitly.
- Webhook: signature checked over the raw body (fail closed) -> stored in a durable inbox -> 200 -> processed async; a sweeper retries.
- Sending: Mongo-backed queue, per-number pacing and daily tier limit, send window, opt-out re-check, atomic plan reservation, crash-safe (an uncertain send is marked failed, never auto-resent). Exact counters.
- Tokens encrypted with AES-256-GCM, never logged; phones masked in logs.

## Known limitations / assumptions
- Integration tests are written but were **not executed** during the build (no MongoDB in the build sandbox); unit tests pass. Live Meta calls were never exercised.
- Per-number pacing is per process; run one worker process unless you add a shared limiter.
- Imports are held in Mongo (max 12 MB). No payment gateway (billing boundary exists, plans set by CLI).
- Inbound contacts who message first are always created even past the contact limit.
- Manual replies/phone-app echoes pause AI for that chat; opt-out confirmations send even when automation is OFF.
- `replyRate` = inbound messages / campaign messages sent in range.

## API
All under `/api` unless noted; authenticated except auth, webhook and health.

```
GET     /health
GET     /api/health
POST    /api/auth/signup
POST    /api/auth/verify-email
POST    /api/auth/resend-verification
POST    /api/auth/login
POST    /api/auth/refresh
POST    /api/auth/logout
POST    /api/auth/forgot-password
POST    /api/auth/reset-password
POST    /api/auth/accept-invite
GET     /api/auth/me
PATCH   /api/auth/me
POST    /api/auth/change-password
GET     /api/whatsapp/webhook
POST    /api/whatsapp/webhook
GET     /api/whatsapp/config
GET     /api/whatsapp/numbers
POST    /api/whatsapp/connect/prepare
POST    /api/whatsapp/connect/complete
POST    /api/whatsapp/connect/manual
GET     /api/whatsapp/numbers/:id/health
GET     /api/whatsapp/numbers/:id/diagnostics
POST    /api/whatsapp/numbers/:id/resubscribe
POST    /api/whatsapp/numbers/:id/default
POST    /api/whatsapp/numbers/:id/coexistence-sync
DELETE  /api/whatsapp/numbers/:id
GET     /api/contacts
POST    /api/contacts
GET     /api/contacts/tags
POST    /api/contacts/bulk-delete
POST    /api/contacts/bulk-tags
POST    /api/contacts/import/preview
POST    /api/contacts/import/audience-preview
POST    /api/contacts/import/:id/validate
POST    /api/contacts/import/:id/confirm
GET     /api/contacts/imports
GET     /api/contacts/imports/:id
GET     /api/contacts/:id
PATCH   /api/contacts/:id
DELETE  /api/contacts/:id
GET     /api/templates
POST    /api/templates
POST    /api/templates/sync
POST    /api/templates/media
GET     /api/templates/:id
DELETE  /api/templates/:id
GET     /api/campaigns
POST    /api/campaigns
POST    /api/campaigns/estimate
POST    /api/campaigns/test-send
GET     /api/campaigns/:id
PATCH   /api/campaigns/:id
DELETE  /api/campaigns/:id
POST    /api/campaigns/:id/clone
POST    /api/campaigns/:id/launch
POST    /api/campaigns/:id/pause
POST    /api/campaigns/:id/resume
POST    /api/campaigns/:id/cancel
POST    /api/campaigns/:id/retry-failed
GET     /api/campaigns/:id/stats
GET     /api/campaigns/:id/failures
GET     /api/campaigns/:id/recipients
GET     /api/followups
GET     /api/followups/summary
POST    /api/followups
GET     /api/followups/:id
PATCH   /api/followups/:id
DELETE  /api/followups/:id
GET     /api/inbox/conversations
GET     /api/inbox/unread
GET     /api/inbox/conversations/:id
GET     /api/inbox/conversations/:id/messages
POST    /api/inbox/conversations/:id/read
POST    /api/inbox/conversations/:id/handled
POST    /api/inbox/conversations/:id/ai
POST    /api/inbox/conversations/:id/reply
GET     /api/ai/script
PUT     /api/ai/script
POST    /api/ai/script/reset
POST    /api/ai/script/improve
GET     /api/ai/script/examples
GET     /api/leads
GET     /api/leads/export
GET     /api/leads/:id
PATCH   /api/leads/:id
POST    /api/leads/:id/notes
DELETE  /api/leads/:id/notes/:noteId
GET     /api/dashboard
GET     /api/notifications
POST    /api/notifications/read-all
POST    /api/notifications/:id/read
GET     /api/team
POST    /api/team/invite
POST    /api/team/:id/resend
POST    /api/team/:id/deactivate
POST    /api/team/:id/reactivate
GET     /api/settings
PATCH   /api/settings
GET     /api/settings/plan
PUT     /api/settings/automation
GET     /api/settings/audit-logs

```
