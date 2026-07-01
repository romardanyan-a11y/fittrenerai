# AI Coach OS — Architecture Decisions

## ADR-001: Telegram Mini App first

Status: accepted.

Decision:
- Build first client as Telegram Mini App.
- Use same responsive web app as Web/PWA.
- Do not put business logic into Telegram bot.

Reason:
- RU/CIS audience is Telegram-native.
- Faster onboarding.
- Faster MVP.
- Easy notifications and invites.

Consequences:
- Need Telegram auth validation.
- Need fallback Web/PWA route.
- Need payment strategy carefully checked for digital services.

---

## ADR-002: YooKassa primary billing

Status: accepted.

Decision:
- YooKassa is primary provider for RU/CIS.
- Stripe remains secondary for international.
- Billing domain must be provider-agnostic.

Reason:
- Stripe is not the right default for РФ/СНГ.
- YooKassa supports payment acceptance and recurring payment scenarios through saved payment methods.

Consequences:
- Need YooKassa adapter.
- Need webhook idempotency.
- Need subscription renewal job controlled by our backend.
- Need admin manual overrides.

---

## ADR-003: AI as assistant, not autopilot

Status: accepted.

Decision:
- AI-generated workouts and parsed logs must be confirmed by coach before final save when ambiguity/risk exists.

Reason:
- Safety.
- Trust.
- Trainer remains expert.

Consequences:
- Need confirmation UI.
- Need confidence/warnings in AI output.
- Need validation pipeline.

---

## ADR-004: Deterministic calculations first

Status: accepted.

Decision:
- e1RM, predicted reps, recovery and basic load recommendation should be deterministic domain logic.
- LLM can explain and compose but should not be the source of truth for formulas.

Reason:
- Testability.
- Predictability.
- Lower cost.
- Safety.

Consequences:
- Need domain package with calculators.
- Need unit tests.
