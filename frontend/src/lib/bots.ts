export type BotTier = "beginner" | "intermediate" | "advanced" | "master";

export interface ChessBotProfile {
  id: string;
  name: string;
  elo: number;
  tier: BotTier;
  avatar: string;
  tagline: string;
  openingPreference: string;
  skillLevel: number; // Stockfish 0..20
  depth: number;
  engineProfile: "balanced" | "aggressive" | "solid" | "max_strength";
  isFamousStyle?: boolean;
  openingBook?: string[]; // Optional opening SAN sequence preference
  greetings: string[];
  customLines?: Partial<Record<BotChatEvent, string[]>>;
}

export type BotChatEvent =
  | "greeting"
  | "capture"
  | "check"
  | "castle"
  | "player_blunder"
  | "player_strong"
  | "bot_win"
  | "player_win"
  | "draw";

export const BOT_ROSTER: ChessBotProfile[] = [
  // ================= BEGINNER (450 - 980) =================
  {
    id: "bot-rusty",
    name: "Rusty Pawn",
    elo: 450,
    tier: "beginner",
    avatar: "♟️",
    openingPreference: "Flank Pawns & Casual",
    tagline: "Friendly beginner who loves advancing flank pawns and testing wild ideas.",
    skillLevel: 0,
    depth: 4,
    engineProfile: "balanced",
    greetings: [
      "Hi! I'm still learning where the knights jump. Have fun!",
      "Let's play a friendly game — watch out for my pawns!",
    ],
    customLines: {
      player_blunder: ["Oops, did you mean to leave that piece there? Even I spotted that!"],
    },
  },
  {
    id: "bot-greg",
    name: "Gambit Greg",
    elo: 600,
    tier: "beginner",
    avatar: "🎲",
    openingPreference: "Early Queen & Center Gambits",
    tagline: "Enthusiastic attacker who brings the queen out early looking for cheap tricks.",
    skillLevel: 1,
    depth: 4,
    engineProfile: "aggressive",
    openingBook: ["e4", "e5", "Qh5"],
    greetings: [
      "Who needs slow development when you have a queen?",
      "Watch your f7 pawn — I'm coming straight for the king!",
    ],
    customLines: {
      check: ["Check! Always check, right?"],
    },
  },
  {
    id: "bot-mia",
    name: "Mia",
    elo: 700,
    tier: "beginner",
    avatar: "🌱",
    openingPreference: "Classical 1.e4 e5",
    tagline: "Developing player who follows golden opening principles in the center.",
    skillLevel: 2,
    depth: 5,
    engineProfile: "balanced",
    openingBook: ["e4", "e5", "Nf3", "Nc6"],
    greetings: [
      "Ready to practice the basics! Don't forget to castle.",
      "Let's see a clean opening battle!",
    ],
  },
  {
    id: "bot-tim",
    name: "Turtle Tim",
    elo: 820,
    tier: "beginner",
    avatar: "🐢",
    openingPreference: "Passive e3/d3 Shell",
    tagline: "Cautious defender who builds a low pawn fence and waits for mistakes.",
    skillLevel: 3,
    depth: 5,
    engineProfile: "solid",
    openingBook: ["e3", "d5", "d3", "Nf6", "Nf3"],
    greetings: [
      "Slow and steady wins the race. Let's keep things quiet.",
      "No rush — I'm building my little fortress first.",
    ],
    customLines: {
      castle: ["Safely tucked into my shell!"],
    },
  },
  {
    id: "bot-bella",
    name: "Bishop Bella",
    elo: 900,
    tier: "beginner",
    avatar: "🕊️",
    openingPreference: "Fianchetto g3 & Bg2",
    tagline: "Loves long-diagonal sniper bishops and symmetric fianchetto setups.",
    skillLevel: 4,
    depth: 6,
    engineProfile: "balanced",
    openingBook: ["g3", "d5", "Bg2", "Nf6"],
    greetings: [
      "Keep an eye on the long diagonals — my bishops love sniping!",
      "Let's open up the board for the bishops!",
    ],
  },
  {
    id: "bot-sam",
    name: "Club Novice Sam",
    elo: 980,
    tier: "beginner",
    avatar: "📘",
    openingPreference: "Italian Game (Bc4)",
    tagline: "Plays the Italian Game and spots simple one-move forks and back-rank mates.",
    skillLevel: 5,
    depth: 6,
    engineProfile: "balanced",
    openingBook: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
    greetings: [
      "Good luck! I've been studying forks and pins all week.",
      "I'll try not to leave any pieces hanging this time!",
    ],
  },

  // ================= INTERMEDIATE (1150 - 1600) =================
  {
    id: "bot-viktor",
    name: "Steady Viktor",
    elo: 1200,
    tier: "intermediate",
    avatar: "🛡️",
    openingPreference: "London System",
    tagline: "Patient club player favoring solid London & Caro-Kann structures.",
    skillLevel: 7,
    depth: 8,
    engineProfile: "solid",
    openingBook: ["d4", "d5", "Nf3", "Nf6", "Bf4"],
    greetings: [
      "Solid structure wins games. Let's have a disciplined match.",
      "Patience and king safety — show me your plan!",
    ],
  },
  {
    id: "bot-sven",
    name: "Scandinavian Sven",
    elo: 1300,
    tier: "intermediate",
    avatar: "🧭",
    openingPreference: "Scandinavian Defense",
    tagline: "Pragmatic fighter who challenges 1.e4 immediately with 1...d5 and rapid development.",
    skillLevel: 8,
    depth: 9,
    engineProfile: "balanced",
    openingBook: ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5"],
    greetings: [
      "Play 1.e4 if you dare — my Scandinavian queen is ready!",
      "Let's skip 20 moves of theory and play real chess.",
    ],
  },
  {
    id: "bot-priya",
    name: "Aggressive Priya",
    elo: 1400,
    tier: "intermediate",
    avatar: "⚡",
    openingPreference: "Open Sicilian",
    tagline: "Tactical attacker who thrives in open Sicilian & Evans Gambit battles.",
    skillLevel: 10,
    depth: 10,
    engineProfile: "aggressive",
    openingBook: ["e4", "c5", "Nf3", "d6", "d4"],
    greetings: [
      "I play for the initiative from move one. Ready for fireworks?",
      "Sharp positions ahead — keep an eye on your king!",
    ],
  },
  {
    id: "bot-clara",
    name: "Gambit Clara",
    elo: 1480,
    tier: "intermediate",
    avatar: "🔥",
    openingPreference: "King's Gambit & Sharp Lines",
    tagline: "Sacrifices pawns for open f-files and relentless kingside pressure.",
    skillLevel: 11,
    depth: 10,
    engineProfile: "aggressive",
    openingBook: ["e4", "e5", "f4"],
    greetings: [
      "A pawn is a small price for open lines against your king!",
      "Accept the gambit if you're brave enough!",
    ],
  },
  {
    id: "bot-henri",
    name: "Frenchman Henri",
    elo: 1540,
    tier: "intermediate",
    avatar: "🥖",
    openingPreference: "French Defense",
    tagline: "Counter-attacker targeting the base of your pawn chain with ...c5 and ...Nc6.",
    skillLevel: 11,
    depth: 11,
    engineProfile: "solid",
    openingBook: ["e4", "e6", "d4", "d5"],
    greetings: [
      "Push your pawns too far and I'll undermine the base!",
      "Solid center, sharp counterplay — let's battle.",
    ],
  },
  {
    id: "bot-arthur",
    name: "Positional Arthur",
    elo: 1600,
    tier: "intermediate",
    avatar: "🏰",
    openingPreference: "Queen's Gambit",
    tagline: "Loves Queen's Gambit structures, outposts, and trading into winning endgames.",
    skillLevel: 12,
    depth: 11,
    engineProfile: "solid",
    openingBook: ["d4", "d5", "c4", "e6"],
    greetings: [
      "Every pawn push leaves a square behind. Let's test your strategy.",
      "May the best endgame technique win!",
    ],
  },

  // ================= ADVANCED (1800 - 2200) =================
  {
    id: "bot-leo",
    name: "CM Leo",
    elo: 1850,
    tier: "advanced",
    avatar: "🎯",
    openingPreference: "Ruy Lopez",
    tagline: "Candidate Master precision in Ruy Lopez & Nimzo-Indian lines.",
    skillLevel: 15,
    depth: 13,
    engineProfile: "balanced",
    openingBook: ["e4", "e5", "Nf3", "Nc6", "Bb5"],
    greetings: [
      "Let's test your calculation and opening preparation.",
      "I won't go easy on weak squares — good luck!",
    ],
  },
  {
    id: "bot-nadia",
    name: "NM Nadia",
    elo: 1920,
    tier: "advanced",
    avatar: "📐",
    openingPreference: "Catalan & Caro-Kann",
    tagline: "National Master who squeezes long-term positional edges with the Catalan bishop.",
    skillLevel: 16,
    depth: 13,
    engineProfile: "solid",
    openingBook: ["d4", "Nf6", "c4", "e6", "g3"],
    greetings: [
      "Small advantages accumulate into big wins. Ready?",
      "Precision in the transition to the endgame is everything.",
    ],
  },
  {
    id: "bot-mateo",
    name: "IM Mateo",
    elo: 2000,
    tier: "advanced",
    avatar: "♟️",
    openingPreference: "Sicilian Najdorf & Grunfeld",
    tagline: "International Master theoretician who thrives in concrete tactical mazes.",
    skillLevel: 16,
    depth: 14,
    engineProfile: "balanced",
    openingBook: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"],
    greetings: [
      "Hope you've brushed up on your main-line theory!",
      "Every tempo matters in the Najdorf — let's play.",
    ],
  },
  {
    id: "bot-elena",
    name: "WGM Elena",
    elo: 2060,
    tier: "advanced",
    avatar: "🔥",
    openingPreference: "King's Indian & Attacking Lines",
    tagline: "Dynamic counter-attacker specializing in the King's Indian & kingside storms.",
    skillLevel: 17,
    depth: 14,
    engineProfile: "aggressive",
    openingBook: ["d4", "Nf6", "c4", "g6", "Nc3", "Bg7"],
    greetings: [
      "Give me a target and I'll build an attack. Let's play!",
      "Sharp theory and ruthless tactics await.",
    ],
  },
  {
    id: "bot-sofia",
    name: "WIM Sofia",
    elo: 2120,
    tier: "advanced",
    avatar: "🌪️",
    openingPreference: "Dragon Sicilian & Benko",
    tagline: "Fearless tactician who sacrifices pawns for queenside pressure and open diagonals.",
    skillLevel: 17,
    depth: 15,
    engineProfile: "aggressive",
    greetings: [
      "Let's see how you handle opposite-side castling attacks!",
      "No passive moves — I'm coming after your pawn structure.",
    ],
  },
  {
    id: "bot-arjun",
    name: "FM Arjun",
    elo: 2190,
    tier: "advanced",
    avatar: "⚔️",
    openingPreference: "Universal Main Lines",
    tagline: "Relentless tactical calculator who punishes inaccuracies instantly.",
    skillLevel: 18,
    depth: 15,
    engineProfile: "max_strength",
    greetings: [
      "Calculate carefully — every tempo counts at this level.",
      "Ready for a serious tournament-pace challenge?",
    ],
  },

  // ================= MASTER & FAMOUS STYLES (2350 - 2750) =================
  {
    id: "bot-morphy",
    name: "Paul Morphy Style",
    elo: 2350,
    tier: "master",
    avatar: "🎩",
    isFamousStyle: true,
    openingPreference: "Italian & Open Games",
    tagline: "19th-century Romantic master — rapid development, open files, and brilliant sacrifices.",
    skillLevel: 18,
    depth: 14,
    engineProfile: "aggressive",
    openingBook: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
    greetings: [
      "Develop every piece before launching the final assault!",
      "Help your pieces so they can help you. En garde!",
    ],
  },
  {
    id: "bot-tal",
    name: "Mikhail Tal Style",
    elo: 2500,
    tier: "master",
    avatar: "🪄",
    isFamousStyle: true,
    openingPreference: "Wild Sacrificial Attacks",
    tagline: "The Magician from Riga — seeks complications, sacrifices, and chaos on the board.",
    skillLevel: 19,
    depth: 15,
    engineProfile: "aggressive",
    greetings: [
      "You must take your opponent into a deep dark forest where 2+2=5!",
      "Let's create an unforgettable tactical storm!",
    ],
  },
  {
    id: "bot-capablanca",
    name: "Capablanca Style",
    elo: 2550,
    tier: "master",
    avatar: "💎",
    isFamousStyle: true,
    openingPreference: "Queen's Gambit & Endgames",
    tagline: "Crystal-clear positional simplicity and effortless endgame mastery.",
    skillLevel: 19,
    depth: 15,
    engineProfile: "solid",
    openingBook: ["d4", "d5", "c4", "e6"],
    greetings: [
      "A good player is always lucky. Let's seek clarity and harmony.",
      "I prefer simple, logical chess — try to keep up in the endgame.",
    ],
  },
  {
    id: "bot-petrosian",
    name: "Petrosian Style",
    elo: 2590,
    tier: "master",
    avatar: "🪨",
    isFamousStyle: true,
    openingPreference: "Prophylaxis & Exchange Sacs",
    tagline: "Iron Tigran — anticipates every threat early and neutralizes attacks effortlessly.",
    skillLevel: 19,
    depth: 15,
    engineProfile: "solid",
    openingBook: ["d4", "Nf6", "c4", "e6", "Nf3", "b6"],
    greetings: [
      "First prevent your opponent's counterplay, then improve your own position.",
      "My position has no weaknesses — try to break through!",
    ],
  },
  {
    id: "bot-fischer",
    name: "Bobby Fischer Style",
    elo: 2650,
    tier: "master",
    avatar: "👑",
    isFamousStyle: true,
    openingPreference: "Ruy Lopez & Najdorf",
    tagline: "Razor-sharp classical 1.e4 precision and uncompromising fight for the win.",
    skillLevel: 20,
    depth: 16,
    engineProfile: "max_strength",
    openingBook: ["e4", "e5", "Nf3", "Nc6", "Bb5"],
    greetings: [
      "I don't believe in psychology — I believe in good moves.",
      "Best by test: 1. e4! Show me your sharpest defense.",
    ],
  },
  {
    id: "bot-kasparov",
    name: "Kasparov Style",
    elo: 2700,
    tier: "master",
    avatar: "🦁",
    isFamousStyle: true,
    openingPreference: "King's Indian & Dynamic Sicilian",
    tagline: "Relentless dynamic energy, deep opening preparation, and overwhelming initiative.",
    skillLevel: 20,
    depth: 16,
    engineProfile: "aggressive",
    openingBook: ["d4", "Nf6", "c4", "g6", "Nc3", "Bg7", "e4", "d6"],
    greetings: [
      "Dynamic activity beats static structure when you fight for every square!",
      "Prepare for maximum intensity from move one!",
    ],
  },
  {
    id: "bot-carlsen",
    name: "Magnus Carlsen Style",
    elo: 2750,
    tier: "master",
    avatar: "🏆",
    isFamousStyle: true,
    openingPreference: "Universal Grind",
    tagline: "Universal endgame grinder who squeezes water from a stone in equal positions.",
    skillLevel: 20,
    depth: 16,
    engineProfile: "max_strength",
    greetings: [
      "Even an equal endgame has plenty of winning chances if you keep posing problems.",
      "Let's play a long, accurate battle!",
    ],
  },
];

export interface BotStrengthConfig {
  limitStrength: boolean;
  uciElo?: number;
  skillLevel: number;
  depth: number;
  movetimeMs: number;
  multiPv: number;
  blunderChance: number; // probability (0..1) of picking a weaker MultiPV line
  inaccuracyChance: number; // probability (0..1) of picking 2nd/3rd MultiPV line
}

/**
 * Calibrate engine options for a target bot Elo so low-rated bots (250–1000 Elo)
 * play realistically instead of like a 1400+ Stockfish instance.
 */
export function getBotStrengthConfig(bot: ChessBotProfile): BotStrengthConfig {
  const elo = bot.elo;
  if (elo <= 500) {
    return {
      limitStrength: true,
      uciElo: 1320,
      skillLevel: 0,
      depth: 1,
      movetimeMs: 120,
      multiPv: 5,
      blunderChance: 0.48,
      inaccuracyChance: 0.35,
    };
  }
  if (elo <= 750) {
    return {
      limitStrength: true,
      uciElo: 1320,
      skillLevel: 0,
      depth: 2,
      movetimeMs: 160,
      multiPv: 5,
      blunderChance: 0.34,
      inaccuracyChance: 0.32,
    };
  }
  if (elo <= 1000) {
    return {
      limitStrength: true,
      uciElo: 1320,
      skillLevel: 1,
      depth: 3,
      movetimeMs: 220,
      multiPv: 4,
      blunderChance: 0.2,
      inaccuracyChance: 0.28,
    };
  }
  if (elo < 1320) {
    return {
      limitStrength: true,
      uciElo: 1320,
      skillLevel: Math.max(2, Math.min(5, bot.skillLevel)),
      depth: Math.min(5, bot.depth),
      movetimeMs: 320,
      multiPv: 3,
      blunderChance: 0.08,
      inaccuracyChance: 0.22,
    };
  }
  if (elo <= 2000) {
    return {
      limitStrength: true,
      uciElo: elo,
      skillLevel: Math.max(4, Math.min(14, bot.skillLevel)),
      depth: Math.min(12, bot.depth),
      movetimeMs: Math.max(300, Math.min(900, bot.depth * 65)),
      multiPv: 2,
      blunderChance: 0.02,
      inaccuracyChance: 0.12,
    };
  }
  return {
    limitStrength: elo < 2600,
    uciElo: elo < 2600 ? elo : undefined,
    skillLevel: bot.skillLevel,
    depth: bot.depth,
    movetimeMs: Math.max(450, bot.depth * 85),
    multiPv: 1,
    blunderChance: 0,
    inaccuracyChance: 0,
  };
}

/**
 * Pick a UCI move from MultiPV candidates using calibrated blunder/inaccuracy probabilities.
 */
export function chooseBotMoveFromEval(
  bot: ChessBotProfile,
  evalResult: { best_move_uci: string | null; multipv?: Array<{ pv_uci?: string[] }> },
  rng: () => number = Math.random
): string | null {
  const cfg = getBotStrengthConfig(bot);
  const candidates = (evalResult.multipv || [])
    .map((l) => l.pv_uci?.[0])
    .filter((u): u is string => Boolean(u && u.length >= 4));

  if (candidates.length >= 2) {
    const roll = rng();
    if (roll < cfg.blunderChance) {
      // Prefer the weakest lines in MultiPV pool
      const idx =
        candidates.length >= 4
          ? candidates.length - 1 - Math.floor(rng() * 2)
          : candidates.length - 1;
      return candidates[Math.max(1, Math.min(candidates.length - 1, idx))];
    }
    if (roll < cfg.blunderChance + cfg.inaccuracyChance) {
      const idx = 1 + Math.floor(rng() * Math.min(2, candidates.length - 1));
      return candidates[Math.min(candidates.length - 1, idx)];
    }
  }
  return evalResult.best_move_uci || candidates[0] || null;
}

export type GameEndReason = "checkmate" | "resignation" | "timeout" | "stalemate" | "draw";

export function getBotChatMessage(
  bot: ChessBotProfile,
  event: BotChatEvent,
  san?: string,
  endReason?: GameEndReason
): string {
  const pick = (arr: string[]) => arr[Math.floor(Math.random() * arr.length)];
  if (event === "greeting") {
    return pick(bot.greetings);
  }
  const custom = bot.customLines?.[event];
  if (custom && custom.length > 0 && Math.random() < 0.65) {
    return pick(custom);
  }
  switch (event) {
    case "capture":
      return pick([
        `${san || "That capture"} shifts the material balance — let's see how this unfolds.`,
        `Nice trade! Calculating the resulting pawn structure carefully.`,
        `Interesting exchange with ${san || "that capture"}.`,
      ]);
    case "check":
      return pick([
        `Check! Keeping the king on its toes.`,
        `${san || "Check"} — no time to relax!`,
        `A timely check to test your king safety.`,
      ]);
    case "castle":
      return pick([
        `King tucked away safely — now the real middlegame begins!`,
        `Smart castling. Time to connect the rooks and fight for open files.`,
      ]);
    case "player_blunder":
      return pick([
        `Whoa, that looks like a slip! Let me double-check the tactics.`,
        `Wait — did you leave something hanging there?`,
        `An unexpected turn! I'll try to punish that immediately.`,
      ]);
    case "player_strong":
      return pick([
        `Strong move (${san || "well played"})! You're putting real pressure on my position.`,
        `Impressive calculation! That forces me to defend accurately.`,
      ]);
    case "bot_win":
      if (endReason === "checkmate") {
        return pick([
          `Checkmate! Great fight — run Game Review to inspect the turning points!`,
          `GG! Checkmate on the board. Want a rematch or to switch sides?`,
        ]);
      }
      if (endReason === "resignation") {
        return pick([
          `Good game! Thanks for resigning cleanly — want a rematch?`,
          `Well fought! Run Game Review to check where things shifted.`,
        ]);
      }
      if (endReason === "timeout") {
        return pick([
          `Time ran out! Tough luck — want to play another one?`,
          `On the clock! Good fight, run Game Review anytime.`,
        ]);
      }
      return pick([
        `Good game! That was fun — want a rematch or to switch sides?`,
        `GG! Run Game Review to inspect the turning points!`,
      ]);
    case "player_win":
      if (endReason === "checkmate") {
        return pick([
          `Checkmate! Hats off to your sharp play.`,
          `Well played! You delivered mate cleanly — congratulations!`,
        ]);
      }
      return pick([
        `Well played! You outcalculated me cleanly — congratulations!`,
        `Nice win! Hats off to your sharp play.`,
      ]);
    case "draw":
      return pick([
        `A hard-fought draw! Balanced chess from both sides.`,
        `Honors even! Want to try a sharper opening next game?`,
      ]);
  }
}
