from __future__ import annotations

import csv
import json
import re
from pathlib import Path

from .library_service import get_library
from .project_service import safe_name
from ..utils.paths import CASE_TEMPLATE, RESOURCE_DIR, ROOT_DIR


def matlab_string(text: str) -> str:
    return "'" + str(text).replace("'", "''").replace("\\", "/") + "'"


def matlab_matrix(rows: list[list[float]]) -> str:
    return "[ ...\n" + "; ...\n".join("    " + ", ".join("%.12g" % float(v) for v in row) for row in rows) + "]"


def matlab_row(values: list[float]) -> str:
    if not values:
        return "[]"
    return "[" + " ".join("%.12g" % float(v) for v in values) + "]"


def matlab_bool(value) -> str:
    if isinstance(value, str):
        value = value.strip().lower() not in ("", "0", "false", "no", "off")
    return "true" if bool(value) else "false"


def matlab_cellstr(values: list[str]) -> str:
    return "{" + ", ".join(matlab_string(str(v)) for v in values) + "}"


def parse_rows(value, expected_cols: int, label: str) -> list[list[float]]:
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, list) or not value:
        raise ValueError("%s must not be empty" % label)
    out = []
    for row in value:
        if not isinstance(row, list) or len(row) != expected_cols:
            raise ValueError("%s rows must have %d columns" % (label, expected_cols))
        out.append([float(v) for v in row])
    return out


def parse_detail_table(payload: dict, key: str) -> list[dict]:
    detail = payload.get("model_detail") or payload.get("modelDetail") or {}
    value = detail.get(key, [])
    if isinstance(value, str):
        value = json.loads(value)
    if not isinstance(value, list):
        raise ValueError("%s must be a list" % key)
    return [row for row in value if isinstance(row, dict)]


def row_number(row: dict, key: str, default=0.0) -> float:
    value = row.get(key, default)
    if value in (None, ""):
        value = default
    return float(value)


def row_text(row: dict, key: str, default="") -> str:
    value = row.get(key, default)
    if value is None:
        return default
    return str(value)


def float_or_default(value, default: float) -> float:
    if value in (None, ""):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def section_by_name(sec_tag: str) -> dict | None:
    tag = str(sec_tag or "").strip()
    if not tag:
        return None
    for row in get_library().get("sections", []):
        if str(row.get("name", "")).strip() == tag:
            return row
    return None


def section_diameter_area(sec_tag: str, fallback_diameter: float, fallback_area: float) -> tuple[float, float]:
    row = section_by_name(sec_tag)
    if not row:
        return fallback_diameter, fallback_area
    diameter = float_or_default(row.get("d"), fallback_diameter)
    if diameter <= 0:
        diameter = float_or_default(row.get("b"), fallback_diameter)
    area = float_or_default(row.get("area"), fallback_area)
    return diameter, area


def parse_number_list(value) -> list[float]:
    if value in (None, ""):
        return []
    if isinstance(value, list):
        values = value
    else:
        values = re.split(r"[\s,;，；]+", str(value).strip())
    out = []
    for item in values:
        if item in (None, ""):
            continue
        out.append(float(item))
    return out


def clean_template_name(value: str) -> str:
    text = re.sub(r"[^0-9A-Za-z_]+", "_", str(value).strip())
    if not text:
        text = "tower"
    if text[0].isdigit():
        text = "T_" + text
    return text


def tower_type_dir(template_name: str) -> Path:
    from ..utils.run_context import frozen_path
    text = row_text({"v": template_name}, "v").strip()
    if not text:
        return frozen_path(ROOT_DIR / "batch_build" / "tower_types")
    path = Path(text)
    if path.is_absolute():
        return frozen_path(path)
    if "/" in text or "\\" in text:
        root_path = (ROOT_DIR / path).resolve()
        resource_path = (RESOURCE_DIR / path).resolve()
        return frozen_path(root_path if root_path.is_dir() or not resource_path.is_dir() else resource_path)
    root_path = (ROOT_DIR / "batch_build" / "tower_types" / text).resolve()
    resource_path = (RESOURCE_DIR / "batch_build" / "tower_types" / text).resolve()
    return frozen_path(root_path if root_path.is_dir() or not resource_path.is_dir() else resource_path)


def read_tower_nodes(template_name: str) -> list[dict]:
    path = tower_type_dir(template_name) / "tower_parametric_nodes.csv"
    if not path.is_file():
        return []
    rows = []
    with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            try:
                rows.append(
                    {
                        "id": int(float(row.get("NodeID") or row.get("node_id") or row.get("id"))),
                        "x": float(row.get("X") or row.get("x")),
                        "y": float(row.get("Y") or row.get("y")),
                        "z": float(row.get("Z") or row.get("z")),
                    }
                )
            except (TypeError, ValueError):
                continue
    return rows


def read_tower_elems(template_name: str) -> list[dict]:
    path = tower_type_dir(template_name) / "tower_parametric_elems.csv"
    if not path.is_file():
        return []
    rows = []
    with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as f:
        for row in csv.DictReader(f):
            try:
                rows.append(
                    {
                        "ni": int(float(row.get("Ni") or row.get("NodeI") or row.get("i"))),
                        "nj": int(float(row.get("Nj") or row.get("NodeJ") or row.get("j"))),
                        "part": str(row.get("PartName") or row.get("part") or ""),
                    }
                )
            except (TypeError, ValueError):
                continue
    return rows


def infer_base_points_local(template_name: str) -> list[list[float]]:
    nodes = read_tower_nodes(template_name)
    if not nodes:
        return []
    zmin = min(node["z"] for node in nodes)
    base_nodes = [node for node in nodes if abs(node["z"] - zmin) <= 1.0e-6]
    if len(base_nodes) <= 4:
        return [[node["x"], node["y"], node["z"]] for node in sorted(base_nodes, key=lambda n: (n["x"], n["y"]))]
    min_x = min(node["x"] for node in base_nodes)
    max_x = max(node["x"] for node in base_nodes)
    min_y = min(node["y"] for node in base_nodes)
    max_y = max(node["y"] for node in base_nodes)
    targets = [(max_x, -abs(min_y)), (-abs(min_x), max_y), (max_x, max_y), (-abs(min_x), -abs(min_y))]
    picked = []
    used = set()
    for tx, ty in targets:
        candidates = [node for node in base_nodes if node["id"] not in used] or base_nodes
        node = min(candidates, key=lambda n: (n["x"] - tx) ** 2 + (n["y"] - ty) ** 2)
        used.add(node["id"])
        picked.append([node["x"], node["y"], node["z"]])
    return picked


def infer_attachment_slots(template_name: str, slot_group: str) -> list[dict]:
    nodes = {node["id"]: node for node in read_tower_nodes(template_name)}
    elems = read_tower_elems(template_name)
    if not nodes or not elems:
        return []
    head_groups: dict[int, set[int]] = {}
    for elem in elems:
        match = re.match(r"head(\d+)_(front|back)", elem["part"], flags=re.I)
        if not match:
            continue
        head_no = int(match.group(1))
        head_groups.setdefault(head_no, set()).update([elem["ni"], elem["nj"]])
    head_slots = []
    for head_no, node_ids in sorted(head_groups.items()):
        group_nodes = [nodes[node_id] for node_id in node_ids if node_id in nodes]
        if not group_nodes:
            continue
        for sign in (-1, 1):
            side_nodes = [node for node in group_nodes if node["y"] * sign > 0]
            if not side_nodes:
                continue
            y_abs = max(abs(node["y"]) for node in side_nodes)
            outer = [node for node in side_nodes if abs(abs(node["y"]) - y_abs) <= max(1.0e-6, y_abs * 1.0e-4)]
            z = sum(node["z"] for node in outer) / len(outer)
            x = sum(node["x"] for node in outer) / len(outer)
            y = sign * y_abs
            head_slots.append({"head_no": head_no, "x": x, "y": y, "z": z})
    if not head_slots:
        return []
    levels = sorted({round(slot["z"], 6) for slot in head_slots}, reverse=True)
    rows = []
    conductor_index = 1
    ground_index = 1
    for z_level in levels:
        pair = sorted([slot for slot in head_slots if round(slot["z"], 6) == z_level], key=lambda s: s["y"])
        is_ground = z_level == levels[0] and len(levels) > 1
        for slot in pair:
            if is_ground:
                rows.append({"slot_group": slot_group, "wire_kind": "ground", "slot_name": "GND_%02d" % ground_index, "x": slot["x"], "y": slot["y"], "z": slot["z"]})
                ground_index += 1
            else:
                rows.append({"slot_group": slot_group, "wire_kind": "conductor", "slot_name": "COND_%02d" % conductor_index, "x": slot["x"], "y": slot["y"], "z": slot["z"]})
                conductor_index += 1
    return rows


def default_tower_part_name(template_name: str) -> str:
    return "P_" + clean_template_name(template_name).upper()


def derive_template_rows(point_rows: list[dict], existing_rows: list[dict]) -> list[dict]:
    if existing_rows:
        return existing_rows
    rows = []
    seen = set()
    for point in point_rows:
        if row_text(point, "kind").lower() != "tower":
            continue
        name = row_text(point, "template_name").strip()
        if not name or name in seen:
            continue
        seen.add(name)
        base_points = infer_base_points_local(name)
        if not base_points:
            continue
        for xyz in base_points:
            rows.append({"template_name": name, "tower_part_name": default_tower_part_name(name), "base_x": xyz[0], "base_y": xyz[1], "base_z": xyz[2]})
    return rows


def slot_group_for_template(template_name: str) -> str:
    return clean_template_name(template_name or "auto") + "_auto_slots"


def derive_slot_rows(point_rows: list[dict], existing_rows: list[dict]) -> list[dict]:
    inferred_by_group: dict[str, list[dict]] = {}
    for point in point_rows:
        if row_text(point, "kind").lower() != "tower":
            continue
        template_name = row_text(point, "template_name").strip()
        if not template_name:
            continue
        slot_group = row_text(point, "slot_group").strip() or slot_group_for_template(template_name)
        if slot_group not in inferred_by_group:
            inferred_by_group[slot_group] = infer_attachment_slots(template_name, slot_group)
    if not existing_rows:
        return [row for rows in inferred_by_group.values() for row in rows]

    # Geometry is authoritative.  Existing rows keep their names/order, but their
    # coordinates are refreshed from the final tower mesh so a stale slot table
    # cannot detach wires or insulators after a tower-direction change.
    inferred_by_kind = {
        group: {
            kind: [row for row in rows if row_text(row, "wire_kind").lower() == kind]
            for kind in ("conductor", "ground")
        }
        for group, rows in inferred_by_group.items()
    }
    counters: dict[tuple[str, str], int] = {}
    refreshed = []
    for source in existing_rows:
        row = dict(source)
        group = row_text(row, "slot_group").strip()
        kind = row_text(row, "wire_kind").lower()
        key = (group, kind)
        index = counters.get(key, 0)
        counters[key] = index + 1
        candidates = inferred_by_kind.get(group, {}).get(kind, [])
        if index < len(candidates):
            inferred = candidates[index]
            row.update({axis: inferred[axis] for axis in ("x", "y", "z")})
        refreshed.append(row)
    return refreshed


def derive_point_slot_groups(point_rows: list[dict], tower_template_names: list[str]) -> list[str]:
    tower_groups = [slot_group_for_template(name) for name in tower_template_names if name]
    groups = []
    tower_index = 0
    for idx, point in enumerate(point_rows):
        kind = row_text(point, "kind").lower()
        explicit = row_text(point, "slot_group").strip()
        if explicit:
            groups.append(explicit)
        elif kind == "tower":
            group = tower_groups[min(tower_index, len(tower_groups) - 1)] if tower_groups else "auto_slots"
            groups.append(group)
            tower_index += 1
        elif idx == 0 and tower_groups:
            groups.append(tower_groups[0])
        elif tower_groups:
            groups.append(tower_groups[-1])
        else:
            groups.append("auto_slots")
    return groups


def replace_assignment(text: str, name: str, value: str) -> str:
    match = re.search(r"(?m)^%s\s*=" % re.escape(name), text)
    if not match:
        raise RuntimeError("Cannot replace template variable: %s" % name)
    idx = match.end()
    depth = 0
    in_string = False
    while idx < len(text):
        char = text[idx]
        next_char = text[idx + 1] if idx + 1 < len(text) else ""
        if in_string:
            if char == "'" and next_char == "'":
                idx += 2
                continue
            if char == "'":
                in_string = False
        else:
            if char == "'":
                in_string = True
            elif char in "([{":
                depth += 1
            elif char in ")]}":
                depth = max(0, depth - 1)
            elif char == ";" and depth == 0:
                return text[:match.start()] + "%s = %s;" % (name, value) + text[idx + 1:]
        idx += 1
    raise RuntimeError("Cannot find end of template assignment: %s" % name)


def parse_tower_wind_level_rows(rows: list[dict]) -> tuple[list[float], dict[str, list[float]], dict[str, list[float]]]:
    all_levels: list[float] = []
    template_levels: dict[str, list[float]] = {}
    tower_levels: dict[str, list[float]] = {}
    for row in rows:
        levels = parse_number_list(row.get("levels", ""))
        if not levels:
            continue
        scope = row_text(row, "scope", "all").lower()
        target = row_text(row, "target", "").strip()
        if scope == "all":
            all_levels = levels
        elif scope == "template" and target:
            template_levels[target] = levels
        elif scope == "tower" and target:
            tower_levels[target] = levels
    return all_levels, template_levels, tower_levels


def apply_tower_wind_level_rows(template_rows: list[dict], point_rows: list[dict], level_rows: list[dict]) -> tuple[list[dict], list[str]]:
    tower_template_names = [row_text(row, "template_name") for row in point_rows if row_text(row, "kind") == "tower"]
    if not level_rows:
        return template_rows, tower_template_names

    all_levels, template_levels, tower_levels = parse_tower_wind_level_rows(level_rows)
    if not all_levels and not template_levels and not tower_levels:
        return template_rows, tower_template_names

    rows_out = [dict(row) for row in template_rows]
    by_template: dict[str, list[dict]] = {}
    for row in template_rows:
        name = row_text(row, "template_name")
        if name:
            by_template.setdefault(name, []).append(row)

    for row in rows_out:
        name = row_text(row, "template_name")
        levels = template_levels.get(name) or all_levels
        if levels:
            row["tower_wind_z_levels_local"] = levels

    updated_names: list[str] = []
    for tower in [row for row in point_rows if row_text(row, "kind") == "tower"]:
        tower_name = row_text(tower, "point_name")
        base_name = row_text(tower, "template_name")
        levels = tower_levels.get(tower_name)
        if not levels:
            updated_names.append(base_name)
            continue
        new_name = clean_template_name("%s_%s_wind" % (base_name, tower_name))
        updated_names.append(new_name)
        base_rows = by_template.get(base_name, [])
        for base_row in base_rows:
            item = dict(base_row)
            item["template_name"] = new_name
            item["tower_wind_z_levels_local"] = levels
            if not row_text(item, "static_dir"):
                item["static_dir"] = "batch_build/tower_types/" + base_name
            rows_out.append(item)

    return rows_out, updated_names


def unique_templates(rows: list[dict]) -> list[dict]:
    grouped: dict[tuple[str, str, str], list[list[float]]] = {}
    level_map: dict[tuple[str, str, str], list[float]] = {}
    for row in rows:
        name = row_text(row, "template_name")
        if not name:
            continue
        static_dir = row_text(row, "static_dir") or ("batch_build/tower_types/" + name)
        part = row_text(row, "tower_part_name", "P_TOWER_STD")
        key = (name, static_dir, part)
        grouped.setdefault(key, []).append(
            [row_number(row, "base_x"), row_number(row, "base_y"), row_number(row, "base_z")]
        )
        levels = row.get("tower_wind_z_levels_local")
        if levels not in (None, ""):
            parsed = parse_number_list(levels)
            if parsed:
                level_map[key] = parsed
    out = []
    for (name, static_dir, part), base_points in grouped.items():
        from ..utils.run_context import frozen_path
        path = Path(static_dir)
        if not path.is_absolute():
            root_path = (ROOT_DIR / path).resolve()
            resource_path = (RESOURCE_DIR / path).resolve()
            path = root_path if root_path.is_dir() or not resource_path.is_dir() else resource_path
        path=frozen_path(path)
        out.append(
            {
                "name": name,
                "static_dir": str(path),
                "tower_part_name": part,
                "base_points_local": base_points,
                "tower_wind_z_levels_local": level_map.get((name, static_dir, part), []),
            }
        )
    return out


def emit_tower_templates(rows: list[dict]) -> str:
    templates = unique_templates(rows)
    if not templates:
        return "[ ...\n    tower_template('tower_std', fullfile(rootDir, 'batch_build', '_static'), 'P_TOWER_STD')]"
    parts = []
    for tpl in templates:
        parts.append(
            "    struct('name', %s, 'static_dir', %s, 'tower_part_name', %s, 'base_points_local', %s, 'tower_wind_z_levels_local', %s)"
            % (
                matlab_string(tpl["name"]),
                matlab_string(tpl["static_dir"]),
                matlab_string(tpl["tower_part_name"]),
                matlab_matrix(tpl["base_points_local"]),
                matlab_row(tpl.get("tower_wind_z_levels_local", [])),
            )
        )
    return "[ ...\n" + "; ...\n".join(parts) + "]"


def emit_slots(rows: list[dict], wire_kind: str) -> str:
    filtered = [row for row in rows if row_text(row, "wire_kind").lower() == wire_kind]
    if not filtered:
        return "[]"
    parts = []
    for row in filtered:
        parts.append(
            "    slot(%s, %.12g, %.12g, %.12g)"
            % (
                matlab_string(row_text(row, "slot_name")),
                row_number(row, "x"),
                row_number(row, "y"),
                row_number(row, "z"),
            )
        )
    return "[ ...\n" + ", ...\n".join(parts) + "]"


def emit_slot_groups_assignment(slot_rows: list[dict]) -> str:
    groups = sorted({row_text(row, "slot_group").strip() for row in slot_rows if row_text(row, "slot_group").strip()})
    if not groups:
        return ""
    lines = ["cfg.slot_groups = struct();"]
    for group in groups:
        conductor_rows = [row for row in slot_rows if row_text(row, "slot_group").strip() == group and row_text(row, "wire_kind").lower() == "conductor"]
        ground_rows = [row for row in slot_rows if row_text(row, "slot_group").strip() == group and row_text(row, "wire_kind").lower() == "ground"]
        field = clean_template_name(group)
        lines.append("cfg.slot_groups.%s = struct();" % field)
        lines.append("cfg.slot_groups.%s.conductor = %s;" % (field, emit_slots(conductor_rows, "conductor")))
        lines.append("cfg.slot_groups.%s.ground = %s;" % (field, emit_slots(ground_rows, "ground")))
    return "\n".join(lines)


def replace_slot_groups_block(text: str, value: str) -> str:
    if not value:
        return text
    pattern = (
        r"cfg\.slot_groups\s*=\s*struct\(\);\s*"
        r"cfg\.slot_groups\.\(slotGroupName\)\s*=\s*struct\(\);\s*"
        r"cfg\.slot_groups\.\(slotGroupName\)\.conductor\s*=\s*conductor_slots;\s*"
        r"cfg\.slot_groups\.\(slotGroupName\)\.ground\s*=\s*ground_slots;"
    )
    new_text, count = re.subn(pattern, value, text, count=1, flags=re.S)
    if count != 1:
        raise RuntimeError("Cannot replace slot_groups block")
    return new_text


def find_by_kind(rows: list[dict], kind: str) -> dict | None:
    for row in rows:
        if row_text(row, "wire_kind").lower() == kind:
            return row
    return None


def emit_wire_kind(row: dict | None, fallback: tuple) -> str:
    if row is None:
        enabled, nseg, tension, weight, mat, sec, elem = fallback
    else:
        enabled = row_number(row, "enabled", 1)
        nseg = row_number(row, "nseg", fallback[1])
        tension = row_number(row, "t_horizontal_n", fallback[2])
        weight = row_number(row, "w_npm", fallback[3])
        mat = row_text(row, "mat_tag", fallback[4])
        sec = row_text(row, "sec_tag", fallback[5])
        elem = row_text(row, "elem_type", fallback[6])
    return "wire_kind(%s, %.12g, %.12g, %.12g, %s, %s, %s)" % (
        matlab_bool(enabled),
        nseg,
        tension,
        weight,
        matlab_string(mat),
        matlab_string(sec),
        matlab_string(elem),
    )


def emit_insulator(row: dict | None, fallback: tuple) -> str:
    if row is None:
        enable, length, part, mat, sec, diameter, area = fallback
    else:
        enable = row_number(row, "enable", fallback[0])
        length = row_number(row, "length", fallback[1])
        part = row_text(row, "part_name", fallback[2])
        mat = row_text(row, "mat_tag", fallback[3])
        sec = row_text(row, "sec_tag", fallback[4])
        diameter, area = section_diameter_area(sec, fallback[5], fallback[6])
        if row.get("wind_diameter_m") not in (None, ""):
            diameter = row_number(row, "wind_diameter_m", diameter)
        if row.get("section_area_m2") not in (None, ""):
            area = row_number(row, "section_area_m2", area)
    return "insulator_kind(%s, %.12g, %s, %s, %s, %.12g, %.12g)" % (
        matlab_bool(enable),
        length,
        matlab_string(part),
        matlab_string(mat),
        matlab_string(sec),
        diameter,
        area,
    )


def emit_bc(row: dict | None, fallback: tuple) -> str:
    if row is None:
        values = fallback
    else:
        values = tuple(row_number(row, key, default) for key, default in zip(("u1", "u2", "u3", "ur1", "ur2", "ur3"), fallback))
    return "struct('u1', %s, 'u2', %s, 'u3', %s, 'ur1', %s, 'ur2', %s, 'ur3', %s)" % tuple(matlab_bool(v) for v in values)


def apply_detailed_payload(text: str, payload: dict) -> str:
    template_rows = parse_detail_table(payload, "templateRows")
    point_rows = parse_detail_table(payload, "chainPointRows")
    slot_rows = parse_detail_table(payload, "slotRows")
    wire_rows = parse_detail_table(payload, "wireDefaultRows")
    span_rows = parse_detail_table(payload, "spanRows")
    insulator_rows = parse_detail_table(payload, "insulatorRows")
    bc_rows = parse_detail_table(payload, "bcRows")
    wind_level_rows = parse_detail_table(payload, "towerWindLevelRows")

    if not point_rows and not slot_rows and not span_rows:
        return text

    slot_group = row_text(point_rows[0], "slot_group", "std_6c2g") if point_rows else "std_6c2g"
    template_rows = derive_template_rows(point_rows, template_rows)
    slot_rows = derive_slot_rows(point_rows, slot_rows)
    template_rows, tower_template_names = apply_tower_wind_level_rows(template_rows, point_rows, wind_level_rows)
    tower_templates = emit_tower_templates(template_rows)
    point_slot_groups = derive_point_slot_groups(point_rows, tower_template_names)

    text = replace_assignment(text, "tower_templates", tower_templates)
    if tower_template_names:
        text = replace_assignment(text, "towerTemplateNames", matlab_cellstr(tower_template_names))
    if point_slot_groups:
        slot_group = point_slot_groups[0]
    text = replace_assignment(text, "slotGroupName", matlab_string(slot_group))
    if point_slot_groups:
        text = replace_assignment(text, "pointSlotGroups", matlab_cellstr(point_slot_groups))
    if slot_rows:
        text = replace_assignment(text, "conductor_slots", emit_slots(slot_rows, "conductor"))
        text = replace_assignment(text, "ground_slots", emit_slots(slot_rows, "ground"))
        text = replace_slot_groups_block(text, emit_slot_groups_assignment(slot_rows))
    if wire_rows:
        text = replace_assignment(text, "defaultConductor", emit_wire_kind(find_by_kind(wire_rows, "conductor"), (True, 31, 24680.0, 14.823, "ACSR_EQ", "ACSR400_50", "T3D2")))
        text = replace_assignment(text, "defaultGround", emit_wire_kind(find_by_kind(wire_rows, "ground"), (True, 31, 18046.0, 6.165, "SteelGroundWire", "GND80", "T3D2")))
    if span_rows:
        text = replace_assignment(text, "span_conductor", matlab_matrix([[row_number(row, "conductor_nseg"), row_number(row, "conductor_t_horizontal_n"), row_number(row, "conductor_w_npm")] for row in span_rows]))
        text = replace_assignment(text, "span_ground", matlab_matrix([[row_number(row, "ground_nseg"), row_number(row, "ground_t_horizontal_n"), row_number(row, "ground_w_npm")] for row in span_rows]))
    if insulator_rows:
        text = replace_assignment(text, "conductorInsulator", emit_insulator(find_by_kind(insulator_rows, "conductor"), (True, 3.0, "P_INS_SUS_COND", "INSULATOR_EQ", "INS_SUS_EQ", 0.25, 1.0e-4)))
        text = replace_assignment(text, "groundInsulator", emit_insulator(find_by_kind(insulator_rows, "ground"), (False, 0.0, "P_INS_SUS_GND", "INSULATOR_EQ", "INS_SUS_EQ", 0.25, 1.0e-4)))
    if bc_rows:
        tower_bc = next((row for row in bc_rows if row_text(row, "target") == "tower_base_bc"), None)
        terminal_bc = next((row for row in bc_rows if row_text(row, "target") == "terminal_bc"), None)
        text = replace_assignment(text, "towerBaseBc", emit_bc(tower_bc, (1, 1, 1, 1, 1, 1)))
        text = replace_assignment(text, "terminalBc", emit_bc(terminal_bc, (1, 1, 1, 0, 0, 0)))
    return text


def generate_case_file(project_id: str, input_dir: Path, payload: dict) -> Path:
    if not CASE_TEMPLATE.is_file():
        raise RuntimeError("Missing case template: %s" % CASE_TEMPLATE)
    input_dir.mkdir(parents=True, exist_ok=True)
    function_name = "case_web_" + safe_name(project_id.lower())
    case_path = input_dir / (function_name + ".m")
    text = CASE_TEMPLATE.read_text(encoding="utf-8", errors="replace")
    text = re.sub(r"^function\s+cfg\s*=\s*\w+\(\)", "function cfg = %s()" % function_name, text, count=1, flags=re.M)
    text = re.sub(
        r"rootDir\s*=\s*fileparts\(mfilename\('fullpath'\)\);",
        "rootDir = %s;" % matlab_string(str(ROOT_DIR)),
        text,
        count=1,
    )

    project_name = safe_name(payload.get("project_name") or payload.get("projectName") or project_id)
    model_name = safe_name(payload.get("model_name") or payload.get("modelName") or "TLS_WEB_MODEL")
    text = replace_assignment(text, "projectName", matlab_string(project_name))
    text = replace_assignment(text, "modelName", matlab_string(model_name))
    text = replace_assignment(text, "windDirDeg", "%.12g" % float(payload.get("wind_dir_deg", payload.get("windDirDeg", 30))))
    text = replace_assignment(text, "uRef", "%.12g" % float(payload.get("u_ref", payload.get("uRef", 18))))
    text = replace_assignment(text, "termLeftXyz", matlab_matrix([parse_rows([payload.get("term_left", payload.get("termLeft", [-280, 62, -10]))], 3, "term_left")[0]]))
    text = replace_assignment(text, "termRightXyz", matlab_matrix([parse_rows([payload.get("term_right", payload.get("termRight", [1110, 62, 72]))], 3, "term_right")[0]]))
    text = replace_assignment(text, "tower_xyz", matlab_matrix(parse_rows(payload.get("tower_xyz", payload.get("towerXyz")), 3, "tower_xyz")))
    detail = payload.get("model_detail") or payload.get("modelDetail") or {}
    has_detailed_spans = bool(detail.get("spanRows")) if isinstance(detail, dict) else False
    if not has_detailed_spans:
        text = replace_assignment(text, "span_conductor", matlab_matrix(parse_rows(payload.get("span_conductor", payload.get("spanConductor", [[31, 24680, 14.823]])), 3, "span_conductor")))
        text = replace_assignment(text, "span_ground", matlab_matrix(parse_rows(payload.get("span_ground", payload.get("spanGround", [[31, 18046, 6.165]])), 3, "span_ground")))
    text = apply_detailed_payload(text, payload)
    case_path.write_text(text, encoding="utf-8")
    return case_path
