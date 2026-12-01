# Persistence & ORM Integration Guide

A central challenge in Domain-Driven Design and Explicit Architecture is preventing database tools, SQL libraries, and Object-Relational Mappers (ORMs) from contaminating the pure domain layer.

This guide details the implementation of the **Data Mapper Pattern**, cross-aggregate **Transaction Management (Unit of Work)**, the **Transactional Outbox Pattern**, and real-world ORM mapping strategies for Prisma, Drizzle, TypeORM, and SQLAlchemy.

> ⚠️ **Zero Naming & Casing Lock-in:**
> The file paths, interfaces, and directory names shown below (e.g. `OrderTableRecord.ts`, `OrderMapper.ts`, `PostgresOrderRepository`) are conceptual representations of the Data Mapper pattern.
> Your actual persistence layout depends entirely on your chosen database tool and ecosystem:
> - In **Prisma**: schemas live in `prisma/schema.prisma`, returning generated TypeScript types.
> - In **Drizzle ORM**: schemas live in `src/db/schema.ts` (or `drizzle/schema.ts`).
> - In **SQLAlchemy**: models live in `app/infrastructure/db/models.py`.
> - In **Go / pgx**: persistence schemas are local Go structs in `internal/order/repository_postgres.go`.
> Adapt folder naming, casing (`snake_case`, `kebab-case`, `lowercase`), and file structures to your database driver conventions.

---

## 1. Active Record vs Data Mapper

| Attribute | Active Record (Rails, Django ORM, TypeORM Active Record) | Data Mapper (Prisma, Drizzle, SQLAlchemy, Hibernate) |
|---|---|---|
| **Core Concept** | The entity class *is* the database table (`order.save()`) | Domain entity is decoupled from DB schema; Repository maps between them |
| **Domain Purity** | ❌ Heavily coupled to DB columns and ORM decorators | ✅ 100% pure; domain entity knows nothing about DB |
| **Boilerplate** | Low; rapid setup | Medium; requires mapping code |
| **Unit Testability** | Poor; requires mock databases or Docker containers | Ideal; entities can be instantiated in memory with zero I/O |
| **Best Pattern Fit** | [Layered Architecture](./LAYERED.md) for small CRUD apps | [Structured Modules](./STRUCTURED-MODULES.md) & [Explicit Architecture](./EXPLICIT-ARCHITECTURE.md) |

> 💡 **Refactoring Active Record to Data Mapper:** For a step-by-step decoupling procedure without downtime, see **[Architecture Migrations — Active Record to Data Mapper](./MIGRATIONS.md#7-migration-active-record--data-mapper-persistence-decoupling)**.

---

## 2. Implementing the Data Mapper Pattern (4-Tier Separation)

To isolate the domain layer from the database, use a 4-tier persistence mapping:

```text
Domain Layer:                 Order (Entity / Aggregate Root) ◄──► OrderRepositoryPort (Interface)
                                           ▲
                                           │ (Mapped via OrderMapper)
                                           ▼
Infrastructure Layer:       OrderTableRecord (ORM Schema)    ◄──► PostgresOrderRepository (Adapter)
```

---

### Step 1: Pure Domain Entity (Domain Layer)
Contains business invariants, private state, and domain methods. Zero database imports, zero ORM decorators.

```typescript
// src/ordering/domain/Order.ts
// Domain behavior methods (create, addItem, finalize) follow DOMAIN-MODELING.md
export enum OrderStatus {
  Draft = "DRAFT",
  Finalized = "FINALIZED",
}

export class Order {
  private _domainEvents: DomainEvent[] = [];

  private constructor(
    private readonly _id: OrderId,
    private readonly _customerId: CustomerId, // Referenced strictly by Identity, NOT by Customer entity!
    private _status: OrderStatus,
    private _total: Money,
    private _items: OrderItem[],
    private _version: number = 0, // Optimistic Concurrency Control (0 = unsaved)
    private _promotionApplied: boolean = false
  ) {}

  public static reconstitute(
    id: OrderId,
    customerId: CustomerId,
    status: OrderStatus,
    total: Money,
    items: OrderItem[],
    version: number,
    promotionApplied: boolean = false
  ): Order {
    if (!Number.isInteger(version) || version < 1) {
      throw new InvalidPersistedStateException(
        `Corrupted persisted order ${id.value} version: ${version}`
      );
    }
    if (status !== OrderStatus.Draft && status !== OrderStatus.Finalized) {
      throw new InvalidPersistedStateException(
        `Unknown persisted order ${id.value} status: ${String(status)}`
      );
    }
    const seenProducts = new Set<string>();
    for (const item of items) {
      if (item.unitPrice.currency !== total.currency) {
        throw new InvalidPersistedStateException(
          `Corrupted persisted order ${id.value}: item ${item.id.value} currency ${item.unitPrice.currency} differs from ${total.currency}`
        );
      }
      if (seenProducts.has(item.productId.value)) {
        throw new InvalidPersistedStateException(
          `Corrupted persisted order ${id.value}: duplicate product ${item.productId.value}`
        );
      }
      seenProducts.add(item.productId.value);
    }
    return new Order(id, customerId, status, total, [...items], version, promotionApplied);
  }

  public peekDomainEvents(): readonly DomainEvent[] {
    return [...this._domainEvents];
  }

  public clearDomainEvents(): void {
    this._domainEvents = [];
  }

  public syncVersion(persistedVersion: number): void {
    this._version = persistedVersion;
  }

  public get id(): OrderId { return this._id; }
  public get customerId(): CustomerId { return this._customerId; }
  public get status(): OrderStatus { return this._status; }
  public get items(): readonly OrderItem[] { return [...this._items]; }
  public get total(): Money { return this._total; }
  public get version(): number { return this._version; }
  public get promotionApplied(): boolean { return this._promotionApplied; }
}
```

---

### Step 2: Database Persistence Schemas (Infrastructure Layer)
Represents the actual PostgreSQL / MySQL database columns, foreign keys, and indices.

```typescript
// src/ordering/infrastructure/persistence/OrderTableRecord.ts
export interface OrderTableRecord {
  id: string;
  customer_id: string;
  status: string;
  total_amount_cents: number;
  currency: string;
  promotion_applied: boolean;
  version: number;
  created_at?: Date;
  updated_at?: Date;
}

export interface OrderItemTableRecord {
  id: string;
  order_id: string;
  product_id: string;
  price_cents: number;
  currency: string;
  quantity: number;
}
```

PostgreSQL DDL matching these persistence records — the repository SQL in Step 4 assumes these tables:

```sql
-- Use BIGINT (with string -> safe-integer parsing in the driver/mapper) if amounts can exceed 2^31 - 1 minor units
CREATE TABLE orders (
  id UUID PRIMARY KEY,
  customer_id UUID NOT NULL,
  status VARCHAR(32) NOT NULL,
  total_amount_cents INTEGER NOT NULL CHECK (total_amount_cents >= 0),
  currency VARCHAR(3) NOT NULL,
  promotion_applied BOOLEAN NOT NULL DEFAULT FALSE,
  version INTEGER NOT NULL CHECK (version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE order_items (
  id UUID PRIMARY KEY,
  order_id UUID NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id UUID NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  currency VARCHAR(3) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  UNIQUE (order_id, product_id)
);

CREATE INDEX idx_orders_customer_created ON orders (customer_id, created_at DESC, id DESC);
CREATE INDEX idx_order_items_order_id ON order_items (order_id);
```

---

### Step 3: The Bidirectional Data Mapper (Infrastructure Layer)
Pure functions converting database records to domain entities, and flattening domain entities into database records.

```typescript
// src/ordering/infrastructure/persistence/OrderMapper.ts
const VALID_ORDER_STATUSES = new Set<string>(Object.values(OrderStatus));

export class OrderMapper {
  private static parseStatus(raw: string): OrderStatus {
    if (!VALID_ORDER_STATUSES.has(raw)) {
      throw new InvalidPersistedStateException(`Unknown order status in DB: "${raw}"`);
    }
    return raw as OrderStatus;
  }

  private static parseMoney(cents: number, currency: string, field: string): Money {
    try {
      return Money.cents(cents, currency);
    } catch (error) {
      if (error instanceof InvalidMoneyAmountException || error instanceof InvalidCurrencyException) {
        throw new InvalidPersistedStateException(`Corrupted persisted ${field}: ${error.message}`);
      }
      throw error;
    }
  }

  private static parseVersion(raw: number, orderId: string): number {
    if (!Number.isInteger(raw) || raw < 1) {
      throw new InvalidPersistedStateException(`Corrupted persisted order ${orderId} version: ${raw}`);
    }
    return raw;
  }

  private static parseBoolean(raw: unknown, field: string): boolean {
    if (typeof raw !== "boolean") {
      throw new InvalidPersistedStateException(`Corrupted persisted ${field}: expected boolean, got ${String(raw)}`);
    }
    return raw;
  }

  public static toDomain(
    record: OrderTableRecord,
    itemRecords: OrderItemTableRecord[]
  ): Order {
    const total = OrderMapper.parseMoney(
      record.total_amount_cents,
      record.currency,
      `order ${record.id} total`
    );

    const items = itemRecords.map(item =>
      OrderItem.reconstitute(
        new OrderItemId(item.id),
        new ProductId(item.product_id),
        OrderMapper.parseMoney(item.price_cents, item.currency, `order item ${item.id} price`),
        item.quantity
      )
    );

    return Order.reconstitute(
      new OrderId(record.id),
      new CustomerId(record.customer_id),
      OrderMapper.parseStatus(record.status),
      total,
      items,
      OrderMapper.parseVersion(record.version, record.id),
      OrderMapper.parseBoolean(record.promotion_applied, `order ${record.id} promotion_applied`)
    );
  }

  public static toPersistence(order: Order): {
    orderRecord: OrderTableRecord;
    itemRecords: OrderItemTableRecord[];
  } {
    const orderRecord: OrderTableRecord = {
      id: order.id.value,
      customer_id: order.customerId.value,
      status: order.status,
      total_amount_cents: order.total.cents,
      currency: order.total.currency,
      promotion_applied: order.promotionApplied,
      version: order.version === 0 ? 1 : order.version, // Unsaved aggregates (0) start at DB version 1
    };

    const itemRecords: OrderItemTableRecord[] = order.items.map(item => ({
      id: item.id.value,
      order_id: order.id.value,
      product_id: item.productId.value,
      price_cents: item.unitPrice.cents,
      currency: item.unitPrice.currency,
      quantity: item.quantity,
    }));

    return { orderRecord, itemRecords };
  }
}
```

---

### Step 4: Repository Adapter (Infrastructure Layer)
Implements the `OrderRepositoryPort` declared in the Domain layer. Each persistence concern (aggregate header OCC upsert, child item synchronization, and transactional outbox append) is isolated into a small helper executed inside one atomic transaction:

```typescript
// src/ordering/infrastructure/persistence/PostgresOrderRepository.ts
export class PostgresOrderRepository implements OrderRepositoryPort {
  constructor(private readonly db: DatabaseClient) {}

  async findById(id: OrderId): Promise<Order | null> {
    const result = await this.db.query<OrderTableRecord & { items: OrderItemTableRecord[] }>(
      `SELECT
         o.*,
         COALESCE(
           json_agg(
             json_build_object(
               'id', i.id,
               'order_id', i.order_id,
               'product_id', i.product_id,
               'price_cents', i.price_cents,
               'currency', i.currency,
               'quantity', i.quantity
             ) ORDER BY i.id -- Deterministic order; add a position/created_at column if insertion order matters
           ) FILTER (WHERE i.id IS NOT NULL),
           '[]'::json
         ) AS items
       FROM orders o
       LEFT JOIN order_items i ON i.order_id = o.id
       WHERE o.id = $1
       GROUP BY o.id`,
      [id.value]
    );
    const orderRow = result.rows[0];
    if (!orderRow) return null;

    return OrderMapper.toDomain(orderRow, orderRow.items);
  }

  async save(order: Order): Promise<void> {
    const { orderRecord, itemRecords } = OrderMapper.toPersistence(order);
    // Snapshot events non-destructively so retries keep them if OCC or transaction fails
    const domainEvents = order.peekDomainEvents();

    await this.db.transaction(async (tx) => {
      const committedVersion = await this.upsertAggregateHeader(tx, orderRecord, order.version);
      await this.syncOrderItems(tx, orderRecord.id, itemRecords);
      await this.appendOutboxEvents(tx, orderRecord.id, domainEvents);

      // Advance in-memory OCC version and clear buffered events only when the outermost
      // transaction commits; rollbacks (including outer UoW failures) leave both untouched.
      tx.afterCommit(() => {
        order.syncVersion(committedVersion);
        order.clearDomainEvents();
      });
    });
  }

  nextIdentity(): OrderId {
    return new OrderId(crypto.randomUUID());
  }

  nextItemIdentity(): OrderItemId {
    return new OrderItemId(crypto.randomUUID());
  }

  private async upsertAggregateHeader(
    tx: TransactionScope,
    orderRecord: OrderTableRecord,
    expectedVersion: number
  ): Promise<number> {
    // Splitting INSERT (version = 0) from UPDATE (version > 0) prevents resurrecting a deleted aggregate
    const res =
      expectedVersion === 0
        ? await tx.query<{ version: number }>(
            `INSERT INTO orders (id, customer_id, status, total_amount_cents, currency, promotion_applied, version, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, 1, NOW())
             ON CONFLICT (id) DO NOTHING
             RETURNING version`,
            [
              orderRecord.id,
              orderRecord.customer_id,
              orderRecord.status,
              orderRecord.total_amount_cents,
              orderRecord.currency,
              orderRecord.promotion_applied,
            ]
          )
        : await tx.query<{ version: number }>(
            `UPDATE orders
             SET status = $2,
                 total_amount_cents = $3,
                 currency = $4,
                 promotion_applied = $5,
                 version = orders.version + 1,
                 updated_at = NOW()
             WHERE id = $1 AND version = $6
             RETURNING version`,
            [
              orderRecord.id,
              orderRecord.status,
              orderRecord.total_amount_cents,
              orderRecord.currency,
              orderRecord.promotion_applied,
              expectedVersion,
            ]
          );

    // 0 rows means either a duplicate create, a concurrent version bump, or a deleted aggregate
    if (res.rows.length === 0) {
      const message =
        expectedVersion === 0
          ? `Order ${orderRecord.id} already exists.`
          : `Order ${orderRecord.id} was concurrently modified or deleted. Expected version ${expectedVersion}.`;
      throw new ConcurrencyException(message);
    }
    return res.rows[0].version;
  }

  private async syncOrderItems(
    tx: TransactionScope,
    orderId: string,
    itemRecords: readonly OrderItemTableRecord[]
  ): Promise<void> {
    await tx.query("DELETE FROM order_items WHERE order_id = $1", [orderId]);
    if (itemRecords.length === 0) return;

    await tx.query(
      `INSERT INTO order_items (id, order_id, product_id, price_cents, currency, quantity)
       SELECT * FROM UNNEST($1::uuid[], $2::uuid[], $3::uuid[], $4::int[], $5::text[], $6::int[])`,
      [
        itemRecords.map(i => i.id),
        itemRecords.map(i => i.order_id),
        itemRecords.map(i => i.product_id),
        itemRecords.map(i => i.price_cents),
        itemRecords.map(i => i.currency),
        itemRecords.map(i => i.quantity),
      ]
    );
  }

  private async appendOutboxEvents(
    tx: TransactionScope,
    aggregateId: string,
    domainEvents: readonly DomainEvent[]
  ): Promise<void> {
    if (domainEvents.length === 0) return;

    await tx.query(
      `INSERT INTO outbox_messages (id, aggregate_id, event_type, payload, created_at)
       SELECT t.id, $4::uuid, t.event_type, t.payload, NOW()
       FROM UNNEST($1::uuid[], $2::text[], $3::jsonb[]) AS t(id, event_type, payload)`,
      [
        domainEvents.map(() => crypto.randomUUID()),
        domainEvents.map(e => e.eventType),
        domainEvents.map(e => JSON.stringify(e.toPayload())),
        aggregateId,
      ]
    );
  }
}
```

---

## 3. Cross-Aggregate References: Identity Only vs. ORM Navigation Properties

In Domain-Driven Design, a foundational rule is: **Aggregates reference other aggregates strictly by Identity (Foreign Key ID), NEVER by direct object instance or ORM navigation property.**

| Approach | Pure DDD / Data Mapper (✅ Correct) | Traditional ORM Navigation (❌ Anti-Pattern) |
|---|---|---|
| **Property in Entity** | `customerId: CustomerId` (Value Object / string) | `customer: Customer` (Full entity object reference) |
| **ORM Decorator** | `@Column() customer_id: string` | `@ManyToOne(() => Customer, { eager: true })` |
| **Transaction Boundary** | Isolated: 1 transaction modifies 1 aggregate | Dangerous: Modifying Order can trigger cascades on Customer |
| **Memory / Performance** | Minimal: loads only the required aggregate | Risky: Accidental cascade loading, N+1 queries, memory bloat |
| **Context Boundaries** | Clean: Order bounded context knows nothing of Customer internals | Violated: Order traverses `order.customer.creditProfile...` |

### Why ORM Navigation Between Aggregates Fails

When developers use ORM relationships (`@ManyToOne`, `@OneToMany`, EF Core navigation properties) between distinct aggregate roots:
1. **Accidental Cascading Updates:** The ORM's change-tracker may detect mutations on the related entity and issue unexpected `UPDATE` queries during `orderRepo.save(order)`.
2. **Lazy Loading Traps:** Calling `order.customer.name` outside an open database session throws runtime errors (`LazyInitializationException`). If serialization (JSON formatting) triggers lazy loading, it issues hundreds of hidden SQL queries.
3. **Broken Bounded Contexts:** Different aggregates often belong to different subdomains (e.g. `Order` in Ordering Context, `Customer` in Identity Context). Direct object references force their database models into a single tightly coupled schema.

### How to Retrieve Related Aggregate Data
- **In Write Scenarios (Commands):** Load `Order` via `orderRepo.findById(orderId)`. If you need customer data from a neighboring context (`Identity`), fetch a read-only summary through an explicit port/ACL (`CustomerSummaryPort`) without importing `Identity` ORM entities, and pass pure domain inputs to a **Domain Service**.
- **In Read Scenarios (Queries):** Do NOT load domain aggregates and do NOT write SQL joins across bounded contexts. Use **CQRS Read Projections** (see [Domain Modeling](./DOMAIN-MODELING.md#6-cqrs--query-optimization-read-path-vs-write-path)): join only tables owned by the same context (for example `SELECT ... FROM orders o LEFT JOIN order_items i ON i.order_id = o.id`), or project external context attributes (such as customer display name) into an Ordering-owned read-model table updated asynchronously from `Identity` domain events (or compose via the context's public query contract).

---

## 4. Managing Database Transactions Across Aggregates

Do **not** pass database transaction handles (e.g., `pg.Client`, `EntityManager`, `sql.Tx`) through domain layers. To coordinate multi-repository operations atomically:

### Unit of Work Pattern (or Transaction Runner)
Define a transaction runner interface in `Domain/Ports/` (or `Application/Ports/`):

```typescript
// src/ordering/domain/ports/unit-of-work.port.ts
export interface UnitOfWorkPort {
  runInTransaction<T>(operation: () => Promise<T>): Promise<T>;
}
```

The Application Service coordinates multiple repository calls inside the same bounded context within the transaction wrapper without knowing database driver details (cross-context writes use Sagas/Outbox, never a shared DB transaction):

```typescript
// src/billing/application/TransferFundsService.ts
// Coordinating two aggregates within the SAME bounded context: both saves JOIN the
// Unit of Work transaction (ambient propagation below) — one commit or one rollback.
interface TransferFundsCommand {
  readonly sourceAccountId: string;
  readonly targetAccountId: string;
  readonly amountCents: number;
  readonly currency: string;
}

class TransferFundsService {
  constructor(
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly accountRepo: AccountRepositoryPort, // same-context repository
  ) {}

  async execute(command: TransferFundsCommand): Promise<void> {
    const sourceId = new AccountId(command.sourceAccountId);
    const targetId = new AccountId(command.targetAccountId);
    const amount = Money.cents(command.amountCents, command.currency);

    if (sourceId.equals(targetId)) {
      throw new SameAccountTransferException("Source and target accounts must differ");
    }

    await this.unitOfWork.runInTransaction(async () => {
      const sourceAccount = await this.accountRepo.findById(sourceId);
      const targetAccount = await this.accountRepo.findById(targetId);
      if (!sourceAccount || !targetAccount) throw new AccountNotFoundException();

      sourceAccount.debit(amount);   // Pure domain mutations before persistence
      targetAccount.credit(amount);

      // Save in deterministic ID order to avoid lock-inversion deadlocks on concurrent opposite transfers,
      // and execute sequentially (never Promise.all on a single transaction connection; see the note below).
      const orderedAccounts = [sourceAccount, targetAccount].sort((a, b) =>
        a.id.value.localeCompare(b.id.value)
      );
      for (const account of orderedAccounts) {
        await this.accountRepo.save(account);
      }
    });
  }
}
```

### Shared Transaction Propagation & Outermost Commit Contract
`UnitOfWorkPort` and repository adapters must share the same underlying `DatabaseClient` transaction context so nested `db.transaction()` calls inside `save()` join the active Unit of Work rather than committing independently:

```typescript
// src/shared/infrastructure/persistence/TransactionContract.ts
import { AsyncLocalStorage } from "node:async_hooks";

export interface QueryResult<T> { rows: T[]; rowCount: number; }

export interface TransactionScope {
  query<T>(sql: string, params: unknown[]): Promise<QueryResult<T>>;
  afterCommit(hook: () => void): void;
}

export interface DatabaseClient {
  query<T>(sql: string, params: unknown[]): Promise<QueryResult<T>>;
  transaction<T>(work: (tx: TransactionScope) => Promise<T>): Promise<T>;
}

// Thin driver contract (e.g. a node-postgres Pool adapter).
// begin() must ROLL BACK automatically when work throws.
export interface DriverTx {
  query<T>(sql: string, params: unknown[]): Promise<QueryResult<T>>;
  commit(): Promise<void>;
}

export interface DriverClient {
  query<T>(sql: string, params: unknown[]): Promise<QueryResult<T>>;
  begin<T>(work: (tx: DriverTx) => Promise<T>): Promise<T>;
}

// Ambient transaction context: db.query()/db.transaction() calls made inside
// an active Unit of Work JOIN its transaction instead of opening their own.
const ambientTransaction = new AsyncLocalStorage<TransactionScope>();

export class AmbientTransactionalClient implements DatabaseClient {
  constructor(private readonly driver: DriverClient) {}

  async query<T>(sql: string, params: unknown[]): Promise<QueryResult<T>> {
    const active = ambientTransaction.getStore();
    return active ? active.query<T>(sql, params) : this.driver.query<T>(sql, params);
  }

  async transaction<T>(work: (tx: TransactionScope) => Promise<T>): Promise<T> {
    const active = ambientTransaction.getStore();
    if (active) {
      // Nested call (e.g. repository save() inside runInTransaction): JOIN the
      // outer transaction — no new connection, no independent commit, and promote
      // afterCommit hooks to the outermost scope only if this nested block succeeds.
      // Note: run queries sequentially (no Promise.all on one DriverTx) and do not
      // catch-and-swallow SQL errors without SAVEPOINTs (Postgres aborts the outer tx).
      const nestedHooks: Array<() => void> = [];
      const nestedScope: TransactionScope = {
        query: <R>(sql: string, params: unknown[]) => active.query<R>(sql, params),
        afterCommit: (hook) => nestedHooks.push(hook),
      };
      const value = await ambientTransaction.run(nestedScope, () => work(nestedScope));
      for (const hook of nestedHooks) active.afterCommit(hook);
      return value;
    }

    // Outermost transaction: run afterCommit hooks only after driver.begin() commits and returns.
    const afterCommitHooks: Array<() => void> = [];
    const result = await this.driver.begin(async (tx) => {
      const scope: TransactionScope = {
        query: <R>(sql: string, params: unknown[]) => tx.query<R>(sql, params),
        afterCommit: (hook) => afterCommitHooks.push(hook),
      };
      const value = await ambientTransaction.run(scope, () => work(scope));
      await tx.commit();
      return value;
    });

    // Isolate each hook so one failure does not leave subsequent aggregates with stale versions/events
    const hookErrors: unknown[] = [];
    for (const hook of afterCommitHooks) {
      try {
        hook();
      } catch (error) {
        hookErrors.push(error);
      }
    }
    if (hookErrors.length > 0) {
      throw new AggregateError(hookErrors, "One or more afterCommit hooks failed");
    }
    return result;
  }
}

export class PostgresUnitOfWork implements UnitOfWorkPort {
  constructor(private readonly db: DatabaseClient) {}

  // Opens the outermost transaction; nested db.transaction() calls inside
  // repository save() JOIN it via the ambient transaction propagation context above.
  runInTransaction<T>(operation: () => Promise<T>): Promise<T> {
    return this.db.transaction(async () => operation());
  }
}
```

**Required runtime guarantees (implemented above with `AsyncLocalStorage`; the same semantics come from `@Transactional` in Spring, `context.Context` wrappers in Go, or `async_session` in SQLAlchemy):**
1. **Ambient transaction propagation:** When `db.transaction()` or `db.query()` runs inside an active `UnitOfWorkPort.runInTransaction()`, it joins the enclosing transaction instead of opening a separate connection (e.g., `AsyncLocalStorage` in Node.js, `@Transactional` in Spring, `context.Context` in Go, or `async_session` in SQLAlchemy).
2. **Deferred outermost `afterCommit` hooks:** Post-commit hooks (`syncVersion()` and `clearDomainEvents()`) are promoted only if the inner block succeeds and executed **only after the outermost transaction commits**. Any rollback preserves both the aggregate's previous `version` and its buffered `domainEvents`.

> 💡 **One Save per Aggregate per Unit of Work:** Because `afterCommit` defers `syncVersion()` and `clearDomainEvents()` until the outermost commit, mutate an aggregate in memory and call `save(aggregate)` once within a given `runInTransaction(...)` block. Sequential saves across separate transactions in the same request see the updated in-memory `version` immediately after each commit.

---

## 5. The Transactional Outbox Pattern

When persisting domain state must guarantee reliable asynchronous event publishing (to Kafka, RabbitMQ, or Redis), avoid the dual-write anti-pattern (writing to DB then calling message broker) by writing events to an `outbox_messages` table within the **same atomic database transaction**.

### Outbox Database Schema
```sql
CREATE TABLE outbox_messages (
  seq BIGINT GENERATED ALWAYS AS IDENTITY,
  id UUID PRIMARY KEY,
  aggregate_id UUID NULL, -- Optional partition key for ordered Kafka/broker delivery per aggregate
  event_type VARCHAR(255) NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMP WITH TIME ZONE NULL,
  error_message TEXT NULL
);

CREATE INDEX idx_outbox_unprocessed ON outbox_messages (seq) WHERE processed_at IS NULL;
```

### Complete Workflow:
```text
Application Service          PostgreSQL (Atomic Transaction)       Message Broker (Kafka/RabbitMQ)
       │                                   │                                    │
       ├── 1. save(order) ────────────────►│ (orders row updated)               │
       │                                   │ (outbox_messages row inserted)     │
       │                                   │ (transaction COMMITTED)            │
       │                                   │                                    │
       │                         Background Poller / CDC                        │
       │                                   ├── 2. Read unprocessed rows ───────►│
       │                                   │                                    ├── 3. Publish event
       │                                   │◄── 4. Mark processed_at = NOW() ───┘
```

### Idempotent Consumer Pattern (Receiving Side)
Because network delivery guarantees at-least-once semantics, consumers must prevent duplicate processing using an idempotent message log:

```sql
CREATE TABLE processed_messages (
  message_id UUID PRIMARY KEY,
  processed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
```

Consumer transaction:
```sql
BEGIN;
-- Insert idempotency key; returns a row only if this message was not processed yet
INSERT INTO processed_messages (message_id)
VALUES ($1)
ON CONFLICT (message_id) DO NOTHING
RETURNING message_id;
-- Process business logic only if a row was returned (rowCount === 1); otherwise skip
COMMIT;
```

---

## 6. Real-World ORM Mapping Strategies

Modern frameworks and ORMs map to the Data Mapper pattern differently, but the invariant stays identical: ORM tables/decorators live strictly in `Infrastructure/Persistence/` and map into pure `Domain/` models. Whatever the ORM, also carry the DDL's `UNIQUE (order_id, product_id)` constraint into the schema — the aggregate's duplicate-product invariant (`InvalidPersistedStateException` on reconstitution) and the delete-then-reinsert `syncOrderItems` rely on it.

### 1. Prisma & Drizzle ORM (TypeScript)
- **Natural Data Mappers:** Drizzle (`$inferSelect`) and Prisma (generated model types) return plain data objects, not Active Record instances with methods.
- **Workflow:** Define schemas in `Infrastructure/Persistence/`, execute queries in the repository, and convert returned rows with `OrderMapper.toDomain(...)`:

```typescript
// src/ordering/infrastructure/persistence/schema.ts (Drizzle ORM)
import { pgTable, uuid, text, integer, boolean, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const ordersTable = pgTable("orders", {
  id: uuid("id").primaryKey(),
  customerId: uuid("customer_id").notNull(), // Cross-aggregate FK stored as plain UUID, no relation
  status: text("status").notNull(),
  totalAmountCents: integer("total_amount_cents").notNull(),
  currency: text("currency").notNull(),
  promotionApplied: boolean("promotion_applied").notNull().default(false),
  version: integer("version").notNull().default(1),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const orderItemsTable = pgTable("order_items", {
  id: uuid("id").primaryKey(),
  orderId: uuid("order_id").notNull().references(() => ordersTable.id, { onDelete: "cascade" }),
  productId: uuid("product_id").notNull(), // Cross-aggregate FK stored as plain UUID, no relation
  priceCents: integer("price_cents").notNull(),
  currency: text("currency").notNull(),
  quantity: integer("quantity").notNull(),
}, (t) => [
  // Required by the aggregate duplicate-product invariant (UNIQUE in the DDL)
  uniqueIndex("uq_order_items_order_product").on(t.orderId, t.productId),
]);

export type OrderRow = typeof ordersTable.$inferSelect;
export type OrderItemRow = typeof orderItemsTable.$inferSelect;
```

### 2. TypeORM & Hibernate / JPA (TypeScript / Java)
- **Decorator Isolation:** Never place TypeORM `@Entity()` or JPA `@Table` annotations on pure domain classes.
- **Workflow:** Keep persistence schemas in `Infrastructure/Persistence/` and map to/from pure `Order` inside the repository:

```typescript
// src/ordering/infrastructure/persistence/OrderOrmEntity.ts (Infrastructure only)
import { Entity, PrimaryColumn, Column, CreateDateColumn, UpdateDateColumn, ManyToOne, JoinColumn, RelationId, Unique } from "typeorm";

@Entity("orders")
export class OrderOrmEntity {
  @PrimaryColumn("uuid")
  id!: string;

  @Column({ name: "customer_id", type: "uuid" })
  customerId!: string;

  @Column({ type: "varchar", length: 32 })
  status!: string;

  @Column({ name: "total_amount_cents", type: "int" })
  totalAmountCents!: number;

  @Column({ type: "varchar", length: 3 })
  currency!: string;

  @Column({ name: "promotion_applied", type: "boolean", default: false })
  promotionApplied!: boolean;

  @Column({ type: "int" }) // Enforced via explicit WHERE version = :expectedVersion in repository adapter
  version!: number;

  @CreateDateColumn({ name: "created_at", type: "timestamptz" })
  createdAt!: Date;

  @UpdateDateColumn({ name: "updated_at", type: "timestamptz" })
  updatedAt!: Date;
}

// Required by the aggregate duplicate-product invariant (UNIQUE in the DDL);
// TypeORM resolves the relation property to its order_id join column
@Entity("order_items")
@Unique("uq_order_items_order_product", ["order", "productId"])
export class OrderItemOrmEntity {
  @PrimaryColumn("uuid")
  id!: string;

  // Intra-aggregate FK only (child entity owned by Order); never declare ORM relations across aggregate boundaries
  @ManyToOne(() => OrderOrmEntity, { onDelete: "CASCADE" })
  @JoinColumn({ name: "order_id" })
  order!: OrderOrmEntity;

  @RelationId((item: OrderItemOrmEntity) => item.order)
  orderId!: string;

  @Column({ name: "product_id", type: "uuid" })
  productId!: string;

  @Column({ name: "price_cents", type: "int" })
  priceCents!: number;

  @Column({ type: "varchar", length: 3 })
  currency!: string;

  @Column({ type: "int" })
  quantity!: number;
}
```

### 3. SQLAlchemy 2.0 (Python)
- **Declarative Models in Infrastructure:** Keep `DeclarativeBase` models in `infrastructure/db/models.py` and pure `@dataclass` entities in `domain/order.py`. Use `relationship(..., lazy="selectin", passive_deletes=True)` only for child entities owned by the same aggregate, never across aggregate boundaries (and map unsaved `Order._version == 0` to `version = 1` on initial insert in the repository adapter, matching `PostgresOrderRepository`):

```python
# app/infrastructure/db/models.py (Infrastructure only)
from datetime import datetime
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint, Uuid, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


class OrderOrmModel(Base):
    __tablename__ = "orders"

    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True)
    customer_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    total_amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    promotion_applied: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )
    items: Mapped[list["OrderItemOrmModel"]] = relationship(
        cascade="all, delete-orphan",
        lazy="selectin",
        passive_deletes=True,
    )


class OrderItemOrmModel(Base):
    __tablename__ = "order_items"
    # Required by the aggregate duplicate-product invariant (UNIQUE in the DDL)
    __table_args__ = (
        UniqueConstraint("order_id", "product_id", name="uq_order_items_order_product"),
    )

    id: Mapped[str] = mapped_column(Uuid(as_uuid=False), primary_key=True)
    order_id: Mapped[str] = mapped_column(
        Uuid(as_uuid=False), ForeignKey("orders.id", ondelete="CASCADE"), nullable=False
    )
    product_id: Mapped[str] = mapped_column(Uuid(as_uuid=False), nullable=False)
    price_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
```

---

## 7. Persistence Strategy by Pattern

| Pattern | Persistence Approach | Key Invariant |
|---|---|---|
| **Layered Architecture** | **Active Record** is acceptable. Models can be ORM entities directly. | Fast bootstrap; DB schema = domain model |
| **Structured Modules** | **Lightweight Data Mapper.** Domain models contain business logic; repositories handle DB schema hydration. | Module owns its tables; cross-module SQL joins prohibited |
| **Explicit Architecture** | **Strict Data Mapper.** Zero ORM decorators in `Domain/`. ORM schemas live in `Infrastructure/`. | 100% pure domain entities; repository ports decouple DB technology |
| **Microservices** | **Database per Service.** Each microservice owns its migrations and tables. Direct cross-service queries are forbidden. | Sagas coordinate transactions; Transactional Outbox ensures event delivery |
