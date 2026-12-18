from __future__ import annotations

import csv
import json
import math
import re
import shutil
from pathlib import Path

from .case_template import derive_point_slot_groups, derive_slot_rows, section_diameter_area, slot_group_for_template
from .library_service import get_library
from ..portable.tower_builder import build_tower_type
from ..utils.paths import RESOURCE_DIR, ROOT_DIR, WEBUI_DIR


WEBUI_DATA_DIR = WEBUI_DIR / "data"
MODEL_DRAFT = WEBUI_DATA_DIR / "model_draft.json"
BUNDLED_MODEL_DRAFT = RESOURCE_DIR / "webui" / "data" / "model_draft.json"
TOWER_TYPES_DIR = ROOT_DIR / "batch_build" / "tower_types"
BUNDLED_TOWER_TYPES_DIR = RESOURCE_DIR / "batch_build" / "tower_types"
TOWER_CONFIG_EXAMPLE = ROOT_DIR / "tower_type_config_example.m"
BUNDLED_TOWER_CONFIG_EXAMPLE = RESOURCE_DIR / "tower_type_config_example.m"
TEMP_TOWER_ROOT = WEBUI_DATA_DIR / "temp_tower"
TEMP_MODEL_PREVIEW_ROOT = WEBUI_DATA_DIR / "temp_model_preview"
WEBUI_CFG_BEGIN = "% WEBUI_AUTO_TOWER_TYPES_BEGIN"
WEBUI_CFG_END = "% WEBUI_AUTO_TOWER_TYPES_END"


def _tower_roots() -> list[Path]:
    roots = [TOWER_TYPES_DIR]
    if BUNDLED_TOWER_TYPES_DIR.resolve() != TOWER_TYPES_DIR.resolve():
        roots.append(BUNDLED_TOWER_TYPES_DIR)
    return roots


def _find_tower_dir(name: str) -> Path | None:
    safe = _safe_name(name)
    for root in _tower_roots():
        target = (root / safe).resolve()
        if root.resolve() in target.parents and target.is_dir():
            return target
    return None


def _tower_library_dir() -> Path:
    for root in _tower_roots():
        for name in ("tower_std_generated", "tower_ref_liu"):
            candidate = root / name
            if (candidate / "matlib_tls.csv").is_file() and (candidate / "seclib_tls.csv").is_file():
                return candidate
    raise FileNotFoundError("bundled tower material/section library is missing")


def _safe_name(value: str) -> str:
    name = re.sub(r"[^0-9A-Za-z_\-\u4e00-\u9fff]+", "_", value.strip())
    return name.strip("_") or "web_tower_type"


def get_model_draft() -> dict:
    source = MODEL_DRAFT if MODEL_DRAFT.is_file() else BUNDLED_MODEL_DRAFT
    if source.is_file():
        return json.loads(source.read_text(encoding="utf-8"))
    return {}


def save_model_draft(data: dict) -> dict:
    WEBUI_DATA_DIR.mkdir(parents=True, exist_ok=True)
    MODEL_DRAFT.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return data


def _csv_count(path: Path) -> int:
    if not path.is_file():
        return 0
    with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        return max(sum(1 for _ in csv.reader(f)) - 1, 0)


def _height_from_nodes(path: Path) -> float:
    if not path.is_file():
        return 0.0
    z_values: list[float] = []
    with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            for key in ("z", "Z", "coord_z"):
                if key in row:
                    try:
                        z_values.append(float(row[key]))
                    except (TypeError, ValueError):
                        pass
                    break
    return round(max(z_values) - min(z_values), 3) if z_values else 0.0


def list_tower_types() -> dict:
    rows = []
    manifest_by_name: dict[str, dict] = {}
    for root in reversed(_tower_roots()):
        manifest = root / "tower_type_manifest.csv"
        if manifest.is_file():
            with manifest.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
                for row in csv.DictReader(f):
                    manifest_by_name[row.get("TowerType", "")] = row

    seen = set()
    for root in _tower_roots():
        for item in sorted(root.iterdir() if root.is_dir() else []):
            if not item.is_dir() or item.name in seen:
                continue
            seen.add(item.name)
            row = manifest_by_name.get(item.name, {})
            nodes = item / "tower_parametric_nodes.csv"
            elems = item / "tower_parametric_elems.csv"
            height = row.get("Height") or _height_from_nodes(nodes)
            rows.append(
                {
                    "name": item.name,
                    "static_dir": f"batch_build/tower_types/{item.name}",
                    "height": height,
                    "node_count": row.get("NodeCount") or _csv_count(nodes),
                    "elem_count": row.get("ElemCount") or _csv_count(elems),
                    "preview": f"/batch_build/tower_types/{item.name}/tower_preview.png"
                    if (item / "tower_preview.png").is_file()
                    else "",
                    "matlab_fig": "",
                }
            )
    return {"tower_types": rows}


def get_tower_type_config(name: str) -> dict:
    safe = _safe_name(name)
    target = _find_tower_dir(safe)
    if target is None:
        raise FileNotFoundError("tower type not found: %s" % name)
    from ..utils.run_context import frozen_path
    target = frozen_path(target)
    config_path = target / "web_tower_config.json"
    if config_path.is_file():
        return _checked_tower_edit_config(json.loads(config_path.read_text(encoding="utf-8")), safe)
    for data_root in (WEBUI_DATA_DIR, RESOURCE_DIR / "webui" / "data"):
        builtin = data_root / "builtin_tower_configs" / (safe + ".json")
        if builtin.is_file():
            return _checked_tower_edit_config(json.loads(builtin.read_text(encoding="utf-8")), safe)
    parsed = _parse_tower_type_config_example(safe)
    if parsed:
        return _checked_tower_edit_config(parsed, safe)
    raise ValueError("Tower type has no complete editable modeling parameters.")


def _checked_tower_edit_config(config: dict, name: str) -> dict:
    """Never return an empty placeholder as editable geometry."""
    error = "Tower type has no complete editable modeling parameters."
    if not isinstance(config, dict) or not isinstance(config.get("body_rows"), list) or not config["body_rows"]:
        raise ValueError(error)
    for key in ("body_rows", "width_profile_rows", "width_zone_rows", "diaphragm_rows", "head_rows", "bracing_rows"):
        if key in config and (not isinstance(config[key], list) or any(not isinstance(row, dict) for row in config[key])):
            raise ValueError(error)
    try:
        if any(not math.isfinite(float(row.get("height", 0))) or float(row.get("height", 0)) <= 0 for row in config["body_rows"]):
            raise ValueError(error)
    except (TypeError, ValueError):
        raise ValueError(error) from None
    return {**config, "name": name}


def _clean_matlab(text: str) -> str:
    lines = []
    for line in text.splitlines():
        in_quote = False
        out = []
        i = 0
        while i < len(line):
            ch = line[i]
            if ch == "'":
                in_quote = not in_quote
            if ch == "%" and not in_quote:
                break
            out.append(ch)
            i += 1
        lines.append("".join(out).replace("...", " "))
    return "\n".join(lines)


def _function_body(text: str, function_name: str) -> str:
    pattern = re.compile(rf"function\s+\w+\s*=\s*{re.escape(function_name)}\s*\([^)]*\)(.*?)(?=\nfunction\s+|\Z)", re.S)
    match = pattern.search(text)
    return match.group(1) if match else ""


def _numeric_array(source: str, lhs: str) -> list[float]:
    pattern = re.compile(rf"{re.escape(lhs)}\s*=\s*\[(.*?)\]\s*;", re.S)
    match = pattern.search(source)
    if not match:
        return []
    return [float(x) for x in re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", match.group(1))]


def _numeric_matrix(source: str, lhs: str) -> list[list[float]]:
    pattern = re.compile(rf"{re.escape(lhs)}\s*=\s*\[(.*?)\]\s*;", re.S)
    match = pattern.search(source)
    if not match:
        return []
    rows = []
    for raw_row in match.group(1).split(";"):
        values = [float(x) for x in re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", raw_row)]
        if values:
            rows.append(values)
    return rows


def _cell_array(source: str, lhs: str) -> list[str]:
    pattern = re.compile(rf"{re.escape(lhs)}\s*=\s*\{{(.*?)\}}\s*;", re.S)
    match = pattern.search(source)
    if match:
        return re.findall(r"'([^']*)'", match.group(1))
    repmat = re.search(rf"{re.escape(lhs)}\s*=\s*repmat\(\s*\{{\s*'([^']+)'\s*\}}\s*,\s*1\s*,\s*Ns\s*\)\s*;", source)
    if repmat:
        heights = _numeric_array(source, "t.body.heights")
        return [repmat.group(1)] * len(heights)
    alias = re.search(rf"{re.escape(lhs)}\s*=\s*(t\.[A-Za-z0-9_.]+)\s*;", source)
    if alias:
        return _cell_array(source, alias.group(1))
    scalar = re.search(rf"{re.escape(lhs)}\s*=\s*'([^']+)'\s*;", source)
    if scalar:
        return [scalar.group(1)]
    return []


def _expand(values: list, count: int, default="") -> list:
    if not values:
        return [default] * count
    if len(values) == 1 and count > 1:
        return values * count
    return (values + [default] * count)[:count]


def _width_controls_by_segment(width_zones: list[list[float]], count: int) -> list[float | str]:
    widths: list[float | str] = [""] * count
    for zone in width_zones:
        if len(zone) < 4:
            continue
        start = max(int(zone[0]), 1)
        end = min(int(zone[1]), count)
        if start <= count:
            widths[start - 1] = float(zone[2])
        if end >= 1:
            widths[end - 1] = float(zone[3])
    return widths


def _width_profile_from_zones(width_zones: list[list[float]], heights: list[float]) -> list[dict]:
    """Convert legacy segment-index width zones to elevation-width control points."""
    z_levels = [0.0]
    for height in heights:
        z_levels.append(z_levels[-1] + float(height))
    points: list[tuple[float, float]] = []
    for zone in width_zones:
        if len(zone) < 4:
            continue
        start = int(zone[0])
        end = int(zone[1])
        if start < 1 or end < start or end >= len(z_levels):
            continue
        candidates = [(z_levels[start - 1], float(zone[2])), (z_levels[end], float(zone[3]))]
        for z_level, width in candidates:
            if points and abs(points[-1][0] - z_level) <= 1.0e-6:
                points[-1] = (z_level, width)
            else:
                points.append((z_level, width))
    if not points and heights:
        points = [(0.0, 1.0), (z_levels[-1], 1.0)]
    return [
        {"control_no": index, "z_level": round(z_level, 6), "width": width}
        for index, (z_level, width) in enumerate(points, start=1)
    ]


def _split_matlab_args(arg_text: str) -> list[str]:
    args = []
    current = []
    depth = 0
    in_quote = False
    for ch in arg_text:
        if ch == "'":
            in_quote = not in_quote
        elif not in_quote and ch in "[{(":
            depth += 1
        elif not in_quote and ch in "]})":
            depth -= 1
        if ch == "," and depth == 0 and not in_quote:
            args.append("".join(current).strip())
            current = []
        else:
            current.append(ch)
    if current:
        args.append("".join(current).strip())
    return args


def _arg_number(value: str) -> float | str:
    match = re.search(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", value)
    return float(match.group(0)) if match else ""


def _arg_array(value: str) -> str:
    numbers = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", value)
    return " ".join(numbers)


def _arg_string(value: str) -> str:
    match = re.search(r"'([^']*)'", value)
    return match.group(1) if match else value.strip()


def _parse_heads(source: str) -> list[dict]:
    match = re.search(r"t\.heads\s*=\s*\[(.*?)\]\s*;", source, re.S)
    if not match:
        return []
    rows = []
    for idx, call in enumerate(re.findall(r"tower_head\((.*?)\)", match.group(1), re.S), start=1):
        args = _split_matlab_args(call)
        if len(args) < 11:
            continue
        rows.append(
            {
                "head_no": idx,
                "head_type": _arg_number(args[0]),
                "z_ref": _arg_number(args[1]),
                "root_height": _arg_number(args[2]),
                "reach_segments": _arg_array(args[3]),
                "tip_widths": _arg_array(args[4]),
                "tip_heights": _arg_array(args[5]),
                "nseg_per_reach": _arg_array(args[6]),
                "main_mat": _arg_string(args[7]),
                "aux_mat": _arg_string(args[8]),
                "main_sec": _arg_string(args[9]),
                "aux_sec": _arg_string(args[10]),
            }
        )
    return rows


def _bracing_rows(source: str, head_count: int) -> list[dict]:
    def assign(field: str) -> str:
        values = _numeric_array(source, f"t.heads(ih).{field}")
        return " ".join(str(int(v)) if float(v).is_integer() else str(v) for v in values)

    template = {
        "side_type": assign("side_type"),
        "side_span": assign("side_span"),
        "top_type": assign("top_type"),
        "top_span": assign("top_span"),
        "bot_type": assign("bot_type"),
        "bot_span": assign("bot_span"),
    }
    rows = []
    for idx in range(1, head_count + 1):
        row = {"head_no": idx}
        row.update(template)
        rows.append(row)
    return rows


def _parse_tower_type_config_example(name: str) -> dict | None:
    config_path = TOWER_CONFIG_EXAMPLE if TOWER_CONFIG_EXAMPLE.is_file() else BUNDLED_TOWER_CONFIG_EXAMPLE
    if not config_path.is_file():
        return None
    function_name = {
        "tower_std_generated": "make_default_tower_type1",
        "tower_ref_liu": "make_default_tower_type2",
    }.get(name)
    if not function_name:
        return None
    source = _function_body(_clean_matlab(config_path.read_text(encoding="utf-8", errors="replace")), function_name)
    if not source:
        return None

    heights = _numeric_array(source, "t.body.heights")
    count = len(heights)
    if count == 0:
        return None
    body_types = _expand(_numeric_array(source, "t.body.types"), count, "")
    width_zone_values = _numeric_matrix(source, "t.body.width_zones")
    width_controls = _width_controls_by_segment(width_zone_values, count)
    main_mat = _expand(_cell_array(source, "t.body.main_mat"), count, "")
    main_sec = _expand(_cell_array(source, "t.body.main_sec"), count, "")
    diag_mat = _expand(_cell_array(source, "t.body.diag_mat"), count, "")
    diag_sec = _expand(_cell_array(source, "t.body.diag_sec"), count, "")
    sec_mat = _expand(_cell_array(source, "t.body.sec_mat"), count, "")
    sec_sec = _expand(_cell_array(source, "t.body.sec_sec"), count, "")

    dia_index = [int(v) for v in _numeric_array(source, "t.diaphragm.segment_top_index")]
    dia_count = len(dia_index)
    dia_types = _expand(_numeric_array(source, "t.diaphragm.types"), dia_count, "")
    dia_diag_mat = _expand(_cell_array(source, "t.diaphragm.diag_mat"), dia_count, "")
    dia_diag_sec = _expand(_cell_array(source, "t.diaphragm.diag_sec"), dia_count, "")
    dia_sec_mat = _expand(_cell_array(source, "t.diaphragm.sec_mat"), dia_count, "")
    dia_sec_sec = _expand(_cell_array(source, "t.diaphragm.sec_sec"), dia_count, "")
    dia_by_segment = {
        seg: {
            "diaphragm_type": dia_types[i],
            "diaphragm_diag_mat": dia_diag_mat[i],
            "diaphragm_diag_sec": dia_diag_sec[i],
            "diaphragm_sec_mat": dia_sec_mat[i],
            "diaphragm_sec_sec": dia_sec_sec[i],
        }
        for i, seg in enumerate(dia_index)
    }
    diaphragm_rows = [
        {
            "diaphragm_no": i + 1,
            "segment_top_index": seg,
            "diaphragm_type": dia_types[i],
            "diag_mat": dia_diag_mat[i],
            "diag_sec": dia_diag_sec[i],
            "sec_mat": dia_sec_mat[i],
            "sec_sec": dia_sec_sec[i],
        }
        for i, seg in enumerate(dia_index)
    ]

    body_rows = []
    z_top = 0.0
    for idx, height in enumerate(heights, start=1):
        z_top += height
        dia = dia_by_segment.get(idx, {})
        body_rows.append(
            {
                "segment_no": idx,
                "height": height,
                "z_top": round(z_top, 6),
                "body_type": int(body_types[idx - 1]) if isinstance(body_types[idx - 1], float) and body_types[idx - 1].is_integer() else body_types[idx - 1],
                "width_control": width_controls[idx - 1],
                "main_mat": main_mat[idx - 1],
                "main_sec": main_sec[idx - 1],
                "diag_mat": diag_mat[idx - 1],
                "diag_sec": diag_sec[idx - 1],
                "sec_mat": sec_mat[idx - 1],
                "sec_sec": sec_sec[idx - 1],
                "diaphragm_type": dia.get("diaphragm_type", ""),
                "diaphragm_diag_mat": dia.get("diaphragm_diag_mat", ""),
                "diaphragm_diag_sec": dia.get("diaphragm_diag_sec", ""),
                "diaphragm_sec_mat": dia.get("diaphragm_sec_mat", ""),
                "diaphragm_sec_sec": dia.get("diaphragm_sec_sec", ""),
            }
        )

    head_rows = _parse_heads(source)
    return {
        "name": name,
        "body_rows": body_rows,
        "width_profile_rows": _width_profile_from_zones(width_zone_values, heights),
        "width_zone_rows": [
            {
                "zone_no": i + 1,
                "start_segment": int(zone[0]),
                "end_segment": int(zone[1]),
                "bottom_width": zone[2],
                "top_width": zone[3],
            }
            for i, zone in enumerate(width_zone_values) if len(zone) >= 4
        ],
        "diaphragm_rows": diaphragm_rows,
        "head_rows": head_rows,
        "bracing_rows": _bracing_rows(source, len(head_rows)),
    }


def get_tower_geometry(name: str) -> dict:
    safe = _safe_name(name)
    target = _find_tower_dir(safe)
    if target is None:
        raise FileNotFoundError("tower type not found: %s" % name)
    node_path = target / "tower_parametric_nodes.csv"
    elem_path = target / "tower_parametric_elems.csv"
    if not node_path.is_file() or not elem_path.is_file():
        raise FileNotFoundError("tower node/element CSV files are missing for: %s" % name)

    nodes = []
    with node_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            nodes.append(
                {
                    "id": int(float(row["NodeID"])),
                    "x": float(row["X"]),
                    "y": float(row["Y"]),
                    "z": float(row["Z"]),
                }
            )

    elems = []
    with elem_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            elems.append(
                {
                    "id": int(float(row["ElemID"])),
                    "ni": int(float(row["Ni"])),
                    "nj": int(float(row["Nj"])),
                    "part": row.get("PartName", ""),
                    "role": row.get("MatRoleName", ""),
                    "mat": row.get("MatTag", ""),
                    "sec": row.get("SecTag", ""),
                    "length": float(row.get("Length") or 0),
                }
            )

    return {"name": safe, "nodes": nodes, "elems": elems}


def _read_geometry_from_dir(target: Path, name: str) -> dict:
    node_path = target / "tower_parametric_nodes.csv"
    elem_path = target / "tower_parametric_elems.csv"
    if not node_path.is_file() or not elem_path.is_file():
        raise FileNotFoundError("tower node/element CSV files are missing for: %s" % name)
    nodes = []
    with node_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            nodes.append({"id": int(float(row["NodeID"])), "x": float(row["X"]), "y": float(row["Y"]), "z": float(row["Z"])})
    elems = []
    with elem_path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            elems.append(
                {
                    "id": int(float(row["ElemID"])),
                    "ni": int(float(row["Ni"])),
                    "nj": int(float(row["Nj"])),
                    "part": row.get("PartName", ""),
                    "role": row.get("MatRoleName", ""),
                    "mat": row.get("MatTag", ""),
                    "sec": row.get("SecTag", ""),
                    "length": float(row.get("Length") or 0),
                }
            )
    return {"name": name, "nodes": nodes, "elems": elems}


def _row_text(row: dict, key: str, default: str = "") -> str:
    value = row.get(key, default)
    return default if value is None else str(value).strip()


def _row_float(row: dict, key: str, default: float = 0.0) -> float:
    try:
        value = row.get(key, default)
        if value in ("", None):
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def _row_int(row: dict, key: str, default: int = 0) -> int:
    return int(round(_row_float(row, key, float(default))))


def _row_bool(row: dict, key: str, default: bool = False) -> bool:
    value = row.get(key, default)
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    return str(value).strip().lower() in {"1", "true", "yes", "y", "on"}


def _load_tower_geometry_for_template(template_name: str) -> dict | None:
    safe = _safe_name(template_name)
    candidates = [root / safe for root in _tower_roots()]
    candidates.extend([ROOT_DIR / "batch_build" / "_static", RESOURCE_DIR / "batch_build" / "_static"])
    from ..utils.run_context import frozen_path
    for target in candidates:
        target = frozen_path(target)
        if (target / "tower_parametric_nodes.csv").is_file() and (target / "tower_parametric_elems.csv").is_file():
            return _read_geometry_from_dir(target, safe)
    return None


def _point_dict(row: dict) -> dict:
    return {
        "name": _row_text(row, "point_name"),
        "kind": _row_text(row, "kind"),
        "x": _row_float(row, "x"),
        "y": _row_float(row, "y"),
        "z": _row_float(row, "z"),
        "template_name": _row_text(row, "template_name"),
        "slot_group": _row_text(row, "slot_group"),
        "tower_direction_deg": row.get("tower_direction_deg", row.get("towerDirectionDeg", row.get("direction_deg", "auto"))),
    }


def _resolve_point_directions(points: list[dict]) -> None:
    for index, point in enumerate(points):
        raw = point.get("tower_direction_deg", "auto")
        if raw is not None and str(raw).strip().lower() not in ("", "auto", "automatic", "自动", "自動"):
            try:
                value = float(raw)
            except (TypeError, ValueError):
                raise ValueError(f"tower_direction_deg must be 'auto' or numeric at row {index + 1}") from None
            if not math.isfinite(value):
                raise ValueError(f"tower_direction_deg must be finite at row {index + 1}")
            point["tower_direction_deg"] = value
            continue
        vectors = []
        if index > 0:
            previous = points[index - 1]
            vectors.append((point["x"] - previous["x"], point["y"] - previous["y"]))
        if index + 1 < len(points):
            following = points[index + 1]
            vectors.append((following["x"] - point["x"], following["y"] - point["y"]))
        units = []
        for dx, dy in vectors:
            length = math.hypot(dx, dy)
            if length > 1.0e-12:
                units.append((dx / length, dy / length))
        dx = sum(item[0] for item in units)
        dy = sum(item[1] for item in units)
        if units and math.hypot(dx, dy) <= 1.0e-12:
            dx, dy = units[-1]
        point["tower_direction_deg"] = math.degrees(math.atan2(dy, dx)) if units else 0.0


def _rotate_local_xy(point: dict, x_value: float, y_value: float) -> tuple[float, float]:
    theta = math.radians(float(point.get("tower_direction_deg") or 0.0))
    cosine, sine = math.cos(theta), math.sin(theta)
    return cosine * x_value - sine * y_value, sine * x_value + cosine * y_value


def _slot_dict(row: dict) -> dict:
    return {
        "slot_group": _row_text(row, "slot_group"),
        "wire_kind": _row_text(row, "wire_kind"),
        "slot_name": _row_text(row, "slot_name"),
        "x": _row_float(row, "x"),
        "y": _row_float(row, "y"),
        "z": _row_float(row, "z"),
    }


def _wire_cfg(row: dict | None, fallback: dict) -> dict:
    if not row:
        return fallback.copy()
    return {
        "enabled": _row_bool(row, "enabled", fallback.get("enabled", True)),
        "nseg": max(_row_int(row, "nseg", fallback.get("nseg", 31)), 2),
        "t_horizontal_n": _row_float(row, "t_horizontal_n", fallback.get("t_horizontal_n", 24680.0)),
        "w_npm": _row_float(row, "w_npm", fallback.get("w_npm", 14.823)),
        "mat_tag": _row_text(row, "mat_tag", fallback.get("mat_tag", "")),
        "sec_tag": _row_text(row, "sec_tag", fallback.get("sec_tag", "")),
        "elem_type": _row_text(row, "elem_type", fallback.get("elem_type", "T3D2")),
    }


def _insulator_cfg(row: dict | None) -> dict:
    if not row:
        return {"enable": False, "length": 0.0}
    sec_tag = _row_text(row, "sec_tag")
    diameter, area = section_diameter_area(sec_tag, 0.25, 1.0e-4)
    if row.get("wind_diameter_m") not in (None, ""):
        diameter = _row_float(row, "wind_diameter_m", diameter)
    if row.get("section_area_m2") not in (None, ""):
        area = _row_float(row, "section_area_m2", area)
    return {
        "enable": _row_bool(row, "enable", False),
        "length": _row_float(row, "length", 0.0),
        "part_name": _row_text(row, "part_name"),
        "mat_tag": _row_text(row, "mat_tag"),
        "sec_tag": sec_tag,
        "wind_diameter_m": diameter,
        "section_area_m2": area,
    }


def _bc_cfg(row: dict | None) -> dict:
    keys = ("u1", "u2", "u3", "ur1", "ur2", "ur3")
    return {key: _row_bool(row or {}, key, False) for key in keys}


def _absolute_slot(point: dict, slot: dict) -> dict:
    local_x, local_y = _rotate_local_xy(point, slot["x"], slot["y"])
    return {
        "x": point["x"] + local_x,
        "y": point["y"] + local_y,
        "z": point["z"] + slot["z"],
    }


def _wire_points(p0: dict, p1: dict, slot0: dict, slot1: dict, wire: dict, insulator: dict) -> list[dict]:
    nseg = max(int(wire.get("nseg") or 31), 2)
    top0 = _absolute_slot(p0, slot0)
    top1 = _absolute_slot(p1, slot1)
    ax, ay, az = top0["x"], top0["y"], top0["z"]
    bx, by, bz = top1["x"], top1["y"], top1["z"]
    if insulator.get("enable"):
        drop = float(insulator.get("length") or 0.0)
        az -= drop
        bz -= drop
    horizontal = max(math.hypot(bx - ax, by - ay), 1.0)
    tension = max(float(wire.get("t_horizontal_n") or 1.0), 1.0)
    weight = max(float(wire.get("w_npm") or 0.0), 0.0)
    sag = min(weight * horizontal * horizontal / (8.0 * tension), horizontal * 0.08)
    points = []
    for i in range(nseg):
        t = i / (nseg - 1)
        points.append(
            {
                "x": ax + (bx - ax) * t,
                "y": ay + (by - ay) * t,
                "z": az + (bz - az) * t - 4.0 * sag * t * (1.0 - t),
            }
        )
    return points


def _insulator_segments(p0: dict, p1: dict, slot0: dict, slot1: dict, insulator: dict) -> list[dict]:
    if not insulator.get("enable") or float(insulator.get("length") or 0.0) <= 0:
        return []
    drop = float(insulator.get("length") or 0.0)
    segments = []
    if p0.get("kind") != "terminal":
        top0 = _absolute_slot(p0, slot0)
        segments.append({"from": top0, "to": {"x": top0["x"], "y": top0["y"], "z": top0["z"] - drop}, "support_kind": p0.get("kind", "")})
    if p1.get("kind") != "terminal":
        top1 = _absolute_slot(p1, slot1)
        segments.append({"from": top1, "to": {"x": top1["x"], "y": top1["y"], "z": top1["z"] - drop}, "support_kind": p1.get("kind", "")})
    return segments


def _tower_base_markers(point: dict, geometry: dict, constraints: dict) -> list[dict]:
    nodes = geometry.get("nodes") or []
    if not nodes:
        return []
    min_z = min(float(node["z"]) for node in nodes)
    base_nodes = [node for node in nodes if abs(float(node["z"]) - min_z) < 1.0e-6]
    return [
        {
            "target": "tower_base_bc",
            "point_name": point["name"],
            "kind": "tower_base",
            "base": {"x": point["x"], "y": point["y"], "z": point["z"]},
            "local": {
                "x": _rotate_local_xy(point, float(node["x"]), float(node["y"]))[0],
                "y": _rotate_local_xy(point, float(node["x"]), float(node["y"]))[1],
                "z": float(node["z"]),
            },
            "constraints": constraints,
        }
        for node in base_nodes
    ]


def preview_model_geometry(payload: dict) -> dict:
    detail = payload.get("model_detail") or payload.get("modelDetail") or payload
    points = [_point_dict(row) for row in detail.get("chainPointRows", []) if _row_text(row, "point_name")]
    _resolve_point_directions(points)
    raw_slots = detail.get("slotRows", []) or []
    derived_slot_rows = derive_slot_rows(detail.get("chainPointRows", []) or [], raw_slots)
    slots = [_slot_dict(row) for row in derived_slot_rows if _row_text(row, "slot_name")]
    span_rows = detail.get("spanRows") or []
    wire_rows = detail.get("wireDefaultRows") or []
    insulator_rows = detail.get("insulatorRows") or []
    bc_rows = detail.get("bcRows") or []
    single_tower = len(points) == 1 and points[0].get("kind") == "tower"
    if len(points) < 2 and not single_tower:
        raise ValueError("model preview requires one tower or at least two tower-line chain points")

    tower_templates = [_row_text(point, "template_name") for point in points if _row_text(point, "kind") == "tower"]
    point_slot_groups = derive_point_slot_groups(detail.get("chainPointRows", []) or [], tower_templates)
    for point, slot_group in zip(points, point_slot_groups):
        point["slot_group"] = point["slot_group"] or slot_group or slot_group_for_template(point["template_name"])

    from ..utils.run_context import execution_root
    preview_root = execution_root(str(payload.get('_project_id') or '')) or TEMP_MODEL_PREVIEW_ROOT
    preview_root.mkdir(parents=True, exist_ok=True)
    temp_data = {
        "chain_points": points,
        "slots": slots,
        "spans": span_rows,
        "wire_defaults": wire_rows,
        "insulators": insulator_rows,
        "boundary_conditions": bc_rows,
    }
    data_path = preview_root / "tower_line_preview_data.json"
    data_path.write_text(json.dumps(temp_data, ensure_ascii=False, indent=2), encoding="utf-8")

    point_by_name = {point["name"]: point for point in points}
    slots_by_group_kind: dict[tuple[str, str], list[dict]] = {}
    for slot in slots:
        slots_by_group_kind.setdefault((slot["slot_group"], slot["wire_kind"]), []).append(slot)

    fallback_conductor = {"enabled": True, "nseg": 31, "t_horizontal_n": 24680.0, "w_npm": 14.823, "mat_tag": "ACSR_EQ", "sec_tag": "ACSR400_50", "elem_type": "T3D2"}
    fallback_ground = {"enabled": True, "nseg": 31, "t_horizontal_n": 18046.0, "w_npm": 6.165, "mat_tag": "SteelGroundWire", "sec_tag": "GND80", "elem_type": "T3D2"}
    wire_by_kind = {
        "conductor": _wire_cfg(next((row for row in wire_rows if _row_text(row, "wire_kind") == "conductor"), None), fallback_conductor),
        "ground": _wire_cfg(next((row for row in wire_rows if _row_text(row, "wire_kind") == "ground"), None), fallback_ground),
    }
    insulator_by_kind = {
        "conductor": _insulator_cfg(next((row for row in insulator_rows if _row_text(row, "wire_kind") == "conductor"), None)),
        "ground": _insulator_cfg(next((row for row in insulator_rows if _row_text(row, "wire_kind") == "ground"), None)),
    }
    tower_base_bc = _bc_cfg(next((row for row in bc_rows if _row_text(row, "target") == "tower_base_bc"), None))
    towers = []
    boundary_markers = []
    for point in points:
        if point["kind"] != "tower":
            continue
        geometry = _load_tower_geometry_for_template(point["template_name"])
        if not geometry:
            continue
        towers.append(
            {
                "name": point["name"],
                "template_name": point["template_name"],
                "base": {"x": point["x"], "y": point["y"], "z": point["z"]},
                "tower_direction_deg": point["tower_direction_deg"],
                "nodes": geometry["nodes"],
                "elems": geometry["elems"],
            }
        )
        if any(tower_base_bc.values()):
            boundary_markers.extend(_tower_base_markers(point, geometry, tower_base_bc))

    wires = []
    insulators = []
    generated_spans = span_rows
    if not generated_spans:
        generated_spans = [
            {"span_name": f"SPAN_{i + 1:02d}", "from_point": points[i]["name"], "to_point": points[i + 1]["name"]}
            for i in range(len(points) - 1)
        ]

    for idx, span in enumerate(generated_spans):
        p0 = point_by_name.get(_row_text(span, "from_point")) or (points[idx] if idx < len(points) else None)
        p1 = point_by_name.get(_row_text(span, "to_point")) or (points[idx + 1] if idx + 1 < len(points) else None)
        if not p0 or not p1:
            continue
        for kind in ("conductor", "ground"):
            wire = wire_by_kind[kind].copy()
            prefix = "conductor" if kind == "conductor" else "ground"
            if span:
                wire["nseg"] = max(_row_int(span, f"{prefix}_nseg", wire["nseg"]), 2)
                wire["t_horizontal_n"] = _row_float(span, f"{prefix}_t_horizontal_n", wire["t_horizontal_n"])
                wire["w_npm"] = _row_float(span, f"{prefix}_w_npm", wire["w_npm"])
            if not wire.get("enabled"):
                continue
            slots0 = slots_by_group_kind.get((p0["slot_group"], kind), [])
            slots1 = slots_by_group_kind.get((p1["slot_group"], kind), [])
            for slot0, slot1 in zip(slots0, slots1):
                wire_points = _wire_points(p0, p1, slot0, slot1, wire, insulator_by_kind[kind])
                if p0.get("kind") == "terminal":
                    boundary_markers.append(
                        {
                            "target": "wire_free_end_hinge",
                            "point_name": p0["name"],
                            "kind": "wire_hinge",
                            "wire_kind": kind,
                            "slot_name": slot0["slot_name"],
                            "point": wire_points[0],
                            "constraints": {"u1": True, "u2": True, "u3": True, "ur1": False, "ur2": False, "ur3": False},
                        }
                    )
                if p1.get("kind") == "terminal":
                    boundary_markers.append(
                        {
                            "target": "wire_free_end_hinge",
                            "point_name": p1["name"],
                            "kind": "wire_hinge",
                            "wire_kind": kind,
                            "slot_name": slot1["slot_name"],
                            "point": wire_points[-1],
                            "constraints": {"u1": True, "u2": True, "u3": True, "ur1": False, "ur2": False, "ur3": False},
                        }
                    )
                wires.append(
                    {
                        "span_name": _row_text(span, "span_name", f"SPAN_{idx + 1:02d}"),
                        "wire_kind": kind,
                        "slot_name": slot0["slot_name"],
                        "points": wire_points,
                    }
                )
                for segment in _insulator_segments(p0, p1, slot0, slot1, insulator_by_kind[kind]):
                    segment.update(
                        {
                            "span_name": _row_text(span, "span_name", f"SPAN_{idx + 1:02d}"),
                            "wire_kind": kind,
                            "slot_name": slot0["slot_name"],
                            "length": float(insulator_by_kind[kind].get("length") or 0.0),
                        }
                    )
                    insulators.append(segment)

    route_x_values = [float(point["x"]) for point in points]
    route_x_extent = max(route_x_values) - min(route_x_values) if route_x_values else 0.0
    return {
        "source_file": str(data_path.relative_to(ROOT_DIR)),
        "points": points,
        "towers": towers,
        "wires": wires,
        "insulators": insulators,
        "boundary_markers": boundary_markers,
        # Compress only a route that actually extends along global X.  Applying
        # the X compression to a Y-aligned route shrinks its rotated crossarms
        # and obscures the attachment geometry without shortening the spans.
        "display": {"chain_x_compression": 0.12 if route_x_extent > 200.0 else 1.0, "z_stretch": 1.25},
    }


def _preview_svg(name: str, body_rows: list[dict], head_rows: list[dict]) -> str:
    height = 60.0
    try:
        tops = [float(row.get("z_top") or 0) for row in body_rows]
        head_tops = [float(row.get("z_ref") or 0) + float(row.get("root_height") or 0) for row in head_rows]
        height = max(tops + head_tops + [height])
    except (TypeError, ValueError):
        pass
    scale = 260 / max(height, 1)
    base_y = 310
    top_y = base_y - height * scale
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="420" height="340" viewBox="0 0 420 340">
  <rect width="420" height="340" fill="#f8fafc"/>
  <text x="20" y="28" fill="#0f172a" font-family="Arial" font-size="16">{name}</text>
  <line x1="150" y1="{base_y:.1f}" x2="210" y2="{top_y:.1f}" stroke="#0f766e" stroke-width="3"/>
  <line x1="270" y1="{base_y:.1f}" x2="210" y2="{top_y:.1f}" stroke="#0f766e" stroke-width="3"/>
  <line x1="150" y1="{base_y:.1f}" x2="270" y2="{base_y:.1f}" stroke="#334155" stroke-width="2"/>
  <path d="M 180 150 L 80 168 M 240 150 L 340 168 M 190 95 L 90 105 M 230 95 L 330 105" stroke="#475569" stroke-width="2" fill="none"/>
  <path d="M 160 285 L 260 245 L 170 205 L 250 165 L 185 125 L 235 85" stroke="#94a3b8" stroke-width="1.4" fill="none"/>
  <text x="20" y="318" fill="#64748b" font-family="Arial" font-size="12">Preview generated from WebUI table input; save creates a tower type configuration folder.</text>
</svg>"""


def _write_preview_png(path: Path, name: str, body_rows: list[dict], head_rows: list[dict]) -> None:
    try:
        from PIL import Image, ImageDraw
    except Exception:
        return
    width, height = 520, 520
    image = Image.new("RGB", (width, height), "#f8fafc")
    draw = ImageDraw.Draw(image)
    draw.text((24, 24), name, fill="#0f172a")
    draw.line([(190, 470), (260, 70), (330, 470), (190, 470)], fill="#0f766e", width=3)
    draw.line([(205, 400), (315, 340), (215, 280), (305, 220), (235, 160), (285, 100)], fill="#94a3b8", width=2)
    draw.line([(230, 190), (105, 212)], fill="#475569", width=2)
    draw.line([(290, 190), (415, 212)], fill="#475569", width=2)
    draw.line([(238, 125), (120, 135)], fill="#475569", width=2)
    draw.line([(282, 125), (400, 135)], fill="#475569", width=2)
    draw.text((24, 492), "WebUI preview generated from tower input tables.", fill="#64748b")
    image.save(path)


def _num(value, default=0):
    try:
        if value == "" or value is None:
            return default
        return float(value)
    except (TypeError, ValueError):
        return default


def _mat_num(value, default=0) -> str:
    number = _num(value, default)
    return str(int(number)) if float(number).is_integer() else ("%.12g" % number)


def _mat_str(value) -> str:
    return "'" + str(value or "").replace("'", "''") + "'"


def _mat_cell(values: list) -> str:
    return "{" + ",".join(_mat_str(v) for v in values) + "}"


def _mat_array(value) -> str:
    if isinstance(value, (list, tuple)):
        values = value
    else:
        values = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", str(value or ""))
    if not values:
        values = [0]
    return "[" + " ".join(_mat_num(v) for v in values) + "]"


def _sorted_body_rows(rows: list[dict]) -> list[dict]:
    ordered_rows = sorted(rows, key=lambda row: _num(row.get("segment_no"), 0))
    normalized_rows = []
    z_top = 0.0
    for index, row in enumerate(ordered_rows, start=1):
        normalized = dict(row)
        height = _num(normalized.get("height"), 0)
        z_top += height
        normalized["segment_no"] = index
        normalized["z_top"] = round(z_top, 6)
        normalized_rows.append(normalized)
    return normalized_rows


def _legacy_width_zones_from_rows(rows: list[dict]) -> list[list]:
    controls = []
    for row in _sorted_body_rows(rows):
        value = row.get("width_control")
        width = _num(value, -1)
        if value not in ("", None) and width > 0:
            controls.append([int(_num(row.get("segment_no"), 0)), width])
    count = len(rows)
    if not controls:
        return [[1, count, 1.0, 1.0]] if count else []
    if len(controls) == 1:
        return [[1, count, controls[0][1], controls[0][1]]]
    zones = []
    for index, (current, nxt) in enumerate(zip(controls, controls[1:])):
        end = count if index == len(controls) - 2 else max(current[0], nxt[0] - 1)
        zones.append([current[0], end, current[1], nxt[1]])
    return zones


def _normalized_width_zone_rows(data: dict, body_rows: list[dict]) -> list[dict]:
    raw_rows = data.get("width_zone_rows")
    if raw_rows is None:
        raw_rows = [
            {
                "start_segment": zone[0], "end_segment": zone[1],
                "bottom_width": zone[2], "top_width": zone[3],
            }
            for zone in _legacy_width_zones_from_rows(body_rows)
        ]
    rows = sorted((dict(row) for row in (raw_rows or []) if isinstance(row, dict)), key=lambda row: _num(row.get("start_segment"), 0))
    count = len(body_rows)
    if count and not rows:
        raise ValueError("tower width zones must cover all body segments")
    expected_start = 1
    normalized: list[dict] = []
    previous_top: float | None = None
    for index, row in enumerate(rows, start=1):
        start_value = _num(row.get("start_segment"), 0)
        end_value = _num(row.get("end_segment"), 0)
        if not float(start_value).is_integer() or not float(end_value).is_integer():
            raise ValueError(f"tower width zone {index} segment indexes must be integers")
        start = int(start_value)
        end = int(end_value)
        bottom = _num(row.get("bottom_width"), 0)
        top = _num(row.get("top_width"), 0)
        if start != expected_start or end < start or end > count:
            raise ValueError(f"tower width zone {index} must start at segment {expected_start} and end within 1..{count}")
        if bottom <= 0 or top <= 0:
            raise ValueError(f"tower width zone {index} widths must be positive")
        if previous_top is not None and abs(previous_top - bottom) > 1.0e-6:
            raise ValueError(f"tower width zones {index - 1} and {index} have discontinuous connection widths")
        normalized.append({
            "zone_no": index, "start_segment": start, "end_segment": end,
            "bottom_width": bottom, "top_width": top,
        })
        previous_top = top
        expected_start = end + 1
    if count and expected_start != count + 1:
        raise ValueError(f"tower width zones do not cover segments {expected_start}..{count}")
    return normalized


def _normalized_width_profile_rows(data: dict, body_rows: list[dict]) -> list[dict]:
    raw_rows = data.get("width_profile_rows")
    if raw_rows is None:
        legacy_zones = _normalized_width_zone_rows(data, body_rows)
        raw_rows = _width_profile_from_zones(
            [
                [row["start_segment"], row["end_segment"], row["bottom_width"], row["top_width"]]
                for row in legacy_zones
            ],
            [_num(row.get("height"), 0) for row in body_rows],
        )
    rows = [dict(row) for row in (raw_rows or []) if isinstance(row, dict)]
    if len(rows) < 2:
        raise ValueError("tower width profile requires at least two elevation-width control points")
    normalized: list[dict] = []
    previous_z: float | None = None
    for index, row in enumerate(rows, start=1):
        z_level = _num(row.get("z_level"), -1)
        width = _num(row.get("width"), 0)
        if index == 1 and abs(z_level) > 1.0e-6:
            raise ValueError("tower width profile must start at elevation 0")
        if previous_z is not None and z_level <= previous_z + 1.0e-9:
            raise ValueError(f"tower width profile elevation {index} must be greater than the preceding elevation")
        if width <= 0:
            raise ValueError(f"tower width profile control point {index} width must be positive")
        normalized.append({"control_no": index, "z_level": round(z_level, 6), "width": width})
        previous_z = z_level

    z_boundaries = [0.0]
    for row in body_rows:
        z_boundaries.append(z_boundaries[-1] + _num(row.get("height"), 0))
    body_height = z_boundaries[-1]
    if abs(normalized[-1]["z_level"] - body_height) > 1.0e-6:
        raise ValueError(f"tower width profile top elevation must equal tower body height {round(body_height, 6)}")
    for point in normalized[1:-1]:
        if not any(abs(point["z_level"] - boundary) <= 1.0e-6 for boundary in z_boundaries[1:-1]):
            raise ValueError(
                f"tower width profile elevation {point['z_level']} must coincide with a tower body segment boundary"
            )
    return normalized


def _width_zones_from_profile(profile_rows: list[dict], body_rows: list[dict]) -> list[dict]:
    z_boundaries = [0.0]
    for row in body_rows:
        z_boundaries.append(z_boundaries[-1] + _num(row.get("height"), 0))

    def boundary_index(z_level: float) -> int:
        for index, boundary in enumerate(z_boundaries):
            if abs(boundary - z_level) <= 1.0e-6:
                return index
        raise ValueError(f"tower width profile elevation {z_level} is not a body segment boundary")

    zones: list[dict] = []
    for index, (lower, upper) in enumerate(zip(profile_rows, profile_rows[1:]), start=1):
        start_boundary = boundary_index(_num(lower.get("z_level"), 0))
        end_boundary = boundary_index(_num(upper.get("z_level"), 0))
        if end_boundary <= start_boundary:
            raise ValueError(f"tower width profile interval {index} has no body segment")
        zones.append({
            "zone_no": index,
            "start_segment": start_boundary + 1,
            "end_segment": end_boundary,
            "bottom_width": _num(lower.get("width"), 0),
            "top_width": _num(upper.get("width"), 0),
        })
    return zones


def _normalized_diaphragm_rows(data: dict, body_rows: list[dict]) -> list[dict]:
    raw_rows = data.get("diaphragm_rows")
    if raw_rows is None:
        raw_rows = []
        for row in body_rows:
            if row.get("diaphragm_type") in ("", None):
                continue
            raw_rows.append({
                "segment_top_index": row.get("segment_no"),
                "diaphragm_type": row.get("diaphragm_type"),
                "diag_mat": row.get("diaphragm_diag_mat"),
                "diag_sec": row.get("diaphragm_diag_sec"),
                "sec_mat": row.get("diaphragm_sec_mat"),
                "sec_sec": row.get("diaphragm_sec_sec"),
            })
    rows = sorted((dict(row) for row in (raw_rows or []) if isinstance(row, dict)), key=lambda row: _num(row.get("segment_top_index"), 0))
    normalized: list[dict] = []
    used_segments: set[int] = set()
    for index, row in enumerate(rows, start=1):
        segment_value = _num(row.get("segment_top_index"), 0)
        type_value = _num(row.get("diaphragm_type"), 0)
        if not float(segment_value).is_integer() or not float(type_value).is_integer():
            raise ValueError(f"diaphragm {index} segment index and type must be integers")
        segment = int(segment_value)
        dia_type = int(type_value)
        if segment < 1 or segment > len(body_rows):
            raise ValueError(f"diaphragm {index} segment_top_index must be within 1..{len(body_rows)}")
        if segment in used_segments:
            raise ValueError(f"duplicate diaphragm at body segment top {segment}")
        if dia_type < 1:
            raise ValueError(f"diaphragm {index} type must be a positive integer")
        used_segments.add(segment)
        normalized.append({
            "diaphragm_no": index,
            "segment_top_index": segment,
            "diaphragm_type": dia_type,
            "diag_mat": str(row.get("diag_mat") or row.get("diaphragm_diag_mat") or ""),
            "diag_sec": str(row.get("diag_sec") or row.get("diaphragm_diag_sec") or ""),
            "sec_mat": str(row.get("sec_mat") or row.get("diaphragm_sec_mat") or ""),
            "sec_sec": str(row.get("sec_sec") or row.get("diaphragm_sec_sec") or ""),
        })
    return normalized


def _array_numbers(value) -> list[float]:
    if isinstance(value, (list, tuple)):
        values = value
    else:
        values = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", str(value or ""))
    return [_num(item) for item in values]


def _validate_head_rows(head_rows: list[dict], bracing_rows: list[dict], body_height: float) -> None:
    by_no: dict[int, dict] = {}
    elevation_tolerance = max(1.0e-6, abs(body_height) * 1.0e-9)
    for index, row in enumerate(head_rows, start=1):
        head_no = int(_num(row.get("head_no"), index))
        if head_no in by_no:
            raise ValueError(f"duplicate tower head number: {head_no}")
        by_no[head_no] = row
        head_type = int(_num(row.get("head_type"), 0))
        z_ref = _num(row.get("z_ref"), -1)
        root_height = _num(row.get("root_height"), 0)
        if head_type not in {1, 2}:
            raise ValueError(f"tower head {head_no} type must be 1 or 2")
        if root_height <= 0:
            raise ValueError(f"tower head {head_no} root_height must be positive")
        if head_type == 1 and not (-elevation_tolerance <= z_ref < body_height - elevation_tolerance):
            raise ValueError(f"tower head {head_no} conductor crossarm z_ref must be within [0, {body_height})")
        if head_type == 2 and not (elevation_tolerance < z_ref <= body_height + elevation_tolerance):
            raise ValueError(f"tower head {head_no} ground-wire support z_ref must be within (0, {body_height}]")
        arrays = [
            _array_numbers(row.get("reach_segments")), _array_numbers(row.get("tip_widths")),
            _array_numbers(row.get("tip_heights")), _array_numbers(row.get("nseg_per_reach")),
        ]
        if not arrays[0] or any(len(values) != len(arrays[0]) for values in arrays):
            raise ValueError(f"tower head {head_no} reach_segments, tip_widths, tip_heights and nseg_per_reach must have equal non-zero lengths")
        if any(value < 1 or not float(value).is_integer() for value in arrays[3]):
            raise ValueError(f"tower head {head_no} nseg_per_reach values must be positive integers")
    for index, row in enumerate(bracing_rows, start=1):
        head_no = int(_num(row.get("head_no"), index))
        if head_no not in by_no:
            raise ValueError(f"tower head bracing row {head_no} has no matching head")
        panel_count = int(sum(_array_numbers(by_no[head_no].get("nseg_per_reach"))))
        for prefix in ("side", "top", "bot"):
            types = _array_numbers(row.get(f"{prefix}_type"))
            spans = _array_numbers(row.get(f"{prefix}_span"))
            if any(value < 1 or not float(value).is_integer() for value in spans) or len(types) != len(spans) or int(sum(spans)) != panel_count:
                raise ValueError(f"tower head {head_no} {prefix} type/span must match total panel count {panel_count}")


def _normalized_tower_input(data: dict) -> dict:
    body_rows = _sorted_body_rows(data.get("body_rows") or [])
    if not body_rows:
        raise ValueError("at least one tower body segment is required")
    for index, row in enumerate(body_rows, start=1):
        if _num(row.get("height"), 0) <= 0:
            raise ValueError(f"tower body segment {index} height must be positive")
    width_profile_rows = _normalized_width_profile_rows(data, body_rows)
    width_zone_rows = _width_zones_from_profile(width_profile_rows, body_rows)
    diaphragm_rows = _normalized_diaphragm_rows(data, body_rows)
    head_rows = sorted((dict(row) for row in (data.get("head_rows") or []) if isinstance(row, dict)), key=lambda row: _num(row.get("head_no"), 0))
    bracing_rows = sorted((dict(row) for row in (data.get("bracing_rows") or []) if isinstance(row, dict)), key=lambda row: _num(row.get("head_no"), 0))
    body_height = sum(_num(row.get("height"), 0) for row in body_rows)
    _validate_head_rows(head_rows, bracing_rows, body_height)
    return {
        "body_rows": body_rows,
        "width_profile_rows": width_profile_rows,
        "width_zone_rows": width_zone_rows,
        "diaphragm_rows": diaphragm_rows,
        "head_rows": head_rows,
        "bracing_rows": bracing_rows,
    }


def _tower_function_name(name: str) -> str:
    return "make_webui_tower_type_" + re.sub(r"[^0-9A-Za-z_]+", "_", _safe_name(name))


def _build_tower_function(name: str, data: dict, function_name: str | None = None) -> str:
    safe = _safe_name(name)
    fn = function_name or _tower_function_name(safe)
    normalized = _normalized_tower_input(data)
    body_rows = normalized["body_rows"]
    head_rows = normalized["head_rows"]
    bracing_rows = normalized["bracing_rows"]
    zones = normalized["width_zone_rows"]
    dia_rows = normalized["diaphragm_rows"]

    lines = [
        f"function t = {fn}(name)",
        "% WebUI auto-generated tower type. Edit through TLS Platform WebUI.",
        "t = empty_tower_type();",
        "t.name = name;",
        f"t.description = 'WebUI generated tower type: {safe}';",
        "",
        "t.body.heights = [" + " ".join(_mat_num(row.get("height")) for row in body_rows) + "];",
        "t.body.types = [" + " ".join(_mat_num(row.get("body_type")) for row in body_rows) + "];",
        "t.body.width_zones = [ ...",
    ]
    for zone in zones:
        lines.append(
            "    " + ", ".join(_mat_num(zone[key]) for key in ("start_segment", "end_segment", "bottom_width", "top_width")) + "; ..."
        )
    lines.append("];")
    lines.extend(
        [
            "t.body.main_mat = " + _mat_cell([row.get("main_mat") for row in body_rows]) + ";",
            "t.body.main_sec = " + _mat_cell([row.get("main_sec") for row in body_rows]) + ";",
            "t.body.diag_mat = " + _mat_cell([row.get("diag_mat") for row in body_rows]) + ";",
            "t.body.diag_sec = " + _mat_cell([row.get("diag_sec") for row in body_rows]) + ";",
            "t.body.sec_mat = " + _mat_cell([row.get("sec_mat") for row in body_rows]) + ";",
            "t.body.sec_sec = " + _mat_cell([row.get("sec_sec") for row in body_rows]) + ";",
            "",
            "t.diaphragm.segment_top_index = [" + " ".join(_mat_num(row.get("segment_top_index")) for row in dia_rows) + "];",
            "t.diaphragm.types = [" + " ".join(_mat_num(row.get("diaphragm_type")) for row in dia_rows) + "];",
            "t.diaphragm.diag_mat = " + _mat_cell([row.get("diag_mat") for row in dia_rows]) + ";",
            "t.diaphragm.diag_sec = " + _mat_cell([row.get("diag_sec") for row in dia_rows]) + ";",
            "t.diaphragm.sec_mat = " + _mat_cell([row.get("sec_mat") for row in dia_rows]) + ";",
            "t.diaphragm.sec_sec = " + _mat_cell([row.get("sec_sec") for row in dia_rows]) + ";",
        ]
    )
    if head_rows:
        lines.append("t.heads = [ ...")
        for row in head_rows:
            lines.append(
                "    tower_head(%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s), ..."
                % (
                    _mat_num(row.get("head_type")),
                    _mat_num(row.get("z_ref")),
                    _mat_num(row.get("root_height")),
                    _mat_array(row.get("reach_segments")),
                    _mat_array(row.get("tip_widths")),
                    _mat_array(row.get("tip_heights")),
                    _mat_array(row.get("nseg_per_reach")),
                    _mat_str(row.get("main_mat")),
                    _mat_str(row.get("aux_mat")),
                    _mat_str(row.get("main_sec")),
                    _mat_str(row.get("aux_sec")),
                )
            )
        lines.append("];")
    else:
        lines.append("t.heads = struct([]);")
    lines.append("")
    for idx, row in enumerate(bracing_rows, start=1):
        head_no = int(_num(row.get("head_no"), idx))
        lines.append(f"t.heads({head_no}).side_type = {_mat_array(row.get('side_type'))};")
        lines.append(f"t.heads({head_no}).side_span = {_mat_array(row.get('side_span'))};")
        lines.append(f"t.heads({head_no}).top_type = {_mat_array(row.get('top_type'))};")
        lines.append(f"t.heads({head_no}).top_span = {_mat_array(row.get('top_span'))};")
        lines.append(f"t.heads({head_no}).bot_type = {_mat_array(row.get('bot_type'))};")
        lines.append(f"t.heads({head_no}).bot_span = {_mat_array(row.get('bot_span'))};")
    lines.extend(
        [
            "",
            "t.roles = struct('body_main','塔身主材','body_diag','塔身斜材','body_sec','塔身辅材', ...",
            "    'dia_diag','横隔斜材','dia_sec','横隔辅材','head_main','塔头主材','head_diag','塔头斜材','head_sec','塔头辅材');",
            "t.merge_tol = 1.0e-6;",
            "t.zero_length_tol = 1.0e-9;",
            "t.do_plot = true;",
            "t.save_matlab_fig = true;",
            "t.plot_visible = false;",
            "t.plot_keep_open = false;",
            "t.copy_to_default_static = false;",
            "end",
        ]
    )
    return "\n".join(lines) + "\n"


def _shared_tower_helpers() -> str:
    text = TOWER_CONFIG_EXAMPLE.read_text(encoding="utf-8", errors="replace")
    match = re.search(r"\nfunction t = empty_tower_type\(\).*", text, re.S)
    if not match:
        raise RuntimeError("tower_type_config_example.m missing empty_tower_type helper")
    return match.group(0).strip() + "\n"


def _write_temp_config(config_path: Path, output_root: Path, name: str, data: dict) -> None:
    fn = _tower_function_name(name)
    content = f"""function cfg = tower_type_config_temp()
rootDir = { _mat_str(str(ROOT_DIR)) };
helperDir = fullfile(rootDir, 'tower_type_builder');
if exist(helperDir, 'dir') == 7
    addpath(helperDir);
end
cfg = struct();
cfg.output_root = { _mat_str(str(output_root)) };
[cfg.materials, cfg.sections] = build_tower_material_section_library();
cfg.tower_types = repmat(empty_tower_type(), 1, 1);
cfg.tower_types(1) = {fn}({ _mat_str(_safe_name(name)) });
end

{_build_tower_function(name, data, fn)}

{_shared_tower_helpers()}"""
    config_path.write_text(content, encoding="utf-8")


def _run_matlab_generate(config_path: Path) -> None:
    raise RuntimeError("Unsupported in portable mode: use the bundled Python tower builder")


def preview_generated_tower(data: dict) -> dict:
    name = _safe_name(str(data.get("name") or "web_tower_type"))
    if TEMP_TOWER_ROOT.exists():
        shutil.rmtree(TEMP_TOWER_ROOT)
    TEMP_TOWER_ROOT.mkdir(parents=True, exist_ok=True)
    target = TEMP_TOWER_ROOT / "tower_types" / name
    build_tower_type(data, target, _tower_library_dir(), get_library())
    geometry = _read_geometry_from_dir(target, name)
    geometry["temporary"] = True
    geometry["node_count"] = len(geometry["nodes"])
    geometry["elem_count"] = len(geometry["elems"])
    return geometry


def _replace_webui_block(text: str, block: str) -> str:
    pattern = re.compile(rf"{re.escape(WEBUI_CFG_BEGIN)}.*?{re.escape(WEBUI_CFG_END)}", re.S)
    replacement = f"{WEBUI_CFG_BEGIN}\n{block.rstrip()}\n{WEBUI_CFG_END}"
    if pattern.search(text):
        return pattern.sub(replacement, text)
    marker = "if nargout == 0"
    idx = text.find(marker)
    if idx < 0:
        return text.rstrip() + "\n\n" + replacement + "\n"
    return text[:idx].rstrip() + "\n" + replacement + "\n" + text[idx:]


def _upsert_generated_function(text: str, function_name: str, function_text: str) -> str:
    pattern = re.compile(rf"\nfunction t = {re.escape(function_name)}\(name\).*?(?=\nfunction\s+|\Z)", re.S)
    if pattern.search(text):
        return pattern.sub("\n" + function_text.rstrip() + "\n", text)
    insert = text.find("\nfunction t = empty_tower_type()")
    if insert < 0:
        return text.rstrip() + "\n\n" + function_text
    return text[:insert].rstrip() + "\n\n" + function_text.rstrip() + "\n" + text[insert:]


def _remove_generated_function(text: str, function_name: str) -> str:
    pattern = re.compile(rf"\nfunction t = {re.escape(function_name)}\(name\).*?(?=\nfunction\s+|\Z)", re.S)
    return pattern.sub("\n", text)


def _registered_webui_names(text: str) -> list[str]:
    match = re.search(rf"{re.escape(WEBUI_CFG_BEGIN)}(.*?){re.escape(WEBUI_CFG_END)}", text, re.S)
    if not match:
        return []
    return re.findall(r"make_webui_tower_type_[A-Za-z0-9_]+\('([^']+)'\)", match.group(1))


def save_generated_tower(data: dict) -> dict:
    name = _safe_name(str(data.get("name") or "web_tower_type"))
    normalized_input = _normalized_tower_input(data)
    target = TOWER_TYPES_DIR / name
    stats = build_tower_type(data, target, _tower_library_dir(), get_library())
    saved_config = {
        "schema_version": 3,
        "name": name,
        "body_rows": normalized_input["body_rows"],
        "width_profile_rows": normalized_input["width_profile_rows"],
        "width_zone_rows": normalized_input["width_zone_rows"],
        "diaphragm_rows": normalized_input["diaphragm_rows"],
        "head_rows": normalized_input["head_rows"],
        "bracing_rows": normalized_input["bracing_rows"],
    }
    (target / "web_tower_config.json").write_text(
        json.dumps(saved_config, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    _write_preview_png(target / "tower_preview.png", name, saved_config["body_rows"], saved_config["head_rows"])
    _upsert_tower_manifest(name, stats)
    return {
        "name": name,
        "static_dir": f"batch_build/tower_types/{name}",
        "preview": f"/batch_build/tower_types/{name}/tower_preview.png" if (target / "tower_preview.png").is_file() else "",
        "matlab_fig": "",
    }


def _upsert_tower_manifest(name: str, stats: dict) -> None:
    TOWER_TYPES_DIR.mkdir(parents=True, exist_ok=True)
    manifest = TOWER_TYPES_DIR / "tower_type_manifest.csv"
    fields = ["TowerType", "Description", "StaticDir", "NodeCount", "ElemCount", "Height"]
    rows = []
    if manifest.is_file():
        with manifest.open("r", encoding="utf-8-sig", errors="replace", newline="") as stream:
            reader = csv.DictReader(stream)
            rows = [dict(row) for row in reader]
            if reader.fieldnames:
                fields = list(reader.fieldnames)
    rows = [row for row in rows if _safe_name(row.get("TowerType", "")) != name]
    item = {field: "" for field in fields}
    item.update({
        "TowerType": name,
        "Description": "Portable WebUI generated tower type",
        "StaticDir": f"batch_build/tower_types/{name}",
        "NodeCount": stats["node_count"],
        "ElemCount": stats["elem_count"],
        "Height": "%.12g" % stats["height"],
    })
    rows.append(item)
    with manifest.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(rows)


def delete_tower_type(name: str) -> dict:
    safe = _safe_name(name)
    target = (TOWER_TYPES_DIR / safe).resolve()
    if TOWER_TYPES_DIR.resolve() not in target.parents:
        raise ValueError("invalid tower type path")
    if not target.is_dir():
        raise FileNotFoundError("tower type not found: %s" % name)
    shutil.rmtree(target)

    manifest = TOWER_TYPES_DIR / "tower_type_manifest.csv"
    if manifest.is_file():
        with manifest.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
            rows = list(csv.DictReader(f))
            fieldnames = f.fieldnames or []
        rows = [row for row in rows if _safe_name(row.get("TowerType", "")) != safe]
        if fieldnames:
            with manifest.open("w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=fieldnames)
                writer.writeheader()
                writer.writerows(rows)

    return {"deleted": safe, **list_tower_types()}
