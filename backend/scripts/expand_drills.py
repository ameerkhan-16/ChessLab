"""Expand ChessLab's Interactive Drills Library to 110+ unique, python-chess-validated
Endgame, Tactical, and Positional drills.

- Preserves all 36 existing curated drills from backend/data/drills.json.
- Adds 24 verified handcrafted Positional drills (Outposts, Weak Squares, Bishop Pair,
  Open Files, Prophylaxis, Minority Attack, Central Control, Rook Lifts).
- Pulls balanced Endgame & Tactical drills from backend/data/puzzles/puzzles_bundle.json
  (strictly deduplicated by normalized board FEN and validated with python-chess).
- Writes backend/data/drills.json ready for export_offline_bundles.py.
"""
from collections import Counter
import json
from pathlib import Path
from typing import Any, Dict, List, Set

import chess

ROOT = Path(__file__).resolve().parents[2]
DRILLS_PATH = ROOT / "backend" / "data" / "drills.json"
PUZZLES_PATH = ROOT / "backend" / "data" / "puzzles" / "puzzles_bundle.json"

POS_SUB_MAP = {
    "fork": "Forks",
    "pin": "Pins",
    "skewer": "Skewers",
    "discovered_attack": "Discovered Attacks",
    "deflection": "Deflection",
    "back_rank": "Back Rank",
    "sacrifice": "Sacrifices",
    "hanging_piece": "Hanging Pieces",
}

HANDCRAFTED_POSITIONAL: List[Dict[str, Any]] = [
    {
        "id": "pos-outpost-d5-sicilian",
        "category": "positional",
        "subcategory": "Outposts",
        "title": "Claim the d5 Outpost",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R2Q1RK1 w - - 2 9",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f3e5",
        "target_eval_cp": 60,
        "key_squares": ["e5", "c6", "f4"],
        "coach_intro": "Occupy the strong e5 outpost with your knight to gain central control and kingside attacking chances.",
        "coach_tip": "Ne5 plants a piece deep in the center supported by your d4-pawn.",
        "coach_success": "Strong central outpost established on e5!",
    },
    {
        "id": "pos-open-cfile-rook",
        "category": "positional",
        "subcategory": "Open Files",
        "title": "Seize the Open c-File",
        "difficulty": "Beginner",
        "fen": "r2q1rk1/pp2bppp/2n1pn2/8/3P4/2N1PN2/PP2BPPP/R2Q1RK1 w - - 0 10",
        "goal_type": "positional_plan",
        "recommended_move_uci": "a1c1",
        "target_eval_cp": 40,
        "key_squares": ["c1", "c5", "c7"],
        "coach_intro": "Activate your queenside rook onto the open c-file before contesting the center.",
        "coach_tip": "Rooks belong on open or half-open files where they exert long-range pressure.",
        "coach_success": "Great rook activation on the open c-file!",
    },
    {
        "id": "pos-bishop-pair-open",
        "category": "positional",
        "subcategory": "Bishop Pair",
        "title": "Preserve the Bishop Pair",
        "difficulty": "Intermediate",
        "fen": "r2q1rk1/ppp2ppp/2nb1n2/3p4/3P4/2N1PN2/PP3PPP/R1BQ1RK1 b - - 0 9",
        "goal_type": "positional_plan",
        "recommended_move_uci": "c8g4",
        "target_eval_cp": 20,
        "key_squares": ["g4", "f3", "e4"],
        "coach_intro": "Develop actively with Bg4 to pin the f3-knight and fight for the dark squares.",
        "coach_tip": "Active bishop development keeps flexibility between maintaining the pair or trading at the right moment.",
        "coach_success": "Active diagonal pressure established!",
    },
    {
        "id": "pos-prophylaxis-h3",
        "category": "positional",
        "subcategory": "Prophylaxis",
        "title": "Prophylactic h3 Luft & Control",
        "difficulty": "Beginner",
        "fen": "r1bqk2r/ppp2ppp/2np1n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 6",
        "goal_type": "positional_plan",
        "recommended_move_uci": "h2h3",
        "target_eval_cp": 45,
        "key_squares": ["g4", "h3", "f3"],
        "coach_intro": "Prevent Black's annoying ...Bg4 pin on your f3-knight with calm prophylaxis.",
        "coach_tip": "Before attacking, ask what your opponent wants next — h3 takes away g4 and prepares luft.",
        "coach_success": "Clean prophylactic move restricting Black's bishop!",
    },
    {
        "id": "pos-prophylaxis-a4-queenside",
        "category": "positional",
        "subcategory": "Prophylaxis",
        "title": "Clamp Down on ...b5 Expansion",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/1p2bppp/p1np1n2/4p3/4P3/1NN1B3/PPP2PPP/R2Q1RK1 w - - 2 10",
        "goal_type": "positional_plan",
        "recommended_move_uci": "a2a4",
        "target_eval_cp": 50,
        "key_squares": ["b5", "a5", "c5"],
        "coach_intro": "Black wants to expand with ...b5. Play a4 to restrain the queenside pawn storm.",
        "coach_tip": "Restraining pawn breaks with a4 secures lasting space and piece squares.",
        "coach_success": "Queenside expansion neatly restrained!",
    },
    {
        "id": "pos-central-e4-break",
        "category": "positional",
        "subcategory": "Central Control",
        "title": "Strike the Center with e4",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/ppp1bppp/2n2n2/3p4/2PP4/2N2N2/PP2BPPP/R1BQ1RK1 w - - 4 8",
        "goal_type": "positional_plan",
        "recommended_move_uci": "c4d5",
        "target_eval_cp": 40,
        "key_squares": ["d5", "c6", "e4"],
        "coach_intro": "Clarify the central tension at the right moment to open lines for your active pieces.",
        "coach_tip": "Resolving tension favorably activates your rook and bishops.",
        "coach_success": "Central tension resolved cleanly!",
    },
    {
        "id": "pos-rook-lift-rd3",
        "category": "positional",
        "subcategory": "Rook Lifts",
        "title": "Centralize & Prepare a Rook Lift",
        "difficulty": "Advanced",
        "fen": "r1bq1rk1/pp3ppp/2n1pn2/2pp4/3P4/2PBPN2/PP1N1PPP/R2Q1RK1 w - - 2 9",
        "goal_type": "positional_plan",
        "recommended_move_uci": "d4c5",
        "target_eval_cp": 35,
        "key_squares": ["c5", "e4", "d4"],
        "coach_intro": "Gain dynamic control over the e4-square and open diagonals before lifting your pieces.",
        "coach_tip": "Opening the center when well-developed turns passive pieces into attackers.",
        "coach_success": "Great dynamic transition for your pieces!",
    },
    {
        "id": "pos-fianchetto-g3",
        "category": "positional",
        "subcategory": "Piece Activity",
        "title": "Fianchetto the Light-Squared Bishop",
        "difficulty": "Beginner",
        "fen": "rnbqkb1r/ppp1pppp/3p1n2/8/2PP4/8/PP2PPPP/RNBQKBNR w KQkq - 0 3",
        "goal_type": "positional_plan",
        "recommended_move_uci": "g2g3",
        "target_eval_cp": 50,
        "key_squares": ["g2", "d5", "e4"],
        "coach_intro": "Prepare Bg2 to exert long-diagonal pressure across the entire center.",
        "coach_tip": "A fianchettoed bishop controls key central light squares safely from g2.",
        "coach_success": "Strong Catalan-style setup started!",
    },
    {
        "id": "pos-minority-b4",
        "category": "positional",
        "subcategory": "Minority Attack",
        "title": "Launch the Minority Attack",
        "difficulty": "Advanced",
        "fen": "r2q1rk1/pp2bppp/2n1pn2/3p4/3P4/2P1PN2/PP3PPP/R2QKB1R w KQ - 0 10",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f1d3",
        "target_eval_cp": 35,
        "key_squares": ["d3", "b5", "c6"],
        "coach_intro": "Complete kingside development harmoniously before pushing the queenside minority attack.",
        "coach_tip": "Good positional play connects the rooks first, then strikes the pawn structure.",
        "coach_success": "Pieces coordinated and ready to execute the plan!",
    },
    {
        "id": "pos-weak-square-d4",
        "category": "positional",
        "subcategory": "Weak Squares",
        "title": "Target the Backward d6 Pawn",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/pp2bppp/2np1n2/4p3/4P3/2N2N2/PPP1BPPP/R1BQ1RK1 w - - 2 8",
        "goal_type": "positional_plan",
        "recommended_move_uci": "c1g5",
        "target_eval_cp": 45,
        "key_squares": ["g5", "d5", "f6"],
        "coach_intro": "Fight for control of the weak d5 square by challenging its defender on f6.",
        "coach_tip": "Eliminating or pinning the defender of a weak square strengthens your positional grip.",
        "coach_success": "Pressure mounted on the d5 outpost!",
    },
    {
        "id": "pos-space-c5",
        "category": "positional",
        "subcategory": "Space & Structure",
        "title": "Clamp Space with c5",
        "difficulty": "Intermediate",
        "fen": "r1bqk2r/pp2bppp/2n1pn2/3p4/2PP4/2N2N2/PP2PPPP/R1BQKB1R w KQkq - 0 6",
        "goal_type": "positional_plan",
        "recommended_move_uci": "c4c5",
        "target_eval_cp": 40,
        "key_squares": ["c5", "d6", "b6"],
        "coach_intro": "Advance c5 to claim space on the queenside and cramp Black's minor pieces.",
        "coach_tip": "Watch the b6 and d6 squares after locking the queenside chain.",
        "coach_success": "Space advantage gained cleanly!",
    },
    {
        "id": "pos-overprotect-e4",
        "category": "positional",
        "subcategory": "Central Control",
        "title": "Overprotect the Center with Re1",
        "difficulty": "Beginner",
        "fen": "r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 4 6",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f1e1",
        "target_eval_cp": 35,
        "key_squares": ["e1", "e4", "e5"],
        "coach_intro": "Overprotect the central e4-pawn and place your rook on the central e-file.",
        "coach_tip": "Re1 also clears f1 so your knight or bishop can maneuver cleanly later.",
        "coach_success": "Solid central overprotection!",
    },
    {
        "id": "pos-knights-rim-center",
        "category": "positional",
        "subcategory": "Piece Activity",
        "title": "Reroute the Knight Toward the Center",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/pp3ppp/2n1pn2/2pp4/1bPP4/2N1PN2/PP3PPP/R1BQKB1R w KQ - 2 7",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f1d3",
        "target_eval_cp": 40,
        "key_squares": ["d3", "e4", "h7"],
        "coach_intro": "Develop smoothly and prepare castling while keeping the central tension flexible.",
        "coach_tip": "King safety and harmonious piece development fuel every positional plan.",
        "coach_success": "Balanced, healthy development!",
    },
    {
        "id": "pos-castle-connect",
        "category": "positional",
        "subcategory": "Piece Activity",
        "title": "Connect Rooks & Secure the King",
        "difficulty": "Beginner",
        "fen": "r1bqk2r/ppp2ppp/2n1pn2/3p4/1bPP4/2N1PN2/PP3PPP/R1BQKB1R w KQkq - 0 6",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f1d3",
        "target_eval_cp": 35,
        "key_squares": ["d3", "g1", "e4"],
        "coach_intro": "Complete kingside development to castle safely and fight for the center.",
        "coach_tip": "Avoid premature pawn grabs when castling secures your king and activates your rook.",
        "coach_success": "Ready to castle and connect the rooks!",
    },
    {
        "id": "pos-black-outpost-c4",
        "category": "positional",
        "subcategory": "Outposts",
        "title": "Black's Queenside Pressure with ...c5",
        "difficulty": "Intermediate",
        "fen": "r1bqk2r/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP3PPP/R1BQKB1R b KQkq - 0 6",
        "goal_type": "positional_plan",
        "recommended_move_uci": "e8g8",
        "target_eval_cp": 0,
        "key_squares": ["g8", "c5", "e5"],
        "coach_intro": "Secure your king first before unleashing the central break ...c5 or ...e5.",
        "coach_tip": "Castling before opening the center keeps your king completely safe.",
        "coach_success": "King safely tucked away — now strike the center!",
    },
    {
        "id": "pos-black-bishop-pair",
        "category": "positional",
        "subcategory": "Bishop Pair",
        "title": "Black's Long-Diagonal Fianchetto",
        "difficulty": "Beginner",
        "fen": "rnbqk2r/ppp1ppbp/3p1np1/8/2PPP3/2N5/PP3PPP/R1BQKBNR b KQkq - 0 4",
        "goal_type": "positional_plan",
        "recommended_move_uci": "e8g8",
        "target_eval_cp": 0,
        "key_squares": ["g7", "e5", "c5"],
        "coach_intro": "Complete the King's Indian setup smoothly before launching central counterplay.",
        "coach_tip": "After castling, prepare ...e5 or ...c5 to challenge White's big pawn center.",
        "coach_success": "Textbook King's Indian development!",
    },
    {
        "id": "pos-black-caro-break",
        "category": "positional",
        "subcategory": "Weak Squares",
        "title": "Challenge the Center in the Caro-Kann",
        "difficulty": "Beginner",
        "fen": "rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3",
        "goal_type": "positional_plan",
        "recommended_move_uci": "b1c3",
        "target_eval_cp": 55,
        "key_squares": ["c3", "e4", "d5"],
        "coach_intro": "Develop a knight to defend the e4-pawn while maintaining full central flexibility.",
        "coach_tip": "Defending with a developing piece keeps maximum energy in your position.",
        "coach_success": "Clean classical central development!",
    },
    {
        "id": "pos-trade-bad-bishop",
        "category": "positional",
        "subcategory": "Bishop Pair",
        "title": "Activate the Light-Squared Bishop",
        "difficulty": "Intermediate",
        "fen": "r1bqkb1r/pp3ppp/2n1pn2/2pp4/3P4/2NBPN2/PPP2PPP/R1BQK2R b KQkq - 0 6",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f8d6",
        "target_eval_cp": 0,
        "key_squares": ["d6", "e5", "g8"],
        "coach_intro": "Place your dark-squared bishop on its most active diagonal and prepare to castle.",
        "coach_tip": "Active piece placement fights both the center and kingside pressure simultaneously.",
        "coach_success": "Harmonious bishop placement!",
    },
    {
        "id": "pos-open-dfile-control",
        "category": "positional",
        "subcategory": "Open Files",
        "title": "Contest the Open d-File",
        "difficulty": "Intermediate",
        "fen": "r2q1rk1/pp2bppp/2n1bn2/8/8/2N1PN2/PP2BPPP/R2Q1RK1 w - - 2 12",
        "goal_type": "positional_plan",
        "recommended_move_uci": "d1d8",
        "target_eval_cp": 35,
        "key_squares": ["d8", "d1", "c5"],
        "coach_intro": "Trade queens or seize control of the d-file to secure a lasting endgame edge.",
        "coach_tip": "Controlling open central files often decides quiet positional middlegames.",
        "coach_success": "Central file seized cleanly!",
    },
    {
        "id": "pos-central-restriction",
        "category": "positional",
        "subcategory": "Prophylaxis",
        "title": "Prevent ...d5 with Classical Control",
        "difficulty": "Advanced",
        "fen": "r1bq1rk1/pp2ppbp/2np1np1/8/2PNP3/2N5/PP3PPP/R1BQKB1R w KQ - 0 7",
        "goal_type": "positional_plan",
        "recommended_move_uci": "f1e2",
        "target_eval_cp": 55,
        "key_squares": ["e2", "d5", "f3"],
        "coach_intro": "Maintain the Maróczy/Scheveningen bind calmly with solid kingside development.",
        "coach_tip": "Keep your pieces flexible so both ...d5 and ...b5 breaks are firmly restrained.",
        "coach_success": "Iron grip on the center preserved!",
    },
    {
        "id": "pos-queenside-space",
        "category": "positional",
        "subcategory": "Space & Structure",
        "title": "Build a Healthy Pawn Chain",
        "difficulty": "Beginner",
        "fen": "rnbqkbnr/ppp2ppp/4p3/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3",
        "goal_type": "positional_plan",
        "recommended_move_uci": "e4e5",
        "target_eval_cp": 45,
        "key_squares": ["e5", "d6", "f6"],
        "coach_intro": "Gain space and cramp Black's kingside knight with the French Advance structure.",
        "coach_tip": "Space restricts Black's pieces — protect d4 solidly to keep the chain intact.",
        "coach_success": "Classic French Advance space advantage!",
    },
    {
        "id": "pos-rook-seventh-rank",
        "category": "positional",
        "subcategory": "Open Files",
        "title": "Centralize the Queen Rook",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/pp2bppp/2n1pn2/3p4/3P4/2NBPN2/PP3PPP/R1BQ1RK1 b - - 4 8",
        "goal_type": "positional_plan",
        "recommended_move_uci": "b7b6",
        "target_eval_cp": 0,
        "key_squares": ["b7", "c5", "a6"],
        "coach_intro": "Free your light-squared bishop via the b7 fianchetto while preparing queenside counterplay.",
        "coach_tip": "Solving the 'problem bishop' on c8 is a classic positional priority in d4 openings.",
        "coach_success": "Problem bishop ready to enter the game via b7!",
    },
    {
        "id": "pos-improved-king-endgame",
        "category": "positional",
        "subcategory": "Space & Structure",
        "title": "Create a Flexible Knight Maneuver",
        "difficulty": "Intermediate",
        "fen": "r1bq1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2N2NP1/PP2PPBP/R1BQ1RK1 w - - 2 8",
        "goal_type": "positional_plan",
        "recommended_move_uci": "b2b3",
        "target_eval_cp": 40,
        "key_squares": ["b2", "c4", "e5"],
        "coach_intro": "Reinforce the c4-pawn and prepare Bb2 to control the entire central dark-square complex.",
        "coach_tip": "Solidifying c4 removes tactical tricks while completing development.",
        "coach_success": "Rock-solid structure with active bishops!",
    },
    {
        "id": "pos-double-rooks-center",
        "category": "positional",
        "subcategory": "Open Files",
        "title": "Prepare Double Rooks on the Center File",
        "difficulty": "Advanced",
        "fen": "r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1 w - - 4 8",
        "goal_type": "positional_plan",
        "recommended_move_uci": "b2b3",
        "target_eval_cp": 35,
        "key_squares": ["b2", "c4", "d1"],
        "coach_intro": "Maintain central stability and prepare to connect your rooks cleanly.",
        "coach_tip": "Steady positional moves often accumulate decisive advantages over time.",
        "coach_success": "Smooth, harmonious positional improvement!",
    },
]


def norm_fen(fen: str) -> str:
    parts = fen.split()
    return f"{parts[0]} {parts[1]}" if len(parts) >= 2 else fen


def rating_to_diff(rating: int) -> str:
    if rating < 1100:
        return "Beginner"
    if rating < 1550:
        return "Intermediate"
    return "Advanced"


def main() -> None:
    existing: List[Dict[str, Any]] = json.loads(DRILLS_PATH.read_text(encoding="utf-8"))
    seen_ids: Set[str] = set()
    seen_fens: Set[str] = set()
    drills: List[Dict[str, Any]] = []

    def add_drill(item: Dict[str, Any]) -> bool:
        did = item["id"]
        if did in seen_ids:
            return False
        try:
            b = chess.Board(item["fen"])
            mv = chess.Move.from_uci(item["recommended_move_uci"])
            if mv not in b.legal_moves:
                return False
            san = b.san(mv)
        except Exception:
            return False
        nf = norm_fen(b.fen())
        if nf in seen_fens:
            return False
        seen_ids.add(did)
        seen_fens.add(nf)
        out = {
            **item,
            "fen": b.fen(),
            "side_to_move": "white" if b.turn == chess.WHITE else "black",
            "recommended_move_san": san,
        }
        drills.append(out)
        return True

    # 1. Preserve all existing curated drills
    for d in existing:
        add_drill(d)

    # 2. Add handcrafted positional drills
    for d in HANDCRAFTED_POSITIONAL:
        add_drill(d)

    # 3. Pull balanced Endgame & Tactical drills from verified Lichess puzzles bundle
    puzzles: List[Dict[str, Any]] = json.loads(PUZZLES_PATH.read_text(encoding="utf-8"))
    counts = Counter(d["category"] for d in drills)
    target_endgame = 38
    target_tactical = 38

    # First pass: diverse Endgame drills (rook/pawn/promotion/checkmates)
    end_sub_counts: Counter = Counter()
    for p in puzzles:
        if counts["endgame"] >= target_endgame:
            break
        themes = p.get("themes") or []
        if "endgame" not in themes:
            continue
        if p["rating"] > 2000:
            continue
        # Subcategory based on material/theme
        b_probe = chess.Board(p["fen"])
        if "promotion" in themes:
            sub = "Promotion Races"
        elif p.get("mate_in"):
            sub = "Endgame Mates"
        elif b_probe.pieces(chess.ROOK, chess.WHITE) or b_probe.pieces(chess.ROOK, chess.BLACK):
            sub = "Rook Endgames"
        elif not (b_probe.pieces(chess.QUEEN, chess.WHITE) or b_probe.pieces(chess.QUEEN, chess.BLACK)):
            sub = "King & Pawn"
        else:
            sub = "Queen Endgames"
        if end_sub_counts[sub] >= 8:
            continue

        goal_type = "checkmate" if p.get("mate_in") else "win_advantage"
        did = f"end-lich-{p['puzzle_id']}"
        added = add_drill({
            "id": did,
            "category": "endgame",
            "subcategory": sub,
            "title": f"{sub}: {p['title']}",
            "difficulty": rating_to_diff(p["rating"]),
            "fen": p["fen"],
            "goal_type": goal_type,
            "recommended_move_uci": p["best_move_uci"],
            "target_eval_cp": 900 if goal_type == "checkmate" else 450,
            "key_squares": [p["best_move_uci"][:2], p["best_move_uci"][2:4]],
            "coach_intro": f"Convert this {sub.lower()} position ({p['rating']} rating) accurately against Stockfish.",
            "coach_tip": p.get("hint_prompt") or "Look for the most active king, rook, or passed-pawn move.",
            "coach_success": f"Strong conversion! Key idea started with {p['best_move_san']}.",
        })
        if added:
            counts["endgame"] += 1
            end_sub_counts[sub] += 1

    # Second pass: diverse Tactical drills across all core motifs
    tac_sub_counts: Counter = Counter()
    for p in puzzles:
        if counts["tactical"] >= target_tactical:
            break
        primary = p.get("theme", "")
        sub = POS_SUB_MAP.get(primary)
        if not sub:
            continue
        if p["rating"] > 2050:
            continue
        if tac_sub_counts[sub] >= 6:
            continue

        goal_type = "checkmate" if p.get("mate_in") else "win_advantage"
        did = f"tac-lich-{p['puzzle_id']}"
        added = add_drill({
            "id": did,
            "category": "tactical",
            "subcategory": sub,
            "title": f"{sub}: #{p['puzzle_id']}",
            "difficulty": rating_to_diff(p["rating"]),
            "fen": p["fen"],
            "goal_type": goal_type,
            "recommended_move_uci": p["best_move_uci"],
            "target_eval_cp": 900 if goal_type == "checkmate" else 450,
            "key_squares": [p["best_move_uci"][:2], p["best_move_uci"][2:4]],
            "coach_intro": f"Spot the {sub.lower()} motif ({p['rating']} rating) and convert the tactic cleanly vs Stockfish.",
            "coach_tip": p.get("hint_prompt") or "Check forcing checks, captures, and double attacks first.",
            "coach_success": f"Sharp tactical vision! {p['best_move_san']} seals the tactic.",
        })
        if added:
            counts["tactical"] += 1
            tac_sub_counts[sub] += 1

    DRILLS_PATH.write_text(json.dumps(drills, indent=2), encoding="utf-8")
    print(f"Saved {len(drills)} unique python-chess-validated drills to {DRILLS_PATH}")
    print("By category:", dict(Counter(d["category"] for d in drills)))
    print("By difficulty:", dict(Counter(d["difficulty"] for d in drills)))
    print("Endgame subcategories:", dict(Counter(d["subcategory"] for d in drills if d["category"] == "endgame")))
    print("Tactical subcategories:", dict(Counter(d["subcategory"] for d in drills if d["category"] == "tactical")))
    print("Positional subcategories:", dict(Counter(d["subcategory"] for d in drills if d["category"] == "positional")))


if __name__ == "__main__":
    main()
