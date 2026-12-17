# Gram2City — Logistics & Parcel Delivery Backend API

Express 5 + TypeScript + MongoDB REST and Socket.IO backend for the **Gram2City** parcel delivery and logistics platform (`v2.3.0`), supporting customer parcel booking, merchant bulk ingestion, rider dispatch & idempotent payouts, Stripe payments, landing CMS, and real-time tracking/chat.

## Table of Contents

- [Key Features](#key-features)
- [Technology Stack](#technology-stack)
- [Architecture](#architecture)
- [Repository Structure](#repository-structure)
- [Prerequisites](#prerequisites)
- [Installation & Setup](#installation--setup)
- [Environment Variables](#environment-variables)
- [Available Scripts](#available-scripts)
- [API & Socket.IO Overview](#api--socketio-overview)
- [Testing](#testing)
- [Deployment](#deployment)

## Key Features

- **Dual Authentication & RBAC** (`src/modules/auth/`, `src/middleware/auth.ts`): Custom JWT authentication (`verifyJWT`) and Firebase Admin ID token verification (`verifyFBToken`, `verifyOnboardingToken`) with role guards (`verifyAdmin`, `verifyMerchant`, `verifyRider`).
- **Parcel Lifecycle & Bulk Ingestion** (`src/modules/parcel/`): Booking, tracking ID lookup (`GET /trackings/:trackingId`), merchant bulk CSV/JSON creation (`POST /parcels/bulk`), rider pickup/delivery transitions (`PATCH /parcels/:id/pick`, `PATCH /parcels/:id/deliver`), and Cloudinary image uploads (`POST /upload`).
- **Rider Operations & Idempotent Payouts** (`src/modules/rider/`, `src/db/db.ts`): Rider onboarding, assigned parcel management, reviews, earnings stats, and idempotent cashout requests (`POST /payout`) enforced by partial unique MongoDB indexes (`uniq_rider_initializing_cashout`, `uniq_cashout_reservation_token`, `uniq_cashout_idempotency_key`).
- **Stripe Payments** (`src/modules/finance/`): PaymentIntent creation (`POST /create-payment-intent`), payment recording, and cashout queries.
- **Admin, Support & Landing CMS** (`src/modules/admin/`, `src/modules/support/`, `src/modules/public/`): Audit logs, configurable delivery fee/commission settings, merchant/rider approvals, FAQ helpfulness voting, notifications, and full landing-page CMS CRUD (banners, services, features, partners, warehouses, testimonials).
- **Real-Time Socket.IO** (`src/socket/socket.ts`): Live parcel location rooms (`join_parcel`, `rider_location_update` -> `location_received`), authenticated support chat (`join_chat`, `send_message`, `typing`, `mark_messages_read`), and admin broadcast rooms.

## Technology Stack

| Layer | Technology |
| --- | --- |
| **Runtime & Language** | Node.js, TypeScript 6 (CommonJS) |
| **Framework & HTTP** | Express 5 (`express@5.1.0`), Helmet, CORS, Compression, `express-rate-limit`, Morgan |
| **Database & ODM** | MongoDB (`mongodb` native driver + `mongoose@9`) |
| **Real-Time** | Socket.IO 4 (`socket.io@4.8.3`) |
| **Auth & Validation** | `firebase-admin`, `jsonwebtoken`, `bcryptjs`, Zod 4 |
| **Payments & Media** | Stripe (`stripe@18`), Cloudinary, Multer |
| **Testing & Tooling** | Vitest (`@vitest/coverage-v8`), ESLint, Prettier, Husky, `lint-staged` |
| **Deployment** | Vercel (`vercel.json` -> `src/server.ts`) |

## Architecture

```mermaid
flowchart LR
    Client["Gram2City Frontend"] --> Express["Express 5 (src/app.ts)"]
    Client -. "WebSocket" .-> Socket["Socket.IO (src/socket/socket.ts)"]
    Express --> MW["Helmet + CORS + Rate Limit + Auth + Zod"]
    MW --> Modules["7 Feature Modules (auth, user, parcel, rider, finance, admin, support, public)"]
    Modules --> Mongo[("MongoDB (26 Collections)")]
    Modules --> Ext["Firebase Admin / Stripe / Cloudinary"]
    Socket --> Mongo
```

## Repository Structure

```text
.
├── src/
│   ├── app.ts                 # Express app, Helmet CSP, CORS, rate limiting, and router mounts
│   ├── server.ts              # initDB(), initSocket(), and HTTP server startup
│   ├── config/index.ts        # Zod-validated environment configuration
│   ├── db/                    # MongoDB connection, index creation, and 26 Mongoose models
│   ├── middleware/            # Auth/role guards and Zod validation
│   ├── modules/               # admin, auth, finance, parcel, public, rider, support, user
│   ├── socket/socket.ts       # Socket.IO handlers for tracking & chat
│   └── utils/                 # JWT and conversation helpers
├── tests/unit/                # Vitest unit test suites
├── vercel.json                # Vercel Node deployment config
└── .env.example
```

## Prerequisites

- **Node.js** `20+`
- **MongoDB** (local or MongoDB Atlas)
- **Firebase Admin**, **Stripe**, and **Cloudinary** credentials

## Installation & Setup

```bash
git clone https://github.com/mrshanshuvo/gram2city-backend.git
cd gram2city-backend
cp .env.example .env
npm install
npm run dev
```

## Environment Variables

Defined in `.env.example` and `src/config/index.ts`:

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No | HTTP server port |
| `NODE_ENV` | No | `development`, `production`, or `test` |
| `CLIENT_URL` | Yes | Allowed frontend CORS origin |
| `MONGODB_URI` | Yes | MongoDB connection URI |
| `DB_NAME` | Yes | MongoDB database name |
| `JWT_SECRET` | Yes | Secret for signing/verifying custom JWTs |
| `STRIPE_SECRET_KEY` | Yes | Stripe secret API key |
| `STRIPE_CURRENCY` | No | Stripe currency code |
| `FB_SERVICE_KEY` | Yes | Firebase Admin service account JSON |
| `FB_WEB_API_KEY` | No | Firebase Web API key |
| `CLOUDINARY_CLOUD_NAME` | Yes | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Yes | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Yes | Cloudinary API secret |

## Available Scripts

| Script | Command | Description |
| --- | --- | --- |
| `dev` | `ts-node-dev ... src/server.ts` | Start dev server with hot reload |
| `build` | `tsc` | Compile TypeScript |
| `start` | `node dist/server.js` | Run compiled production build |
| `seed` | `ts-node ...` | Seed database data |
| `test` | `vitest run` | Run Vitest unit tests |
| `test:watch` | `vitest` | Run Vitest in watch mode |
| `test:coverage` | `vitest run --coverage` | Run tests with V8 coverage |
| `lint` / `lint:fix` | `eslint .` | Lint codebase |
| `format` / `format:check` | `prettier ...` | Format or check formatting |

## API & Socket.IO Overview

- **REST Modules** (mounted at `/` via `src/modules/app.routes.ts`):
  - `/auth/*` — Registration, login, `/auth/me`, verification, password reset, admin user creation
  - `/users/*`, `/avatars/*`, `/addresses/*` — Profile, user sync, avatar management, address book
  - `/parcels/*`, `/trackings/*`, `/upload` — Parcel booking, bulk upload, rider pickup/delivery, tracking history
  - `/riders/*`, `/rider/*`, `/payout`, `/reviews` — Rider applications, assigned deliveries, idempotent payouts
  - `/payments`, `/create-payment-intent`, `/cashouts` — Stripe payments & cashout records
  - `/admin/*` — Audit logs, stats, announcements, fee/commission settings, rider assignment, merchant approvals
  - `/public/*`, `/merchants/*` — Public tracking, landing CMS CRUD, merchant onboarding
- **Socket.IO Events**: `join_parcel`, `rider_location_update` -> `location_received`, `join_chat`, `send_message`, `typing`, `mark_messages_read`.

## Testing

```bash
npm test
npm run test:coverage
```

## Deployment

Configured for Vercel (`vercel.json`) and checked by GitHub Actions (`.github/workflows/ci.yml`).
