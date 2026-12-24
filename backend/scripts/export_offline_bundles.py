"""Export verified backend training & opening datasets into frontend static offline bundles."""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.services.opening_book import (
    _BOOK_CONTINUATIONS,
    _BY_EPD,
    get_book_edge_scores,
    get_opening_family_tree,
    get_repertoire_courses,
    list_opening_families,
)
from app.services.training_library import (
    PATTERNS_AND_POSITIONS,
    get_curated_gtm_session,
    get_daily_puzzle,
    get_puzzle_catalog_meta,
    list_curated_famous_games,
    list_drills,
    list_general_puzzles,
)


def main() -> None:
    out_dir = ROOT.parent / "frontend" / "public" / "offline-data"
    out_dir.mkdir(parents=True, exist_ok=True)

    curated_summaries = list_curated_famous_games()
    curated_sessions = {}
    for g in curated_summaries:
        slug = g["slug"]
        curated_sessions[slug] = {
            "white": get_curated_gtm_session(slug, side="white"),
            "black": get_curated_gtm_session(slug, side="black"),
        }

    training_payload = {
        "puzzles_meta": get_puzzle_catalog_meta(),
        "general_puzzles": list_general_puzzles(),
        "daily_puzzle": get_daily_puzzle(),
        "drills": list_drills(),
        "patterns": PATTERNS_AND_POSITIONS,
        "curated_games": curated_summaries,
        "curated_sessions": curated_sessions,
    }
    training_path = out_dir / "training_bundle.json"
    training_path.write_text(json.dumps(training_payload, separators=(",", ":")), encoding="utf-8")

    families = list_opening_families()
    trees = {}
    for fam in families:
        slug = fam["slug"]
        tree = get_opening_family_tree(slug)
        if tree:
            trees[slug] = tree

    eco_by_epd = {
        epd: {"eco": entry.eco, "name": entry.name, "ply": len(entry.moves_san)}
        for epd, entry in _BY_EPD.items()
    }
    book_continuations = {epd: sorted(moves) for epd, moves in _BOOK_CONTINUATIONS.items() if moves}

    openings_payload = {
        "families": families,
        "trees": trees,
        "repertoire": get_repertoire_courses(),
        "eco_by_epd": eco_by_epd,
        "book_continuations": book_continuations,
        "book_edge_scores": get_book_edge_scores(),
    }
    openings_path = out_dir / "openings_bundle.json"
    openings_path.write_text(json.dumps(openings_payload, separators=(",", ":")), encoding="utf-8")

    print(
        f"Exported training_bundle.json ({training_path.stat().st_size:,} bytes) and "
        f"openings_bundle.json ({openings_path.stat().st_size:,} bytes)"
    )


if __name__ == "__main__":
    main()
