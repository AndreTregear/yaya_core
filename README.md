# 🤖 @yaya/core — Your Agent, Your Agency

Shared core library for the YAYA ecosystem — privacy-first AI agents built for the world's underserved communities.

## Philosophy

> Privacy-first, encrypted, open source. Built for the world's underserved communities.

YAYA agents run on WhatsApp — the messaging app billions already use. No app downloads, no learning curve. Just text your agent and it works.

`@yaya/core` is the shared foundation that all YAYA applications build on. It provides the common patterns — web servers, database access, job queues, crypto, AI routing — so each application can focus on its domain logic.

## Architecture

```
┌─────────────────────────────────────────────────┐
│                  @yaya/core                      │
│                                                  │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐           │
│  │   bot   │ │  crypto  │ │  queue  │           │
│  │ adapters│ │ encrypt  │ │ bullmq  │           │
│  │ msg fmt │ │ argon2   │ │ workers │           │
│  └─────────┘ └─────────┘ └─────────┘           │
│                                                  │
│  ┌─────────┐ ┌─────────┐ ┌─────────┐           │
│  │   db    │ │   ai    │ │   rl    │           │
│  │ postgres│ │ routing │ │ reinf.  │           │
│  │ migrate │ │ prompts │ │ learning│           │
│  └─────────┘ └─────────┘ └─────────┘           │
│                                                  │
│  ┌──────────┐ ┌─────────┐ ┌─────────┐          │
│  │warehouse │ │   web   │ │ config  │          │
│  │ S3/MinIO │ │ express │ │ env     │          │
│  │ exports  │ │ auth MW │ │ paths   │          │
│  └──────────┘ └─────────┘ └─────────┘          │
└─────────────────────────────────────────────────┘
          │                        │
    ┌─────┴─────┐           ┌─────┴──────┐
    │   Yaya    │           │   Yaya     │
    │ Platform  │           │   Salud    │
    │ (business │           │  (health   │
    │  agents)  │           │  agents)   │
    └───────────┘           └────────────┘
```

## Modules

| Module | Import | Description |
|--------|--------|-------------|
| **bot** | `@yaya/core/bot` | WhatsApp adapters, message formatting, conversation state |
| **crypto** | `@yaya/core/crypto` | End-to-end encryption, argon2 hashing, sealed tokens |
| **queue** | `@yaya/core/queue` | BullMQ queue factories, worker base classes |
| **db** | `@yaya/core/db` | Postgres pool, migration runner, repository helpers |
| **ai** | `@yaya/core/ai` | AI client abstraction, prompt templates, smart routing |
| **rl** | `@yaya/core/rl` | Reinforcement learning for agent behavior optimization |
| **warehouse** | `@yaya/core/warehouse` | Data warehouse, S3/MinIO integration, export pipelines |
| **web** | `@yaya/core/web` | Express server factory, auth middleware, route helpers |

## Installation

```bash
npm install @yaya/core
```

## Quick Start

### Base Web Server

```typescript
import { createBaseServer, attachErrorHandler } from '@yaya/core/web';

const app = createBaseServer({
  port: 3000,
  corsOrigins: ['https://myapp.com'],
  healthCheck: async () => ({
    checks: { postgres: { status: 'ok' }, redis: { status: 'ok' } },
  }),
});

// Add your routes
app.get('/api/v1/hello', (_req, res) => {
  res.json({ message: 'Hello from YAYA!' });
});

// Attach error handler last
attachErrorHandler(app);

app.listen(3000, () => console.log('Running on :3000'));
```

### Session Auth

```typescript
import { createSessionAuth, requireAdmin } from '@yaya/core/web';

const requireSession = createSessionAuth(async (req) => {
  const session = await myAuthLib.getSession(req.headers);
  if (!session) return null;
  return {
    id: session.user.id,
    email: session.user.email,
    name: session.user.name,
    role: session.user.role || 'user',
    tenantId: session.user.tenantId || null,
  };
});

app.use('/api/admin', requireSession, requireAdmin, adminRouter);
```

### Config

```typescript
import { requireEnv, DATABASE_URL, REDIS_URL, WEB_PORT } from '@yaya/core';

const mySecret = requireEnv('MY_SECRET'); // throws if missing
```

## Used By

- **[Yaya Platform](https://github.com/AndreTregear/yaya_platform)** — Business agents (sales, support, scheduling)
- **[Yaya Salud](https://github.com/AndreTregear/yaya_health)** — Health agents (child growth, nutrition, chronic disease)

## License

MIT — see [LICENSE](./LICENSE)

## Links

- 🌐 [yaya.sh](https://yaya.sh)
- 📦 [GitHub](https://github.com/AndreTregear/yaya_core)

---

*Built with ❤️ for communities that deserve better technology.*
