import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Send,
  Settings,
  Shield,
  Sparkles,
} from "lucide-react";
import { apiRequest } from "../lib/api";
import { askGeminiDirect, getStoredGeminiApiKey, hasLocalGeminiApiKey } from "../lib/geminiClient";
import { isOfflineStandaloneMode } from "../lib/offlineStorage";
import { speakText } from "../lib/soundAndVoice";
import { formatEvalScore } from "../lib/themes";
import { useAppStore } from "../store/useAppStore";
import { CoachMessage, EngineEvalResult, MoveAnalysis, VariationNode } from "../types/chess";

interface CoachSidebarProps {
  fen: string;
  gameId?: string;
  activeNode: VariationNode;
  liveEval: EngineEvalResult | null;
  moveAnalysis?: MoveAnalysis | null;
  moveHistorySan: string[];
}

export const CoachSidebar: React.FC<CoachSidebarProps> = ({
  fen,
  gameId,
  activeNode,
  liveEval,
  moveAnalysis,
  moveHistorySan,
}) => {
  const openSettings = useAppStore((s) => s.openSettings);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const [skillLevel, setSkillLevel] = useState<"beginner" | "intermediate" | "advanced">(
    "intermediate"
  );
  const [serverGeminiConfigured, setServerGeminiConfigured] = useState<boolean>(false);
  const [localGeminiConfigured, setLocalGeminiConfigured] = useState<boolean>(() =>
    hasLocalGeminiApiKey()
  );
  const [facts, setFacts] = useState<Record<string, any> | null>(null);
  const [messages, setMessages] = useState<CoachMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLocalGeminiConfigured(hasLocalGeminiApiKey());
  }, [settingsOpen]);

  useEffect(() => {
    apiRequest<{ gemini_configured: boolean; setup_hint: string | null }>("/api/coach/status")
      .then((res) => {
        setServerGeminiConfigured(Boolean(res.gemini_configured));
      })
      .catch(() => {});
  }, []);

  const geminiConfigured = localGeminiConfigured || serverGeminiConfigured;

  useEffect(() => {
    let active = true;
    apiRequest<Record<string, any>>("/api/coach/facts", {
      method: "POST",
      body: JSON.stringify({ fen }),
    })
      .then((res) => {
        if (active) setFacts(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [fen]);

  const sendPrompt = async (promptText: string) => {
    const q = promptText.trim();
    if (!q || loading) return;
    setError(null);
    setLoading(true);
    setMessages((prev) => [...prev, { role: "user", content: q }]);
    setQuestion("");

    try {
      const localKey = isOfflineStandaloneMode() ? getStoredGeminiApiKey() : "";
      if (localKey) {
        const reply = await askGeminiDirect({
          apiKey: localKey,
          fen,
          question: q,
          skillLevel,
          facts: facts || undefined,
          moveHistorySan,
          selectedMove:
            activeNode.id !== "root"
              ? {
                  san: activeNode.san,
                  classification: moveAnalysis?.classification,
                  cp_loss: moveAnalysis?.cp_loss,
                  best_move_san: moveAnalysis?.best_move_san || undefined,
                }
              : null,
          stockfishData: liveEval
            ? {
                depth: liveEval.depth,
                eval_cp: liveEval.eval_cp,
                mate: liveEval.mate,
                best_move_uci: liveEval.best_move_uci,
              }
            : null,
        });
        setMessages((prev) => [
          ...prev,
          { role: "assistant", content: reply, verified_facts: facts || undefined },
        ]);
        speakText(reply, "coach", `coach-sidebar:${fen}:${reply.slice(0, 60)}`);
      } else {
        const res = await apiRequest<{
          conversation_id: string;
          reply: string;
          verified_facts: Record<string, any>;
        }>("/api/coach/ask", {
          method: "POST",
          body: JSON.stringify({
            fen,
            question: q,
            skill_level: skillLevel,
            game_id: gameId || null,
            conversation_id: conversationId,
            stockfish_data: liveEval
              ? {
                  depth: liveEval.depth,
                  eval_cp: liveEval.eval_cp,
                  mate: liveEval.mate,
                  best_move_uci: liveEval.best_move_uci,
                  multipv: liveEval.multipv,
                }
              : null,
            selected_move:
              activeNode.id !== "root"
                ? {
                    san: activeNode.san,
                    uci: activeNode.uci,
                    classification: moveAnalysis?.classification,
                    cp_loss: moveAnalysis?.cp_loss,
                    best_move_san: moveAnalysis?.best_move_san,
                  }
                : null,
            move_history_san: moveHistorySan,
          }),
        });
        setConversationId(res.conversation_id);
        setMessages((prev) => [
          ...prev,
          {
            role: "assistant",
            content: res.reply,
            verified_facts: res.verified_facts,
          },
        ]);
        speakText(res.reply, "coach", `coach-sidebar:${fen}:${res.reply.slice(0, 60)}`);
      }
    } catch (err: any) {
      setError(err?.message || "Coach request failed");
    } finally {
      setLoading(false);
    }
  };

  const quickPrompts = [
    "Explain what is happening in this position, who is better, material, piece activity, king safety, and strategic plans.",
    activeNode.id !== "root"
      ? `Why is ${activeNode.san} good or bad, what does the opponent threaten, and what were the best candidate moves?`
      : "What are the best opening plans and candidate moves here?",
    "Identify all hanging pieces, pins, forks, weak squares, and pawn structure imbalances.",
    "How is this position likely to develop over the next few moves?",
  ];

  return (
    <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 sm:p-3.5 flex flex-col gap-3 h-full w-full max-w-full min-w-0 overflow-x-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0" title="Personal AI Learner powered by Gemini + Engine Verification">
          <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="text-sm font-semibold text-white truncate">Personal AI Learner</span>
        </div>
        <select
          value={skillLevel}
          onChange={(e) => setSkillLevel(e.target.value as any)}
          className="h-7 px-2 rounded-md bg-slate-950 border border-slate-800 text-xs text-slate-200"
          aria-label="Coaching skill level"
        >
          <option value="beginner">Beginner</option>
          <option value="intermediate">Intermediate</option>
          <option value="advanced">Advanced</option>
        </select>
      </div>

      {!geminiConfigured && (
        <div className="px-2.5 py-2 rounded-md bg-slate-950 border border-slate-800 text-[11px] text-slate-400 flex flex-wrap items-center justify-between gap-2 min-w-0">
          <span className="min-w-0">
            Offline analysis active. Add an optional Gemini key for AI Q&amp;A.
          </span>
          <button
            type="button"
            onClick={() => openSettings("api_key")}
            className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 font-medium shrink-0 cursor-pointer"
          >
            <Settings className="w-3 h-3" />
            Settings → API Key
          </button>
        </div>
      )}

      {/* Grounded python-chess + Stockfish Facts Strip */}
      {facts && (
        <div className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px] space-y-1.5">
          <div className="flex items-center justify-between text-slate-300 font-medium">
            <span className="flex items-center gap-1 text-emerald-400">
              <Shield className="w-3.5 h-3.5" />
              Verified Board &amp; Engine Facts
            </span>
            <span className="font-mono">
              {liveEval
                ? `SF d${liveEval.depth}: ${formatEvalScore(liveEval.eval_cp, liveEval.mate)}`
                : "SF idle"}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 text-slate-400">
            <span>
              Turn: <strong className="text-slate-200 capitalize">{facts.turn}</strong>
            </span>
            <span>
              Material:{" "}
              <strong className="text-slate-200 font-mono">
                {facts.material?.balance_cp_white_perspective >= 0 ? "+" : ""}
                {((facts.material?.balance_cp_white_perspective || 0) / 100).toFixed(1)}
              </strong>
            </span>
            <span>
              Legal moves: <strong className="text-slate-200">{facts.legal_moves_count}</strong>
            </span>
            <span>
              Hanging: <strong className="text-amber-300">{facts.hanging_pieces?.length || 0}</strong>
            </span>
          </div>
          {facts.pinned_pieces?.length > 0 && (
            <div className="text-amber-300 truncate">
              Pins: {facts.pinned_pieces.join(", ")}
            </div>
          )}
          {facts.tactical_forks_for_side_to_move?.length > 0 && (
            <div className="text-sky-300 truncate">
              Fork ideas: {facts.tactical_forks_for_side_to_move[0]}
            </div>
          )}
        </div>
      )}

      {/* Quick Coach Buttons */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={() => sendPrompt(quickPrompts[0])}
          disabled={loading}
          className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-left text-slate-200 transition cursor-pointer"
        >
          Explain Position
        </button>
        <button
          type="button"
          onClick={() => sendPrompt(quickPrompts[1])}
          disabled={loading}
          className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-left text-slate-200 transition cursor-pointer"
        >
          Evaluate Move &amp; Threats
        </button>
        <button
          type="button"
          onClick={() => sendPrompt(quickPrompts[2])}
          disabled={loading}
          className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-left text-slate-200 transition cursor-pointer"
        >
          Tactics &amp; Structure
        </button>
        <button
          type="button"
          onClick={() => sendPrompt(quickPrompts[3])}
          disabled={loading}
          className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] text-left text-slate-200 transition cursor-pointer"
        >
          How Position Develops
        </button>
      </div>

      {/* Chat Transcript */}
      <div className="flex-1 min-h-[220px] max-h-[380px] overflow-y-auto space-y-2.5 pr-1">
        {messages.length === 0 ? (
          <div className="text-xs text-slate-500 text-center py-8">
            Ask anything about the current position. Every reply is grounded in real Stockfish lines and python-chess board verification.
          </div>
        ) : (
          messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-2.5 rounded-lg text-xs leading-relaxed whitespace-pre-wrap ${
                m.role === "user"
                  ? "bg-emerald-600/15 border border-emerald-500/25 text-emerald-100 ml-6"
                  : "bg-slate-950 border border-slate-800 text-slate-200 mr-2"
              }`}
            >
              {m.content}
              {m.role === "assistant" && (m.verified_facts?.mentioned_moves_verified?.length ?? 0) > 0 && (
                <div className="mt-2 pt-1.5 border-t border-slate-800 flex flex-wrap gap-1">
                  <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                    <CheckCircle2 className="w-3 h-3" />
                    Legal moves verified:
                  </span>
                  {(m.verified_facts?.mentioned_moves_verified ?? []).slice(0, 8).map((mv: any) => (
                    <span
                      key={mv.uci}
                      className="px-1.5 py-0.5 rounded bg-slate-900 font-mono text-[10px] text-slate-300"
                    >
                      {mv.san}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
        {loading && (
          <div className="text-xs text-slate-400 px-2">
            Coach is analyzing verified board facts and Stockfish lines…
          </div>
        )}
        {error && (
          <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            {error}
          </div>
        )}
      </div>

      {/* Natural Language Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(question);
        }}
        className="flex gap-1.5 min-w-0 w-full"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about plans, threats, or moves..."
          className="flex-1 min-w-0 h-8 px-3 rounded-md bg-slate-950 border border-slate-800 text-xs focus:outline-none focus:border-emerald-500"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="h-8 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer flex items-center justify-center"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
};
