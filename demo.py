"""Generate a static Abaqus input deck without launching the UI or a solver."""

import argparse
from pathlib import Path
from tempfile import mkdtemp

from webui.backend.portable.case_builder import build_case_bundle
from webui.backend.portable.inp_writer import write_static_inp


def generate(output: Path, single: bool = False) -> Path:
    """Build a new illustrative model in its own directory. Coordinates are in metres."""
    name = "single_tower" if single else "one_tower_two_spans"
    tower = dict(point_name="T1", kind="tower", template_name="tower_ref_liu",
                 x=0, y=0, z=0, tower_direction_deg="auto")
    points = [tower] if single else [
        dict(point_name="L", kind="terminal", x=-300, y=0, z=0),
        tower,
        dict(point_name="R", kind="terminal", x=300, y=0, z=0),
    ]
    payload = dict(project_name=name, model_name=name,
                   model_detail={"chainPointRows": points})
    output.mkdir(exist_ok=True, parents=True)
    run = Path(mkdtemp(prefix=name + "_", dir=output))
    case = build_case_bundle(name, payload, run)
    deck = Path(case["artifact_dir"]) / (name + ".inp")
    write_static_inp(case["case_json"], deck)
    return deck


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--single", action="store_true", help="omit both spans")
    args = parser.parse_args()
    print(generate(Path(__file__).resolve().parent / "demo_output", args.single))
