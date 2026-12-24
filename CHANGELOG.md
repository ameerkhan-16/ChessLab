# ChessLab Changelog

## v4.9.2 (2026-12-24)

### Fixed
- **Home Wi-Fi server connections on Android**: Permitted cleartext `http://` traffic to any private home Wi-Fi IP in `network_security_config.xml`, while blocking `http://` to public internet hosts with a clear `"Public servers must use https://. Only home network addresses can use http://."` message and showing the unencrypted Wi-Fi notice only for valid private `http://` URLs.
- **Import invalid game counts**: Non-chess text and illegal moves (e.g. `1. e4 e5 2. Ke3`) are cleanly counted as invalid rather than silently ignored, with explicit `"invalid game(s) skipped"` messaging and `"No valid PGN games found"` feedback.
- **Analytics Primary Account (Auto)**: Ensured the Analytics cache key tracks game IDs, review status, inclusion flags, and the active account filter so switching tabs or importing/deleting games never shows stale numbers.
- **Position Compare stale results**: Editing either FEN box or failing a comparison immediately clears previous comparison numbers and displays only the current error.
- **Daily Puzzle dates**: The Daily Puzzle header, solve screen header, and Daily Archive now display the viewed puzzle's real formatted date (e.g. `Mon, 21 Dec 2026`), showing `"Today"` only on today's puzzle, with solved state and stars tied to each day's `puzzle_key`.
- **Coach bubble mid-sentence cuts**: Rewrote sentence splitting with a chess-aware splitter (`splitCoachSentences`) so move numbers (`1.`, `12.`, `3...`, `2...Nc6`), abbreviations (`e.g.`, `i.e.`, `vs.`, `etc.`, `No.`), and SAN moves never break sentences mid-thought.

### Improved
- **Offline Opening Explorer ranking**: Ranked offline/book continuations by real popularity in both the Explorer tab and the Opening Learner's Explorer panel using a built-in early-move popularity table plus weighted ECO book line counts, with offline percentages clearly labeled `"book estimate"`.
- **Resign confirmation**: Added a `"Resign this game?"` confirmation dialog before resigning in Play vs Bots / Engine.
- **Mobile toasts & board coordinates**: Positioned phone toasts above the bottom navigation with 3-second auto-hide, consecutive duplicate suppression, and high-contrast light/dark error styling; tucked board file/rank coordinates tighter into square corners on phone screens.
- **Android Gemini API key storage**: Stored the optional Gemini API key strictly in `@capacitor/preferences` on Android (migrating and deleting any legacy `localStorage` entry).
- **v3.1 Engine Evaluation & Review**: Updated review accuracy to the v3.1 Lorentzian/win-loss curve, calibrated `k=0.0025` win-probability classifiers, anchored Game Rating estimation, enforced Stockfish 19 UCI hygiene, and added optional `UCI_ShowWDL` display.

### Developer
- **Modular `TrainingView`**: Split `TrainingView.tsx` into a ~180-line wrapper delegating to dedicated mode panels (`DailyPuzzlePanel`, `BrowsePuzzlesPanel`, `PatternTrainerPanel`, `PersonalPuzzlesPanel`, `GuessMovePanel`, `LiveBroadcastPanel`, and `PuzzleSolveWorkspace`) under `frontend/src/components/training/`.
- **Strict E2E & parity test coverage**: Tightened Playwright assertions in `chesslab.spec.ts`, added unit tests for offline explorer ranking, Position Compare, Daily Puzzle dates, coach sentence splitting, and import validation, and wired `chesslab_v3_golden_tests.json` into backend `pytest`.
- **Git hygiene**: Added Playwright report/output folders (`frontend/test-results/`, `frontend/playwright-report/`, `frontend/blob-report/`) to `.gitignore` and untracked `.last-run.json`.

## v4.9.1 (2026-12-21)

### 1. LAN Server Regression & Android Security Messaging (`7585048`)
- Kept `network_security_config.xml` strictly valid XML (HTTPS-only for internet, cleartext permitted only for `localhost`, `127.0.0.1`, `10.0.2.2` — no invalid wildcard IP ranges).
- Updated `SettingsModal.tsx` so when an `http://` non-loopback LAN URL fails to connect, a clear inline message explains that Android blocks cleartext `http://` to arbitrary LAN IPs and instructs switching to `https://` or adding that specific IP to `network_security_config.xml` for local builds.

### 2. Missed v4.9 UI Items (`7585048`)
- **Analysis Reset**: Added `onReset` prop to `AnalysisBoard.tsx` and wired it in `App.tsx` to clear the move list and start a fresh board (with confirmation when moves exist).
- **Login Screen**: Cleared username/email/phone/password fields on switching between Sign In and Server Account so typing in one never leaks into the other.
- **Compact Phone Login**: Shortened welcome copy and hid desktop-only feature cards on small screens so the Local Profile form and Continue as Guest fit without scrolling at `412x915`.
- **Board Coordinates**: Styled `darkSquareNotationStyle` / `lightSquareNotationStyle` (`9px`, tight padding) tucked into square corners to avoid overlapping edge pieces.
- **Coach Line Fix**: Fixed `sharpenExplanation()` regex in `OfflineCoachBubble.tsx` so chess move numbers like `"1. e4"` never truncate sentences mid-line.
- **Mobile Tab Scroll Hint**: Added a right-edge gradient fade and chevron (`›`) on the horizontally scrollable mobile tab row in `App.tsx`.
- **Turn Indicator Dot**: Replaced the static checkbox-like square on `CapturedMaterialStrip.tsx` with a live emerald turn-indicator dot showing whose turn it is to move.

### 3. Native Capacitor Plugins (`3edc6b4`)
- Installed and synced `@capacitor/preferences@9.0.2` and `@capacitor/share@9.0.2` (`npm install` + `npx cap sync android`).
- Updated `geminiClient.ts` to use typed `Preferences` directly on Android with boot-time hydration in `useAppStore.ts`.
- Updated `GameLibrary.tsx` to use typed `Share.share()` directly on Android for sharing game PGNs.

### 4. Playwright E2E Tests & CI Job
- Added `@playwright/test` devDependency, `frontend/playwright.config.ts`, `frontend/e2e/chesslab.spec.ts` (testing guest entry, PGN import, Game Review, Play vs Bot + resign, Training puzzles, and Settings reload persistence at `412x915` and `1440x900`).
- Added `test:e2e` script to `frontend/package.json`.
- Added `e2e-playwright` job to `.github/workflows/build-apk.yml` running `npx playwright install --with-deps chromium` on Ubuntu before executing `npm run test:e2e`.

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
