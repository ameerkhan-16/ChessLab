import React, { useEffect, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Arrow } from "react-chessboard";
import {
  AlertTriangle,
  Bot,
  Cpu,
  Crown,
  Lightbulb,
  MessageSquare,
  Play,
  RotateCcw,
  Save,
  Shuffle,
  Swords,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import {
  BOT_ROSTER,
  BotTier,
  ChessBotProfile,
  chooseBotMoveFromEval,
  getBotChatMessage,
  getBotStrengthConfig,
} from "../lib/bots";
import { classifyMoveSound, playChessSound } from "../lib/soundAndVoice";
import { ENGINE_CATALOG, StockfishEngineClient, uciPvToSan } from "../lib/stockfishWorker";
import { useResponsiveBoardSize } from "../lib/useResponsiveBoardSize";
import { useAppStore } from "../store/useAppStore";
import { EngineId } from "../types/chess";
import { AnalysisBoard } from "./AnalysisBoard";
import { EvalBar } from "./EvalBar";
import { OfflineCoachBubble } from "./OfflineCoachBubble";

interface ChatMsg {
  sender: string;
  text: string;
  time: string;
}

const TIER_LABELS: Record<BotTier, string> = {
  beginner: "Beginner (400–950)",
  intermediate: "Intermediate (1150–1600)",
  advanced: "Advanced (1800–2200)",
  master: "Master & Famous Styles (2350+)",
};

export const PlayVsEngineView: React.FC = () => {
  const {
    boardThemeId,
    pieceThemeId,
    engineSettings,
    user,
    fetchGames,
    selectGame,
    setActiveTab,
    pushToast,
  } = useAppStore();

  const [mode, setMode] = useState<"bots" | "custom_engine" | "engine_vs_engine">("bots");
  const [selectedTier, setSelectedTier] = useState<BotTier>("intermediate");
  const [selectedBot, setSelectedBot] = useState<ChessBotProfile>(
    BOT_ROSTER.find((b) => b.id === "bot-viktor") || BOT_ROSTER[0]
  );

  const [selectedEngineId, setSelectedEngineId] = useState<EngineId>(engineSettings.engineId);
  const [sidePreference, setSidePreference] = useState<"white" | "black" | "random">("white");
  const [humanColor, setHumanColor] = useState<"white" | "black">("white");
  const [skillLevel, setSkillLevel] = useState(10); // 0..20
  const [engineDepth, setEngineDepth] = useState(12);
  const [unlockHighDepth, setUnlockHighDepth] = useState(false);

  const [whiteEngineId, setWhiteEngineId] = useState<EngineId>("stockfish-19-lite");
  const [blackEngineId, setBlackEngineId] = useState<EngineId>("fairy-stockfish");
  const [whiteBotSkill, setWhiteBotSkill] = useState(15);
  const [blackBotSkill, setBlackBotSkill] = useState(15);

  const gameRef = useRef<Chess>(new Chess());
  const [fen, setFen] = useState(gameRef.current.fen());
  const [prevFen, setPrevFen] = useState<string>(new Chess().fen());
  const [movesSan, setMovesSan] = useState<string[]>([]);
  const [lastMoveUci, setLastMoveUci] = useState<string | null>(null);
  const [hintArrows, setHintArrows] = useState<Arrow[]>([]);
  const [hintText, setHintText] = useState<string | null>(null);
  const [evalCp, setEvalCp] = useState<number | null>(0);
  const [mate, setMate] = useState<number | null>(null);
  const [gameStatus, setGameStatus] = useState<string>("Pick your bot and side, then tap Play");
  const [gameStarted, setGameStarted] = useState<boolean>(false);
  const [threefoldAvailable, setThreefoldAvailable] = useState(false);
  const [eveRunning, setEveRunning] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [chatLog, setChatLog] = useState<ChatMsg[]>([]);

  const boardContainerRef = useRef<HTMLDivElement | null>(null);
  const engineWhiteRef = useRef<StockfishEngineClient | null>(null);
  const engineBlackRef = useRef<StockfishEngineClient | null>(null);
  const eveStopRef = useRef(false);
  const prevEvalRef = useRef<number>(0);

  useEffect(() => {
    engineWhiteRef.current = new StockfishEngineClient(false, selectedEngineId);
    engineBlackRef.current = new StockfishEngineClient(false, blackEngineId);
    return () => {
      eveStopRef.current = true;
      engineWhiteRef.current?.terminate();
      engineBlackRef.current?.terminate();
    };
  }, []);

  const appendChat = (sender: string, text: string) => {
    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    setChatLog((prev) => [...prev.slice(-24), { sender, text, time: now }]);
  };

  useEffect(() => {
    if (mode === "bots") {
      setChatLog([
        {
          sender: selectedBot.name,
          text: getBotChatMessage(selectedBot, "greeting"),
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    }
  }, [selectedBot.id, mode]);

  const evaluateGameEnd = (chess: Chess, bot?: ChessBotProfile) => {
    const rep = chess.isThreefoldRepetition();
    setThreefoldAvailable(rep && !chess.isGameOver());

    if (chess.isCheckmate()) {
      const winner = chess.turn() === "w" ? "Black" : "White";
      setGameStatus(`Checkmate! ${winner} wins.`);
      if (bot) {
        const humanWon =
          (winner === "White" && humanColor === "white") ||
          (winner === "Black" && humanColor === "black");
        appendChat(bot.name, getBotChatMessage(bot, humanWon ? "player_win" : "bot_win"));
      }
      return true;
    }
    if (rep) {
      setGameStatus("Draw by Threefold Repetition!");
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    if (chess.isStalemate()) {
      setGameStatus("Draw by Stalemate!");
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    if (chess.isInsufficientMaterial()) {
      setGameStatus("Draw by Insufficient Material!");
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    if (chess.isDraw()) {
      setGameStatus("Draw (50-move rule / repetition)!");
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    setGameStatus(`${chess.turn() === "w" ? "White" : "Black"} to move`);
    return false;
  };

  const triggerEngineMove = async (opts?: {
    skill?: number;
    depth?: number;
    engineId?: EngineId;
    profile?: "balanced" | "aggressive" | "solid" | "max_strength";
    bot?: ChessBotProfile;
    useWhiteClient?: boolean;
  }) => {
    const chess = gameRef.current;
    if (chess.isGameOver() || chess.isThreefoldRepetition()) return null;
    const client = opts?.useWhiteClient === false ? engineBlackRef.current : engineWhiteRef.current;
    if (!client) return null;

    const bot = opts?.bot ?? (mode === "bots" ? selectedBot : undefined);
    const skill = opts?.skill ?? (bot ? bot.skillLevel : skillLevel);
    const depth = opts?.depth ?? (bot ? bot.depth : engineDepth);
    const engId = opts?.engineId ?? selectedEngineId;
    const prof = opts?.profile ?? (bot ? bot.engineProfile : "balanced");

    setThinking(true);
    try {
      // Check bot opening book first
      let chosenUci: string | null = null;
      const history = chess.history();
      if (bot?.openingBook && history.length < bot.openingBook.length) {
        const expectedPrefix = bot.openingBook.slice(0, history.length);
        const matchesPrefix = expectedPrefix.every((s, idx) => s === history[idx]);
        if (matchesPrefix) {
          const bookSan = bot.openingBook[history.length];
          try {
            const probe = new Chess(chess.fen());
            const bm = probe.move(bookSan);
            if (bm) {
              chosenUci = `${bm.from}${bm.to}${bm.promotion || ""}`;
            }
          } catch {
            chosenUci = null;
          }
        }
      }

      if (!chosenUci) {
        const botCfg = bot ? getBotStrengthConfig(bot) : null;
        const reqDepth = botCfg ? botCfg.depth : depth;
        const reqMovetime = botCfg ? botCfg.movetimeMs : depth > 24 ? 0 : Math.max(250, depth * 80);
        const reqMultiPv = botCfg ? botCfg.multiPv : 1;
        const reqSkill = botCfg ? botCfg.skillLevel : skill;
        const res = await client.analyzePosition(chess.fen(), {
          depth: reqDepth,
          movetimeMs: reqMovetime,
          multiPv: reqMultiPv,
          skillLevel: reqSkill,
          limitStrength: botCfg ? botCfg.limitStrength : false,
          uciElo: botCfg ? botCfg.uciElo : undefined,
          engineId: engId,
          profile: prof,
        });
        setEvalCp(res.eval_cp);
        setMate(res.mate);
        chosenUci = bot ? chooseBotMoveFromEval(bot, res) : res.best_move_uci;

        // Check for dramatic eval shift to trigger contextual bot chat
        if (bot && res.eval_cp !== null) {
          const humanSign = humanColor === "white" ? 1 : -1;
          const prevHuman = prevEvalRef.current * humanSign;
          const nowHuman = res.eval_cp * humanSign;
          if (prevHuman - nowHuman >= 220) {
            appendChat(bot.name, getBotChatMessage(bot, "player_blunder"));
          } else if (nowHuman - prevHuman >= 160) {
            appendChat(bot.name, getBotChatMessage(bot, "player_strong", history[history.length - 1]));
          }
          prevEvalRef.current = res.eval_cp;
        }
      }

      if (chosenUci) {
        const from = chosenUci.slice(0, 2);
        const to = chosenUci.slice(2, 4);
        const promotion = chosenUci.length > 4 ? chosenUci[4] : undefined;
        const moveBeforeFen = chess.fen();
        const move = chess.move({ from, to, promotion });
        if (move) {
          const nextFen = chess.fen();
          const nextMoves = chess.history();
          setPrevFen(moveBeforeFen);
          setFen(nextFen);
          setMovesSan(nextMoves);
          setLastMoveUci(chosenUci);
          setHintArrows([]);
          setHintText(null);

          const ended = evaluateGameEnd(chess, bot);
          playChessSound(
            classifyMoveSound({
              san: move.san,
              flags: move.flags,
              captured: move.captured,
              isCheck: chess.inCheck(),
              isGameOver: ended,
            })
          );
          if (!ended && bot) {
            if (chess.inCheck()) {
              appendChat(bot.name, getBotChatMessage(bot, "check", move.san));
            } else if (move.flags.includes("k") || move.flags.includes("q")) {
              appendChat(bot.name, getBotChatMessage(bot, "castle", move.san));
            } else if (move.captured && Math.random() < 0.45) {
              appendChat(bot.name, getBotChatMessage(bot, "capture", move.san));
            }
          }
          return { fen: nextFen, moves: nextMoves, over: ended };
        }
      }
    } catch (err: any) {
      pushToast(err?.message || "Engine move failed", "error");
    } finally {
      setThinking(false);
    }
    return null;
  };

  const clearStaleMatchPreview = (nextStatus = "Pick your side, then tap Play") => {
    eveStopRef.current = true;
    setEveRunning(false);
    engineWhiteRef.current?.stopSearch();
    engineBlackRef.current?.stopSearch();
    setThinking(false);
    const fresh = new Chess();
    gameRef.current = fresh;
    prevEvalRef.current = 0;
    setPrevFen(fresh.fen());
    setFen(fresh.fen());
    setMovesSan([]);
    setLastMoveUci(null);
    setHintArrows([]);
    setHintText(null);
    setEvalCp(0);
    setMate(null);
    setThreefoldAvailable(false);
    setGameStarted(false);
    setGameStatus(nextStatus);
  };

  const scrollToBoard = () => {
    window.setTimeout(() => {
      boardContainerRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
  };

  const startWithSidePreference = async (
    pref: "white" | "black" | "random",
    targetMode = mode,
    targetBot = selectedBot
  ) => {
    setSidePreference(pref);
    const resolved: "white" | "black" =
      pref === "random" ? (Math.random() < 0.5 ? "white" : "black") : pref;
    setHumanColor(resolved);
    setGameStarted(true);
    scrollToBoard();
    await resetGame(resolved, targetMode, targetBot, pref === "random");
  };

  const resetGame = async (
    startColor = humanColor,
    targetMode = mode,
    targetBot = selectedBot,
    wasRandom = false
  ) => {
    eveStopRef.current = true;
    setEveRunning(false);
    const fresh = new Chess();
    gameRef.current = fresh;
    prevEvalRef.current = 0;
    setPrevFen(fresh.fen());
    setFen(fresh.fen());
    setMovesSan([]);
    setLastMoveUci(null);
    setHintArrows([]);
    setHintText(null);
    setEvalCp(0);
    setMate(null);
    setThreefoldAvailable(false);
    setGameStatus(
      wasRandom
        ? `Random assigned you ${startColor.toUpperCase()} — White to move`
        : "White to move"
    );
    if (targetMode === "bots") {
      setChatLog([
        {
          sender: targetBot.name,
          text: getBotChatMessage(targetBot, "greeting"),
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    }
    if ((targetMode === "bots" || targetMode === "custom_engine") && startColor === "black") {
      await triggerEngineMove({ bot: targetMode === "bots" ? targetBot : undefined });
    }
  };

  const onHumanMove = (from: string, to: string, promotion?: string): boolean => {
    if (mode === "engine_vs_engine" || thinking) return false;
    const chess = gameRef.current;
    const turnColor = chess.turn() === "w" ? "white" : "black";
    if (turnColor !== humanColor || chess.isGameOver() || chess.isThreefoldRepetition()) return false;
    const moveBeforeFen = chess.fen();
    try {
      const move = chess.move({ from, to, promotion: promotion || "q" });
      if (!move) return false;
      const nextFen = chess.fen();
      const nextMoves = chess.history();
      setPrevFen(moveBeforeFen);
      setFen(nextFen);
      setMovesSan(nextMoves);
      setLastMoveUci(`${from}${to}${promotion || ""}`);
      setHintArrows([]);
      setHintText(null);

      const bot = mode === "bots" ? selectedBot : undefined;
      if (!gameStarted) setGameStarted(true);
      const ended = evaluateGameEnd(chess, bot);
      playChessSound(
        classifyMoveSound({
          san: move.san,
          flags: move.flags,
          captured: move.captured,
          isCheck: chess.inCheck(),
          isGameOver: ended,
        })
      );
      if (!ended) {
        if (bot && (move.flags.includes("k") || move.flags.includes("q")) && Math.random() < 0.7) {
          appendChat(bot.name, getBotChatMessage(bot, "castle", move.san));
        }
        window.setTimeout(() => {
          triggerEngineMove({ bot });
        }, 120);
      }
      return true;
    } catch {
      return false;
    }
  };

  const requestHint = async () => {
    if (!engineWhiteRef.current || thinking) return;
    setThinking(true);
    try {
      const res = await engineWhiteRef.current.analyzePosition(gameRef.current.fen(), {
        depth: Math.max(12, Math.min(20, engineDepth)),
        movetimeMs: 850,
        multiPv: 2,
        skillLevel: 20,
        limitStrength: false,
        engineId: selectedEngineId,
      });
      setEvalCp(res.eval_cp);
      setMate(res.mate);
      if (res.best_move_uci) {
        const from = res.best_move_uci.slice(0, 2);
        const to = res.best_move_uci.slice(2, 4);
        setHintArrows([{ startSquare: from, endSquare: to, color: "#f59e0b" }]);
        const sans = uciPvToSan(gameRef.current.fen(), res.pv_uci, 4);
        setHintText(`Suggested: ${sans.join(" ")}`);
      }
    } finally {
      setThinking(false);
    }
  };

  const startEngineVsEngine = async () => {
    if (eveRunning) {
      eveStopRef.current = true;
      setEveRunning(false);
      return;
    }
    eveStopRef.current = false;
    setEveRunning(true);
    if (gameRef.current.isGameOver() || gameRef.current.isThreefoldRepetition()) {
      const fresh = new Chess();
      gameRef.current = fresh;
      setFen(fresh.fen());
      setMovesSan([]);
      setThreefoldAvailable(false);
    }
    for (let ply = 0; ply < 180; ply++) {
      if (eveStopRef.current) break;
      const c = gameRef.current;
      if (c.isGameOver() || c.isThreefoldRepetition()) break;
      const isWhite = c.turn() === "w";
      const next = await triggerEngineMove({
        skill: isWhite ? whiteBotSkill : blackBotSkill,
        depth: Math.min(18, engineDepth),
        engineId: isWhite ? whiteEngineId : blackEngineId,
        useWhiteClient: isWhite,
      });
      if (!next || next.over) break;
      await new Promise((r) => setTimeout(r, 220));
    }
    setEveRunning(false);
  };

  const saveGameToLibrary = async () => {
    if (movesSan.length === 0) {
      pushToast("Play at least one move before saving.", "error");
      return;
    }
    const c = new Chess();
    for (const san of movesSan) {
      c.move(san);
    }
    const resultHeader = c.isCheckmate()
      ? c.turn() === "w"
        ? "0-1"
        : "1-0"
      : c.isDraw() || threefoldAvailable
      ? "1/2-1/2"
      : "*";

    const playerName = user?.username || "You";
    const opponentName =
      mode === "bots"
        ? `${selectedBot.name}`
        : `${ENGINE_CATALOG.find((e) => e.id === selectedEngineId)?.shortName || "Engine"} (Lvl ${skillLevel})`;
    const whitePlayer =
      mode === "engine_vs_engine"
        ? `${whiteEngineId} (Lvl ${whiteBotSkill})`
        : humanColor === "white"
        ? playerName
        : opponentName;
    const blackPlayer =
      mode === "engine_vs_engine"
        ? `${blackEngineId} (Lvl ${blackBotSkill})`
        : humanColor === "black"
        ? playerName
        : opponentName;
    const eventLabel =
      mode === "engine_vs_engine"
        ? "Engine vs Engine Match"
        : mode === "bots"
        ? `Match vs ${selectedBot.name}`
        : "Play vs Engine";
    const sourceTag =
      mode === "engine_vs_engine" ? "engine_vs_engine" : mode === "bots" ? "bot" : "vs_engine";
    const dateNow = new Date().toISOString().slice(0, 10).replace(/-/g, ".");

    c.header(
      "Event",
      eventLabel,
      "Site",
      "ChessLab Local",
      "Date",
      dateNow,
      "White",
      whitePlayer,
      "Black",
      blackPlayer,
      "Result",
      resultHeader
    );
    if (mode === "bots" && humanColor === "white") {
      c.header("BlackElo", String(selectedBot.elo));
    } else if (mode === "bots" && humanColor === "black") {
      c.header("WhiteElo", String(selectedBot.elo));
    }

    const res = await apiRequest<{ games: Array<{ id: string }> }>("/api/games/import/pgn-paste", {
      method: "POST",
      body: JSON.stringify({
        pgn: c.pgn(),
        source: sourceTag,
        user_color: mode === "engine_vs_engine" ? null : humanColor,
        include_in_analytics: false,
      }),
    });
    await fetchGames();
    if (res.games?.[0]) {
      await selectGame(res.games[0].id);
      setActiveTab("analysis");
    }
    pushToast("Saved to Library for Analysis (excluded from online stats by default).", "success");
  };

  const botsInTier = BOT_ROSTER.filter((b) => b.tier === selectedTier);
  const boardSize = useResponsiveBoardSize(500, 290);

  return (
    <div className="grid md:grid-cols-[auto_1fr] gap-4 items-start w-full max-w-full min-w-0">
      <div ref={boardContainerRef} className="flex flex-col gap-2 items-center w-full max-w-full min-w-0 scroll-mt-14">
        <div className="w-full max-w-full min-w-0" style={{ maxWidth: boardSize + 28 }}>
          <OfflineCoachBubble
            fenBefore={prevFen}
            moveUci={lastMoveUci}
            moveSan={movesSan.length ? movesSan[movesSan.length - 1] : null}
            ply={movesSan.length}
            voiceChannel="coach"
          />
        </div>
        <div className="flex items-start gap-2 justify-center w-full max-w-full min-w-0">
          <EvalBar evalCp={evalCp} mate={mate} orientation={humanColor} heightPx={boardSize} />
          <div style={{ maxWidth: boardSize }} className="flex-1 max-w-full min-w-0">
            <AnalysisBoard
              fen={fen}
              orientation={humanColor}
              boardThemeId={boardThemeId}
              pieceThemeId={pieceThemeId}
              onMoveAttempt={onHumanMove}
              onFlip={() => setHumanColor((c) => (c === "white" ? "black" : "white"))}
              onNavigate={() => {}}
              arrows={hintArrows}
              lastMoveUci={lastMoveUci}
              interactive={mode !== "engine_vs_engine"}
              showPlayback={false}
              boardWidth={boardSize}
            />
          </div>
        </div>

        {/* Bot Chat Box in Bot Mode */}
        {mode === "bots" && (
          <div className="w-full rounded-lg bg-slate-900 border border-slate-800 p-2.5 space-y-1.5" style={{ maxWidth: boardSize + 34 }}>
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-emerald-400" />
                {selectedBot.name} <span className="font-mono text-slate-400">({selectedBot.elo})</span>
              </span>
              <span className="text-[11px] text-slate-400">{selectedBot.tagline}</span>
            </div>
            <div className="max-h-28 overflow-y-auto space-y-1.5 pr-1">
              {chatLog.map((c, idx) => (
                <div
                  key={idx}
                  className="px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-800 text-xs flex justify-between gap-2"
                >
                  <span className="text-slate-200">{c.text}</span>
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">{c.time}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-4 min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-white flex items-center gap-2">
            <Swords className="w-4 h-4 text-emerald-400" />
            Play &amp; Engine Arena
          </h2>
          <div className="cl-tab-group">
            <button
              type="button"
              onClick={() => {
                setMode("bots");
                clearStaleMatchPreview("Select a bot and side, then tap Play");
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                mode === "bots" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Crown className="w-3.5 h-3.5" />
              Bots
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("custom_engine");
                clearStaleMatchPreview("Configure engine and side, then tap Play");
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                mode === "custom_engine" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Bot className="w-3.5 h-3.5" />
              Custom Engine
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("engine_vs_engine");
                clearStaleMatchPreview("Configure both engines and start match");
              }}
              className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
                mode === "engine_vs_engine" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              Engine vs Engine
            </button>
          </div>
        </div>

        {/* Status + Threefold Repetition notice */}
        <div className="p-2.5 rounded-md bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-medium text-slate-200">{gameStatus}</span>
          <div className="flex items-center gap-2">
            {threefoldAvailable && (
              <button
                type="button"
                onClick={() => setGameStatus("Draw claimed by Threefold Repetition!")}
                className="px-2 py-1 rounded bg-amber-500/15 text-amber-300 border border-amber-500/35 font-medium cursor-pointer"
              >
                Claim 3-Fold Draw
              </button>
            )}
            {thinking && <span className="font-mono text-emerald-400 text-[11px]">Thinking…</span>}
          </div>
        </div>

        {mode === "bots" && (
          <div className="space-y-3">
            {/* Tier Tabs */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {(Object.keys(TIER_LABELS) as BotTier[]).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  onClick={() => {
                    setSelectedTier(tier);
                    const first = BOT_ROSTER.find((b) => b.tier === tier);
                    if (first) {
                      setSelectedBot(first);
                      clearStaleMatchPreview(`Selected ${first.name} (${first.elo}) — tap Play to start`);
                    }
                  }}
                  className={`px-2 py-1.5 rounded-xl border text-[11px] font-medium cursor-pointer text-center ${
                    selectedTier === tier
                      ? "bg-emerald-600/20 border-emerald-500 text-emerald-300"
                      : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                  }`}
                >
                  {TIER_LABELS[tier]}
                </button>
              ))}
            </div>

            {/* Bot Cards in Selected Tier */}
            <div className="grid sm:grid-cols-3 gap-2">
              {botsInTier.map((bot) => (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => {
                    setSelectedBot(bot);
                    clearStaleMatchPreview(`Selected ${bot.name} (${bot.elo}) — tap Play to start`);
                  }}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    selectedBot.id === bot.id
                      ? "border-emerald-500 bg-emerald-500/10"
                      : "border-slate-800 bg-slate-950 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-lg">{bot.avatar}</span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300">
                      {bot.elo}
                    </span>
                  </div>
                  <div className="font-semibold text-xs text-white mt-1 truncate">{bot.name}</div>
                  <div className="text-[10px] text-emerald-400/90 font-medium truncate mt-0.5">
                    {bot.openingPreference}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 line-clamp-2">{bot.tagline}</div>
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-slate-400 mb-1">
                  Play As {sidePreference === "random" ? `(Assigned: ${humanColor})` : ""}
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSidePreference("white")}
                    className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                      sidePreference === "white"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    White
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidePreference("random")}
                    className={`py-2 rounded-xl border font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                      sidePreference === "random"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Random
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidePreference("black")}
                    className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                      sidePreference === "black"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    Black
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">Engine Backend</label>
                <select
                  value={selectedEngineId}
                  onChange={(e) => setSelectedEngineId(e.target.value as EngineId)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800"
                >
                  {ENGINE_CATALOG.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <button
              type="button"
              onClick={() => startWithSidePreference(sidePreference, "bots", selectedBot)}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-sm"
            >
              <Play className="w-4 h-4 fill-current" />
              Play vs {selectedBot.name} ({selectedBot.elo}) as{" "}
              {sidePreference === "random" ? "Random Side" : sidePreference === "white" ? "White" : "Black"}
            </button>
          </div>
        )}

        {mode === "custom_engine" && (
          <div className="space-y-3 text-xs">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">Engine</label>
                <select
                  value={selectedEngineId}
                  onChange={(e) => setSelectedEngineId(e.target.value as EngineId)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800"
                >
                  {ENGINE_CATALOG.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">
                  Play As {sidePreference === "random" ? `(Assigned: ${humanColor})` : ""}
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSidePreference("white")}
                    className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                      sidePreference === "white"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    White
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidePreference("random")}
                    className={`py-2 rounded-xl border font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                      sidePreference === "random"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                    Random
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidePreference("black")}
                    className={`py-2 rounded-xl border font-semibold cursor-pointer ${
                      sidePreference === "black"
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    Black
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => startWithSidePreference(sidePreference, "custom_engine", selectedBot)}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              Play vs Custom Engine as{" "}
              {sidePreference === "random" ? "Random Side" : sidePreference === "white" ? "White" : "Black"}
            </button>

            <div>
              <label className="block text-slate-400 mb-1">
                Skill Level ({skillLevel}/20 • ~{700 + skillLevel * 105} Elo)
              </label>
              <input
                type="range"
                min={0}
                max={20}
                value={skillLevel}
                onChange={(e) => setSkillLevel(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
            </div>

            <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span>Search Depth: {engineDepth}</span>
                <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-amber-300">
                  <input
                    type="checkbox"
                    checked={unlockHighDepth}
                    onChange={(e) => {
                      const on = e.target.checked;
                      setUnlockHighDepth(on);
                      if (!on && engineDepth > 24) setEngineDepth(18);
                    }}
                    className="accent-amber-500"
                  />
                  High-Depth (up to 60)
                </label>
              </div>
              <input
                type="range"
                min={4}
                max={unlockHighDepth ? 60 : 24}
                value={engineDepth}
                onChange={(e) => setEngineDepth(Number(e.target.value))}
                className="w-full accent-emerald-500"
              />
              {unlockHighDepth && (
                <div className="text-[11px] text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  High depths (25–60) take much longer per move on 4 GB RAM / Intel i3.
                </div>
              )}
            </div>
          </div>
        )}

        {mode === "engine_vs_engine" && (
          <div className="space-y-3 text-xs">
            <div className="grid sm:grid-cols-2 gap-3">
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <label className="block text-slate-400">White Engine</label>
                <select
                  value={whiteEngineId}
                  onChange={(e) => setWhiteEngineId(e.target.value as EngineId)}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700"
                >
                  {ENGINE_CATALOG.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.shortName}
                    </option>
                  ))}
                </select>
                <label className="block text-slate-400">Skill ({whiteBotSkill}/20)</label>
                <input
                  type="range"
                  min={0}
                  max={20}
                  value={whiteBotSkill}
                  onChange={(e) => setWhiteBotSkill(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                <label className="block text-slate-400">Black Engine</label>
                <select
                  value={blackEngineId}
                  onChange={(e) => setBlackEngineId(e.target.value as EngineId)}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-900 border border-slate-700"
                >
                  {ENGINE_CATALOG.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.shortName}
                    </option>
                  ))}
                </select>
                <label className="block text-slate-400">Skill ({blackBotSkill}/20)</label>
                <input
                  type="range"
                  min={0}
                  max={20}
                  value={blackBotSkill}
                  onChange={(e) => setBlackBotSkill(Number(e.target.value))}
                  className="w-full accent-emerald-500"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={startEngineVsEngine}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                {eveRunning ? "Pause Match" : "Start Engine vs Engine"}
              </button>
              <button
                type="button"
                onClick={() => resetGame("white", "engine_vs_engine")}
                className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Reset
              </button>
              <button
                type="button"
                onClick={saveGameToLibrary}
                className="px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-medium flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                Save Match
              </button>
            </div>
          </div>
        )}

        {mode !== "engine_vs_engine" && (gameStarted || movesSan.length > 0) && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={requestHint}
              disabled={thinking}
              title="Show best move hint"
              className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Lightbulb className="w-4 h-4" />
              Hint
            </button>
            <button
              type="button"
              onClick={() => startWithSidePreference(sidePreference, mode, selectedBot)}
              title="Start new game"
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              New Game
            </button>
            <button
              type="button"
              onClick={saveGameToLibrary}
              title="Save game & open in Analysis"
              className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-4 h-4" />
              Save &amp; Review
            </button>
          </div>
        )}

        {hintText && (
          <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs font-mono text-amber-200">
            {hintText}
          </div>
        )}

        {/* Move log — hidden when browsing/selecting a new bot before starting */}
        {(gameStarted || movesSan.length > 0 || mode === "engine_vs_engine") && (
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 max-h-44 overflow-y-auto">
            <div className="text-[11px] font-semibold text-slate-400 mb-1.5">Moves Played</div>
            <div className="flex flex-wrap gap-1.5 font-mono text-xs text-slate-200">
              {movesSan.length === 0 ? (
                <span className="text-slate-500">No moves yet.</span>
              ) : (
                movesSan.map((san, idx) => (
                  <span key={idx}>
                    {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ""}
                    {san}
                  </span>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
