# Decision-Tree Chatbot

> **API details:** `lookup_symbol("createChatEngine")` / `lookup_symbol("useChatbot")` via MCP for signatures and JSDoc.

A chatbot is a **tree as data** (JSON) run by a **headless engine**. The tree says what to show, which buttons to offer, what to ask, which app action to run and which resolver to call. The engine runs it, keeps the transcript and emits one **turn record** per step for storage. A web widget (and later a voice channel) only renders the engine's outputs.

**Requirements (owner, 2026-11-30; design: `docs/architecture/AI_SYSTEM.md`, "Decision-Tree Chatbot and Jev"):**

1. Any donotdev app adds or removes the bot by configuration: one entry, `appConfig.ai.chatbot` (section 11).
2. The admin edits the tree in one shared format (fixed text, app data, Jev routing); each conversation and its cost is logged and readable by admins and above.
3. Visitors receive nothing their role / tier does not warrant: the tree is cut per role x subscription tier at publish, and row-level security serves each visitor only their cut.
4. Like every optional package: one SSOT component (`<ChatBot />`, mounted by the framework) and one SSOT hook (`useChatbot(key)`, headless), gracefully degraded (`useChatbotSafe`, `DEGRADED_CHATBOT_API`).

**The bot owns everything except the host contract:** its document (tree, texts, versions), its storage (three framework entities, CRUD only), its admin (editor, conversations, statistics) and its window are the framework's. The app declares its contract in the config and implements it in one registered hook (section 10). To add a bot to an app: section 11.

- SSOT hook, store, host and launcher registration, and the framework mount: `@donotdev/ai` (`useChatbot`, `registerChatbotHost`, `registerChatbotLauncher`, `ChatBotMount`; light: the launcher, no engine, no panel).
- Engine and the bot's pure parts (contract checks, role x tier cut, turn queue, router, analytics): `@donotdev/ai/chatbot` (no React, no AI SDK, no storage).
- Bot and window: `@donotdev/ai/chatbot/react` (`ChatBot`, mounted by the framework; `ChatWidget` for a code-defined tenant).
- Visual editor (admin, React Flow): `@donotdev/ai/chatbot/editor`.
- Conversations, statistics, the admin's CRUD storage calls: `@donotdev/ai/chatbot/admin`.
- Admin page templates: `@donotdev/templates` (`ChatbotEditorTemplate`; `ChatbotAdminTemplate`: conversations and statistics, one page in two tabs).
- Storage entities: `@donotdev/ai/entities` (server-safe, no SQL; the generators add them when the config has `ai.chatbot`).
- Types (tree, nodes, outputs, turn records, documents, contract, releases, `ChatbotAPI`, `AIChatbotConfig`): `@donotdev/core`.

---

## 1. Answer levels

Every node and every turn record carries a level. Cheapest first; the ladder decides what a conversation costs.

| Level | Meaning | Tokens |
|-------|---------|--------|
| `L0` scripted | Fixed i18n text or an app action | 0 |
| `L1` cached | Known question mapped to a prepared answer | 0 |
| `L2` lookup | Typed data from the app or the database, no model | 0 |
| `L3` model | Model call (judgement model or LLM) on structured context | yes |

`message`, `menu`, `action`, `ask` default to `L0`. A `resolve` node must declare `L1`-`L3`. A resolver may override the level of one turn (a cache hit answers at `L1`). Aggregate turn records by level to see what the bot costs and to promote frequent `L3` questions to `L1`.

---

## 2. Write a tree

```typescript
import type { ChatTenant } from '@donotdev/core';

export const shopTenant: ChatTenant = {
  id: 'shop',
  namespace: 'chatbot', // every ChatText.key resolves here; 'faq:shipping.answer' quotes another namespace (load it first)
  tree: {
    version: 1,
    roots: [
      { when: { fact: 'signedIn', op: 'truthy' }, node: 'welcomeBack' },
      { node: 'welcome' },
    ],
    nodes: {
      welcome: { kind: 'message', text: { key: 'welcome' }, next: 'menu' },
      welcomeBack: { kind: 'message', text: { key: 'welcomeBack' }, next: 'menu' },
      menu: {
        kind: 'menu',
        text: { key: 'menu.title' },
        choices: [
          { id: 'orders', label: { key: 'menu.orders' }, when: { fact: 'orderCount', op: 'gt', value: 0 }, next: 'orders' },
          { id: 'find', label: { key: 'menu.find' }, intent: { key: 'menu.find.intent' }, next: 'findAsk' },
          { id: 'cart', label: { key: 'menu.cart' }, next: 'openCart' },
        ],
      },
      orders: { kind: 'resolve', resolver: 'orderStatus', level: 'L2', pending: { key: 'pending' }, next: 'menu', onError: 'oops' },
      findAsk: {
        kind: 'ask',
        text: { key: 'find.intro' },
        fields: [
          { id: 'concern', kind: 'single', label: { key: 'find.concern' }, required: true,
            options: [{ value: 'dry', label: { key: 'find.dry' } }, { value: 'oily', label: { key: 'find.oily' } }] },
          { id: 'note', kind: 'text', label: { key: 'find.note' }, maxLength: 200 },
        ],
        submit: { key: 'find.submit' },
        next: 'find',
      },
      find: { kind: 'resolve', resolver: 'recommend', level: 'L3', pending: { key: 'pending' }, next: 'menu', onError: 'oops' },
      openCart: { kind: 'action', action: 'openCart', next: 'menu' },
      oops: { kind: 'message', text: { key: 'error' }, next: 'menu' },
      shippingInfo: { kind: 'message', text: { key: 'shipping' }, next: 'menu' },
      sorry: { kind: 'message', text: { key: 'fallback' }, next: 'menu' },
    },
    intents: [{ id: 'shipping', intent: { key: 'intent.shipping' }, next: 'shippingInfo' }],
    freeText: { when: { fact: 'signedIn', op: 'truthy' }, maxLength: 300, fallback: 'sorry' },
  },
};
```

### Nodes

| Kind | Does | Continues |
|------|------|-----------|
| `message` | Says one or more `ChatText` lines; `awaitsTyping: true` when it invites the visitor to type (no CSAT yet) | `next`, else waits (or ends) |
| `menu` | Says optional text, shows visible choices | waits for `choose()` |
| `action` | Says optional text, runs the `actions[action]` handler | `next`, else waits (or ends) |
| `ask` | Shows a form (`single`, `multi`, `text`, `image` fields) | waits for `submit()`, then `next` |
| `prompt` | Asks one question answered in the visitor's own words: no form, the chat's typing field is the input (`placeholder`, `maxLength`), open while it waits even where `freeText` forbids typing and with no router | the next `type(text)` is stored as `answers[nodeId][answer]` (never routed), then `next` |
| `resolve` | Shows typing dots (`pending` is their hidden label for screen readers), awaits `resolvers[resolver]` | `result.next ?? next`; on throw `onError` |

Ask fields: `single` / `multi` (option chips), `text` (`maxLength` required; `format: 'email'` accepts an e-mail address only, for lead capture and follow-up), `image` (`accept` MIME types and `maxBytes` required; the renderer uploads the picture through the app and the answer is the reference the app returned, at most `CHAT_IMAGE_REF_MAX` characters; the resolver reads the picture from it).

Text is always `{ key, params?, when? }`: an i18n key in the tenant's namespace. No hardcoded strings. Add the keys to the app's locale files.

- `params`: fixed values of that text (JSON). Live values the tree cannot hold (a formatted minimum order, an amount, carriers or countries translated per visitor language) come from the widget's `params` prop; a text is translated with `{ ...params, ...text.params }` (the tree's own params win).
- `when`: a node line shows only when the condition holds on the current facts (same conditions as buttons, `visited:` facts included). Applies to node lines (`text` of `message`, `menu`, `action`, `ask`, `prompt`); the engine leaves a false line out of the outputs (and of the turn record) when the node runs, and the output carries no condition. One node, several variants of its copy, stable node ids. Ignored on labels, placeholders and other texts.

```typescript
text: [
  { key: 'cart.intro' },
  { key: 'cart.minimum', when: { fact: 'cartTotal', op: 'lt', value: 30 } },   // {{minimum}}: live value
]
```

### Roots, intents, free text

- `roots`: ordered, the first whose `when` holds starts the conversation. Put a root without `when` last.
- `intents`: global destinations typed text can reach from any node.
- `freeText`: absent means buttons only. When present: `when` says who may type (every visitor, or signed-in visitors only), `maxLength` is a hard cap per message, `maxMessages` (optional) caps typed messages per conversation (cost and abuse guard when anonymous visitors may type; then `state.typingLimitReached` and the widget says so, buttons keep working, a restart resets it), `fallback` is the node run when the router finds no target.

### No loops: `visited:` facts

The engine adds `visited:<nodeId>: true` to the facts guards see once that node ran in the conversation (`CHAT_VISITED_FACT_PREFIX`; cleared on restart; resolvers, actions and the router do not receive them). Never send the visitor back to the same menu: a follow-up menu offers only what is left (`when: { fact: 'visited:about', op: 'falsy' }`) plus an exit choice, and a branch that answered the question moves forward instead of looping to "Back".

### Dead ends

A `message`/`action` without `next` ends the run: status `waiting` when typing is allowed, else `ended`. A menu with no visible choice behaves the same. An action that opens another surface (a sheet, the cart) usually ends the run: the visitor is elsewhere now.

---

## 3. Facts and conditions

Facts are a flat object the app supplies and updates (`engine.setFacts(...)`): `isPro`, `orderCount`, `cartCount`, `page`. The engine adds `channel` (`'web'` or `'voice'`). A published bot adds the session facts (`CHATBOT_SESSION_FACTS`): `role` (`USER_ROLES`), `tier` (`SUBSCRIPTION_TIERS`) and `signedIn`, from `@donotdev/auth` (without it, or signed out: `guest`, `free`, `false`); a contract may not declare them. Conditions on `role`, `tier` and `signedIn` are resolved at publish (each release is one role x tier, `signedIn` derived from the role: `guest` = signed out, every other role = signed in; the database enforces them); every other fact is evaluated in the browser (section 10, "Security").

Conditions are data: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `truthy`, `falsy`, combined with `all`, `any`, `not`. A missing fact is `null`; numeric operators are false unless the fact is a number.

```typescript
{ all: [{ fact: 'isPro', op: 'truthy' }, { fact: 'channel', op: 'eq', value: 'web' }] }
```

Guards are evaluated when a node runs (choice visibility, roots) and when `canType` is computed. A menu already on screen does not change when facts change.

---

## 4. Engine

```typescript
import { createChatEngine } from '@donotdev/ai/chatbot';

const engine = createChatEngine({
  tenant: shopTenant,
  facts: { signedIn: true, orderCount: 3 },
  channel: 'web',
  resolvers: { orderStatus, recommend },
  actions: { openCart: () => openCartSheet() },
  router, // optional: required for typed text
  onTurn: (turn) => saveTurn(turn), // storage, metrics; return a promise to mark the visitor's message saved
  csat: true, // offer the end rating (the widget turns it on)
  handoffActions: ['contactSupport'], // the end rating is posted before these run
});

await engine.start();
await engine.choose('orders');
await engine.submit({ concern: 'dry' });
await engine.type('where is my parcel?');
await engine.restart();
```

| Method | Valid when | Throws |
|--------|-----------|--------|
| `start(at?)` | `idle` | no matching root, loop, missing handler. `at` starts on that node instead of the roots (an entry the visitor already chose, e.g. a teaser's topic); an `at` the tree does not have takes the recovery exit (below) |
| `choose(id)` | waiting on a menu, choice visible | unknown or hidden choice |
| `submit(answers)` | waiting on an ask | missing required field, option not offered, text over `maxLength`, unknown field |
| `type(text)` | `state.canType` | not allowed, text over `freeText.maxLength`; empty text is a no-op |
| `rateConversation(score, comment?)` | after `start()`, any status; the score once | before start, score outside `CHAT_CSAT_SCORES` (1-3), a second score, a comment when none is asked (`csatStage` not `comment`) or with another score, comment longer than `CHAT_CSAT_COMMENT_MAX_LENGTH` (500, after trimming) |
| `skipCsatComment()` | `csatStage` `comment` | no comment asked |
| `snapshot()` | any time | never; `null` unless `waiting` or `ended` |
| `restore(snapshot)` | `idle` | another tenant, a changed tree (fingerprint), unknown current node, other snapshot version |
| `restart()` | any time | aborts running resolver/router, new `conversationId`, clears transcript and answers |
| `setFacts(facts)` | any time | replaces facts, recomputes `canType`. A menu already shown keeps its replies: `choose` and typed-text routing check the replies the visitor saw, not their `when` against the new facts (a product added from a result card must not break "Un autre profil", owner 2026-12-01) |

Inputs while status is `running` throw (except `rate`). `getState()` returns the same object until something changes and `subscribe()` follows the `useSyncExternalStore` contract, so any UI can bind to it.

State: `status` (`idle` / `running` / `waiting` / `ended`), `messages`, `currentNodeId`, `answers` (by ask node id), `canType`, `typingLimitReached`, `atEnd` (ended, or waiting after a message/action without `next`, except a message with `awaitsTyping: true` that invites the visitor to type: the end rating is offered then), `csat` (the conversation score 1-3 or `null`), `csatComment` (its comment or `null`), `csatStage` (`none`, `offered`, `comment`, `done`), `conversationId`.

A visitor message carries `saved: true` once the turn recording it is saved: `onTurn` returned a promise that resolved, or returned nothing (saved at once). A rejected promise leaves it unsaved (the sink reports the failure). Renderers show it as ticks (`saved`, then answered once a bot message follows).

### End rating (CSAT)

With `csat: true`, the engine posts the end rating itself, once per conversation: a bot message `followUp: { kind: 'csat' }` with the text `ai:chatbot.csat.question` when the conversation reaches a real end (`atEnd` on text; a branch ending on a plain action, e.g. opening a login sheet, ends without the rating), and before an action of `handoffActions` runs (a hand-over leaves the chat: the visitor finds the rating on return). Its answers are the three scores `CHAT_CSAT_SCORES` (1 😞, 2 😐, 3 😊; the web widget shows them as reply buttons). `rateConversation(score)` posts the visitor's pick (`ai:chatbot.csat.scores.<n>`) and emits a CSAT turn; then a poor score (up to `CHAT_CSAT_POOR_MAX`, 2) posts `followUp: { kind: 'csatComment' }` (`ai:chatbot.csat.commentQuestion`, "what went wrong?") and the stage is `comment`: `rateConversation(score, comment)` posts the comment as the visitor's message and emits a second CSAT turn with it, or `skipCsatComment()`; a good score (3) goes straight to the thanks. The thanks is `followUp: { kind: 'thanks' }`: `ai:chatbot.csat.commentThanks` ("Thanks for your feedback.") after a comment, `ai:chatbot.csat.thanks` ("Thanks!") after a score alone (a good score, or a skipped comment); nothing stays pinned. Follow-up messages emit no turn; texts are quoted `ai:` keys, so every channel translates them like tree texts. A headless UI may pass the score and the comment in one call.

### Snapshot and restore

`engine.snapshot()` returns the settled conversation as JSON (`ChatEngineSnapshot`, version 2: conversation id, last `seq`, messages, current node, answers, visited nodes, typed count, CSAT score, comment and stage, tenant id, tree fingerprint; a version 1 snapshot is refused and the widget starts a new conversation); `null` while `idle` or `running`. `engine.restore(snapshot)` on an `idle` engine resumes it: no node runs, no turn is emitted, later turns continue the numbering. Any change to the tree changes its fingerprint and voids older snapshots (restore throws). The widget's `persist` prop uses this with `sessionStorage`.

Failures are loud: a missing resolver, a missing action handler or a loop (more than `maxSteps`, default 50, nodes in one run) throws and ends the conversation.

**A missing node never crashes the chat.** A jump to a node the tree does not have (a start node the app or a teaser passes, a step renamed or deleted in the editor, a part the audience's cut removed; from a `next`, a menu choice, the router's target, `freeText.fallback` or a lookup's `next`) is reported once per node through `handleError` (bot, missing node id, where the jump came from), then the conversation takes a clean exit: (a) the tree's typed-text fallback node (`freeText.fallback`) when it exists and is not the missing one, once per run; (b) else, with a hand-over to a person (engine config `contactAction: { action, label }`; the published bot passes its contract's first `handoff` action, titled `ai:chatbot.recovery.contact`, "Contact us"), a short bot message (`ai:chatbot.recovery.text`, "I can't go further here.") with one reply button that runs that action; (c) else that message alone, then the end (restart stays available). A fallback whose own chain jumps to a missing node goes straight to (b) / (c): no loop. These steps are the engine's own (`CHAT_RECOVERY_NODES`: `@recovery`, `@recovery:contact`, `@recovery:end`; their turns carry those node ids). To keep app-referenced ids from disappearing, declare them in the contract (`nodes`, section 10): publishing is blocked while the tree lacks one (`missingNode`).

### Resolvers

A resolver is the only place that touches the database or a model. It returns outputs, optionally the next node, a cost and a level override.

```typescript
import type { ChatResolver } from '@donotdev/ai/chatbot';

const orderStatus: ChatResolver = async ({ facts, signal }) => {
  const orders = await fetchOrders({ signal });
  return { outputs: [{ type: 'cards', kind: 'order', items: orders }] };
};

const recommend: ChatResolver = async ({ answers, signal }) => {
  const { text, cost } = await askModel(answers['findAsk'], signal);
  return { outputs: [{ type: 'text', text: { key: 'find.result', params: { text } } }], cost };
};
```

Pass `signal` to every fetch and model call: `restart()` aborts it and the result is ignored. If a resolver throws, the engine runs the node's `onError` (the tree owns its error copy). The failed attempt is recorded as a turn with no outputs and no cost.

### Actions

`actions[name]` is `(payload, ctx) => void | Promise<void>`: open a sheet, open the cart, navigate. The action is also emitted as an `{ type: 'action' }` output so a voice channel can announce it.

### Router (typed text)

`router({ text, candidates, facts, ... })` returns `{ target, cost? }` where `target` is a candidate id or `null`. Candidates are the visible choices of the current menu (`choice:<menuNodeId>:<choiceId>`, intent text = `choice.intent ?? choice.label`) plus the global intents whose `when` holds (`intent:<id>`). `null` or an unknown id runs `freeText.fallback`. The router can be keywords, embeddings or a small model; its cost is recorded on the user turn.

---

## 5. Turn records

`onTurn` fires once per user step and once per bot node, in order, with a 1-based `seq` per conversation.

```typescript
{
  conversationId, tenantId, treeVersion?, seq, at, channel, actor: 'bot' | 'user',
  nodeId, level: 'L0' | 'L1' | 'L2' | 'L3',
  input?: { choiceId?, text?, answers?, csat?: { score, comment? } },   // user turns
  outputs?: ChatOutput[],                   // what was shown
  cost?: { provider, model, inputTokens, outputTokens, usd },
  ended?: true,                             // bot turns: the node ends the conversation (message/action without `next`)
}
```

`treeVersion` is the published tree version that produced the turn (`ChatTenant.treeVersion`, set by `chatTenantFromDocument` from `document.version`, section 10); absent for a code-defined tenant.

Levels: bot turns carry `node.level ?? 'L0'` (or the resolver's override). Choice and submit turns are `L0`; a typed-text turn is `L3` when the router reported a cost, else `L0`.

A CSAT turn (`engine.rateConversation`) is a user turn on the current node, `L0`, `input.csat = { score, comment? }` (score 1-3), its output the visitor's pick or comment; the latest one of a conversation wins (a poor score gives two: the score, then the score with its comment). `comment` is the visitor's free text after a poor score, trimmed, 1 to `CHAT_CSAT_COMMENT_MAX_LENGTH` (500) characters. The comment is stored as sent (admin screens render it as text). Stored turns are parsed shape-only, except `input.csat.score`, which must be 1-3 (`parseChatStoredTurn` throws on another value: rows of the former 1-5 scale must be deleted).

A turn as stored (`ChatTurnRow`, one `chatbot_turns` row) adds what the bot knows: `page`, `language`, the release's `role` and `tier`, and the turn context `entry` (`launcher`, `teaser`, or `link` for anything else such as `openChat()`) and `device` (`phone` in the compact layout, else `desktop`; `ChatWidgetProps.onTurn(turn, context)`). The key of a turn is (`conversationId`, `seq`), a database unique index: a retried batch's duplicate is refused (`already-exists`) and the turn queue counts it as saved.

### Conversations (computed from the turns)

There is no conversation table: `chatConversationsFromTurns(turns)` (pure, `@donotdev/ai/chatbot`) computes one `ChatStoredConversation` per conversation from its turns when the admin reads them: `conversationId`, `tenantId`, `treeVersion` (latest), `audience` (`role/tier`), `language`, `channel`, `entry`, `firstPage`, `device`, `startedAt`, `lastAt`, `turnCount`, `typedCount`, `outcome` (+ `outcomeAction`), `csatScore`, `csatComment`, `costUsd`, and the login (`userId`). **Outcome rule (the only one):** an action output ran: `action`, `outcomeAction` = the latest action that ran; else a bot turn with `ended` exists or a CSAT score was given: `answered`; else `abandoned`. A hand-off is an `action` whose name is a contract action flagged `handoff: true`. `csatScore` / `csatComment` are the latest rating's. A conversation that started before the period read counts from the turns of the period.

### Operator analytics

`summarizeChatTurns(turns, { fallbackNodeId, handoffActions, unmatchedLimit })` (pure, `@donotdev/ai/chatbot`) turns stored records of any number of conversations into a dashboard summary: conversations, turns, bot turns per level, model calls and cost, most visited nodes, typed messages and the ones that reached `fallbackNodeId` (newest first: what the tree does not cover yet), actions run, conversations handed to a human (`handoffActions`), CSAT (rated conversations, mean score, count per score). Outcomes, CSAT comments and the audience / device / entry / version breakdowns come from the conversations (`chatConversationsFromTurns`): `summarizeChatConversations(conversations, { handoffActions, commentLimit })` (pure): `conversations`, `answered`, `handoff`, `action`, `abandoned`, `csat { count, average, scores, poor, comments }` (1-3 scale: count per score, conversations rated poor (up to `CHAT_CSAT_POOR_MAX`), the latest rating's comment of each conversation with `poor`, poor ratings first then newest first, default 50), `costUsd`, and `by.audience` / `by.device` / `by.entry` / `by.version` (outcome counts per value, largest first).

```typescript
const summary = summarizeChatTurns(rows, { fallbackNodeId: tree.freeText?.fallback, handoffActions: ['contactSupport'] });
```

`summarizeChatStepsByVersion(turns, options)` gives the per-step counts and ratings of each published version apart (newest first): an edited step is never mixed with its former text. A published bot stores its turns itself (`chatbot_turns`, section 11) and its admin statistics read them (`ChatStats`); a code-defined tenant stores them where its `onTurn` sends them. Because the record keeps the level, node and cost, "how many `L3` answers did this question cost" is a query, not a guess.

---

## 6. Tenant overlay

One shared base tree, per-client changes on top:

```typescript
import { mergeTenant } from '@donotdev/ai/chatbot';

const clientTenant = mergeTenant(baseTenant, {
  id: 'client-a',
  namespace: 'chatbotClientA',
  nodes: { welcome: { kind: 'message', text: { key: 'welcome' }, next: 'menu' }, cart: null },
  freeText: null, // buttons only for this client
});
```

Nodes replace same-id base nodes (`null` removes), `roots`/`intents` replace when given, `freeText: null` removes the policy, `config` is shallow-merged, `namespace` overrides, `id` is the overlay's. A tenant store later loads base and overlay by id; the tree stays plain data.

---

## 7. Validate

Trees are JSON and may come from a store. Validate before use:

```typescript
import { validateTree } from '@donotdev/ai/chatbot';

const errors = validateTree(tenant.tree, {
  lookups: Object.keys(resolvers).map((name) => ({ name })),
  actions: Object.keys(actions).map((name) => ({ name })),
});
if (errors.length) throw new Error(errors.join('\n'));
```

The second argument is any part of the host contract (`ChatTreeContractCheck` = `Partial<ChatHostContract>`, section 10); each part given is checked. Checks: version, roots, every node reference, menus with more than `CHAT_LIST_ROWS_MAX` (10) buttons (`menuRows`, WhatsApp's list limit), duplicate choice and field ids, action and lookup (resolver) names, facts read by conditions (`undeclaredFact`; `channel` and `visited:<node>` are the engine's, `role`, `tier` and `signedIn` the session's), `L0` resolve nodes, text fields and free text without a positive `maxLength`, malformed conditions on buttons and node lines (`invalidCondition`, `isValidCondition`: known operator, a fact name, a value of the operator's type).

`validateTreeIssues(tree, contract)` returns the same problems as `{ code, params, message, nodeId?, audience? }`: `nodeId` ties a problem to its node (absent for version, roots, intents, free text), `audience` (`role/tier`) to an audience's cut tree, `code` + `params` let a UI translate it (`ChatTreeIssueCode`; the editor uses `ai:chatbotEditor.issue.<code>`, prefixed by `chatbotEditor.issueAudience` for a cut). `validateChatTreeDocument(document, contract = document.contract)` adds, for a document (section 10), every tree text without a non-empty text in a language of the document (`missingText`), every `{{placeholder}}` of a tree text that is neither a contract live value nor one of that text's own `params` (`unknownPlaceholder`, when `contract.params` is given), every message key no step uses and no lookup declares (`unreferencedText`, when `contract.lookups` is given; `findUnreferencedChatTexts`), every button title (menu choice label) longer than `CHAT_BUTTON_TITLE_MAX` (40: two lines in a reply button) characters in a language (`buttonTitle`, WhatsApp's reply-button limit: shorten the text), every node id the app's code jumps to (`contract.nodes`) that the full tree lacks (`missingNode`, publish-blocking; never checked on an audience's cut, which may drop it) and, with a full contract, the contract's own problems and each audience cut's (`validateChatAudiences`). Quoted `ns:key` texts are not checked.

---

## 8. Voice-ready outputs

Outputs are channel-neutral: `text`, `userText`, `choices`, `form`, `cards`, `action`, `pending`, `error`. Web renders bubbles, buttons and cards. Voice speaks `text`, reads the `choices`, and announces `action`. Keep tree text short and speakable, and put app-specific rendering in `cards.kind`. The `channel` fact lets a root or a choice differ per channel.

---

## 9. Widget

`ChatWidget` (`@donotdev/ai/chatbot/react`) is the web renderer of the engine for one tenant (no AI SDK): the published bot (`ChatBot`, mounted by the framework from the config, section 11) renders it with the registered host's `widget` options; a code-defined tenant mounts it directly. Either way its engine is attached to the bot's store, so `useChatbot(key)` reads it (one bot per app). Mounted directly, the page bundle carries the launcher, the engine and the teaser; the panel (`ChatWindow`) loads on the first open (`React.lazy`, prefetched when the visitor points at or focuses the launcher). `launcher={false}` (what the framework's `ChatBot` passes): no launcher is rendered, the widget hands its busy state and teaser to the launcher mounted elsewhere (the bot's store: `busy`, `teaser`) and renders the panel only. A launcher avatar (a bottom-end `Floating`: its offsets, and the page keeps keyboard focus clear of it, WCAG 2.4.12 / C43) opens a chat panel; the first open starts the conversation. A small speech bubble with three dots sits on the launcher's bottom-start corner (decorative; `--accent`, its dots `--accent-foreground`), so an avatar launcher still reads as a chat. The window is WhatsApp's (owner, 2026-11-30): header = avatar, title on one line (ellipsis), a status line under it (`online`, always: while the bot works only the typing dots in the conversation show), then two small icon buttons with no gap ("Download the conversation", "Close", 36px targets: about 72px together); no AI notice besides the title. The transcript sits on a plain wallpaper (`--chat-wallpaper`); header and typing bar share the panel's surface (`--popover`), no divider. The teaser wraps long labels (Button `wrap`). Phone (below the framework's tablet breakpoint, `BREAKPOINT_THRESHOLDS.tablet`, 768px): a full-screen modal dialog (page behind hidden from assistive technology, scroll-locked and unreachable, focus kept inside, Escape closes, focus back to the launcher; safe-area insets respected). Wider: a 24rem (`--panel-width-lg`) non-modal dialog docked flush to the viewport's end and bottom edges, against the scrollbar (no gap: a strip of page left visible beside or under it reads as part of the chat; only the top-start corner is rounded) in the launcher's corner (the launcher hides while it is open; the page stays usable), closed when the visitor clicks or tabs back into the page (light dismiss: an open panel never hides a focused page element, WCAG 2.4.12; the conversation is kept). Both are Radix Dialog, the primitive of every framework sheet and dialog, never a native `<dialog>`.

**Shell.** What the window takes from its host page is behind one interface, `ChatShell` (owner decision P3: a standalone embed later only swaps it): the open state (`useOpen`, `setOpen`), the launcher's dock (`Dock`) and the i18n instance (`useTranslation`). `donotdevChatShell` is the default (no provider needed): the overlay store, a bottom-end `Floating`, the app's `useTranslation`. `ChatShellProvider` gives another shell to the chat below it.

**Open state and layering.** In a donotdev app the open state is the overlay store's `isChatOpen` (`useOverlayStore` from `@donotdev/core`: `openChat()`, `closeChat()`), one chat per app. The chat gives way to everything else, so it never stacks with another overlay: opening a modal, a sheet or the command dialog through the store closes it, navigation closes it (`closeAll`) on a phone, while the docked desktop panel stays open beside the new page (owner 2026-12-01: a result opened from the chat keeps the conversation beside it; the widget tells the store through its shell, `setDocked`, overlay store `isChatDocked` / `setChatDocked`), and every chat action closes it before its handler runs (an action hands the visitor to the app: a sheet, a page, the mail app). The conversation is kept; one tap on the launcher reopens it as it was.

Layout is a messaging app's: the bot's bubbles on the start side, the visitor's on the end side, looks from theme tokens only (corners use the theme's floating radius, the speaker's corner is square); the live menu shows one answer button per row on the visitor's side and disappears once answered (the pick shows as the visitor's bubble); guided questions sit on the visitor's side and stay visible, disabled, after submit. The launcher is page code: in the server HTML and the hydration pass (an in-place bottom-end `Floating`, same output on both: no pop-in, no Suspense). The panel is client-only and portalled to `<body>`: fixed on screen whatever the page's transforms, nothing rendered on the server (no hydration mismatch).

```tsx
import { ChatWidget } from '@donotdev/ai/chatbot/react';

<ChatWidget
  tenant={shopTenant}
  facts={{ signedIn, orderCount }}
  restartOnFacts={['signedIn']}   // restart when these facts change
  persist                         // keep the conversation across page loads (sessionStorage)
  resolvers={{ orderStatus, recommend }}
  actions={{ openCart: () => openCartSheet() }}
  router={router}
  title={{ key: 'title' }}                 // tenant namespace; default ai:chatbot.defaults.title (the only AI notice)
  launcherLabel={{ key: 'launcher' }}
  avatar={({ speaking, open }) => <ShopAvatar animated={speaking} />}
  cards={{ order: OrderCard }}             // one renderer per `cards` kind
  teaser={{ text: { key: 'teaser' }, delayMs: 8000, start: 'advise.ask' }}   // proactive bubble, optional; start = its topic
  uploadImage={(file, { fieldId, conversationId }) => upload(file)}   // needed for image fields
  onError={(error) => report(error)}
/>
```

| Prop | Meaning |
|------|---------|
| engine config (`tenant`, `facts`, `resolvers`, `actions`, `router`, `onTurn`, `handoffActions`, ...) | Same as `createChatEngine`, without `channel` (always `'web'`) and `csat` (the widget prop below). Read once at mount, except `facts`. `onTurn(turn, context)` may return a promise resolved once the turn is saved: the visitor's bubble then shows its tick (the published bot returns its turn queue's) |
| `restartOnFacts` | Fact names whose change (compared by value) restarts a started conversation |
| `params` | Live values of tenant texts by placeholder name (`{ minimum: formatPrice(30), carriers: ['DHL', 'UPS'] }`; a list feeds `{{carriers, list(type: disjunction)}}`). Every tenant text the widget shows (messages, buttons, forms, teaser, header, transcript) is translated with `{ ...params, ...text.params }` (the tree wins). Read on every render: a change updates the texts, never restarts the conversation |
| `persist` | `true`: keep the conversation across page loads in the tab (`sessionStorage` key `dndev-chatbot:<tenantId>`, `CHAT_PERSIST_PREFIX`). A `ChatConversationStore` (`load` / `save` / `remove`, sync or async): the app's storage, e.g. keyed by the signed-in user, so the conversation resumes on another device (`save` runs on every settled change: debounce it in a remote store). Restored on mount, panel closed, when the `restartOnFacts` values match and the tree is unchanged; else discarded (logged) and a new conversation starts on open |
| `title`, `launcherLabel` | `ChatText` in the tenant namespace (`ns:key` quotes another). Defaults: `ai:chatbot.defaults.title` / `.launcher`. The title is the only AI notice (owner W8: no subtitle, no system message, no bubble saying "I am an AI"): name the bot as one. The former `disclosure` prop and `ai:chatbot.defaults.disclosure` are removed |
| `avatar` | `({ speaking, open, placement, t }) => ReactNode` (`t` translates a key, `ns:key` quotes another namespace, also in the server HTML); drawn in the launcher and the header (`placement: 'launcher' \| 'header'`): give each its own DOM ids; `speaking` is true while a node runs. Default: the framework's bot icon |
| `busy` | A new visitor's tree is loading (set by `ChatBot`): launcher disabled with `aria-busy` and animated dots, open panel shows the typing dots and takes no input |
| `headless` | Run the engine and render nothing (the app's UI uses `useChatbot`, and starts the conversation itself). Default false; the published bot sets it from `appConfig.ai.chatbot.ui: 'headless'` |
| `cards` | `Record<kind, ComponentType<{ item, engine }>>`. A `cards` output with no renderer throws |
| `teaser` | `{ text: ChatText, delayMs }`: proactive bubble above the launcher `delayMs` after mount, at most once per browser session per tenant (`sessionStorage` key `dndev-chatbot-teaser:<tenantId>`), never once a conversation exists (started or restored). Click opens the panel; its close button dismisses it. `start` (optional node id): the conversation starts on the topic the bubble offers (`engine.start(start)`) instead of the general welcome, so the visitor never asks twice |
| `defaultOpen` | Open on mount. To open from anywhere (a "Help" button): `useOverlayStore.getState().openChat()`; to react to it: `useOverlay('isChatOpen')` |
| `uploadImage` | `(file, { fieldId, conversationId }) => Promise<reference>`; required when the tree has an `image` field (missing: throws when the form renders). The field checks type and size first, accepts pick, paste and drop, shows a preview |
| `dictation` | The typing bar's round button is a mic while the field is empty; pressed, it listens (stop icon) and the words show live in the field (interim results), then the button is send. On-device recognition only (`SpeechRecognition` with `processLocally`: no audio leaves the device; the language pack downloads on first use). Where the browser has the API; on-device support is checked on the first press (never on open: the check crashed headless Chromium), and a device that cannot gets a short notice and a send button. Default true |
| `transcript` | "Download the conversation" icon button in the header, saving a plain-text transcript (texts, typed messages, form answers with option labels, result counts, rating follow-ups), named after the title and the day (`transcriptFileName`: `assistant-2026-12-01.txt`, never an internal id). Default true |
| `csat` | The end rating (engine `csat`, section 4): once per conversation, a bot message "How was this conversation?" with three reply buttons (😞 😐 😊, stored 1-3) when the conversation reaches a real end (not after a plain action such as opening a login sheet), and before a hand-over action runs (the published bot passes its contract's `handoff` actions), so a visitor back from a hand-over finds it once. After 😞 or 😐 the bot asks what went wrong: the next typed message is the comment (typing opens, 500 characters max, focused on a pointer device) or the Skip reply button; after 😊 it thanks ("Thanks!"; after a comment, "Thanks for your feedback."). The chat stays open; nothing stays pinned. Default true |
| `onError` | Every engine call error (invalid input, loop, missing handler) is logged with `console.error` and passed here |

Behaviour (WhatsApp is the reference):
- **Bubbles.** The bot's on the start side in `--chat-bubble-in` (default a light `--accent` tint, the brand's colour), the visitor's on the end side in `--chat-bubble-out` (default `--card`, neutral), each with a soft `--shadow-sm`. Consecutive messages of one sender are grouped (small gap; the tail, a square top corner and a small nib on the sender's side, only on the group's first bubble). Each bubble has its time inside, bottom end, small and muted; the visitor's have ticks: a clock until the turn is saved (`ChatMessage.saved`), ✓ saved, ✓✓ (brand colour) once a bot message followed. A day pill ("Today", "Yesterday", else the date) above each day's first message. Messages are anchored to the bottom of the log (no void above the typing bar); typing dots (small, muted) show while the bot works and before every new bot message: a bot message never appears instantly, the dots show for its typing time first, 1-3 s by the length of its text (`CHAT_PACE`: 600 ms + 15 ms a character, kept between 1 and 3 s; owner decision 2026-12-02, after Gnewuch et al., ECIS 2018), the time a lookup or an AI answer already took counted, so a slow answer waits no more; while a message waits, its replies, sending and the live announcement wait too; a restored conversation shows at once; only the web window paces, the engine and other channels (MCP, a headless UI) stay instant, and a message that does something (an `action` output: the login sheet, the cart, a hand-over) shows at once with what it opens, with everything before it, never behind the dots (owner 2026-12-02; decided by the message's outputs, no prop, no tree setting) (a lookup's pending line shows them in its bubble; the `pending` text itself is visually hidden, read by screen assistants only). The log opens on the latest message (every open, reopening included), pinned to the bottom: it keeps the latest message in view while content grows (images loading, result cards, a late lookup, the typing field growing, `ResizeObserver`) until the visitor scrolls up (only a scroll up unpins it; reaching the bottom pins it again); scrolled up, a round button scrolls back down and new messages no longer pull the view.
- **Choices.** Live only on the current node while the engine waits. Only the newest question waiting for the visitor has tappable replies: when a newer bot question arrives (a menu after a typed question), the older waiting menu or rating follow-up shows its replies disabled until the newer one is answered. Up to `CHAT_REPLY_BUTTONS_MAX` (3): reply buttons attached under the bot's bubble (stacked, full bubble width, on the visitor's neutral surface `--chat-reply-background` under the bot's tinted text: they are the visitor's answers, owner 2026-12-02; brand-coloured text, hairline separators); a bubble carrying reply buttons takes the full row width, however short its text, so every menu bubble is as wide as the others. More: one "See options" button opening a list sheet inside the panel (focus trapped, Escape closes the list only), one row per choice. Rating follow-ups use the same buttons and list. Cards: stacked under the message at the conversation's full width (owner 2026-12-01: dense results using the width), one per row, at most `CHAT_CARDS_MAX` (10); never a side scroll (owner 2026-11-30: a carousel hides the second and third result). A card renderer should draw a compact row (thumbnail, name, details), not a tall cover card; a linked row passes `clickable={false}` to its `Card` (the link stays, the tile hover goes: no lift in a list of results, owner 2026-12-01).
- **Typing bar.** Always there (WhatsApp: the panel always has its bottom). Typing is open when `canType` and no form is open (the form is the visitor's input), except a form asking for a picture (an attach icon in the pill opens its picker), and while the end rating asks for a comment (every audience, also a tree without `freeText`); otherwise the field and its button are disabled, the placeholder saying why in a few words (`typeClosed`, "Choose an answer above"; `typeEnded`, "Conversation ended", once the conversation ended with nothing left to answer). While the bot works the bar keeps its state, its `maxLength` included (text typed meanwhile waits, sending waits for the bot). A sent message leaves the field at once (the bubble is the feedback); if the send fails, the text comes back. The bar and the header share `--chat-bar`; the pill is `--card` on it. A pill field (fully rounded, no border of its own, one focus ring on the pill, never on a disabled field: if the field closes while focused, the focus moves to the log region, not the panel frame, sized when it appears, no scrollbar until five lines, never resized by hand) and one round brand button outside it, filled in `--accent`: mic (field empty and dictation available), send (text), stop (dictating). Desktop: Enter sends, Shift+Enter adds a line; touch screens (`(pointer: coarse)`): Enter adds a line, the button sends. `maxLength` comes from `tree.freeText` (a prompt's own on a prompt node; 500 for the rating comment); the `count/max` counter shows only from 80 %. Its start edge lines up with the bubbles.
- **No message actions** (owner 2026-12-01, C11b). A bubble has no menu, no chevron, no long-press and no captured right click: its text is plain selectable text, so the browser's copy and the phone's text selection work, and screen readers get every message from the log. There is no per-answer rating (no 👍 / 👎): the end rating is the only one.
- **New conversation.** No restart icon in the header, no restart mid-conversation. Once the conversation is over (`atEnd`, and the end rating answered or not asked), a "New conversation" button (`chatbot.newConversation`) sits under the last message and calls `engine.restart()`.
- Escape closes; focus goes into the panel on every open, reopening included (the input, else the log region, with no ring), and later moves only when it was lost (a picked reply unmounted, the input opened): never to a reply button (a second Enter would pick it; Tab reaches the replies), and never to a field on a touch screen (`(pointer: coarse)`: the keyboard would pop over the replies); focus goes back to the launcher on close. A reply button's keyboard focus ring is drawn inside it, nothing outside (no halo past the bubble's edges). The chat's icon buttons have no tooltip (a hover title on the header's, the scroll-down, attach and send buttons; their name is their `aria-label`).
- **Teaser and launcher.** The teaser is a bubble in an accent tint (`--chat-teaser`, owner 2026-12-01: visitors read it as the assistant, not page content) with a nib toward the launcher and a small close button; the launcher is lifted by `--chat-launcher-shadow`, `--chat-launcher-shadow-hover` and 2px up while the mouse is on it. The transcript is `role="log"` (one `article` per message, visually hidden speaker heading); one polite live region announces a bot message once its node finished. URLs and e-mail addresses in bot text are links (split from the text, no HTML rendered). Bot messages that arrive while the panel is closed show as an unread count on the launcher (also in its accessible name). On phones the full-screen panel follows `window.visualViewport` (top and height), so the typing field stays above the on-screen keyboard. The only animation is the typing dots (the framework's `bounce` keyframes), which `prefers-reduced-motion` stops.

Framework strings (`newConversation`, `busy`, `close`, `you`, `required`, `characterCount`, `newMessage`, `typePlaceholder`, `typeClosed`, `typeEnded`, `send`, `status.online`/`typing` (the dots' label), `today`, `yesterday`, `options`, `scrollDown`, `attach`, `ticks.*`, `dismissTeaser`, `image.*`, `csat.question`/`scores.1-3`/`commentQuestion`/`comment`/`skip`/`thanks`/`commentThanks`, `transcript.*`, `dictation.*`, `unread`, `typingLimit`, `recovery.text`/`contact`) are in the `ai` namespace under `chatbot`. Tenant text (title, tree copy) is yours, in the tenant namespace; the default header and launcher texts are under `chatbot.defaults`.

Theme tokens (`@donotdev/components` `variables.css`, override in the app theme): `--chat-wallpaper` (default: a light neutral of `--background`), `--chat-bar` (header and typing bar; default `--muted`: keep it distinct from `--card`, the typing pill), `--chat-bubble-in` (the assistant's bubbles; default a light tint of `--accent` on `--card`: it speaks in the brand's colour), `--chat-bubble-out` (the visitor's; default `--card`: neutral, we know nothing of the visitor; owner 2026-12-01) `--chat-reply` (reply buttons' text; default `--accent`), `--chat-reply-background` (reply buttons' surface; default `--chat-bubble-out`: the visitor's answers are neutral, owner 2026-12-02), `--chat-teaser` (the teaser bubble; default a light tint of `--accent` on `--card`), `--chat-launcher-shadow` / `--chat-launcher-shadow-hover` (the launcher at rest / under the mouse; default `--shadow-md` / `--shadow-xl`: set them when the theme's shadows are too soft to lift a floating button off the page).

### Recipes

**Quote app texts, don't copy them.** A `ChatText` key may name another namespace (`{ key: 'home:faq.payment.answer' }`): the chat answers with the FAQ's own words, one source. Load that namespace before mounting the widget (`useTranslation(['chatbot', 'home'])`, wait for `ready`). Live values go in `params`; a list (`readonly string[]`) feeds i18next's `list` formatter in the visitor's language (`{{carriers, list(type: disjunction)}}`). Inside a tenant text, i18next nesting quotes another text with a lead-in: `"Customs? $t(home:faq.customs.answer)"`. (app setup, no extra widget code)

- **Business hours / offline mode**: pass a fact (`supportOpen: true|false`, computed by the app) and guard the handoff choices with it (`when: { fact: 'supportOpen', op: 'truthy' }`); offline, offer an `ask` node with a `format: 'email'` field so the team can reply later.
- **Lead capture**: an `ask` node with a `text` field `format: 'email'` (+ an optional message field); the resolver or action stores it.
- **Identity**: the widget never sends a user id of its own. A published bot's turns carry the login the CRUD layer takes from the session (`createdById`), never an id from the payload.
- **CSAT follow-up e-mail**: the turns record `input.csat`; a scheduled job can e-mail visitors who left without rating (app-side).
- **Typing for everyone**: `freeText.when` without a sign-in condition plus `freeText.maxMessages`. The framework router function (`chatbot-route`) needs a session: anonymous sign-ins count; it is rate-limited like every framework handler.

`useChatEngine(config)` (same entry) is the hook behind the widget: one engine per mount, facts synced, the engine attached to the bot's store, `{ engine, state, translate }` returned (`translate(text)`: a tenant text with the live `params`, the widget's single translation path; `translateChatText(t, text, params)` is the pure form). A custom UI of the published bot uses `useChatbot(key)` instead (section 10, "Headless"). `useDictation` (same entry) is the on-device dictation hook, for custom renderers (its `onText` receives the listening session's transcript so far, interim words included, each call replacing the previous one).

---


## 10. Published bots: document, contract, audiences, editor

The tree lives only in the database (no code seed, no locale file): an admin builds and edits it in the visual editor and publishes it, or an agent inserts it once by a data migration (section 11, step 6); visitors run the published version, cut for their role and tier.

### Document

One row per bot and version, plain JSON (`ChatTreeDocument`, `@donotdev/core`):

```typescript
{
  tenantId: 'shop',              // the bot id (appConfig.ai.chatbot.bot)
  namespace: 'chatbot',          // i18n namespace the texts are registered in
  version: 3,                    // publication number; 0 = never published (the editor's empty start)
  tree: ChatTree,
  messages: {                    // language → flat i18n key → text (the whole namespace)
    en: { 'menu.title': 'How can I help?', welcome: 'Hi {{name}}!' },
    fr: { 'menu.title': 'Que puis-je faire ?', welcome: 'Bonjour {{name}} !' },
  },
  contract: ChatHostContract,    // written by the editor from appConfig.ai.chatbot.contract
  config?: { tone: 'warm' },
}
```

Once published, the document is the single source of that namespace: the app ships no locale file for it. Texts quoted from another namespace (`home:faq.answer`) stay there (read-only in the editor). `{{placeholders}}` are filled at runtime from the host's live values: an edit may move them, never drop one. With nothing stored, the editor starts from `createEmptyChatTreeDocument(bot)` (no start point, no node, no text, namespace = bot id); there is no copy of any app's tree in code.

### Host contract and host

The only coupling between the bot and its app. The app **declares** the names its tree may use in the config (data, shared by the visitor app and the admin) and **implements** them in one React hook it registers (code):

```typescript
// appConfig.ai.chatbot.contract (ChatHostContract, @donotdev/core)
contract: {
  facts: [{ name: 'cartCount', type: 'number', label: 'shop:chat.facts.cartCount' }],  // who sees a line, a button, a start point
  params: [{ name: 'minimum', label: 'shop:chat.params.minimum' }],                     // live values: {{minimum}}
  actions: [{ name: 'openCart' }, { name: 'contactSupport', handoff: true }],          // handoff: counted as "handed to a person"
  lookups: [                                                                            // resolve nodes
    { name: 'orders', texts: ['orders.intro'] },                                        // texts its results show
    { name: 'advise', texts: ['advise.resultBrand', 'advise.resultProducts', 'advise.none'] },
  ],
  cards: [{ name: 'order' }, { name: 'product' }],
  nodes: ['orders.start', 'fallback'],                                                  // node ids the app's code jumps to
}
```

- `label`: an i18n key (`ns:key`) the editor translates; absent: the name is shown.
- `lookups[].texts`: the keys (the bot's namespace) of the texts a lookup's results show (`{ type: 'text', text: { key: 'advise.resultBrand' } }`). Plural forms belong to their key: declare `advise.resultProducts`, ship `advise.resultProducts_one` / `_other` / `_few`… A release carries them only where a step running that lookup is reachable (a guest never downloads a pro lookup's copy), and the release's contract lists only the lookups its cut runs (`cutChatContract`: a guest release never names a pro lookup's texts either). Every message key must be used by a step or declared by a lookup: otherwise it ships nowhere and publishing is blocked (`unreferencedText`; the editor's "Remove unused texts" removes them). Host texts (widget title, teaser…) live in the app's own namespace (`shop:chat.title`), never in the bot's.
- `nodes` (optional): the node ids the app's code jumps to (a teaser's `start`, a node opened from a page, the typed-text fallback it relies on). Publishing is blocked while the full tree lacks one (`missingNode`, shown in the editor like every issue), so an admin cannot rename or delete a step the app needs; at runtime a missing node still never crashes the chat (the engine's recovery exit, section 4).
- `validateChatContract(contract)`: unique names per part (`contractDuplicate`), no fact the bot sets itself (`channel`, `role`, `tier`, `signedIn`, `visited:*`: `contractReserved`).
- No `contract`: the tree uses the session facts only (a scripted bot needs no host).

The host hook (`ChatbotHost`, `@donotdev/ai`) returns, on every render: `ready` (false while the facts the conversation starts from are not final: the bot waits), `facts`, `params`, `actions`, `lookups` (engine resolvers), `cards` (renderers), and `widget` (the window's presentation: `title`, `teaser`, `persist`, `restartOnFacts`, `uploadImage`, `dictation`, `transcript`, `csat`, `defaultOpen`; all optional, section 9). `actions` and `lookups` are read once when the engine is created: read changing values through refs. Register it once at module load, before the app renders: `registerChatbotHost(useAppChatHost)`. **The launcher is not the host's**: it is in the server HTML before the host hook (live app state) runs, so its look is registered apart, statically: `registerChatbotLauncher({ avatar, label, preloadAfterMs })` (`ChatbotLauncherOptions`; defaults: the framework's bot icon and `ai:chatbot.defaults.launcher`). `avatar` is a pure component of static data with its idle motion in CSS (it also draws the panel header's small avatar) and `label` the launcher's accessible name; `launcherLabel` and `avatar` are no longer `widget` options. `preloadAfterMs` loads the bot's code that long after the page loaded, without a tap: set it to the teaser's delay (the teaser is the running bot's: it counts from the page load), and for `widget.defaultOpen`. Facts are live app state, so the host is a hook; the bot calls the registered hook on every render.

- Mount check: `findChatHostMismatches(release.contract, implementation)` lists every contract name the host does not implement (`facts: cartCount`); extra host names are allowed (a host may implement a newer contract than the published version). No host registered: the built-in host (`{ ready: true }`): a contract that names app parts fails the check.

### Audiences: each visitor receives only what their role and tier warrant

Audiences are automatic: every role of `USER_ROLES` x every tier of `SUBSCRIPTION_TIERS`, as the app resolves them (`overrideUserRoles` / `overrideSubscriptionTiers` applied; `chatbotAudiences()`). The app declares none and writes no SQL. At publish the editor cuts the tree once per audience (`buildChatReleases(document)`, pure TypeScript, the engine's own condition evaluator) with `role`, `tier` and `signedIn` fixed (`chatAudienceFacts`: `signedIn` is false for `guest`, true for every other role):

- `reduceChatCondition(condition, fixed)`: a leaf on a fixed fact is evaluated (`evaluateCondition`), a leaf on another fact stays; `all` / `any` / `not` combine. Result: `true`, `false` or the remaining condition.
- `cutChatTree(tree, facts)`: buttons, node lines, start points, intents and the typing policy that can never hold are removed; those that always hold lose their condition; conditions on other facts (app facts, cart, page, `visited:*`, `channel`) stay. A guest release so holds no signed-in-only start point, button, line, typing policy, intent or text, and a signed-in release no signed-out-only one. A start point that always matches drops the ones after it; intents and the fallback go with the typing policy. Nodes no start point, intent or fallback reaches are removed. A node the audience never reaches is never visited: its `visited:` fact is fixed absent (computed as a least fixed point).
- `cutChatMessages(messages, cut, contract)`: a release keeps the texts its cut tree uses and the declared texts (`lookups[].texts`) of the lookups its cut runs, plural forms with their key (`chatTextBaseKey`); nothing else ships.
- Each cut is validated (`validateChatAudiences`: problems tagged with their audience `role/tier`; an audience no start point serves is `noRoots`). The editor blocks Publish while any cut has a problem.
- A lookup that answers with its own `next` must name a node the audience reaches through a link. A teaser's `start` must be reachable by the audiences it is shown to.

Result: one `ChatRelease` per role x tier x language (`{ tenantId, version, role, tier, language, namespace, tree, messages, contract }`), one `chatbot_releases` row each. A guest never downloads pro-only copy or flows. A visitor whose role or tier changes gets the new release on the next read, and the conversation restarts (session facts are always restart facts).

### Run a published bot

`ChatBotMount` (`@donotdev/ai`) is mounted by the framework on every page when `appConfig.ai.chatbot` is set (`@donotdev/ui` layouts; an app never renders it). It renders the launcher (in the server HTML) and loads `<ChatBot />` (`@donotdev/ai/chatbot/react`: the bot below) on intent only: a tap, `openChat()` from anywhere (`useChatbot('open')`), or `preloadAfterMs`; the pointer, a press or focus reaching the launcher only prefetch the chunks (the bot's and the panel's). `ui: 'headless'` has no launcher and loads the bot at once. From the tap to the real panel the launcher shows a placeholder panel of the same frame and size (`ChatPanelShell`, `panelFrame`), so nothing jumps; if the bot cannot run, the placeholder closes and the launcher goes away (the cause is logged). Until the bot loads, `useChatbot('isAvailable')` is false and `status` is `initializing`. It reads the visitor's session facts (`useChatbotVisitor`: `@donotdev/auth` when installed), calls the registered host, reads the visitor's release (`useCrudList` on `chatbot_releases`: their bot, language, role and tier, latest version, one row; read in the browser on mount once the session is known, never during the server render, always fresh (`staleTime: 0`), so a prerendered or cached (ISR) page never carries the release of its build time and a new publish shows on the next page load; row-level security returns only their role's and tier's rows), turns it into a one-language document (`chatTreeDocumentFromRelease`), registers its texts (`useChatTreeTenant`), checks the host against the release's contract, and renders `ChatWidget` keyed by version, role, tier and language. Only the first load (no release read yet) renders nothing. When the visitor changes (sign-in, sign-out, plan change: role, tier or language), the widget stays mounted on its last tree with `busy`: the launcher stays in place (same dock, same reserve), disabled with `aria-busy` and small animated dots, an open panel stays open showing the typing dots with replies and the typing bar disabled; once the new visitor's release is read the widget is replaced by the new tree's (the conversation restarts: a guest's tree is not a pro's). Only the current audience's release is ever read: once read, its query is disabled, so the session change's cache reset never refetches the previous audience's. Turns carry `treeVersion`, `role` and `tier`.

**Failure is graceful.** Off (no config entry), `ui: 'none'` or `@donotdev/ai` not installed: nothing is rendered, no chunk is loaded, `useChatbot` returns `DEGRADED_CHATBOT_API`. On but failing (no release for the visitor, a failed read, a malformed row, a host missing a contract name): nothing is rendered, the page is unaffected, the cause is logged once per reason through `handleError` (the real cause: a CRUD error keeps the backend's message in `details.originalMessage`), and `useChatbot('status')` is `error`.

### Headless: `useChatbot(key)`

The bot's SSOT hook (`@donotdev/ai`; `ChatbotAPI`, `@donotdev/core`), one key at a time like `useAuth(key)`. With `appConfig.ai.chatbot.ui: 'headless'` the bot runs and renders nothing: the app's UI renders from the hook.

| Key | What |
|-----|------|
| `status`, `isAvailable` | `initializing` (loading), `ready`, `error` (on but failing), `degraded` (off) |
| `isOpen`, `open`, `close`, `toggle` | The window's open state (the overlay store's `isChatOpen`) and its actions |
| `conversation`, `conversationId` | `idle` / `running` / `waiting` / `ended`; current id |
| `messages`, `choices`, `form` | Transcript; buttons of the live menu; the live form |
| `canType`, `typingLimitReached`, `atEnd`, `csat`, `csatComment`, `unread` | As in the engine state; `unread`: bot messages since the window was last closed |
| `start(at?)`, `choose(id)`, `submit(answers)`, `send(text)`, `rateConversation(...)`, `skipCsatComment()`, `restart()` | Engine actions (stable references; reject with `ERROR_CODES.UNAVAILABLE` while no bot runs). The end rating's questions are messages with `followUp` (section 4) |
| `translate(text)` | A bot text in the visitor's language with the host's live values |

Composition packages use `useChatbotSafe(key)` and `isChatbotAvailable` (`@donotdev/ui/utils`, [Graceful Degradation](../../../../docs/development/GRACEFUL_DEGRADATION.md)). The state lives in one Zustand store (`useChatbotStore`).

### Storage: CRUD only

`@donotdev/ai` talks to `@donotdev/crud` only (no function, no RPC, no provider import, no SQL). Every write is a CRUD call under the entities' generated row-level security:

- **Visitor read:** the release list query above, in the browser only (a page's server render never reads or embeds it).
- **Turns:** one CRUD create per turn (`appendChatTurns`), by any visitor (guests included), rate limited per caller (`chatbotTurnEntity.rateLimit.create`: 100 turns a minute; over it the create rejects with `ERROR_CODES.RATE_LIMIT_EXCEEDED` and the queue drops the batch, by code). A failed save is logged once per attempt through `handleError`, in the bot's words with the real cause (the CRUD error's code, e.g. `permission-denied`, and the database message), never toasted. Turns are queued (`createChatTurnQueue`: at most `CHAT_TURNS_MAX_PER_CALL` (20) turns of one conversation per send, after `CHAT_TURNS_FLUSH_MS` (2 s) of quiet, on `pagehide` and when the tab is hidden; a failed batch retried once; turns a navigation cancelled wait in `sessionStorage`, `CHAT_TURN_STASH_PREFIX` + bot id, for the next page). The turn key (`conversationId`, `seq`) is a database unique index (`uniqueKeys`, generated as `chatbot_turns_<columns>_unique`): a turn already saved is refused with `ERROR_CODES.ALREADY_EXISTS`, which counts as saved, so a retried batch is idempotent.
- **Draft** (admins): `saveChatDraft` creates or updates the bot's one draft row (`status: 'draft'`). Editor load: draft, else latest published, else an empty document (`createEmptyChatTreeDocument`).
- **Publish** (admins, `publishChatDocument`): version N = latest published + 1; every release row of N is written (one bulk write), then the published document row N last, then the draft is removed. Each visitor reads one row (their role, tier, language, latest version), so a publish that fails midway leaves every visitor on a complete version (N where its row was written, N-1 elsewhere). **Retry:** publish again: it computes the same N (no version row was written), removes the release rows of N or above left behind, and writes them all again.
- **Admin reads** (`readChatTurns`): the turns of a period, paged, fresh (never the list cache); fails loud past `CHAT_ADMIN_MAX_TURNS` (20 000) or on a malformed row. Stored JSON is untrusted: `parseChatTreeDocument`, `parseChatRelease`, `parseChatStoredTurn` check it and throw.

The only server call is the AI one: typed text goes to the app's route function (`chatbot-route`, `createChatRouteFunction`) through the app's `callable` provider (`callChatRoute`), made only when the release lets the visitor type.

### Security: what the database enforces, what is client-side

| Enforced by row-level security (generated from the entities) | Client-side only (not a security boundary) |
|---|---|
| A visitor reads only the release rows of their role and tier (`access.rowAudience`); admins read every row | Conditions on app facts (`cartCount`, `page`…), `visited:*`, `channel` inside a cut: the visitor's release holds every branch of their role and tier (`signedIn` follows the role and is cut) |
| Only admins read and write documents, write releases, read turns | The contract mount check and the host's lookups/actions (a lookup reads data with the visitor's own rights) |
| Anyone creates turns, rate limited per caller (login, else client IP); the login is the session's | Size of the JSON parts of a turn (`input`, `outputs`, `cost`): checked as JSON of the right type, not capped in size (known risk, below) |
| Field checks generated from the entities' validation (lengths, enums, number ranges, the conversation id pattern); the turn key (`conversationId`, `seq`) unique index | |

Put anything a role, tier or signed-out visitor must not see behind a `role` / `tier` / `signedIn` condition; app facts only steer the conversation.

**Known risks** (recorded, no machinery): two admins publishing at the same instant may both compute version N (the later writes win per row; publish again to settle); a guest can store large JSON turns within the rate limit; a visitor whose client role/tier differs from the session claims the database sees reads no release (the bot is not shown, logged).

### Visual editor

`@donotdev/ai/chatbot/editor` (client only, admin page; the only entry that imports `@xyflow/react`, an optional peer: install it in the admin app). It imports React Flow's base stylesheet itself and themes the canvas through React Flow's CSS variables mapped to theme tokens. The bot and its contract come from `appConfig.ai.chatbot`; without it the editor says so. An admin page renders it through `ChatbotEditorTemplate` (`@donotdev/templates`, section 11).

```tsx
import { ChatTreeEditor } from '@donotdev/ai/chatbot/editor';

<ChatTreeEditor
  languages={['fr', 'en', 'ko']}              // default: the app's languages; first = canvas default
  onPublish={(published) => notify(published.version)}
/>
```

| Prop | Meaning |
|------|---------|
| `languages` | Languages edited (one field per language for every text). Default: the app's languages (i18n config) |
| `onChange`, `onPublish` | Draft after every edit; stored version after a publish |
| `workshop` | `{ business }`: workshop mode (below). Absent (default): the canvas and side panel |
| `source` | `ChatTreeDocumentSource` (`load()` → `{ draft, published }`, `saveDraft(document)`, `publish(document)` → stored version): where the tree is loaded, saved and published. Absent (default): the bot's rows (`chatbotDocumentSource(bot)`, storage below). For a host keeping its trees elsewhere (one per client, its own table and versions); keep the object stable, a new one reloads the editor |

Only the contract's actions, lookups, facts (plus the session facts `role`, `tier`, `signedIn`, the engine's `channel` and `visited:<node>`) and live values can be chosen, their labels translated; validation checks the tree against the contract and cuts it per role x tier; the contract is written into every saved and published document.

Canvas: every step with its kind, its start points (with who they apply to), its text in the chosen language (a conditional line with who sees it), each button with who sees it in plain words (`describeChatCondition`) and an arrow to its target, `onError` links dashed, problems on their step (an audience cut's problem says which `role/tier`). Layout: deterministic layers by breadth-first depth from the roots (`layoutChatTree`; cycles and back links allowed; unreached steps below), mirrored in right-to-left languages. The canvas opens on the first start point at full size; "Fit view" shows the whole tree. The side panel scrolls inside the editor and never stretches the canvas. Selecting a step (click, Enter / Space on a focused step, or the "Step to edit" list) opens the edit panel: texts per language (the placeholders to keep are listed; an edit that drops one is refused; buttons insert the live values and the text's own params), who sees each node line (same condition editor as buttons; `setChatTextCondition`), links and settings per kind (action, lookup and level, answer key and length, "waits for typing" on messages), buttons (label, meaning, target, who sees it, order, add, remove), start point, removal (refused while referenced, or with the references cleared). With no step selected the panel shows start points (order, condition), tree-level problems (with "Remove unused texts" when texts are unreferenced: `removeUnreferencedChatTexts`) and "Add a step". Ask-node fields (their structure) and intents / free text are not edited yet (their texts are).

**Workshop mode** (`workshop={{ business: 'Acme' }}`, off by default; the host turns it on for its own workshops): the tree typed live with a client, on a projector, as a mind map; the toolbar, canvas and side panel give way to it. One bar: the legend, one button and hotkey per kind: **1 GoTo** (jump to a level or an existing card), **2 Fixed** (fixed reply, no model), **3 LLM** (search and model answer), **4 Exit** (link card, quote, contact or handoff); then undo, redo, fit, "To finish" (with its count) and the keys (tooltip); at its end the language (with more than one, sized to its name), a neutral state (version · saved or unsaved: no problem count in front of the client, what is left is in "To finish"; the workshop's own root card is not an unsaved edit), "Save draft" (icon) and "Publish" (disabled while the draft has problems, which its tooltip counts). The bar is one row at 1440 px wide and more (it wraps on narrower screens). The canvas fills the visible part of the page's scroll area under the bar, exactly: the page (footer included) no longer scrolls (`fillVisibleHeight`, on load and resize); fit runs on the size React Flow reports for it, with one card gap of margin on every side. A title enters the document as it is typed (300 ms after the last keystroke, and when typing stops), so `onChange` and "Save draft" carry it; one typing session on a card is one undo step. Cards are drawn at once (an estimated size until React Flow measures them), so keys typed right after Enter / Tab land in the new card; titles never hyphenate. An empty bot starts with one root card, the greeting naming `business` (`ai:chatbotEditor.workshop.greeting`, written in the canvas language). Keys (`getChatWorkshopCommand`): Enter = next card (on the root card: its next child), Tab = sub-card, both typed on at once; Esc stops typing (digits typed on a card stay text); on a selected card 1-4 set its kind (the same key again clears it), 1 opens a search over the cards (type a few letters, Enter) and draws the jump arrow, Delete removes the card and its branch, Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z undo / redo, F2 or a double click types on it, arrows move the selection; dragging a card onto a card with no kind re-parents it. Layout: tidy, left to right, automatic (`layoutChatWorkshop`), zoomed to fit after every change (following the selected card when the whole tree would be too small to read). No second format: cards are read from the document (`getChatWorkshopTree`) and every change is a pure edit of it (`addChatWorkshopCard`, `setChatWorkshopKind`, `linkChatWorkshopGoTo`, `moveChatWorkshopCard`, `removeChatWorkshopCard`). Engine mapping: a card is a node reached by a button of its parent whose label is the card's title (button id = node id: that button owns the card); no kind + children = `menu` (its children are its buttons); Fixed = `message` (text `<id>.text`, written afterwards); LLM = `resolve` (the contract's first lookup, level L3, `onError` = the root card); Exit = `action` (the contract's first action); GoTo = a button to an existing node (no node of its own). A card with no kind and no children is "to finish"; the "To finish" list (`listChatWorkshopToFinish`) names them, then each card's `validateTreeIssues` problems. Texts, Exit details and everything else are set afterwards in the regular editor (workshop off) on the same draft.

Edits go to a draft in `useChatTreeEditorStore` (`createDoNotDevStore`, one editor per page); every edit is one undo step (`undo`, `redo`, `edit(change)` for any pure edit; `setText(language, key, text, group)`: consecutive text edits of one group are one step; the last `CHAT_EDITOR_HISTORY_MAX` drafts are kept, a load clears them). "Save draft" saves it with the contract written in; "Publish" is disabled while `validateChatTreeDocument(draft, contract)` reports a problem (role x tier cuts included), then saves and publishes (storage above, or the `source` given); the published version becomes the base. The pure parts are exported for custom tooling: edits (`addChatNode`, `removeChatNode`, `addChatChoice`, `setChatChoice`, `moveChatChoice`, `setChatText`, `addChatRoot`, …, `findNodeReferences`), `layoutChatTree`, condition clauses (`toChatClauses`, `fromChatClauses`), the workshop parts (above).

Editor strings are in the `ai` namespace under `chatbotEditor`.

---

## 11. Add the chatbot to an app

The bot runs on the app's own database: three framework entities and, if visitors may type, one framework function. An app without `ai.chatbot` gets none of it.

**1. Config entry** (`src/config/app.ts`):

```typescript
export const appConfig: AppConfig = {
  ai: {
    chatbot: {
      bot: 'shop',                        // bot id
      contract: SHOP_BOT_CONTRACT,        // optional: the app names the tree may use (section 10)
      // ui: 'headless',                  // the app renders its own UI with useChatbot; 'none': no visitor bot (admin-only app)
    },
    // tiers / pricing / jev: only for LLM and Jev calls (tiers are optional for a bot-only app)
  },
};
```

Removing the entry removes the bot: nothing is mounted, no chunk loaded.

**2. Host registration** (only with a contract), once, in client code imported before the app renders:

```typescript
// src/config/chatbot.ts (imported by the app's entry, like src/config/providers.ts)
import { registerChatbotHost, registerChatbotLauncher } from '@donotdev/ai';
import type { ChatbotHost } from '@donotdev/ai';

function useShopChatHost(): ChatbotHost {
  const cart = useCart();
  const [actions] = useState(() => ({ openCart: () => openCartDrawer(), contactSupport: () => mailSupport() }));
  return {
    ready: cart.ready,
    facts: { cartCount: cart.count },
    params: { minimum: formatPrice(30) },
    actions,
    lookups: { orders: ordersLookup, advise: adviseLookup },
    cards: { order: OrderCard, product: ProductCard },
    widget: { title: { key: 'shop:chat.title' }, persist: true },
  };
}
registerChatbotHost(useShopChatHost);
registerChatbotLauncher({
  avatar: ({ speaking, placement }) => <ShopAvatar animated={speaking} placement={placement} />,
  label: { key: 'shop:chat.launcher' },
});
```

**3. Tables.** None to declare: with `ai.chatbot` set (and `@donotdev/ai` installed) `dn generate sql` and `dn setup supabase` include the bot's entities exported by `@donotdev/ai/entities` next to the app's own `entities/` (live app: `dn generate sql`, one new migration; new app: `dn setup supabase`; then `dn uat` / `dn deploy`). Removing the entry leaves them out of later generations (dropping existing tables is an explicit owner step). The generated SQL needs the framework's rate-limit migrations (`rate_limits`, `rate_limit_check`, shipped with the Supabase functions templates) for the turns' create limit.

| Entity (collection) | Holds | Access (generated row-level security) |
|---------------------|-------|--------|
| `chatbotDocumentEntity` (`chatbot_documents`) | The draft (`status` `draft`, one per bot) and published versions (`available`, one row per version) | Admins only |
| `chatbotReleaseEntity` (`chatbot_releases`) | One row per version x role x tier x language | Anyone reads, row audience `{ role, tier }` (admins read every row); admins write |
| `chatbotTurnEntity` (`chatbot_turns`) | Conversation turns (the login is `created_by_id`, null for a visitor) | Anyone creates (guests included), `rateLimit.create` 100 per 60 s per caller; admins read, update, delete |

**4. The route function** (only if a tree lets visitors type). The app deploys it like its other functions; its AI config names the Jev model (`ai.jev.model`); secret `TYPESAFE_API_KEY`:

```typescript
// supabase/functions/chatbot-route/index.ts
import { createChatRouteFunction } from '@donotdev/functions/supabase';
import { AI_CONFIG } from '../../../src/config/app.ts';

Deno.serve(createChatRouteFunction({ ai: AI_CONFIG }));
```

It asks Jev one `choice` question over the candidates the bot sends (the current buttons and the release's intents, translated) plus a reserved `none`; below `CHAT_ROUTE.MIN_CONFIDENCE` (0.5) or `none`, the tree's fallback runs. Signed-in callers only (anonymous sign-ins count), rate-limited, body within `CHAT_ROUTE` limits. LLM steps inside the tree are not part of the engine yet (a lookup may call the app's own AI route).

**5. Admin pages.** An admin page is a page file rendering the bot's template (`@donotdev/templates`, like the billing and legal pages); the framework does not add routes itself (route discovery reads the app's own `src/pages`):

```tsx
// src/pages/ChatbotEditorPage.tsx
import type { PageMeta } from '@donotdev/core';
import { ChatbotEditorTemplate } from '@donotdev/templates';

export const meta: PageMeta = { auth: { required: true, role: 'admin' } };

export default function ChatbotEditorPage() {
  return <ChatbotEditorTemplate />;
}
```

Conversations and statistics are one page: `<PageContainer variant="full"><ChatbotAdminTemplate /></PageContainer>`. The template renders one Section (a direct child of the `PageContainer`, as every page Section): the period (7, 30 or 90 days, `ChatPeriodPicker`) at the end of its title row, then two tabs, the conversations (`ChatConversations`) and the statistics (`ChatStats`). The tab, the period and the open conversation are in the URL (`CHAT_CONVERSATION_QUERY`: `?tab=stats`, `?days=`, `?conversation=<id>`; default 30 days, the conversations tab), so a link opens the page on any of them, e.g. `/conversations?conversation=<id>&days=7` from a dashboard. Props: the editor template's `title?`, `description?`, `languages`, `onChange`, `onPublish` (section 10; the editor needs `@xyflow/react` in the admin app); `ChatbotAdminTemplate`'s `userLabel?: (userId) => string` (e.g. an e-mail from the app's user list) and `summary?` for the statistics (default: the fallback node of the latest published tree and the contract's `handoff` actions). Without `@donotdev/ai` a template shows the framework's disabled-feature notice; without `ai.chatbot` the component says so. An admin-only app (a separate admin app of the same bot) sets the same `ai.chatbot` with `ui: 'none'`. The components (`ChatTreeEditor`, `ChatConversations`, `ChatStats`) also mount on any custom page.

`ChatConversations` (`days`, `conversationId`, `onConversationChange`, `userLabel?`): the conversations of the period, newest first, paginated and searchable (date, who, device, outcome, rating, steps); opening one (row click or its open button) shows it in a side `Sheet`: its details (audience, entry, rating and its comment, version, cost) then its turns. `ChatStats` (`days`, `summary?`, `onOpenConversation?`): the key figures first (how many, answered, handed to a person, action, abandoned rates, typed questions not understood, cost, model calls, end rating average on 1-3), then the tables in an `Accordion`: what went wrong (the comments of poor ratings, newest first; a row opens its conversation through `onOpenConversation`) and the typed questions not understood open, then closed: outcome counts by audience, device, entry and version, per-step counts by version, answers per level. Strings in the `ai` namespace under `chatbotAdmin` and `chatbotEntities`.

**6. First publish.** The database is the single source of the tree; a fresh database gets one in one of two ways. (a) The admin builds it in the editor page (it opens empty), fixes every problem it lists, Publish: version 1 is written for every role x tier x language. (b) An agent writes it: a one-time data migration (SQL, in the app's migrations) that inserts the document row (`chatbot_documents`) and its release rows (`chatbot_releases`) with their real ids and jsonb values, idempotent (`insert ... where not exists` a document of that bot, so an existing database is untouched). Until one is published the bot is not shown (logged: no published release).

**7. Retention.** The app's scheduled job (server role) deletes `chatbot_turns` older than its own retention period.
