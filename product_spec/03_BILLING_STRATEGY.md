# AI Coach OS — Billing Strategy

## Главная правка

Для РФ/СНГ нельзя делать Stripe-only billing.

Основной провайдер:

> YooKassa

Дополнительный провайдер:

> Stripe

Опционально:

> Telegram Stars — если продаём цифровые услуги внутри Telegram и правила Telegram требуют оплату через Stars.

---

## Billing architecture

Нужен provider-agnostic Billing Service.

```text
Billing Domain
  ├── Plans
  ├── Subscriptions
  ├── Entitlements
  ├── Usage Counters
  ├── Invoices/Payments
  └── Provider adapters
        ├── YooKassaProvider
        ├── StripeProvider
        ├── TelegramStarsProvider
        └── ManualProvider
```

Нельзя хардкодить Stripe/YooKassa в domain logic.

---

## Providers

### YooKassa

Primary for RU/CIS.

Использовать для:

- оплаты подписки;
- сохранения способа оплаты;
- автоплатежей;
- вебхуков;
- чеков/платежных статусов.

Important:

- автоплатежи работают через сохранённое платёжное средство;
- пользователь должен согласиться на сохранение способа оплаты;
- повторные списания и логика периодичности управляются на нашей стороне;
- подключение автоплатежей в production может требовать настройки/менеджера YooKassa.

### Stripe

Secondary for international market.

Использовать для:

- international cards;
- subscriptions;
- customer portal;
- invoices.

### Telegram Stars

Use only if needed.

Telegram states that digital goods/services sold inside Telegram bot/mini app ecosystem should use Stars/XTR. Because our SaaS subscription is a digital service, before final launch we need legal/product decision:

- либо оплата подписки через внешнюю web checkout page с YooKassa;
- либо Telegram Stars для Telegram-native покупок;
- либо Telegram используется только как auth/interface, а billing находится во внешнем web account.

---

## Recommended MVP payment flow

### Default RU/CIS flow

1. User opens Billing screen in Telegram Mini App.
2. Selects plan.
3. Backend creates YooKassa payment.
4. User completes payment in YooKassa checkout/widget.
5. YooKassa sends webhook.
6. Backend activates subscription.
7. Bot sends success notification.
8. App unlocks entitlements.

### Recurring payment flow

1. First payment created with save payment method.
2. User confirms saving method.
3. Backend stores provider payment method ID/token reference.
4. On renewal date backend creates automatic payment.
5. YooKassa webhook confirms success/failure.
6. Subscription status updates.

---

## Subscription plans

### Free

- 2 clients;
- manual workout logging;
- limited history;
- 5 AI text parses/month;
- no AI workout generation or very limited trial.

### Pro

- 50 clients;
- AI text parser;
- AI workout generator;
- recovery map;
- progress analytics;
- templates;
- reports;
- Telegram notifications.

### Studio

- multiple coaches;
- 200+ clients;
- team templates;
- studio dashboard;
- shared client base;
- priority support.

### Enterprise / White-label

- custom limits;
- custom integrations;
- white-label;
- API access;
- dedicated support.

---

## Entitlements

Feature access should be checked by entitlements, not by plan strings directly.

Examples:

```text
max_clients
ai_text_parse_monthly_limit
ai_workout_generation_monthly_limit
voice_minutes_monthly_limit
reports_enabled
templates_enabled
studio_mode_enabled
client_portal_enabled
```

---

## Database tables

### plans

```sql
plans (
  id uuid primary key,
  code text unique not null,
  name text not null,
  price_monthly_rub int,
  price_yearly_rub int,
  active boolean default true,
  created_at timestamptz not null
)
```

### plan_entitlements

```sql
plan_entitlements (
  id uuid primary key,
  plan_id uuid references plans(id),
  key text not null,
  value jsonb not null
)
```

### subscriptions

```sql
subscriptions (
  id uuid primary key,
  tenant_id uuid not null,
  plan_code text not null,
  status text not null,
  provider text not null, -- yookassa, stripe, telegram_stars, manual
  provider_customer_id text,
  provider_subscription_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean default false,
  created_at timestamptz not null,
  updated_at timestamptz not null
)
```

### payments

```sql
payments (
  id uuid primary key,
  tenant_id uuid not null,
  subscription_id uuid,
  provider text not null,
  provider_payment_id text,
  amount_minor int not null,
  currency text not null,
  status text not null,
  description text,
  paid_at timestamptz,
  created_at timestamptz not null
)
```

### payment_methods

```sql
payment_methods (
  id uuid primary key,
  tenant_id uuid not null,
  provider text not null,
  provider_payment_method_id text not null,
  type text,
  status text not null,
  is_default boolean default false,
  created_at timestamptz not null
)
```

### usage_counters

```sql
usage_counters (
  id uuid primary key,
  tenant_id uuid not null,
  period_start date not null,
  period_end date not null,
  metric text not null,
  value int not null default 0
)
```

---

## Webhooks

### YooKassa webhook handler

Endpoint:

```http
POST /api/billing/webhooks/yookassa
```

Tasks:

- verify authenticity if applicable;
- idempotency check;
- find payment by provider_payment_id;
- update payment status;
- activate subscription on success;
- set past_due or payment_failed on fail;
- log raw event safely.

### Stripe webhook handler

```http
POST /api/billing/webhooks/stripe
```

### Telegram Stars webhook/update handler

Handled through Telegram bot updates.

---

## Billing service interface

```ts
export interface BillingProvider {
  createCheckout(input: CreateCheckoutInput): Promise<CreateCheckoutResult>;
  createRecurringPayment(input: RecurringPaymentInput): Promise<PaymentResult>;
  cancelSubscription(input: CancelSubscriptionInput): Promise<void>;
  parseWebhook(rawBody: unknown, headers: Record<string, string>): Promise<BillingEvent>;
}
```

---

## Admin manual controls

Admin should be able to:

- grant trial;
- extend subscription;
- switch plan;
- set manual subscription;
- mark payment issue resolved;
- refund note;
- view webhook logs.

---

## Official docs to verify during implementation

- YooKassa API: https://yookassa.ru/developers/api
- YooKassa recurring payments basics: https://yookassa.ru/developers/payment-acceptance/scenario-extensions/recurring-payments/basics
- YooKassa auto payments: https://yookassa.ru/developers/payment-acceptance/scenario-extensions/recurring-payments/pay-with-saved
- Telegram Stars: https://core.telegram.org/bots/payments-stars
- Telegram Bot Payments: https://core.telegram.org/bots/payments
