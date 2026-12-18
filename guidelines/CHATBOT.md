# Chatbot and AI Capabilities

> **API details:** `lookup_symbol("defineAI")` / `lookup_symbol("defineCapability")` / `lookup_symbol("useChatbot")` via MCP for signatures and JSDoc. Architecture: `docs/architecture/AI_SYSTEM.md`.

`@donotdev/ai` is a set of **capabilities** behind one server function, `ai`. A capability is an endpoint (name, description, `when`, input and output schemas, handler): the public API for the app's visitors, customers and their agents, with their access rights. The chat widget, the capability screens, MCP and OpenAPI clients are adapters of the same endpoints: none holds a rule. The admin console manages the bot's capabilities (their public-facing labels, buttons, options, custom components) and reviews the bot's usage, through the `ai_*` entities' CRUD and the admin function `ai-admin`; the admin functions are not capabilities, which would loop the access rights (owner, decision A4 of `docs/decisions/2026-12-09-ai-v2-audit.html`, clarified 2026-12-14). Admin function: section 4b; the entities' access: section 4.

**Orders:**

1. **Rules decide, the server is the only door.** The server checks every call. Browser checks are typing comfort only: never evaluate a `when` in the browser, never decide a permission in a component.
2. **Permissions are the app's `can()`.** The AI is not linked to `@donotdev/auth`: no role, no bypass, no framework permission name.
3. **Built-ins are opt-in.** Custom capabilities have the same shape.
4. **One SSOT hook, headless:** `useChatbot(key)`, the `useAuth` pattern. Off, not installed or failing: degraded API, nothing rendered (`DEGRADED_CHATBOT_API`, `useChatbotSafe` in `@donotdev/ui`).
5. **Never put passwords, payment data or secrets in chat.** Return a link action.

Where things live:

- Server (provider-free core): `packages/functions/src/shared/ai/capabilities/`, built-ins `shared/ai/builtins/`; Supabase adapter `packages/functions/src/supabase/ai/`. Imported from `@donotdev/functions/supabase`.
- Wire contract and chat API types: `packages/core/types/src/ai/{capability,chat}.ts` (`@donotdev/core`).
- Store, `useChatbot`, host registration, mount: `@donotdev/ai`. Store and transport: `@donotdev/ai/chatbot`. Widget: `@donotdev/ai/chatbot/react`. Storage entities: `@donotdev/ai/entities`.
- Capability screens: `@donotdev/ui` (`packages/ui/src/ai/`). Admin templates: `@donotdev/templates` (`packages/templates/src/chatbot/`).

---

## Start here: add the chatbot to an app

1. **Config** (`src/config/app.ts`): `ai: { chatbot: { bot: 'shop' }, jev: { model }, tiers }`. `ui`: `'widget'` (default), `'headless'`, `'none'` (admin-only app). Removing the entry removes the bot: nothing mounted, no chunk loaded.
2. **Definition** (section 1), **function** (section 3) and **admin function** (section 4b).
3. **Host registration** (section 6), only if the app has browser capabilities, cards, steps or a hand-over address.
4. **Tables.** None to declare: with `ai.chatbot` set and `@donotdev/ai` installed, the generators include `@donotdev/ai/entities` (`AI_STORAGE`), written by the server, read and partly edited by the `admin` role (section 4). The generated SQL needs the framework's rate-limit and idempotency migrations. Dropping tables after removing the entry is an explicit owner step.
5. **Admin page**: a page file rendering `ChatbotConsoleTemplate`, behind the app's admin guard (the server's `when` is the real gate).
6. **Texts and buttons**: « Texts and buttons » below.

The launcher shows once the bot's code is loaded, after the page (section 7, « How the widget loads »). If the `ai` function is missing or fails, `useChatbot('status')` is `error`: the launcher stays and the window says the assistant is unavailable, with a retry.

---

## Texts and buttons: what the visitor reads and presses

Every word in the window is a text key, every button an `Action` (`{ name, arguments?, title? }`: a capability, preset arguments, a title key). Both are decided on the server and sent built (`ai/list`, results); the widget shows them as sent.

**Where each text comes from, and who changes it:**

| What the visitor sees | Text | Set in code | Changed in the console |
|---|---|---|---|
| Welcome line | the variant's `text` key (`welcome`, section 1) | `messages` | Texts |
| A button's label | its `title` key, else `capability.<name>.title` | `messages` (framework default: `capability.*`) | Texts |
| A step's question | `capability.<name>.input.<field>.title` / `.description` | `messages` | Texts |
| A result's line | `capability.<name>.done`; the entity verbs' reply lines: section 4b | `messages` | Texts |
| The reply to typed text not understood | `capability.router.<outcome>` (`offtopic`, `gibberish`, `blocked`, ...) | `messages` | Texts |
| A FAQ answer | the entry's own `question` and `answer`, not a key | the app's live entries (`faq({ entries })`): code only, a live entry wins on its key | the editor's entries (Script, `ai_faq_entries`); crawled ones: edit the site page (section 4) |
| The window's own strings (placeholder, header, retry, notices) | `ai` i18n namespace (`chatbot.*`) | framework `ai_<lang>.json` | no |
| Launcher, teaser, window title | the host's i18n keys (section 6) | the app's locales | no |

**Layers, last wins:** the framework's texts, the app's `messages` (`defineAI`), the editor's published overrides. A key in a later layer replaces the earlier one in that language; removing the override brings the earlier one back.

**The editor's overrides** (`BotSettings`, `ai_bots`): the console saves every change into the bot's `draft` (`botSettingsSave` edits: null removes an override); « Publish » (`botSettingsPublish`, with a note) copies the checked draft into `published` and records a version; only `published` is served (the test mode can serve the draft, section 4b). They hold `texts` (language → key → text), `welcome` (variant `id` → its buttons, replacing the code's), `scope` (the scope buttons; null or absent: the code's), `disabled`, `approval`, `retentionDays`. The `when` of each variant and capability stays code. Every reader merges the welcome and scope through `scriptOf` (`capabilities/script.ts`). Publishing refuses a text key no layer defines (a plural form `_one`, `_few`... of a known key is known; a capability's code `description` counts), `approval: 'manual'` on a capability that defines no `approval`, a welcome `id` the code lacks, and a button leading nowhere (a capability the app lacks; a `faq` button whose `entry` is neither live nor stored, or names none) or to a capability not offered as a button (`offeredOn`). A key or entry that disappears later is flagged by `botTexts` / `botScript`, never refused at read; at render a button whose capability is gone is dropped (like a false `when`), and a `faq` button whose entry is gone answers `capability.faq.none` with the contact offer.

**Which buttons a message gets:**

- The welcome: its variant's `actions` (the editor may replace them).
- A FAQ answer: its entry's `actions` (other entries, capabilities). A button to an entry is `{ name: FAQ_CAPABILITY, arguments: { entry } }` (`FAQ_CAPABILITY` from `@donotdev/core`).
- A FAQ answer on a path (`faq({ paths })`, `FaqPath`: a few questions leading to one goal, « Create my pro account »): the goal, then the path's questions this conversation has not had answered yet, then the entry's own actions. 5 buttons, then 4, 3, 2, 1; the goal goes once its `when` no longer holds. The server reads what was answered from the conversation's turns (the answer's `entry`).

```typescript
builtins.faq({
  entries,
  paths: [{
    from: ['beautyYes'],                                   // entries that open it
    questions: [{ entry: 'delivery', title: 'shop.choice.delivery' }, { entry: 'payment', title: 'shop.choice.payment' }],
    goal: { name: 'openSignup' },                          // a capability whose `when` is the audience
  }],
});
```
- A result: its `actions` (follow-ups); a search that finds nothing: its table's `empty.actions`, and `contact`.
- The router's « not understood » replies (`offtopic`, `gibberish`): the `scope` buttons, and contact. An answer and the welcome never get them.
- A server failure: the bot says a technical problem stops it, with `contact` and, for a read or a typed message, « Try again » (the same request; a write is sent again from its summary). A guest's page closed before the answer: the question offers the same « Try again » when the conversation comes back.
- Every button is dropped for a caller its capability's `when` refuses, so one list serves every audience: a button meant for one audience is a capability whose `when` is that audience.

**No dead end.** A caller for whom `typing` is false (guests, in an app that closes typing to them) moves by buttons only: every answer such a caller can reach must carry its next buttons, or the conversation stops there. The framework adds none: an answer without buttons is an end. `botScript` shows each path (section 4).

---

## 1. `defineAI`: the app's AI

Source: `shared/ai/capabilities/define.ts`. One registry per app, passed to `createAIFunction`.

```typescript
// supabase/functions/_shared/ai.ts
import * as v from 'valibot';
import { builtins, defineAI, defineBrowserCapability, defineCapability } from '@donotdev/functions/supabase';

export const ai = defineAI({
  bot: 'shop',                                   // = appConfig.ai.chatbot.bot
  permissions: ['pro'],                          // besides the defaults signed-in, admin
  can: async (permission, identity, ctx) => myCan(permission, identity, ctx),
  facts: { orderCount: { type: 'number', condition: 'shop.condition.orderCount', resolve: async (identity, ctx) => countOrders(identity, ctx) } },
  capabilities: [
    builtins.greeting(),
    builtins.faq(),
    builtins.contact({ channel: 'mailto' }),
    defineBrowserCapability({ name: 'openCart' }),
    defineCapability({
      name: 'orders',
      description: 'Looking up what the visitor ordered',
      when: { all: [{ fact: 'can:signed-in', op: 'truthy' }, { fact: 'orderCount', op: 'gt', value: 0 }] },
      inputSchema: v.object({}),
      outputSchema: v.object({ text: v.string() }),
      annotations: { readOnlyHint: true },
      handler: async (input, ctx) => ({ resultType: 'complete', structuredContent: { text: '...' } }),
    }),
  ],
  welcome: [
    { id: 'member', when: { fact: 'can:signed-in', op: 'truthy' }, text: 'shop.welcome.member' },
    { id: 'guest', text: 'shop.welcome.guest' },   // the last variant has no `when`
  ],
  typing: { fact: 'can:signed-in', op: 'truthy' },
  scope: [{ name: 'orders' }],
  personas: [
    { id: 'guest', label: 'shop.persona.guest', facts: { 'can:signed-in': false, 'can:admin': false, 'can:pro': false, orderCount: 0 } },
    { id: 'pro', label: 'shop.persona.pro', facts: { 'can:signed-in': true, 'can:admin': false, 'can:pro': true } },
  ],
  testers: { fact: 'can:admin', op: 'truthy' },  // who may use the test mode (absent: nobody)
  messages: { en: { 'shop.welcome.guest': 'Hi, I am the shop assistant:', 'shop.persona.guest': 'Guest', 'shop.persona.pro': 'Pro' } },
  jev: { model: AI_CONFIG.jev.model },
});
```

- **`can(permission, identity, platform)`**: the app's answer, on the server. A throw denies. Declare every permission the app's conditions use in `permissions`; `signed-in` and `admin` (`AI_DEFAULT_PERMISSIONS`) are always declared. Each is the fact `can:<permission>`, boolean, used with `truthy`.
- **`facts`**: the app's own facts, each with a type, a `condition` (text key: the fact as the `when`s use it, in words, « if they have already ordered ») and a server-side `resolve`. Resolved lazily, once per call. A fact that fails to resolve denies.
- **`when`** (`When`, `core` `capability.ts`): the one condition, on a capability, a welcome variant, `typing` or an action. Leaves compare a fact (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `truthy`, `falsy`); `all`, `any`, `not` combine. **Fail-closed:** a fact that did not resolve makes the whole condition false, `not` included. Ownership ("this order is the caller's") is never a `when`: the handler or row-level security checks it.
- **`welcome`**: first variant whose `when` holds; the last has none. Each variant has a stable `id` (required, unique: the editor's button overrides are keyed by it, never by position; renaming one orphans its override). `text` is a text key rendered by `list`. **One line, then the buttons:** a welcome line should stay within `AI_LIMITS.WELCOME_TEXT_MAX` characters, in every language; a longer one is warned by `defineAI` (and published as written from the editor), never refused.
- **`personas`** (optional): ordered caller presets (`id`, `label` text key, `facts`, optional `access` text key: how a person gets this account type, printed in llms.txt and sent as the MCP `instructions`) the admin views use to show who gets which welcome and capability (`botScript`, `botCapabilities`). A persona sets every `can:<permission>` fact; an app fact that depends on the caller (a count) may be left out, and a condition naming it is reported as depending on it, unless the preset's other facts settle it (`can:pro` false for `can:pro and cartCount > 0`: not for it; `botCapabilities`, `whenSettledFor`). Evaluated by the same `when` rule as a caller (`whenHoldsFor`). A persona whose preset sets `can:admin` is never in `botCapabilities` (the console configures what visitors and users can do).
- **`testers`** (optional): the `when`, over the caller's own facts, that may use the test mode (section 3). Absent: the test mode is refused to everyone.
- **`typing`**, **`sessionCap`**, **`scope`** (« Texts and buttons »), **`formats`**, **`messages`**, **`rateLimits`**, **`resolveCaller`**, **`jev`** (with an optional `fallback` classifier): see the `AIDefinition` JSDoc.
- **Named formats** (`v.metadata({ format: 'orderNumber' })`) are declared in `formats` and checked on the server on every call.
- **Texts, buttons and the editor's overrides**: « Texts and buttons ».

**Fail-closed definition checks.** `defineAI` throws one error listing every problem: a `when` naming an undeclared fact or comparing with the wrong type; a fill naming an undeclared fact or an unknown field; a required field the chatbot cannot ask and that has no fill; a password field; a named format not declared; duplicate or reserved names; an action naming no capability; a missing unconditional welcome; a welcome variant without a valid unique `id`; a welcome line over the cap; a persona with a bad or duplicate id, an undeclared or mistyped fact, or a permission unset; a bad `sessionCap`; `rateLimits` naming no capability; an approval on a read-only capability. The app does not start with a definition that would fail open or fail in front of a visitor.

---

## 2. The capability contract

Field names follow MCP `Tool`, so one definition is an MCP tool and an OpenAPI operation with no mapping layer.

| Field | Is |
|-------|----|
| `name` | Unique id: MCP `name`, OpenAPI `operationId`, path `ai/<name>`. |
| `description` | Jev routes typed text with it, agents read it. Absent: reachable by button only. |
| `when` | Who may use it now. Server only. Absent: everyone. |
| `offeredOn` | Where it is offered, a list of `'chat'`, `'button'`, `'api'`, `'mcp'` (below « Where a capability is offered »). Absent: everywhere. |
| `inputSchema` | Valibot object, emitted as JSON Schema 2020-12. Each property is a step, a fill or an agent's argument. Flat, unless the capability is kept out of the chat (`offeredOn`). |
| `outputSchema` | Valibot, emitted as JSON Schema; the handler returns `structuredContent` of that shape. |
| `annotations` | MCP hints with the MCP defaults (`MCP_DEFAULT_ANNOTATIONS`: an unannotated capability is a destructive write). `readOnlyHint: false` means: summary, [Envoyer], and a required idempotency key. Hints never replace the server's checks. |
| `fill` | Fields filled without asking: from the client (`message`, `label`, `history`, `page`, `appVersion`) or from a caller fact (`{ fact }`, server-only, never listed). |
| `approval` | `{ ttlMs, default? }`: manual approval is possible. Writing capabilities only. The mode is the editor's setting when set, else `default` (the code's: a money or account write declares `'manual'`), else automatic (`approvalOf`). Only a person settles a task (`approve`, `refuse`) or switches a mode from manual to automatic. |
| `rateLimits` | The capability's own default limits. |
| `widget` | `true`: the widget's own call (the built-ins `rate` and `history`): no message of the conversation, no act; its turn keeps no `message`. |
| `tables` | A capability over tables (the entity verbs, section 4b): `table` a picklist input field; each table gated as a unit `"<verb>.<table>"` (its `when`, its `offeredOn`, the capability's when absent, the editor's switch, its `approval`). A button to it names its table (`arguments.table`). |
| `files` | The storage folder (one path segment, the table its files belong to: `AI_STORAGE.REPORTS`) of the input's file fields (`aiFile(rule)`), below « Files ». Required with a file field, refused without one. |
| `handler` | Holds no session. Re-checks the input, checks ownership, does the work, returns a result. `ctx`: `caller`, `channel` (`http` or `mcp`), `contextId`, `idempotencyKey`, `language`, `history`, `t`, `ai` (`AIView`: the capabilities, welcome, scope, personas, messages), `frameworkTexts`, `stores`, `platform`, `jev`, `permissions()`, `limitTyped()`, `runTask()`. |

**Steps.** The store asks each missing field of `inputSchema` one at a time. Steppable fields are the MCP elicitation form subset: flat string (formats `email`, `uri`, `date`, `date-time`, the app's named formats), number, integer, boolean, single-select enum (buttons), multi-select enum. Prompts are the schema's `title` and `description` from i18n keys. An optional field gets a framework [Passer]. A text step's `maxLength` caps its typed answer (a report's text: `AI_LIMITS.REPORT_TEXT_MAX`); everywhere else typed text is capped at the list's `textMax` (`AI_LIMITS.TEXT_MAX`).

**Files** (MCP files extension `io.modelcontextprotocol/files`, owner 2026-12-16: one protocol for the widget, the API and MCP; source `capabilities/files.ts`). A file field is `aiFile({ accept, maxSize })` (a top-level property, or the items of an array): in JSON Schema an object carrying the `x-mcp-file` marker; the caller sends a reference (`AIFileRef`: `id`, `name`, `mimeType`, `size`, optional `digest`), never bytes. The call then runs in two rounds:

1. The input is validated, then the server answers `upload_required`: one signed PUT target per file (`uploads[]`: `fileId`, `url`, `headers`, `credentials: 'omit'`), under `<files>/<sub>/<uuid>.<ext>` in the adapter's private bucket, and a `requestState`.
2. The caller PUTs each file's bytes, then sends the same call again with `requestState` (same arguments, same idempotency key). The server checks the state (this capability, this caller, at most `AI_LIMITS.UPLOAD_TTL_MS` old, the same file ids, paths in the caller's folder) and each stored file (size and type as declared; the digest when sent): a bad state is `AI_ERROR.REQUEST_STATE`, a file missing or different an `isError` issue on its field (`capability.files.failed`), the file stored otherwise removed. The handler gets each file as stored: a `PrivateFileAsset` (`private`, `path`, `filename`, `size`, `mimeType`, `uploadedAt`), the shape of a crud `files` field, so the console shows it with signed links.

In MCP, `initialize` declares the extension (`capabilities.extensions`); a client that sends a file argument without declaring it (`params._meta["io.modelcontextprotocol/clientCapabilities"].extensions`) gets -32021 with `data.requiredCapabilities` (HTTP 400). Only a signed-in caller sends files (a guest is refused: a folder is its owner's). At most `AI_LIMITS.FILES_MAX` per call, all fields together; a file's `name` has no control character. The bucket's generated limits (the entity field's `accept` and `maxSize`) bound what storage takes. A test write (the console's Test) uploads nothing. Known risks (no evidence of abuse yet): a signed-in caller can leave in their own folder files no call took (an abandoned flow, files picked again; rate limits only, no sweep); `requestState` is not signed (the folder check and the storage's own checks bound it); the digest is optional (the widget does not send one); a Claude connector must have the storage host allowed for uploads.

**`browser` capabilities** (`defineBrowserCapability`): buttons only (open the cart, open sign-up). Never called on the server, never routed, never in MCP or OpenAPI. The host registers their handler (section 6). Their hints default to read-only, not destructive, closed world (they open or show something and change nothing; the MCP defaults, a destructive write, are for an unannotated server tool); pass `annotations` to say otherwise.

**Where a capability is offered** (`offeredOn`). Two questions, one gate: `when` says who may use it, `offeredOn` says where. Both must hold.

| Place | Is |
|-------|----|
| `chat` | Typed text: the router may pick it. |
| `button` | Pressed in the chat: welcome, scope, FAQ, card and result buttons. |
| `api` | Published to HTTP clients: `describe` and OpenAPI. |
| `mcp` | Any agent: MCP `tools/list` and `tools/call`, the site's llms.txt, and a token with `act` on HTTP. |

Write it only for an exception; the defaults:

| Capability | Offered on |
|------------|------------|
| Your own (`defineCapability`), `faq`, `answer`, `problem`, `bug`, entity `browse` and `search` | everywhere |
| `greeting`, `goodbye`, `thanks`, `joke` | `chat` |
| `contact` (form), `rate`, `history` | `button` |
| `defineBrowserCapability`, `contact` (mailto) | `chat`, `button` (it runs in the page: never `api` nor `mcp`) |
| Entity `get` and `update`, and the tables a `chat: [...]` option leaves out | `api`, `mcp` |

- `answer` is a paid model call: an app whose MCP or API is open to agents without an account keeps it to the chat (`builtins.answer({ offeredOn: ['chat', 'button'], ... })`).
- For a person only: leave `mcp` out (`['chat', 'button', 'api']`). An agent does not see it and is refused.
- The chat calls `POST ai/<name>` like any HTTP client, so leaving `api` out unpublishes a capability, it does not close the path to a person: `when` does.
- `defineAI` refuses a welcome or scope action naming a capability not offered as a button, `botSettingsPublish` a button, and results drop it.

**Out of the chat** (`offeredOn: ['api', 'mcp']`): use it when a required field is something the chat cannot ask as a step: a list of ids, a nested object (a parcel label's lines and box); a store operation an agent or an integration runs, not a visitor. Any Valibot input is accepted (`defineAI` skips the steppable check). `when`, the editor's switch and `approval` apply as to any capability: declare `approval: { ttlMs, default: 'manual' }` for a write a person must validate. A missing or wrong field answers `isError` with issues (never `input_required`). Put named formats on top-level fields only (`defineAI` refuses one nested: the server checks them at the top level). The published JSON Schema can be looser than Valibot (what the converter cannot express is left out); the server always validates with Valibot.

```typescript
const createParcelLabel = defineCapability({
  name: 'createParcelLabel',
  description: 'Creating the parcel label of order lines',
  when: { fact: 'can:orders:ship', op: 'truthy' },
  inputSchema: v.object({
    lineIds: v.pipe(v.array(v.pipe(v.string(), v.uuid())), v.minLength(1)),
    box: v.object({ length: v.number(), width: v.number(), height: v.number(), weight: v.number() }),
  }),
  outputSchema: v.object({ labelUrl: v.pipe(v.string(), v.url()) }),
  annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  approval: { ttlMs: 86_400_000, default: 'manual' },
  offeredOn: ['api', 'mcp'],
  handler: async (input, ctx) => ({ resultType: 'complete', structuredContent: await createLabel(input, ctx) }),
});
```

**Result types** (`CapabilityResult`):

| `resultType` | Meaning |
|--------------|---------|
| `complete` + `structuredContent` (+ `actions`) | Done. The widget renders it by type (text, cards, links). `actions` are follow-up buttons, resolved by the server like the welcome's buttons: dropped when the caller may not run them, titled (a text key, else the capability's title), so the widget never shows a raw capability name. A "nothing found" answer is `complete` and offers `contact`, never an error. |
| `complete` + `isError` + `issues` | Business or validation failure. The store reopens the step at `issues[].path`. |
| `input_required` + `inputRequests` | The server needs a choice only it can list (the caller's own orders). The client re-sends the same call with the answers. No lookup endpoint. |
| `upload_required` + `uploads` + `requestState` | The call takes files (« Files »): the client PUTs each to its target, then re-sends the same call with `requestState`. |
| `task` + `task` | An approval is waiting (`taskId`, `status`, `ttlMs`). The admin function settles it (`approve` / `refuse`). |

---

## 3. The `ai` function

One deployed function, `AI_ROUTE.FUNCTION`; one path per endpoint (`dispatch.ts`).

| Path | Method | Does |
|------|--------|------|
| `ai/list` | POST | Issues or resumes the context; returns the capability cards this caller may use now, the welcome, whether typing is open, the settings the store checks with. The store reads it in the background once the visitor is known, then re-reads it on each reopening, after each call and on each user change. `restart` (« New »): a new context the visitor acted in. `resume` (signed-in callers; ignored for a guest): the conversation to continue (the requested context when they acted in it, whatever its idle time, else their latest one they acted in, else the one issued) and its last `AI_LIMITS.CONVERSATION_RESUME_MAX` turns as sent (`turns`: words, answer, `seq`, rating). Never another caller's context. |
| `ai/route` | POST | Maps typed text to a capability (with its preset `arguments`: an entity verb's `{ table }`; the store starts it like a button's action) or an outcome (`offtopic`, low confidence included: the scope and contact; `gibberish`: its own text, the scope; `abuse`; `blocked`: contact; `unavailable`: contact). Never runs the capability; contact is a button, never routed. |
| `ai/<capability>` | POST | Runs one capability. Body: `CapabilityCall`. |
| `ai/mcp` | POST | MCP wrapper for agents (`initialize`, `tools/list`, `tools/call`). Only when `createAIFunction` gets `mcp: { authorizationServers, verifyToken }`; else 404. |
| `ai/describe` | GET | MCP-shaped tool catalogue, `?language=`. |
| `ai/openapi.json` | GET | OpenAPI document of the same definitions. Its server is the function's address, or the app's own when the function's options give `api: { server }` (the address the app's host rewrites to the function; paths are then `/<capability>`). |
| `ai/agents` | GET | Public summary of the MCP server for the site's llms.txt, `?language=` (below, « Agents find the server »). Only with `mcp`; else 404. |

```typescript
// supabase/functions/ai/index.ts
import { createAIFunction } from '@donotdev/functions/supabase';
import { ai } from '../_shared/ai.ts';

Deno.serve(createAIFunction({ ai }));
```

Secrets: `TYPESAFE_API_KEY` (Jev) for `route` and the built-ins that call Jev. `ANTHROPIC_API_KEY` for `anthropicChatLLM`, and `ANTHROPIC_WORKSPACE_ID` when that key is tied to no workspace. Models: `appConfig.ai.jev.model`, `appConfig.ai.tiers` (`resolveModelForTier`).

**Agents.** `ai/mcp` follows the MCP authorization rules: bearer token on every request, protected-resource metadata, no token passthrough. No audience check: the token is valid when the app's own auth accepts it (Supabase Auth tokens cannot name a resource). The caller is the user (`sub`) with the agent as `act` (the token's `client_id`); an agent has exactly the rights of its user: its `can:` facts are the app's `can()` for that user, no scopes, and its handler context's database client is its user's (Supabase `supabaseCaller`, built from the verified token: an RPC granted to `authenticated` and the RLS policies decide as for the user's session; RLS can tell an agent by `auth.jwt() ->> 'client_id'`). The token never leaves the app. `tools/list` shows only what the caller may call now.

With Supabase, `mcp: { resource }` is enough: `resource` is the public URL clients call (e.g. `https://shop.example/mcp`, the site's `/mcp`). The authorization server defaults to `<SUPABASE_URL>/auth/v1` (Supabase Auth's OAuth 2.1 server: `[auth.oauth_server] enabled`, `authorization_url_path`, `allow_dynamic_registration`), the token check to `auth.getUser` (a revoked grant stops at once). The app hosts the consent page at `authorization_url_path` with `OAuthConsentTemplate` (`@donotdev/templates`, page `auth: true`). Another issuer: pass `authorizationServers` and `verifyToken`.

**A public server**: `mcp: { resource, guests: true }` lets agents call without an account (a shop's customers). A request without a token runs as a guest (a visitor of the tenant with one bot per tenant), at the guest limits per client IP; `when` and `can` decide what it may call. A token, when sent, must still be valid.

**Agents find the server** (decision `2026-12-14-agent-access`, Next + Supabase). The app declares nothing else: an agent given only the site's URL finds the MCP server, and the person adds the URL and signs in (OAuth). The Next build (`@donotdev/core` `config/next/agentAccess.js`) finds the `ai` function (the app's own `supabase/functions/ai/index.ts`, else the one app of the repo holding it, e.g. the admin app deploying the project's functions; two such apps fail the build) and, when it calls `createAIFunction` with `mcp`:

- routes the server: `/mcp`, `/mcp/:path*` and `/.well-known/oauth-protected-resource/mcp` rewritten to `<NEXT_PUBLIC_SUPABASE_URL>/functions/v1/ai/mcp` (before the pages; the generated proxy passes `/mcp` through in every language). An app's own rewrite of one of these sources fails the build: remove it from `next.config`. A static export fails (no rewrites);
- writes « For AI agents » first in llms.txt: the server's URL, how to connect (`claude mcp add --transport http <name> <url>`, `<name>` from the site name, then the OAuth sign-in), who gets an account (one line per account type with an `access` text: how a person gets it) and what a connected agent can do. The texts are the framework's (`dndev` `seo.llmsAgents*`); the capabilities come from `GET ai/agents`, read when the route renders (no server code runs at build): only capabilities offered on `mcp`, not disabled, whose `when` holds (or depends only on a non-permission fact such as a count) for a signed-in, non-admin account: each persona with `can:signed-in` and without `can:admin`, labels rendered as « who »; without personas, a signed-in account whose other permissions are unknown (a `when` naming one is left out). Admin-only capabilities, capability names and schemas are never published. The summary carries `mcp.resource`: when it is not the site's own `<NEXT_PUBLIC_APP_URL>/mcp`, llms.txt fails (500, the error names both URLs), so the published URL never disagrees with the site. In local dev the site is `localhost`: llms.txt fails there unless the function's `resource` is the local site;
- with llms.txt (SEO on, `llmsTxt` not false), points every page to it: `<link rel="service-doc" type="text/plain" href="/llms.txt">` in the generated root layout's `<head>` and the same `Link` header (production builds);
- sets `NEXT_PUBLIC_DNDEV_MCP_PATH`: the account page shows « Connected agents » (`ConnectedAgents`, `@donotdev/templates`; in `ProfileTemplate`), where a user lists the agents they allowed and disconnects one (Supabase `auth.oauth.listGrants` / `revokeGrant` through `useAuth('listOAuthGrants')` / `useAuth('revokeOAuthGrant')`).

Not covered: Firebase (no MCP there), Vite apps, apps with SEO off (routing and « Connected agents » only, no llms.txt nor hint).

```typescript
Deno.serve(createAIFunction({ ai, mcp: { resource: 'https://shop.example/mcp' } }));
```

**Idempotency.** A writing capability (`readOnlyHint: false`) called without a key is refused. The key travels in the `Idempotency-Key` header; when the provider cannot send headers (Firebase and GraphQL callable), in the body field `idempotencyKey`; in MCP, in `_meta.idempotencyKey`. The client generates one UUID per [Envoyer] press. Rules and error codes: `shared/idempotency/` and `AI_ERROR`; the same util serves CRUD writes. A repeated press replays the result; a failed one releases the key.

**One app, one bot per tenant** (Supabase). An app whose customers each have their own set of capabilities serves them all from one `ai` and one `ai-admin` function, the tenant in the path: `ai/<tenantId>/<operation>`, `ai-admin/<tenantId>/<operation>`. The bot's id (`defineAI` `bot`) is the tenant's id; `name` is what agents and the OpenAPI document show.

```typescript
// supabase/functions/ai/index.ts (ai-admin/index.ts: createTenantAIAdminFunction)
import { createTenantAIFunction } from '@donotdev/functions/supabase';
import { tenants } from '../_shared/tenants.ts'; // Map<tenantId, { ai, mcp, visitors }>

Deno.serve(createTenantAIFunction((tenantId) => tenants.get(tenantId) ?? null));

// entities/ai.ts: the console's tables, each row its tenant's
import { tenantAIEntities } from '@donotdev/ai/entities';

export const { aiTurnEntity, aiTaskEntity, aiBotEntity, aiBotVersionEntity, aiFaqEntryEntity, aiReportEntity } =
  tenantAIEntities({ provider: 'tenant' });
```

- An unknown tenant is 404 before anything runs; a tenant given another bot's `ai` throws. The resolver answers from memory with the same object each time.
- A visitor's site key opens its own tenant's paths only (`visitors`). Each tenant names its own `mcp.resource`; the app rewrites that address to `ai/<tenantId>/mcp` (the Next build's « Agents find the server » covers one bot only).
- `ai-admin/<tenantId>` admits the app's admins and the tenant's members (`dndev_memberships`, the framework's membership entity, needed). The entities say the same of the rows, in the database: an admin reads every tenant's, a member its own. Every member manages its tenant's bot, whatever its role in the tenant: give a membership only to people who may.
- The console: `<ChatbotConsoleTemplate bot={tenantId} entities={tenantEntities} />`, with the scope provider registered (`registerScopeProvider('tenant', …)`) on the same tenant.

**Security.** All limits are constants: `AI_LIMITS`, `AI_ROUTE` (`core` `capability.ts`). Read them there.

- Rate limit per path and per caller (account, else client IP); typed text spends the `route` budget; GET paths and `ai/mcp` are limited per IP before anything else; the app overrides per capability with `rateLimits`.
- Body cap on every path.
- Gibberish and abuse are counted per caller; over the threshold the caller is blocked, `route` answers `blocked`, typing closes.
- `sessionCap` caps typed messages per conversation. The message that reaches it closes typing and the next is refused.
- A refused capability answers 403 and never names the fact. History is untrusted and capped; it decides nothing.
- Guests: a guest is known by its context alone, expiring when idle.

---

## 4. Built-ins

All opt-in, listed in `capabilities`. Factories in `builtins` (`shared/ai/builtins/index.ts`); options in each file's JSDoc.

| Built-in | Is | The app supplies |
|----------|----|------------------|
| `greeting`, `goodbye`, `thanks`, `joke` | Small-talk replies to typed text (`chat`), no model call | Texts (optional overrides) |
| `faq` | Fixed entries by button, or matched from a typed question; entries carry actions; `paths` lead through a few entries to a goal (« Texts and buttons »). The app's entries are read live on every call (never stored, never synced); stored ones (editor, site crawl) are added, the live entry wins on one (language, key); an invalid live entry fails the call | `entries` (`(platform) => Promise<FaqEntryInput[]>`, optional), `paths` (optional), `when` |
| `answer` | RAG: Jev checks the model's reply against the passages; below threshold it offers contact | `retrieve` (permission-filtered), model (`anthropicChatLLM`) |
| `contact` | Hand-over, a button only (never routed, never an MCP tool): `mailto` (a browser button) or a form (stored report, then mailed) | Channel, recipient |
| `problem` | Report a problem with a purchase, asked as one form (`form`) in the order of a claim: the purchase first (signed-in: the caller's own; guests: order number and e-mail, same answer matched or not), then why (`reason`: the app's `reasons`, by default the framework's `PROBLEM_REASONS`), which of its `items` (a reason with `items`), with `photos: true` up to `AI_PROBLEM_PHOTOS.maxFiles` photos (signed-in only, « Files », a reason with `photos`), and the visitor's words (the routed message when routed; optional but for a reason with `text`: without words the report's text is its reason), stored on the report (`ai_reports.photos`, private) and listed by name in the mail. The choices are in the caller's card (`asks`); an agent that sends no purchase gets `input_required`. The report keeps the purchase's and the items' titles. Offer it only to callers with purchases (`when`) | Purchase lists (`ProblemChoice`: `value`, `title`, `detail` shown after it to tell one purchase from another, in the `language` `purchases` receives, `items`, `tracking`: its parcels' titled links), guest finder, recipient, `photos`, `reasons` (below) |
| `bug` | Report something on the site, in the app or in this chat that is broken, ugly or does not work; the routed message is its text, page and app version are filled | Recipient |
| `rate` | Thumbs up or down on a numbered bot answer (the widget's) | none |
| `history` | The caller's own past conversations (the widget's) | none |

Browsing and searching the app's data are the entity verbs `browse` and `search` (section 4b, « Entities as capabilities »). Each built-in is marked `framework` (`origin` in `botCapabilities`).

**A problem's reasons.** The framework proposes `PROBLEM_REASONS`, the app picks, overrides and adds by passing its own map, in the order asked; nothing to pass when the defaults suit:

```ts
builtins.problem({
  purchases, notify, photos: true,
  reasons: {
    delivery: PROBLEM_REASONS.delivery,  // picked as it is
    damaged: { photos: true },           // overridden: its items are not asked
    allergy: { items: true },            // the app's own
  },
});
```

`items`: the chat asks which items of the purchase. `photos`: the chat offers to add some. `text`: the visitor must say more. `tracking`: the chat reminds the purchase's tracking links under the reason (`delivery`); nothing waits for it, the report is sent all the same. The title of an added reason is the app's text `capability.problem.input.reason.options.<name>` (`messages`); the same key rewords a framework one. The card, MCP and API schema, the report mail and the Inbox all read this map. What the app accepts (deadline, refund, return terms) is the app's policy: its texts and its team, never an option here.

`contact` (form), `problem` and `bug` mail through `notify: { email, addresses }` (the admin function's `reportReply` through `reportReply.mail`, sender only): `addresses` is `{ from, to }` or `(platform) => Promise<{ from, to }>` (the app's settings), resolved at each send. A report is stored first: once stored it is filed, and a failed mail is logged with the report id (the server logger) without failing the call. `reportReply` mails first and records the reply only once mailed, so a failed mail fails it.

Typed text reaches a report through its `message` fill: routed to `bug` or `problem`, the visitor's message is the report's text, never asked again. A problem's is already in its form; a bug's goes to the summary, its pencil editing the text in place.

The overview and the publish (decision `2026-12-13-ai-admin-console`, D2, D3, D8; operations of the admin function, section 4b). The inbox is the CRUD's: the `ai_conversations` view through `useReport` (one row per conversation, test turns left out: `context_id`, `bot`, `created_by_id`, `started_at`, `last_at`, `turns`, `routes`, `ratings_up`, `ratings_down`, `capabilities`, `outcomes`, `reports`, `texts`: every inbox filter is a where clause on them, over every conversation; the text search is `texts` (what the visitor typed and the bot's text replies, one per line, never read) `contains`, offered only when the CRUD adapter runs it, Supabase), a conversation's turns through the `ai_turns` CRUD filtered on its `contextId`, the tasks waiting for approval through the `ai_tasks` CRUD filtered on their status; approve and refuse stay operations.

- `stats` (`days`): over the last `days` days (`since` to `until`, now), conversations, calls, typed messages, `errors` (calls not answered 200), thumbs up and down, and the same counts for the `previous` period of equal length (trends); `openReports` (waiting for a reply now); calls and errors per capability; typed messages per router outcome; `unanswered`: the visitor's texts the router answered `offtopic` (turns stored as `clarify` before 2026-12-14 are rewritten `offtopic`), grouped by the text normalized (case, spaces), each with its latest wording, count, last time, conversation and `language` (the same text in two languages is two rows), most frequent first, at most 50 (what to add to the FAQ or the scope).
- `unansweredHandled` (`text`, `language`; decision `2026-12-14-ai-console-overview` U3b): flags handled every live turn `stats` groups under that question (same normalized text, same language, `offtopic`), not flagged yet (`ai_turns.handled`, one boolean; `ai_turn_unanswered_handled`), and returns how many (`handled`). Those turns leave `unanswered`; a visitor asking it again is a new turn, so the question comes back, counted from there. A write: an idempotency key per press, blocked in test mode. The console marks with ✓ on the row, and after an FAQ entry saved from it.
- `botSettingsPublish` takes a required `note` ("what changed?", at most `AI_LIMITS.VERSION_NOTE_MAX`): the checked draft is published and recorded as a version (settings, note, author's account id, date) in one transaction; the last `AI_LIMITS.BOT_VERSIONS_KEPT` versions are kept. It returns `publishedAt` and `versionId`.
- `botSettingsRestore` (`versionId`, `approval`): copies a version's settings into the draft, never publishes. The draft's approval modes are kept unless `approval: true`, so a restore never turns a manual approval back to automatic unseen; `approvalDiffers` tells the screen the version's modes differ from those kept.

The bot views (decision `2026-12-13-ai-admin-console`, D4 to D6; operations of the admin function, section 4b: the defaults live in the app's server code). The history is the `ai_bot_versions` CRUD (date and note; no author name); the comparison with the published settings is the console's, from the two CRUD reads.

- `botTexts`: one row per text key of any layer (framework `ai_<lang>.json`, the app's `messages`, its capabilities' code descriptions, the draft's and the published overrides), paged by key. Per language (the one asked, else the fallback and every language the app or an override holds): the default (framework < app), the draft and the published override. `capability` names the capability a `capability.<name>.*` key belongs to; `orphan` flags an override whose key no default layer defines any more. Filters: `key` (one key exactly), `search`, `capability`, `overridden`, `missing` (a language with no default and no draft override for the key).
- `botScript`: the paths as a tree: the personas; each welcome variant (id, `when` as a formula, text key, the personas that get it or may get it, its buttons in the code, the draft and the published settings); the scope buttons the same way; `cards`: each table's card buttons (`card.actions`, code only: the table, its title, each button with the row `fields` it takes); the faq entries (live and stored) with their `question`, `answer` (as stored: a text key or the text), `permission`, buttons, `feeder` (`app`: the code's live `entries`, `editor`, `crawl`) and `editable` (an editor entry: the editor changes it, its buttons included). An entry no button reaches is no problem (typed questions reach every entry). Checks: `brokenButtons` (at `welcome.<id>.<layer>.<i>`, `scope.<layer>.<i>`, `cards.<table>.<i>`, `entries.<lang>.<key>.<i>`; `broken`: `capability` unknown, `button` not offered as a button, `entry` missing), `unknownWelcome` (an override of a variant the code no longer has).
- `botCapabilities`: every capability visitors and users can have, in definition order, paged (never an admin-only one: a `when` false for any caller without `can:admin`, whatever the other facts); an entity verb is one row per table (`name` `"<verb>.<table>"`, `verb`, `table`, `tableTitle`: its gate, switch, approval and use the table's), never a row of its own; every row's `origin` (`framework`: built-ins and entity verbs; `app`: the app's own and browser capabilities); title and description as rendered, hints, `offeredOn` (where it is offered), `when` as a formula, `audiences` (persona ids it holds for), `undecided` and `dependsOn` (personas whose preset leaves a named fact unset and does not settle the rule alone, and those facts) with their `conditions` (the facts' `condition` texts, same order), `enabled` and the effective `approval` in the draft and the published settings with where each comes from (`draftSource`, `publishedSource`: `editor` or `code`), the code's mode (`approval.code`) and whether the capability defines `approval` (`approval.manual`), runs and errors over `days`, and its `inputSchema` / `outputSchema` (localized as `list` gives them; `outputSchema` null for a browser button). `personas` lists `{ id, label }` (the label rendered) for the ids `audiences` and `undecided` name: the app's personas but admins (`can:admin` set). `canTest`: whether the caller may use the test mode (`isTester`, the check the test mode itself runs: a person whose own facts pass `testers`; false for an agent and when the app names none).
- Approval: an agent (`act`) can never lower an approval: `botSettingsPublish` and `botSettingsRestore` refuse it, one issue per capability, a change that turns a mode from manual to automatic (removing an editor's `manual` over a code default of automatic included).

Every logged turn keeps what the server sent back, as sent (`message`, without `_meta`: a call's result or error body, a route's result); a capability marked `widget` keeps none. The turn's words (`text`) are the field taking the message or the label, else the pressed button's title the chat sends with the call (`CapabilityCall.label`), so the audit and a rebuilt conversation show what was pressed. A turn with a `message` is an act (a press or a typed text): its context's `acted_at` moves to it; « New » sets it too. A context only opened (the welcome alone, a rating, History) has none and is never continued.

The `ai_*` tables are written by the server. The app's `admin` role reads `ai_bots`, `ai_bot_versions`, `ai_turns`, `ai_tasks`, `ai_reports`, `ai_faq_entries` and the `ai_conversations` view through the generated CRUD (the view through `useReport`); creates the bot's row and edits its `draft` (the whole `BotSettings`, checked on each save by `BotSettingsSchema` of `@donotdev/core`, the field's `validation.schema`; two admins at once: the CRUD's stale-write check); creates, edits and deletes faq entries; and a report's `reportStatus`. Turns, tasks and versions are read-only; `ai_contexts` is server-only.

- The bot serves live faq entries only: a `draft` or `deleted` one (the CRUD's statuses) is never read, by button or by Jev. A deleted entry frees its key (the unique key covers rows not deleted), so an entry deleted from the crawl's comes back on the next crawl.
- A crawled entry's content is the crawl's (the next crawl would overwrite an edit): the database refuses an API role any change but its status (trigger `ai_faq_entries_fed_guard`, `insufficient_privilege`). Edit the source page, or delete the entry.

### 4b. The admin function `ai-admin`

The bot's management for the app's admins, what is not a plain row save (`shared/ai/admin/`; Supabase: `createAIAdminFunction`). One deployed function (`AI_ADMIN_FUNCTION`), `POST ai-admin/<operation>` (`AI_ADMIN_OPERATIONS`), body `{ language, arguments }` (`AIAdminCall`), the answer a `CapabilityResult`; a write takes an `Idempotency-Key`. Each path requires the `admin` role (the session's `app_metadata.role`), checked on the server (one bot per tenant: or a membership of the tenant, section 3); never listed, routed, in MCP, `describe` or OpenAPI. Inputs and outputs are the wire types of `@donotdev/core` (`types/src/ai/admin.ts`).

| Operation | Does |
|-----------|------|
| `botSettingsPublish` | Checks the draft and publishes it as a version (below) |
| `botSettingsRestore` | A version into the draft (below) |
| `approve`, `refuse` | Settle a task held for approval; a person only (`act` refused with `capability.personOnly.refused`), who may settle their own request |
| `reportReply` | Mails an answer to a report's author and records it; only when the app gives `reportReply: { mail, address? }` |
| `faqSync` | Writes the site's FAQ crawl (`FAQPage` JSON-LD of the sitemap's pages of its origin) into the bot's crawled faq entries, the whole set at once (the editor's entries never touched); only when the app gives `faqSync: { sitemap }` |
| `unansweredHandled`, `stats` | The overview (above) |
| `botCapabilities` | Every capability with its modes (above) |
| `botTexts`, `botScript` | The bot as the code and the settings make it, read-only (above) |

```ts
// supabase/functions/ai-admin/index.ts
import { createAIAdminFunction } from '@donotdev/functions/supabase';
import { ai, reportReply } from '../_shared/ai.ts';

Deno.serve(createAIAdminFunction({ ai, reportReply }));
```

**Entities as capabilities** (`entityCapabilities`, `shared/ai/entities/`; decision `2026-12-14-capability-verbs`). The app's own entities, opted in by table, are served by at most four capabilities taking the table as a picklist argument: `browse` (filters on the list fields, a sort, keyset pages), `search` (the visitor's description: it reads the entity's `listFields` and `listCardFields`, so put on the card what a customer chooses on, and every price field the caller may read, on the card or not; the rows the table offers are read first: none, and Jev is not asked; up to `AI_LIMITS.SEARCH_SCORED_MAX`, one Jev call scores them all; above it, a first Jev call reads the text's criteria over their choice fields (select, radio, multiselect with its `filter.wildcard`) and the rows meeting the most of them, then sharing the most words, are scored; best first with `cards.shown`, each item with Jev's score as `searchScore` (its index on `SEARCH_FIT_LEVELS`, decimals kept: the app's card words it); with `group`, the best group's referenced row `{ id, name, slug }` as a card of kind `group`; no result: `capability.search.empty` and the table's `empty.actions`), `get` and `update` (API and MCP only; `update` a write: an idempotency key, `approval` per table). Each (verb, table) is gated as a capability of its own (`"<verb>.<table>"`: its `when`, the editor's switch, its approval, its use); `chat: false` keeps a table out of the router and the buttons. `extend` (the `EntityExtensions` of `EntityList`) adds each row's 1:1 extension as `row[key]` (null when none or not visible), read once per extension per call with the caller's rules, scored by `search`, never written by `update`. `where` is the rows a table ever offers in `browse` and `search` (filters on its list fields or `status`). A rule on another entity's rows is an extension with `required: true`: `browse` and `search` offer only the rows that have one the caller may read (an inner join), filtered before Jev is asked, e.g. only the products orderable now, by their price row; its price is on the card and in what `search` reads, so a budget works. At most `AI_LIMITS.SEARCH_READ_MAX` extension rows are read; lists and forms refuse `required`. `exclude: { field }` (a readable text field, e.g. an ingredient list) makes `search` drop the rows whose field contains what the visitor names to avoid (an allergy): Jev reads it in the scoring request, and a row whose field is unknown to the caller is dropped when the visitor names one. Everything runs under the same rules as the app's CRUD functions for that caller (role, owner, read rule, field masking, editable rules, validation); below `access.read`, a caller reads its own rows of an entity with owners, as CRUD `get`. An update is written with the caller's own database client (Supabase `supabaseCaller`), so the database's rules (RLS, the editable guard, the app's triggers) decide too, as for the app's own CRUD write; a write the database refuses is `permission-denied`. `card: { actions }` gives each card of the table its buttons (`CardAction`: an `Action` plus `fields`, the arguments taken from the card's row, e.g. `{ purchase: 'id' }`; a field is `id` or a list field, checked by `entityCapabilities`, and each `name` by `defineAI`): they ride on the answer's `cards.actions`, filtered and titled by the server for the caller as a result's `actions`, and a row lacking a field gets no such button. Texts: `capability.<verb>.<table>.title|description` from the entity's `name` / `namePlural` over the framework sentence (`capability.entity.<verb>.*`), the app's override wins. Reply lines: `browse` and `search` say `capability.<verb>.found` over rows and `capability.<verb>.empty` with none; a table's own line, `capability.<verb>.<table>.found|empty` (« Your latest orders: »), wins when the app's `messages` or the editor's texts hold it, through the same text layers. A table's line is never `.done`: nothing reads `capability.<verb>.<table>.done`, and a done text is a capability card's (`capability.<name>.done`; `capability.browse.done` would be said for every table, besides the reply line). In the `ai` function:

```typescript
import { entityCapabilities, supabaseEntityPort } from '@donotdev/functions/supabase';
import * as entities from '../../../entities/index.ts';
import productEn from '../../../locales/entity-product_en.json' with { type: 'json' };

const entityAI = entityCapabilities(entities, {
  port: supabaseEntityPort(),
  tables: {                            // collections; nothing else is exposed
    products: {
      verbs: ['browse', 'search', 'get'],
      when: { fact: 'can:pro', op: 'truthy' },  // required, per table
      group: 'brandId',                // search: the best brand as a card
      // each card's price; required: only the products that have one orderable now
      extend: { price: { entity: productPriceEntity, field: 'productId', where: { orderable: true }, required: true } },
      exclude: { field: 'inci' },
      empty: { actions: ['openCatalogue'] },
    },
    orders: {
      verbs: ['browse', 'get', 'update'],
      when: { fact: 'can:pro', op: 'truthy' },
      card: { actions: [{ name: 'problem', fields: { purchase: 'id' } }] },  // a button on each order card
    },
  },
  approval: { orders: { ttlMs: 86_400_000, default: 'manual' } },  // tables with update only
  locales: { en: { 'entity-product': productEn, 'entity-order': orderEn }, fr: { ... } },
});

defineAI({
  capabilities: [...mine, ...entityAI.capabilities],
  messages: { en: { ...entityAI.messages.en, ...myEn }, fr: { ...entityAI.messages.fr, ...myFr } },
});
```

- `locales`: the entity locale JSON the app already has (namespace `entity-<name>`), per language; the fallback language (`en`) must hold each opted-in entity's `name` and `namePlural`. `search` reads field and option labels from it (fallback language) for Jev.
- The caller's CRUD role is their account's (`app_metadata.role`), also for an agent through MCP (its user's role). A refused role or field is a 403; a missing row, a refused value or a duplicate is an `isError` issue.
- Each call is checked against its table: filters within `listFields` (plus `status`), sorts only on required fields, an update only on the fields a person may edit; a hidden field never. The published input schemas are generic (the table a picklist); a wrong field is an `isError` issue.

**Test mode** (decision `2026-12-13-ai-admin-console`, D7). A `list`, `route` or capability call may carry `test: { persona?, draft }` (`AITestMode`). It is refused (403) through MCP, with `act`, when the app sets no `testers`, or when the caller's own facts do not pass `testers`; an unknown persona is a 400. Granted:

- `persona`: its facts stand for the caller's in every `when` and fact fill; a fact it leaves unset denies. The identity stays the tester's: History, orders and every read are the tester's own.
- `draft: true`: the draft settings are served (texts, welcome and scope buttons, switches, approval modes).
- A writing capability does not run: no handler, task, mail or idempotency record; it answers `capability.testMode.blocked` and the debug shows the input it would have run with.
- Each turn's result carries `_meta.debug` (`AITestDebug`): persona, settings layer, each capability's gate (`when` formula, off, allowed), the text keys rendered, the router's candidates and pick, the welcome variant served, the call's input and output.
- Test turns are logged (`ai_turns.test`) and count on the tester's rate limits, but are out of `stats`, the unanswered texts, the conversations view and History; they never make a conversation the tester's own (`list` ignores `resume` and « New » marks nothing acted). The abuse and gibberish counters are not touched.

---

## 5. The headless store and `useChatbot(key)`

Source: `packages/features/ai/src/chatbot/store/` (`store.ts`, `steps.ts`, `transport.ts`, `types.ts`, `select.ts`), hook `useChatbot.ts`, registry `runtime.ts`.

- The store is the SSOT: conversation, messages, status, the current capability and step, the last `list`, and the window's state (owner 2026-12-15: no conversation, session or server state in a component, so a panel that remounts loses nothing): History (`historyView`: its list read through the `history` capability, a read answered after the visitor moved on dropped, or one past conversation read-only with its ratings), the last message seen at the log's bottom (`seen`), the buttons a pencil brought back (`reopened`), dictation (`dictation`: the microphone's state and the device's support, checked once per language), the teaser shown and whether the window was opened. Only what the screen alone knows stays in the components (scroll pinning, a field's text and focus, an edit in place, the live announcement). Actions: `open`, `retry`, `close`, `send`, `choose`, `edit`, `cancel`, `restart`, `rate`, `setUser`, `openHistory`, `showPast`, `closeHistory`, `ratePast`, `see`, `reopen`, `setDictation`, `showTeaser`. Non-React hosts use `getState` and `subscribe`.
- **Unavailable.** A first list that fails (the `ai` function down or crashed at start) leaves `status` `error` until a read answers: the next open or `retry`. Nothing is loading then (`loading` false: nothing is coming). The window mounts on it and says the assistant is unavailable right now, with a retry; the launcher stays.
- **The conversation is the visitor's once they act in it** (a press or a typed message; owner 2026-12-09, 2026-12-10). Until then it is the opening alone, the list's welcome or the launcher's hint it was opened from: every list read replaces the welcome's text and buttons (the visitor's language and audience now), in its place, and re-titles the hint's buttons; nothing of it is stored. From the first act the conversation is stored and kept verbatim: a later language change re-reads the list, never the messages. A language change re-reads the list, the window open or not.
- **Where it is stored** (owner 2026-12-10, decision `2026-12-10-chatbot-signed-in-server-copy` S1). A guest's: the browser (`dndev-ai-chatbot-v3`, shared by the browser's tabs). A signed-in visitor's: the server only (the turns' `message`); the browser keeps nothing of it but `userId`. Signed in, a store holding no conversation (a page load, an opening not acted on) reads the list with `resume` and rebuilds the conversation the server continues from its `turns`: the visitor's words as their bubbles, each answer through the live builders (`answersOf`, the same as a live answer), shown as stored (their language) and at once (never typed again), button titles from the current list, the ratings restored; nothing acted: the welcome as above. Idle time never ends it; only « New » does. « New » (`restart`) is a new conversation that is theirs at once: continued on reload and on their other devices, opening alone or not. A sign-in presents the guest's context (`resume`): the server adopts it and it continues when the guest acted in it, else the account's latest conversation does. A sign-out (or another account) drops the account's conversation: a new guest one starts empty. Accepted losses: an open step (a half-answered flow) is not on the server and restarts; the words of a press whose capability takes no `label` are not stored (its answer is).
- The step engine builds steps from the card's input schema and from `input_required` requests, shows a summary before a write, generates the idempotency key per [Envoyer], reopens the failing step on `issues`, and offers contact after too many invalid answers and router misses (after a router miss, in the router's reply itself).
- **Questions of this caller** (`defineCapability({ asks })`): returns JSON Schema keywords laid over the caller's own card in `ai/list` (never MCP `tools/list`), and the fields required in the chat. A property or an option may carry `AI_WHEN_MARKER` (`{ field: values }`: asked only when an earlier answer is one of the values); an optional property `AI_REQUIRED_WHEN_MARKER` (same shape: required then). `AI_LINKS_MARKER` on a property (`{ title, url }[]`, each with its own `AI_WHEN_MARKER`) shows links under a form's question. An answer that no longer fits after an edit is dropped and asked again. The server checks every answer again.
- **Files.** A file argument (`files` step) is asked up front even when optional (with [Passer]): no `input_required` carries a file. The picked `File`s stay in the store's memory (never persisted); the call sends their references (`AIFileRef`, one id each). On `upload_required` the store sends the files to their targets at once (`transport.upload`), then the same call again with the server's `requestState` and the same key; the flow keeps the state for its later calls (an `input_required` round, a retry), so the files go up once, and new files drop it. A file the server asks for that is no longer in memory (picked before a reload) reopens its step (`chatbot.invalid.file`).
- `edit(field)` reopens a summary line's step; `edit(field, text)` takes its new answer in place, checked like a typed one. Either way the next [Envoyer] takes a new key.
- A completed write closes its send: the flow ends and its result message is marked `followUp` (the UI ends it with « Anything else? »), with the result's follow-up buttons, none otherwise.
- `busy` while a request runs (a call, a route, a rating, the list): every action but `configure`, `setUser`, `close`, History's list and the window's own (`see`, `reopen`, `setDictation`, `showTeaser`) is refused. A step answered locally never turns busy. A read-only call runs with no flow: nothing is asked meanwhile.
- What the visitor sees is built in the store, in one place (`view`, owner rule 2026-12-10): every bot turn is one complete `ChatMessage`, the same shape the API and MCP send. Its buttons are titled when it is built (their own title, else their capability's), never afterwards. The open step (MCP's elicitation: the question and its choices), the summary before a write and the buttons on offer are the turn's `live` part (`ChatLiveTurn`: `step`, `summary`, `actions`, `cancel`). A new bot message is held for its typing time (the human pace, `getPaceDelay`: 0.5-1.5 s by its length, decisions 2026-12-02 and 2026-12-15); meanwhile, and while a request runs, `loading` is true and nothing new of the turn shows, and `canType` keeps what was on screen (no flicker on every turn). Then it shows whole.
- Typed text: a step's answer, the next message of the open conversation capability (until [Annuler], with the arguments it started with: an entity verb's table), or routed through `ai/route` (a routed capability starts with the route's `arguments`, like a button's action). No routing inside a flow.
- The transport reaches `ai/<path>` through the app's `callable` provider (`createCallableTransport`).

`useChatbot(key)` returns one key of `ChatbotAPI` (`core` `chat.ts`), the `useAuth` pattern:

```tsx
import { useChatbot } from '@donotdev/ai';

const messages = useChatbot('messages');
const loading = useChatbot('loading');
const send = useChatbot('send');
```

Keys: `status`, `isAvailable`, `isOpen`, `unread`, `loading`, `messages`, `canType`, `textMax`, `limitReached`, `conversationId`, `ratings`, `history` (History's actions: `open`, `show`, `close`, `rate`), `historyView`, `seen`, `reopened`, `dictation`, `open`, `close`, `toggle`, `send`, `choose`, `edit`, `cancel`, `restart`, `rate`, `see`, `reopen`, `setDictation`, `retry`. `useChatbot` is the single entry point: `messages` are complete (draw each whole, its `live` part with it), `loading` is the one loading state (draw the typing dots, and nothing new, while it is true). Everything is read from the store as it is; the hook decides nothing. `ui: 'headless'` runs the bot with no widget: the app renders with these keys.

The store is its own chunk, loaded with the bot after the page (section 7, « How the widget loads »). Until the store loads, `useChatbot` answers with the rest state (`initializing`, `loading` true, no message, actions that do nothing).

**Another store for a subtree** (decision `2026-12-13-ai-admin-console` D19). `createChatbotStore(options?)` (`@donotdev/ai/chatbot`, `store/createStore.ts`) builds an independent store: its own state, busy count, pace timer and view cache, in memory (nothing stored, no tab sync), never the page's bot. The page's bot is one of them: `useChatbotStore` = `createChatbotStore({ persist: 'dndev-ai-chatbot-v3', register: true })` (the named `createDoNotDevStore` singleton, persisted and synced across tabs, registered as the page's runtime), behaviour unchanged. `ChatbotRuntimeProvider` (`@donotdev/ai`, light) gives such a store to the readers below it: `<ChatbotRuntimeProvider value={chatbotRuntimeOf(store)}>`; under it `useChatbot` reads that store (configured app bot or not; the window keys stay the shell's), outside it the page's bot. Keep the value stable (`chatbotRuntimeOf` returns one runtime per store).

---

## 6. Host registration

What runs or renders only in the browser is the app's host, registered once at module load, before the first render (`host.ts`). Facts, permissions, lookups and texts are the server's.

```tsx
// src/config/chatbot.ts (imported by the app's entry, like src/config/providers.ts)
import { registerChatbotHost, registerChatbotLauncher } from '@donotdev/ai';
import type { ChatbotHost } from '@donotdev/ai';

function useShopChatHost(): ChatbotHost {
  return {
    browser: { openCart: () => openCartDrawer() },   // browser capabilities' handlers
    cards: { product: ProductCard },                 // by content.cards.kind
    handoff: { email: 'hello@shop.example' },        // the `contact` mailto handler
    widget: { title: 'shop:chat.title' },
  };
}
registerChatbotHost(useShopChatHost);
registerChatbotLauncher({ label: 'shop:chat.launcher' });
```

- `cards`: renderers by `content.cards.kind` (an entity verb's: the table's collection); the kind `group` draws the group (brand) of a `search` answer before its items, no framework default (a missing renderer throws). A message shows at most `AI_LIMITS.CARDS_MAX` cards; a result's `cards.shown` asks for fewer, and the store keeps only those first items (`shownContent`), live, resumed and in a transcript alike. A renderer gets `{ item, actions, disabled }`: `actions` are the card's buttons (`ChatCardAction`: `title`, `press`, from `cards.actions` with the row's values; none in a transcript), drawn where and how the app wants; `disabled` while the chat is busy.
- `browser`: run only on the visitor's press of the button, never on typed text; the panel closes first.
- `steps`: custom step components by named format or field name.
- `widget` (`ChatBotWidgetOptions`): `title`, `teaser` (`text`, `delayMs`, optional `start` pressed on open, optional `actions` shown under the hint), `defaultOpen`, `dictation`, `transcript`. Open from anywhere with `openChat()` (`useOverlayStore`). `startChat(action)` opens it on an action, pressed as its button would be once the caller's list is read (« Report a problem » on an order's page: `startChat({ name: 'problem', arguments: { purchase: id } })`).
- `registerChatbotLauncher`: avatar, label. Separate, because the page's light code draws the launcher, without the host hook.

---

## 7. The widget

Source: `packages/features/ai/src/chatbot/react/` (`ChatPanel.tsx` header explains every behaviour). `ChatBotMount` (rendered by the `@donotdev/ui` layouts) loads the bot and draws the launcher.

### How the widget loads (owner 2026-12-16)

Every bot of the framework follows these rules; an app sets only the hint's delay.

| # | Rule | Target |
|---|---|---|
| 1 | **Load after the page.** Nothing of the bot competes with the first paint: loading starts after the page's `load` event, once the browser is idle. | No drop in FCP or LCP (Lighthouse) |
| 2 | **The launcher shows only when it works**, the window's code already loaded. It fades in and moves nothing on the page. It is never in the server HTML. | No lost press |
| 3 | **A press opens the window at once**, whatever the server is doing. | 0.2 s at most, on a slow phone too |
| 4 | **The first list is read in the background**, before any press. Not there yet, the window shows the typing dots. | Usually no wait |
| 5 | **The hint shows a delay after the page load** (`teaser.delayMs`, the app's choice), once per browser session, never once the visitor used the chat. | The app's |
| 6 | **The server fails: the window stays open**, says so and offers a retry. | Never a silent failure |

`openChat()` or `startChat()` called by the page earlier loads the bot at once. `ui: 'headless'` too: it has no launcher. The background read costs one `ai/list` per page load and never calls the model.

- **One panel, two frames** (D19). `ChatPanel` is the window's inside (header, transcript, choices, typing bar) and all its behaviour; its state lives above the frame it draws itself in. `ChatWindow` is its sheet frame (Radix sheet: phone full screen and modal, docked from 768px; close button, dialog title, focus on open and back to the launcher on close, visual viewport). `InlineChatPanel` (`@donotdev/ai/chatbot/react`) is the same panel inline on a page, in the page's flow (the docked width at most, its height, no close, the host's look): under a `ChatbotRuntimeProvider` it runs another store (the admin console's Test section). Inline, focus moves into the panel only when it was lost, never taken from the page's controls.

- **One layout, the transcript.** The opening is the bot's first message, typed like any other (typing dots, then the bubble), its buttons under it. Opened from the launcher's hint or teaser, the hint (shown at once, with its own buttons: the teaser's `actions`, titles i18n keys, untitled the capability's title) is the opening and there is no welcome; opened otherwise, the welcome. No welcome screen.
- **Buttons** sit under their message, side by side and wrapping at the end of the transcript (36px tall pills, owner 2026-12-13: content first, not one button per line), until pressed; the press is the visitor's own bubble, its pencil brings the buttons back. Which buttons a message gets: « Texts and buttons ».
- **One shape, one loading.** The window draws `messages`, each whole as the store built it, and the typing dots while `loading`. No other gate: a turn (welcome, answer, step, summary, error) shows complete or not at all, and never blinks.
- **Steps.** A step is the bot's question, answers as replies or a typed answer. Under the answers, one row of actions (owner 2026-12-16): on a step of several answers, [Valider], filled, off until one is picked, or [Passer] in its place while an optional step has none; [Envoyer] under the summary, filled too; [Annuler] always, bare text. A host step component (`steps`) is drawn with the step's message. A `files` step is never typed: [camera] (the phone's camera; shown when the step takes images only) and [attach] (`FileButton`) start the actions' row, each picked file is a pressed reply above it (a press takes it back); the store checks count, type and size.
- **Form** (`defineCapability({ form: true })`, owner 2026-12-16). For a write with several linked questions (`problem`): all of them on one card under the bot's message, then [Envoyer] and [Annuler]; no step, no summary (the form is the summary). The questions shown are a step's (required, files, or with `AI_REQUIRED_WHEN_MARKER`) and follow the answers (`AI_WHEN_MARKER`); a required single choice is a dropdown (`Select`), plain text with one option left. What is known is filled (the typed message, the button's arguments). [Envoyer] is never off: pressed too early, each question says what it misses, and a refusal of the server shows on its question; a send that failed says so next to [Envoyer], everything kept. The answers are the store's, so closing the panel loses none. One or two questions: keep steps. A form that edits a record is an entity form (`EntityFormRenderer`, `@donotdev/crud`), never this one: the bot's knows no entity and no `crud`, so a widget embedded on another site does not load them.
- **Summary.** Before a write (but a form's): each answer as the visitor's bubble with a pencil, then [Envoyer] and [Annuler]. A text or number answer's pencil edits it in place (WhatsApp, Discord): the bubble stays, its text becomes editable inside it, with ✓ and ✕ as small as the pencil; ✓ or Enter saves (Shift+Enter a new line; on a touch screen Enter is a new line), ✕ or Escape cancels; the saved text is checked like a typed answer. A choice's pencil reopens its step.
- **Closed send.** Once a write completed, its [Envoyer], pencils and step buttons are gone; the result's bubble ends with « Anything else? », the follow-up buttons under it.
- **One message, one bubble.** A message's own text and its content's text share one bubble.
- **Loading.** Every control is off (replies, pencils, thumbs, send, History, the header's actions but close); the typing field stays enabled and keeps its focus, so a phone keeps its keyboard, and its text waits; only sending waits. The mic is as ever: shown, and pressable, while the field is empty.
- **Ratings.** Every bot message the server numbered (every answer: the welcome excepted) has a thumbs up / down pair, changeable, through `rate`.
- **History.** When the caller's `list` holds `history`, a header button lists past conversations read-only; their ratings stay changeable.
- **Unavailable.** The first list not read (`status` `error`): one line, the assistant is unavailable right now, and a retry button under the messages (`retry`: the typing dots, then the welcome or the line again); the typing field stays closed; the launcher stays.
- **Typing-limit notice.** When the session cap closes typing (`limitReached`), the widget says so under the bar; the field takes at most `textMax` characters (an open report step's 4,000, else 300), grows to five lines then scrolls, and shows its counter near the limit.
- The typing bar is always there; disabled with a short placeholder when typing is not open.
- The panel opens at its final look, in place of the launcher's placeholder frame: no enter animation. The placeholder shows the bot's typing dots where the window draws them, and the typing bar's height: on opening there is the panel with the typing dots, then the final message, nothing in between. No layout shift: the window takes over from the placeholder once the server's first list answered (read or failed), so its header's actions are final from its first frame; the typing bar has the placeholder's height (`FIELD_HEIGHT` in `panelFrame.ts`: the empty field keeps the height CSS gives one line, never a measure rounded to a whole pixel), so the typing dots paint exactly where the placeholder painted them (History shows only when the list holds the `history` capability, never popping in), and the transcript's messages box fills the log from its top with its messages at its end, so the welcome replaces the dots without moving any node already painted.
- Phone: a full-screen modal. Tablet and wider: docked beside the page.
- **Theming: the bot owns its sizes, the app gives the colours** (owner 2026-12-13). Plug and play: the bot looks the same in every app, whatever its density or type overrides. Its type and sizes are the `--chat-*` size tokens (`packages/components/src/styles/variables.css`, next to the colour tokens): `--chat-text` 14px (messages, buttons, field), `--chat-meta` 12px (time, status), `--chat-line-height`, `--chat-gap`, `--chat-edge`, `--chat-control` 36px (reply buttons, send, header icons), `--chat-icon`, `--chat-radius`. They are literal rem values (zoom-safe), never derived from `--font-size-base`, `--gap-*`, `--touch-target` or `data-density`. The panel root (and the teaser) re-declares the global tokens the framework components inside read from them (`chatScaleStyle`, `react/chatScale.ts`), so `Text`, `Button` and the rest follow the bot's scale. An app changes the sizes only by overriding `--chat-*`. Colours (`--chat-wallpaper`, `--chat-bar`, `--chat-bubble-in`, `--chat-bubble-out`, `--chat-reply`, `--chat-teaser`, `--chat-panel-border`) and the font family stay the app theme's. One exception: the typing field keeps the app's `--font-size-input` (never below 16px, or iOS zooms on focus).

---

## 8. Admin screens and templates

A capability screen is generated from a capability's schemas, the same ones MCP and OpenAPI publish: `outputSchema` becomes the list or detail, `inputSchema` the form. The bot's own management (the console) reads and edits the `ai_*` rows through their CRUD and runs the admin function's operations (section 4b), never a capability of its own.

- `CapabilityScreens` (provider: one `ai/list` with output schemas) and `CapabilityScreen` (`packages/ui/src/ai/`): a read capability is a paged list or a detail; a write capability a form submitted with one idempotency key per press. Reads and writes through the framework's query layer (`useQuery` / `useMutation`, writes never retried; a completed write reads the provider's screens again); first load is one `<Spinner overlay />`, a page or argument change keeps the rows shown, a failed read shows `CrudLoadError`. A capability the caller may not use (absent from `list`) renders nothing. Field and option titles are the capabilities' texts.
- `capabilitySchema.ts` maps JSON Schema onto the framework's field types.
- Template (`@donotdev/templates`, `packages/templates/src/chatbot/README.md`; decisions `docs/decisions/2026-12-13-ai-admin-console.html`, `docs/decisions/2026-12-14-ai-console-overview.html`): `ChatbotConsoleTemplate bot="…"`, one admin console on the framework's data layer: rows through the `ai_*` entities' generated CRUD (`useCrudList`, `useCrudDoc`, `useCrud`, `EntityList`, `EntityFormRenderer`, `CrudLoadError`), the conversations through `useReport` on the `ai_conversations` view (`aiConversationView`), operations through the admin function on `useQuery` / `useMutation` (writes never retried, then the admin function's reads and the CRUD collections they changed read again). First load is one `<Spinner overlay />`, then the whole frame; a filter change keeps the current rows while the new ones load (the inbox's conversations: paged as EntityList through `useReport`'s default `'auto'`, skeleton rows while a page loads). The bot's settings are its `ai_bots` row: an edit merged into the whole draft and saved as a CRUD update with the row's `updatedAt` (a stale draft is refused, the current one shown), checked whole by `BotSettingsSchema`. The draft bar (what the draft changes, « Publish » with the version's note through `botSettingsPublish`, the refusals), then the sections on a side list, the open one in the URL (`?section=`): Overview (`stats`: KPIs against the previous period; unanswered questions with « Hide » first (`unansweredHandled`), « + Lesson » (an `ai_faq_entries` row prefilled with the question, then hidden), « Replies », « Buttons »; top actions), Inbox (`ai_tasks` waiting settled inline with `approve` / `refuse`; the `ai_conversations` view with its filters, paged as EntityList (`useReport`'s default `'auto'`); a conversation's `ai_turns` drawn as the visitor saw it by `ChatTranscript` with the cards built from `botCapabilities`, « Improve answer » on a 👎 answer as an `ai_faq_entries` row, its `ai_reports` (reason, photos as signed links) answered with `reportReply` (offered only when `botCapabilities` reports `canReply`), its requests waiting by `contextId`), Script (`botScript` outline and checks; a step's texts and a welcome variant's or the scope's buttons edited in the draft; an editor entry's buttons saved at once as a CRUD update of its `actions` only; the `ai_faq_entries` list, with « Refresh from the site » (`faqSync`) only when `botCapabilities` reports `canSyncFaq`), Texts (`botTexts` grid by pages: default against draft and published override per language the app shows (`i18n.only`: one language, no picker; the bot's others stay stored); one key read by its exact `key`), Capabilities (`botCapabilities`, grouped In the chat / Agents only (`api`); one line each: title, who in one short label (Everyone, a persona, « All but Guest », « Pro? »), read / write / destructive, calls and errors, on switch, and the approval mode only where there is an approval step; the side panel: description, every persona, where it runs, the published state, the mode's source and « Use the code's mode », names, rule, input and output schemas), Test (D7, D19: the real widget, `InlineChatPanel` on a store of its own from `createChatbotStore` through `ChatbotRuntimeProvider`, as yourself or a persona of `botCapabilities`, on the draft or the published settings; its transport adds `test: { persona?, draft }` to `list`, `route` and calls and records each turn's `_meta.debug`: router candidates and pick, welcome served, each capability's rule and gate, text keys, a call's input and output, a blocked write highlighted; a browser button pressed only shows in the debug, the app's handler never runs; a persona, settings change or « New conversation » starts a new store; its own chunk, loaded when the section opens; shown only when `botCapabilities` reports `canTest`: the caller's own facts pass `testers`, never for an agent, false when the app names no testers), History (the `ai_bot_versions` rows, date and note, no author; a version's changes from the published settings, computed from its row and the bot's row; `botSettingsRestore` into the draft). The sections are standalone, the console one assembly of them: each is exported alone with its `bot` (`ChatbotScriptSection`...), for an app giving each section its own page; `paths` (the app's page of each section) carries the links between sections (KPI tiles, refusals, « Replies », « Edit its texts »), a section without a path gets no link.
- `ChatTranscript` (`@donotdev/ai`, lazy, its own chunk): a stored conversation (its `ai_turns` rows) drawn read-only by the widget's own `ChatMessageView`, through the store's builders (`transcriptOf`) and the registered host's `cards` and `steps`, so an admin sees the buttons and cards the visitor saw. `cardOf` gives the conversation's cards (`AnswerCard`: button titles, done texts, browser and read-only flags; the console builds them from `botCapabilities`).
- An app's own capability gets the same screen: `<CapabilityScreens><CapabilityScreen name="orders" /></CapabilityScreens>`.

---

## 9. Provider adapters

The core is provider-free. **Supabase is the only adapter today**: `createAIFunction`, `createAIAdminFunction` and the Postgres stores (`supabase/ai/`). The adapter authenticates (guests included) and rate-limits each path its own way, builds the stores and the Jev client, and writes the status and body. A new provider brings its own function factory and `AIStores` (`capabilities/stores.ts`; its `files`: a `FileStore` signing an upload URL, reading a stored file's size, type and digest, and removing one; Supabase: the private uploads bucket), and its `EntityPort` (`entities/port.ts`) for the entity capabilities (Supabase: `supabaseEntityPort`; Firebase: none yet).
