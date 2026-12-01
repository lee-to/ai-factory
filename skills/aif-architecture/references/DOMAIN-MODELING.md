# Domain Modeling & Code Examples

These language-agnostic examples illustrate core architectural concepts: **Rich vs. Anemic Models**, **Value Objects**, **Aggregate Roots**, **Ports & Adapters**, and the strict boundary between **Domain Services** and **Application Services**.

When generating `.ai-factory/ARCHITECTURE.md`, adapt these patterns to the project's chosen programming language and framework idioms.

> ⚠️ **Zero Naming & Casing Lock-in (Conceptual Code Notation):**
> TypeScript is used here strictly as a readable, universally understandable pseudo-code notation. Class names (`OrderId`, `OrderRepositoryPort`), method signatures, and directory paths in comments (`src/ordering/domain/Order.ts`, `Domain/Ports/`) are **purely illustrative architectural roles**.
> - **In Python:** Translates to `snake_case` files (`order.py`, `order_repository.py`), standard `@dataclass` models, and `typing.Protocol` interfaces.
> - **In Go:** Translates to lowercase packages (`internal/order/`), with ports and domain types co-located in `order.go` and `ports.go`.
> - **In C# / Java:** Translates to `Order.cs`, `IOrderRepository.cs`, or Java records.
> - **File Co-location:** Value Objects (`Money`), Domain Events, and Ports do NOT require dogmatic subdirectories (`ValueObjects/`, `Events/`); in smaller projects or flat package layouts, they can sit directly alongside the entity.

---

## 1. Rich Domain Model vs Anemic Domain Model

### ✅ GOOD: Rich Domain Model (Logic Encapsulated in the Model)
The entity is an **Aggregate Root**: it protects its own invariants, enforces business constraints, and buffers domain events. Outside callers cannot bypass rules or put the entity into an invalid state.

```typescript
// ── DOMAIN LAYER: Domain Event contract ──
// Minimal contract for events buffered inside aggregates. Concrete events
// (OrderCreatedEvent, OrderFinalizedEvent) carry their own payload data;
// the repository adapter persists payloads to the Transactional Outbox.
export interface DomainEvent {
  readonly eventType: string;            // Ubiquitous event name, e.g. "order.finalized"
  toPayload(): Record<string, unknown>;  // Serializable payload for outbox_messages
}

// ── DOMAIN LAYER: Aggregate Root ──
export class Order {
  private _id: OrderId;
  private _customerId: CustomerId; // Reference by ID only, never by direct Customer object!
  private _items: OrderItem[];
  private _status: OrderStatus;
  private _total: Money;
  private _version: number = 0; // Optimistic Concurrency Control (OCC; 0 = unsaved)
  private _promotionApplied: boolean = false;
  private _domainEvents: DomainEvent[] = [];

  // Factory method: guarantees an Order is never created in an invalid state
  public static create(id: OrderId, customerId: CustomerId, currency: string = "USD"): Order {
    const order = new Order(id, customerId, OrderStatus.Draft, Money.zero(currency), [], 0, false);
    order._domainEvents.push(new OrderCreatedEvent(id, customerId));
    return order;
  }

  // Reconstitution factory: used strictly by Data Mappers to restore persisted state
  // without re-firing creation events or re-validating historical state transitions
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
    return new Order(id, customerId, status, total, items, version, promotionApplied);
  }

  private constructor(
    id: OrderId,
    customerId: CustomerId,
    status: OrderStatus,
    total: Money,
    items: OrderItem[],
    version: number = 0,
    promotionApplied: boolean = false
  ) {
    this._id = id;
    this._customerId = customerId;
    this._status = status;
    this._total = total;
    this._items = [...items];
    this._version = version;
    this._promotionApplied = promotionApplied;
  }

  public get version(): number { return this._version; }

  // Business behavior encapsulated inside the Aggregate Root (references external Product by ID + price VO)
  // Callers supply itemId via OrderRepositoryPort.nextItemIdentity() to avoid ambient randomness in Domain/
  public addItem(
    productId: ProductId,
    unitPrice: Money,
    quantity: number,
    itemId: OrderItemId
  ): void {
    this.assertDraft();
    if (this._promotionApplied) {
      throw new CannotModifyDiscountedOrderException(this._id);
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new InvalidQuantityException("Quantity must be a positive safe integer");
    }
    if (unitPrice.currency !== this._total.currency) {
      throw new CurrencyMismatchException(
        `Cannot add ${unitPrice.currency} item to ${this._total.currency} order`
      );
    }

    // Atomic update: validate price consistency before mutating _items
    const existingIndex = this._items.findIndex(item => item.productId.equals(productId));
    if (existingIndex >= 0) {
      const existing = this._items[existingIndex];
      if (!existing.unitPrice.equals(unitPrice)) {
        throw new PriceMismatchException(
          `Product ${productId.value} already exists in order with a different unit price`
        );
      }
      this._items[existingIndex] = existing.withAddedQuantity(quantity);
    } else {
      this._items.push(OrderItem.create(itemId, productId, unitPrice, quantity));
    }

    this.recalculateTotal(); // State mutation is strictly internal
  }

  // Checkout-time promotion: locks discounted total without mutating item unit prices
  public applyPromotionalDiscount(region: Region): boolean {
    this.assertDraft();
    if (this._items.length === 0 || !region.isEligibleForPromotions() || this._promotionApplied) {
      return false;
    }

    const eligibleSubtotal = this._items
      .filter(item => item.isEligibleForDiscount())
      .reduce((sum, item) => sum.plus(item.subtotal), Money.zero(this._total.currency));
    if (eligibleSubtotal.cents === 0) {
      return false;
    }

    const discountedEligible = eligibleSubtotal.applyDiscountPercentage(10);
    const discount = eligibleSubtotal.minus(discountedEligible);
    if (discount.cents === 0) {
      // Rounding can erase the discount entirely (e.g. a small eligible subtotal at 10%):
      // do not lock the order for a promotion that changes nothing
      return false;
    }
    this._total = this.calculateItemsSubtotal().minus(discount);
    this._promotionApplied = true;
    return true;
  }

  public finalize(customer: CustomerPricingSummary, pricingService: PricingService): void {
    this.assertDraft();
    if (this._items.length === 0) {
      throw new CannotFinalizeEmptyOrderException(this._id);
    }

    // Business rule: do not stack checkout discounts on top of item-level promotional discounts
    const finalTotal = this._promotionApplied
      ? this._total
      : pricingService.calculateTotal(this._items, customer, this._total.currency);

    if (finalTotal.currency !== this._total.currency) {
      throw new CurrencyMismatchException(
        `Cannot finalize ${this._total.currency} order with ${finalTotal.currency} total`
      );
    }
    const itemsSubtotal = this.calculateItemsSubtotal();
    if (finalTotal.isGreaterThan(itemsSubtotal)) {
      throw new InvalidOrderTotalException(
        `Finalized total ${finalTotal.cents} cannot exceed items subtotal ${itemsSubtotal.cents}`
      );
    }

    this._status = OrderStatus.Finalized;
    this._total = finalTotal;

    // Domain event buffered for post-transaction dispatch
    this._domainEvents.push(new OrderFinalizedEvent(this._id, this._customerId, this._total));
  }

  private assertDraft(): void {
    if (this._status !== OrderStatus.Draft) {
      throw new CannotModifyFinalizedOrderException(this._id);
    }
  }

  private calculateItemsSubtotal(): Money {
    return this._items.reduce(
      (sum, item) => sum.plus(item.subtotal),
      Money.zero(this._total.currency)
    );
  }

  private recalculateTotal(): void {
    this._total = this.calculateItemsSubtotal();
  }

  // Snapshot-and-clear domain events pattern: retains events if transaction fails
  public peekDomainEvents(): readonly DomainEvent[] {
    return [...this._domainEvents];
  }

  public clearDomainEvents(): void {
    this._domainEvents = [];
  }

  public syncVersion(persistedVersion: number): void {
    this._version = persistedVersion;
  }

  // Read-only accessors (OrderItem is immutable, so shallow copy cannot leak state mutation)
  public get id(): OrderId { return this._id; }
  public get customerId(): CustomerId { return this._customerId; }
  public get status(): OrderStatus { return this._status; }
  public get total(): Money { return this._total; }
  public get items(): readonly OrderItem[] { return [...this._items]; }
  public get promotionApplied(): boolean { return this._promotionApplied; }
}
```

---

### ❌ BAD: Anemic Model + Fat Service (Procedural Anti-Pattern)
The model is reduced to a dumb data structure ("bag of getters and setters"). Business rules leak across various services and controllers, leading to duplication, broken invariants, and untestable code.

```typescript
// ── ANTI-PATTERN: Anemic model (dumb data holder) ──
class Order {
  public id: string;
  public customerId: string;
  public items: OrderItem[] = [];
  public status: string;
  public total: number;
}

// ── ANTI-PATTERN: Fat procedural service ──
class OrderService {
  public addItem(order: Order, product: Product, quantity: number): void {
    // ❌ WRONG: Invariant validation leaked into service layer
    if (order.status !== "DRAFT") {
      throw new Error("Cannot modify finalized order");
    }
    if (product.stock < quantity) {
      throw new Error("Insufficient stock");
    }

    // ❌ WRONG: Outside code manipulates internal entity collection directly
    order.items.push({ productId: product.id, price: product.price, quantity });

    // ❌ WRONG: Calculation performed outside the model, prone to calculation drift
    order.total = order.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  }
}
```

---

## 2. Value Objects (Immutability & Structural Equality)

A **Value Object** has no conceptual identity (`id`). It is defined entirely by its attributes, is strictly **immutable**, and self-validates upon construction:

```typescript
// ── DOMAIN LAYER: Value Object ──
export class Money {
  private readonly _amount: number; // Stored in minor units (cents) to avoid floating-point errors
  private readonly _currency: string;

  public static cents(amountInCents: number, currency: string): Money {
    if (!Number.isSafeInteger(amountInCents) || amountInCents < 0) {
      throw new InvalidMoneyAmountException("Money amount must be a non-negative safe integer in cents");
    }
    if (typeof currency !== "string") {
      throw new InvalidCurrencyException("Currency code must be a 3-letter ISO string");
    }
    const normalizedCurrency = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(normalizedCurrency)) {
      throw new InvalidCurrencyException(`Invalid ISO currency code: "${currency}"`);
    }
    return new Money(amountInCents, normalizedCurrency);
  }

  public static zero(currency: string = "USD"): Money {
    return Money.cents(0, currency);
  }

  private constructor(amountInCents: number, currency: string) {
    if (!Number.isSafeInteger(amountInCents) || amountInCents < 0) {
      throw new InvalidMoneyAmountException("Money amount must be a non-negative safe integer in cents");
    }
    this._amount = amountInCents;
    this._currency = currency;
  }

  // Immutability: operations always return a new Value Object instance
  public plus(other: Money): Money {
    this.assertSameCurrency(other);
    return new Money(this._amount + other._amount, this._currency);
  }

  public minus(other: Money): Money {
    this.assertSameCurrency(other);
    if (this._amount < other._amount) {
      throw new InvalidMoneyAmountException("Money result cannot be negative");
    }
    return new Money(this._amount - other._amount, this._currency);
  }

  public times(multiplier: number): Money {
    if (!Number.isFinite(multiplier) || multiplier < 0) {
      throw new InvalidMoneyAmountException("Multiplier must be a non-negative finite number");
    }
    const rounded = Math.round(this._amount * multiplier);
    return new Money(rounded, this._currency);
  }

  public applyDiscountPercentage(percentage: number): Money {
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
      throw new InvalidDiscountException("Discount must be between 0 and 100");
    }
    // Multiply by (100 - percentage) before dividing by 100 to avoid ULP drift in (1 - percentage / 100)
    const discounted = Math.round((this._amount * (100 - percentage)) / 100);
    return new Money(discounted, this._currency);
  }

  // Structural Equality: two Value Objects are equal if all their fields match
  public equals(other: Money): boolean {
    if (!(other instanceof Money)) return false;
    return this._amount === other._amount && this._currency === other._currency;
  }

  public isGreaterThan(other: Money): boolean {
    this.assertSameCurrency(other);
    return this._amount > other._amount;
  }

  private assertSameCurrency(other: Money): void {
    if (this._currency !== other._currency) {
      throw new CurrencyMismatchException(
        `Cannot operate on different currencies: ${this._currency} and ${other._currency}`
      );
    }
  }

  public get cents(): number { return this._amount; }
  public get currency(): string { return this._currency; }
}
```

---

## 3. Ports and Adapters (Dependency Inversion)

### Step 1: The Domain Layer Defines the Port (Interface)
The domain declares what it needs from the outside world using ubiquitous language. It contains **zero** references to SQL, ORMs, HTTP, or cloud SDKs.

```typescript
// ── DOMAIN LAYER: Domain Port (Domain/Ports/OrderRepositoryPort.ts) ──
export interface OrderRepositoryPort {
  findById(id: OrderId): Promise<Order | null>;
  save(order: Order): Promise<void>;
  nextIdentity(): OrderId;
  nextItemIdentity(): OrderItemId;
}
```

### Step 2: The Infrastructure Layer Implements the Adapter
The adapter handles database driver details, SQL queries, and maps database rows to pure domain entities using the Data Mapper pattern. For the complete PostgreSQL DDL, see [PERSISTENCE-AND-ORM.md §2 Step 2](./PERSISTENCE-AND-ORM.md#step-2-database-persistence-schemas-infrastructure-layer); the Optimistic Concurrency Control (`upsertAggregateHeader`), `UNNEST` child-item synchronization, and Transactional Outbox SQL helpers live in [§2 Step 4](./PERSISTENCE-AND-ORM.md#step-4-repository-adapter-infrastructure-layer).

```typescript
// ── INFRASTRUCTURE LAYER: Outbound Adapter ──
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
             ) ORDER BY i.id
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
    return orderRow ? OrderMapper.toDomain(orderRow, orderRow.items) : null;
  }

  async save(order: Order): Promise<void> {
    const { orderRecord, itemRecords } = OrderMapper.toPersistence(order);
    const domainEvents = order.peekDomainEvents();

    await this.db.transaction(async (tx) => {
      // Atomic OCC header upsert + order_items sync + outbox_messages append
      // (Full SQL helper bodies shown in PERSISTENCE-AND-ORM.md §2 Step 4)
      const committedVersion = await this.upsertAggregateHeader(tx, orderRecord, order.version);
      await this.syncOrderItems(tx, orderRecord.id, itemRecords);
      await this.appendOutboxEvents(tx, orderRecord.id, domainEvents);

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
}
```

### Step 3: The Composition Root Wires Port to Adapter
The Composition Root (application bootstrap or DI container) binds the port interface to the adapter implementation at startup.

```typescript
// ── COMPOSITION ROOT: DI Wiring (main.ts / app.module.ts) ──
const pool = createDatabasePool(config.databaseUrl);
const driver = new PostgresDriverClient(pool);                     // Implements DriverClient (query + begin/rollback)
const db: DatabaseClient = new AmbientTransactionalClient(driver); // Ambient UoW-aware client (PERSISTENCE-AND-ORM.md §4)
const orderRepository: OrderRepositoryPort = new PostgresOrderRepository(db);
const customerSummaryAdapter: CustomerSummaryPort = new HttpCustomerSummaryAdapter(identityClient);
const pricingService = new PricingService();

// Injected into application service via constructor (CustomerSummaryPort is an ACL to Identity context)
const finalizeOrderService = new FinalizeOrderService(orderRepository, customerSummaryAdapter, pricingService);
```

---

## 4. Application Service (Use Case Orchestration)

An **Application Service** coordinates a specific business use case. It orchestrates the lifecycle: fetch domain aggregates and cross-context ACL summaries via ports → invoke pure domain methods → persist updated state via ports. It **never contains domain rules**.

```typescript
// ── DOMAIN LAYER: Smart Enum interface (test implementation TestRegion shown in §8.3) ──
export interface Region {
  readonly code: string;
  isEligibleForPromotions(): boolean;
}

// ── DOMAIN LAYER: Anti-Corruption Layer (ACL) Port to Identity Context ──
export interface CustomerPricingSummary {
  readonly isVip: boolean;
  readonly region: Region;
}

export interface CustomerSummaryPort {
  getPricingSummary(customerId: CustomerId): Promise<CustomerPricingSummary | null>;
}

// ── APPLICATION LAYER: Input Command DTO ──
export interface FinalizeOrderCommand {
  readonly orderId: string;
  readonly customerId: string;
}

// ── APPLICATION LAYER: Use Case Orchestrator ──
// Finalizes an existing Draft order: loads the aggregate, verifies ownership,
// computes the final total via the Domain Service, and persists atomically.
export class FinalizeOrderService {
  constructor(
    private readonly orderRepo: OrderRepositoryPort,
    private readonly customerSummaryPort: CustomerSummaryPort, // ACL port, never foreign Customer aggregate
    private readonly pricingService: PricingService,           // Domain Service
  ) {}

  async execute(command: FinalizeOrderCommand): Promise<void> {
    const orderId = new OrderId(command.orderId);
    const customerId = new CustomerId(command.customerId);

    // 1. Fetch owning aggregate, verify ownership, and load read-only ACL summary via ports
    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new OrderNotFoundException(orderId);
    if (!order.customerId.equals(customerId)) {
      throw new OrderOwnershipMismatchException(orderId, customerId);
    }

    const customerSummary = await this.customerSummaryPort.getPricingSummary(order.customerId);
    if (!customerSummary) throw new CustomerNotFoundException(order.customerId);

    // 2. Invoke pure domain logic (Aggregate Root enforces invariant via Domain Service)
    order.finalize(customerSummary, this.pricingService); // Buffers OrderFinalizedEvent inside aggregate

    // 3. Persist state + outbox events atomically (see PERSISTENCE-AND-ORM.md);
    // repository snapshots peekDomainEvents(), commits them to outbox_messages,
    // and calls clearDomainEvents() only after the transaction succeeds.
    // A background outbox relay publishes committed events to the broker.
    await this.orderRepo.save(order);
  }
}
```

---

## 5. Domain Service vs Application Service

| Dimension | Domain Service | Application Service |
|---|---|---|
| **Layer** | `Domain/Services/` | `Application/` (or `Application/Handlers/`) |
| **Responsibility** | Complex business calculations/rules spanning **2+ domain models / inputs** | Use-case orchestration (fetch, call, save, notify) |
| **I/O & Side Effects** | **Zero I/O** (pure CPU calculations, no DB, no network) | Handles I/O via ports (DB, ACL summaries, payment gateways) |
| **Signatures** | Pure domain objects/VOs in → Domain values/objects out | Commands/DTOs in → Result DTOs out |

### ✅ GOOD: Domain Service (Pure Cross-Entity / Policy Logic)
When a business rule involves multiple domain concepts (e.g. order lines + customer pricing tier) without I/O:

```typescript
// ── DOMAIN LAYER: Domain Service ──
// Pure business calculation using OrderItems + ACL CustomerPricingSummary. Zero I/O dependencies.
export class PricingService {
  public calculateTotal(
    items: readonly OrderItem[],
    customer: CustomerPricingSummary,
    orderCurrency: string = "USD"
  ): Money {
    const baseTotal = items.reduce(
      (sum, item) => sum.plus(item.subtotal),
      Money.zero(orderCurrency)
    );

    // Business rule: VIP customers get 10% discount; high-volume orders get 5%
    // (Fixed minor-unit threshold assumes 2-decimal currencies; parameterize per currency for JPY/KWD)
    if (customer.isVip) {
      return baseTotal.applyDiscountPercentage(10);
    }
    if (baseTotal.isGreaterThan(Money.cents(50000, orderCurrency))) {
      return baseTotal.applyDiscountPercentage(5);
    }

    return baseTotal;
  }
}
```

### ❌ BAD: Placing Cross-Entity Rules into Application Services
When business rules are placed inside an application service, the domain becomes anemic and business rules cannot be tested without mocking application repositories.

```typescript
// ── ANTI-PATTERN: Business rule disguised as orchestration ──
class AnemicFinalizeOrderService {
  async execute(command: FinalizeOrderCommand) {
    const order = await this.orderRepo.findById(new OrderId(command.orderId));
    // Direct Customer-aggregate access (instead of the CustomerSummaryPort ACL) is part of this anti-pattern
    const customer = await this.customerRepo.findById(order.customerId);

    // ❌ WRONG: Business rule leaked into Application Service!
    let total = order.subtotal;
    if (customer.tier === "VIP") {
      total = total * 0.9; // Leaked domain calculation!
    }

    order.total = total; // Anemic model mutation
    await this.orderRepo.save(order);
  }
}
```

### Summary: When to Use a Domain Service
- **USE A DOMAIN SERVICE WHEN:**
  - The business operation spans **2 or more distinct aggregates** and does not naturally belong to either.
  - The operation is a **pure business calculation** (no database lookups, no network calls).
  - Placing the rule inside Entity A would create an unnatural dependency on Entity B.
- **DO NOT USE (KEEP LOGIC IN THE ENTITY WHEN):**
  - The rule involves only **one entity's own state** (e.g. `order.addItem()` belongs inside `Order`).
  - You are tempted to create a Domain Service for every single operation — this leads back to anemic procedural scripts.

---

## 6. CQRS & Query Optimization (Read Path vs. Write Path)

In Domain-Driven Design and Explicit Architecture, treating Read operations and Write operations symmetrically is a major anti-pattern.

### ❌ The Anti-Pattern: Routing Reads Through Aggregate Roots
```text
Client ──> Controller ──> Application Service ──> OrderRepository.findAll()
                                                          │ (Hydrates 100 Order Aggregates)
                                                          ▼
Client ◄── OrderSummaryDto[] ◄── Map 100 Entities to DTOs
```
* **Why this fails in production:**
  1. **N+1 Query Explosion:** Hydrating 100 `Order` aggregate roots fetches hundreds of child `OrderItem` rows and executes Data Mapper transformations.
  2. **Memory & CPU Waste:** Aggregates load business methods, event buffers, and invariants that are 100% useless for read-only rendering.
  3. **Inability to Optimize:** You cannot write clean SQL JOINs, pagination offsets, or DB indexes because the repository interface is locked to returning the pure `Order` entity.

### ✅ The Solution: CQRS (Command Query Responsibility Segregation)

Separate the codebase into **Commands (Write Path)** and **Queries (Read Path)**:

```text
┌─────────────────────────────────────────────────────────────────────────────────┐
│ WRITE PATH (Commands): Enforces Business Rules & State Mutations                │
│ Controller ──> Command ──> UseCase Handler ──> Aggregate Root ──> Repository.save()│
└─────────────────────────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────────────────────────┐
│ READ PATH (Queries): High-Performance Projections, Zero Domain Overhead        │
│ Controller ──> Query ──> Query Handler ──> Direct SQL / Projections ──> View DTO│
└─────────────────────────────────────────────────────────────────────────────────┘
```

#### Read Path Code Example: Direct Database Projection

Queries completely bypass Domain Entities and Repositories, executing raw SQL or optimized ORM projections directly into read-only DTOs:

```typescript
// ── DOMAIN LAYER: Read Port & Projection Contract (Domain/Ports/OrderSummaryReaderPort.ts) ──
// Placed in Domain/Ports/ (alongside write ports) so Infrastructure implements it without
// importing Application/, preserving sibling ring isolation (EXPLICIT-ARCHITECTURE.md §2).
export interface OrderSummaryCriteria {
  readonly customerId: string;
  readonly page: number;
  readonly limit: number;
}

export interface OrderSummaryDto {
  readonly orderId: string;
  readonly status: string;
  readonly totalCents: number;
  readonly currency: string;
  readonly itemCount: number;
  readonly placedAt: string;
}

export interface OrderSummaryReaderPort {
  getCustomerOrders(criteria: OrderSummaryCriteria): Promise<OrderSummaryDto[]>;
}

// ── APPLICATION LAYER: Validated Read Query & Handler ──
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class GetCustomerOrdersQuery implements OrderSummaryCriteria {
  public static readonly MAX_LIMIT = 100;

  constructor(
    public readonly customerId: string,
    public readonly page: number = 1,
    public readonly limit: number = 20
  ) {
    if (!UUID_PATTERN.test(customerId)) {
      throw new InvalidQueryException("customerId must be a valid UUID");
    }
    if (!Number.isInteger(page) || page < 1) {
      throw new InvalidPaginationException("Page must be >= 1");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > GetCustomerOrdersQuery.MAX_LIMIT) {
      throw new InvalidPaginationException(
        `Limit must be between 1 and ${GetCustomerOrdersQuery.MAX_LIMIT}`
      );
    }
  }
}

export class GetCustomerOrdersHandler {
  constructor(private readonly reader: OrderSummaryReaderPort) {}

  execute(query: GetCustomerOrdersQuery): Promise<OrderSummaryDto[]> {
    return this.reader.getCustomerOrders(query);
  }
}

// ── INFRASTRUCTURE LAYER: Optimized SQL Projection Adapter ──
export class SqlOrderSummaryReader implements OrderSummaryReaderPort {
  constructor(private readonly db: DatabaseClient) {}

  async getCustomerOrders(criteria: OrderSummaryCriteria): Promise<OrderSummaryDto[]> {
    const offset = (criteria.page - 1) * criteria.limit;

    // Single optimized SQL query with JOIN and COUNT: zero Domain Aggregates hydrated!
    const result = await this.db.query<OrderSummaryRow>(
      `SELECT
         o.id AS order_id,
         o.status,
         o.total_amount_cents,
         o.currency,
         o.created_at,
         COUNT(i.id) AS item_count
       FROM orders o
       LEFT JOIN order_items i ON i.order_id = o.id
       WHERE o.customer_id = $1
       GROUP BY o.id, o.status, o.total_amount_cents, o.currency, o.created_at
       ORDER BY o.created_at DESC, o.id DESC
       LIMIT $2 OFFSET $3`,
      [criteria.customerId, criteria.limit, offset]
    );

    return result.rows.map(row => ({
      orderId: row.order_id,
      status: row.status,
      totalCents: row.total_amount_cents,
      currency: row.currency,
      itemCount: Number(row.item_count),
      placedAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    }));
  }
}
```

---

## 7. Validation Boundaries: Syntactic (DTO) vs. Semantic (Domain Invariants)

A common source of confusion in DDD is where validation belongs. Validation operates at two strictly separate boundaries:

| Dimension | Syntactic Validation (Input Validation) | Semantic Validation (Domain Invariants) |
|---|---|---|
| **Location** | **Presentation Layer** (DTO, Form, Router) *(or **Application Layer** Command/Query DTO in CQRS)* | **Domain Layer** (Entities, Value Objects) |
| **Tooling** | Zod, Pydantic, FluentValidation, FormRequest | Pure language code (classes, methods, exceptions) |
| **Question Asked** | *"Is the incoming payload structurally well-formed?"* | *"Is this business operation permitted in current state?"* |
| **Scope** | Data types, required fields, string length, regex patterns, email formats, numeric ranges | Business rules, state machine transitions, balances, stock availability, credit limits |
| **Failure Response** | HTTP `400 Bad Request` / `422 Unprocessable Entity` | Domain Exception ➔ mapped to HTTP `409 Conflict` / `422` |

> 💡 **CQRS & Application Pipeline Note:**
> In CQRS architectures, syntactic payload validation may occur either in the Presentation layer (controller/middleware) or upon entry to the Application layer (via pipeline behaviors, command handler middleware, or constructor validation on Command/Query DTOs).
>
> In either case, the fundamental boundary rule holds: syntactic input validation rejects malformed structures before domain entities or domain services are invoked.

### Code Example: Two-Tier Validation

```typescript
// ── 1. PRESENTATION LAYER: Syntactic Validation (e.g. Zod Schema) ──
import type { NextFunction, Request, Response } from "express";
import { z } from "zod";

export const AddItemToOrderSchema = z.object({
  orderId: z.string().uuid("Invalid order ID format"),
  productId: z.string().uuid("Invalid product ID format"),
  quantity: z.number().int().positive("Quantity must be at least 1").max(10_000, "Quantity cannot exceed 10,000"),
});

export type AddItemToOrderPayload = z.infer<typeof AddItemToOrderSchema>;

// Shared 4xx map for the order endpoints (add-item, finalize, apply-promotion).
// Matched errors respond with err.message; anything unmatched — including the
// 500-class InvalidPersistedStateException corruption contract — falls through
// to next(err) and the global error handler, so persistence internals never leak.
const DOMAIN_ERROR_STATUSES: ReadonlyArray<readonly [abstract new (...args: never[]) => Error, number]> = [
  [OrderNotFoundException, 404],
  [OrderOwnershipMismatchException, 404], // Ownership mismatch must not reveal foreign orders
  [ProductNotFoundException, 404],
  [CustomerNotFoundException, 404], // Finalize / apply-promotion ACL lookup
  [CannotModifyFinalizedOrderException, 409],
  [CannotModifyDiscountedOrderException, 409],
  [PriceMismatchException, 409],
  [InvalidOrderTotalException, 409],
  [ConcurrencyException, 409],
  [InvalidQuantityException, 422],
  [CurrencyMismatchException, 422],
  [InvalidMoneyAmountException, 422],
  [InvalidCurrencyException, 422],
];

function resolveDomainErrorStatus(err: unknown): number | null {
  for (const [ErrorType, status] of DOMAIN_ERROR_STATUSES) {
    if (err instanceof ErrorType) return status;
  }
  return null;
}

// Controller parses HTTP input — fails fast before ever reaching the domain:
export function createAddItemAction(addItemHandler: AddItemHandler) {
  return async function addItemAction(req: Request, res: Response, next: NextFunction): Promise<void> {
    const body = typeof req.body === "object" && req.body !== null && !Array.isArray(req.body) ? req.body : {};
    const result = AddItemToOrderSchema.safeParse({
      ...body,
      orderId: req.params.orderId,
    });
    if (!result.success) {
      res.status(400).json({ errors: result.error.flatten() });
      return;
    }
    const payload: AddItemToOrderPayload = result.data;
    try {
      // Data is syntactically valid; map Presentation payload to Application Command DTO
      await addItemHandler.execute({
        orderId: payload.orderId,
        productId: payload.productId,
        quantity: payload.quantity,
      });
      res.status(200).json({ status: "added" });
    } catch (err) {
      const status = resolveDomainErrorStatus(err);
      if (status !== null && err instanceof Error) {
        res.status(status).json({ error: err.message });
        return;
      }
      next(err);
    }
  };
}

// ── 2. APPLICATION LAYER: Handler Bridges the Two Tiers ──
// Application defines its own Command DTO (never imports Presentation payload types).
// The request never carries the price: the handler resolves the authoritative
// price via the Catalog ACL port, then delegates every semantic rule to the aggregate.
export interface AddItemToOrderCommand {
  readonly orderId: string;
  readonly productId: string;
  readonly quantity: number;
}

export interface ProductCatalogPort { // ACL port contract (domain-side, analogous to CustomerSummaryPort)
  getProductPrice(productId: ProductId): Promise<Money | null>;
}

export class AddItemHandler {
  constructor(
    private readonly orderRepo: OrderRepositoryPort,
    private readonly productCatalog: ProductCatalogPort,
  ) {}

  async execute(command: AddItemToOrderCommand): Promise<void> {
    const orderId = new OrderId(command.orderId);
    const productId = new ProductId(command.productId);

    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new OrderNotFoundException(orderId);
    // Ownership check (order.customerId.equals(authenticatedCustomerId)) omitted for brevity — see FinalizeOrderService

    const unitPrice = await this.productCatalog.getProductPrice(productId);
    if (!unitPrice) throw new ProductNotFoundException(productId);

    // Generate child ID through the repository port so production flow avoids ambient randomness in Domain/
    const itemId = this.orderRepo.nextItemIdentity();

    // Semantic invariants (state, quantity, currency, price-match) live in the aggregate
    order.addItem(productId, unitPrice, command.quantity, itemId);
    await this.orderRepo.save(order);
  }
}

// ── 3. DOMAIN LAYER: Semantic Invariant Enforcement (full body in Section 1) ──
// Order.addItem() validates state (assertDraft), promotion lock, quantity, currency,
// and price consistency before creating/updating OrderItem and recalculating the total.
```

### Exception Contract Reference

Exception and error class names in these examples are canonical contracts, not placeholders. When adapting code examples to a project's language and framework (Step 7 of the workflow), preserve each exception's layer, semantics, and recommended HTTP mapping:

| Exception | Layer | Semantics | Recommended HTTP status |
|---|---|---|---|
| `OrderNotFoundException` | Application | Aggregate not found by id | 404 |
| `OrderOwnershipMismatchException` | Application | `command.customerId` differs from `order.customerId` | 404 (do not reveal foreign orders) |
| `CustomerNotFoundException` | Application | Customer pricing summary not found via ACL (`CustomerSummaryPort` returned null) | 404 |
| `ProductNotFoundException` | Application | Product price not found in the Catalog ACL (`ProductCatalogPort` returned null) | 404 |
| `InvalidPaginationException` | Application (read side) | `page`/`limit` outside the validated range | 400 |
| `InvalidQueryException` | Application (read side) | Query parameter fails format validation (e.g. non-UUID `customerId`) | 400 |
| `CannotModifyFinalizedOrderException` | Domain (aggregate root) | Mutation attempted after `Finalized` status | 409 |
| `CannotModifyDiscountedOrderException` | Domain (aggregate root) | Mutation attempted after promotion lock | 409 |
| `PriceMismatchException` | Domain (aggregate root) | Same product re-added with a different unit price | 409 |
| `InvalidOrderTotalException` | Domain (aggregate root) | Finalized total exceeds the items subtotal | 409 |
| `InvalidQuantityException` | Domain (aggregate root) | Quantity is not a positive integer | 422 |
| `CurrencyMismatchException` | Domain (aggregate root / Money VO) | Item or computed total currency differs from the order currency | 422 |
| `InvalidCurrencyException` | Domain (Money VO) | Currency code is not a 3-letter ISO string | 422 |
| `InvalidMoneyAmountException` | Domain (Money VO) | Amount is negative or not an integer number of cents | 422 |
| `ConcurrencyException` | Infrastructure (repository adapter) | OCC version conflict, duplicate create, or stale/deleted aggregate | 409 |
| `InvalidPersistedStateException` | Domain / Persistence contract (or Infrastructure mapper) | Corrupted persisted data: unknown `OrderStatus`, invalid persisted `version`, or invalid persisted child values (e.g. non-positive `OrderItem` quantity) | 500 (corrupted persisted data) |

Adapt names to the project's exception hierarchy and error response format; keep the layer placement and HTTP semantics. In multi-module builds with strict inward dependencies, declare `InvalidPersistedStateException` in a Domain-accessible exception module (or catch Domain validation errors in the mapper and rethrow it there) so `OrderItem.reconstitute` never imports from `Infrastructure/`.

---

## 8. Architectural Principles in Code: SOLID & GRASP in Domain Modeling

Clean Architecture and Domain-Driven Design are the direct, practical realization of the **SOLID** and **GRASP** (General Responsibility Assignment Software Patterns) principles. Rather than abstract academic rules, they serve as daily decision heuristics for class boundaries, dependency flow, and method placement.

### Quick Reference: Mapping Principles to Architecture

| Principle | Architectural Manifestation | Concrete Code Expression |
|---|---|---|
| **DIP** *(Dependency Inversion)* | Ports & Adapters (Hexagonal) | `OrderRepositoryPort` in `Domain/`, `PostgresOrderRepository` in `Infrastructure/` |
| **ISP** *(Interface Segregation)* | Focused, role-based domain ports | Domain ports declare only use-case-relevant queries/commands, never generic 50-method `IRepository<T>` |
| **SRP** *(Single Responsibility)* | Strict layer and component isolation | Handler orchestrates 1 use case; Entity enforces its own invariants; Adapter translates transport/SQL |
| **OCP** *(Open-Closed)* | Extensibility via interfaces | Swapping persistence or adding payment providers requires zero changes in Domain/Application |
| **LSP** *(Liskov Substitution)* | 100% interchangeable adapters & fakes | `InMemoryOrderRepository` behaves identically to `PostgresOrderRepository` in automated tests |
| **Information Expert** *(GRASP)* | Rich Domain Model | Behavior lives where state lives: `order.addItem()` and `order.recalculateTotal()` belong inside `Order` |
| **Creator** *(GRASP)* | Aggregate Root boundary | The `Order` aggregate root creates and controls `OrderItem`; external callers never instantiate items directly |
| **Pure Fabrication** *(GRASP)* | Domain Services & Mappers | `PricingService`, `OrderMapper`, and `UnitOfWork` are synthetic concepts invented for high cohesion |
| **Protected Variations** *(GRASP)* | Anti-Corruption Layer (ACL) | External APIs or database driver shifts are absorbed by boundary adapters without impacting core domain |

---

### 8.1 Information Expert & "Tell, Don't Ask" vs. Train Wrecks (Law of Demeter)

The **Information Expert** principle states that responsibility should be assigned to the class that holds the information necessary to fulfill it. This directly yields the **"Tell, Don't Ask"** principle and satisfies the **Law of Demeter** (Principle of Least Knowledge): code should tell an object what to do, not ask for its internal state and do the work on its behalf.

#### ❌ Anti-Pattern: "Train Wreck" Getter Traversal & Anemic Manipulation
```typescript
// Outside caller (e.g. Service or Controller) navigates internal object graph
class OrderService {
  public applyDiscount(order: Order, customer: Customer): void {
    // ❌ Violates Law of Demeter: navigating deep object structures
    // ❌ Violates Information Expert: caller performs calculations using Order's data
    if (customer.getAddress().getCountry() === "US") {
      const items = order.getItems();
      for (const item of items) {
        if (item.getPrice().getAmount() > 10000) { // > $100.00 in cents
          const newPrice = Math.round(item.getPrice().getAmount() * 0.9);
          item.setPrice(Money.cents(newPrice, "USD")); // Leaking internal mutation!
        }
      }
      // Manually updating order total from outside:
      const totalCents = items.reduce((acc, i) => acc + i.getPrice().getAmount() * i.getQuantity(), 0);
      order.setTotal(Money.cents(totalCents, "USD"));
    }
  }
}
```

#### ✅ Clean Pattern: "Tell, Don't Ask" (Encapsulated Expert)
```typescript
export interface ApplyOrderPromotionCommand {
  readonly orderId: string;
  readonly customerId: string;
}

// Caller simply tells the aggregate what operation to perform:
export class ApplyOrderPromotionService {
  constructor(
    private readonly orderRepo: OrderRepositoryPort,
    private readonly customerSummaryPort: CustomerSummaryPort,
  ) {}

  public async execute(command: ApplyOrderPromotionCommand): Promise<void> {
    const orderId = new OrderId(command.orderId);
    const customerId = new CustomerId(command.customerId);

    const order = await this.orderRepo.findById(orderId);
    if (!order) throw new OrderNotFoundException(orderId);
    if (!order.customerId.equals(customerId)) {
      throw new OrderOwnershipMismatchException(orderId, customerId);
    }

    const customerSummary = await this.customerSummaryPort.getPricingSummary(order.customerId);
    if (!customerSummary) throw new CustomerNotFoundException(order.customerId);

    // ✅ "Tell, Don't Ask": The aggregate root evaluates its items and guards its own invariants
    if (order.applyPromotionalDiscount(customerSummary.region)) {
      await this.orderRepo.save(order);
    }
  }
}

// Inside the Aggregate Root (Information Expert):
// Order.applyPromotionalDiscount(region) in Section 1 evaluates eligible items,
// calculates the 10% discount, updates _total, and locks _promotionApplied atomically.
```

---

### 8.2 Interface Segregation Principle (ISP): Focused Ports vs. The "God Repository"

The **Interface Segregation Principle (ISP)** requires that clients should not be forced to depend on interfaces they do not use. In architecture, a common pitfall is the generic "God Repository" that forces use-case handlers to couple to dozens of unused database capabilities.

#### ❌ Anti-Pattern: The Generic "God Repository" Interface
```typescript
// ❌ Violates ISP: mixes transactional write methods, raw queries, pagination, and ORM internals
interface IRepository<T> {
  findById(id: string): Promise<T>;
  findAll(): Promise<T[]>;
  findByPredicate(predicate: (entity: T) => boolean): Promise<T[]>;
  getQueryable(): IQueryable<T>; // Leaks ORM expression trees into domain!
  attach(entity: T): void;       // Leaks persistence tracking mechanics
  bulkInsert(entities: T[]): Promise<void>;
  count(): Promise<number>;
}
```

#### ✅ Clean Pattern: Role-Specific Domain Ports
```typescript
// ✅ Adheres to ISP: minimal, ubiquitous-language interfaces tailored strictly to use cases
export interface OrderRepositoryPort {
  findById(id: OrderId): Promise<Order | null>;
  save(order: Order): Promise<void>;
  nextIdentity(): OrderId;
  nextItemIdentity(): OrderItemId;
}

// Separate Read-Side Port in Domain/Ports/ for Query use cases (CQRS):
export interface OrderSummaryReaderPort {
  getCustomerOrders(criteria: OrderSummaryCriteria): Promise<OrderSummaryDto[]>;
}
```

---

### 8.3 Liskov Substitution Principle (LSP): Testability via Contract-Compliant Fakes

Under the **Liskov Substitution Principle (LSP)**, any implementation of an abstraction must be completely swappable without breaking the correctness of the calling code. In Clean Architecture, this enables lightning-fast unit tests using **In-Memory Repository Fakes** instead of heavy database containers or fragile mock assertions (`mock.verify()`).

#### ✅ Clean Pattern: Fully Substitutable In-Memory Fake
```typescript
// In-memory fake implementing OrderRepositoryPort with exact semantic fidelity:
export class InMemoryOrderRepository implements OrderRepositoryPort {
  private readonly storage = new Map<string, Order>();
  public readonly outbox: DomainEvent[] = [];

  private cloneItems(items: readonly OrderItem[]): OrderItem[] {
    return items.map(item =>
      OrderItem.reconstitute(item.id, item.productId, item.unitPrice, item.quantity)
    );
  }

  async findById(id: OrderId): Promise<Order | null> {
    const order = this.storage.get(id.value);
    if (!order) return null;
    // LSP contract guarantee: returns a reconstituted copy preserving repository isolation
    return Order.reconstitute(
      order.id,
      order.customerId,
      order.status,
      order.total,
      this.cloneItems(order.items),
      order.version,
      order.promotionApplied
    );
  }

  async save(order: Order): Promise<void> {
    // Concurrency check simulation (OCC), including deleted/stale version detection:
    const existing = this.storage.get(order.id.value);
    if ((!existing && order.version !== 0) || (existing && existing.version !== order.version)) {
      throw new ConcurrencyException("Optimistic lock conflict");
    }

    const nextVersion = existing ? existing.version + 1 : 1;
    const events = order.peekDomainEvents();
    const snapshot = Order.reconstitute(
      order.id,
      order.customerId,
      order.status,
      order.total,
      this.cloneItems(order.items),
      nextVersion,
      order.promotionApplied
    );
    this.storage.set(order.id.value, snapshot);
    this.outbox.push(...events);
    // This fake commits eagerly: syncVersion/clearDomainEvents run immediately, not behind
    // afterCommit hooks like PostgresOrderRepository. For multi-aggregate UnitOfWork rollback
    // tests, use a variant that stages writes and defers both calls the same way.
    order.syncVersion(nextVersion);
    order.clearDomainEvents();
  }

  nextIdentity(): OrderId {
    return new OrderId(crypto.randomUUID());
  }

  nextItemIdentity(): OrderItemId {
    return new OrderItemId(crypto.randomUUID());
  }
}

// Smart Enum / Value Object used by CustomerSummaryPort and Order.applyPromotionalDiscount()
class TestRegion implements Region {
  public static readonly US = new TestRegion("US", true);
  private constructor(
    public readonly code: string,
    private readonly promoEligible: boolean
  ) {}
  public isEligibleForPromotions(): boolean { return this.promoEligible; }
}

class InMemoryCustomerSummaryPort implements CustomerSummaryPort {
  private readonly summaries = new Map<string, CustomerPricingSummary>();

  public seed(customerId: string, summary: CustomerPricingSummary): void {
    this.summaries.set(customerId, summary);
  }

  async getPricingSummary(customerId: CustomerId): Promise<CustomerPricingSummary | null> {
    return this.summaries.get(customerId.value) ?? null;
  }
}

// ── TEST: Tests use case logic in milliseconds with ZERO database or Docker setup ──
describe("FinalizeOrderService", () => {
  it("finalizes order, records outbox event, and saves state via substitutable port", async () => {
    const fakeOrderRepo = new InMemoryOrderRepository();
    const fakeCustomerSummaryPort = new InMemoryCustomerSummaryPort();
    fakeCustomerSummaryPort.seed("cust-1", { isVip: true, region: TestRegion.US });
    const pricingService = new PricingService();

    const service = new FinalizeOrderService(fakeOrderRepo, fakeCustomerSummaryPort, pricingService);

    // Seed test state directly through domain methods (Product referenced by ID + Money VO)
    const order = Order.create(fakeOrderRepo.nextIdentity(), new CustomerId("cust-1"));
    order.addItem(new ProductId("prod-1"), Money.cents(1000, "USD"), 2, fakeOrderRepo.nextItemIdentity());
    await fakeOrderRepo.save(order);

    await service.execute({ orderId: order.id.value, customerId: "cust-1" });

    const saved = await fakeOrderRepo.findById(order.id);
    expect(saved?.status).toBe(OrderStatus.Finalized);
    expect(saved?.total.cents).toBe(1800); // 2000 cents - 10% VIP discount
    expect(saved?.version).toBe(2);
    expect(fakeOrderRepo.outbox.some(e => e instanceof OrderFinalizedEvent)).toBe(true);
  });
});
```

---

### 8.4 Creator & Aggregate Roots vs. Free-Floating Child Entities

The **Creator** pattern (GRASP) guides the decision of who should create an instance. In Domain-Driven Design, child entities (such as `OrderItem`) must be created and managed exclusively by their containing **Aggregate Root** (`Order`), ensuring that invariants (pricing, quantity bounds, status checks) are never bypassed.

```typescript
// ── CHILD ENTITY: Immutable inside the aggregate boundary ──
export class OrderItem {
  private readonly _id: OrderItemId;
  private readonly _productId: ProductId;
  private readonly _unitPrice: Money;
  private readonly _quantity: number;

  // Private constructor: creation goes through OrderItem.create (via Order) or OrderItem.reconstitute (via Mappers)
  private constructor(id: OrderItemId, productId: ProductId, unitPrice: Money, quantity: number) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new InvalidQuantityException("Quantity must be a positive safe integer");
    }
    this._id = id;
    this._productId = productId;
    this._unitPrice = unitPrice;
    this._quantity = quantity;
  }

  /** @internal Intended strictly for Aggregate Root creation */
  public static create(id: OrderItemId, productId: ProductId, unitPrice: Money, quantity: number): OrderItem {
    return new OrderItem(id, productId, unitPrice, quantity);
  }

  /** @internal Intended strictly for Persistence Mappers / Repository reconstitution.
   *  Corrupted persisted values raise InvalidPersistedStateException (the persistence
   *  corruption contract) — never domain exceptions: this data never passed creation. */
  public static reconstitute(id: OrderItemId, productId: ProductId, unitPrice: Money, quantity: number): OrderItem {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      throw new InvalidPersistedStateException(
        `Corrupted persisted quantity for order item ${id.value}: ${quantity}`
      );
    }
    return new OrderItem(id, productId, unitPrice, quantity);
  }

  public get subtotal(): Money {
    return this._unitPrice.times(this._quantity);
  }

  public isEligibleForDiscount(): boolean {
    // Fixed minor-unit threshold assumes 2-decimal currencies; parameterize per currency for JPY/KWD
    return this._unitPrice.isGreaterThan(Money.cents(10000, this._unitPrice.currency));
  }

  /** @internal */
  public withAddedQuantity(additional: number): OrderItem {
    if (!Number.isSafeInteger(additional) || additional <= 0) {
      throw new InvalidQuantityException("Additional quantity must be a positive safe integer");
    }
    return new OrderItem(this._id, this._productId, this._unitPrice, this._quantity + additional);
  }

  // Read-only getters...
  public get id(): OrderItemId { return this._id; }
  public get productId(): ProductId { return this._productId; }
  public get unitPrice(): Money { return this._unitPrice; }
  public get quantity(): number { return this._quantity; }
}

// ── AGGREGATE ROOT: Acts as Creator and Consistency Boundary ──
// External clients NEVER call OrderItem.create(...) or access an OrderItemRepository.
// Order.addItem() (full invariant + creator implementation in Section 1) owns OrderItem lifecycle:
// - Validates state (assertDraft), promotion lock, quantity, and currency
// - Replaces existing OrderItem via existing.withAddedQuantity(quantity) or creates OrderItem.create(...)
// - Calls this.recalculateTotal() atomically inside the aggregate boundary
```

---

### 8.5 Pure Fabrication: Balancing Domain Purity and Clean Architecture

A **Pure Fabrication** (GRASP) is a class that does not represent a concept in the business problem domain, but is invented to achieve **High Cohesion**, **Low Coupling**, and **Single Responsibility**.

When applying Clean Architecture:
1. **Domain Services (`PricingService`):** Invented when a business calculation spans multiple entities (Order and Customer) so neither entity is coupled to the other.
2. **Data Mappers (`OrderMapper`):** Invented so the `Order` entity remains 100% pure TypeScript/Python/Java, with zero knowledge of database tables, column names, or SQL types.
3. **Factories & Specifications (`OrderCanBeCancelledSpecification`):** Invented to encapsulate complex validation predicates or creation mechanics outside the entity body.
