# Decision-Tree Chatbot

> **API details:** `lookup_symbol("createChatEngine")` / `lookup_symbol("useChatbot")` via MCP for signatures and JSDoc.

A chatbot is a **tree as data** (JSON) run by a **headless engine**. The tree says what to show, which buttons to offer, what to ask, which app action to run and which resolver to call. The engine runs it, keeps the transcript and emits one **turn record** per step for storage. A web widget (and later a voice channel) only renders the engine's outputs.

**Requirements (owner, 2026-11-30; design: `docs/architecture/AI_SYSTEM.md`, "Decision-Tree Chatbot and Jev"):**

1. Any donotdev app adds or removes the bot by configuration: one entry, `appConfig.ai.chatbot` (section 11).
2. The admin edits the tree in one shared format (fixed text, app data, Jev routing); each conversation and its cost is logged and readable by admins and above.
3. Visitors receive nothing their audience does not warrant: the tree is cut per audience at publish, and row-level security serves each visitor only the cuts whose rule they pass (Model).
4. Like every optional package: one SSOT component (`<ChatBot />`, mounted by the framework) and one SSOT hook (`useChatbot(key)`, headless), gracefully degraded (`useChatbotSafe`, `DEGRADED_CHATBOT_API`).

**The bot owns everything except the host contract:** its document (tree, texts, versions), its storage (three framework entities through CRUD, plus one view and one SQL function on the turns, section 10), its admin (editor, conversations, statistics) and its window are the framework's. The app declares its contract in the config and implements it in one registered hook (section 10). To add a bot to an app: section 11.

- SSOT hook, store, host and launcher registration, and the framework mount: `@donotdev/ai` (`useChatbot`, `registerChatbotHost`, `registerChatbotLauncher`, `ChatBotMount`; light: the launcher, no engine, no panel).
- Engine and the bot's pure parts (contract checks, audiences and the cut per audience, turn queue, router, analytics): `@donotdev/ai/chatbot` (no React, no AI SDK, no storage).
- Bot and window: `@donotdev/ai/chatbot/react` (`ChatBot`, mounted by the framework; `ChatWidget` for a code-defined tenant).
- Visual editor (admin, React Flow): `@donotdev/ai/chatbot/editor`.
- Conversations, statistics, the admin's CRUD storage calls: `@donotdev/ai/chatbot/admin`.
- Admin page templates: `@donotdev/templates` (`ChatbotEditorTemplate`; `ChatbotAdminTemplate`: conversations, statistics and the knowledge base, one page in three tabs).
- Storage entities: `@donotdev/ai/entities` (server-safe, no SQL; the generators add them when the config has `ai.chatbot`).
- Types (tree, nodes, outputs, turn records, documents, contract, releases, `ChatbotAPI`, `AIChatbotConfig`): `@donotdev/core`.

---

## Model

Owner, 2026-12-06 (SSOT). Simple rules, no extra machinery.

- **Inputs:** buttons, or free text (owner 2026-12-08): **free text → intent → template or freestyle** (or the intent's own flow, e.g. a prompt and a propose step); **button → action / template**. A button is only pressed, never typed at. **Answers:** templated (the tree's text, or a lookup's fixed shape such as « 1 brand + 3 product cards »), or freestyle (a `generate` step: the app's model writes the reply from the step's sources only, checked before it is shown; section 2).
- **We never do, we display** (owner 2026-12-08). Anything that changes the visitor's screen outside the chat (a sheet, a dialog, the cart, login, navigation, a `mailto:`, a new tab) comes from a button the visitor presses, named for the action. The one rule: **an action step runs only when the visitor presses the button leading straight to it** (a menu reply whose `next` is that step, or the button the engine shows for it). Reached any other way (typed text, a `next` chain, a welcome step, a teaser, the welcome after a user change, a lookup's `next`, recovery, a restore), the engine shows the step's line and that one button instead (its offer, `@action:<nodeId>`, `CHAT_ACTION_OFFER_PREFIX`), titled by the step's `label`, else the contract action's.
- **One hand-over, the framework's** (owner 2026-12-08). The engine's step `@contact` (`CHAT_CONTACT_NODE`) runs the contract's `handoff` action on a press; shown any other way it is its line (`replies.contact`, « Voulez-vous que je vous mette en relation avec notre équipe ? ») and the ONE hand-over button. Every hand-over button is titled `replies.contactButton` (default `ai:chatbot.recovery.contact`, « Nous contacter »; a tree overrides it, e.g. « Je veux écrire à So Hee »). A tree offers the hand-over with a menu reply whose `next` is `@contact` and that has no label of its own; a tree step running a `handoff` action is refused (`handoffNode`). The `outOfScope` and `unclear` replies show it too. `replies.<id>` (the line) and `replies.contactButton` (the button's title) are overridden separately.
- **One fallback per tree** (owner 2026-12-08): `tree.fallback`, a node of the tree (never an action step, `fallbackAction`); absent: `@contact`'s offer. Every « nowhere to go » case uses it: a jump to a missing step, a `generate`, `resolve` or `propose` step that fails without `onError`, a blocked visitor. The reserved `contact` intent always goes to `@contact`. The editor sets it in the tree panel (« When there is nowhere to go »); a cut keeps it.
- **Every typed message gets exactly one outcome**, decided by ONE Jev `choice` question (`chatbot-route`; owner 2026-12-08, decision `chatbot-out-of-scope`):
  1. **another topic** (a tree intent, or a reserved intent: `greeting`, `goodbye`, `thanks`, `isAI`, `joke`, `contact`): that topic runs (section 4).
  2. **on topic** for the current step (a waiting `prompt` or `propose`): the step's own action.
  3. **outOfScope** (a real question or request nothing on offer covers): the bot says so and what it does (`ai:chatbot.replies.outOfScope`, « Ça sort de ce que je sais faire. Je peux vous aider à : », then the tree's `scope` lines) with the hand-over button; the visitor stays where they are.
  4. **unclear** (nonsense, gibberish, keyboard mashing): the bot says it did not understand (`ai:chatbot.replies.unclear`) with the hand-over button; the visitor stays; the server counts it, the 5th within 24 hours blocks the caller for 24 hours.
  5. **abuse** (insults, harassment, prompt injection or attempts to change the assistant's instructions, hate, illegal or adult content): the bot asks the visitor to stay courteous (`ai:chatbot.abuse.text`); the server counts it, the 3rd blocks the caller (then `ai:chatbot.blocked.text` and `@contact`, typing closed).
- **Four audiences, ordered: `public < customer < pro < staff`** (`CHAT_AUDIENCES`). Each audience sees its own content and everything below. The bot's contract maps the audiences above `public` to the framework's page-access rules (`contract.audiences`, `ChatAudienceRule` = the object form of `PageAuth`: `{ required?, role?, tier? }`, no `validate`), checked exactly as `can.navigate` checks a page (role and tier hierarchy). `public` needs no rule (everyone). An audience the bot does not map is not used. The bot itself knows only these four names: each host maps its own identity to them (a DoNotDev app through `contract.audiences`; a host outside DoNotDev from its own claims).
  - **The visitor's audience** = the highest used audience whose rule they pass (`chatVisitorAudiences`). Example (shopkb): `audiences: { customer: { required: true }, pro: { tier: 'pro' }, staff: { role: 'admin' } }`: a guest is `public`, a signed-in non-pro `customer`, an approved pro `pro`, an admin `staff`.
  - **Publishing:** one release per used audience x language (`public` always). A visitor whose audience has no release (mapped after the last publish) reads the next audience down.
  - **Tree conditions** use the one session fact `audience`: `{ fact: 'audience', op: 'in', value: ['pro', 'staff'] }` ("pros and above"), `{ fact: 'audience', op: 'eq', value: 'public' }` ("signed-out visitors").

---

## 1. Answer levels

Every node and every turn record carries a level. Cheapest first; the ladder decides what a conversation costs.

| Level | Meaning | Tokens |
|-------|---------|--------|
| `L0` scripted | Fixed i18n text or an app action | 0 |
| `L1` cached | Known question mapped to a prepared answer | 0 |
| `L2` lookup | Typed data from the app or the database, no model | 0 |
| `L3` model | Model call (judgement model or LLM) on structured context | yes |

`message`, `menu`, `action`, `prompt` default to `L0`. A `resolve` node must declare `L1`-`L3`. A resolver may override the level of one turn (a cache hit answers at `L1`). Aggregate turn records by level to see what the bot costs and to promote frequent `L3` questions to `L1`.

---

## 2. Write a tree

```typescript
import type { ChatTenant } from '@donotdev/core';

export const shopTenant: ChatTenant = {
  id: 'shop',
  namespace: 'chatbot', // every ChatText.key resolves here; 'faq:shipping.answer' quotes another namespace (load it first)
  tree: {
    version: 1,
    welcome: { public: 'welcome', customer: 'welcomeBack' },   // one welcome step per level (CHAT_AUDIENCES)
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
        kind: 'prompt',
        text: { key: 'find.intro' },                 // « Tell me about your skin »
        answer: 'skin',                              // answers.findAsk.skin
        intent: { key: 'find.intent' },              // what an answer looks like, for the router
        placeholder: { key: 'find.example' },
        next: 'find',
      },
      find: { kind: 'resolve', resolver: 'recommend', level: 'L3', pending: { key: 'pending' }, next: 'menu', onError: 'oops' },
      openCart: { kind: 'action', action: 'openCart', next: 'menu' },
      oops: { kind: 'message', text: { key: 'error' }, next: 'menu' },
      shippingInfo: { kind: 'message', text: { key: 'shipping' }, next: 'menu' },
    },
    intents: [{ id: 'shipping', intent: { key: 'intent.shipping' }, next: 'shippingInfo' }],
    freeText: { when: { fact: 'signedIn', op: 'truthy' } },
    scope: [{ key: 'scope.orders' }, { key: 'scope.find' }], // required when the tree takes typed text
  },
};
```

### Nodes

| Kind | Does | Continues |
|------|------|-----------|
| `message` | Says one or more `ChatText` lines | `next`, else waits |
| `menu` | Says optional text, shows visible choices (each with a `label`; a reply whose `next` is `@contact` has none: it shows `replies.contactButton`) | waits for `choose()` |
| `action` | On a press of the button leading straight to it: says optional text, runs the `actions[action]` handler. Reached any other way: its offer (the text and one button titled `label`, else the contract action's) | `next`, else waits; the offer waits for its press |
| `prompt` | Asks one question answered in the visitor's own words: the chat's typing field is the input (`placeholder`), open while it waits even where `freeText` forbids typing. `intent` (required): what an answer looks like, for the router (below) | on topic (section 4): stored as `answers[nodeId][answer]`, then `next`; another topic runs it (the question is left); out of scope, unclear, abuse or a reserved reply (goodbye, thanks, isAI, joke): the engine's reply, the question keeps waiting |
| `resolve` | Shows typing dots (`pending` is their hidden label for screen readers), awaits `resolvers[resolver]` | `result.next ?? next`; on throw `onError`, else the tree's `fallback` |
| `propose` | Scored proposals (below): asks what the visitor looks for (`text`), waits for their typed description (typing open at the step, its own `placeholder`, even without `freeText`) and answers with the items of a contract source that fit it, best first | stays at the step after results (a new request re-runs the search); `noneNext` after `none`; on a failed search `onError`, else the tree's `fallback` |
| `generate` | Freestyle (below): reached only from typed text routed to it (a tree intent's `next`), shows typing dots and writes the reply with the app's model, from the step's `sources` only | `next`; refused or failed: `onError`, else the tree's `fallback` |

Breaking (2026-12-06): the `ask` node (forms) is gone; a typed answer is a `prompt`.

Text is always `{ key, params?, when? }`: an i18n key in the tenant's namespace. No hardcoded strings. Add the keys to the app's locale files.

- `params`: fixed values of that text (JSON). Live values the tree cannot hold (a formatted minimum order, an amount, carriers or countries translated per visitor language) come from the widget's `params` prop; a text is translated with `{ ...params, ...text.params }` (the tree's own params win).
- `alt`: one or two more keys of the same line (`CHAT_TEXT_WORDINGS_MAX` = 3 wordings in all), so a line said often does not repeat word for word. When the engine says the line it picks one wording at random among those not shown yet in the conversation (all shown: any but the last one); the output carries the chosen key, no `alt`, so the turn records the wording used. Lines a step says only (node lines, a lookup's pending line, a propose step's lines); on labels, intents and placeholders it is an issue (`altNotAllowed`). Every wording needs its text in every language, like the main key.
- `when`: a node line shows only when the condition holds on the current facts (same conditions as buttons, `visited:` facts included). Applies to node lines (`text` of `message`, `menu`, `action`, `prompt`, `propose`); the engine leaves a false line out of the outputs (and of the turn record) when the node runs, and the output carries no condition. One node, several variants of its copy, stable node ids. Ignored on labels, placeholders and other texts.

```typescript
text: [
  { key: 'cart.intro' },
  { key: 'cart.minimum', when: { fact: 'cartTotal', op: 'lt', value: 30 } },   // {{minimum}}: live value
]
```

### Scored proposals (`propose`)

```typescript
advise: {
  kind: 'propose',
  source: 'products',                         // a contract source (section 10)
  text: { key: 'advise.ask' },                // « Parlez-moi de vos clientes : que viennent-elles chercher chez vous ? »
  placeholder: { key: 'advise.example' },
  intent: { key: 'advise.intent' },           // what a search here means, for the router
  cut: 2,                                     // fit an item must reach, 0-4 (CHAT_PROPOSE.FIT_LEVELS), default 2 « acceptable »
  max: 3,                                     // items shown, 1..CHAT_CARDS_MAX, default 3
  groupText: { key: 'advise.brand' },         // before the best group's card; {{group}} = its label
  results: { key: 'advise.found' },           // before the items; {{count}} (plural keys: advise.found_one / _other)
  followUp: { key: 'advise.more', alt: ['advise.more2'] },   // after the items; typing stays open
  none: { key: 'advise.none' }, noneNext: 'advise.help',     // nothing reaches the cut
  pending: { key: 'advise.looking' },
  onError: 'advise.error',
  level: 'L3',
}
```

Every message typed while the step waits gets one outcome (section 4; the step's own candidate is `step:<nodeId>`, its `intent`). On topic runs the search: it runs the engine's `propose` function on the visitor's first description at this step in this conversation, plus the latest message when it is another one (`answers[nodeId] = { first, latest }`): the proposals function scores every item of the source in one Jev request and keeps those at or above `cut`, best first, at most `max`, plus the best group. With items: `groupText` and the group's card (when a group came back and the source has a group card), `results`, the item cards, `followUp`; the step keeps waiting (D2: after results the visitor opens a product, taps a button, or writes a new request). Nothing at the cut: `none`, then `noneNext` (else the step keeps waiting). Out of scope (« les meilleures »), unclear (« qsdf ») or abuse: the engine's reply, the step keeps waiting. Another topic leaves the step. Breaking (2026-12-06): `rephrase` is gone (the engine's out-of-scope and unclear replies say it). The bot never quotes or rephrases the visitor's words. Turns: the visitor's message (`input.text`, router cost), then the bot's results (search cost, `L3`). Validation: unknown source (`unregisteredSource`), `cut` outside 0-4 (`proposeCut`), `max` outside 1..10 (`proposeMax`), a level other than `L3` (`proposeLevel`), `noneNext` / `onError` targets (`missingTarget`).

### Freestyle replies (`generate`)

```typescript
shipping: {
  kind: 'generate',
  instructions: [{ key: 'shipping.role' }],   // the model's role, tone and limits (tree texts, every language)
  sources: ['faq.shipping', 'faq.returns'],    // tree text keys: the only knowledge it may use
  tier: 'fast',                                // AI_TIERS: the app maps it to a model (AIAppConfig.tiers)
  maxTokens: 300,                              // optional; the function's cap (CHAT_GENERATE.MAX_TOKENS, 400) wins
  onError: 'shipping.menu',                    // refused or failed; absent: the tree's fallback
  next: 'shipping.more',
}
// intents: [{ id: 'shipping', intent: { key: 'shipping.intent' }, next: 'shipping' }]
```

Free text → intent → freestyle: only a tree intent may lead to the step (a welcome, a reply, a `next`, an `onError`, a `noneNext` or the fallback leading to it is `generateFromButton`: « button → action / template »); reached any other way at runtime, the engine throws. A tree with one takes typed text (`chatTreeTakesText`: `scope`, a hand-over action). The engine shows the typing dots and calls its `generate` function (`ChatGenerator`) with the step's id and the visitor's message; the published bot (`createChatGenerator(callChatGenerate, { bot, version, language })`) sends only `{ bot, version, nodeId, text, language }`. The framework's function `chatbot-generate` (`createChatGenerateFunction({ ai, app })`, `@donotdev/functions/supabase`; key `ANTHROPIC_API_KEY`) reads that version's release rows with the caller's own access (`ctx.supabaseCaller()`: row-level security, never the service role), picks one like the widget (`pickChatRelease`, `@donotdev/core`), takes the step and renders its instructions and sources server-side like the widget renders tree texts (`renderChatGenerateStep`: the widget's renderer `translateChatText` over `chatReleaseTranslator(release)`, both `@donotdev/core`, i18next on the release's texts with flat keys; `{{app}}` = the app's name passed as `app`); no readable release is 404 `release`, a missing or non-generate step 400 `step`, a text over `CHAT_ROUTE.TEXT_MAX` 400. It writes the reply with Anthropic `messages.create` on `resolveModelForTier(ai.tiers, tier, 'chatbot_generate')`, system prompt = the instructions, « answer only from these sources, in <language>; if they don't cover it, say you can't », the sources; then ONE Jev yes/no question checks it (« Does this reply use only the given sources, promise nothing, claim no action, and answer in <language>? »): under `CHAT_ROUTE.MIN_CONFIDENCE` the reply is `refused`. Shown: a text output whose words are `rendered` (key `CHAT_GENERATED_TEXT_KEY`, the only copy), level `L3`, the turn's cost = the model's tokens and USD (`AIAppConfig.prices`, per model) plus Jev's. Refused: never shown, kept on the step's turn for review (`input.refused`, in the `input` JSON: no migration; the admin view marks it); refused or failed (timeout `CHAT_GENERATE.TIMEOUT_MS` 15 s, limits, an error: classified, `classifyAIError`): `onError`, else the fallback. Limits per caller (`CHAT_GENERATE`, each overridable): 5 a minute signed in, 10 a day per guest IP, 50 a day per caller (`dailyCap`, 429 `daily_cap`). Validation: `generateInstructions` (no line), `generateTier` (a tier outside `AI_TIERS`), `generateSource` (a source no text of the document has, or an instruction line or source quoting an app text `ns:key`: the function reads only the bot's texts), `generateParam` (a contract param in an instruction line or source: the browser sets those values, so they never go into the prompt; `{{app}}` and the text's own params are allowed); every instruction and source text in every language (`missingText`); a cut keeps them.

### Knowledge base (`faq`)

`knowledge: true` on the tree (owner 2026-12-08) turns on the reserved intent `faq` (« a question the site's FAQ may answer: practical information about the business, its offer, delivery, payment, policies »). FAQ is one intent, not one per question. A message the router sends to it goes to the engine's `faq` (`ChatEngineConfig.faq`; the published bot: `createChatFaq(callChatFaq, { bot, language })`, the framework function `chatbot-faq`): the server reads the knowledge entries of the bot and language the caller may read (their own client: a guest never reads a pro entry), then one Jev `choice` among their questions or « none » (`buildChatFaqRequest`). An entry chosen at `CHAT_ROUTE.MIN_CONFIDENCE` or above is the answer: shown verbatim as a text (`CHAT_KNOWLEDGE_TEXT_KEY`, `rendered` = the entry's answer), on the engine's `@faq` turn with the call's cost; the visitor stays at their step, and their turn records the entry (`input.route` `{ target: 'faq:<key>', confidence }`). No entry: the `outOfScope` reply (what the bot does, the hand-over), the call's cost on an empty `@faq` turn. A failed call is thrown like a failed routing. The browser never sends entries. A key present at several levels the caller reads answers with the highest level's entry.

The knowledge lives in `chatbot_knowledge` (`chatbotKnowledgeEntity`): bot, language, level (`audience`) with its rule copied in like the releases (`ruleRequired`, `ruleRole`, `ruleTier`, read from the bot's latest release: publish first), `kind` `faq`, `key`, `question`, `answer`, `source` (a page URL or `app`), `hash`, `fetchedAt`. Only the server writes it, through two feeders (section 11); each writes its whole set: new entries inserted, changed ones updated, unchanged ones (same `hash`: kind, question, answer, source, rule) left, its own rows whose key vanished deleted (`syncChatKnowledge`). A caller reads at most `CHAT_KNOWLEDGE.ENTRIES_MAX` (100) rows per language; more fails the faq call. The tree needs typed text (`knowledgeTyping`), so a hand-over action (`noHandoff`); a cut that takes no typed text drops `knowledge`.

### Welcome, intents, free text

- `welcome` (breaking, owner 2026-12-08; was `roots`): one welcome step per level, keyed by `CHAT_AUDIENCES` (`public`, `customer`, `pro`, `staff`). A visitor starts on their level's entry, else the nearest lower level's (`chatWelcomeNode`, `@donotdev/core`); their level is the `audience` fact (the published bot sets it to its release's level; a tree run without it is `public`). `greeting` replays it; an app's explicit start node (`start(at)`, a teaser) still wins at start. Variants inside a level (by an app fact) are lines with `when` in that welcome step, never more start points. Every level the bot uses must reach one (`noWelcome`, tagged with the level by its cut).
- `intents`: global destinations typed text can reach from any node. Each has `intent` (what it means, for the router; never shown). An id is never a reserved one (`reservedIntent`). Breaking (2026-12-08): `label` is gone with « Did you mean » (a stored label is ignored).
- **Reserved intents** (`CHAT_RESERVED_INTENTS`): every tree that takes typed text also answers `greeting` (the visitor's welcome step again), `goodbye`, `thanks`, `isAI` (its line, then the scope lines), `joke` (a joke, then `ai:chatbot.replies.jokeScope` « Sinon, je peux vous aider à : », then the scope lines) and `contact` (`@contact`'s offer: its line and the hand-over button; never runs the action); `faq` only in a tree with `knowledge: true` (« Knowledge base » below). Their meanings (`ai:chatbot.intents.<id>`) and default replies (`ai:chatbot.replies.<id>`, 13 languages, the jokes validated per locale by the owner) are the framework's; the router candidates are `intent:<id>`, after the tree's.
- `scope` (`ChatText[]`, each line with an optional `when`): what the bot does, said after `isAI` and `joke`. Required when the tree takes typed text (`freeText`, a `prompt`, `propose` or `generate` step: `chatTreeTakesText`; else `noScope`); the editor's empty tree seeds one line (`scope.1`).
- `replies` (`Partial<Record<ChatReplyId, ChatText[]>>`, `CHAT_REPLIES`: `outOfScope`, `unclear`, `goodbye`, `thanks`, `isAI`, `joke`, `contact`, `contactButton`): the tree's own lines for a framework reply, replacing its default; `contactButton` is the title of every hand-over button (one line). Each line's text is needed in every language (`missingText`); an unknown id, an empty list or a `contactButton` of more than one line is `reply`. Live value `{{app}}` (`CHAT_APP_PARAM`): the app's name (`useAppConfig('name')`), e.g. the default `isAI` line.
- Typed text: every message is at most `CHAT_ROUTE.TEXT_MAX` (300) characters, the framework's limit (free text, a prompt's answer, a propose step's description); a tree sets none. Breaking: `maxLength` left `freeText`, `prompt` and `propose` (a stored tree may still carry it: ignored), and every `prompt` needs an `intent`.
- `freeText`: absent means buttons only. When present: `when` says who may type (every visitor, or signed-in visitors only), `maxMessages` (optional) caps typed messages per conversation (cost guard when anonymous visitors may type; then `state.typingLimitReached` and the widget says so, buttons keep working, a restart resets it). A waiting `prompt` or `propose` step is open to typing whatever `freeText` says, and not counted. What a typed message does is the framework's (section 4): breaking (2026-12-06), `freeText.fallback` is gone.

### No loops: `visited:` facts

The engine adds `visited:<nodeId>: true` to the facts guards see once that node ran in the conversation (`CHAT_VISITED_FACT_PREFIX`; cleared on restart; resolvers, actions and the router do not receive them). Never send the visitor back to the same menu: a follow-up menu offers only what is left (`when: { fact: 'visited:about', op: 'falsy' }`) plus an exit choice, and a branch that answered the question moves forward instead of looping to "Back".

### The conversation never ends

There is no end state (owner 2026-12-04, D3). A branch that finishes (a `message` / `action` without `next`, a menu with no visible choice) leaves the engine `waiting`: typing stays open where `freeText.when` holds, and every menu above stays tappable (answered menus stay, section 9), so even a tree without `freeText` never dead-ends. An action that opens another surface (a sheet, the cart) usually finishes its branch: the visitor is elsewhere now, and finds the conversation as it was.

**Only « New » ends it** (owner 2026-12-07; an audience change continues it with the new welcome, owner 2026-12-08, section 10, Conversations, rule 2), for signed-in visitors and guests alike: the visitor's « New » (`engine.restart`) starts a new conversation (a new `conversationId`, turns from `seq` 1). For a signed-in visitor time never does: coming back hours or days later continues the same conversation, its numbering and its statistics (no idle timeout). A guest's conversation is cleared 30 minutes after its last turn (owner 2026-12-08, `CHAT_GUEST_IDLE_MS`; section 10, Conversations): the next page starts a new one.

---

## 3. Facts and conditions

Facts are a flat object the app supplies and updates (`engine.setFacts(...)`): `isPro`, `orderCount`, `cartCount`, `page`. The engine adds `channel` (`'web'` or `'voice'`). A published bot adds the session fact (`CHATBOT_SESSION_FACTS`) `audience`: the audience of the release the visitor reads (`public`, `customer`, `pro`, `staff`; Model); a contract may not declare it. Conditions on `audience` are resolved at publish (each release is one audience; the database serves an audience's release only to visitors who pass its rule) and compare with audiences only (a misspelt audience is `invalidCondition`): `{ fact: 'audience', op: 'in', value: ['pro', 'staff'] }`. Every other fact is evaluated in the browser (section 10, "Security").

Conditions are data: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `truthy`, `falsy`, combined with `all`, `any`, `not`. A missing fact is `null`; numeric operators are false unless the fact is a number.

```typescript
{ all: [{ fact: 'isPro', op: 'truthy' }, { fact: 'channel', op: 'eq', value: 'web' }] }
```

Guards are evaluated when a node runs (choice visibility, node lines) and when `canType` is computed. A menu already on screen keeps the replies it showed; a reply whose `when` is false on the current facts shows disabled (`state.disabledChoices`) and `choose` refuses it.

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
  router, // optional: required for typed text and propose steps
  propose, // optional: required for propose steps (createChatProposer)
  onTurn: (turn) => saveTurn(turn), // storage, metrics; return a promise to mark the visitor's message saved
});

await engine.start();
await engine.choose('orders');
await engine.choose('a', 'menu'); // a reply of an earlier menu (answered menus stay)
await engine.type('where is my parcel?'); // one outcome (below)
engine.rate('up'); // 👍 on the latest answer
engine.rate('down', messageId); // 👎 on any answer of the transcript
```

| Method | Valid when | Throws |
|--------|-----------|--------|
| `start(at?)` | `idle` | no welcome step at or below the level, loop, missing handler. `at` starts on that node instead of the welcome (an entry the visitor already chose, e.g. a teaser's topic); an `at` the tree does not have takes the recovery exit (below) |
| `choose(id, nodeId?, messageId?)` | waiting; `nodeId` = the menu the reply belongs to (default: the waiting menu). Any menu of the transcript: its branch runs at the bottom of the conversation (history is never rewritten). `messageId`: the menu message the reply was pressed on, recorded on the pick (`ChatMessage.menuMessageId`: a menu node shown twice, the root again after « Anything else? », marks the right copy; the widget always passes it) | a reply that menu never showed, a reply whose `when` is false now (`cannot be picked now`), a node that is not a menu, a `messageId` that never showed the reply |
| `type(text)` | `state.canType` | not allowed (blocked included), text over `CHAT_ROUTE.TEXT_MAX` (300); a prompt or a propose step without the engine's `router`; a failed router call (rethrown, the status back to `waiting`); empty text is a no-op |
| `rate(value, messageId?)` | an answer exists (`isChatAnswer`), any status; `messageId` = any answer of the transcript (default the latest) | no answer yet, a message that is not an answer, another value than `'up'` / `'down'` / `null` |
| `rateStored(value, message)` | any status: an answer of another conversation, shown read-only (the widget's History, `chatMessagesFromTurns`) | a message that is not an answer, or of the current conversation (use `rate`), another value |
| `snapshot()` | any time | never; `null` unless `waiting` |
| `restore(snapshot)` | `idle` | another tenant, a changed tree (fingerprint), unknown current node, other snapshot version |
| `resume(conversation, { welcome? })` | `idle` | never on the conversation's content: continues a conversation rebuilt from its stored turns (`chatConversationFromTurns`), on any tree (below); `welcome`: the visitor's welcome step then runs below it |
| `restart()` | any time | aborts running resolver/router/search, new `conversationId`, clears transcript and answers, runs the welcome step. Offered to the visitor as the widget header's « New conversation »; the previous conversation's turns stay stored (a signed-in visitor finds it in History) |
| `setFacts(facts)` | any time | replaces facts, recomputes `canType`. A menu already shown keeps its replies: `choose` and typed-text routing check the replies the visitor saw, not their `when` against the new facts (a product added from a result card must not break "Un autre profil", owner 2026-12-01) |

Inputs while status is `running` throw (except `rate`). `getState()` returns the same object until something changes and `subscribe()` follows the `useSyncExternalStore` contract, so any UI can bind to it.

State: `status` (`idle` / `running` / `waiting`), `messages`, `currentNodeId`, `answers` (by prompt or propose node id), `canType` (false for the rest of the conversation once the visitor is blocked), `typingLimitReached`, `ratings` (the visitor's `'up'` / `'down'` by answer message id; unrated answers absent), `disabledChoices` (replies of the transcript's menus that cannot be picked now, by menu node id: their `when` is false, or (a resumed conversation's menu) their node or reply left the tree), `conversationId`.

A visitor message carries `saved: true` once the turn recording it is saved: `onTurn` returned a promise that resolved, or returned nothing (saved at once). A rejected promise leaves it unsaved (the sink reports the failure). Renderers show it as ticks (`saved`, then answered once a bot message follows).

### Answer rating (👍 / 👎)

Every answer can be rated, wherever it sits in the conversation, past conversations opened from History included (owner 2026-12-05, D8: "we need to know what was poor, whichever spot it had"). An answer is every bot message the visitor sees: text, menu, cards or error (`isChatAnswer`, pure; owner 2026-12-05: "thumbs up/down everywhere", rating only some messages told the visitor which were scripted). `rate(value, messageId?)` rates that answer (default: the latest one): `'up'` 👍, `'down'` 👎, `null` clears it; a new rating of the same answer replaces the previous one, the same value again changes nothing. It emits a user turn on that answer's node, `L0`, no outputs and no visitor message: `input.rating`, `input.ratedSeq` (the rated bot turn's `seq`) and, for an answer of another visit or conversation, `input.ratedConversationId` (`rateStored(value, message)` rates an answer of a past conversation shown read-only: the same turn, in the current conversation). Each message carries the visit that recorded it (`ChatMessage.conversationId`, with `seq`). The window shows the pair on every answer (section 9). No question, no "why", no thanks message. It replaced the end rating (CSAT, owner 2026-12-04, D4): stored `input.csat` turns stay readable as history, never written, not counted in the ratings.

### Resume a stored conversation

`chatConversationFromTurns(turns, tree)` (pure, `@donotdev/ai/chatbot`) rebuilds a conversation from its stored turns (`ChatHistoryTurn`, one conversation): the messages (`chatMessagesFromTurns`), the same `conversationId`, the next `seq` (after the highest stored), the current step (the node of the latest bot turn, the typed-text replies aside since they never move the visitor (`CHAT_STAYING_NODES`: `@outOfScope`, `@unclear`, `@goodbye`, `@thanks`, `@isAI`, `@joke`, `@abuse`, `@blocked`); null when the tree no longer has it), the answers (a prompt's from its answer turn, a propose step's first and latest on-topic descriptions), the visited nodes (every bot turn's), the typed count (typed texts outside a prompt or propose step) and the ratings (the latest per rated answer of this conversation). `engine.resume(conversation, { welcome })` on an `idle` engine continues it, `waiting`: no node runs and no turn is emitted; with `welcome` the visitor's welcome step then runs below the transcript (the published bot's sign-in, section 10). Unlike `restore`, it takes any tree: a menu whose node or reply left the tree shows that reply disabled (`disabledChoices`), a step the tree lacks leaves no current step.

`chatMessagesFromTurns(turns)` (pure) redraws stored turns as messages: bot texts, menus and cards as stored, verbatim (section 5: each text shows its `rendered`, whatever the tree became), picks as marks on their menu, typed texts as the visitor's bubbles; a rating draws nothing but its rated answer carries it (`ChatMessage.rating`, the latest). Ids are stable (`turn:<conversation>:<seq>`), oldest first. The widget's History shows a past conversation with it, read-only.

### Snapshot and restore

`engine.snapshot()` returns the settled conversation as JSON (`ChatEngineSnapshot`, version 3: the conversation (`ChatConversationState`: conversation id, last `seq`, messages, current node, answers, visited nodes, typed count, answer ratings) plus tenant id and tree fingerprint; an older version is refused and a new conversation starts); `null` while `idle` or `running`. `engine.restore(snapshot)` on an `idle` engine resumes it: no node runs, no turn is emitted, later turns continue the numbering. Any change to the tree changes its fingerprint and voids older snapshots (restore throws). The published bot keeps a guest's conversation this way in the browser (the bot's store, section 10).

Failures are loud: a missing resolver, a missing action handler, a propose step without the engine's `router` or `propose`, or a loop (more than `maxSteps`, default 50, nodes in one run) throws; the conversation waits.

**A missing node never crashes the chat.** A jump to a node the tree does not have (a start node the app or a teaser passes, a step renamed or deleted in the editor, a part the audience's cut removed; from a `next`, a menu choice, the router's target or a lookup's `next`) is reported once per node through `handleError` (bot, missing node id, where the jump came from), then the conversation goes to the fallback (Model, top): the tree's `fallback`; else, with a hand-over to a person (engine config `contactAction`, the action's name; the published bot passes its contract's first `handoff` action), `@contact`'s offer (`@action:@contact`: `replies.contact` and the hand-over button); else « I can't go further here » (`ai:chatbot.recovery.text`, `@recovery:end`) alone; the conversation waits. These steps are the engine's own (`CHAT_RECOVERY_NODES`: `@contact`, its offer `@action:@contact`, `@recovery:end`, and the typed-text replies `@outOfScope`, `@unclear`, `@goodbye`, `@thanks`, `@isAI`, `@joke`, `@abuse`, `@blocked` (below); their turns carry those node ids). Breaking (2026-12-08): `@recovery` and `@recovery:contact` are gone (old turns render from their stored `rendered` text). To keep app-referenced ids from disappearing, declare them in the contract (`nodes`, section 10): publishing is blocked while the tree lacks one (`missingNode`).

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

Pass `signal` to every fetch and model call: `restart()` aborts it and the result is ignored. If a resolver throws, the engine runs the node's `onError` (the tree owns its error copy), else the tree's `fallback`. The failed attempt is recorded as a turn with no outputs and no cost.

### Actions

`actions[name]` is `(payload, ctx) => void | Promise<void>`: open a sheet, open the cart, navigate. The action is also emitted as an `{ type: 'action' }` output so a voice channel can announce it.

### Router (typed text)

`router({ text, candidates, facts, ... })` returns `{ target, confidence, cost? }` (`confidence`: 0-1, `null` for `blocked` or a router that has none; stored with `target` on the user turn, `input.route`, section 5). ONE typed-text path, the same rules everywhere (Model, top). Candidates are intents only (owner 2026-12-08: a button is only pressed), in order: the waiting step itself when the current step is a `prompt` or `propose` (`step:<nodeId>`, its `intent`: drilling down inside an intent's flow), the tree's intents whose `when` holds (`intent:<id>`), then the reserved intents (`intent:greeting` ... `intent:contact`, meanings `ai:chatbot.intents.<id>`). A menu on screen adds none. Breaking (2026-12-08): the menu-reply candidates (`choice:<menu>:<reply>`) and `ChatChoice.intent` are gone. The router always offers Jev the three reserved answers too: `target` is a candidate id, `CHAT_ROUTE.OUT_OF_SCOPE`, `CHAT_ROUTE.UNCLEAR`, `CHAT_ROUTE.ABUSE`, or `CHAT_ROUTE.BLOCKED` (the server's: a blocked caller). Outcomes:

| Router target | Engine |
|---|---|
| the step's own candidate, or a candidate whose `next` is the current waiting step | on topic: a `prompt` stores `answers[nodeId][answer]` (also on the user turn, `input.answers`), then `next`; a `propose` step runs its search (section 2) |
| another candidate | that topic: its `next` runs (an action step there shows its offer, never runs) |
| `intent:greeting` | the visitor's welcome step runs again |
| `intent:contact` | `@contact`'s offer (`CHAT_RECOVERY_NODES.CONTACT_OFFER`: `replies.contact` and the hand-over button); the visitor stays |
| `intent:goodbye`, `intent:thanks`, `intent:isAI`, `intent:joke` | the engine's reply step (`@goodbye`, `@thanks`, `@isAI`: its line then the scope lines, `@joke`: its joke, `ai:chatbot.replies.jokeScope`, then the scope lines); the visitor stays |
| `outOfScope` (or an id that is no candidate) | the engine's `@outOfScope` step (`ai:chatbot.replies.outOfScope`, the tree's `scope` lines, and the hand-over button when `contactAction` is set); the visitor stays: `currentNodeId` is unchanged, a waiting step keeps waiting, a menu stays the live menu |
| `unclear` | the engine's `@unclear` step (`ai:chatbot.replies.unclear`, and the hand-over button when `contactAction` is set); the visitor stays; the route function counts it (section 11) |
| `abuse` | the engine's `@abuse` step (`ai:chatbot.abuse.text`, « please stay courteous »); the visitor stays; the route function counts it (section 11) |
| `blocked` | the engine's `@blocked` step (`ai:chatbot.blocked.text`), then the fallback (the tree's, else `@contact`'s offer when `contactAction` is set); `canType` is false for the rest of the conversation (until a restart: the server keeps answering `blocked`) |

Reply lines: a tree's `replies.<id>` replaces the framework's `ai:chatbot.replies.<id>` (section 2); the reply steps (`CHAT_REPLY_NODES`) and `@abuse` / `@blocked` never move the visitor (`CHAT_STAYING_NODES`).

Gating: typing outside a waiting step needs `freeText.when` and counts toward `freeText.maxMessages` (every outcome included); a waiting `prompt` / `propose` is always open and not counted. A message is at most `CHAT_ROUTE.TEXT_MAX`. The user turn records the router's cost (`L3`, else `L0`). A failed router call rethrows, records the user turn and the status is back to `waiting` (the widget puts the text back); a step without the router fails loud. Breaking (2026-12-06): `null` targets, `CHAT_ROUTE.NONE` / `REPHRASE`, the `rephrase` input and `freeText.fallback` are gone; the candidate ids `prompt:<id>` / `propose:<id>` are `step:<id>`. Breaking (2026-12-08): « Did you mean » is gone: `suggestions`, `CHAT_ROUTE.SUGGEST_MIN` / `SUGGEST_MAX`, `CHAT_SUGGESTION_NODE` (`@suggest`), the « refine » step (`@refine`) and `ai:chatbot.refine.text` / `suggest.text` are removed; a stored `@suggest` reply shows disabled. The router can be keywords, embeddings or a small model; its cost is recorded on the user turn. `createChatRouter(call, translate)` is the published bot's (the route function, section 11); `createChatProposer(call, language, sources)` its propose function (the proposals function, the contract source's card kinds).

---

## 5. Turn records

`onTurn` fires once per user step and once per bot node, in order, with a 1-based `seq` per conversation.

```typescript
{
  conversationId, tenantId, treeVersion?, seq, at, channel, actor: 'bot' | 'user',
  nodeId, level: 'L0' | 'L1' | 'L2' | 'L3',
  input?: { choiceId?, text?, route?, answers?, rating?, ratedSeq? },   // user turns
  outputs?: ChatOutput[],                   // what was shown, verbatim (below)
  cost?: { provider, model, inputTokens, outputTokens, usd },
}
```

**Verbatim** (owner 2026-12-08). Each stored turn keeps what the visitor actually saw, so a conversation is auditable and reads the same everywhere: across audiences, releases and rotations. The widget stores every displayed text with a `rendered` string next to its key (`ChatOutputText`: `{ key, params?, rendered }`), in the turn's language with that moment's live values: each `text` and `error` line, the `pending` line, each `choices` label (`renderChatOutputs(outputs, translate)`, applied to every turn the widget hands `onTurn`). A pick stores the label tapped as it showed (`{ type: 'text', text }`, a stored menu's verbatim one). `userText` is verbatim already, `cards.items` a snapshot already; `action` is not displayed. Engine messages stay keys (they render live). Reading storage (`parseChatStoredTurn`, `parseChatHistoryTurn`, `parseChatConversationSummary`: `storedChatOutputs`), each text shows its `rendered`; a text stored without one (before 2026-12-08) shows `ai:chatbot.history.unavailable` (`CHAT_HISTORY_UNAVAILABLE`). So the conversation rebuilt from turns (a sign-in continuation, a reload), History and the admin conversation view show the stored texts. Ids stay the source of truth for anything actionable: a reply of a stored menu on the live step acts on its `id`, and `disabledChoices` is computed from the tree as before. `translateChatText(t, text, params)` returns `rendered` when the text has one.

`treeVersion` is the published tree version that produced the turn (`ChatTenant.treeVersion`, set by `chatTenantFromDocument` from `document.version`, section 10); absent for a code-defined tenant.

**Routing** (owner 2026-12-08, for review). A typed message's turn stores how the router read it: `input.route` (`ChatRouting`: `{ target: string; confidence: number | null }`), the router's answer (a candidate id such as `intent:thanks` or `step:ask`, or `outOfScope`, `unclear`, `abuse`, `blocked`) and Jev's confidence in the answer it chose (under `CHAT_ROUTE.MIN_CONFIDENCE` the target is `outOfScope` with Jev's low confidence; `null` for `blocked`, the server's decision, not a model answer). It lives in the `input` JSON column: no migration. A failed router call stores no `route`. The admin conversation view shows it after the text: « salut ça va → greeting (0.94) », « again → blocked ».

Levels: bot turns carry `node.level ?? 'L0'` (or the resolver's override). Choice turns are `L0`; a typed-text turn is `L3` when the router reported a cost, else `L0`.

A rating turn (`engine.rate`) is a user turn on the rated message's node, `L0`, no outputs: `input.rating` (`'up'` / `'down'` / `null` when cleared), `input.ratedSeq` and, when the answer is of a past conversation opened from History (`engine.rateStored`), `input.ratedConversationId`; the latest one per rated turn (conversation and `seq`) wins, also across conversations, and counts in the rated answer's conversation. Stored turns are parsed shape-only, except what the statistics count: `input.rating` with a positive integer `input.ratedSeq` (and a text `ratedConversationId`), and the former end rating's `input.csat.score` (1-3; written before 2026-12-04, read as history). Stored turns may carry the former `ended` flag; nothing reads it.

A turn as stored (`ChatTurnRow`, one `chatbot_turns` row) adds what the bot knows: `page`, `language`, the release's `audience`, and the turn context `entry` (`launcher`, `teaser`, or `link` for anything else such as `openChat()`) and `device` (`phone` in the compact layout, else `desktop`; `ChatWidgetProps.onTurn(turn, context)`). The key of a turn is (`conversationId`, `seq`), a database unique index: a duplicate is refused (`already-exists`). The stored turn is then read back (the visitor's own, owner rule): the same turn (actor, node, time) is a retried batch's and counts as saved; another turn means a second device of the same account wrote that number first (`ERROR_CODES.CONFLICT`, section 10). A turn the visitor cannot read back (a guest's) counts as saved.

### Conversations (computed from the turns)

There is no conversation table: `chatConversationsFromTurns(turns)` (pure, `@donotdev/ai/chatbot`) computes one `ChatStoredConversation` per conversation from its turns when the admin reads them: `conversationId`, `tenantId`, `treeVersion` (latest), `audience` (the level of the release that served it; null for turns stored before audiences), `language`, `channel`, `entry`, `firstPage`, `device`, `startedAt`, `lastAt`, `turnCount`, `typedCount`, `outcome` (+ `outcomeAction`), `ratingsUp`, `ratingsDown`, `costUsd`, and the login (`userId`). **Outcome rule (the only one):** an action output ran: `action`, `outcomeAction` = the latest action that ran; else a bot turn follows a visitor input (a pick or a typed text; not a rating): `answered`; else `abandoned`. A hand-off is an `action` whose name is a contract action flagged `handoff: true`. `ratingsUp` / `ratingsDown` count the answers of the conversation rated 👍 / 👎 (latest rating per answer). A conversation is one thread, not a visit: every turn under its id, however far apart, until « New » or an audience change (section 2); one that started before the period read counts from the turns of the period.

### Operator analytics

`summarizeChatTurns(turns, { handoffActions, unmatchedLimit })` (pure, `@donotdev/ai/chatbot`) turns stored records of any number of conversations into a dashboard summary: conversations, turns, bot turns per level, model calls and cost, most visited nodes, typed messages and the unmatched ones (answered by `@outOfScope` or `@unclear`, newest first: what the tree does not cover yet), actions run, conversations handed to a human (`handoffActions`), answer ratings (`ratings { up, down }`; per step in `nodes[].up` / `.down`, the rated turn's node; the latest rating per answer counts, former end ratings not). Outcomes, ratings per conversation and the audience / device / entry / version breakdowns come from the conversations (`chatConversationsFromTurns`): `summarizeChatConversations(conversations, { handoffActions, downLimit })` (pure): `conversations`, `answered`, `handoff`, `action`, `abandoned`, `ratings { up, down, downConversations }` (the conversations with a 👎, newest first, default 50), `costUsd`, and `by.audience` / `by.device` / `by.entry` / `by.version` (outcome counts per value, largest first).

```typescript
const summary = summarizeChatTurns(rows, { handoffActions: ['contactSupport'] });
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

Nodes replace same-id base nodes (`null` removes), `welcome`/`intents`/`scope`/`replies` replace when given, `freeText: null` removes the policy, `config` is shallow-merged, `namespace` overrides, `id` is the overlay's. A tenant store later loads base and overlay by id; the tree stays plain data.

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

The second argument is any part of the host contract (`ChatTreeContractCheck` = `Partial<ChatHostContract>`, section 10); each part given is checked. Checks: version, a welcome step (`noWelcome`; each entry a target, `missingTarget` from `welcome`), every node reference, menus with more than `CHAT_LIST_ROWS_MAX` (10) buttons (`menuRows`, WhatsApp's list limit), duplicate choice ids, action and lookup (resolver) names, facts read by conditions (`undeclaredFact`; `channel` and `visited:<node>` are the engine's, `audience` the session's), `L0` resolve nodes, a prompt without an `intent` (`promptIntent`), a `generate` step (`generateInstructions`, `generateTier`, `generateFromButton`), the fallback (`missingTarget` from `fallback`, `fallbackAction`), the hand-over (a step running a `handoff` action, `handoffNode`; a reply to `@contact` with its own label, `contactChoiceLabel`; any other reply without one, `choiceLabel`), typing (a tree that takes typed text needs `scope`, `noScope`, and, when actions are checked, a hand-over action, `handoff: true`, `noHandoff`; an intent id never reserved, `reservedIntent`; `replies` keys of `CHAT_REPLIES` with lines, `reply`; scope and reply lines checked like node lines), malformed conditions on buttons and node lines (`invalidCondition`, `isValidCondition`: known operator, a fact name, a value of the operator's type, a level of `CHAT_AUDIENCES` for `audience`).

`validateTreeIssues(tree, contract)` returns the same problems as `{ code, params, message, nodeId?, audience? }`: `nodeId` ties a problem to its node (absent for version, welcome, intents, free text), `audience` to an audience's cut tree, `code` + `params` let a UI translate it (`ChatTreeIssueCode`; the editor uses `ai:chatbotEditor.issue.<code>`, prefixed by `chatbotEditor.issueAudience` for a cut). `validateChatTreeDocument(document, contract = document.contract)` adds, for a document (section 10), every tree text without a non-empty text in a language of the document (`missingText`), every `{{placeholder}}` of a tree text that is neither a contract live value nor one of that text's own `params` (`unknownPlaceholder`, when `contract.params` is given), every message key no step uses and no lookup declares (`unreferencedText`, when `contract.lookups` is given; `findUnreferencedChatTexts`), every button title (menu choice label) longer than `CHAT_BUTTON_TITLE_MAX` (40: two lines in a reply button) characters in a language (`buttonTitle`, WhatsApp's reply-button limit: shorten the text), every node id the app's code jumps to (`contract.nodes`) that the full tree lacks (`missingNode`, publish-blocking; never checked on an audience's cut, which may drop it) and, with a full contract, the contract's own problems and each used audience's cut's (`validateChatAudiences`). Quoted `ns:key` texts are not checked.

---

## 8. Voice-ready outputs

Outputs are channel-neutral: `text`, `userText`, `choices`, `cards`, `action`, `pending`, `error`. Web renders bubbles, buttons and cards. Voice speaks `text`, reads the `choices`, and announces `action`. Keep tree text short and speakable, and put app-specific rendering in `cards.kind`. The `channel` fact lets a root or a choice differ per channel.

---

## 9. Widget

`ChatWidget` (`@donotdev/ai/chatbot/react`) is the web renderer of the engine for one tenant (no AI SDK): the published bot (`ChatBot`, mounted by the framework from the config, section 11) renders it with the registered host's `widget` options; a code-defined tenant mounts it directly. Either way its engine is attached to the bot's store, so `useChatbot(key)` reads it (one bot per app). Mounted directly, the page bundle carries the launcher, the engine and the teaser; the panel (`ChatWindow`) loads on the first open (`React.lazy`, prefetched when the visitor points at or focuses the launcher). `launcher={false}` (what the framework's `ChatBot` passes): no launcher is rendered, the widget hands its busy state and teaser to the launcher mounted elsewhere (the bot's store: `busy`, `teaser`) and renders the panel only. A launcher avatar (a bottom-end `Floating`: its offsets, and the page keeps keyboard focus clear of it, WCAG 2.4.12 / C43) opens a chat panel; the first open starts the conversation. A small speech bubble with three dots sits on the launcher's bottom-start corner (decorative; `--accent`, its dots `--accent-foreground`), so an avatar launcher still reads as a chat. The window is WhatsApp's (owner, 2026-11-30): header = avatar, title on one line (ellipsis), a status line under it (`online`, always: while the bot works only the typing dots in the conversation show), then small icon buttons with no gap: History (a clock icon, only with `history`: a signed-in visitor of the published bot), « New conversation » (a square-pen icon), "Download the conversation" (only with `transcript`, opt-in) and "Close" (36px targets: 108px for History · New · Close, 72px for a guest's New · Close); no AI notice besides the title. The transcript sits on a plain wallpaper (`--chat-wallpaper`); header and typing bar share the panel's surface (`--popover`), no divider. The teaser wraps long labels (Button `wrap`). Phone (below the framework's tablet breakpoint, `BREAKPOINT_THRESHOLDS.tablet`, 768px): a full-screen modal dialog (page behind hidden from assistive technology, scroll-locked and unreachable, focus kept inside, Escape closes, focus back to the launcher; safe-area insets respected). Wider: a 24rem (`--panel-width-lg`) non-modal dialog docked flush to the viewport's end and bottom edges, against the scrollbar (no gap: a strip of page left visible beside or under it reads as part of the chat; only the top-start corner is rounded) in the launcher's corner (the launcher hides while it is open; the page stays usable), a non-modal sheet that stays open beside the page until the visitor closes it (W5b, owner 2026-12-05, as Intercom and HubSpot: clicks and focus on the page keep it, `SheetContentPrimitive` `dismissOnOutside={false}`; navigation keeps it too, `setDocked`), closed by × or Escape, Escape also with focus on a page element (WCAG 2.4.11 Focus Not Obscured (Minimum): persistent content the visitor opened may cover a focused element only when it can be dismissed without moving focus; the conversation is kept). Both are Radix Dialog, the primitive of every framework sheet and dialog, never a native `<dialog>`.

**Shell.** What the window takes from its host page is behind one interface, `ChatShell` (owner decision P3: a standalone embed later only swaps it): the open state (`useOpen`, `setOpen`), the launcher's dock (`Dock`) and the i18n instance (`useTranslation`). `donotdevChatShell` is the default (no provider needed): the overlay store, a bottom-end `Floating`, the app's `useTranslation`. `ChatShellProvider` gives another shell to the chat below it.

**Open state and layering.** In a donotdev app the open state is the overlay store's `isChatOpen` (`useOverlayStore` from `@donotdev/core`: `openChat()`, `closeChat()`), one chat per app. The chat gives way to everything else, so it never stacks with another overlay: opening a modal, a sheet or the command dialog through the store closes it, navigation closes it (`closeAll`) on a phone, while the docked desktop panel stays open beside the new page (owner 2026-12-01: a result opened from the chat keeps the conversation beside it; the widget tells the store through its shell, `setDocked`, overlay store `isChatDocked` / `setChatDocked`), and every chat action closes it before its handler runs (an action hands the visitor to the app: a sheet, a page, the mail app). The conversation is kept; one tap on the launcher reopens it as it was.

Layout is a messaging app's: the bot's bubbles on the start side, the visitor's on the end side, looks from theme tokens only (corners use the theme's floating radius, the speaker's corner is square); every menu keeps its answer buttons, one per row on the visitor's side, and stays answerable once answered (D5): it folds to its latest pick (« ✓ No, I'm just looking ») with a small « Change answer » link that opens it again (W4), and the pick adds no visitor bubble; guided questions sit on the visitor's side and stay visible, disabled, after submit. The launcher is page code: in the server HTML and the hydration pass (an in-place bottom-end `Floating`, same output on both: no pop-in, no Suspense). The panel is client-only and portalled to `<body>`: fixed on screen whatever the page's transforms, nothing rendered on the server (no hydration mismatch).

```tsx
import { ChatWidget } from '@donotdev/ai/chatbot/react';

<ChatWidget
  tenant={shopTenant}
  facts={{ signedIn, orderCount }}
  resolvers={{ orderStatus, recommend }}
  actions={{ openCart: () => openCartSheet() }}
  router={router}
  title={{ key: 'title' }}                 // tenant namespace; default ai:chatbot.defaults.title (the only AI notice)
  launcherLabel={{ key: 'launcher' }}
  avatar={({ speaking, open }) => <ShopAvatar animated={speaking} />}
  cards={{ order: OrderCard }}             // one renderer per `cards` kind
  teaser={{ text: { key: 'teaser' }, delayMs: 8000, start: 'advise.ask' }}   // proactive bubble, optional; start = its topic
  onError={(error) => report(error)}
/>
```

| Prop | Meaning |
|------|---------|
| engine config (`tenant`, `facts`, `resolvers`, `actions`, `router`, `propose`, `onTurn`, ...) | Same as `createChatEngine`, without `channel` (always `'web'`). The engine is the bot's store's (`useChatbotStore`, one per bot: its tenant id), never the mount's: created once per tenant tree, it outlives the widget (a remount, another layout's client tree, React's development double effects or the panel's Suspense shows the same conversation and reopens nothing). `tenant` (its tree), `contactAction` and the ids are read when the store creates it; `facts` on every render; the callbacks (`resolvers`, `actions`, `router`, `propose`, `onTurn`) are the latest render's. `onTurn(turn, context)` may return a promise resolved once the turn is saved: the visitor's bubble then shows its tick (the published bot returns its turn queue's) |
| `conversation` | `ChatConversationSource` (a store option): where the bot's conversation comes from. `open()` runs once per engine, when the store creates it (never per mount), and resolves the conversation to continue (`ChatResume`: `{ snapshot }` restored with `engine.restore`, or `{ conversation, welcome? }` continued with `engine.resume`) or null (the first open starts a new one); while it runs the panel shows only the typing dots and the conversation does not start. `keep(snapshot)` (optional) receives every settled state (`engine.snapshot()`), and null right after a restart (« New conversation »): the copy of the conversation left is dropped before the new one settles. A failed `open` is logged and a new conversation starts. Absent: each new engine starts a new conversation. The published bot sets it (section 10, Conversations); a code-defined tenant may leave it out |
| `history` | `ChatbotHistory` (`@donotdev/core`): the visitor's past conversations, for the header's History panel. `list()` resolves their summaries, newest first (`ChatConversationSummary`, `@donotdev/core`: conversation id, start and last times, last audience, opening line); the panel leaves the current conversation out and shows at most `CHAT_HISTORY_CONVERSATIONS_MAX` (5). `read(conversationId)` resolves one conversation's messages (`chatMessagesFromTurns`), loaded only when the visitor opens it. Absent: no History button. The published bot sets it for a signed-in visitor |
| `onNewConversation` | `() => Promise<void>` (a store option): runs when the visitor presses « New conversation », awaited before `engine.restart()`. The published bot saves its queued turns there (`ChatTurnQueue.flush`: turns are kept, never dropped). A rejection is reported like an engine error (`onError`) and the conversation does not restart |
| `params` | Live values of tenant texts by placeholder name (`{ minimum: formatPrice(30), carriers: ['DHL', 'UPS'] }`; a list feeds `{{carriers, list(type: disjunction)}}`). Every tenant text the widget shows (messages, buttons, teaser, header, transcript) is translated with `{ ...params, ...text.params }` (the tree wins). Read on every render: a change updates the texts, never restarts the conversation |
| `title`, `launcherLabel` | `ChatText` in the tenant namespace (`ns:key` quotes another). Defaults: `ai:chatbot.defaults.title` / `.launcher`. The title is the only AI notice (owner W8: no subtitle, no system message, no bubble saying "I am an AI"): name the bot as one. The former `disclosure` prop and `ai:chatbot.defaults.disclosure` are removed |
| `avatar` | `({ speaking, open, placement, t }) => ReactNode` (`t` translates a key, `ns:key` quotes another namespace, also in the server HTML); drawn in the launcher and the header (`placement: 'launcher' \| 'header'`; the `launcher` one also draws the large avatar of the panel's welcome layout, never on screen with the launcher): give each its own DOM ids; `speaking` is true while a node runs. Default: the framework's bot icon |
| `busy` | A new visitor's tree is loading, or busy after a user change (`userChangeDelayMs`) (set by `ChatBot`, which keeps the last tree on screen with the facts it was shown for): launcher disabled with `aria-busy` and animated dots, open panel shows the typing dots and takes no input |
| `headless` | Run the engine and render nothing (the app's UI uses `useChatbot`, and starts the conversation itself once `conversation.open` settled and nothing was resumed: `status` still `idle`). Default false; the published bot sets it from `appConfig.ai.chatbot.ui: 'headless'` |
| `cards` | `Record<kind, ComponentType<{ item }>>` (a renderer that needs the bot reads `useChatbot`). A `cards` output with no renderer throws |
| `teaser` | `{ text: ChatText, delayMs }`: proactive bubble above the launcher `delayMs` after mount, at most once per browser session (`sessionStorage` key `dndev-chatbot-teaser`, one bot per app), never once a conversation exists (started or restored). Click opens the panel; its close button dismisses it. `start` (optional node id): the conversation starts on the topic the bubble offers (`engine.start(start)`) instead of the general welcome, so the visitor never asks twice |
| `defaultOpen` | Open on mount. To open from anywhere (a "Help" button): `useOverlayStore.getState().openChat()`; to react to it: `useOverlay('isChatOpen')` |
| `dictation` | The typing bar's round button is a mic while the field is empty; pressed, it listens (stop icon) and the words show live in the field (interim results), then the button is send. On-device recognition only (`SpeechRecognition` with `processLocally`: no audio leaves the device; the language pack downloads on first use). Where the browser has the API; on-device support is checked on the first press (never on open: the check crashed headless Chromium), and a device that cannot gets a short notice and a send button. Default true |
| `transcript` | "Download the conversation" icon button in the header, saving a plain-text transcript (texts, typed messages, result counts), named after the title and the day (`transcriptFileName`: `assistant-2026-12-01.txt`, never an internal id). Opt-in, for support-style bots whose users keep conversations as records. Default false (breaking 2026-12-07: it was true) |
| `onError` | Every engine call error (invalid input, loop, missing handler) is logged with `console.error` and passed here |

Behaviour (WhatsApp is the reference):
- **Bubbles.** The bot's on the start side in `--chat-bubble-in` (default a light `--accent` tint, the brand's colour), the visitor's on the end side in `--chat-bubble-out` (default `--card`, neutral), each with a soft `--shadow-sm`. Consecutive messages of one sender are grouped (small gap; the tail, a square top corner and a small nib on the sender's side, only on the group's first bubble). Each bubble has its time inside, bottom end, small and muted; the visitor's have ticks: a clock until the turn is saved (`ChatMessage.saved`), ✓ saved, ✓✓ (brand colour) once a bot message followed. No day pills (owner 2026-12-07). Messages are anchored to the bottom of the log (no void above the typing bar); typing dots (small, muted) show while the bot works and before every new bot message: a bot message never appears instantly, the dots show for its typing time first, 1-3 s by the length of its text (`CHAT_PACE`: 600 ms + 15 ms a character, kept between 1 and 3 s; owner decision 2026-12-02, after Gnewuch et al., ECIS 2018), the time a lookup or an AI answer already took counted, so a slow answer waits no more; while a message waits, its replies, sending and the live announcement wait too; a restored conversation shows at once; only the web window paces, the engine and other channels (MCP, a headless UI) stay instant, and a message that does something (an `action` output: the login sheet, the cart, a hand-over) shows at once with what it opens, with everything before it, never behind the dots (owner 2026-12-02; decided by the message's outputs, no prop, no tree setting) (a lookup's pending line shows them in its bubble; the `pending` text itself is visually hidden, read by screen assistants only). The log opens on the latest message (every open, reopening included), pinned to the bottom: it keeps the latest message in view while content grows (images loading, result cards, a late lookup, the typing field growing, `ResizeObserver`) until the visitor scrolls up (only a scroll up unpins it; reaching the bottom pins it again); scrolled up, a round button scrolls back down and new messages no longer pull the view.
- **Choices.** Every menu of the transcript stays answerable (D5, owner 2026-12-04): a reply of an earlier menu runs its branch at the bottom (`choose(choiceId, nodeId)`). An answered menu folds to one line, as tall as one reply (W4, owner 2026-12-05: on UAT two contradicting picks were ticked on one menu and after three turns reply blocks took half the transcript): its latest pick with a check, in the reply colour on the picked tint, and a small « Change answer » link (`chatbot.changeAnswer`) at the end; the link brings the buttons back (focus on the picked one) or, for a list menu, opens its list; a new pick runs its branch at the bottom and folds the menu again. Only the latest pick of a row of replies is ticked (`getChoicePicks`: message id → row `nodeId` → latest choice id, computed from the transcript, so a restored conversation keeps it; a pick lands on the message it names, `menuMessageId`, else on the latest earlier message of its node that showed the reply); « Change answer » is disabled while the bot answers; the out-of-scope reply's hand-over button folds and ticks like a menu reply. The latest, unanswered menu stays open. A reply whose `when` is false now shows disabled (muted text, no pointer). Replies wait while the bot runs. Up to `CHAT_REPLY_BUTTONS_MAX` (3): reply buttons attached under the bot's bubble (stacked, full bubble width, on the visitor's neutral surface `--chat-reply-background` under the bot's tinted text: they are the visitor's answers, owner 2026-12-02; brand-coloured text, hairline separators); a bubble carrying reply buttons takes the full row width, however short its text, so every menu bubble is as wide as the others. More: one "See options" button opening a list sheet inside the panel (focus trapped, Escape closes the list only), one row per choice. Cards: stacked under the message at the conversation's full width (owner 2026-12-01: dense results using the width), one per row, at most `CHAT_CARDS_MAX` (10); never a side scroll (owner 2026-11-30: a carousel hides the second and third result). A card renderer should draw a compact row (thumbnail, name, details), not a tall cover card; a linked row passes `clickable={false}` to its `Card` (the link stays, the tile hover goes: no lift in a list of results, owner 2026-12-01).
- **Typing bar.** Always there (WhatsApp: the panel always has its bottom). Typing is open when `canType`; a prompt or propose step opens it whatever `freeText` says; a blocked visitor's stays closed for the rest of the conversation. Otherwise the field and its button are disabled, the placeholder saying why in a few words (`typeClosed`, "Choose an answer above"). While the bot works the bar keeps its state (text typed meanwhile waits, sending waits for the bot). A sent message leaves the field at once (the bubble is the feedback); if the send fails, the text comes back. The bar and the header share `--chat-bar`; the pill is `--card` on it. A pill field (fully rounded, no border of its own, one focus ring on the pill, never on a disabled field: if the field closes while focused, the focus moves to the log region, not the panel frame, sized when it appears, no scrollbar until five lines, never resized by hand) and one round brand button outside it, filled in `--accent`: mic (field empty and dictation available), send (text), stop (dictating). Desktop: Enter sends, Shift+Enter adds a line; touch screens (`(pointer: coarse)`): Enter adds a line, the button sends. `maxLength` is the framework's `CHAT_ROUTE.TEXT_MAX` (300) for every typed text; the `count/max` counter shows only from 80 %. Its start edge lines up with the bubbles.
- **No message actions** (owner 2026-12-01, C11b). A bubble has no menu, no chevron, no long-press and no captured right click: its text is plain selectable text, so the browser's copy and the phone's text selection work, and screen readers get every message from the log.
- **👎 / 👍.** On every bot message (`isChatAnswer`, menus included), a past conversation opened from History included: two bare icons, small and muted (14px glyphs in 24px targets, the time's colour, the first lined up with the text; the picked one filled in the brand colour), on the answer's last bubble's bottom line, at the start; the time sits at the end of that line (owner sketch 2026-12-05, D8: no pill, no extra width); a message without a text bubble (a menu or cards alone) has the pair on its own line under it. 24px targets (`aria-pressed`, labels `chatbot.rating.down` / `.up`, group `chatbot.rating.label`); the active one in the brand colour, tapped again it clears the rating. No question, no thanks message (D4, owner 2026-12-04).
- **Welcome layout (W7, owner 2026-12-05, after Convi).** Until the visitor acts in the conversation (no pick or typed message: `isWelcomeState`; the bot's messages so far text and replies only), the log shows an opening screen instead of bubbles, centred, on the phone (full screen) and the docked panel alike: the host's avatar large (its `launcher` placement: the launcher is never on screen with the panel), the bot's name (the window's title), the welcome text, its 👎 / 👍 pair under it, the typing dots while the first message is typed, and the root menu's replies as chips (a wrapping row of pills in `--chat-reply` on `--chat-reply-background`, a reply's touch-target height on the phone, 36px like the header's icon buttons in the docked desktop panel (a pointer, little height), every choice shown, no list sheet; one tab stop, as above). Spacing is compact so a docked desktop panel (about 540px of log under a 120px avatar) and a phone (full height) fit an avatar, a two-part text, the pair and four stacked chips; content that still overflows reads from the top: the log never bottom-follows the welcome (UAT 2026-12-05: it did, the avatar was cut off under the header), and the first pick or typed message goes to the bottom of the transcript. The first tap (or typed message, where typing is open) switches to the normal transcript, where the welcome message is a bubble like any other, its menu folded to the pick. A returning visitor (a resumed conversation with a pick) opens on the transcript; while `conversation.open` runs the log shows only the typing dots (no welcome layout, no transcript), then whichever applies once it settled: no layout jump either way. No app API: built from the avatar, the title and the tree (`ChatWelcome`).
- **No end state** (D3): the conversation waits for the visitor's next pick or message; nothing closes it.
- **New conversation** (owner 2026-12-07). The header's « New conversation » icon (`chatbot.newConversation`, a ghost icon button like Download, no confirmation) starts over: `onNewConversation` first (the published bot saves its queued turns), then `engine.restart()`: a new `conversationId`, the welcome (the welcome layout again), focus back in the panel. Nothing is deleted: the turns stay stored (only admins delete turns: evidence of abuse, research). A signed-in visitor finds the previous conversation in History; a guest's is gone from the tab (`conversation.keep(null)`). Disabled while there is nothing to restart: no visitor message (a pick or a typed text) in the conversation (a rating alone does not count); also while `conversation.open` runs and while a new tree loads (`busy`).
- **History** (owner 2026-12-07; signed-in visitors of the published bot: `history`). The header's History icon (`chatbot.history.open`, a clock) opens the list of the past conversations in the panel (`chatbot.history.title`): at most `CHAT_HISTORY_CONVERSATIONS_MAX` (5), newest first, the current one left out, each a row with its day ("Today", "Yesterday", else the date) and its opening line (the first pick's label as tapped, or the first typed text; a conversation with neither is not listed); read each time the list opens (`history.list`), the typing dots meanwhile; none: `chatbot.history.empty`; a failed read: `chatbot.history.failed`. A row opens that conversation read-only (`history.read`, loaded then): its transcript as it was, verbatim (section 5: the texts it showed, whatever the tree became), no typing (the bar closed, placeholder `chatbot.history.readOnly`), every menu locked, the 👎 / 👍 pairs live (`rateStored`: the rating turn goes into the current conversation, naming the past one). A back arrow at the header's start (`chatbot.history.back`, mirrored in right-to-left) goes back to the current conversation, from the list or from a past conversation; New, Download and Close act on the current conversation as always (New and Download leave History first).
- Escape closes; focus goes into the panel on every open, reopening included (the input, else the log region, with no ring), and later moves only when it was lost (a picked reply unmounted, the input opened): never to a reply button (a second Enter would pick it; Tab reaches the replies), and never to a field on a touch screen (`(pointer: coarse)`: the keyboard would pop over the replies); focus goes back to the launcher on close when it went down with the panel (checked when the panel unmounts, after its exit animation; a sheet or page the chat opened keeps it). A reply button's keyboard focus ring is drawn inside it, nothing outside (no halo past the bubble's edges). **Keyboard (W6, owner 2026-12-05).** Each menu is one tab stop: its replies are the framework `Toolbar` / `ToolbarButton` (`@donotdev/components`, Radix Toolbar: a WAI-ARIA APG toolbar, `role="toolbar"`, named by the menu's question; `orientation="vertical"` for stacked reply buttons, horizontal for the welcome chips; direction from the page language: the framework provider stack gives every Radix root `dir`). Tab lands on the toolbar, which hands the focus to the reply last focused, else the first enabled one; Up / Down (vertical) or Left / Right (horizontal, mirrored in right-to-left) move to the previous / next enabled reply, wrapping at the ends, Home / End to the first / last; disabled replies are skipped. A reopened menu (« Change answer ») puts the focus on its picked reply. A toolbar, not a `group` (no arrow-key contract for screen-reader users), a `menu` (application menus: menuitems, and the reader leaves browse mode) or a `radiogroup` (a reply runs a branch, it is not a value to set). A folded menu's only tab stop is its « Change answer » link; a list menu is its one "See options" button. The chat's icon buttons have no tooltip (a hover title on the header's, the scroll-down and send buttons; their name is their `aria-label`).
- **Teaser and launcher.** The teaser is a bubble in an accent tint (`--chat-teaser`, owner 2026-12-01: visitors read it as the assistant, not page content) with a nib toward the launcher and a small close button; the launcher is lifted by `--chat-launcher-shadow`, `--chat-launcher-shadow-hover` and 2px up while the mouse is on it. The transcript is `role="log"` (one `article` per message, visually hidden speaker heading); one polite live region announces a bot message once its node finished. URLs and e-mail addresses in bot text are links (split from the text, no HTML rendered). Bot messages that arrive while the panel is closed show as an unread count on the launcher (also in its accessible name). On phones the full-screen panel follows `window.visualViewport` (top and height), so the typing field stays above the on-screen keyboard. The only animation is the typing dots (the framework's `bounce` keyframes), which `prefers-reduced-motion` stops.

Framework strings (`busy`, `close`, `newConversation`, `you`, `characterCount`, `newMessage`, `typePlaceholder`, `typeClosed`, `send`, `status.online`/`typing` (the dots' label), `today`, `yesterday` (History rows), `options`, `picked`, `changeAnswer`, `rating.label`/`up`/`down`, `history.unavailable`/`open`/`title`/`back`/`empty`/`failed`/`readOnly`, `scrollDown`, `ticks.*`, `dismissTeaser`, `transcript.*`, `dictation.*`, `unread`, `typingLimit`, `recovery.text`/`contact`, the reserved intents' meanings `intents.*`, and the typed-text replies `replies.*` (`outOfScope`, `unclear`, `goodbye`, `thanks`, `isAI`, `joke`, `jokeScope`), `abuse.text`, `blocked.text`) are in the `ai` namespace under `chatbot`. Tenant text (title, tree copy) is yours, in the tenant namespace; the default header and launcher texts are under `chatbot.defaults`.

Theme tokens (`@donotdev/components` `variables.css`, override in the app theme): `--chat-wallpaper` (default: a light neutral of `--background`), `--chat-bar` (header and typing bar; default `--muted`: keep it distinct from `--card`, the typing pill), `--chat-bubble-in` (the assistant's bubbles; default a light tint of `--accent` on `--card`: it speaks in the brand's colour), `--chat-bubble-out` (the visitor's; default `--card`: neutral, we know nothing of the visitor; owner 2026-12-01) `--chat-reply` (reply buttons' text; default `--accent`), `--chat-reply-background` (reply buttons' surface; default `--chat-bubble-out`: the visitor's answers are neutral, owner 2026-12-02), `--chat-teaser` (the teaser bubble; default a light tint of `--accent` on `--card`), `--chat-panel-border` (the desktop panel's top and start edges, toward the page; default `var(--border-width) solid var(--accent)`, a 2px accent line, owner 2026-12-07: the window never merges with the app behind it; opt out with `none`, or the floating hairline `var(--border-hairline) solid var(--line-2)`; the phone panel is full screen, no border), `--chat-launcher-shadow` / `--chat-launcher-shadow-hover` (the launcher at rest / under the mouse; default `--shadow-md` / `--shadow-xl`: set them when the theme's shadows are too soft to lift a floating button off the page).

### Recipes

**Quote app texts, don't copy them.** A `ChatText` key may name another namespace (`{ key: 'home:faq.payment.answer' }`): the chat answers with the FAQ's own words, one source. Load that namespace before mounting the widget (`useTranslation(['chatbot', 'home'])`, wait for `ready`). Live values go in `params`; a list (`readonly string[]`) feeds i18next's `list` formatter in the visitor's language (`{{carriers, list(type: disjunction)}}`). Inside a tenant text, i18next nesting quotes another text with a lead-in: `"Customs? $t(home:faq.customs.answer)"`. (app setup, no extra widget code)

- **Business hours / offline mode**: pass a fact (`supportOpen: true|false`, computed by the app) and guard the handoff choices with it (`when: { fact: 'supportOpen', op: 'truthy' }`); offline, offer a `prompt` asking how to reach the visitor so the team can reply later.
- **Lead capture**: a `prompt` (« Your e-mail? ») followed by a lookup that checks and stores the answer (`answers[nodeId][answer]`).
- **Identity**: the widget never sends a user id of its own. A published bot's turns carry the login the CRUD layer takes from the session (`createdById`), never an id from the payload.
- **Poor answers**: the turns record `input.rating`; the admin statistics list the conversations with a 👎 (`ChatStats`), a shop dashboard can read the same turns.
- **Typing for everyone**: `freeText.when` without a sign-in condition plus `freeText.maxMessages`. The framework router function (`chatbot-route`) takes guests by default (no session: 10 messages a day per IP, `CHAT_ROUTE.GUEST_RATE_LIMIT`); signed-in visitors 5 a minute per account (`CHAT_ROUTE.RATE_LIMIT`); unclear messages block at the 5th within 24 hours, abuse at the 3rd (counted per account or IP, section 11). **Typing for signed-in visitors only**: a sign-in condition on `freeText.when`, and the app closes the function to guests (`createChatRouteFunction({ ai, guests: false })`, section 11).

The bot is its store's (`useChatbotStore`, `botRuntime.ts`): a widget hands the store its props once per render (`feedChatWidget`; the published bot: `feedChatbot`), and the store creates one engine per tenant tree (the published bot: per visitor, their audience and status, release, language and reload; never per mount), opens the conversation from `conversation` once and keeps it through it, applies the latest options and facts (a fact change never restarts the conversation; a change of the visitor's status is the published bot's user change, section 10), starts the conversation on the panel's first open and translates tenant texts with the live `params` (`translateChatText(t, text, params)`, `@donotdev/core`, is the pure form: the one renderer of bot texts; the widget passes the app's `t`, where the release's texts sit next to the app namespaces a tree may quote, the generate function `chatReleaseTranslator(release)`). The launcher and the panel render from `useChatbot(key)` (section 10, "Headless"), as a custom UI does. `useDictation` (same entry) is the on-device dictation hook, for custom renderers (its `onText` receives the listening session's transcript so far, interim words included, each call replacing the previous one).

---


## 10. Published bots: document, contract, audiences, editor

The tree lives only in the database (no code seed, no locale file): an admin builds and edits it in the visual editor and publishes it, or an agent inserts it once by a data migration (section 11, step 7); visitors run the published version, cut for their audience.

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

Once published, the document is the single source of that namespace: the app ships no locale file for it. Texts quoted from another namespace (`home:faq.answer`) stay there (read-only in the editor). `{{placeholders}}` are filled at runtime from the host's live values: an edit may move them, never drop one. With nothing stored, the editor starts from `createEmptyChatTreeDocument(bot)` (no welcome step, no node, no text, namespace = bot id); there is no copy of any app's tree in code.

### Host contract and host

The only coupling between the bot and its app. The app **declares** the names its tree may use in the config (data, shared by the visitor app and the admin) and **implements** them in one React hook it registers (code):

```typescript
// appConfig.ai.chatbot.contract (ChatHostContract, @donotdev/core)
contract: {
  facts: [{ name: 'cartCount', type: 'number', label: 'shop:chat.facts.cartCount' }],  // who sees a line, a button
  params: [{ name: 'minimum', label: 'shop:chat.params.minimum' }],                     // live values: {{minimum}}
  actions: [{ name: 'openCart' }, { name: 'contactSupport', handoff: true }],          // handoff: counted as "handed to a person"
  lookups: [                                                                            // resolve nodes
    { name: 'orders', texts: ['orders.intro'] },                                        // texts its results show
    { name: 'advise', texts: ['advise.resultBrand', 'advise.resultProducts', 'advise.none'] },
  ],
  cards: [{ name: 'order' }, { name: 'product' }, { name: 'brand' }],
  sources: [{ name: 'products', card: 'product', groupCard: 'brand' }],                 // propose steps' item sources
  nodes: ['orders.start'],                                                  // node ids the app's code jumps to
}
```

- `label`: an i18n key (`ns:key`) the editor translates; absent: the name is shown.
- `facts[].userStatus` (optional): the fact is the visitor's status (a pro application: none, pending, approved, suspended). A change of its value is a user change, like a sign-in or an audience change (Conversations below: busy for `userChangeDelayMs`, then the conversation continues with the tree's welcome). Unmarked facts (cart, page) never are.
- `lookups[].texts`: the keys (the bot's namespace) of the texts a lookup's results show (`{ type: 'text', text: { key: 'advise.resultBrand' } }`). Plural forms belong to their key: declare `advise.resultProducts`, ship `advise.resultProducts_one` / `_other` / `_few`… A release carries them only where a step running that lookup is reachable (a guest never downloads a pro lookup's copy), and the release's contract lists only the lookups its cut runs (`cutChatContract`: a guest release never names a pro lookup's texts either). Every message key must be used by a step or declared by a lookup: otherwise it ships nowhere and publishing is blocked (`unreferencedText`; the editor's "Remove unused texts" removes them). Host texts (widget title, teaser…) live in the app's own namespace (`shop:chat.title`), never in the bot's.
- `nodes` (optional): the node ids the app's code jumps to (a teaser's `start`, a node opened from a page). Publishing is blocked while the full tree lacks one (`missingNode`, shown in the editor like every issue), so an admin cannot rename or delete a step the app needs; at runtime a missing node still never crashes the chat (the engine's recovery exit, section 4).
- `sources` (optional): the item sources of the `propose` steps (server side, the app's proposals function, section 11) and the card kinds their results render with (`card` for each item, `groupCard` for the best group; both among `cards`). A release lists only the sources its cut searches.
- `validateChatContract(contract)`: unique names per part (`contractDuplicate`), source card kinds among `cards` (`contractSourceCard`), no fact the bot sets itself (`channel`, `role`, `tier`, `signedIn`, `visited:*`: `contractReserved`).
- No `contract`: the tree uses the session facts only (a scripted bot needs no host).

The host hook (`ChatbotHost`, `@donotdev/ai`) returns, on every render: `ready` (false while the facts the conversation starts from are not final: the bot waits; the visitor's status is read once it is true), `facts`, `params` (live values as they are: an unset one may be absent, `undefined` or `null`, `ChatHostParams`), `actions`, `lookups` (engine resolvers), `cards` (renderers), and `widget` (the window's presentation: `title`, `teaser`, `uploadImage`, `dictation`, `transcript`, `defaultOpen`; all optional, section 9). `actions` and `lookups` are read once when the engine is created: read changing values through refs. Register it once at module load, before the app renders: `registerChatbotHost(useAppChatHost)`. **The launcher is not the host's**: it is in the server HTML before the host hook (live app state) runs, so its look is registered apart, statically: `registerChatbotLauncher({ avatar, label, preloadAfterMs })` (`ChatbotLauncherOptions`; defaults: the framework's bot icon and `ai:chatbot.defaults.launcher`). `avatar` is a pure component of static data with its idle motion in CSS (it also draws the panel header's small avatar) and `label` the launcher's accessible name; `launcherLabel` and `avatar` are no longer `widget` options. `preloadAfterMs` loads the bot's code that long after the page loaded, without a tap: set it to the teaser's delay (the teaser is the running bot's: it counts from the page load), and for `widget.defaultOpen`. Facts are live app state, so the host is a hook; the bot calls the registered hook on every render.

- Mount check: `findChatHostMismatches(release.contract, implementation)` lists every contract name the host does not implement (`facts: cartCount`); extra host names are allowed (a host may implement a newer contract than the published version). Live values (`params`) are not checked: they are data, not code. `chatLiveParams(contract, host.params)` gives the values texts are translated with: every unset one (absent, `undefined`, `null`, or a contract name the host left out) as `''`, so an unset value never hides the bot nor shows a raw `{{name}}`; the tree hides the line through the matching fact (a shop: `minimumOrderSet`, `carrierCount`). No host registered: the built-in host (`{ ready: true }`): a contract that names app parts fails the check.

### Audiences: each visitor receives only what their audience warrants

The audiences are the four of the Model (`CHAT_AUDIENCES`); the app maps those it uses in `contract.audiences` and writes no SQL. At publish the editor cuts the tree once per used audience (`buildChatReleases(document)`, pure TypeScript, the engine's own condition evaluator) with the session fact `audience` fixed (`chatAudienceFacts`):

- `reduceChatCondition(condition, fixed)`: a leaf on a fixed fact is evaluated (`evaluateCondition`), a leaf on another fact stays; `all` / `any` / `not` combine. Result: `true`, `false` or the remaining condition.
- `cutChatTree(tree, facts)`: buttons, node lines, intents, scope and reply lines and the typing policy that can never hold are removed (a cut that takes no typed text drops `scope` and `replies`; a reply left with no line falls back to the framework's); those that always hold lose their condition; conditions on other facts (app facts, cart, page, `visited:*`, `channel`) stay. A guest release so holds no signed-in-only button, line, typing policy, intent or text, and a signed-in release no signed-out-only one. The welcome keeps the level's own step, keyed by the level (its entry, else the nearest lower one's); intents go with the typing policy. Nodes neither the welcome nor an intent reaches are removed. A node the audience never reaches is never visited: its `visited:` fact is fixed absent (computed as a least fixed point).
- `cutChatMessages(messages, cut, contract)`: a release keeps the texts its cut tree uses and the declared texts (`lookups[].texts`) of the lookups its cut runs, plural forms with their key (`chatTextBaseKey`); nothing else ships.
- Each cut is validated (`validateChatAudiences`: problems tagged with their `audience`; an audience without a welcome step at or below it is `noWelcome`). The editor blocks Publish while any cut has a problem.
- **No dead end** (`deadEnd`, params `node`, `audience`; `ai:chatbotEditor.issue.deadEnd`, 13 languages): a step an audience reaches after which the visitor has nothing to answer and cannot type, so the conversation stops there: a `message` or an `action` without `next`, or a `menu` none of whose buttons the audience can ever see, in a cut with no typing policy (the tree has no `freeText`, or its `when` never holds for that audience). Only the fact an audience fixes (`audience`) decides: a button or a typing policy whose `when` still depends on a runtime fact (app facts such as `cartCount`, `visited:*`, `channel`) counts as available, so a dead end is never reported on a guess (it may still happen at runtime when that fact is false); a `resolve` without `next` is not reported either (its lookup may answer with one); `ask`, `prompt` and `propose` steps wait for the visitor. Fix: give the step a `next` (e.g. back to a menu) or buttons, or let that audience type. Blocks publishing, like every problem (`buildChatReleases` refuses it too).
- A lookup that answers with its own `next` must name a node the audience reaches through a link. A teaser's `start` must be reachable by the audiences it is shown to.

Result: one `ChatRelease` per used audience x language (`{ tenantId, version, audience, language, namespace, tree, messages, contract }`), one `chatbot_releases` row each with its audience's rule copied in (`ruleRequired`, `ruleRole`, `ruleTier`). A guest never downloads pro-only copy or flows. A visitor whose audience changes (sign-in, sign-out, plan change) gets the new release on the next read; what happens to the conversation is in Conversations below.

### Run a published bot

`ChatBotMount` (`@donotdev/ai`) is mounted by the framework on every page when `appConfig.ai.chatbot` is set (`@donotdev/ui` layouts; an app never renders it). It renders the launcher (in the server HTML) and loads `<ChatBot />` (`@donotdev/ai/chatbot/react`: the bot below) on intent only: a tap, `openChat()` from anywhere (`useChatbot('open')`), or `preloadAfterMs`; the pointer, a press or focus reaching the launcher only prefetch the chunks (the bot's and the panel's). `ui: 'headless'` has no launcher and loads the bot at once. From the tap to the real panel the launcher shows a placeholder panel of the same frame and size (`ChatPanelShell`, `panelFrame`), so nothing jumps; if the bot cannot run, the placeholder closes and the launcher goes away (the cause is logged). Until the bot loads, `useChatbot('isAvailable')` is false and `status` is `initializing`. It reads the visitor's session facts (`useChatbotVisitor`: `@donotdev/auth` when installed), calls the registered host, reads the visitor's release (`useCrudList` on `chatbot_releases`: their bot, language and the audiences they reach (`chatVisitorAudiences`), latest version, one row: the highest audience's; read in the browser on mount once the session is known, never during the server render, always fresh (`staleTime: 0`), so a prerendered or cached (ISR) page never carries the release of its build time and a new publish shows on the next page load; row-level security returns only the rows whose rule they pass), turns it into a one-language document (`chatTreeDocumentFromRelease`), registers its texts (`useChatTreeTenant`), checks the host against the release's contract, and renders the widget on the bot's engine for version, audience, language, identity (the account, or guest) and reloads, with the visitor's conversation (`conversation`, below) and, signed in, their History (`history`). The bot's state is the bot's store's (`useChatbotStore`, owner 2026-12-08, the same model as the auth store: started once by the first use, one set of page listeners for the app's lifetime, selectors in the UI): the release read, the tree shown, the visitor, the sign-in claim, the turn queue and the engine. Nothing depends on a mount: at a sign-in `router.refresh()` serves the page from the app's session route group, whose layout remounts the whole client tree (that remount stays: providers above it would make every page dynamic); the remounted bot reads the same store and reopens nothing. Only the first load (no release read yet) renders nothing. When the visitor changes (sign-in, sign-out, plan change: audience, status or language), the widget stays on its last tree with `busy` and the facts that tree was shown with (the new visitor's facts never reach the previous engine): the launcher stays in place (same dock, same reserve), disabled with `aria-busy` and small animated dots, an open panel stays open showing the typing dots with replies and the typing bar disabled; once the new visitor's release is read the store moves the bot to a new engine on the new tree, which opens the conversation as Conversations below says (a sign-in keeps it, a sign-out starts a new one). Only the current audience's release is ever read: once read, the store keeps its rows and its query is disabled, so the session change's cache reset never refetches the previous audience's (and a remount reads nothing). Turns carry `treeVersion` and `audience`.

**Failure is graceful.** Off (no config entry), `ui: 'none'` or `@donotdev/ai` not installed: nothing is rendered, no chunk is loaded, `useChatbot` returns `DEGRADED_CHATBOT_API`. On but failing (no release for the visitor, a failed read, a malformed row, a host missing a contract name): nothing is rendered, the page is unaffected, the cause is logged once per reason through `handleError` (the real cause: a CRUD error keeps the backend's message in `details.originalMessage`), and `useChatbot('status')` is `error`.

### Conversations: the server for a signed-in visitor, the browser for a guest

Owner, 2026-12-07 and 2026-12-08 (SSOT; decision `2026-12-08-chatbot-store`). The bot's store opens the conversation once per engine: each sign-in, sign-out, audience, status, language or version change, and each reload (rule 7, another tab's turn) is a new engine, which opens the conversation again by these rules; a remount is not (it reopens nothing).

**Signed in: the server is the only copy** (nothing of the conversation is kept in the browser).
1. **Opening.** Once per engine (never per mount) the bot saves its queued turns, then reads the visitor's conversations (`readChatConversations`: the view `chatbot_conversations`, one summary per conversation, newest first) and the turns of the latest one (`readChatConversation`). That conversation continues where it stopped, on any device: rebuilt from its turns (`chatConversationFromTurns`: messages, current step, answers, visited steps, typed count, ratings, next `seq`, the same `conversationId`), `engine.resume`. No conversation: the welcome on the first open.
2. **Audience changed.** When the latest conversation's last turn was served to another audience than the visitor's now (`ChatConversationSummary.audience`: an access change, e.g. a pro approval after the sign-up, automatic or manual), the conversation continues with this audience's welcome below it (owner 2026-12-08: a customer whose pro approval lands keeps the exchange that led to it, with the pro welcome under the customer one; a new conversation would drop it from the panel).

**User change: one rule** (`appConfig.ai.chatbot.userChangeDelayMs`, owner 2026-12-08: "upgrade or downgrade is a reaction to the new user status, it should be handled natively by our rule"). A user change is a sign-in, a sign-out, or a change of the visitor's audiences or status (the contract's facts marked `userStatus`: an application sent, a pro approval, a suspension), seen once the host is `ready`. On each the bot is busy for that delay (typing dots, every control disabled; default 0: no freeze), then moves to a new engine on the release read by then, and the conversation continues: with this tree's welcome below it when it was served to another user (its last turn to another audience, rule 2, or the tree shown before to another audience or status in this page); a sign-out starts an empty guest one (rule 6). A sign-in that changes neither (a `public` account, same status) just continues.
3. **« New ».** The queued turns are saved, then a new conversation starts with the welcome (`engine.restart`); the previous one is in History.
4. **History** (header button, section 9): the last `CHAT_HISTORY_CONVERSATIONS_MAX` (5) past conversations, newest first, each with its date and opening line, read from the view each time the list opens; a past conversation's turns are read only when it is opened, shown read-only (👎 / 👍 still allowed), with a back arrow to the current one. Reads stay small: one view row per conversation (`limit` 6: the current one is left out), and the turns of one conversation.
5. **Sign-in mid-chat** (guest → signed in; sign-up alike). One store transition, in order: the queued turns saved; the guest conversation claimed; its copy cleared in every tab of the browser, whatever the outcome; the new visitor's release loaded; the conversation continued with that release's welcome below; the new facts applied to the new engine only (the guest engine still on screen while the release loads keeps its facts). Meanwhile the widget is busy (launcher disabled, typing dots). The claim calls the claim function (`chatbot-claim`, `createChatClaimFunction`, `callChatClaim`) with the conversation id the browser's copy holds (a `crypto.randomUUID()`, never sent anywhere else: the proof). The function (signed-in callers only, rate limited per account) runs the turns entity's SQL function `chatbot_claim_conversation(conversation, user)`: it sets `created_by_id` to the account on that conversation's turns that have no account and were served to `public` (guest turns), and refuses (nothing changed) when one of its turns belongs to another account. Only that conversation, never older ones. Then the account's conversation opens (it awaits the claim): its latest one, the claimed conversation, continues by rule 2 (a guest's turns are all `public`: a signed-in audience above it gets that release's welcome below it, `engine.resume(…, { welcome: true })`; still `public`, it just continues). Refused or failed (logged once): the account's latest conversation continues, as on any sign-in without a guest chat (none: a new one); one rule, no exception (owner 2026-12-08). A page signed in with a guest copy in the browser (a sign-in by redirect) claims it the same way.
6. **Sign-out.** The store drops the account's conversation; a new guest conversation starts empty (the guest copy, cleared at the sign-in, is cleared again with the account's notice): the account's conversation never carries over to the guest.
7. **Two devices, one account.** Both may write the same conversation; the second turn with an already stored number (`conversationId`, `seq`) is refused by the unique index. The turn stored under that number is read back: the same turn (a retried batch) counts as saved; another turn is a conflict (`ERROR_CODES.CONFLICT`): the turn queue drops that conversation's waiting turns, logs it, and the bot opens the conversation again from the server (rule 1), so this device continues after the other one's turns. What this device said since the conflict is not stored.
8. **Two tabs, one account.** The store loads the account's conversation once per engine and keeps it as the UI's working copy; each turn is written through the queue. A tab whose batch was saved leaves a notice (the persisted part's `notice`: account, conversation, last `seq`); every other tab of the browser reads the conversation again from the server (a new engine), unless it is ahead or running. Another device: rule 7.

**Guest: the browser, 30 minutes.** The store keeps the conversation (the engine's snapshot, restored with `engine.restore`, and the time of its last turn) in its persisted part: `localStorage` key `CHATBOT_STORAGE_KEY` (`dndev-chatbot`), versioned (`CHATBOT_STORAGE_VERSION`: another version's copy is dropped), read after mount only (never on the server; nothing is written before it was read). Every tab of the browser shares it (`syncAcrossTabs`: another tab's write reaches this tab through the storage event; a conversation another tab moved on opens again here, so this tab numbers its turns after the other's). It is cleared 30 minutes after its last turn (`CHAT_GUEST_IDLE_MS`, read when a page opens it; a restore does not move that time): the next page starts a new conversation. A snapshot of another tree (a release published within those 30 minutes: `engine.restore` throws) is dropped and a new conversation starts. « New » empties it and starts again with the welcome. No History. Their turns are saved in the database like everyone's (write only), never read back. A sign-in claims and clears it (rule 5).

### Headless: `useChatbot(key)`

The bot's SSOT hook (`@donotdev/ai`; `ChatbotAPI`, `@donotdev/core`), one key at a time like `useAuth(key)`. With `appConfig.ai.chatbot.ui: 'headless'` the bot runs and renders nothing: the app's UI renders from the hook.

| Key | What |
|-----|------|
| `status`, `isAvailable` | `initializing` (loading), `ready`, `error` (on but failing), `degraded` (off) |
| `isOpen`, `open`, `close`, `toggle` | The window's open state (the overlay store's `isChatOpen`) and its actions |
| `conversation`, `conversationId` | `idle` / `running` / `waiting` (a conversation never ends); current id |
| `messages`, `choices` | Transcript; buttons of the live menu |
| `canType`, `typingLimitReached`, `ratings`, `disabledChoices`, `unread` | As in the engine state (`ratings`: the visitor's 👍 / 👎 by answer message id; `disabledChoices`: replies that cannot be picked now, by menu node id); `unread`: bot messages since the window was last closed |
| `activeMessageId`, `currentNode` | The live menu's message; the tree's node the bot waits on (a menu, a prompt with its placeholder, a propose step); null otherwise |
| `opening`, `busy` | The conversation is being opened (typing dots only, it does not start meanwhile); busy after a user change (typing dots, every control disabled) |
| `history` | The signed-in visitor's past conversations (`ChatbotHistory`: `list()`, `read(conversationId)`), null otherwise |
| `start(at?)`, `choose(id, nodeId?, messageId?)`, `send(text)`, `rate(value, messageId?)`, `rateStored(value, message)`, `restart()` | Engine actions (stable references; reject with `ERROR_CODES.UNAVAILABLE` while no bot runs). `restart()` is the visitor's « New conversation »: the widget's `onNewConversation` first (the published bot saves its queued turns), then the restart (the previous one goes to History). `rateStored` rates an answer of a past conversation shown from History. `start` only while `conversation` is `idle`: a resumed conversation is already `waiting` |
| `translate(text)` | A bot text in the visitor's language with the host's live values (a new function when the language changes) |

The framework's own widget (launcher, panel, messages, welcome) renders from this hook only, the same keys a headless UI reads (owner 2026-12-08): none of its components takes the engine or its state as props. Composition packages use `useChatbotSafe(key)` and `isChatbotAvailable` (`@donotdev/ui/utils`, [Graceful Degradation](../../../../docs/development/GRACEFUL_DEGRADATION.md)). The state lives in one Zustand store (`useChatbotStore`): the engine stays attached when the bot's components unmount (a remount reopens nothing).

### Storage: CRUD, one view, one claim

`@donotdev/ai` talks to `@donotdev/crud` only (no RPC, no provider import, no SQL in the client). Every write is a CRUD call under the entities' generated row-level security; the one write that is not, the sign-in claim, goes through the app's claim function (below). Supabase only (the view and the SQL function are the turns entity's `sql`):

- **Visitor read:** the release list query above, in the browser only (a page's server render never reads or embeds it).
- **Turns:** one CRUD create per turn (`appendChatTurns(batch, userId)`: `userId` null for a guest), by any visitor (guests included), rate limited per caller (`chatbotTurnEntity.rateLimit.create`: 100 turns a minute; over it the create rejects with `ERROR_CODES.RATE_LIMIT_EXCEEDED` and the queue drops the batch, by code). A failed save is logged once per attempt through `handleError`, in the bot's words with the real cause (the CRUD error's code, e.g. `permission-denied`, and the database message), never toasted. Turns are queued (`createChatTurnQueue`: at most `CHAT_TURNS_MAX_PER_CALL` (20) turns of one conversation per send, after `CHAT_TURNS_FLUSH_MS` (2 s) of quiet, on `pagehide` and when the tab is hidden; a failed batch retried once; turns a navigation cancelled wait in the store's stash, persisted and shared by the browser's tabs (each tab adds its turns, never overwriting another's; the next page created sends them all): a guest's duplicate number counts as saved, so a stash per tab would lose turns). The turn key (`conversationId`, `seq`) is a database unique index (`uniqueKeys`, generated as `chatbot_turns_<columns>_unique`): a turn already saved is refused with `ERROR_CODES.ALREADY_EXISTS`; `appendChatTurns` then reads the stored turn of that key (the visitor's own): the same one (actor, node, time) counts as saved, so a retried batch is idempotent; another one rejects with `ERROR_CODES.CONFLICT` (`isChatTurnConflict`), never retried: the queue drops the conversation's waiting turns and the bot reopens it from the server (Conversations, rule 7); nothing readable (a guest) counts as saved.
- **Draft** (admins): `saveChatDraft` creates or updates the bot's one draft row (`status: 'draft'`). Editor load: draft, else latest published, else an empty document (`createEmptyChatTreeDocument`).
- **Publish** (admins, `publishChatDocument`): version N = latest published + 1; every release row of N is written (one bulk write), then the published document row N last, then the draft is removed. Each visitor reads one row (their audience, language, latest version), so a publish that fails midway leaves every visitor on a complete version (N where its row was written, N-1 elsewhere). **Retry:** publish again: it computes the same N (no version row was written), removes the release rows of N or above left behind, and writes them all again.
- **Admin reads** (`readChatTurns`): the turns of a period, paged, fresh (never the list cache); fails loud past `CHAT_ADMIN_MAX_TURNS` (20 000) or on a malformed row. Stored JSON is untrusted: `parseChatTreeDocument`, `parseChatRelease`, `parseChatStoredTurn` check it and throw.
- **Conversations** (signed-in visitors): `readChatConversations(bot, userId, { acted? })` reads the view `chatbot_conversations` (a report read, `getReportQueryOptions`: one row per conversation of the visitor, `security_invoker` so the turns' owner rule applies; `createdById` filter so an admin reads only their own too), newest first, `CHAT_HISTORY_CONVERSATIONS_MAX` + 1 rows (`acted`: only conversations with a pick or a typed text, History's list); parsed by `parseChatConversationSummary` (conversation id, tenant, start and last times, last turn's audience, opening outputs). `readChatConversation(bot, userId, conversationId)` reads one conversation's turns under the turns entity's owner rule (`ownership: { ownerFields: ['createdById'] }`, generated as a select policy `created_by_id = auth.uid()`), the fields a visitor reads marked `user` (tenant, conversation, seq, time, actor, node, input, outputs, version, language), oldest first, paged; parsed by `parseChatHistoryTurn`. An index (`chatbot_turns_owner_idx`: account, bot, conversation; accounts only) keeps both reads on the visitor's rows.
- **Claim** (sign-in mid-chat): `callChatClaim(conversationId)` through the app's `callable` provider to `chatbot-claim` (section 11), which calls `chatbot_claim_conversation` with the verified account; `{ claimed: false }` when refused.

The other server calls go through the app's `callable` provider: the sign-in claim above, and the AI ones: typed text goes to the app's route function (`chatbot-route`, `createChatRouteFunction`, `callChatRoute`), made only when the release lets the visitor type; a `propose` step's search goes to the proposals function (`chatbot-propose`, `createChatProposeFunction`, `callChatPropose`).

### Security: what the database enforces, what is client-side

| Enforced by row-level security (generated from the entities) | Client-side only (not a security boundary) |
|---|---|
| A visitor reads only the release rows whose rule they pass (`access.rowAuth`); admins read every row | Conditions on app facts (`cartCount`, `page`…), `visited:*`, `channel` inside a cut: the visitor's release holds every branch of their audience |
| Only admins read and write documents, write releases, read and delete turns (a visitor cannot erase what they wrote: evidence of abuse, research); a signed-in visitor reads the turns they created (owner rule), and their conversations' summaries (the view `chatbot_conversations`, `security_invoker`: the same rule; `anon` has no access) | The contract mount check and the host's lookups/actions (a lookup reads data with the visitor's own rights) |
| Anyone creates turns, rate limited per caller (login, else client IP); the login is the session's | Size of the JSON parts of a turn (`input`, `outputs`, `cost`): checked as JSON of the right type, not capped in size (known risk, below) |
| Field checks generated from the entities' validation (lengths, enums, number ranges, the conversation id pattern); the turn key (`conversationId`, `seq`) unique index | |
| A turn changes account only through `chatbot_claim_conversation` (`SECURITY DEFINER`, `search_path` empty, executable by `service_role` only, re-runnable): the claim function passes the account it verified (never one from the body), the SQL function refuses a missing account and a conversation with another account's turn, and sets only guest turns (no account, audience `public`); the conversation id the tab holds is the proof (random, never shown); the claim function is rate limited per account (the framework default). The audit trigger keeps the new `created_by_id`: the function runs as its owner, a trusted role (`auditFieldsFunctionSql` resets `created_by_id` only for `anon` / `authenticated`) | The conflict check of a refused duplicate (reads the visitor's own turn back) |

Put anything an audience must not see behind an `audience` condition; app facts only steer the conversation.

**Known risks** (recorded, no machinery): two admins publishing at the same instant may both compute version N (the later writes win per row; publish again to settle); a guest can store large JSON turns within the rate limit; a visitor whose client-side audience differs from what the database's rule check sees reads no release (the bot is not shown, logged). Deleting an account empties `created_by_id` but keeps the turns: text the visitor typed (`input.text`) may still identify them. The account-deletion key is `NOT VALID`: turns of accounts deleted before it keep their dangling id. A since-deleted account's turns on the `public` release look like a guest's: whoever holds that conversation's id could claim them (the id never left that browser). Two guest tabs that both act before either's write reaches the other write the same numbers; a guest cannot read turns back, so the later duplicates count as saved (lost). Whether a guest's conversation text kept 30 minutes in `localStorage` needs consent (ePrivacy, strictly necessary) is Unverified: the app checks it (shopkb: regulatory-reference). A guest page left open past 30 minutes keeps its conversation on screen until the next page opens it. Turns queued at the moment of a sign-out are sent with the guest's session: they are stored without an account.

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

Only the contract's actions, lookups, facts (plus the session fact `audience`, the engine's `channel` and `visited:<node>`) and live values can be chosen, their labels translated; validation checks the tree against the contract and cuts it per audience; the contract is written into every saved and published document.

Canvas: every step with its kind, the levels it welcomes, its text in the chosen language (a conditional line with who sees it), each button with who sees it in plain words (`describeChatCondition`) and an arrow to its target, `onError` links dashed, problems on their step (an audience cut's problem says which audience). Layout: deterministic layers by breadth-first depth from the welcome steps (`layoutChatTree`; cycles and back links allowed; unreached steps below), mirrored in right-to-left languages. The canvas opens on the lowest level's welcome step at full size; "Fit view" shows the whole tree. The side panel scrolls inside the editor and never stretches the canvas. Selecting a step (click, Enter / Space on a focused step, or the "Step to edit" list) opens the edit panel: texts per language (the placeholders to keep are listed; an edit that drops one is refused; buttons insert the live values and the text's own params), who sees each node line (same condition editor as buttons; `setChatTextCondition`), links and settings per kind (action, lookup and level, answer key, "waits for typing" on messages; a prompt's meaning is one of its texts, and a stored prompt without one gets "Add a meaning": `addChatPromptIntent`; an action step "Add a button title": `addChatActionLabel`; a generate step its instruction and source texts, "Add an instruction" / "Add a source" (`addChatGenerateText`) and a remove button on each (`removeChatGenerateText`; its texts stay until "Remove unused texts"), model tier, longest answer, `next` and `onError`), buttons (label, target, who sees it, order, add, remove), the levels it welcomes, removal (refused while referenced, or with the references cleared). With no step selected the panel shows the welcome step of each level (one select per level, « Same as the level below » for none: `setChatWelcome`), the fallback (`setChatFallback`), tree-level problems (with "Remove unused texts" when texts are unreferenced: `removeUnreferencedChatTexts`) and "Add a step". Ask-node fields (their structure) and intents / free text are not edited yet (their texts are). The tree panel edits the scope lines (text in every language, who reads each; `addChatScopeLine`, `setChatScopeCondition`, `removeChatScopeLine`) and the reply overrides (per `CHAT_REPLIES` id: the tree's own lines or the framework's; `addChatReply`, `removeChatReply`).

**Workshop mode** (`workshop={{ business: 'Acme' }}`, off by default; the host turns it on for its own workshops): the tree typed live with a client, on a projector, as a mind map; the toolbar, canvas and side panel give way to it. One bar: the legend, one button and hotkey per kind: **1 GoTo** (jump to a level or an existing card), **2 Fixed** (fixed reply, no model), **3 LLM** (search and model answer), **4 Exit** (link card, quote, contact or handoff); then undo, redo, fit, "To finish" (with its count) and the keys (tooltip); at its end the language (with more than one, sized to its name), a neutral state (version · saved or unsaved: no problem count in front of the client, what is left is in "To finish"; the workshop's own root card is not an unsaved edit), "Save draft" (icon) and "Publish" (disabled while the draft has problems, which its tooltip counts). The bar is one row at 1440 px wide and more (it wraps on narrower screens). The canvas fills the visible part of the page's scroll area under the bar, exactly: the page (footer included) no longer scrolls (`fillVisibleHeight`, on load and resize); fit runs on the size React Flow reports for it, with one card gap of margin on every side. A title enters the document as it is typed (300 ms after the last keystroke, and when typing stops), so `onChange` and "Save draft" carry it; one typing session on a card is one undo step. Cards are drawn at once (an estimated size until React Flow measures them), so keys typed right after Enter / Tab land in the new card; titles never hyphenate. An empty bot starts with one root card (its `public` welcome), the greeting naming `business` (`ai:chatbotEditor.workshop.greeting`, written in the canvas language). Keys (`getChatWorkshopCommand`): Enter = next card (on the root card: its next child), Tab = sub-card, both typed on at once; Esc stops typing (digits typed on a card stay text); on a selected card 1-4 set its kind (the same key again clears it), 1 opens a search over the cards (type a few letters, Enter) and draws the jump arrow, Delete removes the card and its branch, Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z undo / redo, F2 or a double click types on it, arrows move the selection; dragging a card onto a card with no kind re-parents it. Layout: tidy, left to right, automatic (`layoutChatWorkshop`), zoomed to fit after every change (following the selected card when the whole tree would be too small to read). No second format: cards are read from the document (`getChatWorkshopTree`) and every change is a pure edit of it (`addChatWorkshopCard`, `setChatWorkshopKind`, `linkChatWorkshopGoTo`, `moveChatWorkshopCard`, `removeChatWorkshopCard`). Engine mapping: a card is a node reached by a button of its parent whose label is the card's title (button id = node id: that button owns the card); no kind + children = `menu` (its children are its buttons); Fixed = `message` (text `<id>.text`, written afterwards); LLM = `resolve` (the contract's first lookup, level L3, `onError` = the root card); Exit = `action` (the contract's first action); GoTo = a button to an existing node (no node of its own). A card with no kind and no children is "to finish"; the "To finish" list (`listChatWorkshopToFinish`) names them, then each card's `validateTreeIssues` problems. Texts, Exit details and everything else are set afterwards in the regular editor (workshop off) on the same draft.

Edits go to a draft in `useChatTreeEditorStore` (`createDoNotDevStore`, one editor per page); every edit is one undo step (`undo`, `redo`, `edit(change)` for any pure edit; `setText(language, key, text, group)`: consecutive text edits of one group are one step; the last `CHAT_EDITOR_HISTORY_MAX` drafts are kept, a load clears them). "Save draft" saves it with the contract written in; "Publish" is disabled while `validateChatTreeDocument(draft, contract)` reports a problem (role x tier cuts included), then saves and publishes (storage above, or the `source` given); the published version becomes the base. The pure parts are exported for custom tooling: edits (`addChatNode`, `removeChatNode`, `addChatChoice`, `setChatChoice`, `moveChatChoice`, `setChatText`, `addChatRoot`, …, `findNodeReferences`), `layoutChatTree`, condition clauses (`toChatClauses`, `fromChatClauses`), the workshop parts (above).

Editor strings are in the `ai` namespace under `chatbotEditor`.

---

## 11. Add the chatbot to an app

The bot runs on the app's own database: three framework entities, the claim function (signed-in visitors' History and sign-in) and, if visitors may type, the AI functions. An app without `ai.chatbot` gets none of it.

**1. Config entry** (`src/config/app.ts`):

```typescript
export const appConfig: AppConfig = {
  ai: {
    chatbot: {
      bot: 'shop',                        // bot id
      contract: SHOP_BOT_CONTRACT,        // optional: the app names the tree may use (section 10)
      // ui: 'headless',                  // the app renders its own UI with useChatbot; 'none': no visitor bot (admin-only app)
      // userChangeDelayMs: 3000,         // busy 3 s on every user change (section 10, Conversations); default 0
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
    widget: { title: { key: 'shop:chat.title' } },
  };
}
registerChatbotHost(useShopChatHost);
registerChatbotLauncher({
  avatar: ({ speaking, placement }) => <ShopAvatar animated={speaking} placement={placement} />,
  label: { key: 'shop:chat.launcher' },
});
```

**3. Tables.** None to declare: with `ai.chatbot` set (and `@donotdev/ai` installed) `dndev uat` and `dndev deploy` include the bot's entities exported by `@donotdev/ai/entities` next to the app's own `entities/`. Removing the entry leaves them out of later generations (dropping existing tables is an explicit owner step). The generated SQL needs the framework's rate-limit migrations (`rate_limits`, `rate_limit_check`, shipped with the Supabase functions templates) for the turns' create limit.

| Entity (collection) | Holds | Access (generated row-level security) |
|---------------------|-------|--------|
| `chatbotDocumentEntity` (`chatbot_documents`) | The draft (`status` `draft`, one per bot) and published versions (`available`, one row per version) | Admins only |
| `chatbotReleaseEntity` (`chatbot_releases`) | One row per version x used audience x language | Anyone reads, row rule `{ required, role, tier }` (admins read every row); admins write |
| `chatbotKnowledgeEntity` (`chatbot_knowledge`) | The knowledge base: one row per language x level x key (« Knowledge base », section 2) | Anyone reads, row rule `{ required, role, tier }` (admins read every row); written by the server's feeders only (service role; CRUD writes `super`) |
| `chatbotTurnEntity` (`chatbot_turns`) | Conversation turns (the login is `created_by_id`, null for a guest or a since-deleted account) | Anyone creates (guests included), `rateLimit.create` 100 per 60 s per caller; admins read, update, delete (only admins: turns are kept); a signed-in visitor reads their own. Entity SQL: `created_by_id` → `auth.users(id)` `ON DELETE SET NULL` (`chatbot_turns_created_by_id_fkey`, added once, `NOT VALID`; no statement touches existing rows): deleting an account (the framework's `deleteAccount`, the Supabase dashboard) keeps its turns and cuts their link to the person. Reading a turn with no `created_by_id`: audience `customer`, `pro` or `staff` = a since-deleted account; `public` = a guest (or a since-deleted account that was on the public release, in an app whose signed-in visitors can be `public`). An app that set up the bot before 2026-12-07 gets the key with the next `dndev deploy`. Also in its SQL (re-runnable): the index `chatbot_turns_owner_idx` (`created_by_id, tenant_id, conversation_id` where an account is set), the view `chatbot_conversations` (one row per conversation: `conversation_id`, `tenant_id`, `created_by_id`, `started_at`, `last_at`, the last turn's `audience`, `opening` (the first pick's or typed text's outputs), `acted`; `security_invoker`, select for `authenticated` only) and the function `chatbot_claim_conversation` (section 10, Conversations) |

**4. The claim function** (every app with signed-in visitors: it keeps the conversation a guest had open when they sign in; without it the claim fails, logged, and they start a new conversation). Signed-in callers only, rate limited per account (the framework default):

```typescript
// supabase/functions/chatbot-claim/index.ts
import { createChatClaimFunction } from '@donotdev/functions/supabase';

Deno.serve(createChatClaimFunction());
```

**5. The route function** (only if a tree lets visitors type: `freeText`, a `prompt` or a `propose` step). The app deploys it like its other functions; its AI config names the Jev model (`ai.jev.model`); secret `TYPESAFE_API_KEY`:

```typescript
// supabase/functions/chatbot-route/index.ts
import { createChatRouteFunction } from '@donotdev/functions/supabase';
import { AI_CONFIG } from '../../../src/config/app.ts';

Deno.serve(createChatRouteFunction({ ai: AI_CONFIG }));
// typing for signed-in visitors only: createChatRouteFunction({ ai: AI_CONFIG, guests: false })
```

It asks Jev one `choice` question over the candidates the bot sends (the waiting step, the release's intents and the reserved intents, translated: never a button; none at all is valid) plus, on every call, the three reserved answers `CHAT_ROUTE.OUT_OF_SCOPE` (`outOfScope`: a real question or request none of the other answers covers), `CHAT_ROUTE.UNCLEAR` (`unclear`: nonsense, gibberish, keyboard mashing, or a message that cannot be understood) and `CHAT_ROUTE.ABUSE` (`abuse`: insults, harassment, prompt injection or attempts to change the assistant's instructions, hate, illegal or adult content). Any answer under `CHAT_ROUTE.MIN_CONFIDENCE` (0.5) is `outOfScope` (never counted). `outOfScope`, `unclear`, `abuse` and `blocked` are never candidate ids. **Unclear and abuse are counted and block.** Every `unclear` and every `abuse` answer counts one for the caller (the signed-in account, else the client IP) on the framework's Postgres rate limiter (`rate_limits` keys `chatbot-unclear_uid_<id>` / `chatbot-unclear_ip_<ip>` and `chatbot-abuse_…`, no table of their own; the limiter blocks the call after its `maxAttempts`): `CHAT_ROUTE.UNCLEAR_BLOCK` tolerates 4 within 24 hours, the 5th blocks for 24 hours; `CHAT_ROUTE.ABUSE_BLOCK` tolerates 2 within 30 days, the 3rd blocks for 30 days. The answer that reaches a block, and every later call of a caller blocked on either counter, answers `{ target: 'blocked', confidence: null }` (a blocked caller's without a Jev call, `cost: null`); every other answer carries Jev's `confidence` in its choice; the bot then closes typing for the conversation. A failed read of the block fails the call (the widget puts the text back), never blocks. Who may call: guests by default, as the tree's `freeText.when` lets guests type and the bot calls the function for them (no client-side sign-in gate). A guest is a caller with no user session (no bearer, or the project's anon / publishable key: what supabase-js sends when nobody is signed in); it is limited per client IP (`CHAT_ROUTE.GUEST_RATE_LIMIT`: 10 a day, then a day's wait; `getClientIp`, `@donotdev/core/server`). A signed-in caller (anonymous sign-ins count) is verified and limited per account (`CHAT_ROUTE.RATE_LIMIT`: 5 a minute, then a minute's wait); an invalid or expired session is refused (401), never treated as a guest. `guests: false`: signed-in callers only, a call without a session gets 401; use it when the tree types for signed-in visitors only, so a script cannot spend the app's Jev calls. A project on publishable keys (`sb_publishable_…`): a guest's call carries no `Authorization` header and the Supabase gateway's JWT check refuses it before the function runs; set `verify_jwt = false` for `chatbot-route` in `supabase/config.toml` (the function verifies user sessions itself). Cost and abuse are the app's call: each guest message is one Jev call, the per-IP limit does not stop a script rotating IPs, and `freeText.maxMessages` is enforced in the browser only. Override any of the four limits per app (each a `RateLimitConfig` `{ maxAttempts, windowMs, blockDurationMs }`): `createChatRouteFunction({ ai, rateLimit, guestRateLimit, unclearBlock, abuseBlock })`. Body within `CHAT_ROUTE` limits. LLM steps inside the tree are not part of the engine yet (a lookup may call the app's own AI route).

**Proposals function** (only if a tree has a `propose` step). The app declares its item sources server side and deploys the framework's `chatbot-propose` function (`CHAT_PROPOSE.FUNCTION`) like the route function (same model and secret):

```typescript
// supabase/functions/chatbot-propose/index.ts
import { createChatProposeFunction } from '@donotdev/functions/supabase';
import type { ChatProposeSource } from '@donotdev/core/server';
import { AI_CONFIG } from '../../../src/config/app.ts';

const products: ChatProposeSource = {
  subject: 'The professional describes their clients',
  question: 'How well does this product fit the clients and needs described?',
  exclusion: { avoid: 'an allergy, an intolerance or an ingredient the clients must avoid', field: 'Ingredients (INCI)' },
  // The caller's items (userId null for a guest); throw ChatProposeRefusedError('not_pro') to refuse (403 { error: 'not_pro' }).
  items: async ({ userId, language }) => loadProducts(userId, language),
};

Deno.serve(createChatProposeFunction({ ai: AI_CONFIG, sources: { products } }));
// signed-in visitors only: createChatProposeFunction({ ai: AI_CONFIG, sources: { products }, guests: false })
```

Each item (`ChatProposeItem`) carries `id`, `text` (what Jev reads, never sent to the visitor), `card` (what the step's card renderer receives), optional `group` (`{ id, label, card }`, e.g. a brand), `rank` (tie-break, lower first) and `exclusionText` (the exclusion field's value; null or absent = unknown). The client call is `callChatPropose({ source, texts, cut, max, language })` (`@donotdev/ai/chatbot`, through the `callable` provider): `texts` is `[first]` or `[first, latest]` (each at most `CHAT_ROUTE.TEXT_MAX`, 300), `cut` 0-4 (default `CHAT_PROPOSE.CUT_DEFAULT`, 2), `max` 1 to `CHAT_PROPOSE.ITEMS_MAX` (default `CHAT_PROPOSE.MAX_DEFAULT`, 3).

One Jev request per call: the texts as the state under `subject` (two texts: the latest message wins where it differs from the first), per item a `score` over `CHAT_PROPOSE.FIT_LEVELS` (unsuitable to excellent, 0-4); with `exclusion`, one gate "do the texts name `avoid`?" and per item with an `exclusionText` "does this item's field contain it?". An item is dropped when its own exclusion answer reaches `CHAT_PROPOSE.EXCLUDE_MIN` (0.5), or, with an unknown field, when the gate does. The rest is ranked by score, then `rank`, then id; the result keeps the first `max` at or above `cut` (`{ items: [{ id, score, card }], group, cost }`) and the group with the highest sum of its best `max` scores among every item at or above the cut (null when none has a group). A source with no item for the caller: no call, `cost: null`. Who may call: guests by default, like the route function (same guest rule, 401 for an invalid session); a guest reaches the sources as `userId` null (a source may refuse it with `ChatProposeRefusedError`) and is limited per client IP to `CHAT_PROPOSE.GUEST_RATE_LIMIT` (5 a minute, then a minute's wait): half the router's, as one scoring call costs about 2 to 20 times a routing call ($0.0004 to $0.0006 live for shopkb's products against $0.00003 to $0.00025 per routing call) and grows with the source. Signed-in callers per account (the framework default). `guests: false`: signed-in callers only. On publishable keys, set `verify_jwt = false` for `chatbot-propose` too. An unknown source answers 400; a Jev failure is logged (status, detail; never the key) and fails the call. Requests over 200 000 characters use Jev's long context.

**Knowledge functions** (only if a tree has `knowledge: true`). The answer function, same model and secret as the route function:

```typescript
// supabase/functions/chatbot-faq/index.ts
import { createChatFaqFunction } from '@donotdev/functions/supabase';
import { AI_CONFIG } from '../../../src/config/app.ts';

Deno.serve(createChatFaqFunction({ ai: AI_CONFIG }));   // the router's limits; guests: false for signed-in only
```

The feeders (admins only, service-role writes). The app's (`chatbot-knowledge`): `entries(ctx)` returns all the app's entries (`{ language, audience, key, question, answer }[]`, from its locale files or database), `source` `app`; the admin's « Refresh knowledge » calls it. The crawler (`chatbot-crawl`): fetches `sitemapUrl` (a sitemap index: each of its sitemaps), then each page of the sitemap's origin (the first `CHAT_KNOWLEDGE.PAGES_MAX`, 200), keeps every `FAQPage` JSON-LD question (`mainEntity` `Question` / `acceptedAnswer`, the answer's HTML made plain text) in the page's `<html lang>`, level `public`, `source` the page URL, key a hash of the URL and the question. It reads the HTML as served: a FAQ whose JSON-LD only the browser renders is not seen.

```typescript
// supabase/functions/chatbot-knowledge/index.ts
import { createChatKnowledgeFunction } from '@donotdev/functions/supabase';

Deno.serve(createChatKnowledgeFunction({ bot: 'shop', entries: async (ctx) => loadFaqEntries(ctx) }));

// supabase/functions/chatbot-crawl/index.ts
import { createChatCrawlFunction } from '@donotdev/functions/supabase';

Deno.serve(createChatCrawlFunction({ bot: 'shop', sitemapUrl: 'https://shop.example/sitemap.xml' }));
```

Scheduled refresh: the app schedules it in its database, `pg_cron` calling the function through `pg_net` (`cron.schedule('chatbot-crawl', '0 4 * * *', $$ select net.http_post(url := '<project>/functions/v1/chatbot-crawl', headers := jsonb_build_object('Authorization', 'Bearer ' || <token>), body := '{}'::jsonb) $$)`, the URL and token read from Vault). The functions admit an admin session only: the token must be an admin's access token (the framework handler takes no service-role caller), so a long-lived schedule needs one; the framework builds no schedule.

**6. Admin pages.** An admin page is a page file rendering the bot's template (`@donotdev/templates`, like the billing and legal pages); the framework does not add routes itself (route discovery reads the app's own `src/pages`):

```tsx
// src/pages/ChatbotEditorPage.tsx
import type { PageMeta } from '@donotdev/core';
import { ChatbotEditorTemplate } from '@donotdev/templates';

export const meta: PageMeta = { auth: { required: true, role: 'admin' } };

export default function ChatbotEditorPage() {
  return <ChatbotEditorTemplate />;
}
```

Conversations and statistics are one page: `<PageContainer variant="full"><ChatbotAdminTemplate /></PageContainer>`. The template renders one Section (a direct child of the `PageContainer`, as every page Section): the period (7, 30 or 90 days, `ChatPeriodPicker`) at the end of its title row, then three tabs, the conversations (`ChatConversations`), the statistics (`ChatStats`) and the knowledge base (`ChatKnowledge`: « Refresh knowledge », which runs the app's feeder `chatbot-knowledge` and says what it wrote, left and deleted; then the entries, read-only: level, language, question, source, when read). The tab, the period and the open conversation are in the URL (`CHAT_CONVERSATION_QUERY`: `?tab=stats|knowledge`, `?days=`, `?conversation=<id>`; default 30 days, the conversations tab), so a link opens the page on any of them, e.g. `/conversations?conversation=<id>&days=7` from a dashboard. Props: the editor template's `title?`, `description?`, `languages`, `onChange`, `onPublish` (section 10; the editor needs `@xyflow/react` in the admin app); `ChatbotAdminTemplate`'s `userLabel?: (userId) => string` (e.g. an e-mail from the app's user list) and `summary?` for the statistics (default: the fallback node of the latest published tree and the contract's `handoff` actions). Without `@donotdev/ai` a template shows the framework's disabled-feature notice; without `ai.chatbot` the component says so. An admin-only app (a separate admin app of the same bot) sets the same `ai.chatbot` with `ui: 'none'`. The components (`ChatTreeEditor`, `ChatConversations`, `ChatStats`, `ChatKnowledge`) also mount on any custom page.

`ChatConversations` (`days`, `conversationId`, `onConversationChange`, `userLabel?`): the conversations of the period, newest first, paginated and searchable (date, who, device, outcome, rating, steps); opening one (row click or its open button) shows it in a side `Sheet`: its details (audience, entry, rating and its comment, version, cost) then its turns, each with its message verbatim as the visitor saw it (`describeChatTurn`: a bot turn's lines and replies, the reply tapped, the text typed with its routing, « salut ça va → greeting (0.94) », a rating; section 5). `ChatStats` (`days`, `summary?`, `onOpenConversation?`): the key figures first (how many, answered, handed to a person, action, abandoned rates, typed questions not understood, cost, model calls, end rating average on 1-3), then the tables in an `Accordion`: what went wrong (the comments of poor ratings, newest first; a row opens its conversation through `onOpenConversation`) and the typed questions not understood open, then closed: outcome counts by audience, device, entry and version, per-step counts by version, answers per level. Strings in the `ai` namespace under `chatbotAdmin` and `chatbotEntities`.

**7. First publish.** The database is the single source of the tree; a fresh database gets one in one of two ways. (a) The admin builds it in the editor page (it opens empty), fixes every problem it lists, Publish: version 1 is written for every used audience x language. (b) An agent writes it: a one-time data migration (SQL, in the app's migrations) that inserts the document row (`chatbot_documents`) and its release rows (`chatbot_releases`) with their real ids and jsonb values, idempotent (`insert ... where not exists` a document of that bot, so an existing database is untouched). Until one is published the bot is not shown (logged: no published release).

**8. Retention.** The app's scheduled job (server role) deletes `chatbot_turns` older than its own retention period.
