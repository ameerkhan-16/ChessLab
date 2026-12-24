import React, { useEffect, useMemo, useRef, useState } from "react";
import { Chess } from "chess.js";
import { Arrow } from "react-chessboard";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Cpu,
  Crown,
  Eye,
  Flag,
  Lightbulb,
  Play,
  RotateCcw,
  Save,
  Settings,
  Shuffle,
  SlidersHorizontal,
  Star,
  Swords,
  Undo2,
  Volume2,
  VolumeX,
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
import {
  BotVictoryRecord,
  getBotDefaults,
  getBotStarsMap,
  recordBotVictory,
  saveBotDefaults,
  StarCount,
} from "../lib/offlineStorage";
import { getOrientationSides } from "../lib/material";
import { classifyMoveSound, playChessSound, speakText } from "../lib/soundAndVoice";
import { ENGINE_CATALOG, StockfishEngineClient, uciPvToSan } from "../lib/stockfishWorker";
import {
  buildPieceOnlyHint,
  calcBotVictoryStars,
  formatStarsText,
} from "../lib/textUtils";
import { useResponsiveBoardSize } from "../lib/useResponsiveBoardSize";
import { useAppStore } from "../store/useAppStore";
import { EngineId } from "../types/chess";
import { AnalysisBoard } from "./AnalysisBoard";
import { CapturedMaterialStrip } from "./CapturedMaterialStrip";
import { EvalBar } from "./EvalBar";
import { WorkspaceSettingsSheet } from "./WorkspaceSettingsSheet";

interface ChatMsg {
  sender: string;
  text: string;
  time: string;
}

interface VictorySummary {
  botId: string;
  botName: string;
  botElo: number;
  starsEarned: StarCount;
  bestStars: StarCount;
  reason: string;
  assistsUsed: string[];
}

const TIER_LABELS: Record<BotTier, string> = {
  beginner: "Beginner (400–980)",
  intermediate: "Intermediate (1150–1600)",
  advanced: "Advanced (1800–2200)",
  master: "Master & Famous (2350+)",
};

const BotStarsRow: React.FC<{ count: number; size?: "xs" | "sm" | "md" }> = ({
  count,
  size = "xs",
}) => {
  const cls =
    size === "md" ? "w-5 h-5" : size === "sm" ? "w-3.5 h-3.5" : "w-3 h-3";
  return (
    <span className="inline-flex items-center gap-0.5 shrink-0" aria-label={`${count} of 3 stars`}>
      {[1, 2, 3].map((i) => (
        <Star
          key={i}
          className={`${cls} ${
            i <= count ? "text-amber-400 fill-amber-400" : "text-slate-600"
          }`}
        />
      ))}
    </span>
  );
};

export const PlayVsEngineView: React.FC = () => {
  const {
    boardThemeId,
    pieceThemeId,
    engineSettings,
    coachVoiceEnabled,
    setCoachVoiceEnabledPref,
    user,
    fetchGames,
    selectGame,
    setActiveTab,
    setInWorkspace,
    pushToast,
  } = useAppStore();

  const initialBotDefaults = useMemo(() => getBotDefaults(), []);

  const [mode, setMode] = useState<"bots" | "custom_engine" | "engine_vs_engine">("bots");
  const [inFocusMatch, setInFocusMatch] = useState(false);
  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [confirmResignOpen, setConfirmResignOpen] = useState(false);
  const [modeSettingsOpen, setModeSettingsOpen] = useState(false);
  const [lobbySettingsOpen, setLobbySettingsOpen] = useState(false);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);

  // Measure real chrome height via ResizeObserver so the board fits cleanly inside 100dvh
  const matchHeaderRef = useRef<HTMLDivElement | null>(null);
  const botBubbleRef = useRef<HTMLDivElement | null>(null);
  const oppBarRef = useRef<HTMLDivElement | null>(null);
  const playerBarRef = useRef<HTMLDivElement | null>(null);
  const mobileControlsRef = useRef<HTMLDivElement | null>(null);
  const [measuredReservedHeight, setMeasuredReservedHeight] = useState(290);

  useEffect(() => {
    if (!inFocusMatch || typeof ResizeObserver === "undefined") return;
    const recalc = () => {
      const h =
        (matchHeaderRef.current?.offsetHeight || 52) +
        (botBubbleRef.current?.offsetHeight || 52) +
        (oppBarRef.current?.offsetHeight || 28) +
        (playerBarRef.current?.offsetHeight || 28) +
        (window.innerWidth < 768 ? mobileControlsRef.current?.offsetHeight || 44 : 0) +
        76; // playback row + container padding/gaps
      setMeasuredReservedHeight((prev) => (Math.abs(prev - h) >= 8 ? h : prev));
    };
    const ro = new ResizeObserver(recalc);
    [matchHeaderRef, botBubbleRef, oppBarRef, playerBarRef, mobileControlsRef].forEach((r) => {
      if (r.current) ro.observe(r.current);
    });
    recalc();
    return () => ro.disconnect();
  }, [inFocusMatch]);

  useEffect(() => {
    setInWorkspace(inFocusMatch);
    return () => setInWorkspace(false);
  }, [inFocusMatch, setInWorkspace]);

  const [selectedTier, setSelectedTier] = useState<BotTier>("intermediate");
  const [selectedBot, setSelectedBot] = useState<ChessBotProfile>(
    BOT_ROSTER.find((b) => b.id === "bot-viktor") || BOT_ROSTER[0]
  );

  const [botStarsMap, setBotStarsMap] = useState<Record<string, BotVictoryRecord>>(() =>
    getBotStarsMap()
  );

  const [selectedEngineId, setSelectedEngineId] = useState<EngineId>(engineSettings.engineId);
  const [sidePreference, setSidePreference] = useState<"white" | "black" | "random">(
    initialBotDefaults.sidePreference
  );
  const [humanColor, setHumanColor] = useState<"white" | "black">("white");
  const [skillLevel, setSkillLevel] = useState(10);
  const [engineDepth, setEngineDepth] = useState(12);
  const [unlockHighDepth, setUnlockHighDepth] = useState(false);

  // Per-game assistance toggles (Eval Bar OFF by default!)
  const [showEvalBar, setShowEvalBar] = useState<boolean>(initialBotDefaults.showEvalBar);
  const [allowTakebacks, setAllowTakebacks] = useState<boolean>(initialBotDefaults.allowTakebacks);

  // Per-match tracked assist flags
  const [usedEvalBar, setUsedEvalBar] = useState<boolean>(false);
  const [usedTakeback, setUsedTakeback] = useState<boolean>(false);
  const [usedHint, setUsedHint] = useState<boolean>(false);
  const [usedShowMove, setUsedShowMove] = useState<boolean>(false);

  const [whiteEngineId, setWhiteEngineId] = useState<EngineId>("stockfish-19-lite");
  const [blackEngineId, setBlackEngineId] = useState<EngineId>("fairy-stockfish");
  const [whiteBotSkill, setWhiteBotSkill] = useState(15);
  const [blackBotSkill, setBlackBotSkill] = useState(15);

  const gameRef = useRef<Chess>(new Chess());
  const [fen, setFen] = useState(gameRef.current.fen());
  const [movesSan, setMovesSan] = useState<string[]>([]);
  const [lastMoveUci, setLastMoveUci] = useState<string | null>(null);
  const [hintArrows, setHintArrows] = useState<Arrow[]>([]);
  const [hintHighlightSqs, setHintHighlightSqs] = useState<string[]>([]);
  const [hintText, setHintText] = useState<string | null>(null);
  const [evalCp, setEvalCp] = useState<number | null>(0);
  const [mate, setMate] = useState<number | null>(null);
  const [gameStatus, setGameStatus] = useState<string>("Pick your bot and side, then tap Play");
  const [gameOver, setGameOver] = useState<boolean>(false);
  const [victorySummary, setVictorySummary] = useState<VictorySummary | null>(null);
  const [threefoldAvailable, setThreefoldAvailable] = useState(false);
  const [eveRunning, setEveRunning] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [chatLog, setChatLog] = useState<ChatMsg[]>([]);

  const engineWhiteRef = useRef<StockfishEngineClient | null>(null);
  const engineBlackRef = useRef<StockfishEngineClient | null>(null);
  const eveStopRef = useRef(false);
  const prevEvalRef = useRef<number>(0);

  // Refs to read latest assist flags cleanly inside async engine callback
  const assistFlagsRef = useRef({
    usedEvalBar: false,
    usedTakeback: false,
    usedHint: false,
    usedShowMove: false,
  });
  useEffect(() => {
    assistFlagsRef.current = { usedEvalBar, usedTakeback, usedHint, usedShowMove };
  }, [usedEvalBar, usedTakeback, usedHint, usedShowMove]);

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
    if (coachVoiceEnabled && inFocusMatch) {
      speakText(`${sender}. ${text}`, "coach", `bot:${sender}:${text}`);
    }
  };

  useEffect(() => {
    if (mode === "bots" && !inFocusMatch) {
      setChatLog([
        {
          sender: selectedBot.name,
          text: getBotChatMessage(selectedBot, "greeting"),
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    }
  }, [selectedBot.id, mode, inFocusMatch]);

  const recordWinSummary = (bot: ChessBotProfile) => {
    const flags = assistFlagsRef.current;
    const starsEarned = calcBotVictoryStars(flags);
    const updatedMap = recordBotVictory(bot.id, starsEarned);
    setBotStarsMap(updatedMap);
    const bestStars = updatedMap[bot.id]?.stars || starsEarned;

    const assistsUsed: string[] = [];
    if (flags.usedShowMove) assistsUsed.push("Show Best Move");
    if (flags.usedHint) assistsUsed.push("Piece Hint");
    if (flags.usedTakeback) assistsUsed.push("Takeback");
    if (flags.usedEvalBar) assistsUsed.push("Eval Bar");

    const reason =
      starsEarned === 3
        ? "Clean win! No takebacks, hints, shown moves, or eval bar used."
        : starsEarned === 2
        ? `Light help used (${assistsUsed.join(", ")}). Win without assists for 3 stars!`
        : `Assisted win (used ${assistsUsed.join(", ")}).`;

    setVictorySummary({
      botId: bot.id,
      botName: bot.name,
      botElo: bot.elo,
      starsEarned,
      bestStars,
      reason,
      assistsUsed,
    });
    pushToast(`Victory vs ${bot.name}! ${formatStarsText(starsEarned)}`, "success");
  };

  const evaluateGameEnd = (chess: Chess, bot?: ChessBotProfile) => {
    const rep = chess.isThreefoldRepetition();
    setThreefoldAvailable(rep && !chess.isGameOver());

    if (chess.isCheckmate()) {
      const winner = chess.turn() === "w" ? "Black" : "White";
      setGameStatus(`Checkmate! ${winner} wins.`);
      setGameOver(true);
      if (bot) {
        const humanWon =
          (winner === "White" && humanColor === "white") ||
          (winner === "Black" && humanColor === "black");
        appendChat(bot.name, getBotChatMessage(bot, humanWon ? "player_win" : "bot_win"));
        if (humanWon) {
          recordWinSummary(bot);
        }
      }
      return true;
    }
    if (rep) {
      setGameStatus("Draw by Threefold Repetition!");
      setGameOver(true);
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    if (chess.isStalemate()) {
      setGameStatus("Draw by Stalemate!");
      setGameOver(true);
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    if (chess.isInsufficientMaterial()) {
      setGameStatus("Draw by Insufficient Material!");
      setGameOver(true);
      if (bot) appendChat(bot.name, getBotChatMessage(bot, "draw"));
      return true;
    }
    if (chess.isDraw()) {
      setGameStatus("Draw (50-move rule / repetition)!");
      setGameOver(true);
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
            if (bm) chosenUci = `${bm.from}${bm.to}${bm.promotion || ""}`;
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
        const move = chess.move({ from, to, promotion });
        if (move) {
          const nextFen = chess.fen();
          const nextMoves = chess.history();
          setFen(nextFen);
          setMovesSan(nextMoves);
      setViewPly(null);
          setLastMoveUci(chosenUci);
          setHintArrows([]);
          setHintHighlightSqs([]);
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

  const resetMatchState = (nextStatus: string, evalInitialOn: boolean) => {
    eveStopRef.current = true;
    setEveRunning(false);
    engineWhiteRef.current?.stopSearch();
    engineBlackRef.current?.stopSearch();
    setThinking(false);
    const fresh = new Chess();
    gameRef.current = fresh;
    prevEvalRef.current = 0;
    setFen(fresh.fen());
    setMovesSan([]);
    setViewPly(null);
    setLastMoveUci(null);
    setHintArrows([]);
    setHintHighlightSqs([]);
    setHintText(null);
    setEvalCp(0);
    setMate(null);
    setThreefoldAvailable(false);
    setGameOver(false);
    setVictorySummary(null);
    setGameStatus(nextStatus);
    setUsedEvalBar(evalInitialOn);
    setUsedTakeback(false);
    setUsedHint(false);
    setUsedShowMove(false);
    assistFlagsRef.current = {
      usedEvalBar: evalInitialOn,
      usedTakeback: false,
      usedHint: false,
      usedShowMove: false,
    };
  };

  const startWithSidePreference = async (
    pref: "white" | "black" | "random",
    targetMode = mode,
    targetBot = selectedBot
  ) => {
    setSidePreference(pref);
    saveBotDefaults({ sidePreference: pref });
    const resolved: "white" | "black" =
      pref === "random" ? (Math.random() < 0.5 ? "white" : "black") : pref;
    setHumanColor(resolved);
    setMode(targetMode);
    setInFocusMatch(true);
    setConfirmLeaveOpen(false);
    resetMatchState(
      pref === "random"
        ? `Random assigned you ${resolved.toUpperCase()} — White to move`
        : "White to move",
      showEvalBar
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
    if ((targetMode === "bots" || targetMode === "custom_engine") && resolved === "black") {
      await triggerEngineMove({ bot: targetMode === "bots" ? targetBot : undefined });
    }
  };

  const handleToggleEvalBar = () => {
    setShowEvalBar((prev) => {
      const next = !prev;
      saveBotDefaults({ showEvalBar: next });
      if (next) {
        setUsedEvalBar(true);
        assistFlagsRef.current.usedEvalBar = true;
      }
      return next;
    });
  };

  const handleToggleAllowTakebacks = () => {
    setAllowTakebacks((prev) => {
      const next = !prev;
      saveBotDefaults({ allowTakebacks: next });
      return next;
    });
  };

  const handleTakeback = () => {
    if (!allowTakebacks || thinking || movesSan.length === 0) return;
    const chess = gameRef.current;
    // Undo bot's reply too if it's currently human's turn so the player gets their move back
    const turnColor = chess.turn() === "w" ? "white" : "black";
    if (turnColor === humanColor && chess.history().length >= 2) {
      chess.undo();
      chess.undo();
    } else {
      chess.undo();
    }
    const hist = chess.history({ verbose: true });
    const last = hist[hist.length - 1];
    setFen(chess.fen());
    setMovesSan(chess.history());
    setViewPly(null);
    setLastMoveUci(last ? `${last.from}${last.to}${last.promotion || ""}` : null);
    setHintArrows([]);
    setHintHighlightSqs([]);
    setHintText(null);
    setGameOver(false);
    setVictorySummary(null);
    setUsedTakeback(true);
    assistFlagsRef.current.usedTakeback = true;
    setGameStatus(`Takeback used — ${chess.turn() === "w" ? "White" : "Black"} to move`);
  };

  const handlePieceHint = async () => {
    if (!engineWhiteRef.current || thinking || gameOver) return;
    setThinking(true);
    try {
      const res = await engineWhiteRef.current.analyzePosition(gameRef.current.fen(), {
        depth: Math.max(10, Math.min(18, engineDepth)),
        movetimeMs: 650,
        multiPv: 1,
        skillLevel: 20,
        limitStrength: false,
        engineId: selectedEngineId,
      });
      setEvalCp(res.eval_cp);
      setMate(res.mate);
      if (res.best_move_uci) {
        const fromSq = res.best_move_uci.slice(0, 2);
        setHintArrows([]);
        setHintHighlightSqs([fromSq]);
        setHintText(`Hint (2★ max): ${buildPieceOnlyHint(gameRef.current.fen(), fromSq)}.`);
        setUsedHint(true);
        assistFlagsRef.current.usedHint = true;
      }
    } finally {
      setThinking(false);
    }
  };

  const handleShowBestMove = async () => {
    if (!engineWhiteRef.current || thinking || gameOver) return;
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
        setHintHighlightSqs([]);
        setHintArrows([{ startSquare: from, endSquare: to, color: "#f59e0b" }]);
        const sans = uciPvToSan(gameRef.current.fen(), res.pv_uci, 4);
        setHintText(`Best Move (1★ max): ${sans.join(" ")}`);
        setUsedShowMove(true);
        assistFlagsRef.current.usedShowMove = true;
      }
    } finally {
      setThinking(false);
    }
  };

  const onHumanMove = (from: string, to: string, promotion?: string): boolean => {
    if (mode === "engine_vs_engine" || thinking || gameOver) return false;
    const chess = gameRef.current;
    const turnColor = chess.turn() === "w" ? "white" : "black";
    if (turnColor !== humanColor || chess.isGameOver() || chess.isThreefoldRepetition()) return false;
    try {
      const move = chess.move({ from, to, promotion: promotion || "q" });
      if (!move) return false;
      const nextFen = chess.fen();
      const nextMoves = chess.history();
      setFen(nextFen);
      setMovesSan(nextMoves);
      setViewPly(null);
      setLastMoveUci(`${from}${to}${promotion || ""}`);
      setHintArrows([]);
      setHintHighlightSqs([]);
      setHintText(null);

      const bot = mode === "bots" ? selectedBot : undefined;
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

  const handleBackClick = () => {
    if (mode !== "engine_vs_engine" && !gameOver && movesSan.length > 0) {
      setConfirmLeaveOpen(true);
    } else {
      leaveMatchToLobby();
    }
  };

  const leaveMatchToLobby = () => {
    eveStopRef.current = true;
    setEveRunning(false);
    engineWhiteRef.current?.stopSearch();
    engineBlackRef.current?.stopSearch();
    setConfirmLeaveOpen(false);
    setInFocusMatch(false);
    resetMatchState("Pick your bot and side, then tap Play", false);
  };

  const autoSavedRef = useRef(false);

  const handleResign = () => {
    eveStopRef.current = true;
    setEveRunning(false);
    engineWhiteRef.current?.stopSearch();
    engineBlackRef.current?.stopSearch();
    setGameOver(true);
    const botResult = humanColor === "white" ? "0-1" : "1-0";
    setGameStatus(`You resigned. ${mode === "bots" ? selectedBot.name : "Engine"} wins.`);
    if (mode === "bots") {
      appendChat(selectedBot.name, getBotChatMessage(selectedBot, "bot_win", undefined, "resignation"));
    }
    if (movesSan.length > 0 && !autoSavedRef.current) {
      autoSavedRef.current = true;
      void saveGameToLibrary({ resultOverride: botResult, terminationOverride: "Resignation", silent: true });
    }
  };

  const startEngineVsEngine = async () => {
    if (!inFocusMatch) {
      setInFocusMatch(true);
    }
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
    setViewPly(null);
      setThreefoldAvailable(false);
      setGameOver(false);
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

  const saveGameToLibrary = async (opts?: {
    resultOverride?: string;
    terminationOverride?: string;
    silent?: boolean;
  }) => {
    if (movesSan.length === 0) {
      if (!opts?.silent) pushToast("Play at least one move before saving.", "error");
      return;
    }
    const c = new Chess();
    for (const san of movesSan) {
      c.move(san);
    }
    const resultHeader =
      opts?.resultOverride ||
      (c.isCheckmate()
        ? c.turn() === "w"
          ? "0-1"
          : "1-0"
        : c.isDraw() || threefoldAvailable
        ? "1/2-1/2"
        : "*");
    const terminationTag =
      opts?.terminationOverride ||
      (c.isCheckmate()
        ? "Checkmate"
        : c.isStalemate()
        ? "Stalemate"
        : c.isDraw() || threefoldAvailable
        ? "Draw"
        : undefined);
    if (terminationTag) {
      c.header("Termination", terminationTag);
    }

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
    const tagsList =
      mode === "bots"
        ? ["bot", selectedBot.id]
        : mode === "engine_vs_engine"
        ? ["bot", "engine_vs_engine"]
        : ["bot", "custom_engine"];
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
        tags: tagsList,
        user_color: mode === "engine_vs_engine" ? null : humanColor,
        include_in_analytics: false,
      }),
    });
    await fetchGames();
    if (!opts?.silent) {
      if (res.games?.[0]) {
        await selectGame(res.games[0].id);
        setInFocusMatch(false);
        setActiveTab("analysis");
      }
      pushToast("Saved to Library for Analysis (excluded from online stats by default).", "success");
    }
  };

  const effectiveViewPly =
    viewPly !== null && viewPly >= 0 && viewPly < movesSan.length ? viewPly : movesSan.length;
  const isInspectingPast = effectiveViewPly < movesSan.length;

  const displayedPosition = useMemo(() => {
    if (!isInspectingPast) {
      return { fen, lastMoveUci };
    }
    const replay = new Chess();
    let prevUci: string | null = null;
    for (let i = 0; i < effectiveViewPly; i++) {
      const m = replay.move(movesSan[i]);
      if (m) prevUci = `${m.from}${m.to}${m.promotion || ""}`;
    }
    return { fen: replay.fen(), lastMoveUci: prevUci };
  }, [isInspectingPast, effectiveViewPly, movesSan, fen, lastMoveUci]);

  const memoEmptyArrows = useMemo<Arrow[]>(() => [], []);
  const memoEmptyHighlights = useMemo<string[]>(() => [], []);

  const botsInTier = BOT_ROSTER.filter((b) => b.tier === selectedTier);
  const totalBotStars = useMemo(
    () => Object.values(botStarsMap).reduce((sum, r) => sum + (r.stars || 0), 0),
    [botStarsMap]
  );
  const maxBotStars = BOT_ROSTER.length * 3;
  const boardSize = useResponsiveBoardSize(520, measuredReservedHeight);
  const potentialMatchStars = calcBotVictoryStars({
    usedTakeback,
    usedHint,
    usedShowMove,
    usedEvalBar,
  });

  // ============================================================================
  // DEDICATED FOCUS MODE (MATCH SCREEN) — hides bot roster & setup completely
  // ============================================================================
  if (inFocusMatch) {
    return (
      <div className="space-y-2 md:space-y-3 w-full max-w-full min-w-0 min-h-[100dvh] md:min-h-0 flex flex-col">
        {/* Compact Focus Match Header */}
        <div
          ref={matchHeaderRef}
          className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 md:px-3 md:py-2 flex items-center justify-between gap-2 text-xs cl-safe-top shrink-0"
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={handleBackClick}
              className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                {mode === "bots" ? (
                  <>
                    <span className="text-base leading-none">{selectedBot.avatar}</span>
                    <span className="font-semibold text-white break-words">{selectedBot.name}</span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300">
                      {selectedBot.elo}
                    </span>
                    {botStarsMap[selectedBot.id] && (
                      <BotStarsRow count={botStarsMap[selectedBot.id].stars} size="xs" />
                    )}
                  </>
                ) : mode === "custom_engine" ? (
                  <span className="font-semibold text-white">
                    {ENGINE_CATALOG.find((e) => e.id === selectedEngineId)?.shortName || "Engine"} • Lvl {skillLevel}
                  </span>
                ) : (
                  <span className="font-semibold text-white">Engine vs Engine</span>
                )}
              </div>
              <div className="text-[11px] text-slate-400 break-words leading-snug">
                {gameStatus}
                {thinking ? " • Thinking…" : ""}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {mode === "bots" && !gameOver && (
              <span
                className="px-2 py-1 rounded bg-slate-950 border border-slate-800 inline-flex items-center gap-1 text-[11px] text-slate-300"
                title="Current max star rating if you win this game"
              >
                <BotStarsRow count={potentialMatchStars} size="xs" />
              </span>
            )}
            {threefoldAvailable && !gameOver && (
              <button
                type="button"
                onClick={() => {
                  setGameOver(true);
                  setGameStatus("Draw claimed by Threefold Repetition!");
                }}
                className="h-8 px-2.5 rounded-md bg-amber-500/15 text-amber-300 border border-amber-500/35 font-medium cursor-pointer"
              >
                Claim Draw
              </button>
            )}
            {mode !== "engine_vs_engine" && !gameOver && (
              <button
                type="button"
                onClick={() => setConfirmResignOpen(true)}
                title="Resign game"
                className="h-8 px-2.5 rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Flag className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Resign</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setModeSettingsOpen(true)}
              aria-label="Match Settings"
              title="Match Settings"
              className="w-8 h-8 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Focused Match Grid — stable side-by-side on desktop, single-screen on mobile */}
        <div className="grid md:grid-cols-[auto_1fr] gap-2 md:gap-3.5 items-start md:items-stretch w-full max-w-full min-w-0">
          {/* Board Column — normal-flow fixed-height speech bubble + measured board sizing */}
          <div className="flex flex-col gap-1.5 items-center w-full max-w-full min-w-0">
            <div
              className="w-full max-w-full min-w-0 space-y-1.5"
              style={{ maxWidth: showEvalBar ? boardSize + 36 : boardSize }}
            >
              {/* Fixed-height Speech Bubble (clamped to 2 lines so it never pushes the board) */}
              <div ref={botBubbleRef} className="w-full">
                {(() => {
                  const latestQuip =
                    mode === "bots"
                      ? chatLog[chatLog.length - 1]?.text || selectedBot.tagline
                      : gameStatus;
                  const botAvatar = mode === "bots" ? selectedBot.avatar : "🤖";
                  const botName =
                    mode === "bots"
                      ? selectedBot.name
                      : mode === "custom_engine"
                      ? ENGINE_CATALOG.find((e) => e.id === selectedEngineId)?.shortName || "Engine"
                      : "Engine vs Engine";
                  const botEloLabel =
                    mode === "bots"
                      ? String(selectedBot.elo)
                      : mode === "custom_engine"
                      ? `Lvl ${skillLevel}`
                      : `${whiteBotSkill} vs ${blackBotSkill}`;
                  return (
                    <div
                      data-testid="bot-bubble-card"
                      className="w-full h-[56px] overflow-hidden flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-emerald-500/35 shadow-sm"
                    >
                      <div className="w-8 h-8 rounded-md bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0 text-base leading-none">
                        {botAvatar}
                      </div>
                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-[12.5px] font-bold text-white truncate min-w-0">
                            {botName}
                          </span>
                          <span className="font-mono text-[10px] px-1 py-0 rounded bg-slate-800 text-emerald-300 shrink-0">
                            {botEloLabel}
                          </span>
                          {thinking && (
                            <span className="text-[10px] font-mono text-amber-300 shrink-0">
                              Thinking…
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              const next = !coachVoiceEnabled;
                              setCoachVoiceEnabledPref(next);
                              if (next) {
                                speakText(`${botName}. ${latestQuip}`, "coach", undefined, { force: true });
                              }
                            }}
                            title={coachVoiceEnabled ? "Mute bot voice" : "Read bot quips aloud"}
                            aria-label={coachVoiceEnabled ? "Mute bot voice" : "Enable bot voice"}
                            className={`ml-auto w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                              coachVoiceEnabled
                                ? "bg-emerald-600 border-emerald-500 text-white"
                                : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700"
                            }`}
                          >
                            {coachVoiceEnabled ? (
                              <Volume2 className="w-3 h-3" />
                            ) : (
                              <VolumeX className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-200 leading-tight break-words line-clamp-2">
                          {latestQuip}
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {(() => {
                const { topSide, bottomSide } = getOrientationSides(humanColor);
                const oppLabel =
                  mode === "bots" ? selectedBot.name : mode === "custom_engine" ? "Engine" : undefined;
                const playerLabel = mode === "engine_vs_engine" ? undefined : user?.username || "You";
                return (
                  <div className="space-y-1">
                    <div ref={oppBarRef}>
                      <CapturedMaterialStrip fen={displayedPosition.fen} side={topSide} label={oppLabel} />
                    </div>
                    <div className="flex items-start gap-2 justify-center w-full max-w-full min-w-0">
                      {showEvalBar && (
                        <EvalBar evalCp={evalCp} mate={mate} orientation={humanColor} heightPx={boardSize} fen={displayedPosition.fen} />
                      )}
                      <div style={{ maxWidth: boardSize }} className="flex-1 max-w-full min-w-0">
                        <AnalysisBoard
                          fen={displayedPosition.fen}
                          orientation={humanColor}
                          boardThemeId={boardThemeId}
                          pieceThemeId={pieceThemeId}
                          onMoveAttempt={onHumanMove}
                          onFlip={() => setHumanColor((c) => (c === "white" ? "black" : "white"))}
                          onNavigate={(action) => {
                            if (action === "first") setViewPly(0);
                            else if (action === "prev") setViewPly(Math.max(0, effectiveViewPly - 1));
                            else if (action === "next") {
                              const nxt = effectiveViewPly + 1;
                              setViewPly(nxt >= movesSan.length ? null : nxt);
                            } else if (action === "last") setViewPly(null);
                          }}
                          arrows={isInspectingPast ? memoEmptyArrows : hintArrows}
                          highlightSquares={isInspectingPast ? memoEmptyHighlights : hintHighlightSqs}
                          lastMoveUci={displayedPosition.lastMoveUci}
                          interactive={mode !== "engine_vs_engine" && !gameOver && !isInspectingPast}
                          showPlayback={true}
                          boardWidth={boardSize}
                        />
                      </div>
                    </div>
                    <div ref={playerBarRef}>
                      <CapturedMaterialStrip fen={displayedPosition.fen} side={bottomSide} label={playerLabel} />
                    </div>
                    {/* Compact primary action bar on mobile (< 768px) so the full game fits without scrolling */}
                    <div
                      ref={mobileControlsRef}
                      className="flex md:hidden items-center justify-between gap-1.5 pt-0.5 text-xs"
                    >
                      {mode !== "engine_vs_engine" ? (
                        <>
                          <button
                            type="button"
                            onClick={handlePieceHint}
                            disabled={thinking || gameOver}
                            className="flex-1 h-8 px-2 rounded-md bg-amber-500/15 border border-amber-500/30 disabled:opacity-40 text-amber-300 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Lightbulb className="w-3.5 h-3.5" />
                            Hint
                          </button>
                          <button
                            type="button"
                            onClick={() => startWithSidePreference(sidePreference, mode, selectedBot)}
                            className="flex-1 h-8 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            New
                          </button>
                          <button
                            type="button"
                            onClick={() => setMobilePanelOpen((o) => !o)}
                            className="flex-1 h-8 px-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            {mobilePanelOpen ? "Hide Moves" : `Moves (${movesSan.length})`}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={startEngineVsEngine}
                          className="flex-1 h-8 px-2 rounded-md bg-emerald-600 text-white font-medium cursor-pointer"
                        >
                          {eveRunning ? "Pause" : "Resume"}
                        </button>
                      )}
                    </div>
                    {isInspectingPast && (
                      <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-md bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                        <span>Inspecting move {effectiveViewPly}/{movesSan.length} (read-only)</span>
                        <button
                          type="button"
                          onClick={() => setViewPly(null)}
                          className="font-semibold underline text-amber-300 hover:text-white cursor-pointer"
                        >
                          Back to Live
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>

          {/* Right Panel: Victory Rating / Assistance Controls / Full-Height Move List */}
          <div className={`${mobilePanelOpen || gameOver ? "flex" : "hidden"} md:flex flex-col gap-3 min-w-0 h-full`}>
            {/* Game Over Card (shown for wins, losses, and draws) */}
            {gameOver && !victorySummary && (
              <div className="p-4 rounded-lg bg-slate-900 border border-slate-700 space-y-2.5 text-xs">
                <div className="text-sm font-semibold text-white">Game Over</div>
                <p className="text-slate-300 leading-relaxed">{gameStatus}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => startWithSidePreference(sidePreference, mode, selectedBot)}
                    className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                  >
                    Rematch
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveGameToLibrary()}
                    className="h-8 px-3 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
                  >
                    Review Game
                  </button>
                  <button
                    type="button"
                    onClick={leaveMatchToLobby}
                    className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
                  >
                    Back to Bots
                  </button>
                </div>
              </div>
            )}

            {/* Post-Game Victory Star Rating Summary */}
            {victorySummary && (
              <div className="p-4 rounded-lg bg-slate-900 border border-amber-500/40 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="text-sm font-semibold text-white">
                      You defeated {victorySummary.botName}! ({victorySummary.botElo})
                    </div>
                    <div className="text-[11px] text-amber-300 font-medium mt-0.5">
                      Rating Earned: {formatStarsText(victorySummary.starsEarned)} • Best: {formatStarsText(victorySummary.bestStars)}
                    </div>
                  </div>
                  <BotStarsRow count={victorySummary.starsEarned} size="md" />
                </div>
                <p className="text-slate-300 leading-relaxed">{victorySummary.reason}</p>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => startWithSidePreference(sidePreference, mode, selectedBot)}
                    className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
                  >
                    Rematch
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveGameToLibrary()}
                    className="h-8 px-3 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-semibold cursor-pointer"
                  >
                    Review Game
                  </button>
                  <button
                    type="button"
                    onClick={leaveMatchToLobby}
                    className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
                  >
                    Back to Bots
                  </button>
                </div>
              </div>
            )}

            {/* Assistance Controls */}
            {mode !== "engine_vs_engine" && (
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-white">Match Assistance</span>
                  <div className="flex flex-wrap items-center gap-1 text-[10px] font-mono">
                    {usedShowMove && (
                      <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">Show Move</span>
                    )}
                    {usedHint && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">Hint</span>
                    )}
                    {usedTakeback && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">Takeback</span>
                    )}
                    {usedEvalBar && (
                      <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">Eval Bar</span>
                    )}
                    {!usedShowMove && !usedHint && !usedTakeback && !usedEvalBar && (
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                        Clean (3★)
                      </span>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-slate-950 border border-slate-800 cursor-pointer">
                    <span className="text-slate-200 font-medium">Show Eval Bar</span>
                    <input
                      type="checkbox"
                      checked={showEvalBar}
                      onChange={handleToggleEvalBar}
                      className="accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-md bg-slate-950 border border-slate-800 cursor-pointer">
                    <span className="text-slate-200 font-medium">Allow Takebacks</span>
                    <input
                      type="checkbox"
                      checked={allowTakebacks}
                      onChange={handleToggleAllowTakebacks}
                      className="accent-emerald-500"
                    />
                  </label>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={handlePieceHint}
                    disabled={thinking || gameOver}
                    title="Highlight only the piece to move (no destination spoiler — 2★ max)"
                    className="h-8 px-2.5 rounded-md bg-amber-500/12 border border-amber-500/25 hover:bg-amber-500/20 disabled:opacity-40 text-amber-300 font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Lightbulb className="w-3.5 h-3.5" />
                    Hint
                  </button>
                  <button
                    type="button"
                    onClick={handleShowBestMove}
                    disabled={thinking || gameOver}
                    title="Reveal the best move arrow & SAN (1★ max)"
                    className="h-8 px-2.5 rounded-md bg-sky-500/12 border border-sky-500/25 hover:bg-sky-500/20 disabled:opacity-40 text-sky-300 font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Show Best Move
                  </button>
                  {allowTakebacks && (
                    <button
                      type="button"
                      onClick={handleTakeback}
                      disabled={thinking || movesSan.length === 0}
                      className="h-8 px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      Takeback
                    </button>
                  )}
                </div>

                {hintText && (
                  <div className="p-2 rounded-md bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono text-amber-200 break-words">
                    {hintText}
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5 pt-1 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => startWithSidePreference(sidePreference, mode, selectedBot)}
                    className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    New Game
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveGameToLibrary()}
                    className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save &amp; Review
                  </button>
                </div>
              </div>
            )}

            {mode === "engine_vs_engine" && (
              <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 flex flex-wrap gap-2 text-xs">
                <button
                  type="button"
                  onClick={startEngineVsEngine}
                  className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  {eveRunning ? "Pause Match" : "Resume Match"}
                </button>
                <button
                  type="button"
                  onClick={() => void saveGameToLibrary()}
                  className="h-8 px-3 rounded-md bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save Match
                </button>
              </div>
            )}

            {/* Full-Height Move List filling remaining space cleanly */}
            <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2 flex-1 min-h-[160px] max-h-[420px] md:max-h-none overflow-y-auto flex flex-col">
              <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400 shrink-0">
                <span>Moves Played ({movesSan.length})</span>
                <span className="font-mono text-slate-500">
                  {movesSan.length === 0 ? "Start" : `Move ${Math.ceil(movesSan.length / 2)}`}
                </span>
              </div>
              {movesSan.length === 0 ? (
                <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
                  Make your first move on the board to begin.
                </div>
              ) : (
                <div className="grid grid-cols-[32px_1fr_1fr] gap-x-2 gap-y-1 font-mono text-xs text-slate-200 content-start">
                  {Array.from({ length: Math.ceil(movesSan.length / 2) }, (_, rowIdx) => {
                    const wPly = rowIdx * 2 + 1;
                    const bPly = rowIdx * 2 + 2;
                    const wMove = movesSan[rowIdx * 2];
                    const bMove = movesSan[rowIdx * 2 + 1];
                    return (
                      <React.Fragment key={rowIdx}>
                        <span className="text-slate-500 self-center">{rowIdx + 1}.</span>
                        <button
                          type="button"
                          onClick={() => setViewPly(wPly >= movesSan.length ? null : wPly)}
                          className={`px-1.5 py-0.5 rounded text-left cursor-pointer ${
                            effectiveViewPly === wPly
                              ? "bg-emerald-600/30 text-emerald-200 font-semibold"
                              : "bg-slate-950/60 hover:bg-slate-800"
                          }`}
                        >
                          {wMove}
                        </button>
                        {bMove ? (
                          <button
                            type="button"
                            onClick={() => setViewPly(bPly >= movesSan.length ? null : bPly)}
                            className={`px-1.5 py-0.5 rounded text-left cursor-pointer ${
                              effectiveViewPly === bPly
                                ? "bg-emerald-600/30 text-emerald-200 font-semibold"
                                : "bg-slate-950/60 hover:bg-slate-800"
                            }`}
                          >
                            {bMove}
                          </button>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-slate-950/30" />
                        )}
                      </React.Fragment>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Confirm Leave Active Game Modal */}
        {confirmLeaveOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setConfirmLeaveOpen(false);
            }}
          >
            <div className="w-full max-w-sm rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-white">Resign &amp; leave match?</h3>
              <p className="text-slate-300 leading-relaxed">
                Leaving now will end your current game against{" "}
                <strong>{mode === "bots" ? selectedBot.name : "the engine"}</strong>.
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmLeaveOpen(false)}
                  className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
                >
                  Keep Playing
                </button>
                <button
                  type="button"
                  onClick={leaveMatchToLobby}
                  className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                >
                  Resign &amp; Leave
                </button>
              </div>
            </div>
          </div>
        )}

        {confirmResignOpen && (
          <div
            className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setConfirmResignOpen(false);
            }}
          >
            <div className="w-full max-w-sm rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-white">Resign this game?</h3>
              <p className="text-slate-300 leading-relaxed">
                Resigning will end your current game against{" "}
                <strong>{mode === "bots" ? selectedBot.name : "the engine"}</strong> and record it as a loss.
              </p>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmResignOpen(false)}
                  className="h-8 px-3 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmResignOpen(false);
                    handleResign();
                  }}
                  className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                >
                  Resign
                </button>
              </div>
            </div>
          </div>
        )}

        <WorkspaceSettingsSheet
          open={modeSettingsOpen}
          onClose={() => setModeSettingsOpen(false)}
          title={mode === "bots" ? `Settings • ${selectedBot.name}` : "Match Settings"}
          voiceChannel="coach"
          showEvalToggle={mode !== "engine_vs_engine"}
          evalEnabled={showEvalBar}
          onToggleEval={handleToggleEvalBar}
        >
          {mode !== "engine_vs_engine" && (
            <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
              <div>
                <div className="font-medium text-slate-200">Allow Takebacks</div>
                <div className="text-[10.5px] text-slate-400">Using takebacks caps victory at 2★</div>
              </div>
              <input
                type="checkbox"
                checked={allowTakebacks}
                onChange={handleToggleAllowTakebacks}
                className="accent-emerald-500"
              />
            </label>
          )}
        </WorkspaceSettingsSheet>
      </div>
    );
  }

  // ============================================================================
  // LOBBY / BOT ROSTER SELECTOR VIEW
  // ============================================================================
  return (
    <div className="w-full max-w-4xl mx-auto rounded-lg bg-slate-900 border border-slate-800 p-4 space-y-4 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <Swords className="w-4 h-4 text-emerald-400 shrink-0" />
          <h2 className="text-sm font-semibold text-white">Play &amp; Engine Arena</h2>
          <span className="px-2 py-0.5 rounded bg-slate-950 border border-slate-800 font-mono text-[11px] text-amber-300 inline-flex items-center gap-1">
            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
            {totalBotStars}/{maxBotStars} Bot Stars
          </span>
        </div>

        <div className="cl-tab-group flex-wrap">
          <button
            type="button"
            onClick={() => setMode("bots")}
            className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              mode === "bots" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Crown className="w-3.5 h-3.5" />
            Bots
          </button>
          <button
            type="button"
            onClick={() => setMode("custom_engine")}
            className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              mode === "custom_engine" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            Custom Engine
          </button>
          <button
            type="button"
            onClick={() => setMode("engine_vs_engine")}
            className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center gap-1.5 cursor-pointer ${
              mode === "engine_vs_engine" ? "bg-emerald-600 text-white" : "text-slate-400 hover:text-white"
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            Engine vs Engine
          </button>
        </div>
      </div>

      {mode === "bots" && (
        <div className="space-y-3.5">
          {/* Tier Tabs — clean wrap on mobile & desktop, zero horizontal clip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {(Object.keys(TIER_LABELS) as BotTier[]).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => {
                  setSelectedTier(tier);
                  const first = BOT_ROSTER.find((b) => b.tier === tier);
                  if (first) setSelectedBot(first);
                }}
                className={`px-2 py-1.5 rounded-lg border text-[11px] font-medium cursor-pointer text-center leading-tight break-words ${
                  selectedTier === tier
                    ? "bg-emerald-600/20 border-emerald-500 text-emerald-300"
                    : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                }`}
              >
                {TIER_LABELS[tier]}
              </button>
            ))}
          </div>

          {/* Fixed-height Bot Picker Grid so switching tiers NEVER shifts the Play bar vertically */}
          <div className="h-[224px] sm:h-[212px] overflow-y-auto pr-0.5 grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-1.5 content-start">
            {botsInTier.map((bot) => {
              const rec = botStarsMap[bot.id];
              const isSelected = selectedBot.id === bot.id;
              return (
                <button
                  key={bot.id}
                  type="button"
                  onClick={() => setSelectedBot(bot)}
                  className={`p-1.5 rounded-lg border text-center transition cursor-pointer min-w-0 flex flex-col items-center gap-0.5 ${
                    isSelected
                      ? "border-emerald-500 bg-emerald-500/15 ring-1 ring-emerald-500/40"
                      : "border-slate-800 bg-slate-950 hover:border-slate-700"
                  }`}
                >
                  <span className="w-8 h-8 rounded-md bg-slate-900 border border-slate-800 flex items-center justify-center text-lg leading-none shrink-0">
                    {bot.avatar}
                  </span>
                  <div className="font-semibold text-[10.5px] leading-tight text-white break-words line-clamp-2 w-full">
                    {bot.name}
                  </div>
                  <div className="flex items-center justify-center gap-1 mt-auto pt-0.5">
                    <span className="font-mono text-[9.5px] px-1 py-0 rounded bg-slate-800 text-emerald-300">
                      {bot.elo}
                    </span>
                    <BotStarsRow count={rec?.stars || 0} size="xs" />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Dedicated Pinned Footer below the fixed-height grid — Settings & Play never shift */}
          <div className="rounded-lg bg-slate-950 border border-slate-800 p-3 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 min-h-[56px]">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                <span className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-xl shrink-0">
                  {selectedBot.avatar}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white break-words">{selectedBot.name}</span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300 shrink-0">
                      {selectedBot.elo}
                    </span>
                    <BotStarsRow count={botStarsMap[selectedBot.id]?.stars || 0} size="xs" />
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug break-words mt-0.5">
                    {selectedBot.openingPreference} • {selectedBot.tagline}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <button
                  type="button"
                  onClick={() => setLobbySettingsOpen((o) => !o)}
                  className={`h-9 w-[96px] justify-center rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0 ${
                    lobbySettingsOpen
                      ? "bg-slate-800 border-emerald-500/40 text-emerald-300"
                      : "bg-slate-900 border-slate-700 text-slate-300 hover:text-white"
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  Settings
                </button>
                <button
                  type="button"
                  onClick={() => startWithSidePreference(sidePreference, "bots", selectedBot)}
                  className="h-9 w-[88px] justify-center rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow-sm shrink-0"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play
                </button>
              </div>
            </div>

            {lobbySettingsOpen && (
              <div className="space-y-3 pt-3 border-t border-slate-800 text-xs">
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 mb-1">Play As</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSidePreference("white");
                          saveBotDefaults({ sidePreference: "white" });
                        }}
                        className={`py-2 rounded-lg border font-semibold cursor-pointer ${
                          sidePreference === "white"
                            ? "border-emerald-500 bg-emerald-600 text-white"
                            : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        White
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSidePreference("random");
                          saveBotDefaults({ sidePreference: "random" });
                        }}
                        className={`py-2 rounded-lg border font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                          sidePreference === "random"
                            ? "border-emerald-500 bg-emerald-600 text-white"
                            : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        Random
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSidePreference("black");
                          saveBotDefaults({ sidePreference: "black" });
                        }}
                        className={`py-2 rounded-lg border font-semibold cursor-pointer ${
                          sidePreference === "black"
                            ? "border-emerald-500 bg-emerald-600 text-white"
                            : "border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700"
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
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800"
                    >
                      {ENGINE_CATALOG.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-2">
                  <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                    <div>
                      <div className="font-medium text-slate-200">Show Eval Bar</div>
                      <div className="text-[10px] text-slate-500">OFF by default for 3★ clean wins</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={showEvalBar}
                      onChange={handleToggleEvalBar}
                      className="accent-emerald-500"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 cursor-pointer">
                    <div>
                      <div className="font-medium text-slate-200">Allow Takebacks</div>
                      <div className="text-[10px] text-slate-500">Using takebacks caps victory at 2★</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={allowTakebacks}
                      onChange={handleToggleAllowTakebacks}
                      className="accent-emerald-500"
                    />
                  </label>
                </div>
              </div>
            )}
          </div>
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
                className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800"
              >
                {ENGINE_CATALOG.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">Play As</label>
              <div className="grid grid-cols-3 gap-1.5">
                {(["white", "random", "black"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setSidePreference(s);
                      saveBotDefaults({ sidePreference: s });
                    }}
                    className={`py-2 rounded-lg border font-semibold capitalize cursor-pointer ${
                      sidePreference === s
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          </div>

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

          <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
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

          <button
            type="button"
            onClick={() => startWithSidePreference(sidePreference, "custom_engine", selectedBot)}
            className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            Play vs Custom Engine as{" "}
            {sidePreference === "random" ? "Random Side" : sidePreference === "white" ? "White" : "Black"}
          </button>
        </div>
      )}

      {mode === "engine_vs_engine" && (
        <div className="space-y-3 text-xs">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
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
            <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 space-y-2">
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
          <button
            type="button"
            onClick={startEngineVsEngine}
            className="w-full py-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-current" />
            Start Engine vs Engine
          </button>
        </div>
      )}
    </div>
  );
};
