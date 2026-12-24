"""Full ECO Opening Book & Explorer Database (Lichess CC0-1.0 Dataset + Featured Courses).

Indexes all 3,800+ official Lichess chess-openings lines across 149 opening families
for fast opening detection, ECO catalog search, Opening Explorer continuations,
Interactive Opening Learner, and Opening Practice Bots.
"""
import csv
from dataclasses import dataclass
import json
from pathlib import Path
import re
from typing import Dict, List, Optional
import unicodedata
import chess


def _normalize_search(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text or "")
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return stripped.lower().strip()


@dataclass(frozen=True)
class OpeningEntry:
    eco: str
    name: str
    moves_san: tuple[str, ...]
    family: str = ""
    epd: str = ""


MOVE_NUM_RE = re.compile(r"^\d+\.+$")
DATA_DIR = Path(__file__).resolve().parents[2] / "data" / "openings"
COMPILED_PATH = DATA_DIR / "openings_compiled.json"

BLACK_FAMILY_KEYWORDS = (
    "defense",
    "defence",
    "countergambit",
    "counterattack",
    "sicilian",
    "french",
    "caro-kann",
    "pirc",
    "modern",
    "alekhine",
    "scandinavian",
    "philidor",
    "petrov",
    "benoni",
    "dutch",
    "indian",
    "grünfeld",
    "grunfeld",
    "slav",
    "berlin",
    "budapest",
    "benko",
)


def _slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s or "opening"


def _infer_side(family: str, name: str) -> str:
    lower = f"{family} {name}".lower()
    if any(k in lower for k in BLACK_FAMILY_KEYWORDS):
        return "black"
    return "white"


def _build_or_load_compiled() -> tuple[
    List[OpeningEntry],
    Dict[tuple[str, ...], OpeningEntry],
    Dict[str, OpeningEntry],
    Dict[str, set[str]],
    List[dict],
    Dict[str, List[dict]],
]:
    entries_raw: List[dict] = []
    cached_continuations: Optional[Dict[str, List[str]]] = None

    tsv_files = [DATA_DIR / f"{ch}.tsv" for ch in ("a", "b", "c", "d", "e")]
    have_tsvs = all(p.exists() for p in tsv_files)

    if COMPILED_PATH.exists():
        try:
            payload = json.loads(COMPILED_PATH.read_text(encoding="utf-8"))
            if isinstance(payload, dict) and "entries" in payload and "continuations" in payload:
                entries_raw = payload["entries"]
                cached_continuations = payload["continuations"]
        except Exception:
            entries_raw = []
            cached_continuations = None

    if not entries_raw and have_tsvs:
        temp_tree: Dict[str, set[str]] = {}
        for tsv in tsv_files:
            with tsv.open("r", encoding="utf-8") as fh:
                reader = csv.DictReader(fh, delimiter="\t")
                for row in reader:
                    eco = (row.get("eco") or "").strip()
                    name = (row.get("name") or "").strip()
                    pgn = (row.get("pgn") or "").strip()
                    if not eco or not name or not pgn:
                        continue
                    tokens = tuple(tok for tok in pgn.split() if not MOVE_NUM_RE.match(tok))
                    if not tokens:
                        continue
                    board = chess.Board()
                    valid = True
                    for san in tokens:
                        epd_before = board.epd()
                        try:
                            board.push_san(san)
                            temp_tree.setdefault(epd_before, set()).add(san)
                        except ValueError:
                            valid = False
                            break
                    if not valid:
                        continue
                    family = name.split(":")[0].strip()
                    variation = name.split(":", 1)[1].strip() if ":" in name else "Main Line"
                    entries_raw.append({
                        "eco": eco,
                        "name": name,
                        "family": family,
                        "family_slug": _slugify(family),
                        "variation": variation,
                        "moves": list(tokens),
                        "epd": board.epd(),
                        "ply": len(tokens),
                        "side": _infer_side(family, name),
                    })
        cached_continuations = {k: sorted(v) for k, v in temp_tree.items()}
        try:
            COMPILED_PATH.write_text(
                json.dumps({"entries": entries_raw, "continuations": cached_continuations}),
                encoding="utf-8",
            )
        except Exception:
            pass

    eco_openings: List[OpeningEntry] = []
    by_moves: Dict[tuple[str, ...], OpeningEntry] = {}
    by_epd: Dict[str, OpeningEntry] = {}
    tree_children: Dict[str, set[str]] = (
        {k: set(v) for k, v in cached_continuations.items()} if cached_continuations else {}
    )
    families_map: Dict[str, dict] = {}
    variations_by_family: Dict[str, List[dict]] = {}

    for raw in entries_raw:
        moves_t = tuple(raw["moves"])
        entry = OpeningEntry(
            eco=raw["eco"],
            name=raw["name"],
            moves_san=moves_t,
            family=raw["family"],
            epd=raw["epd"],
        )
        eco_openings.append(entry)
        by_moves[moves_t] = entry
        if raw["epd"] not in by_epd:
            by_epd[raw["epd"]] = entry

        fslug = raw["family_slug"]
        fam = families_map.get(fslug)
        if not fam:
            fam = {
                "slug": fslug,
                "name": raw["family"],
                "eco_min": raw["eco"],
                "eco_max": raw["eco"],
                "side": raw["side"],
                "variation_count": 0,
                "sample_moves": " ".join(moves_t[:6]),
            }
            families_map[fslug] = fam
        fam["variation_count"] += 1
        if raw["eco"] < fam["eco_min"]:
            fam["eco_min"] = raw["eco"]
        if raw["eco"] > fam["eco_max"]:
            fam["eco_max"] = raw["eco"]

        variations_by_family.setdefault(fslug, []).append({
            "id": f"{fslug}-{len(variations_by_family.get(fslug, []))}",
            "eco": raw["eco"],
            "name": raw["variation"],
            "full_name": raw["name"],
            "is_mainline": ":" not in raw["name"] or raw["ply"] <= 6,
            "moves": list(moves_t),
            "ply": raw["ply"],
            "side": raw["side"],
        })

    families_list = sorted(
        families_map.values(),
        key=lambda x: (-x["variation_count"], x["name"]),
    )

    return eco_openings, by_moves, by_epd, tree_children, families_list, variations_by_family


(
    ECO_OPENINGS,
    _BY_MOVES,
    _BY_EPD,
    _BOOK_CONTINUATIONS,
    _OPENING_FAMILIES,
    _VARIATIONS_BY_FAMILY,
) = _build_or_load_compiled()


def detect_opening(moves_san: List[str], epds: Optional[List[str]] = None) -> tuple[Optional[str], Optional[str], int]:
    """Return (eco, opening_name, book_ply_depth) for a sequence of SAN moves."""
    best_entry: Optional[OpeningEntry] = None
    best_depth = 0

    for depth in range(min(len(moves_san), 24), 0, -1):
        prefix = tuple(moves_san[:depth])
        if prefix in _BY_MOVES:
            best_entry = _BY_MOVES[prefix]
            best_depth = depth
            break

    if best_entry is None and epds:
        for idx in range(min(len(epds), 24), 0, -1):
            if epds[idx - 1] in _BY_EPD:
                best_entry = _BY_EPD[epds[idx - 1]]
                best_depth = idx
                break

    if best_entry:
        return best_entry.eco, best_entry.name, best_depth
    return None, None, 0


def get_book_continuations(epd: str) -> List[str]:
    return sorted(_BOOK_CONTINUATIONS.get(epd, set()))


_BOOK_EDGE_SCORES: Optional[Dict[str, Dict[str, int]]] = None


def get_book_edge_scores() -> Dict[str, Dict[str, int]]:
    global _BOOK_EDGE_SCORES
    if _BOOK_EDGE_SCORES is None:
        from app.services.offline_explorer_ranking import compute_eco_edge_scores

        _BOOK_EDGE_SCORES = compute_eco_edge_scores(ECO_OPENINGS)
    return _BOOK_EDGE_SCORES


def get_ranked_book_continuations(fen: str) -> List[dict]:
    from app.services.offline_explorer_ranking import rank_book_continuations

    board = chess.Board(fen)
    cont = _BOOK_CONTINUATIONS.get(board.epd(), set())
    return rank_book_continuations(cont, fen, get_book_edge_scores())


def get_opening_by_epd(epd: str) -> Optional[OpeningEntry]:
    return _BY_EPD.get(epd)


def list_eco_catalog(q: Optional[str] = None, limit: int = 100, offset: int = 0) -> List[dict]:
    items = ECO_OPENINGS
    if q and q.strip():
        ql = _normalize_search(q)
        items = [
            e
            for e in ECO_OPENINGS
            if ql in _normalize_search(e.eco) or ql in _normalize_search(e.name)
        ]
    sliced = items[offset : offset + limit]
    return [
        {
            "eco": e.eco,
            "name": e.name,
            "family": e.family,
            "moves": " ".join(e.moves_san),
            "ply": len(e.moves_san),
        }
        for e in sliced
    ]


def list_opening_families(q: Optional[str] = None) -> List[dict]:
    if not q or not q.strip():
        return _OPENING_FAMILIES
    ql = _normalize_search(q)
    return [
        f
        for f in _OPENING_FAMILIES
        if ql in _normalize_search(f["name"])
        or ql in _normalize_search(f["eco_min"])
        or ql in _normalize_search(f["eco_max"])
    ]


def get_opening_family_variations(family_slug: str) -> Optional[dict]:
    fam = next((f for f in _OPENING_FAMILIES if f["slug"] == family_slug), None)
    if not fam:
        return None
    vars_list = _VARIATIONS_BY_FAMILY.get(family_slug, [])
    return {
        "family": fam,
        "variations": vars_list,
    }


# Featured Guided Opening Repertoire Courses (curated move-by-move notes)
REPERTOIRE_OPENINGS: List[dict] = [
    {
        "id": "italian-game",
        "eco": "C50",
        "name": "Italian Game",
        "side": "white",
        "summary": "Classic 1.e4 e5 opening targeting f7 and building a strong center.",
        "variations": [
            {
                "id": "italian-giuoco-piano",
                "name": "Giuoco Piano (Main Line)",
                "is_mainline": True,
                "moves": ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3", "d6", "O-O"],
                "notes": [
                    "Claims central space and opens lines for the queen and bishop.",
                    "Black mirrors in the center and stops White from easily playing d4.",
                    "Develops a knight with tempo against e5.",
                    "Defends e5 and controls d4.",
                    "Targets the vulnerable f7-square and prepares kingside castling.",
                    "Black develops actively, eyeing f2.",
                    "Prepares d4 to build an ideal pawn center.",
                    "Develops and attacks e4.",
                    "Solidly defends e4 while preparing Nbd2 and Bb3.",
                    "Supports e5 and opens the c8-bishop's diagonal.",
                    "Secures the king and brings the rook toward the center.",
                ],
            },
            {
                "id": "italian-evans-gambit",
                "name": "Evans Gambit (Sideline)",
                "is_mainline": False,
                "moves": ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "b4", "Bxb4", "c3", "Ba5", "d4"],
                "notes": [
                    "Claims central space.",
                    "Symmetrical reply.",
                    "Develops and attacks e5.",
                    "Defends e5.",
                    "Targets f7.",
                    "Develops actively.",
                    "Sacrifices a flank pawn to gain rapid central tempos!",
                    "Black accepts the gambit pawn.",
                    "Attacks the bishop with gain of tempo.",
                    "Maintains pressure on the a5-e1 diagonal.",
                    "Strikes immediately in the center while ahead in development.",
                ],
            },
            {
                "id": "italian-two-knights-fried-liver",
                "name": "Two Knights: Ng5 Attack (Sideline)",
                "is_mainline": False,
                "moves": ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "Ng5", "d5", "exd5", "Na5", "Bb5+"],
                "notes": [
                    "Claims the center.",
                    "Matches in the center.",
                    "Attacks e5.",
                    "Defends e5.",
                    "Eyes f7.",
                    "Attacks e4 immediately instead of ...Bc5.",
                    "Teams up with the bishop against f7.",
                    "Black counter-strikes in the center — the only solid defense!",
                    "Opens the e-file and clears d5.",
                    "The Polerio Defense: avoids the Fried Liver trap and chases the bishop.",
                    "Checks and keeps an extra pawn while Black seeks compensation.",
                ],
            },
        ],
    },
    {
        "id": "ruy-lopez",
        "eco": "C60",
        "name": "Ruy Lopez (Spanish Game)",
        "side": "white",
        "summary": "The premier grandmaster test after 1.e4 e5, pressuring Black's queenside and center.",
        "variations": [
            {
                "id": "ruy-morphy-closed",
                "name": "Morphy Defense: Closed Main Line",
                "is_mainline": True,
                "moves": ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O", "Be7", "Re1", "b5", "Bb3", "d6", "c3"],
                "notes": [
                    "Opens center.",
                    "Symmetrical reply.",
                    "Attacks e5.",
                    "Defends e5.",
                    "Pressures the defender of e5.",
                    "Forces White's bishop to declare its intentions.",
                    "Preserves the bishop on the key a4-e8 diagonal.",
                    "Counter-attacks e4.",
                    "Castles early; e4 is tactically defended via Re1.",
                    "Unpins and prepares castling.",
                    "Supports e4 and prepares c3-d4.",
                    "Gains space and removes the threat of Bxc6.",
                    "Tucks the bishop onto its best attacking diagonal.",
                    "Solidifies e5.",
                    "Prepares d4 while giving the bishop a c2 retreat.",
                ],
            },
            {
                "id": "ruy-berlin",
                "name": "Berlin Defense (Sideline)",
                "is_mainline": False,
                "moves": ["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6", "O-O", "Nxe4", "d4", "Nd6", "Bxc6", "dxc6", "dxe5", "Nf5"],
                "notes": [
                    "Opens center.",
                    "Symmetrical reply.",
                    "Attacks e5.",
                    "Defends e5.",
                    "Spanish pressure.",
                    "The rock-solid Berlin: attacks e4 right away.",
                    "Ignores e4 temporarily to castle.",
                    "Accepts the e4 pawn to simplify.",
                    "Opens the center to target Black's uncastled king.",
                    "Attacks the b5-bishop and retreats safely.",
                    "Damages Black's queenside structure.",
                    "Opens the d-file for an early queen trade.",
                    "Regains the pawn and opens the d-file.",
                    "Strong central knight outpost in the famous Berlin Endgame.",
                ],
            },
        ],
    },
    {
        "id": "sicilian-defense",
        "eco": "B90",
        "name": "Sicilian Defense",
        "side": "black",
        "summary": "Black's sharpest asymmetrical answer to 1.e4, fighting for the initiative on the queenside.",
        "variations": [
            {
                "id": "sicilian-najdorf",
                "name": "Najdorf Variation (Main Line)",
                "is_mainline": True,
                "moves": ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6", "Be3", "e5"],
                "notes": [
                    "White stakes a central claim.",
                    "Fights for d4 asymmetrically without mirroring White.",
                    "Prepares d4.",
                    "Controls e5 and keeps flexible piece placement.",
                    "White opens the center.",
                    "Trades a flank pawn for a center pawn (half-open c-file!).",
                    "Centralizes the knight.",
                    "Attacks e4 and develops.",
                    "Defends e4.",
                    "The hallmark Najdorf move: stops Bb5+ and prepares ...b5 or ...e5.",
                    "English Attack setup.",
                    "Claims central space and drives the d4-knight away!",
                ],
            },
            {
                "id": "sicilian-dragon",
                "name": "Dragon Variation (Sideline)",
                "is_mainline": False,
                "moves": ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "g6", "Be3", "Bg7", "f3", "O-O"],
                "notes": [
                    "Central push.",
                    "Sicilian Defense.",
                    "Develops knight.",
                    "Controls e5.",
                    "Opens center.",
                    "Captures central pawn.",
                    "Centralizes.",
                    "Attacks e4.",
                    "Defends e4.",
                    "Prepares to fianchetto the dark-squared bishop like a dragon's tail.",
                    "Yugoslav Attack setup.",
                    "Fires along the h8-a1 long diagonal.",
                    "Blunts the Dragon bishop and prepares Qd2/g4.",
                    "Castles before launching queenside counterplay.",
                ],
            },
        ],
    },
    {
        "id": "french-defense",
        "eco": "C00",
        "name": "French Defense",
        "side": "black",
        "summary": "Resilient counter-attacking defense targeting White's d4-pawn with ...d5 and ...c5.",
        "variations": [
            {
                "id": "french-winawer",
                "name": "Winawer Variation (Main Line)",
                "is_mainline": True,
                "moves": ["e4", "e6", "d4", "d5", "Nc3", "Bb4", "e5", "c5", "a3", "Bxc3+", "bxc3"],
                "notes": [
                    "Central control.",
                    "Prepares ...d5 with solid support.",
                    "Establishes a full pawn center.",
                    "Challenges e4 immediately.",
                    "Defends e4 and develops.",
                    "Pins the c3-knight, indirectly pressuring e4!",
                    "Gains kingside space.",
                    "Attacks the base of White's pawn chain on d4!",
                    "Forces the bishop's decision.",
                    "Doubles White's c-pawns for dark-square counterplay.",
                    "Accepts doubled pawns for the bishop pair.",
                ],
            },
        ],
    },
    {
        "id": "caro-kann",
        "eco": "B10",
        "name": "Caro-Kann Defense",
        "side": "black",
        "summary": "Ultra-solid defense preserving the light-squared bishop before playing ...e6.",
        "variations": [
            {
                "id": "caro-classical",
                "name": "Classical Variation (Main Line)",
                "is_mainline": True,
                "moves": ["e4", "c6", "d4", "d5", "Nc3", "dxe4", "Nxe4", "Bf5", "Ng3", "Bg6"],
                "notes": [
                    "Central space.",
                    "Prepares ...d5 without blocking the c8-bishop.",
                    "Full center.",
                    "Challenges e4.",
                    "Defends e4.",
                    "Opens the d-file.",
                    "Centralizes knight.",
                    "Develops the bishop outside the pawn chain with tempo!",
                    "Attacks the bishop.",
                    "Safe diagonal eyeing c2 and d3.",
                ],
            },
        ],
    },
    {
        "id": "queens-gambit",
        "eco": "D06",
        "name": "Queen's Gambit",
        "side": "white",
        "summary": "1.d4 d5 2.c4 — deflecting Black's center pawn for central control and piece activity.",
        "variations": [
            {
                "id": "qg-declined",
                "name": "Queen's Gambit Declined (Main Line)",
                "is_mainline": True,
                "moves": ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O", "Nf3"],
                "notes": [
                    "Claims central space.",
                    "Black anchors d5.",
                    "Attacks d5 from the flank.",
                    "Solidly defends d5.",
                    "Increases pressure on d5.",
                    "Develops and guards d5.",
                    "Pins the f6-knight to weaken d5.",
                    "Breaks the pin and prepares castling.",
                    "Solidifies d4 and opens the f1-bishop.",
                    "King safety.",
                    "Completes natural kingside development.",
                ],
            },
        ],
    },
    {
        "id": "london-system",
        "eco": "D02",
        "name": "London System",
        "side": "white",
        "summary": "Universal, low-theory system with Bf4, e3, c3, and Nbd2 building a rock-solid pyramid.",
        "variations": [
            {
                "id": "london-main",
                "name": "Classical London Pyramid (Main Line)",
                "is_mainline": True,
                "moves": ["d4", "d5", "Nf3", "Nf6", "Bf4", "e6", "e3", "c5", "c3", "Nc6", "Nbd2"],
                "notes": [
                    "Claims central space.",
                    "Black contests d4.",
                    "Develops knight and controls e5.",
                    "Develops naturally.",
                    "Places the bishop outside the pawn chain before e3.",
                    "Prepares ...Bd6 to challenge the f4-bishop.",
                    "Builds the solid London pawn triangle.",
                    "Black attacks d4.",
                    "Reinforces d4 and opens a c2 retreat for the bishop.",
                    "Pressures d4.",
                    "Supports e4 and keeps c3 protected.",
                ],
            },
        ],
    },
    {
        "id": "kings-indian",
        "eco": "E60",
        "name": "King's Indian Defense",
        "side": "black",
        "summary": "Hypermodern counter-attacking defense allowing White a center before striking with ...e5 or ...c5.",
        "variations": [
            {
                "id": "kid-classical",
                "name": "Classical Mar del Plata (Main Line)",
                "is_mainline": True,
                "moves": ["d4", "Nf6", "c4", "g6", "Nc3", "Bg7", "e4", "d6", "Nf3", "O-O", "Be2", "e5"],
                "notes": [
                    "Central space.",
                    "Controls e4.",
                    "Queenside expansion.",
                    "Prepares kingside fianchetto.",
                    "Central control.",
                    "Monstrous diagonal aiming at d4 and b2.",
                    "White claims the big center.",
                    "Controls e5 before striking.",
                    "Develops knight.",
                    "Castles swiftly.",
                    "Prepares castling.",
                    "Strikes at the center to launch a kingside attack!",
                ],
            },
        ],
    },
]


def get_repertoire_courses() -> List[dict]:
    return REPERTOIRE_OPENINGS


_FAMILY_TREE_CACHE: Dict[str, dict] = {}

MAJOR_VARIATIONS_PRIORITY: Dict[str, List[str]] = {
    "caro-kann-defense": [
        "Main Line",
        "Classical Variation",
        "Advance Variation",
        "Exchange Variation",
        "Panov Attack",
        "Accelerated Panov Attack",
        "Two Knights Attack",
        "Karpov Variation",
        "Tartakower Variation",
        "Fantasy Variation",
    ],
    "sicilian-defense": [
        "Main Line",
        "Najdorf Variation",
        "Dragon Variation",
        "Classical Variation",
        "Scheveningen Variation",
        "Sveshnikov Variation",
        "Kan Variation",
        "Taimanov Variation",
        "Alapin Variation",
        "Closed",
        "Rossolimo Variation",
        "Moscow Variation",
        "Accelerated Dragon",
        "Smith-Morra Gambit",
    ],
    "french-defense": [
        "Main Line",
        "Winawer Variation",
        "Classical Variation",
        "Tarrasch Variation",
        "Advance Variation",
        "Exchange Variation",
        "Rubinstein Variation",
        "Steinitz Variation",
        "Burn Variation",
    ],
    "ruy-lopez": [
        "Main Line",
        "Morphy Defense",
        "Closed",
        "Berlin Defense",
        "Open",
        "Marshall Attack",
        "Exchange Variation",
        "Steinitz Defense",
        "Arkhangelsk Defense",
    ],
    "italian-game": [
        "Main Line",
        "Giuoco Piano",
        "Giuoco Pianissimo",
        "Evans Gambit",
        "Two Knights Defense",
        "Classical Variation",
        "Hungarian Defense",
    ],
    "queen-s-gambit-declined": [
        "Main Line",
        "Orthodox Defense",
        "Tartakower Defense",
        "Lasker Defense",
        "Exchange Variation",
        "Ragozin Defense",
        "Tarrasch Defense",
        "Semi-Tarrasch Defense",
        "Vienna Variation",
        "Cambridge Springs Defense",
    ],
    "queen-s-gambit-accepted": [
        "Main Line",
        "Classical Defense",
        "Central Variation",
        "Alekhine Defense",
    ],
    "king-s-indian-defense": [
        "Main Line",
        "Classical Variation",
        "Mar del Plata",
        "Sämisch Variation",
        "Four Pawns Attack",
        "Fianchetto Variation",
        "Averbakh Variation",
    ],
    "nimzo-indian-defense": [
        "Main Line",
        "Rubinstein System",
        "Classical Variation",
        "Sämisch Variation",
        "Kmoch Variation",
        "Leningrad System",
        "Hübner Variation",
    ],
    "slav-defense": [
        "Main Line",
        "Modern Line",
        "Exchange Variation",
        "Quiet Variation",
        "Czech Variation",
        "Slav Gambit",
    ],
    "semi-slav-defense": [
        "Main Line",
        "Meran Variation",
        "Anti-Meran",
        "Botvinnik Variation",
        "Moscow Variation",
        "Noteboom Variation",
        "Marshall Gambit",
    ],
    "london-system": [
        "Main Line",
        "Classical London Pyramid",
        "London System",
        "Accelerated London System",
        "Poisoned Pawn Variation",
        "Pterodactyl Variation",
    ],
    "english-opening": [
        "Main Line",
        "Symmetrical Variation",
        "Reversed Sicilian",
        "Anglo-Indian Defense",
        "Four Knights System",
        "King's English Variation",
    ],
    "scotch-game": [
        "Main Line",
        "Classical Variation",
        "Schmidt Variation",
        "Mieses Variation",
        "Scotch Gambit",
    ],
    "dutch-defense": [
        "Main Line",
        "Leningrad Variation",
        "Classical Variation",
        "Stonewall Variation",
    ],
    "gr-nfeld-defense": [
        "Main Line",
        "Exchange Variation",
        "Russian System",
        "Three Knights Variation",
    ],
    "petrov-s-defense": [
        "Main Line",
        "Classical Attack",
        "Modern Attack",
        "Three Knights Game",
        "Stafford Gambit",
    ],
    "alekhine-defense": [
        "Main Line",
        "Modern Variation",
        "Four Pawns Attack",
        "Exchange Variation",
        "Two Pawns Attack",
    ],
}


def _build_curated_notes_index() -> tuple[Dict[tuple[str, ...], str], set[tuple[str, ...]]]:
    notes_by_path: Dict[tuple[str, ...], str] = {}
    mainline_prefixes: set[tuple[str, ...]] = set()
    for course in REPERTOIRE_OPENINGS:
        for var in course.get("variations", []):
            moves = var.get("moves") or []
            notes = var.get("notes") or []
            is_ml = bool(var.get("is_mainline"))
            for idx in range(len(moves)):
                prefix = tuple(moves[: idx + 1])
                if idx < len(notes) and notes[idx] and prefix not in notes_by_path:
                    notes_by_path[prefix] = notes[idx]
                if is_ml:
                    mainline_prefixes.add(prefix)
    return notes_by_path, mainline_prefixes


_CURATED_NOTES_BY_PATH, _CURATED_MAINLINE_PREFIXES = _build_curated_notes_index()


def get_opening_family_tree(family_slug: str) -> Optional[dict]:
    """Build a true nested move tree (Main Line -> Sidelines -> Sub-Variations) for a family."""
    if family_slug in _FAMILY_TREE_CACHE:
        return _FAMILY_TREE_CACHE[family_slug]

    fam = next((f for f in _OPENING_FAMILIES if f["slug"] == family_slug), None)
    if not fam:
        return None

    from app.services.offline_coach import explain_move_offline

    vars_list = list(_VARIATIONS_BY_FAMILY.get(family_slug, []))

    # Enrich London System with D00/D02/A45/A46 London System lines stored under Queen's Pawn / Indian prefixes
    if family_slug == "london-system":
        seen_moves = {tuple(v["moves"]) for v in vars_list}
        for e in ECO_OPENINGS:
            if "london system" in e.name.lower() and e.moves_san not in seen_moves:
                vname = e.name.split(":", 1)[1].strip() if ":" in e.name else e.name
                vars_list.append({
                    "id": f"london-eco-{len(vars_list)}",
                    "eco": e.eco,
                    "name": vname,
                    "full_name": e.name,
                    "is_mainline": "accelerated" not in vname.lower() and len(e.moves_san) <= 7,
                    "moves": list(e.moves_san),
                    "ply": len(e.moves_san),
                    "side": "white",
                })
                seen_moves.add(e.moves_san)

    # Also merge matching curated repertoire lines so deep 11-15 ply mainlines & notes enrich the tree
    fam_lower = fam["name"].lower()
    for course in REPERTOIRE_OPENINGS:
        cname = course["name"].lower()
        if cname == fam_lower or cname.startswith(fam_lower) or fam_lower in cname:
            for cv in course.get("variations", []):
                vars_list.append({
                    "id": cv["id"],
                    "eco": course["eco"],
                    "name": cv["name"],
                    "full_name": f"{course['name']}: {cv['name']}",
                    "is_mainline": bool(cv.get("is_mainline")),
                    "moves": list(cv["moves"]),
                    "ply": len(cv["moves"]),
                    "side": course.get("side", fam["side"]),
                })

    root: dict = {
        "id": "root",
        "ply": 0,
        "move_number": 0,
        "color": "white",
        "san": "",
        "uci": "",
        "fen": chess.STARTING_FEN,
        "epd": chess.Board().epd(),
        "eco": fam["eco_min"],
        "opening_name": fam["name"],
        "variation_label": fam["name"],
        "is_mainline": True,
        "line_count": len(vars_list),
        "max_depth": 0,
        "coach_note": f"Explore the {fam['name']} ({fam['eco_min']}–{fam['eco_max']}). Follow the Main Line or click any sideline branch.",
        "children_map": {},
    }

    terminal_records: List[dict] = []
    for var in vars_list:
        board = chess.Board()
        curr = root
        moves = var["moves"]
        path_sans: List[str] = []
        last_node_id = "root"
        for idx, san in enumerate(moves):
            fen_before = board.fen()
            try:
                mv = board.parse_san(san)
            except ValueError:
                break
            board.push(mv)
            path_sans.append(san)
            ply = idx + 1
            path_tuple = tuple(path_sans)
            child = curr["children_map"].get(san)
            if not child:
                epd_after = board.epd()
                book_entry = get_opening_by_epd(epd_after)
                node_eco = book_entry.eco if book_entry else var["eco"]
                node_full_name = book_entry.name if book_entry else var["full_name"]
                if ":" in node_full_name:
                    var_label = node_full_name.split(":", 1)[1].strip()
                else:
                    var_label = "Main Line"

                curated_note = _CURATED_NOTES_BY_PATH.get(path_tuple)
                if not curated_note:
                    exp = explain_move_offline(
                        fen_before=fen_before,
                        move_uci=mv.uci(),
                        classification="book",
                        ply=ply,
                        move_history_san=list(path_sans),
                    )
                    curated_note = exp["explanation"]

                child = {
                    "id": f"n-{_slugify('-'.join(path_sans))}-{ply}",
                    "ply": ply,
                    "move_number": (ply + 1) // 2,
                    "color": "white" if ply % 2 == 1 else "black",
                    "san": san,
                    "uci": mv.uci(),
                    "fen": board.fen(),
                    "epd": epd_after,
                    "eco": node_eco,
                    "opening_name": node_full_name,
                    "variation_label": var_label,
                    "is_mainline": False,
                    "is_curated_mainline": path_tuple in _CURATED_MAINLINE_PREFIXES,
                    "line_count": 0,
                    "max_depth": ply,
                    "coach_note": curated_note,
                    "children_map": {},
                }
                curr["children_map"][san] = child
            child["line_count"] += 1
            if len(moves) > child["max_depth"]:
                child["max_depth"] = len(moves)
            curr = child
            last_node_id = child["id"]

        if last_node_id != "root":
            terminal_records.append({
                "id": var["id"],
                "eco": var["eco"],
                "name": var["name"],
                "full_name": var["full_name"],
                "node_id": last_node_id,
                "moves": list(path_sans),
                "ply": len(path_sans),
                "is_curated": bool(var.get("is_mainline")),
            })

    def _finalize(node: dict, on_mainline: bool) -> dict:
        children_raw = list(node.pop("children_map").values())
        node["is_mainline"] = on_mainline
        node.pop("is_curated_mainline", None) if not children_raw else None

        if not children_raw:
            node["children"] = []
            return node

        # Pick canonical mainline child when on mainline
        best_child = None
        if on_mainline:
            best_child = max(
                children_raw,
                key=lambda c: (
                    1 if c.get("is_curated_mainline") else 0,
                    1 if any(k in c["variation_label"].lower() for k in ("main line", "classical", "normal", "closed", "najdorf")) else 0,
                    c["line_count"],
                    c["max_depth"],
                ),
            )

        # Sort children: mainline child first, then by line_count desc, max_depth desc
        children_raw.sort(
            key=lambda c: (
                0 if c is best_child else 1,
                -c["line_count"],
                -c["max_depth"],
                c["san"],
            )
        )
        finalized_children = []
        for c in children_raw:
            is_ml = on_mainline and (c is best_child)
            c.pop("is_curated_mainline", None)
            finalized_children.append(_finalize(c, is_ml))

        node["children"] = finalized_children
        return node

    tree_root = _finalize(root, True)

    # Extract mainline node IDs for quick navigation
    mainline_ids: List[str] = []
    cursor = tree_root
    while cursor.get("children"):
        ml_child = next((c for c in cursor["children"] if c["is_mainline"]), cursor["children"][0])
        mainline_ids.append(ml_child["id"])
        cursor = ml_child

    # Build Named Variations Hierarchy (Major Named Variations at top, Other/Minor below)
    groups_map: Dict[str, List[dict]] = {}
    for rec in terminal_records:
        raw_name = rec["name"].strip()
        if "main line" in raw_name.lower():
            major_key = "Main Line"
        else:
            major_key = raw_name.split(",", 1)[0].strip() or "Main Line"
        groups_map.setdefault(major_key, []).append(rec)

    priority_list = MAJOR_VARIATIONS_PRIORITY.get(family_slug, [])
    priority_lower = [p.lower() for p in priority_list]

    def _priority_rank(gname: str) -> tuple[int, int, int, str]:
        low = gname.lower()
        if low == "main line":
            return (0, 0, -999, low)
        for idx, p in enumerate(priority_lower):
            if low == p or p in low or low in p:
                return (0, idx + 1, -len(groups_map[gname]), low)
        return (1, 999, -len(groups_map[gname]), low)

    grouped_items: List[dict] = []
    for gname, recs in groups_map.items():
        # Deduplicate by node_id and sort longest/curated first for representative line
        by_node: Dict[str, dict] = {}
        for r in recs:
            existing = by_node.get(r["node_id"])
            if not existing or r["ply"] > existing["ply"] or r.get("is_curated"):
                by_node[r["node_id"]] = r
        sub_list = sorted(
            by_node.values(),
            key=lambda x: (-int(bool(x.get("is_curated"))), -x["ply"], x["name"]),
        )
        rep = sub_list[0]
        is_major = False
        if gname == "Main Line":
            is_major = True
        elif priority_lower:
            low = gname.lower()
            is_major = any(low == p or p in low or low in p for p in priority_lower)

        grouped_items.append({
            "name": gname,
            "eco": rep["eco"],
            "node_id": rep["node_id"],
            "moves": rep["moves"],
            "ply": rep["ply"],
            "count": len(sub_list),
            "is_major": is_major,
            "sub_variations": sub_list[:40],
        })

    # For families without explicit priority list, promote top 6 most-populated named groups
    if not priority_lower:
        ranked = sorted(grouped_items, key=lambda g: (0 if g["name"] == "Main Line" else 1, -g["count"], -g["ply"]))
        for g in ranked[:6]:
            g["is_major"] = True

    grouped_items.sort(key=lambda g: _priority_rank(g["name"]))
    major_variations = [g for g in grouped_items if g["is_major"]]
    minor_variations = sorted(
        [g for g in grouped_items if not g["is_major"]],
        key=lambda g: (-g["count"], g["name"]),
    )

    result = {
        "family": fam,
        "root": tree_root,
        "mainline_node_ids": mainline_ids,
        "major_variations": major_variations,
        "minor_variations": minor_variations,
        "total_variations": len(vars_list),
        "max_depth": max((v["ply"] for v in vars_list), default=0),
    }
    _FAMILY_TREE_CACHE[family_slug] = result
    return result
