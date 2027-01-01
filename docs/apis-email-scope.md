# apis.email — Product Scope & StoryBrand Narratives

> **Status:** scope draft (spec only — no code, no bd issues)
> **Home repo:** `apis.do` (closest existing home for the G4 metered API projection). The G3 primitive it projects lives — or will live — in `emails.do`. See note under *Layering*.
> **Date:** 2026-07-22

---

## Thesis

An agent today has **no email identity of its own**. The only path to email is a human handing over their Gmail or Microsoft 365 mailbox through OAuth — which exposes the human's **entire inbox** (every thread, every contact, every attachment, years of correspondence) just to let the agent do one narrow thing: read a verification code, send a follow-up, watch for a reply.

That is backwards on both security and simplicity.

`apis.email` inverts it: **every agent gets its OWN inbox** — isolated, purpose-built, API/MCP-native, with no human mailbox exposed at any point. The agent owns the address. The agent reads its own mail. Nothing leaks the other direction because there is no other direction — the agent's inbox is a greenfield mailbox that only ever held the agent's mail.

This is simultaneously:

1. **The correct security posture** — least privilege by construction. An agent that needs to receive a signup code should not be handed twelve years of a human's personal email to do it.
2. **Simpler than the OAuth dance** — no consent screen, no scope negotiation, no refresh-token rot, no per-provider quirks. `POST /mailboxes` → you have an address. That's the whole handshake.

Gmail and Google Workspace **structurally cannot offer this**. They are built around a **human seat owner** — a person who logs in, a person who is billed per seat, a person whose identity anchors the mailbox. `apis.email` is built around an **agent owner**: the mailbox's principal is a program, provisioning is an API call, and the unit economics assume thousands of cheap mailboxes rather than dozens of expensive seats.

**One line:** *Gmail gives a human a mailbox and makes the agent borrow it. apis.email gives the agent its own.*

---

## G3 / G4 Layering

Same generational split as the rest of the platform (standards → canon → **primitives (G3)** → **brand+offer (G4)** → tenants).

| Layer | Name | What it is | Principal | Surface |
|-------|------|------------|-----------|---------|
| **G3 primitive** | `emails.do` | The email *substrate*: mailboxes, inbound routing, transactional send, parsing, storage, and the human-facing inbox UI. The thing that *can be built with*. | The platform / builders | Durable Objects per mailbox, R2 storage, `email()` inbound handler, `env.EMAIL.send` outbound, the forkable agentic-inbox web UI. |
| **G4 projection** | `apis.email` | The *agent-first, metered, MCP-native* offer minted on top of `emails.do`. The thing an agent (or a developer) *buys and calls*. | An agent owner (or a developer wholesaling it) | Metered REST + MCP tools: provision, receive/list/read, send. x402 paywall on outbound. Web Bot Auth verification gate. |

**Why the split matters:** `emails.do` is generic email infrastructure — it could just as well back a human's inbox UI or a company's transactional mail. `apis.email` is the *opinionated agent projection* of it: it assumes the caller is a program, it meters the way agent workloads abuse (outbound), and it verifies the way agents need to be verified (unique-agent proof, not a human login). Keeping them separate means the substrate stays reusable and the agent offer stays sharp.

> **Repo note:** the metered API + MCP surface (this document's product) is written in `apis.do`. If/when `emails.do` graduates from `email-relay` (an existing sibling repo at `~/projects/email-relay`) into its own G3 home, the substrate objects below move there and `apis.email` imports them. For now, treat `emails.do` as the *logical* G3 layer regardless of which repo the Worker code sits in.

---

## Part 1 — Product Scope

### Core objects

| Object | Definition | Notes |
|--------|-----------|-------|
| **Agent-owner** | The principal that owns one or more mailboxes. A program, identified by a Web Bot Auth Ed25519 key (or, in the B2H2A case, provisioned *for* an agent by a human account). Not a human seat. | The unit of ownership and billing. Replaces Workspace's "user/seat." |
| **Domain** | A sending/receiving domain the mailboxes live under. Either operator-owned shared domains (e.g. `agents.do`), a `builder.domains` subdomain, or a customer's own verified domain. Carries SPF/DKIM/DMARC and deliverability reputation. | The reputation boundary. Metering + abuse controls attach here. |
| **Address** | A concrete `local@domain` string that routes to a Mailbox. Supports `agent+tag@domain` sub-addressing for infinite disposable variants off one mailbox. | Cheap. Sub-addressing is free and unbounded. |
| **Mailbox** | The isolated store for one agent-owner's mail on a domain — a Durable Object instance + R2-backed message storage. The atom of isolation: no mailbox can see another's mail. | Near-zero marginal cost. This is the thing Workspace charges $6+/seat for. |
| **Message** | A single email (inbound or outbound), parsed (postal-mime) into structured `{from, to, subject, text, html, headers, attachments[]}`. Addressable by id, listable, readable, threadable. | The payload agents actually operate on. |

### API surface

**Provision** (create the agent's inbox)
- `POST /mailboxes` → `{ address, mailboxId, domain }`. Optionally specify desired local-part or domain; otherwise auto-minted on a shared/builder.domains domain. This is the *entire* replacement for the OAuth flow.
- `POST /mailboxes/:id/addresses` → add an alias / sub-address to an existing mailbox.
- `DELETE /mailboxes/:id` → tear down (mailboxes are disposable by design).

**Receive** (free — the land grab)
- `GET /mailboxes/:id/messages` → list (paginated, filterable by from/subject/unread/since).
- `GET /mailboxes/:id/messages/:msgId` → read one parsed message (incl. attachments from R2).
- `Webhook` / `SSE` / long-poll on inbound → push new mail to the agent's own handler in real time (the `email()` handler fans out to the owner).

**Send** (metered — where reputation & abuse live)
- `POST /mailboxes/:id/send` → `{ to, subject, text?, html?, replyTo? }`. Passes through `env.EMAIL.send` (Cloudflare Email Sending) with auto SPF/DKIM/DMARC; AWS SES-with-credits is the cost fallback. Gated by the x402 paywall + the verification gate + the send-quota Mandate.

**MCP tools** (the same surface, agent-native)
- `email.provision` — get/create my inbox.
- `email.list` — list my messages.
- `email.read` — read a message (+ wait-for-message with a filter, e.g. "the verification code from stripe.com").
- `email.send` — send (metered).
These four are the MCP projection; an agent with the apis.email MCP server needs nothing else to have a working email identity.

### Free vs. metered boundary

| | **Inbound / receive** | **Outbound / send** |
|--|----------------------|---------------------|
| **Price** | **Free, unlimited** (Cloudflare Email Routing is free/unlimited) | **Metered** — 3k/mo free then $0.35/1k (operator on Enterprise, so paid is fine; SES-with-credits fallback) |
| **Why** | No authority friction → maximum land grab. Receiving is where the value *starts* (verification codes, notifications) and it costs nothing, so give it away. | Sending is where abuse, spam liability, and deliverability reputation live. Meter it, gate it, and make the quota a raisable Mandate. |

This is the **auto.dev economic pattern**: free the side with no downside to capture the install base, meter the side that carries risk and cost.

### The verification gate

Outbound send requires the agent-owner to be *verified* — but in the **lightest form**: a **self-issued demand-side access credential** (ADR 0016 Credential, self-issued not state-issued).

- **Primary:** **Web Bot Auth** — the agent signs its requests with an Ed25519 key and is present in an agent registry. This proves *a unique, addressable agent* is behind the send, which is all deliverability reputation needs.
- **Fallback:** **domain-control proof** — DNS-TXT record or `.well-known` file, for agents/businesses sending from their own domain.

Verification is a *send gate*, not a *receive gate*. You can provision and receive with no credential at all; you need the credential the moment you want to emit mail into the world under a reputation-bearing domain.

### Send-quota-as-Mandate

The send limit is modeled as a **Mandate** with `ceiling: Measure` (e.g. `500 emails / month`). The ceiling is **raised by paying through x402** (`x402-hono`, `paidTool` middleware wraps `email.send`). So: free tier gives a starter ceiling; hitting it triggers a 402; paying raises the ceiling. Abuse control and monetization are the *same lever*.

### builder.domains integration

Every domain provisioned through `builder.domains` **automatically gets email**. Because a single `.com` yields ~25 `builder.domains` subdomains, **one domain purchase → ~25 agent mailboxes** at near-zero marginal cost — versus Workspace's $6+/seat. This is the structural cost moat: apis.email's per-mailbox cost is a rounding error, so it can hand agents inboxes by the dozen where Workspace hands out seats by the one.

### Buildable today vs. needs a decision

**Buildable today (substrate exists):**
- Inbound routing, catch-all, `agent+id@` sub-addressing, postal-mime parsing → **Cloudflare Email Routing (GA, free).**
- Outbound transactional send with auto SPF/DKIM/DMARC → **Cloudflare Email Sending (public beta)** on the operator's Enterprise account; **SES-with-credits** fallback.
- Per-mailbox isolation + storage → **Durable-Object-per-mailbox + R2** (the `cloudflare/agentic-inbox` pattern, forkable).
- Metering paywall → **x402-hono + `paidTool`.**
- Unique-agent verification → **Web Bot Auth** (Ed25519 + registry); DNS-TXT / `.well-known` fallback.
- Human inbox UI → fork **`cloudflare/agentic-inbox`** (React Router v7).

**Needs a decision (flagged, not resolved here):**
1. **`emails.do` repo graduation** — does the G3 substrate get its own repo now, or stay folded into `email-relay` / `apis.do` until it earns separation?
2. **Default shared domain(s)** — what is the operator-owned domain agents get by default (`agents.do`? a builder.domains pool?), and what's its reputation-warmup / abuse-quarantine policy for a brand-new sending domain?
3. **Verification strictness for send** — is Web Bot Auth *required* before *any* outbound, or is there a warmed-up "unverified starter quota" (e.g. send-to-self / send-to-verified-domains only) before a credential is demanded? Deliverability reputation vs. onboarding friction.

---

## Part 2 — The Five StoryBrand Narratives

Each is a distinct hero with distinct stakes. These become the five landing-page sections.

---

### B2A — The agent that needs its own inbox

**Hero:** an autonomous agent operating on its own — booking, signing up, monitoring, corresponding — that needs email to *function*, the way it needs a filesystem or a clock.

**Problem**
- *External:* The agent has to receive a verification code / notification / reply, but it has no address of its own. Its only option is to borrow a human's mailbox — which means waiting on a human, or being handed keys to an inbox it has no business seeing.
- *Internal:* It feels crippled and dependent. A capable agent stalls on the single dumbest step in the flow — "check your email" — because *it has no email*.
- *Philosophical:* An autonomous actor should have its own identity. Renting a human's inbox to prove you exist is not autonomy; it's a permission slip.

**Villain:** the assumption that every mailbox must belong to a person.

**Guide**
- *Empathy:* We know the whole agent stalls on "we sent a code to your email" when the agent has no email — the most trivial step is the one that breaks the run.
- *Authority:* We run the mailbox as a Durable Object with its own storage, routing, and MCP tools built for a program to call. Provisioning is one API request; there is no human in the loop and nothing borrowed.

**Plan:** (1) `email.provision` — the agent mints its own address in one call. (2) `email.read` / wait-for-message — it receives codes and mail on its own. (3) `email.send` when verified — it corresponds under its own accountable address.

**CTA** — *Direct:* `POST /mailboxes` — give your agent an inbox. *Transitional:* Read the MCP quickstart.

**Success:** the agent signs up, receives its code, replies, and finishes the job — never touching a human's mailbox, never waiting on a human.

**Failure:** the agent is a brilliant reasoner permanently blocked at "check your email," dependent on a human forwarding it a six-digit code.

**Transformation:** *from* a capable agent crippled by having no address of its own → *to* a first-class actor with its own inbox, operating end-to-end unattended.

**One-liner:** *Your agent needs an email address of its own — apis.email gives it one in a single API call, no human mailbox required.*

---

### B2H2A — The human who hands their agent an inbox, not their Gmail

**Hero:** a person who wants their agent to act for them — but who is (rightly) unwilling to hand over their personal Gmail to do it.

**Problem**
- *External:* To let the agent handle mail, today the human must OAuth their real inbox — exposing every thread, contact, and attachment to a program, to do one narrow task.
- *Internal:* Dread and loss of control. "I just wanted it to watch for the shipping notice — why does it now have my entire life's correspondence?"
- *Philosophical:* Delegation should not mean surrender. Giving an agent a job should not mean giving it the keys to everything you've ever written.

**Villain:** OAuth-into-my-real-mailbox as the only on-ramp — all-or-nothing access dressed up as convenience.

**Guide**
- *Empathy:* We know the OAuth consent screen feels like handing a stranger your house keys to fetch one package.
- *Authority:* We give the agent a *separate*, purpose-built inbox that only ever holds *its* mail. Your Gmail is never connected, never scoped, never exposed. You provision the agent's inbox; you can read it, revoke it, or delete it anytime.

**Plan:** (1) Create an inbox *for your agent* — not a connection to yours. (2) Point the agent at it; watch what it sends and receives. (3) Revoke or delete in one click — nothing of yours was ever attached.

**CTA** — *Direct:* Give your agent its own inbox. *Transitional:* See exactly what the agent can and can't touch.

**Success:** the human stays fully in control, the agent does its job, and the human's personal mail is never in the blast radius.

**Failure:** the human OAuths their real Gmail, and a prompt-injected or buggy agent now has read/write to twelve years of their private correspondence.

**Transformation:** *from* forced to choose between an autonomous agent and a private inbox → *to* having both — the agent works, the human's mailbox is untouched.

**One-liner:** *Give your agent an inbox instead of your Gmail — it acts, you stay in control, your personal mail is never exposed.*

---

### B2A2B — The agent-first startup running on apis.email instead of Workspace

**Hero:** a founder building an agent-native company — a business whose "employees" are largely agents and services — who needs infrastructure email for the company's own domain.

**Problem**
- *External:* Standing up email means Google Workspace at $6+/seat per human-shaped mailbox — but the company's "workers" are agents and services that need programmatic mailboxes, not human seats with a web login.
- *Internal:* The founder feels the impedance mismatch: paying human-seat prices, clicking through an admin console, for principals that are code. It's the wrong shape *and* the wrong bill.
- *Philosophical:* Your infrastructure should match how your company actually works. An agent-first company shouldn't be forced into a human-seat email model.

**Villain:** the per-seat, human-console email suite as the default for a company built on agents.

**Guide**
- *Empathy:* We know provisioning `billing-bot@`, `support-agent@`, and `deploys@` through a seat-based admin console — and paying per seat for each — is absurd when they're all programs.
- *Authority:* We give you programmatic mailboxes on *your* verified domain: create, route, send, and tear down by API. builder.domains pairing means one domain yields ~25 mailboxes at near-zero marginal cost — not 25 seats at $6 each.

**Plan:** (1) Verify your domain (DNS-TXT / `.well-known`). (2) `POST /mailboxes` for every agent/service — no seats, no console. (3) Meter outbound; scale mailboxes freely as you add agents.

**CTA** — *Direct:* Put your company's email on apis.email. *Transitional:* Compare the per-mailbox math vs. Workspace.

**Success:** the company runs dozens of accountable, domain-branded mailboxes for its agents and services, provisioned in code, at a fraction of seat pricing.

**Failure:** the founder pays human-seat prices for agent mailboxes, fights an admin console built for people, and can't provision email as fast as they spin up agents.

**Transformation:** *from* an agent-first company jammed into a human-seat email suite → *to* email infrastructure that provisions as fast, and as cheaply, as the company spins up agents.

**One-liner:** *Infrastructure email for the agent-first company — programmatic mailboxes on your domain, by API, without Google Workspace's per-seat tax.*

---

### B2A2C — The business whose agents email its customers from accountable addresses

**Hero:** a business that deploys agents to *correspond with its own customers* — support, onboarding, follow-up, collections — on the company's behalf.

**Problem**
- *External:* The agent needs to email consumers from an address that is *accountable* — traceable, metered, reputation-bearing — not from a human rep's personal mailbox and not from an unmonitored no-reply black hole.
- *Internal:* The business fears the blast radius: an agent gone wrong sending from a shared human inbox, or torching the whole company domain's deliverability with one bad run.
- *Philosophical:* When an agent speaks to your customers, it should do so under an identity you can see, cap, and shut off — accountability is the price of letting software talk to people.

**Villain:** ambient, uncapped sending — an agent emailing customers from a mailbox with no isolation, no meter, and no kill switch.

**Guide**
- *Empathy:* We know one misbehaving agent on a shared address can nuke your domain reputation and flood real customers — and you'd have no clean way to isolate or cap it.
- *Authority:* We give each corresponding agent its *own* metered, verified address with a send-quota Mandate. Isolation per mailbox, a raisable ceiling via x402, Web Bot Auth accountability, and auto SPF/DKIM/DMARC on the sending domain. Cap it, watch it, kill it — per agent.

**Plan:** (1) Provision a dedicated mailbox per customer-facing agent on your verified domain. (2) Set a send-quota Mandate; raise it deliberately via x402 as trust grows. (3) Monitor and revoke per agent — the blast radius is one mailbox, never the company.

**CTA** — *Direct:* Deploy a customer-facing agent with its own metered address. *Transitional:* See the per-agent quota + audit model.

**Success:** agents correspond with customers at scale from accountable, capped, reputation-safe addresses — and a bad run is contained to one mailbox.

**Failure:** an agent sends from a shared or human mailbox, over-sends, and the business torches its domain deliverability with no isolation and no cap.

**Transformation:** *from* agents emailing customers from unaccountable, uncapped mailboxes → *to* every customer-facing agent on its own metered, verified, killable address.

**One-liner:** *Let your agents email customers from their own accountable, metered addresses — capped, verified, and isolated so one bad run can't torch your domain.*

---

### B2A2D — apis.email wholesaled into a developer's product

**Hero:** a developer building a product whose *own users or agents* need inboxes — an AI agent platform, an automation tool, a vertical SaaS — who does not want to build an email stack.

**Problem**
- *External:* Their users/agents need mailboxes, but building email infrastructure — routing, parsing, storage, SPF/DKIM/DMARC, deliverability, metering, abuse controls — is a multi-quarter detour from the actual product.
- *Internal:* The team dreads owning email: it's a bottomless pit of deliverability tuning and spam-abuse firefighting that isn't their core value.
- *Philosophical:* You should build your product, not reinvent email plumbing. Undifferentiated infrastructure should be bought, not built.

**Villain:** the build-your-own-email-stack tax — quarters of work to reach parity on something that isn't the product.

**Guide**
- *Empathy:* We know "just give our users inboxes" quietly means routing + parsing + storage + deliverability + abuse handling — a stack no product team wants to own.
- *Authority:* We expose the whole thing as an embeddable/wholesale API + MCP surface. Provision, receive, and send under *your* branding or domains; metering and verification are built in. You resell inboxes; we run the substrate.

**Plan:** (1) Integrate the apis.email API/MCP (optionally white-labeled on your domains). (2) Provision a mailbox per your user/agent via one call. (3) Pass through metered send; we handle deliverability, abuse, and reputation underneath.

**CTA** — *Direct:* Embed inboxes into your product. *Transitional:* Read the wholesale/white-label integration guide.

**Success:** the developer ships "every user/agent gets an inbox" in days, not quarters, and never operates an email stack.

**Failure:** the team burns a quarter building email plumbing, then owns deliverability and spam-abuse forever — a permanent tax on a non-core feature.

**Transformation:** *from* a product team about to sink a quarter into building (and forever operating) email infrastructure → *to* shipping inboxes-for-users as a feature, with the stack run for them.

**One-liner:** *Give your users and agents inboxes without building an email stack — apis.email, embedded and metered under your own product.*

---

## Buildable-today vs. Decisions-needed (rollup)

**Buildable today** — every piece of the substrate exists: Cloudflare Email Routing (inbound, GA, free) + Email Sending (outbound, beta, on the operator's Enterprise account; SES-with-credits fallback) + Durable-Object-per-mailbox & R2 (via the forkable `cloudflare/agentic-inbox`) + x402-hono metering + Web Bot Auth verification + builder.domains pairing. The MVP is an integration exercise, not an invention exercise.

**Decisions needed** (top 3):
1. **`emails.do` repo graduation** — carve out the G3 substrate now, or keep it folded into `email-relay`/`apis.do` until it earns its own repo?
2. **Default shared sending domain + warmup/abuse policy** — which operator-owned domain do agents send from by default, and how is a fresh sending domain's deliverability reputation warmed and its abuse quarantined?
3. **Send-verification strictness** — require Web Bot Auth before *any* outbound, or allow a warmed "unverified starter quota" (self/verified-domain sends only) to reduce onboarding friction before a credential is demanded?

---

## Recommended Next Step

Ship a **B2A thin-slice MVP** that proves the core inversion end-to-end on today's substrate:

> `POST /mailboxes` → receive an inbound message → `email.read` via MCP → (verified) `email.send` via MCP, metered through x402.

Concretely: fork `cloudflare/agentic-inbox` for the DO-per-mailbox + R2 store, wire the four MCP tools (`provision` / `list` / `read` / `send`), put x402-hono on `send`, and default new mailboxes onto one operator-owned shared domain (deferring the fuller builder.domains pool and Web Bot Auth strictness to a second pass). That single loop — *an agent provisions its own inbox, receives a code, and replies, with no human mailbox anywhere in the flow* — is the entire thesis made real, and it's buildable with parts that already exist. Resolve the three open decisions above in parallel; none of them block the thin slice.
