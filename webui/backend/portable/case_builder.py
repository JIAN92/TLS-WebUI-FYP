from __future__ import annotations

import csv
import json
import math
from pathlib import Path

from abaqus_workflow.multitower_case import MultiTowerConfig, export_case_bundle

from ..services.case_template import (
    apply_tower_wind_level_rows,
    derive_point_slot_groups,
    derive_slot_rows,
    derive_template_rows,
    float_or_default,
    infer_base_points_local,
    parse_rows,
    row_number,
    row_text,
    section_diameter_area,
    unique_templates,
)
from ..services.project_service import safe_name
from ..utils.paths import RESOURCE_DIR, ROOT_DIR


def _bool(value, default=False) -> bool:
    if value is None or value == "":
        return bool(default)
    if isinstance(value, str):
        return value.strip().lower() not in ("", "0", "false", "no", "off")
    return bool(value)


def _detail(payload: dict) -> dict:
    value = payload.get("model_detail") or payload.get("modelDetail") or {}
    return value if isinstance(value, dict) else {}


def _rows(detail: dict, key: str) -> list[dict]:
    value = detail.get(key, [])
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, list):
        raise ValueError(f"{key} must be a list")
    return [dict(row) for row in value if isinstance(row, dict)]


def _wire_default(row: dict | None, fallback: dict) -> dict:
    row = row or {}
    return {
        "enabled": _bool(row.get("enabled"), fallback["enabled"]),
        "nseg": max(2, int(row_number(row, "nseg", fallback["nseg"]))),
        "t_horizontal_n": row_number(row, "t_horizontal_n", fallback["t_horizontal_n"]),
        "w_npm": row_number(row, "w_npm", fallback["w_npm"]),
        "mat_tag": row_text(row, "mat_tag", fallback["mat_tag"]),
        "sec_tag": row_text(row, "sec_tag", fallback["sec_tag"]),
        "elem_type": row_text(row, "elem_type", fallback["elem_type"]),
    }


def _insulator(row: dict | None, fallback: dict) -> dict:
    row = row or {}
    sec_tag = row_text(row, "sec_tag", fallback["sec_tag"])
    diameter, area = section_diameter_area(
        sec_tag,
        fallback["wind_diameter_m"],
        fallback["section_area_m2"],
    )
    if row.get("wind_diameter_m") not in (None, ""):
        diameter = row_number(row, "wind_diameter_m", diameter)
    if row.get("section_area_m2") not in (None, ""):
        area = row_number(row, "section_area_m2", area)
    return {
        "enable": _bool(row.get("enable"), fallback["enable"]),
        "length": row_number(row, "length", fallback["length"]),
        "part_name": row_text(row, "part_name", fallback["part_name"]),
        "mat_tag": row_text(row, "mat_tag", fallback["mat_tag"]),
        "sec_tag": sec_tag,
        "wind_diameter_m": diameter,
        "section_area_m2": area,
    }


def _bc(row: dict | None, fallback: dict) -> dict:
    row = row or {}
    return {
        key: _bool(row.get(key), value)
        for key, value in fallback.items()
    }


def _find_kind(rows: list[dict], kind: str) -> dict | None:
    return next((row for row in rows if row_text(row, "wire_kind").lower() == kind), None)


def _legacy_points(payload: dict) -> list[dict]:
    towers = parse_rows(payload.get("tower_xyz", payload.get("towerXyz")), 3, "tower_xyz")
    left = parse_rows([payload.get("term_left", payload.get("termLeft", [-280, 62, -10]))], 3, "term_left")[0]
    right = parse_rows([payload.get("term_right", payload.get("termRight", [1110, 62, 72]))], 3, "term_right")[0]
    rows = [{"point_name": "TERM_L", "kind": "terminal", "x": left[0], "y": left[1], "z": left[2], "template_name": "", "tower_direction_deg": "auto"}]
    rows.extend(
        {"point_name": f"T{index}", "kind": "tower", "x": xyz[0], "y": xyz[1], "z": xyz[2], "template_name": "tower_std_generated", "tower_direction_deg": "auto"}
        for index, xyz in enumerate(towers, 1)
    )
    rows.append({"point_name": "TERM_R", "kind": "terminal", "x": right[0], "y": right[1], "z": right[2], "template_name": "", "tower_direction_deg": "auto"})
    return rows


def _route_direction_deg(rows: list[dict], index: int) -> float:
    current = rows[index]
    vectors = []
    if index > 0:
        previous = rows[index - 1]
        vectors.append((row_number(current, "x") - row_number(previous, "x"), row_number(current, "y") - row_number(previous, "y")))
    if index + 1 < len(rows):
        following = rows[index + 1]
        vectors.append((row_number(following, "x") - row_number(current, "x"), row_number(following, "y") - row_number(current, "y")))
    units = []
    for dx, dy in vectors:
        length = math.hypot(dx, dy)
        if length > 1.0e-12:
            units.append((dx / length, dy / length))
    if not units:
        return 0.0
    dx = sum(item[0] for item in units)
    dy = sum(item[1] for item in units)
    if math.hypot(dx, dy) <= 1.0e-12:
        dx, dy = units[-1]
    return math.degrees(math.atan2(dy, dx))


def _point_direction_deg(rows: list[dict], index: int) -> float:
    row = rows[index]
    raw = row.get("tower_direction_deg", row.get("towerDirectionDeg", row.get("direction_deg", "auto")))
    if raw is None or str(raw).strip().lower() in ("", "auto", "automatic", "自动", "自動"):
        return _route_direction_deg(rows, index)
    try:
        value = float(raw)
    except (TypeError, ValueError):
        raise ValueError(f"tower_direction_deg must be 'auto' or numeric at row {index + 1}") from None
    if not math.isfinite(value):
        raise ValueError(f"tower_direction_deg must be finite at row {index + 1}")
    return value


def build_case_dict(project_id: str, payload: dict, output_root: Path) -> dict:
    """Build the legacy multitower_case structure directly from WebUI JSON."""
    detail = _detail(payload)
    point_rows = _rows(detail, "chainPointRows") or _legacy_points(payload)
    single_tower = len(point_rows) == 1 and row_text(point_rows[0], "kind", "tower").lower() == "tower"
    if not single_tower and len(point_rows) < 3:
        raise ValueError("tower-line model requires terminal -> tower -> terminal")

    template_rows = derive_template_rows(point_rows, _rows(detail, "templateRows"))
    slot_rows = derive_slot_rows(point_rows, _rows(detail, "slotRows"))
    template_rows, tower_template_names = apply_tower_wind_level_rows(
        template_rows,
        point_rows,
        _rows(detail, "towerWindLevelRows"),
    )
    templates = {
        item["name"]: {
            "static_dir": str(Path(item["static_dir"]).resolve()),
            "tower_part_name": item["tower_part_name"],
            "base_points_local": item["base_points_local"],
            "tower_wind_z_levels_local": item.get("tower_wind_z_levels_local", []),
        }
        for item in unique_templates(template_rows)
    }
    if not templates:
        from ..utils.run_context import frozen_path
        default_dir = (ROOT_DIR / "batch_build" / "tower_types" / "tower_std_generated").resolve()
        if not default_dir.is_dir():
            default_dir = (RESOURCE_DIR / "batch_build" / "tower_types" / "tower_std_generated").resolve()
        default_dir=frozen_path(default_dir)
        templates["tower_std_generated"] = {
            "static_dir": str(default_dir),
            "tower_part_name": "P_TOWER_STD",
            "base_points_local": infer_base_points_local("tower_std_generated"),
            "tower_wind_z_levels_local": [],
        }

    point_slot_groups = derive_point_slot_groups(point_rows, tower_template_names)
    chain_points = []
    for index, row in enumerate(point_rows):
        kind = row_text(row, "kind", "tower").lower()
        template = row_text(row, "template_name")
        if kind == "tower" and not template:
            template = next(iter(templates))
        slot_group = row_text(row, "slot_group")
        if not slot_group and index < len(point_slot_groups):
            slot_group = point_slot_groups[index]
        if not slot_group:
            slot_group = f"{template or next(iter(templates))}_auto_slots"
        chain_points.append({
            "name": row_text(row, "point_name", f"P{index + 1}"),
            "kind": kind,
            "x": row_number(row, "x"),
            "y": row_number(row, "y"),
            "z": row_number(row, "z"),
            "template": template,
            "slot_group": slot_group,
            "tower_direction_deg": _point_direction_deg(point_rows, index),
        })

    slot_groups: dict[str, dict[str, list[dict]]] = {}
    for row in slot_rows:
        group = row_text(row, "slot_group").strip()
        if not group:
            continue
        kind = row_text(row, "wire_kind").lower()
        if kind not in ("conductor", "ground"):
            continue
        slot_groups.setdefault(group, {"conductor": [], "ground": []})[kind].append({
            "name": row_text(row, "slot_name"),
            "x": row_number(row, "x"),
            "y": row_number(row, "y"),
            "z": row_number(row, "z"),
        })
    for point in chain_points:
        if point["slot_group"] not in slot_groups:
            if single_tower:
                slot_groups[point["slot_group"]] = {"conductor": [], "ground": []}
            else:
                raise ValueError(f"slot group {point['slot_group']} has no attachment definitions")

    wire_rows = _rows(detail, "wireDefaultRows")
    conductor_default = _wire_default(_find_kind(wire_rows, "conductor"), {
        "enabled": True, "nseg": 31, "t_horizontal_n": 24680.0, "w_npm": 14.823,
        "mat_tag": "ACSR_EQ", "sec_tag": "ACSR400_50", "elem_type": "T3D2",
    })
    ground_default = _wire_default(_find_kind(wire_rows, "ground"), {
        "enabled": True, "nseg": 31, "t_horizontal_n": 18046.0, "w_npm": 6.165,
        "mat_tag": "SteelGroundWire", "sec_tag": "GND80", "elem_type": "T3D2",
    })
    if single_tower:
        conductor_default["enabled"] = False
        ground_default["enabled"] = False
    span_rows = _rows(detail, "spanRows")
    legacy_cond = payload.get("span_conductor", payload.get("spanConductor", [[31, 24680, 14.823]]))
    legacy_gnd = payload.get("span_ground", payload.get("spanGround", [[31, 18046, 6.165]]))
    if not span_rows and not single_tower:
        cond_rows = parse_rows(legacy_cond, 3, "span_conductor")
        gnd_rows = parse_rows(legacy_gnd, 3, "span_ground")
        nspan = len(chain_points) - 1
        if len(cond_rows) == 1:
            cond_rows *= nspan
        if len(gnd_rows) == 1:
            gnd_rows *= nspan
        if len(cond_rows) != nspan or len(gnd_rows) != nspan:
            raise ValueError("span tables must contain one row or one row per span")
        span_rows = [
            {
                "span_name": f"SPAN_{index + 1:02d}",
                "from_point": chain_points[index]["name"],
                "to_point": chain_points[index + 1]["name"],
                "conductor_nseg": cond_rows[index][0],
                "conductor_t_horizontal_n": cond_rows[index][1],
                "conductor_w_npm": cond_rows[index][2],
                "ground_nseg": gnd_rows[index][0],
                "ground_t_horizontal_n": gnd_rows[index][1],
                "ground_w_npm": gnd_rows[index][2],
            }
            for index in range(nspan)
        ]
    spans = []
    for index, row in enumerate(span_rows):
        spans.append({
            "name": row_text(row, "span_name", f"SPAN_{index + 1:02d}"),
            "from": row_text(row, "from_point", chain_points[index]["name"]),
            "to": row_text(row, "to_point", chain_points[index + 1]["name"]),
            "conductor": {
                "nseg": max(2, int(row_number(row, "conductor_nseg", conductor_default["nseg"]))),
                "t_horizontal_n": row_number(row, "conductor_t_horizontal_n", conductor_default["t_horizontal_n"]),
                "w_npm": row_number(row, "conductor_w_npm", conductor_default["w_npm"]),
            },
            "ground": {
                "nseg": max(2, int(row_number(row, "ground_nseg", ground_default["nseg"]))),
                "t_horizontal_n": row_number(row, "ground_t_horizontal_n", ground_default["t_horizontal_n"]),
                "w_npm": row_number(row, "ground_w_npm", ground_default["w_npm"]),
            },
        })

    ins_rows = _rows(detail, "insulatorRows")
    insulators = {
        "conductor": _insulator(_find_kind(ins_rows, "conductor"), {
            "enable": True, "length": 3.0, "part_name": "P_INS_SUS_COND",
            "mat_tag": "INSULATOR_EQ", "sec_tag": "INS_SUS_EQ",
            "wind_diameter_m": 0.25, "section_area_m2": 1.0e-4,
        }),
        "ground": _insulator(_find_kind(ins_rows, "ground"), {
            "enable": False, "length": 0.0, "part_name": "P_INS_SUS_GND",
            "mat_tag": "INSULATOR_EQ", "sec_tag": "INS_SUS_EQ",
            "wind_diameter_m": 0.25, "section_area_m2": 1.0e-4,
        }),
    }
    if single_tower:
        insulators["conductor"]["enable"] = False
        insulators["ground"]["enable"] = False
    bc_rows = _rows(detail, "bcRows")
    tower_bc = next((row for row in bc_rows if row_text(row, "target") == "tower_base_bc"), None)
    terminal_bc = next((row for row in bc_rows if row_text(row, "target") == "terminal_bc"), None)

    return {
        "project_name": safe_name(payload.get("project_name") or payload.get("projectName") or project_id),
        "model_name": safe_name(payload.get("model_name") or payload.get("modelName") or "TLS_WEB_MODEL"),
        "output_dir": str(output_root.resolve()),
        "wind_dir_deg": float_or_default(payload.get("wind_dir_deg", payload.get("windDirDeg")), 30.0),
        "u_ref": float_or_default(payload.get("u_ref", payload.get("uRef")), 18.0),
        "templates": templates,
        "slot_groups": slot_groups,
        "chain_points": chain_points,
        "span_defaults": {"conductor": conductor_default, "ground": ground_default},
        "spans": spans,
        "insulators": insulators,
        "tower_base_bc": _bc(tower_bc, {"u1": True, "u2": True, "u3": True, "ur1": True, "ur2": True, "ur3": True}),
        "terminal_bc": _bc(terminal_bc, {"u1": True, "u2": True, "u3": True, "ur1": False, "ur2": False, "ur3": False}),
    }


def build_case_bundle(project_id: str, payload: dict, output_root: Path) -> dict:
    data = build_case_dict(project_id, payload, output_root)
    case_tag = safe_name(data["project_name"])
    artifact_dir = output_root / case_tag
    artifact_dir.mkdir(parents=True, exist_ok=True)
    config = MultiTowerConfig.from_dict(data, base_dir=ROOT_DIR)
    paths = export_case_bundle(config, artifact_dir)
    manifest = {
        "project_name": config.project_name,
        "model_name": config.model_name,
        "case_tag": case_tag,
        "artifact_dir": str(artifact_dir.resolve()),
        "case_json": paths["config_json"],
        "static_dir": next(iter(config.templates.values())).static_dir,
        "wind_dir_deg": config.wind_dir_deg,
        "u_ref": config.u_ref,
        "runtime": "python",
    }
    (artifact_dir / "case_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    output_root.mkdir(parents=True, exist_ok=True)
    with (output_root / "batch_artifact_summary.csv").open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["project_name", "case_tag", "artifact_dir", "case_json", "wind_dir_deg", "u_ref"])
        writer.writeheader()
        writer.writerow({key: manifest[key] for key in writer.fieldnames})
    return manifest
