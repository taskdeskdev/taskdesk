---
paths:
  - "ios/Taskdesk/Store.swift"
  - "ios/Taskdesk/TaskDetailView.swift"
  - "ios/Taskdesk/Markdown.swift"
  - "ios/Taskdesk/Dock.swift"
  - "ios/Taskdesk/VoiceOutbox.swift"
  - "ios/Taskdesk/TaskListView.swift"
  - "ios/Taskdesk/ChatCache.swift"
  - "ios/Taskdesk/TaskdeskApp.swift"
  - "ios/Taskdesk/Optimistic.swift"
  - "ios/Taskdesk/ApprovalPrompt.swift"
  - "ios/Taskdesk/ApprovalsCard.swift"
  - "ios/Taskdesk/MacView.swift"
  - "ios/Taskdesk/VaultView.swift"
  - "android/app/src/main/java/dev/taskdesk/mobile/ui/Markdown.kt"
---

Smooth scrolling and typing in the phone apps. The iPhone chat is a plain `VStack` (not lazy, see the comment in `TaskDetailView.body`), so every redraw of `TaskDetailView` reaches up to 60 messages. Rules that keep it smooth:

- A `@Published` value fires `objectWillChange` on every set, also with the same value, and every screen that observes the `Store` (the open chat too) redraws. The polls (`Store.refresh` every 4 s, the chat's `load` every 2.5 s, `VoiceOutbox.settle`) set a value only when it changed (`if error != nil { error = nil }`). `Store.listAt` is not `@Published`: it changes on every poll and what the views show from it changes only with `updating` or `offline`.
- Nothing that changes on every scroll frame goes into `@State` of the chat: the open card's place is kept as the Bool `cardInSight` (`onGeometryChange` gives a Bool), not its y.
- The chat's rows are `.equatable()` (`EventView`, `FoldedCard`, their `==` beside them): typing into the reply box, a poll or a card's change redraws only the rows that changed. Their closures are new on every redraw but act the same for the same message, so `==` compares only whether there is one. A new field that changes what a row shows goes into its `==`.
- `Markdown.blocks` and `Markdown.inline` cache by text (NSCache), so a redraw never parses a message again. Android does the same with `remember(text)` in `Markdown` (its chat is a `LazyColumn` and its `StateFlow`s skip equal values, so the rest does not apply there).
- `WorkWave` (the working dots) ticks 30 times a second, not every frame.

The iPhone's data layer (less work per poll, fast taps):

- `Store.refresh` (every 4 s) loads the list first and says so at once (`updating`, `listAt`, `offline`, `error`); then the to-dos, issues and Bots in parallel (`loadAlongside`, `async let`). Every read sends the ETag of the copy the Store has (`API.tasks(etag:)`, `todos(etag:)`, `issues(etag:)`, `bots(etag:)` through `API.polled`); the server answers through `jsonCached`/`jsonCachedBy` (`routes/router.ts`), so an unchanged one is a 304: nothing decoded, nothing set. `loadIssues` (after an edit) always reads the whole list, as a local change may be on screen. The badge and `Push.prune` run only when the list changed (or once after the app came to the front), `ListCache.touch` at most every 30 s. A local change (`Optimistic.swift`) runs out after 15 s also when the list stays the same; one that moves a task into another list sets its `viewAt` to now (as the server does), so the row moves once; `TaskPatch.then` keeps pins and read marks.
- `Store.run` returns once the server took the action: the refresh after it is not awaited (the local change shows the result already).
- The saved list (`ListCache`) is read and decoded off the main thread at start (`loadSaved`/`takeSaved`); a list from the server that came first wins. `ChatCache.load(_:)` does the same for a chat (use it instead of `get` where a view can wait). At most 20 chats stay in memory (`ChatCache.memoryCap`; the rest on disk).
- `ChatCache.prefetch` (after a list change) skips tasks at work (the open chat's own poll loads those), asks for each chat at most every 60 s and with its ETag (`API.events(_:etag:)`; the events routes, web `routes/tasks.ts` and the phone listener `mobile.ts`, answer through `jsonCached`).
- Scene phase (`TaskdeskApp`): the polls stop only in the background; `.inactive` (Control Center, Face ID, the app switcher) stops and restarts nothing. Back after less than 30 s in the background (`Store.quickReturn`), `start(quick:)` skips the connection reset, the offline reset, `loadMe` and `Push.checkVault`.
- `/api/vault`: `ApprovalCenter` is the one reader (its poll every 6 s, with ETag; `loading` set before the request). `ApprovalsCard` reads `ApprovalCenter.vault` and asks it to read again only when its copy is older than 3 s; `Push.checkVault` uses the same answer. Settings pages that poll (`MacView`, `VaultView`) use a `.task` loop that skips a turn while a load is under way, never a `Timer.publish` kept in the view.
- The URLSession has no cache (`urlCache = nil`): the app keeps its own copies and sends its own ETags.

See also (notes that name the same files; read them before you change shared rules): `chat-load`, `phone-listener-ios-push`, `mac-guard`, `connectors-logins`, `protected-connectors`, `task-list-sync`.
