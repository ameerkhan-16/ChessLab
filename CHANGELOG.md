# ChessLab Changelog

## v4.9 (2026-12-21)

### Phase 1: Crashes and Data Safety (`68b280f`)
- **Settings > Server URL validation**: Added `validateServerUrl()` requiring valid `http://` or `https://` URLs with inline error feedback before saving. Added `pingServerHealth()` (`/api/health`, 4s timeout) before switching away from Offline Standalone Mode; unreachable servers display `"Can't reach that server"` while keeping local games and session safe.
- **Array safety**: Added `ensureArray()` guards across `useAppStore.ts` (`fetchCollections`, `fetchGames`, `refreshSavedVariations`) and `GameLibrary.tsx` so non-array server payloads never throw `v.filter is not a function`.
- **No silent logout on network errors**: `bootstrapAuth()` now clears auth tokens only on explicit `401`/`403` rejections.
- **Full-page ErrorBoundary**: Wrapped `<App />` in `<ErrorBoundary fullPage>` inside `main.tsx` to show a friendly `"Something went wrong"` screen with a **Reload** button instead of a blank screen.
- **Library delete confirmations**: Added confirmation dialogs for deleting games (`"Delete this game? This can't be undone."`) and folders.

### Phase 2: Security Hardening (`ee6bdb9`)
- **Gemini API key handling**: Sent via `x-goog-api-key` header instead of URL query parameter (`?key=`) in both `testGeminiApiKey` and `askGeminiDirect`. Added runtime Capacitor `Preferences` storage integration with local fallback. When a backend is connected, `CoachSidebar` routes Gemini calls through `/api/coach/ask` instead of direct client calls.
- **PBKDF2 local PIN hashing**: Added Web Crypto PBKDF2-SHA256 (`100,000` iterations, random 16-byte salt per profile) in `offlineStorage.ts` with automatic migration of legacy FNV-1a (`p_...`) hashes on successful verification.
- **Backend production guards**:
  - `auth.py`: Verification codes are only returned in API responses when `ENVIRONMENT` is explicitly `"development"`.
  - `config.py`: Refuses to start in `"production"` if `SECRET_KEY` is still the default value.
- **Android network security**: Disabled `cleartext` and `allowMixedContent` in `capacitor.config.ts` and restricted cleartext traffic in `network_security_config.xml` to local loopback (`localhost`, `127.0.0.1`, `10.0.2.2`).
- **Git hygiene**: Untracked committed `*.tsbuildinfo` files and added `*.tsbuildinfo` to `.gitignore`.
- **Tests**: Added `frontend/src/__tests__/security.test.ts` and `backend/tests/test_security.py`.

### Phase 3: Game Review Quality (`2ff24ce`)
- **Lichess-style game accuracy**: Implemented `computeLichessGameAccuracy()` as the mean of a volatility-weighted average (sliding window stddev of win%) and the harmonic mean of move accuracies, excluding book moves. Per-move win% and accuracy formulas remain unchanged.
- **`missed_opportunity` gating**: Restricted to positions where best-move win% ≥ 70% and played move drops it by 8–15% in both `offlineReviewEngine.ts` and `liveClassifier.ts`.
- **Brilliant & SEE sacrifices**: Added `computeStaticExchangeEval()` (SEE) so sacrifices giving up ≥ 2 pawns (≥ 200 cp) qualify even on defended squares (tested against Morphy's Opera Game `10.Nxb5`). Raised `winMoverBefore` threshold from `88` to `95`.
- **What-if classification depth**: Raised live what-if evaluation threshold in `App.tsx` from depth `6` to depth `14`.
- **Critical moments**: Excluded checkmating moves (e.g. `17.Rd8#`) from Critical Moment mistakes and `weakest_moves`.
- **Endgame phase card**: Hidden in `GameReviewPanel.tsx` when a game has no endgame moves.
- **Game Performance & Estimated Strength**: Renamed `"Est. Rating"` to `"Game Performance"` shown as a range (`±125`, or `±200` for games under 25 moves). Added an `"Estimated strength"` card in `AnalyticsView.tsx` averaging Game Performance over the user's last 20 reviewed games.
- **Tests**: Added `frontend/src/__tests__/reviewQuality.test.ts`.

### Phase 4: Play vs Bots Layout (`e711a86`)
- **`useResponsiveBoardSize.ts`**: Switched to layout viewport height (aligned with `100dvh`), debounced resize events (150ms), and ignored height shifts under 80px when width is unchanged (mobile URL bar show/hide).
- **`PlayVsEngineView.tsx`**: Replaced hardcoded `pt-[142px]` and floating absolute bubble with normal-flow fixed-height (`h-[56px]`, `line-clamp-2`) speech bubble and `ResizeObserver` height measurement. On mobile (`< 768px`), the header, bubble, player bars, board, and primary controls fit on one screen with secondary panels toggled via a collapsible Moves button. Desktop retains side-by-side layout.

### Phase 5: Behaviour Bugs (`611bfef`)
- **Bot end reasons & auto-save**: Added `GameEndReason` to `getBotChatMessage()` so bots only say `"Checkmate!"` on actual checkmate (never on resignation). Saved resigned games with real `Result` (`1-0` / `0-1`) and `Termination` PGN header. Auto-saved finished bot games to Library.
- **Opening theory accuracy**: Removed the bogus `ply <= 12` fallback in `offlineCoach.ts` so `"Follows theory"` only fires for genuine book moves.
- **Offline Explorer ordering**: Added popularity sorting for start-position and ECO continuations in `offlineBackend.ts` and removed the premature 12-move cutoff.
- **Daily Puzzle consistency**: Added deterministic `pickDailyPuzzleForDate()` (FNV-1a hash keyed by local `YYYY-MM-DD`) shared by both `/api/training/daily` and `/api/training/daily-history`.
- **Analytics**: Persisted selected Primary Account in `localStorage`, sorted Accuracy Trends oldest-first by date, and updated excluded label to `"X games excluded (not your games)"`.
- **Auth screen**: Replaced raw `"Request failed (500)"` with a friendly offline message when the server is unreachable.
- **Tests**: Added `frontend/src/__tests__/phase5Behaviours.test.ts`.

### Phase 6: Import and Library (`4298d3f`)
- **ImportModal**:
  - Unified import limit copy to `10,000` everywhere.
  - Separated unreadable PGN failures from skipped duplicates (`"X game(s) couldn't be read"` shown in error toast/inline when nothing was imported).
  - Cleared stuck `streamStatus` progress on errors and displayed inline error banner.
  - Cleared stale errors on tab switch and success.
  - Added `Escape` key handler to close the modal.
  - Replaced raw `chess.js` errors with `"That doesn't look like a FEN"`.
- **GameLibrary**:
  - Offline Share now uses Capacitor Share / Web Share API (`navigator.share`) / clipboard PGN fallback instead of `"Analysis set to private"`.
  - Added 250ms debounced live search as you type.

### Phase 7: Visual Polish (`6056200`)
- Scroll to top automatically when switching tabs (`useAppStore.ts`).
- Shortened `Night (Dark)` / `Day (Light)` buttons to `Night` / `Day` with `whitespace-nowrap`.
- Updated Beginner tier label to `Beginner (400–980)` to include Club Novice Sam (980).
- Replaced `uciok` jargon pill with `Engine ready`.
- Replaced `python-chess` copy in `CoachSidebar` with `"checked against the real board"`.
- Game Review eval graph: disabled Recharts animation (`isAnimationActive={false}`), normalized `eval_cp` to numeric values, and fixed container height (`height={144}`) so the line renders reliably on web and Android.
- Long player names in Game Review now wrap with full `title` instead of truncating.
- Moved toast notifications to bottom `z-40` and hid them while modals are open.
- `CapturedMaterialStrip` hides bogus captured piece icons on custom FENs/drills with >18 missing pieces and shows material difference only.

### Phase 8: Performance and Cleanup (`f454995`)
- Lazy-loaded all 6 secondary tabs (`GameLibrary`, `PlayVsEngineView`, `OpeningExplorerView`, `AnalyticsView`, `TrainingView`, `ToolsAndCompareView`) with `React.lazy` and `Suspense`, reducing the main `index.js` chunk from `1,366 kB` to `1,074 kB` (`382 kB` → `314 kB` gzip).

### Deferred / Notes
- `@capacitor/preferences` and `@capacitor/share` native plugins were not added to `package.json` to avoid breaking the Android Gradle build without native sync; runtime plugin checks (`window.Capacitor?.Plugins?.Preferences` / `Share`) are wired with web/local fallbacks.
- Playwright E2E browser tests were not installed in this environment (not in `devDependencies`).
- Splitting `TrainingView.tsx` (~2,400 lines) into sub-components was deferred to avoid risky regression without visual E2E coverage.
- Local LAN server dynamic cleartext allowlisting on Android requires a runtime proxy or HTTPS server since `network_security_config.xml` is static at APK build time; `localhost`, `127.0.0.1`, and `10.0.2.2` are allowed in cleartext.
