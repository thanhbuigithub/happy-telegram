# Happy Coder — Technical Specification

## 1. Project Overview

**Happy Coder** is an end-to-end encrypted mobile, web, and desktop client for AI coding agents (Claude Code, Codex, Gemini). It enables users to start, monitor, and interact with coding sessions from any device, with all data encrypted client-side before reaching the server.

The system is structured as a **Yarn workspaces monorepo** with five packages:


| Package        | npm Name             | Role                                                     |
| -------------- | -------------------- | -------------------------------------------------------- |
| `happy-app`    | `happy-app`          | Expo (iOS, Android, Web) + Tauri (macOS) UI              |
| `happy-cli`    | `happy-coder`        | CLI wrapper — runs Claude Code, Codex, or Gemini locally |
| `happy-server` | `happy-server`       | Fastify backend — encrypted sync, auth, social           |
| `happy-agent`  | `@slopus/agent`      | Remote agent control CLI                                 |
| `happy-wire`   | `@slopus/happy-wire` | Shared Zod schemas and wire types                        |


---

## 2. Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                        Clients                              │
│                                                             │
│  ┌────────────┐  ┌────────────┐  ┌─────────────────────┐   │
│  │ happy-app  │  │ happy-cli  │  │    happy-agent      │   │
│  │ (Expo/     │  │ (Node CLI) │  │ (Remote agent CLI)  │   │
│  │  Tauri)    │  │            │  │                     │   │
│  └─────┬──────┘  └─────┬──────┘  └──────────┬──────────┘   │
│        │               │                     │              │
│        │  E2E Encrypted payloads             │              │
└────────┼───────────────┼─────────────────────┼──────────────┘
         │               │                     │
    HTTP + Socket.IO  HTTP + Socket.IO    HTTP + Socket.IO
         │               │                     │
         ▼               ▼                     ▼
┌─────────────────────────────────────────────────────────────┐
│                    happy-server (Fastify 5)                  │
│                                                             │
│  ┌──────────┐  ┌───────────┐  ┌────────────┐  ┌─────────┐ │
│  │ REST API │  │ Socket.IO │  │ Event      │  │ Auth    │ │
│  │ Routes   │  │ Handlers  │  │ Router     │  │ Module  │ │
│  └────┬─────┘  └─────┬─────┘  └──────┬─────┘  └────┬────┘ │
│       │              │               │              │      │
│       ▼              ▼               ▼              ▼      │
│  ┌─────────────────────────────────────────────────────┐   │
│  │              Prisma ORM + PostgreSQL                 │   │
│  └─────────────────────────────────────────────────────┘   │
│       │                                                    │
│  ┌────┴────┐  ┌──────────┐  ┌──────────┐  ┌───────────┐   │
│  │ Redis   │  │ S3/MinIO │  │ GitHub   │  │ Expo Push │   │
│  │ (opt.)  │  │ (files)  │  │ OAuth    │  │           │   │
│  └─────────┘  └──────────┘  └──────────┘  └───────────┘   │
└─────────────────────────────────────────────────────────────┘
```

### Key Architectural Decisions

- **End-to-end encryption**: Session data, machine metadata, artifacts, and agent state are encrypted on the client before transmission. The server stores opaque ciphertext.
- **Tag-based session dedup**: Sessions are identified by a unique `(accountId, tag)` pair, enabling idempotent creation.
- **Sequence-based sync**: Each entity (session, machine, account) maintains a `seq` counter. Clients fetch only updates after their last-seen seq.
- **Multi-agent support**: The CLI wraps Claude Code (via SDK), Codex (via MCP), and Gemini (via ACP) behind a unified `AgentBackend` interface.
- **Standalone mode**: A single Docker container can run the entire server with PGlite (embedded PostgreSQL) and no Redis.

---

## 3. Module Breakdown

### 3.1 `happy-app` — Mobile & Web Client

**Tech stack**: Expo 53, React Native, Expo Router 6, Zustand, Unistyles, Socket.IO Client, libsodium

```
sources/
├── app/                    # Expo Router file-based routes
│   ├── _layout.tsx         # Root: AuthProvider, ThemeProvider, RealtimeProvider
│   └── (app)/              # Authenticated route group
│       ├── index.tsx       # Home screen
│       ├── session/[id]/   # Session detail, messages, files
│       ├── artifacts/      # Artifact management
│       ├── settings/       # Profile, voice, preferences
│       └── new/            # New session creation
├── auth/                   # QR code auth, token storage (MMKV)
├── components/             # Reusable UI (messages, tools, markdown)
├── encryption/             # libsodium + AES client-side crypto
├── sync/                   # Sync engine: Socket.IO, storage (Zustand), reducer
│   ├── sync.ts             # Core sync orchestrator
│   ├── storage.ts          # Zustand store (sessions, machines, messages, etc.)
│   ├── apiSocket.ts        # Socket.IO client at /v1/updates
│   └── prompt/             # System prompt construction
├── realtime/               # LiveKit voice integration
├── hooks/                  # React hooks
├── text/                   # i18n (en, ru, pl, es, ca, it, pt, ja, zh-Hans)
├── track/                  # PostHog analytics
└── utils/                  # Helpers
```

**Platforms**: iOS, Android (via Expo/EAS), Web (Expo Web), macOS (Tauri 2.8).

### 3.2 `happy-cli` — CLI Agent Wrapper

**Tech stack**: Node.js, Commander, Axios, Socket.IO Client, TweetNaCl, Zod, Ink (React-based TUI)

```
src/
├── index.ts                # Entry: subcommand router
├── claude/                 # Claude Code SDK integration
│   └── claudeSdk.ts        # @anthropic-ai/claude-code wrapper
├── codex/                  # Codex integration via MCP bridge
│   ├── runCodex.ts
│   ├── codexMcpClient.ts
│   └── happyMcpStdioBridge.ts
├── gemini/                 # Gemini integration via ACP
│   └── runGemini.ts
├── agent/                  # Unified AgentBackend abstraction
│   └── core/AgentBackend.ts
├── api/                    # Server communication
│   ├── ApiClient.ts        # HTTP (Axios)
│   ├── ApiSessionClient.ts # Socket.IO session client
│   ├── ApiMachineClient.ts # Socket.IO machine client
│   ├── encryption.ts       # Client-side encryption
│   └── pushNotifications.ts
├── daemon/                 # Background daemon (heartbeat, RPC, session mgmt)
│   └── run.ts
├── sessionProtocol/        # Session event mapping
├── commands/               # auth, connect, sandbox subcommands
├── ui/                     # Logger, auth UI, doctor diagnostics
├── modules/                # Reusable modules
└── utils/                  # Helpers
```

**Subcommands**: `happy` (Claude), `happy codex`, `happy gemini`, `happy acp`, `happy auth`, `happy connect`, `happy sandbox`, `happy daemon`, `happy doctor`, `happy notify`.

**Binary**: Published to npm as `happy-coder`, entry at `bin/happy.mjs`. Also exposes `happy-mcp` for MCP stdio bridge.

### 3.3 `happy-server` — Backend

**Tech stack**: Fastify 5, Prisma, PostgreSQL, Socket.IO, ioredis, privacy-kit, Zod, Pino

```
sources/
├── main.ts                 # Entry: boots Fastify, Prisma, Redis, metrics
├── standalone.ts           # PGlite standalone mode entry
├── app/
│   ├── api/
│   │   ├── api.ts          # Fastify app factory (CORS, auth, routes, socket)
│   │   ├── routes/         # 15+ route modules (see §5)
│   │   ├── socket.ts       # Socket.IO server at /v1/updates
│   │   └── socket/         # Socket event handlers
│   ├── auth/auth.ts        # Token generation/verification (privacy-kit)
│   ├── events/eventRouter.ts  # Connection registry + update fan-out
│   ├── session/            # Session business logic
│   ├── social/             # Friends, relationships, username
│   ├── feed/               # Feed posts and retrieval
│   ├── github/             # GitHub OAuth connect/disconnect
│   ├── kv/                 # Key-value store CRUD
│   ├── presence/           # Session/machine activity cache
│   └── monitoring/         # Prometheus metrics
├── modules/                # encrypt (privacy-kit wrapper), github
├── storage/
│   ├── db.ts               # Prisma client (PGlite or standard)
│   ├── inTx.ts             # Transaction wrapper with afterTx hooks
│   ├── files.ts            # S3/MinIO file storage
│   └── seq.ts              # Sequence number management
└── utils/                  # log, shutdown, delay, lock, backoff, randomKey
```

### 3.4 `happy-agent` — Remote Agent Control

**Tech stack**: Commander, Axios, Socket.IO Client, TweetNaCl

```
src/
├── index.ts        # CLI entry (commander)
├── auth.ts         # QR-based auth
├── credentials.ts  # ~/.happy/agent.key storage
├── api.ts          # REST client
├── session.ts      # SessionClient (Socket.IO)
├── config.ts       # Server URL config
└── output.ts       # Terminal formatting
```

**Commands**: `list`, `status`, `create`, `send`, `history`, `stop`, `wait`.

### 3.5 `happy-wire` — Shared Wire Types

```
src/
├── index.ts              # Re-exports
├── messages.ts           # Zod schemas: SessionMessage, Update*, CoreUpdateContainer
├── sessionProtocol.ts    # Session events: text, tool-call, turn, permission-request
├── legacyProtocol.ts     # Legacy message formats
└── messageMeta.ts        # MessageMeta schema
```

Provides type-safe contracts consumed by all other packages.

---

## 4. Data Flow

### 4.1 Authentication Flow

```
CLI                          Server                        Mobile App
 │                             │                              │
 ├─ POST /v1/auth/request ───►│  Create TerminalAuthRequest  │
 │  { publicKey }              │                              │
 │                             │                              │
 │  ◄── { state: \"requested\" }│                              │
 │                             │                              │
 │  Display QR code            │                              │
 │  (contains publicKey)       │        Scan QR code          │
 │                             │◄─ POST /v1/auth/response ────┤
 │                             │  { response, publicKey }     │
 │                             │  (Bearer auth required)      │
 │                             │                              │
 │  Poll GET /v1/auth/request/status                          │
 │  ◄── { status: \"authorized\", token }                      │
 │                             │                              │
 │  Stores token locally       │                              │
```

### 4.2 Session Lifecycle

```
CLI                          Server                        Mobile App
 │                             │                              │
 ├─ POST /v1/sessions ───────►│  Upsert by (accountId, tag)  │
 │  { tag, metadata(enc) }    │  Store encrypted metadata    │
 │                             │                              │
 │                             ├─ Socket: \"new-session\" ─────►│
 │                             │  to all user-scoped conns    │
 │                             │                              │
 │  AI agent runs locally      │                              │
 │  ├─ generates messages      │                              │
 │  ├─ encrypts each message   │                              │
 │  │                          │                              │
 │  ├─ POST /v3/sessions/:id/ │                              │
 │  │  messages { content(enc)}│  Insert SessionMessage       │
 │  │                          ├─ Socket: \"new-message\" ─────►│
 │  │                          │                              │  Decrypt & display
 │  │                          │                              │
 │  ├─ Socket: \"session-alive\" │  Update lastActiveAt cache   │
 │  │                          │                              │
 │  └─ Socket: \"session-end\"  │  Mark active=false           │
 │                             ├─ Socket: update ────────────►│
```

### 4.3 Real-time Event System

The **Event Router** (`eventRouter.ts`) maintains an in-memory registry of Socket.IO connections categorized by:


| Client Type      | Scope                       | Use Case                  |
| ---------------- | --------------------------- | ------------------------- |
| `user-scoped`    | All sessions for an account | Mobile app, web app       |
| `session-scoped` | Single session              | CLI during active session |
| `machine-scoped` | Machine-level events        | Daemon                    |


Updates flow through: **DB write → `afterTx` hook → `eventRouter.emitUpdate()` → Socket.IO broadcast to matching connections**.

### 4.4 Encryption Boundary

```
┌─────────────────────────────────────┐
│          Client (CLI / App)         │
│                                     │
│  Plaintext ──► Encrypt (libsodium  │
│                  / TweetNaCl)       │
│                    │                │
│  { t: \"encrypted\", c: \"<base64>\" } │
└────────────────────┼────────────────┘
                     │
                     ▼
┌─────────────────────────────────────┐
│            Server                   │
│                                     │
│  Stores opaque ciphertext           │
│  Never decrypts session data        │
│  Server-side encryption only for:   │
│   - ServiceAccountToken (vendor)    │
│   - GithubUser.token                │
└─────────────────────────────────────┘
```

---

## 5. API Surface

### 5.1 REST API (Fastify)

All endpoints prefixed with `/v1/` (or `/v2/`, `/v3/` for newer versions). Auth via `Authorization: Bearer <token>`.

**Auth** — 6 endpoints


| Method | Path                        | Description                         |
| ------ | --------------------------- | ----------------------------------- |
| POST   | `/v1/auth`                  | Ed25519 signature auth, returns JWT |
| POST   | `/v1/auth/request`          | Create terminal auth request (QR)   |
| GET    | `/v1/auth/request/status`   | Poll auth request status            |
| POST   | `/v1/auth/response`         | Approve terminal auth (from mobile) |
| POST   | `/v1/auth/account/request`  | Account-to-account auth request     |
| POST   | `/v1/auth/account/response` | Approve account auth                |


**Sessions** — 7 endpoints


| Method | Path                        | Description                     |
| ------ | --------------------------- | ------------------------------- |
| GET    | `/v1/sessions`              | List all sessions               |
| GET    | `/v2/sessions/active`       | Active sessions with limit      |
| GET    | `/v2/sessions`              | Cursor-paginated sessions       |
| POST   | `/v1/sessions`              | Create/load by tag (idempotent) |
| GET    | `/v1/sessions/:id/messages` | Get messages (v1)               |
| DELETE | `/v1/sessions/:id`          | Delete session                  |
| GET    | `/v3/sessions/:id/messages` | Get messages (v3, seq-based)    |
| POST   | `/v3/sessions/:id/messages` | Post message (v3)               |


**Machines** — 3 endpoints: create/load, list, get by ID

**Artifacts** — 5 endpoints: list, get, create, versioned update, delete

**Access Keys** — 3 endpoints: get, create, update (per session+machine)

**KV Store** — 4 endpoints: get by key, list by prefix, bulk get, batch mutate

**Account** — 4 endpoints: profile, get/set settings, usage query

**Connect** — 8 endpoints: GitHub OAuth flow, vendor token CRUD (openai, anthropic, gemini)

**Social** — 5 endpoints: user lookup, search, friend add/remove, friend list

**Other** — push tokens (3), feed (1), voice token (1), version check (1), health (1)

### 5.2 Socket.IO Events (at `/v1/updates`)

**Client → Server**


| Event              | Handler              | Description               |
| ------------------ | -------------------- | ------------------------- |
| `new-message`      | sessionUpdateHandler | New encrypted message     |
| `update-metadata`  | sessionUpdateHandler | Session metadata update   |
| `update-state`     | sessionUpdateHandler | Agent state update        |
| `session-alive`    | sessionUpdateHandler | Heartbeat                 |
| `session-end`      | sessionUpdateHandler | Session ended             |
| `machine-alive`    | machineUpdateHandler | Machine heartbeat         |
| `machine-register` | machineUpdateHandler | Register machine          |
| `update-machine`   | machineUpdateHandler | Machine state update      |
| `rpc-request`      | rpcHandler           | Permission allow/deny RPC |
| `usage-report`     | usageHandler         | Usage data                |
| `ping`             | pingHandler          | Keep-alive                |


**Server → Client**

Updates delivered as typed payloads via `eventRouter.emitUpdate()`:

- `new-session`, `update-session`, `new-message`
- `update-machine`, `new-machine`
- `update-artifact`, `new-artifact`
- `update-access-key`, `new-access-key`
- `rpc-response`

---

## 6. Database Schema

**ORM**: Prisma with PostgreSQL (or PGlite for standalone mode)

### Core Models


| Model            | Key Fields                                                          | Purpose                      |
| ---------------- | ------------------------------------------------------------------- | ---------------------------- |
| `Account`        | publicKey, seq, settings, username, avatar                          | User identity                |
| `Session`        | tag, metadata(enc), agentState(enc), dataEncryptionKey, seq, active | Coding session               |
| `SessionMessage` | content(JSON, enc), localId, seq                                    | Chat/tool messages           |
| `Machine`        | metadata(enc), daemonState(enc), dataEncryptionKey, active          | CLI host machines            |
| `Artifact`       | header(enc), body(enc), dataEncryptionKey                           | Stored artifacts             |
| `AccessKey`      | data(enc), machineId, sessionId                                     | Session↔machine key exchange |


### Auth Models


| Model                 | Purpose                       |
| --------------------- | ----------------------------- |
| `TerminalAuthRequest` | QR-based CLI auth flow        |
| `AccountAuthRequest`  | App-to-app auth linking       |
| `AccountPushToken`    | Expo push notification tokens |


### Social Models


| Model              | Purpose                                                             |
| ------------------ | ------------------------------------------------------------------- |
| `UserRelationship` | Friend requests/status (none, requested, pending, friend, rejected) |
| `UserFeedItem`     | Activity feed with counter-based cursor pagination                  |
| `UserKVStore`      | Per-user encrypted key-value storage with versioning                |


### Integration Models


| Model                 | Purpose                                             |
| --------------------- | --------------------------------------------------- |
| `GithubUser`          | GitHub profile + encrypted OAuth token              |
| `GithubOrganization`  | GitHub org profiles                                 |
| `ServiceAccountToken` | Encrypted vendor tokens (openai, anthropic, gemini) |
| `UsageReport`         | Aggregated usage data per session                   |


### Utility Models


| Model          | Purpose                                        |
| -------------- | ---------------------------------------------- |
| `GlobalLock`   | Distributed locking with TTL                   |
| `RepeatKey`    | Idempotency keys                               |
| `SimpleCache`  | Generic cache                                  |
| `UploadedFile` | File metadata (S3 path, dimensions, thumbhash) |


The database has **36 migrations** from `20250713` through the latest.

---

## 7. Dependencies

### Runtime Dependencies (Key)


| Package                          | Used By                 | Purpose                              |
| -------------------------------- | ----------------------- | ------------------------------------ |
| `fastify` 5.x                    | server                  | HTTP framework                       |
| `prisma` / `@prisma/client`      | server                  | ORM                                  |
| `socket.io` / `socket.io-client` | server, cli, app, agent | Real-time communication              |
| `ioredis`                        | server                  | Redis for event bus (optional)       |
| `zod`                            | all                     | Schema validation                    |
| `axios`                          | cli, agent, server      | HTTP client                          |
| `tweetnacl`                      | cli, agent              | Ed25519 auth signatures              |
| `privacy-kit`                    | server                  | Token generation, base64, encryption |
| `libsodium-wrappers`             | app                     | Client-side E2E encryption           |
| `expo` 53                        | app                     | Cross-platform framework             |
| `react-native`                   | app                     | Mobile UI                            |
| `zustand`                        | app                     | State management                     |
| `react-native-unistyles`         | app                     | Styling                              |
| `react-native-mmkv`              | app                     | Secure local storage                 |
| `@anthropic-ai/claude-code`      | cli                     | Claude Code SDK                      |
| `@modelcontextprotocol/sdk`      | cli                     | MCP for Codex bridge                 |
| `@agentclientprotocol/sdk`       | cli                     | ACP for Gemini                       |
| `expo-server-sdk`                | cli                     | Push notifications                   |
| `pino`                           | server                  | Structured logging                   |
| `@paralleldrive/cuid2`           | wire                    | ID generation                        |
| `commander`                      | cli, agent              | CLI argument parsing                 |
| `ink`                            | cli                     | React-based terminal UI              |
| `@livekit/components-react`      | app                     | Voice integration                    |


### External Services


| Service    | Integration                               |
| ---------- | ----------------------------------------- |
| PostgreSQL | Primary database                          |
| Redis      | Optional event bus / pub-sub              |
| S3 / MinIO | File storage (avatars, uploads)           |
| GitHub     | OAuth, webhooks (push, PR, issues, stars) |
| Anthropic  | Claude Code SDK + OAuth                   |
| OpenAI     | Codex via MCP + OAuth                     |
| Google     | Gemini via ACP + OAuth                    |
| ElevenLabs | Voice conversation tokens                 |
| RevenueCat | Subscription verification                 |
| Expo Push  | Mobile push notifications                 |
| LiveKit    | Real-time voice                           |
| PostHog    | Analytics (app)                           |


---

## 8. Infrastructure & Deployment

### Docker Images


| Dockerfile          | Purpose                       | Port | Database            |
| ------------------- | ----------------------------- | ---- | ------------------- |
| `Dockerfile`        | Standalone (PGlite, no Redis) | 3005 | Embedded PGlite     |
| `Dockerfile.server` | Full server                   | 3000 | External PostgreSQL |
| `Dockerfile.webapp` | Web app (Nginx)               | 80   | N/A                 |


### Kubernetes Manifests

- `packages/happy-server/deploy/handy.yaml` — Server Deployment + PodDisruptionBudget + ExternalSecret
- `packages/happy-server/deploy/happy-redis.yaml` — Redis StatefulSet
- `packages/happy-app/deploy/happy-app.yaml` — Web app Deployment + Service

### CI/CD

- **GitHub Actions**:
  - `cli-smoke-test.yml` — CLI smoke tests on Linux (Node 20/24) and Windows
  - `typecheck.yml` — TypeScript type-check on `happy-app` for PRs to `main`
- **EAS (Expo Application Services)**:
  - `ota.yaml` — Production over-the-air updates
  - `preview.yaml` — Preview builds on push to `main`

### Monitoring

- Prometheus metrics exposed by `happy-server` (websocket connections, session events, HTTP request duration, database record counts)
- Pino structured logging with optional file logger for AI debugging

---

## 9. Setup Instructions

### Prerequisites

- **Node.js** 20+
- **Yarn** 1.22+ (classic)
- **PostgreSQL** (for full server; not needed for standalone)
- **Redis** (optional, for multi-instance event bus)
- **FFmpeg** + **Python3** (for media processing on server)

### Quick Start (Development)

```bash
# 1. Clone and install
git clone <repo-url>
cd happy
yarn install

# 2. Set up the CLI dev environment
cd packages/happy-cli
cp .envrc.example .envrc   # Edit with your paths
node scripts/setup-dev.cjs

# 3. Start the server (standalone mode with PGlite)
cd packages/happy-server
cp .env.dev .env
yarn dev

# 4. Run the CLI against local server
cd packages/happy-cli
source .env.dev-local-server
yarn cli
```

### Full Server Setup

```bash
# 1. Set up PostgreSQL
cd packages/happy-server
yarn db                     # Starts local PostgreSQL in Docker

# 2. Configure environment
cp .env.dev .env
# Edit .env: set DATABASE_URL, HANDY_MASTER_SECRET, S3 config, etc.

# 3. Run migrations
yarn migrate

# 4. Generate Prisma client
yarn generate

# 5. Start server
yarn start                  # Production
yarn dev                    # Development (watch mode)
```

### Web App

```bash
# From repository root
yarn web                    # Starts Expo web dev server
```

### Mobile App

```bash
cd packages/happy-app
yarn start                  # Expo dev server
# Then scan QR with Expo Go, or:
yarn ios                    # iOS simulator
yarn android                # Android emulator
```

### Docker (Standalone)

```bash
docker build -t happy-server .
docker run -p 3005:3005 -v happy-data:/data happy-server
```

### Environment Variables

**Server** (`packages/happy-server/.env.dev`):


| Variable               | Description                                        |
| ---------------------- | -------------------------------------------------- |
| `DATABASE_URL`         | PostgreSQL connection string                       |
| `HANDY_MASTER_SECRET`  | Master secret for token signing                    |
| `PORT`                 | Server port (default: 3005)                        |
| `REDIS_URL`            | Optional Redis for event bus                       |
| `S3_ACCESS_KEY_ID`     | S3/MinIO access key                                |
| `S3_SECRET_ACCESS_KEY` | S3/MinIO secret                                    |
| `S3_BUCKET`            | S3 bucket name                                     |
| `S3_ENDPOINT`          | S3/MinIO endpoint URL                              |
| `PGLITE_DIR`           | If set, uses embedded PGlite instead of PostgreSQL |


**CLI** (`packages/happy-cli/.env.dev-local-server`):


| Variable           | Description                                           |
| ------------------ | ----------------------------------------------------- |
| `HAPPY_HOME_DIR`   | Config/credentials directory (default: `~/.happy`)    |
| `HAPPY_SERVER_URL` | Server URL (default: `https://api.happy.engineering`) |
| `HAPPY_VARIANT`    | Brand variant                                         |
| `DEBUG`            | Enable debug logging                                  |


### Running Tests

```bash
# All packages use Vitest
yarn workspace happy-coder test        # CLI tests
yarn workspace happy-server test       # Server tests
yarn workspace happy-app test          # App tests
yarn workspace @slopus/happy-wire test # Wire tests
```

### Release

```bash
# Interactive release (maintainers only)
yarn release
```

This uses `release-it` per-package. Each package has its own `.release-it.json` config.

---

## 10. Key Design Patterns


| Pattern                      | Where         | Details                                                           |
| ---------------------------- | ------------- | ----------------------------------------------------------------- |
| **Idempotent mutations**     | Server routes | Tag-based dedup for sessions, `RepeatKey` for general idempotency |
| **Sequence-based sync**      | All entities  | Each entity has a `seq` counter; clients request `afterSeq`       |
| **afterTx hooks**            | `inTx.ts`     | Events emitted only after DB transaction commits                  |
| **Encrypted payloads**       | Wire protocol | `{ t: \"encrypted\", c: \"<base64>\" }` wrapper                   |
| **Functional architecture**  | Server        | No classes; pure functions + Fastify decorators                   |
| **Unified agent backend**    | CLI           | `AgentBackend` interface abstracts Claude/Codex/Gemini            |
| **File-based routing**       | App           | Expo Router maps filesystem to screens                            |
| **Connection-scoped events** | Socket.IO     | `eventRouter` targets updates by client type                      |


