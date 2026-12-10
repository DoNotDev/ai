# Chatbot and AI Capabilities

> **API details:** `lookup_symbol("defineAI")` / `lookup_symbol("defineCapability")` / `lookup_symbol("useChatbot")` via MCP for signatures and JSDoc. Architecture: `docs/architecture/AI_SYSTEM.md`.

`@donotdev/ai` is a set of **capabilities** behind one server function, `ai`. A capability is an endpoint (name, description, `when`, input and output schemas, handler). The chat widget, the admin screens, MCP and OpenAPI clients are adapters of the same endpoints: none holds a rule.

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
  facts: { orderCount: { type: 'number', resolve: async (identity, ctx) => countOrders(identity, ctx) } },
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
    { when: { fact: 'can:signed-in', op: 'truthy' }, text: 'shop.welcome.member' },
    { text: 'shop.welcome.guest' },                // the last variant has no `when`
  ],
  typing: { fact: 'can:signed-in', op: 'truthy' },
  scope: [{ name: 'orders' }],
  messages: { en: { 'shop.welcome.guest': 'Hi, I am the shop assistant:' } },
  jev: { model: AI_CONFIG.jev.model },
});
```

- **`can(permission, identity, platform)`**: the app's answer, on the server. A throw denies. Declare every permission the app's conditions use in `permissions`; `signed-in` and `admin` (`AI_DEFAULT_PERMISSIONS`) are always declared. Each is the fact `can:<permission>`, boolean, used with `truthy`.
- **`facts`**: the app's own facts, each with a type and a server-side `resolve`. Resolved lazily, once per call. A fact that fails to resolve denies.
- **`when`** (`When`, `core` `capability.ts`): the one condition, on a capability, a welcome variant, `typing` or an action. Leaves compare a fact (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `truthy`, `falsy`); `all`, `any`, `not` combine. **Fail-closed:** a fact that did not resolve makes the whole condition false, `not` included. Ownership ("this order is the caller's") is never a `when`: the handler or row-level security checks it.
- **`welcome`**: first variant whose `when` holds; the last has none. `text` is a text key rendered by `list`. **One line, then the buttons:** every line of a welcome text, in every language of `messages`, is at most `AI_LIMITS.WELCOME_TEXT_MAX`, enforced by `defineAI`.
- **`typing`**, **`sessionCap`**, **`scope`** (the buttons the router's `clarify` and `offtopic` replies offer, each filtered by its target's `when`; answers and the welcome never get them), **`formats`**, **`messages`**, **`rateLimits`**, **`resolveCaller`**, **`jev`** (with an optional `fallback` classifier): see the `AIDefinition` JSDoc.
- **Named formats** (`v.metadata({ format: 'orderNumber' })`) are declared in `formats` and checked on the server on every call.
- **Texts** are layered, last wins: the framework's `capability.*` texts, the app's `messages`, the editor's published overrides. Titles and prompts are keys: `capability.<name>.title`, `capability.<name>.input.<field>.title`.

**Fail-closed definition checks.** `defineAI` throws one error listing every problem: a `when` naming an undeclared fact or comparing with the wrong type; a fill naming an undeclared fact or an unknown field; a required field the chatbot cannot ask and that has no fill; a password field; a named format not declared; duplicate or reserved names; an action naming no capability; a missing unconditional welcome; a welcome line over the cap; a bad `sessionCap`; `rateLimits` naming no capability; an approval on a read-only capability. The app does not start with a definition that would fail open or fail in front of a visitor.

---

## 2. The capability contract

Field names follow MCP `Tool`, so one definition is an MCP tool and an OpenAPI operation with no mapping layer.

| Field | Is |
|-------|----|
| `name` | Unique id: MCP `name`, OpenAPI `operationId`, path `ai/<name>`. |
| `description` | Jev routes typed text with it, agents read it. Absent: reachable by button only. |
| `when` | Who may use it now. Server only. Absent: everyone. |
| `inputSchema` | Flat Valibot object, emitted as JSON Schema 2020-12. Each property is a step, a fill or an agent's argument. |
| `outputSchema` | Valibot, emitted as JSON Schema; the handler returns `structuredContent` of that shape. |
| `annotations` | MCP hints with the MCP defaults (`MCP_DEFAULT_ANNOTATIONS`: an unannotated capability is a destructive write). `readOnlyHint: false` means: summary, [Envoyer], and a required idempotency key. Hints never replace the server's checks. |
| `fill` | Fields filled without asking: from the client (`message`, `label`, `history`, `page`, `appVersion`) or from a caller fact (`{ fact }`, server-only, never listed). |
| `approval` | `{ ttlMs }`: manual approval is possible (per-bot setting). Writing capabilities only. |
| `rateLimits` | The capability's own default limits. |
| `widget` | `true`: the widget's own call (the built-ins `rate` and `history`): no message of the conversation, no act; its turn keeps no `message`. |
| `handler` | Holds no session. Re-checks the input, checks ownership, does the work, returns a result. `ctx`: `caller`, `contextId`, `idempotencyKey`, `language`, `history`, `t`, `stores`, `platform`, `jev`, `permissions()`, `limitTyped()`, `runTask()`. |

**Steps.** The store asks each missing field of `inputSchema` one at a time. Steppable fields are the MCP elicitation form subset: flat string (formats `email`, `uri`, `date`, `date-time`, the app's named formats), number, integer, boolean, single-select enum (buttons), multi-select enum. Prompts are the schema's `title` and `description` from i18n keys. An optional field gets a framework [Passer]. A text step's `maxLength` caps its typed answer (a report's text: `AI_LIMITS.REPORT_TEXT_MAX`); everywhere else typed text is capped at the list's `textMax` (`AI_LIMITS.TEXT_MAX`).

**`browser` capabilities** (`defineBrowserCapability`): buttons only (open the cart, open sign-up). Never called on the server, never routed, never in MCP or OpenAPI. The host registers their handler (section 8).

**Result types** (`CapabilityResult`):

| `resultType` | Meaning |
|--------------|---------|
| `complete` + `structuredContent` (+ `actions`) | Done. The widget renders it by type (text, cards, links). `actions` are follow-up buttons, resolved by the server like the welcome's buttons: dropped when the caller may not run them, titled (a text key, else the capability's title), so the widget never shows a raw capability name. A "nothing found" answer is `complete` and offers `contact`, never an error. |
| `complete` + `isError` + `issues` | Business or validation failure. The store reopens the step at `issues[].path`. |
| `input_required` + `inputRequests` | The server needs a choice only it can list (the caller's own orders). The client re-sends the same call with the answers. No lookup endpoint. |
| `task` + `task` | An approval is waiting (`taskId`, `status`, `ttlMs`). `builtins.taskStatus` polls it. |

---

## 3. The `ai` function

One deployed function, `AI_ROUTE.FUNCTION`; one path per endpoint (`dispatch.ts`).

| Path | Method | Does |
|------|--------|------|
| `ai/list` | POST | Issues or resumes the context; returns the capability cards this caller may use now, the welcome, whether typing is open, the settings the store checks with. The store re-reads it on open, after each call and on each user change. `restart` (« New »): a new context the visitor acted in. `resume` (signed-in callers; ignored for a guest): the conversation to continue (the requested context when they acted in it, whatever its idle time, else their latest one they acted in, else the one issued) and its last `AI_LIMITS.CONVERSATION_RESUME_MAX` turns as sent (`turns`: words, answer, `seq`, rating). Never another caller's context. |
| `ai/route` | POST | Maps typed text to a capability or an outcome (`clarify`, `offtopic`, `abuse`, `blocked`, `unavailable`). Never runs the capability. |
| `ai/<capability>` | POST | Runs one capability. Body: `CapabilityCall`. |
| `ai/mcp` | POST | MCP wrapper for agents (`initialize`, `tools/list`, `tools/call`). Only when `createAIFunction` gets `mcp: { authorizationServers, verifyToken }`; else 404. |
| `ai/describe` | GET | MCP-shaped tool catalogue, `?language=`. |
| `ai/openapi.json` | GET | OpenAPI document of the same definitions. |

```typescript
// supabase/functions/ai/index.ts
import { createAIFunction } from '@donotdev/functions/supabase';
import { ai } from '../_shared/ai.ts';

Deno.serve(createAIFunction({ ai }));
```

Secrets: `TYPESAFE_API_KEY` (Jev) for `route` and the built-ins that call Jev. Models: `appConfig.ai.jev.model`, `appConfig.ai.tiers` (`resolveModelForTier`).

**Agents.** `ai/mcp` follows the MCP authorization rules: bearer token on every request, protected-resource metadata, no token passthrough. No audience check: the token is valid when the app's own auth accepts it (Supabase Auth tokens cannot name a resource). The caller is the user (`sub`) with the agent as `act` (the token's `client_id`); an agent has exactly the rights of its user: its `can:` facts are the app's `can()` for that user, no scopes. `tools/list` shows only what the caller may call now.

With Supabase, `mcp: { resource }` is enough: `resource` is the public URL clients call (e.g. `https://shop.example/mcp`, which the app's host rewrites to `<SUPABASE_URL>/functions/v1/ai/mcp`, along with `/mcp/:path*` and `/.well-known/oauth-protected-resource/mcp`). The authorization server defaults to `<SUPABASE_URL>/auth/v1` (Supabase Auth's OAuth 2.1 server: `[auth.oauth_server] enabled`, `authorization_url_path`, `allow_dynamic_registration`), the token check to `auth.getUser` (a revoked grant stops at once). The app hosts the consent page at `authorization_url_path` with `OAuthConsentTemplate` (`@donotdev/templates`, page `auth: true`). Another issuer: pass `authorizationServers` and `verifyToken`.

```typescript
Deno.serve(createAIFunction({ ai, mcp: { resource: 'https://shop.example/mcp' } }));
```

**Idempotency.** A writing capability (`readOnlyHint: false`) called without a key is refused. The key travels in the `Idempotency-Key` header; when the provider cannot send headers (Firebase and GraphQL callable), in the body field `idempotencyKey`; in MCP, in `_meta.idempotencyKey`. The client generates one UUID per [Envoyer] press. Rules and error codes: `shared/idempotency/` and `AI_ERROR`; the same util serves CRUD writes. A repeated press replays the result; a failed one releases the key.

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
| `greeting`, `goodbye`, `thanks`, `joke` | Small-talk replies, no model call | Texts (optional overrides) |
| `faq` | Fixed entries by button, or matched from a typed question; entries carry actions (a guided tour). The app's entries are read live on every call (never stored, never synced); stored ones (editor, site crawl) are added, the live entry wins on one (language, key); an invalid live entry fails the call | `entries` (`(platform) => Promise<FaqEntryInput[]>`, optional), `when` |
| `faqSync` | Writes the site's FAQ crawl (`FAQPage` JSON-LD of the sitemap's pages) into the faq store | Sitemap, its `when` |
| `answer` | RAG: Jev checks the model's reply against the passages; below threshold it offers contact | `retrieve` (permission-filtered), model (`anthropicChatLLM`) |
| `search` | **Not finalized, does not scale:** every source item goes to Jev in one request, no cap (fine for hundreds, not thousands; see `search.ts`). A conversation: Jev scores a source's items, cards from the source, the best group (a brand) as a card of kind `group` before them; no item: `capability.search.empty` and the `empty.actions` buttons | Source, card renderers (`group` too), `empty.actions` (capability names) |
| `orders` | The caller's orders as cards | The lookup, the card |
| `contact` | Hand-over: `mailto` (a browser button) or a form (stored report, then mailed; the routed message is its text) | Channel, recipient |
| `problem` | Report a problem with a purchase: signed-in picks through `input_required`; guests by order number and e-mail, same answer matched or not; the routed message is its text | Purchase lists, guest finder, recipient |
| `bug` | Report something on the site, in the app or in this chat that is broken, ugly or does not work; the routed message is its text, page and app version are filled | Recipient |
| `reportReply` | Mail an answer to a report's author | Recipient, its `when` |
| `rate` | Thumbs up or down on a numbered bot answer | none |
| `history` | The caller's own past conversations | none |
| `taskStatus`, `approve`, `refuse` | Approval tasks | The approvers' `when` |
| `reports`, `approvals`, `conversations`, `conversation`, `stats`, `faqEntries`, `faqEntrySave`, `faqEntryDelete`, `botSettings`, `botSettingsSave`, `botSettingsPublish` | The admin data, read and edited through capabilities only | A required `when` (no framework admin role) |

`contact` (form), `problem`, `bug` and `reportReply` (sender only) mail through `notify: { email, addresses }`: `addresses` is `{ from, to }` or `(platform) => Promise<{ from, to }>` (the app's settings), resolved at each send. A report is stored first: once stored it is filed, and a failed mail is logged with the report id (the server logger) without failing the call. `reportReply` mails first and records the reply only once mailed, so a failed mail fails it.

Typed text reaches a report through its `message` fill: routed to `bug`, `problem` or the `contact` form, the visitor's message is the report's text, and the flow goes straight to the summary, its pencil editing the text in place.

`conversations` lists each conversation's thumbs up and down and takes `rating: 'down'` (the poorly rated ones); `stats` counts them (`ratingsUp`, `ratingsDown`).

Every logged turn keeps what the server sent back, as sent (`message`, without `_meta`: a call's result or error body, a route's result); a capability marked `widget` keeps none. The turn's words (`text`) are the field taking the message or the label, else the pressed button's title the chat sends with the call (`CapabilityCall.label`), so the audit and a rebuilt conversation show what was pressed. A turn with a `message` is an act (a press or a typed text): its context's `acted_at` moves to it; « New » sets it too. A context only opened (the welcome alone, a rating, History) has none and is never continued.

The `ai_*` tables are server-only: nothing reads or writes them but these capabilities.

---

## 5. The headless store and `useChatbot(key)`

Source: `packages/features/ai/src/chatbot/store/` (`store.ts`, `steps.ts`, `transport.ts`, `types.ts`), hook `useChatbot.ts`.

- The store is the SSOT: conversation, messages, status, the current capability and step, the last `list`. Actions: `open`, `close`, `send`, `choose`, `edit`, `cancel`, `restart`, `rate`, `setUser`, `history`, `ratePast`. Non-React hosts use `getState` and `subscribe`.
- **The conversation is the visitor's once they act in it** (a press or a typed message; owner 2026-12-09, 2026-12-10). Until then it is the opening alone, the list's welcome or the launcher's hint it was opened from: every list read replaces the welcome's text and buttons (the visitor's language and audience now), in its place, and re-titles the hint's buttons; nothing of it is stored. From the first act the conversation is stored and kept verbatim: a later language change re-reads the list, never the messages. The window re-reads the list when the language changes while it is open.
- **Where it is stored** (owner 2026-12-10, decision `2026-12-10-chatbot-signed-in-server-copy` S1). A guest's: the browser (`dndev-ai-chatbot-v2`, shared by the browser's tabs). A signed-in visitor's: the server only (the turns' `message`); the browser keeps nothing of it but `userId`. Signed in, a store holding no conversation (a page load, an opening not acted on) reads the list with `resume` and rebuilds the conversation the server continues from its `turns`: the visitor's words as their bubbles, each answer through the live builders (`answersOf`, the same as a live answer), shown as stored (their language) and at once (never typed again), button titles from the current list, the ratings restored; nothing acted: the welcome as above. Idle time never ends it; only « New » does. « New » (`restart`) is a new conversation that is theirs at once: continued on reload and on their other devices, opening alone or not. A sign-in presents the guest's context (`resume`): the server adopts it and it continues when the guest acted in it, else the account's latest conversation does. A sign-out (or another account) drops the account's conversation: a new guest one starts empty. Accepted losses: an open step (a half-answered flow) is not on the server and restarts; the words of a press whose capability takes no `label` are not stored (its answer is).
- The step engine builds steps from the card's input schema and from `input_required` requests, shows a summary before a write, generates the idempotency key per [Envoyer], reopens the failing step on `issues`, and offers contact after too many invalid answers and router misses (after a router miss, in the router's reply itself).
- `edit(field)` reopens a summary line's step; `edit(field, text)` takes its new answer in place, checked like a typed one. Either way the next [Envoyer] takes a new key.
- A completed write closes its send: the flow ends and its result message is marked `followUp` (the UI ends it with « Anything else? »), with the result's follow-up buttons, none otherwise.
- `busy` while a request runs (a call, a route, a rating, the list): every action but `configure`, `setUser`, `close` and `history` is refused. A step answered locally never turns busy. A read-only call runs with no flow: nothing is asked meanwhile.
- What the visitor sees is built in the store, in one place (`view`, owner rule 2026-12-10): every bot turn is one complete `ChatMessage`, the same shape the API and MCP send. Its buttons are titled when it is built (their own title, else their capability's), never afterwards. The open step (MCP's elicitation: the question and its choices), the summary before a write and the buttons on offer are the turn's `live` part (`ChatLiveTurn`: `step`, `summary`, `actions`, `cancel`). A new bot message is held for its typing time (the human pace, `getPaceDelay`, decision 2026-12-02); meanwhile, and while a request runs, `loading` is true and nothing new of the turn shows. Then it shows whole.
- Typed text: a step's answer, the next message of the open conversation capability (until [Annuler]), or routed through `ai/route`. No routing inside a flow.
- The transport reaches `ai/<path>` through the app's `callable` provider (`createCallableTransport`).

`useChatbot(key)` returns one key of `ChatbotAPI` (`core` `chat.ts`), the `useAuth` pattern:

```tsx
import { useChatbot } from '@donotdev/ai';

const messages = useChatbot('messages');
const loading = useChatbot('loading');
const send = useChatbot('send');
```

Keys: `status`, `isAvailable`, `isOpen`, `unread`, `loading`, `messages`, `canType`, `textMax`, `limitReached`, `conversationId`, `ratings`, `history`, `open`, `close`, `toggle`, `send`, `choose`, `edit`, `cancel`, `restart`, `rate`. `useChatbot` is the single entry point: `messages` are complete (draw each whole, its `live` part with it), `loading` is the one loading state (draw the typing dots, and nothing new, while it is true). Everything is read from the store as it is; the hook decides nothing. `ui: 'headless'` runs the bot with no widget: the app renders with these keys.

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

- `cards`: renderers by `content.cards.kind`; the kind `group` draws the group (brand) of a `search` answer before its items, no framework default (a missing renderer throws).
- `browser`: run only on the visitor's press of the button, never on typed text; the panel closes first.
- `steps`: custom step components by named format or field name.
- `widget` (`ChatBotWidgetOptions`): `title`, `teaser` (`text`, `delayMs`, optional `start` pressed on open, optional `actions` shown under the hint), `defaultOpen`, `dictation`, `transcript`. Open from anywhere with `openChat()` (`useOverlayStore`).
- `registerChatbotLauncher`: avatar, label, `preloadAfterMs`. Separate, because the launcher is in the server HTML before the host hook runs.

---

## 7. The widget

Source: `packages/features/ai/src/chatbot/react/` (`ChatWindow.tsx` header explains every behaviour). `ChatBotMount` (rendered by the `@donotdev/ui` layouts) puts the launcher in the server HTML and loads the panel on intent.

- **One layout, the transcript.** The opening is the bot's first message, typed like any other (typing dots, then the bubble), its buttons under it. Opened from the launcher's hint or teaser, the hint (shown at once, with its own buttons: the teaser's `actions`, titles i18n keys, untitled the capability's title) is the opening and there is no welcome; opened otherwise, the welcome. No welcome screen.
- **Buttons** sit under their message until pressed; the press is the visitor's own bubble, its pencil brings the buttons back. The scope buttons are the router's « not understood » replies' own buttons (`clarify`, `offtopic`): an answer and the welcome never get them.
- **One shape, one loading.** The window draws `messages`, each whole as the store built it, and the typing dots while `loading`. No other gate: a turn (welcome, answer, step, summary, error) shows complete or not at all, and never blinks.
- **Steps.** A step is the bot's question, answers as replies or a typed answer; [Passer] on an optional field, [Annuler] always. A host step component (`steps`) is drawn with the step's message.
- **Summary.** Before a write: each answer as the visitor's bubble with a pencil, then [Envoyer] and [Annuler]. A text or number answer's pencil edits it in place (WhatsApp, Discord): the bubble stays, its text becomes editable inside it, with ✓ and ✕ as small as the pencil; ✓ or Enter saves (Shift+Enter a new line; on a touch screen Enter is a new line), ✕ or Escape cancels; the saved text is checked like a typed answer. A choice's pencil reopens its step.
- **Closed send.** Once a write completed, its [Envoyer], pencils and step buttons are gone; the result's bubble ends with « Anything else? », the follow-up buttons under it.
- **One message, one bubble.** A message's own text and its content's text share one bubble.
- **Loading.** Every control is off (replies, pencils, thumbs, send, History, the header's actions but close); the typing field stays enabled and keeps its focus, so a phone keeps its keyboard, and its text waits; only sending waits. The mic is as ever: shown, and pressable, while the field is empty.
- **Ratings.** Every bot message the server numbered (every answer: the welcome excepted) has a thumbs up / down pair, changeable, through `rate`.
- **History.** When the caller's `list` holds `history`, a header button lists past conversations read-only; their ratings stay changeable.
- **Typing-limit notice.** When the session cap closes typing (`limitReached`), the widget says so under the bar; the field takes at most `textMax` characters (an open report step's 4,000, else 300), grows to five lines then scrolls, and shows its counter near the limit.
- The typing bar is always there; disabled with a short placeholder when typing is not open.
- The panel opens at its final look, in place of the launcher's placeholder frame: no enter animation. The placeholder shows the bot's typing dots where the window draws them, and the typing bar's height: on opening there is the panel with the typing dots, then the final message, nothing in between.
- Phone: a full-screen modal. Tablet and wider: docked beside the page.

---

## 8. Admin screens and templates

An admin screen is generated from a capability's schemas, the same ones MCP and OpenAPI publish: `outputSchema` becomes the list or detail, `inputSchema` the form. No admin screen reads a table.

- `CapabilityScreens` (provider: one `ai/list` with output schemas) and `CapabilityScreen` (`packages/ui/src/ai/`): a read capability is a paged list or a detail; a write capability a form submitted with one idempotency key per press. A capability the caller may not use (absent from `list`) renders nothing. Field and option titles are the capabilities' texts.
- `capabilitySchema.ts` maps JSON Schema onto the framework's field types.
- Templates (`@donotdev/templates`, `packages/templates/src/chatbot/README.md`): `ChatbotAdminTemplate` (one tab per admin capability: reports, approvals, conversations, stats, faq entries) and `ChatbotEditorTemplate` (bot settings: draft, publish).
- An app's own capability gets the same screen: `<CapabilityScreens><CapabilityScreen name="orders" /></CapabilityScreens>`.

---

## 9. Provider adapters

The core is provider-free. **Supabase is the only adapter today**: `createAIFunction` and the Postgres stores (`supabase/ai/`). The adapter authenticates (guests included) and rate-limits each path its own way, builds the stores and the Jev client, and writes the status and body. A new provider brings its own function factory and `AIStores` (`capabilities/stores.ts`).

---

## 10. Add the chatbot to an app

1. **Config** (`src/config/app.ts`): `ai: { chatbot: { bot: 'shop' }, jev: { model }, tiers }`. `ui`: `'widget'` (default), `'headless'`, `'none'` (admin-only app). Removing the entry removes the bot: nothing mounted, no chunk loaded.
2. **Definition** (section 1) and **function** (section 3).
3. **Host registration** (section 6), only if the app has browser capabilities, cards, steps or a hand-over address.
4. **Tables.** None to declare: with `ai.chatbot` set and `@donotdev/ai` installed, the generators include `@donotdev/ai/entities` (`AI_STORAGE`), server-only. The generated SQL needs the framework's rate-limit and idempotency migrations. Dropping tables after removing the entry is an explicit owner step.
5. **Admin pages**: a page file rendering `ChatbotAdminTemplate` and `ChatbotEditorTemplate`, behind the app's admin guard (the server's `when` is the real gate).
6. **Texts**: override the framework's `capability.*` texts in `messages` or in the editor; widget strings are in the `ai` namespace.

The bot is shown when its `list` answers. If the `ai` function is missing or fails, `useChatbot('status')` is `error` and nothing renders.
