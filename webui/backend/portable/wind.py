from __future__ import annotations
from ..utils.long_paths import io_path

import csv
import json
import math
import re
from pathlib import Path

import numpy as np
from scipy import signal

from abaqus_workflow.multitower_case import MultiTowerConfig

from ..services.terrain_preview_service import custom_elevation, terrain_elevation
from .terrain_rules import EPS, GROUND_TOL, terrain_from_detail, relative_heights, mean_profile, resolve_seed, checked_zones, zone_indices, zone_detail
from .inp_writer import PortableMesh, build_mesh, safe_name
from .numerical_contracts import clip_member, aerodynamic_force, decimate_force, overlap_variance_correction, hermitian_factor
from ..utils.contracts import time_axis, coherence_model, normalize_wind_detail, positive_integer
from .force_point_io import write_points, read_points


def theta_tag(value: float) -> str:
    value = float(value)
    if abs(value - round(value)) < 1.0e-10:
        return str(int(round(value)))
    return ("%.3f" % value).replace(".", "p").rstrip("0").rstrip("p")


def _value(detail: dict, payload: dict, key: str, default):
    value = detail.get(key, payload.get(key, default))
    if value in (None, ""):
        return default
    return value


def _float(detail: dict, payload: dict, key: str, default: float) -> float:
    try:
        value = float(_value(detail, payload, key, default))
    except (TypeError, ValueError) as exc:
        raise ValueError(f"Invalid numeric wind parameter: {key}") from exc
    if not math.isfinite(value):
        raise ValueError(f"Nonfinite wind parameter: {key}")
    return value


def _int(detail: dict, payload: dict, key: str, default: int) -> int:
    value=_float(detail,payload,key,float(default))
    if not value.is_integer():raise ValueError(key+" must be an integer")
    return int(value)


def _bool(detail: dict, payload: dict, key: str, default: bool) -> bool:
    value = _value(detail, payload, key, default)
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return bool(value)


def _vector2(detail: dict, payload: dict, key: str, default: tuple[float, float]) -> np.ndarray:
    value = _value(detail, payload, key, default)
    if isinstance(value, str):
        parts = value.strip().strip("[]").replace(",", " ").replace(";", " ").split()
    else:
        parts = list(value) if isinstance(value, (list, tuple, np.ndarray)) else []
    if len(parts) != 2:
        parts = default
    try:
        result = np.asarray([float(parts[0]), float(parts[1])], dtype=float)
    except (TypeError, ValueError):
        result = np.asarray(default, dtype=float)
    return result if np.all(np.isfinite(result)) else np.asarray(default, dtype=float)


def _distance(a, b) -> float:
    return math.sqrt(sum((float(a[index]) - float(b[index])) ** 2 for index in range(3)))


def _next_power_of_two(value: int) -> int:
    value = max(int(value), 1)
    return 1 << (value - 1).bit_length()


def _section_diameter(section: dict) -> float:
    diameter = max(float(section.get("d", 0.0)), float(section.get("b", 0.0)))
    if diameter <= 0.0:
        diameter = math.sqrt(4.0 * max(float(section.get("area", 0.0)), 1.0e-12) / math.pi)
    return diameter


def _point(
    point_id: int,
    xyz,
    area: float,
    cd: float,
    type_name: str,
    part_name: str,
    node_labels: list[int],
    **metadata,
) -> dict:
    row = {
        "PointID": int(point_id),
        "X": float(xyz[0]),
        "Y": float(xyz[1]),
        "Z": float(xyz[2]),
        "A_proj": max(float(area), 1.0e-12),
        "Cd_default": max(float(cd), 0.0),
        "type_id": {"TOWER": 1, "CONDUCTOR": 2, "GROUND": 3, "INSULATOR": 4}.get(type_name, 0),
        "type_name": type_name,
        "part_name": str(part_name),
        "mapping_kind": "node_group",
        "node_label": int(node_labels[0]) if len(node_labels) == 1 else "",
        "slave_labels": ";".join(str(int(value)) for value in node_labels),
        "node_labels": [int(value) for value in node_labels],
        "tower_name": "",
        "span_name": "",
        "wire_kind": "",
        "slot_name": "",
        "local_index": 0,
        "diameter_eq": 0.0,
        "length_sum": 0.0,
        "tau_x": 0.0,
        "tau_y": 0.0,
        "tau_z": 0.0,
        "load_factor": 1.0,
        "effective_cd": max(float(cd), 0.0),
        "note": "portable Python equivalent load point",
    }
    row.update(metadata)
    return row


def build_force_points(config: MultiTowerConfig, ne_per_group: int = 6) -> tuple[PortableMesh, list[dict]]:
    mesh = build_mesh(config)
    element_map = {item.id: item for item in mesh.elements}
    points: list[dict] = []

    for tower in (item for item in config.chain_points if item.kind == "tower"):
        labels = mesh.tower_elements[tower.name]
        template = config.templates[tower.template]
        z_values = [mesh.nodes[label][2] for label in mesh.tower_nodes[tower.name]]
        low, high = min(z_values), max(z_values)
        configured_levels = sorted(set(float(value) + tower.z for value in template.tower_wind_z_levels_local))
        if configured_levels:
            # Values entered in the WebUI are internal cuts. Tower bottom and top
            # are implicit, so N valid cuts create N + 1 load-point segments.
            internal_levels = [value for value in configured_levels if low < value < high]
            edges = [low, *internal_levels, high]
        else:
            slot_group = config.slot_groups[tower.slot_group]
            levels = sorted(set(
                tower.z + float(slot.z)
                for slot in list(slot_group.conductor) + list(slot_group.ground)
            ))
            if not levels:
                levels = list(np.linspace(low, high, 5)[1:])
            internal_levels = [value for value in levels[:-1] if low < value < high]
            edges = [low, *internal_levels, high]
        for group_index in range(len(edges) - 1):
            segment_low = edges[group_index]
            segment_high = edges[group_index + 1]
            selected = []
            for label in labels:
                element = element_map[label]
                a, b = mesh.nodes[element.ni], mesh.nodes[element.nj]
                fragment = clip_member(a,b,segment_low,segment_high,last=group_index==len(edges)-2)
                if fragment is not None:
                    fragment.update(original_element_id=element.id,node_labels=[element.ni,element.nj],
                                    fragment_start=(np.asarray(a)+fragment["xi_a"]*(np.asarray(b)-a)).tolist(),
                                    fragment_end=(np.asarray(a)+fragment["xi_b"]*(np.asarray(b)-a)).tolist())
                    selected.append((element,fragment))
            if not selected:
                continue
            area = 0.0
            weighted = np.zeros(3, dtype=float)
            total_length = 0.0
            node_labels = set()
            fragments = []
            nodal_areas = {}
            for element,fragment in selected:
                a, b = mesh.nodes[element.ni], mesh.nodes[element.nj]
                length = fragment["fragment_length"]
                width = _section_diameter(mesh.sections[element.section])
                item_area = length * width
                area += item_area
                total_length += length
                weighted += item_area * np.asarray(fragment["fragment_centroid"])
                fragment["fragment_area"] = item_area
                fragments.append(fragment)
                for node,weight in zip(fragment["node_labels"],fragment["node_weights"]):
                    nodal_areas[node] = nodal_areas.get(node,0)+item_area*weight
                node_labels.update((element.ni, element.nj))
            xyz = weighted / max(area, 1.0e-12)
            # Tower equivalent loads are applied at the top elevation of each
            # segment, matching the MATLAB workflow and the WebUI definition.
            points.append(_point(
                len(points) + 1, xyz, area, 1.6, "TOWER",
                f"{tower.name}_SEG_{group_index + 1:02d}", sorted(node_labels),
                tower_name=tower.name, local_index=group_index + 1,
                zlow=segment_low,
                zhigh=segment_high,
                length_sum=total_length,
                fragments=fragments,
                node_weights={node:value/area for node,value in nodal_areas.items()},
                area_definition="member_length_times_section_width_research_approximation",
            ))

    group_size = positive_integer(ne_per_group)
    for wire_name, labels in mesh.wire_elements.items():
        metadata = mesh.wire_metadata[wire_name]
        kind = str(metadata["wire_kind"]).lower()
        type_name = "CONDUCTOR" if kind == "conductor" else "GROUND"
        section = mesh.sections[metadata["sec_tag"]]
        diameter = _section_diameter(section)
        cd = 1.0 if kind == "conductor" else 1.2
        for start in range(0, len(labels), group_size):
            selected = [element_map[value] for value in labels[start:start + group_size]]
            length_sum = 0.0
            weighted = np.zeros(3, dtype=float)
            node_labels = set()
            nodal_areas = {}
            fragments = []
            for element in selected:
                a, b = mesh.nodes[element.ni], mesh.nodes[element.nj]
                length = _distance(a, b)
                length_sum += length
                weighted += length * 0.5 * (np.asarray(a) + np.asarray(b))
                node_labels.update((element.ni, element.nj))
                fragment = {"original_element_id":element.id,"xi_a":0.,"xi_b":1.,"fragment_start":list(a),"fragment_end":list(b),"fragment_length":length,"fragment_centroid":(0.5*(np.asarray(a)+np.asarray(b))).tolist(),"fragment_area":length*diameter,"node_labels":[element.ni,element.nj],"node_weights":[.5,.5]}
                fragments.append(fragment)
                for node in (element.ni,element.nj):nodal_areas[node]=nodal_areas.get(node,0)+length*.5
            first_element = selected[0]
            last_element = selected[-1]
            tangent = np.asarray(mesh.nodes[last_element.nj], dtype=float) - np.asarray(
                mesh.nodes[first_element.ni], dtype=float
            )
            tangent_norm = float(np.linalg.norm(tangent))
            if tangent_norm > 1.0e-12:
                tangent /= tangent_norm
            else:
                tangent[:] = 0.0
            points.append(_point(
                len(points) + 1,
                weighted / max(length_sum, 1.0e-12),
                length_sum * diameter,
                cd,
                type_name,
                wire_name,
                sorted(node_labels),
                span_name=str(metadata.get("span_name", "")),
                wire_kind=kind,
                slot_name=str(metadata.get("slot_name", "")),
                local_index=start // group_size + 1,
                diameter_eq=diameter,
                length_sum=length_sum,
                tau_x=float(tangent[0]),
                tau_y=float(tangent[1]),
                tau_z=float(tangent[2]),
                fragments=fragments,
                node_weights={node:value/length_sum for node,value in nodal_areas.items()},
            ))

    for record in mesh.insulator_records:
        a, b = mesh.nodes[record["top_node"]], mesh.nodes[record["bottom_node"]]
        length = _distance(a, b)
        tangent = (np.asarray(b, dtype=float) - np.asarray(a, dtype=float)) / max(length, 1.0e-12)
        points.append(_point(
            len(points) + 1,
            0.5 * (np.asarray(a) + np.asarray(b)),
            length * float(record["diameter"]),
            1.2,
            "INSULATOR",
            f"{record['tower_name']}_{record['wire_kind']}_{record['slot_name']}",
            [record["top_node"], record["bottom_node"]],
            tower_name=record["tower_name"],
            wire_kind=record["wire_kind"],
            slot_name=record["slot_name"],
            diameter_eq=float(record["diameter"]),
            length_sum=length,
            tau_x=float(tangent[0]),
            tau_y=float(tangent[1]),
            tau_z=float(tangent[2]),
            node_weights={record["top_node"]:.5,record["bottom_node"]:.5},
        ))
    return mesh, points


def _attach_relative_heights(points,config,detail,payload):
    terrain=terrain_from_detail(detail,payload)
    route=[dict(x=float(p.x),y=float(p.y),z=float(p.z),kind=str(getattr(p,'kind',''))) for p in config.chain_points]
    x=np.asarray([p['X'] for p in points]);y=np.asarray([p['Y'] for p in points]);z=np.asarray([p['Z'] for p in points])
    ground,model=terrain_elevation(x,y,terrain,route)
    relative=relative_heights(z,ground,points)
    zones=checked_zones(terrain.get('zones')) if terrain.get('enabled') else []
    indices=zone_indices(x,y,route,zones)
    for i,p in enumerate(points):
        p.update(h_terrain=float(ground[i]),z_rel=float(relative[i]),_route_points=route,
                 terrain_zone=zones[indices[i]]['name'] if indices[i]>=0 else 'default',
                 ground_boundary=bool(relative[i]<=GROUND_TOL))
    return model


_FORCE_POINT_FIELDS = [
    "PointID", "X", "Y", "Z", "h_terrain", "z_rel", "terrain_zone", "ground_boundary", "A_proj", "Cd_default", "type_id", "type_name", "part_name",
    "mapping_kind", "node_label", "slave_labels", "tower_name", "span_name", "wire_kind", "slot_name",
    "local_index", "diameter_eq", "length_sum", "zlow", "zhigh", "note",
    "tau_x", "tau_y", "tau_z", "load_factor", "effective_cd", "source_point_file", "node_weights_json", "fragments_json",
]


def write_force_points(path: str | Path, points: list[dict]) -> Path:
    path = Path(path)
    return write_points(path,points,_FORCE_POINT_FIELDS)


def read_force_points(path: str | Path, include_fragments=True) -> list[dict]:
    """Read an exported equivalent-point CSV without changing point order or mapping."""
    path = Path(path)
    if not io_path(path).is_file():
        raise RuntimeError(f"Equivalent load point file does not exist: {path}")
    points: list[dict] = []
    numeric_fields = {
        "X", "Y", "Z", "h_terrain", "z_rel", "A_proj", "Cd_default", "diameter_eq",
        "length_sum", "zlow", "zhigh", "tau_x", "tau_y", "tau_z", "load_factor", "effective_cd",
    }
    if True:
        for index, raw in enumerate(read_points(path,include_fragments), 1):
            row = dict(raw)
            for key in numeric_fields:
                value = row.get(key, "")
                try:
                    row[key] = float(value) if str(value).strip() else 0.0
                except (TypeError, ValueError):
                    row[key] = 0.0
            try:
                row["PointID"] = int(float(row.get("PointID") or index))
            except (TypeError, ValueError):
                row["PointID"] = index
            labels_text = str(row.get("slave_labels") or row.get("node_labels") or "").strip()
            labels = list(row.get("node_labels") or [])
            if labels:labels_text=""
            for value in re.split(r"[;,\s]+", labels_text):
                if not value:
                    continue
                try:
                    labels.append(int(float(value)))
                except ValueError:
                    continue
            if not labels:
                try:
                    labels = [int(float(row.get("node_label") or ""))]
                except (TypeError, ValueError):
                    labels = []
            if not labels and include_fragments:
                raise RuntimeError(f"Equivalent load point {index} has no mapped node labels: {path}")
            row["node_labels"] = labels
            row["node_weights"] = {int(key):float(value) for key,value in (row.get("node_weights") or json.loads(row.get("node_weights_json") or "{}")).items()}
            row["slave_labels"] = ";".join(str(value) for value in labels)
            row["type_name"] = str(row.get("type_name") or row.get("Type") or "UNKNOWN").upper()
            row["A_proj"] = max(float(row.get("A_proj") or 0.0), 1.0e-12)
            row["Cd_default"] = max(float(row.get("Cd_default") or 0.0), 0.0)
            row["source_point_file"] = str(path.resolve())
            points.append(row)
    if not points:
        raise RuntimeError(f"Equivalent load point file is empty: {path}")
    return points


def force_point_summary(points: list[dict]) -> dict:
    by_type: dict[str, dict] = {}
    for point in points:
        bucket = by_type.setdefault(point["type_name"], {"count": 0, "area_proj": 0.0})
        bucket["count"] += 1
        bucket["area_proj"] += float(point["A_proj"])
    return {
        "count": len(points),
        "area_proj": sum(float(point["A_proj"]) for point in points),
        "by_type": by_type,
    }


def export_force_point_geometry(
    case_json: str | Path,
    output_dir: str | Path,
    *,
    ne_per_group: int = 6,
) -> dict:
    ne_per_group = positive_integer(ne_per_group)
    config = MultiTowerConfig.from_json(str(case_json))
    _, points = build_force_points(config, ne_per_group)
    output_dir = Path(output_dir)
    path = write_force_points(output_dir / "force_point_geometry.csv", points)
    manifest = {
        "runtime": "python",
        "case_json": str(Path(case_json).resolve()),
        "force_points_csv": str(path.resolve()),
        "point_count": len(points),
        "ne_per_group": int(ne_per_group),
        "summary": force_point_summary(points),
    }
    (io_path(output_dir / "force_point_geometry_summary.json")).write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return manifest


_NUMBER_PATTERN = re.compile(r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?")


def _optional_float(detail: dict, payload: dict, key: str) -> float | None:
    value = detail.get(key, payload.get(key))
    if value in (None, ""):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _parse_numeric_rows(raw) -> list[list[float]]:
    if isinstance(raw, str):
        text = raw.strip().strip("[]")
        rows = []
        for row_text in re.split(r"[;\r\n]+", text):
            values = [float(item) for item in _NUMBER_PATTERN.findall(row_text)]
            if values:
                rows.append(values)
        return rows
    rows = []
    for item in raw if isinstance(raw, (list, tuple)) else []:
        if isinstance(item, dict):
            rows.append(item)
            continue
        if isinstance(item, (list, tuple)):
            try:
                values = [float(value) for value in item]
            except (TypeError, ValueError):
                continue
            if all(math.isfinite(value) for value in values):
                rows.append(values)
    return rows


def _interpolate_factor(points: list[dict], rows: list[tuple[float, float, float]], method: str, fallback: float) -> np.ndarray:
    if not rows:
        return np.full(len(points), fallback, dtype=float)
    query_x = np.asarray([float(point.get("X", 0.0)) for point in points], dtype=float)
    query_y = np.asarray([float(point.get("Y", 0.0)) for point in points], dtype=float)
    table = np.asarray(rows, dtype=float)
    values, _ = custom_elevation(query_x, query_y, table, method)
    return np.asarray(values, dtype=float)


def _custom_terrain_factors(points: list[dict], detail: dict, payload: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    raw = _value(detail, payload, "custom_factor_points", [])
    factor_type = str(_value(detail, payload, "terrain_factor_type", "pressure_multiplier")).strip().lower()
    method = str(_value(detail, payload, "custom_factor_method", "linear")).strip().lower()
    primary_rows: list[tuple[float, float, float]] = []
    ki_rows: list[tuple[float, float, float]] = []
    for item in _parse_numeric_rows(raw):
        if isinstance(item, dict):
            try:
                x = float(item.get("x", item.get("X")))
                y = float(item.get("y", item.get("Y", 0.0)))
            except (TypeError, ValueError):
                continue
            mu_value = item.get("mu", item.get("MU"))
            kq_value = item.get("kq", item.get("Kq"))
            ki_value = item.get("ki", item.get("KI", 1.0))
            try:
                mu_value = None if mu_value in (None, "") else float(mu_value)
                kq_value = None if kq_value in (None, "") else float(kq_value)
                ki_value = float(ki_value)
            except (TypeError, ValueError):
                continue
        else:
            if len(item) < 3:
                continue
            x, y = item[:2]
            if len(item) >= 4:
                mu_value, kq_value = item[2], item[3]
                ki_value = item[4] if len(item) >= 5 else 1.0
            elif factor_type == "mean_speed_multiplier":
                mu_value, kq_value, ki_value = item[2], None, 1.0
            else:
                mu_value, kq_value, ki_value = None, item[2], 1.0
        if not all(math.isfinite(value) for value in (x, y, ki_value)):
            continue
        if factor_type == "mean_speed_multiplier":
            if mu_value is None and kq_value is not None:
                mu_value = math.sqrt(max(float(kq_value), 0.0))
            primary = mu_value
        else:
            if kq_value is None and mu_value is not None:
                kq_value = max(float(mu_value), 0.0) ** 2
            primary = kq_value
        if primary is None or not math.isfinite(float(primary)):
            continue
        primary_rows.append((float(x), float(y), max(float(primary), 0.0)))
        ki_rows.append((float(x), float(y), max(float(ki_value), 0.0)))
    primary = _interpolate_factor(points, primary_rows, method, 1.0)
    ki = np.maximum(_interpolate_factor(points, ki_rows, method, 1.0), 0.01)
    if factor_type == "mean_speed_multiplier":
        mu = np.maximum(primary, 0.05)
        kq = mu ** 2
    else:
        kq = np.maximum(primary, 0.01)
        mu = np.sqrt(kq)
    return mu, kq, ki


def _terrain_position_factor(x_along: np.ndarray, lu: float, ld: float) -> np.ndarray:
    result = np.zeros_like(x_along, dtype=float)
    upstream = x_along <= 0.0
    result[upstream] = np.maximum(0.0, 1.0 + x_along[upstream] / max(lu, 1.0e-6))
    result[~upstream] = np.maximum(0.0, 1.0 - x_along[~upstream] / max(ld, 1.0e-6))
    return np.minimum(result, 1.0)


def _terrain_geometry(points: list[dict], theta_deg: float, detail: dict, payload: dict) -> tuple[float, float, float, np.ndarray]:
    coords = np.asarray([[float(point["X"]), float(point["Y"])] for point in points], dtype=float)
    reference=detail.get("_terrain_reference_points") or points
    reference_coords=np.asarray([[float(p["X"]),float(p["Y"])] for p in reference])
    heights = np.asarray([float(point.get("h_terrain", 0.0)) for point in reference], dtype=float)
    crest = _vector2(detail, payload, "terrain_crest", (math.nan, math.nan))
    if np.all(np.isfinite(crest)):
        crest_xy = crest
    else:
        crest_xy = reference_coords[int(np.argmax(heights))] if len(reference_coords) else np.zeros(2, dtype=float)
    theta = math.radians(theta_deg)
    x_along = (coords[:, 0] - crest_xy[0]) * math.cos(theta) + (coords[:, 1] - crest_xy[1]) * math.sin(theta)
    h_auto = float(np.max(heights) - np.min(heights)) if len(heights) else 0.0
    h_value = _optional_float(detail, payload, "terrain_h")
    height = h_value if h_value is not None and h_value > 0.0 else h_auto
    reference_along=(reference_coords[:,0]-crest_xy[0])*math.cos(theta)+(reference_coords[:,1]-crest_xy[1])*math.sin(theta)
    upstream_distance = abs(min(float(np.min(reference_along)), 0.0)) if len(reference_along) else 0.0
    downstream_distance = max(float(np.max(reference_along)), 0.0) if len(reference_along) else 0.0
    fallback = max(10.0 * max(height, 1.0), 100.0)
    lu_value = _optional_float(detail, payload, "terrain_lu")
    ld_value = _optional_float(detail, payload, "terrain_ld")
    lu = lu_value if lu_value is not None and lu_value > 0.0 else max(upstream_distance, fallback)
    ld = ld_value if ld_value is not None and ld_value > 0.0 else max(downstream_distance, fallback)
    return max(height, 0.0), lu, ld, x_along



def _terrain_factors(points,z_rel,theta_deg,detail,payload):
    from .terrain_matching import bypass,mode,factors
    from .terrain_catalog import validate_selection
    validate_selection(detail,payload,theta_deg)
    if bypass(detail,payload):
        one=np.ones(len(points));detail['_terrain_match_resolved']={'method':'typhoon_disabled','version':1,'theta_deg':float(theta_deg),'code':'none','kind':'ground_only'}
        return one,one,one
    if mode(detail,payload) in {'auto','manual'}:
        mu,kq,ki,resolved=factors(points,z_rel,theta_deg,detail,payload)
        detail['_terrain_match_resolved']=resolved
        return mu,kq,ki
    zones=checked_zones(_value(detail,payload,'terrain_zones',[])) if _bool(detail,payload,'terrain_enabled',False) else []
    if not zones:return _terrain_factors_single(points,z_rel,theta_deg,detail,payload)
    route=detail.get('_route_points') or (points[0].get('_route_points',[]) if points else [])
    indices=zone_indices([p['X'] for p in points],[p['Y'] for p in points],route,zones)
    output=[np.ones(len(points)) for _ in range(3)]
    for index in [-1,*range(len(zones))]:
        selected=np.flatnonzero(indices==index)
        if not len(selected):continue
        local=dict(detail);local.pop('terrain_zones',None)
        if index>=0:local=zone_detail(local,zones[index])
        reference=detail.get('_terrain_reference_points',points)
        ref_indices=zone_indices([p['X'] for p in reference],[p['Y'] for p in reference],route,zones)
        local['_terrain_reference_points']=[p for p,z in zip(reference,ref_indices) if z==index]
        factors=_terrain_factors_single([points[i] for i in selected],np.asarray(z_rel)[selected],theta_deg,local,payload)
        for target,values in zip(output,factors):target[selected]=values
    return tuple(output)

def _asce_defaults(terrain_type: str, exposure: str) -> tuple[float, float, float, float]:
    if terrain_type in {"escarpment", "cliff", "slope"}:
        ratios, gamma, mu_up, mu_down = (0.75, 0.85, 0.95), 2.5, 1.5, 4.0
    elif terrain_type in {"hill", "peak", "axisym_hill", "hill_3d"}:
        ratios, gamma, mu_up, mu_down = (0.95, 1.05, 1.15), 4.0, 1.5, 1.5
    else:
        ratios, gamma, mu_up, mu_down = (1.30, 1.45, 1.55), 3.0, 1.5, 1.5
    ratio = ratios[0] if exposure == "B" else (ratios[2] if exposure == "D" else ratios[1])
    return ratio, gamma, mu_up, mu_down


def _terrain_factors_single(points: list[dict], z_rel: np.ndarray, theta_deg: float, detail: dict, payload: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    count = len(points)
    ones = np.ones(count, dtype=float)
    if not bool(_value(detail, payload, "terrain_enabled", False)):
        return ones, ones, ones
    model = str(_value(detail, payload, "terrain_code_model", "none")).strip().lower()
    factor_type = str(_value(detail, payload, "terrain_factor_type", "pressure_multiplier")).strip().lower()
    if model in {"none", "off", ""}:
        return ones, ones, ones
    if model == "manual":
        manual_mu = _optional_float(detail, payload, "manual_mu")
        manual_kq = _optional_float(detail, payload, "manual_kq")
        if factor_type == "mean_speed_multiplier":
            mu_value = max(manual_mu if manual_mu is not None else math.sqrt(max(manual_kq or 1.0, 0.0)), 0.05)
            kq_value = mu_value ** 2
        else:
            kq_value = max(manual_kq if manual_kq is not None else max(manual_mu or 1.0, 0.0) ** 2, 0.01)
            mu_value = math.sqrt(kq_value)
        ki_value = max(_float(detail, payload, "manual_ki", 1.0), 0.01)
        return np.full(count, mu_value), np.full(count, kq_value), np.full(count, ki_value)
    if model == "custom_table":
        return _custom_terrain_factors(points, detail, payload)

    terrain_type = str(_value(detail, payload, 'terrain_type', 'peak')).strip().lower()
    if model in {'cn_gb50009','gb50009'}:
        if terrain_type == 'flat':return ones,ones,ones
        key='basin_kq' if terrain_type=='basin' else ('valley_pass_kq' if terrain_type in {'valley_pass','pass','valley'} else None)
        if key:
            kq=np.full(count,max(_float(detail,payload,key,.85 if key=='basin_kq' else 1.35),.01))
            return np.sqrt(kq),kq,ones
    height, lu, ld, x_along = _terrain_geometry(points, theta_deg, detail, payload)
    if height <= 0.0 or lu <= 0.0:
        return ones, ones, ones
    position = _terrain_position_factor(x_along, lu, ld)
    terrain_type = str(_value(detail, payload, "terrain_type", "peak")).strip().lower()
    if model in {"cn_gb50009", "gb50009"}:
        if terrain_type == "flat":
            return ones, ones, ones
        if terrain_type == "basin":
            kq = np.full(count, max(_float(detail, payload, "basin_kq", 0.85), 0.01))
            return np.sqrt(kq), kq, ones
        if terrain_type in {"valley_pass", "pass", "valley"}:
            kq = np.full(count, max(_float(detail, payload, "valley_pass_kq", 1.35), 0.01))
            return np.sqrt(kq), kq, ones
        slope_value = _optional_float(detail, payload, "terrain_slope")
        slope = min(max(slope_value if slope_value is not None else height / max(lu, 1.0e-6), 0.0), 0.3)
        topo_constant = 1.4 if terrain_type in {"slope", "escarpment", "cliff"} else 2.2
        z_effective = np.minimum(np.asarray(z_rel, dtype=float), 2.5 * height)
        eta_top = (1.0 + topo_constant * slope * (1.0 - z_effective / (2.5 * height))) ** 2
        kq = 1.0 + position * (eta_top - 1.0)
        return np.sqrt(np.maximum(kq, 0.01)), np.maximum(kq, 0.01), ones
    if model in {"hk2019", "hk_2019", "hongkong2019"}:
        slope_value = _optional_float(detail, payload, "terrain_slope")
        slope = min(max(slope_value if slope_value is not None else height / max(lu, 1.0e-6), 0.0), 0.3)
        location_value = _optional_float(detail, payload, "s_location")
        location = np.full(count, location_value) if location_value is not None else position
        intensity = max(_float(detail, payload, "hk_iv_z", 0.16), 0.0)
        kq = (1.0 + 2.0 * slope * location / (1.0 + 3.7 * intensity)) ** 2
        return np.sqrt(np.maximum(kq, 0.01)), np.maximum(kq, 0.01), ones
    if model in {"eu_en1991", "en1991", "eurocode", "eurocode_en1991"}:
        phi = height / max(lu, 1.0e-6)
        if phi < 0.05:
            return ones, ones, ones
        eu_value = _optional_float(detail, payload, "eu_s")
        location = np.full(count, eu_value) if eu_value is not None else position * np.exp(-np.asarray(z_rel) / max(lu, 1.0e-6))
        mu = 1.0 + (2.0 * location * phi if phi < 0.3 else 0.6 * location)
        mu = np.maximum(mu, 0.05)
        return mu, mu ** 2, ones
    if model in {"asce7", "asce_7"}:
        exposure = str(_value(detail, payload, "asce_exposure", "C")).strip().upper()
        ratio, gamma_default, mu_up_default, mu_down_default = _asce_defaults(terrain_type, exposure)
        length_h = lu
        height_ratio = height / max(length_h, 1.0e-6)
        k1_value = _optional_float(detail, payload, "asce_k1")
        k1 = k1_value if k1_value is not None else ratio * min(height_ratio, 0.5)
        if height_ratio > 0.5:
            length_h = 2.0 * height
        gamma = _optional_float(detail, payload, "asce_gamma") or gamma_default
        mu_up = _optional_float(detail, payload, "asce_mu_upwind") or mu_up_default
        mu_down = _optional_float(detail, payload, "asce_mu_downwind") or mu_down_default
        horizontal_mu = np.where(x_along <= 0.0, mu_up, mu_down)
        k2 = np.maximum(0.0, 1.0 - np.abs(x_along) / np.maximum(horizontal_mu * length_h, 1.0e-6))
        k3 = np.exp(-gamma * np.asarray(z_rel) / max(length_h, 1.0e-6))
        kq = (1.0 + k1 * k2 * k3) ** 2
        return np.sqrt(np.maximum(kq, 0.01)), np.maximum(kq, 0.01), ones
    if model in {"aij", "aij_rlb"}:
        slope = height / max(lu, 1.0e-6)
        c1_value = _optional_float(detail, payload, "aij_c1")
        c1 = np.full(count, c1_value) if c1_value is not None else 1.0 + min(0.6, 2.0 * max(slope, 0.0)) * position
        c2 = _optional_float(detail, payload, "aij_c2") or 1.0
        c3 = _optional_float(detail, payload, "aij_c3") or 0.0
        ratio = np.asarray(z_rel) / max(height, 1.0e-6) - c3
        mu = np.maximum((c1 - 1.0) * (c2 * ratio + 1.0) * np.exp(-c2 * ratio) + 1.0, 1.0)
        ki = np.full(count, max(_float(detail, payload, "aij_ei", 1.0), 0.01))
        return mu, mu ** 2, ki
    raise ValueError(f"Unsupported terrain code model: {model}")


def _mean_velocity(z,detail,payload,points=None):
    mean=mean_profile(z,_float(detail,payload,'u_ref',18),_float(detail,payload,'z_ref',10),
                      _float(detail,payload,'z0',.05),str(_value(detail,payload,'mean_profile','loglaw')),
                      _float(detail,payload,'alpha_power',.16))
    if points is not None:
        mu,kq,ki=_terrain_factors(points,np.asarray(z,float),_float(detail,payload,'theta_deg',0),detail,payload)
        mean*=mu
        for i,p in enumerate(points):p.update(Topo_MU=float(mu[i]),Topo_Kq=float(kq[i]),Topo_KI=float(ki[i]))
    return mean


def _wind_spectrum(
    frequencies: np.ndarray,
    z: np.ndarray,
    mean: np.ndarray,
    lu: np.ndarray,
    iu: np.ndarray,
    u_star: float,
    detail: dict,
    payload: dict,
) -> np.ndarray:
    """Direct port of spectrum_u_value in ttl_windfield_generate_case.m."""
    f = np.maximum(np.asarray(frequencies, dtype=float)[:, None], 1.0e-12)
    z_eff = np.maximum(np.asarray(z, dtype=float)[None, :], EPS)
    u_eff = np.maximum(np.asarray(mean, dtype=float)[None, :], 1.0e-6)
    lu_eff = np.asarray(lu, dtype=float)[None, :]
    iu_eff = np.maximum(np.asarray(iu, dtype=float)[None, :], 0.01)
    model = str(_value(detail, payload, "spectrum_u", "kaimal")).strip().lower()
    if model in {"kaimal", "ma2020_kaimal", "ma_kaimal", "kaimal_ma2020"}:
        reduced = f * z_eff / u_eff
        values = (u_star**2 / f) * (200.0 * reduced) / np.power(1.0 + 50.0 * reduced, 5.0 / 3.0)
        values *= (iu_eff*u_eff/max(math.sqrt(6)*u_star,1e-30))**2
    elif model in {"legacy_kaimal", "legacy-kaimal", "typhoon_kaimal", "typhoon-kaimal"}:
        gain = _float(detail, payload, "typhoon_gain", 1.0) if "typhoon" in model else 1.0
        scale = _float(detail, payload, "typhoon_lu_factor", 1.0) if "typhoon" in model else 1.0
        sigma = iu_eff * u_eff
        length = lu_eff * scale
        values = gain * 4.0 * sigma**2 * (length / u_eff) / np.power(1.0 + 6.0 * f * length / u_eff, 5.0 / 3.0)
    elif model in {"von_karman", "von-karman", "vonkarman"}:
        sigma = iu_eff * u_eff
        reduced = f * lu_eff / u_eff
        values = 4.0 * sigma**2 * (lu_eff / u_eff) / np.power(1.0 + 70.8 * reduced**2, 5.0 / 6.0)
    else:
        raise RuntimeError(f"Unsupported longitudinal wind spectrum: {model}")
    return np.where(np.asarray(mean)[None,:]>EPS,np.maximum(values,0.),0.)


def _coherence_distance(points: list[dict], mean: np.ndarray, theta_deg: float, detail: dict, payload: dict) -> tuple[np.ndarray, np.ndarray, str]:
    coords = np.asarray([[point["X"], point["Y"], point["Z"]] for point in points], dtype=float)
    z_rel = np.asarray([point.get("z_rel", point["Z"]) for point in points], dtype=float)
    kind = str(_value(detail, payload, "coherence_type", "davenport_3d_root_coherence")).strip().lower()
    if kind in {"davenport_3d_root_coherence", "davenport_3d_root", "davenport_3d", "davenport", "davenport_weighted_wind_axes"}:
        theta = math.radians(theta_deg)
        longitudinal = coords[:, 0] * math.cos(theta) + coords[:, 1] * math.sin(theta)
        lateral = -coords[:, 0] * math.sin(theta) + coords[:, 1] * math.cos(theta)
        vertical = z_rel if bool(_value(detail, payload, "use_zrel", True)) else coords[:, 2]
        cx = max(_float(detail, payload, "coh_cx", 16.0), 1.0e-6)
        cy = max(_float(detail, payload, "coh_cy", 8.0), 1.0e-6)
        cz = max(_float(detail, payload, "coh_cz", 10.0), 1.0e-6)
        metric = np.sqrt(
            (cx * (lateral[:, None] - lateral[None, :])) ** 2
            + (cy * (longitudinal[:, None] - longitudinal[None, :])) ** 2
            + (cz * (vertical[:, None] - vertical[None, :])) ** 2
        )
        metric_name = "davenport_3d_weighted_wind_axes"
    elif kind in {"ma2020_davenport", "ma_davenport", "davenport_physical", "davenport_physical_3d"}:
        delta = coords[:, None, :] - coords[None, :, :]
        metric = np.linalg.norm(delta, axis=2)
        metric_name = "physical_3d"
    elif kind in {"anisotropic_length_scale", "anisotropic", "anisotropic_exp", "davenport_anisotropic"}:
        theta = math.radians(theta_deg)
        xw = coords[:, 0] * math.cos(theta) + coords[:, 1] * math.sin(theta)
        yw = -coords[:, 0] * math.sin(theta) + coords[:, 1] * math.cos(theta)
        lx = max(_float(detail, payload, "lambda_x", 16.0), 1.0e-6)
        ly = max(_float(detail, payload, "lambda_y", 8.0), 1.0e-6)
        lz = max(_float(detail, payload, "lambda_z", 10.0), 1.0e-6)
        metric = np.sqrt(
            ((xw[:, None] - xw[None, :]) / lx) ** 2
            + ((yw[:, None] - yw[None, :]) / ly) ** 2
            + ((z_rel[:, None] - z_rel[None, :]) / lz) ** 2
        )
        metric_name = "wind_axis_anisotropic"
    else:
        raise ValueError(f"Unsupported wind coherence: {kind}")
    ubar = 0.5 * (mean[:, None] + mean[None, :])
    return metric, np.maximum(ubar, 1.0e-6), metric_name


def _safe_cholesky(matrix: np.ndarray) -> np.ndarray:
    return hermitian_factor(matrix)


def _spectral_fluctuations(
    time: np.ndarray,
    points: list[dict],
    mean: np.ndarray,
    detail: dict,
    payload: dict,
) -> tuple[np.ndarray, dict]:
    """Frequency-by-frequency cross-spectral simulation matching the MATLAB core."""
    count = len(points)
    samples = len(time)
    if samples < 2:
        return np.zeros((samples, count), dtype=float), {}
    dt = float(time[1] - time[0])
    z = np.maximum(np.asarray([point.get("z_rel", point["Z"]) for point in points], dtype=float), 1.0e-6)
    iu,lu,u_star=_normal_wind_statistics(z,mean,detail,payload)
    terrain_ki = np.asarray([float(point.get("Topo_KI", 1.0)) for point in points], dtype=float)
    iu = np.where(mean>EPS,np.maximum(iu*np.maximum(terrain_ki,.01),.001),0.)
    nyquist = 0.5 / dt
    # Ordinary strong-wind fields use the requested 0--10 Hz engineering
    # band.  At dt=0.05 s the Nyquist frequency is exactly 10 Hz.
    fmax = min(max(_float(detail, payload, "fmax", 10.0), 1.0e-9), nyquist)
    period = samples * dt
    df = 1.0 / period
    n_frequency = int(math.floor(fmax / df + 1.0e-10))
    n_frequency = min(n_frequency, _int(detail,payload,"max_nfreq",max(n_frequency,1)))
    if n_frequency < 1:
        raise RuntimeError(f"No valid wind-field frequencies for T={period:g} s, dt={dt:g} s, fmax={fmax:g} Hz")
    frequencies = np.arange(1, n_frequency + 1, dtype=float) * df
    spectra = _wind_spectrum(frequencies, z, mean, lu, iu, u_star, detail, payload)
    metric, ubar, metric_name = _coherence_distance(points, mean, _float(detail, payload, "theta_deg", 0.0), detail, payload)
    alpha = 1.0 if metric_name == "davenport_3d_weighted_wind_axes" else max(_float(detail, payload, "coh_alpha", 16.0), 0.0)
    phases = 2.0 * math.pi * np.random.Generator(
        np.random.MT19937(_int(detail, payload, "seed", 2025))
    ).random((count, n_frequency))
    amplitudes = np.empty((count, n_frequency), dtype=complex)
    for index, frequency in enumerate(frequencies):
        coherence = np.exp(-alpha * frequency * metric / ubar)
        cross_spectrum = np.sqrt(spectra[index, :, None] * spectra[index, None, :]) * coherence
        factor = _safe_cholesky(cross_spectrum)
        amplitudes[:, index] = math.sqrt(2.0 * df) * (factor @ np.exp(1j * phases[:, index]))

    values = np.zeros((count, samples), dtype=float)
    for start in range(0, n_frequency, 256):
        stop = min(start + 256, n_frequency)
        phase = 2.0 * math.pi * frequencies[start:stop, None] * time[None, :]
        values += amplitudes[:, start:stop].real @ np.cos(phase) - amplitudes[:, start:stop].imag @ np.sin(phase)
    values -= np.mean(values, axis=1, keepdims=True)
    values[np.asarray(mean)<=EPS]=0.
    state = {
        "frequencies": frequencies,
        "spectra": spectra,
        "iu": iu,
        "lu": lu,
        "u_star": u_star,
        "distance_metric": metric,
        "ubar": ubar,
        "distance_metric_type": metric_name,
        "alpha": alpha,
    }
    return values.T, state


_WANG_STAGES = {
    "FOVS": (25.0, -2.0, 0.105, "Front Outer Vortex Stage"),
    "FEWS": (60.0, 5.0, 0.180, "Front Eye Wall Stage"),
    "TES": (12.0, -5.0, 0.101, "Typhoon Eye Stage"),
    "BEWS": (55.0, 5.0, 0.150, "Back Eye Wall Stage"),
    "BOVS": (25.0, -2.0, 0.121, "Back Outer Vortex Stage"),
}


def _wang_spectrum(frequencies: np.ndarray, z: np.ndarray, mean: np.ndarray, sigma: np.ndarray, stage: str, z_min: float) -> np.ndarray:
    n = np.maximum(np.asarray(frequencies)[:, None], 1.0e-12)
    reduced = n * np.maximum(z[None, :], z_min) / np.maximum(mean[None, :], 1.0e-6)
    if stage == "FOVS":
        shape = 12.99 * reduced / (2.22 + 132.02 * reduced ** (5.0 / 3.0))
    elif stage == "FEWS":
        shape = 12.24 * reduced / (1.07 + 194.23 * reduced ** (5.0 / 3.0))
    elif stage == "TES":
        shape = 4.0 * reduced / (1.0 + 70.8 * reduced**2) ** (5.0 / 6.0)
    elif stage == "BEWS":
        shape = 16.66 * reduced / (1.72 + 237.24 * reduced ** (5.0 / 3.0))
    elif stage == "BOVS":
        shape = 9.25 * reduced / (1.62 + 92.67 * reduced ** (5.0 / 3.0))
    else:
        raise RuntimeError(f"Unknown Wang typhoon stage: {stage}")
    return np.where(sigma[None,:]>0,np.maximum(sigma[None,:]**2*shape/n,0.),0.)


def _srm_from_spectra(
    frequencies: np.ndarray,
    time: np.ndarray,
    spectra: np.ndarray,
    metric: np.ndarray,
    ubar: np.ndarray,
    seed: int,
) -> np.ndarray:
    df = float(frequencies[1] - frequencies[0]) if len(frequencies) > 1 else float(frequencies[0])
    point_count = spectra.shape[1]
    rng = np.random.Generator(np.random.MT19937(int(seed)))
    amplitudes = np.empty((point_count, len(frequencies)), dtype=complex)
    for index, frequency in enumerate(frequencies):
        coherence = np.exp(-frequency * metric / np.maximum(ubar, 1.0e-6))
        cross = np.sqrt(spectra[index, :, None] * spectra[index, None, :]) * coherence
        factor = _safe_cholesky(cross)
        amplitudes[:, index] = math.sqrt(2.0 * df) * (
            factor @ np.exp(2j * math.pi * rng.random(point_count))
        )
    values = np.zeros((point_count, len(time)), dtype=float)
    for start in range(0, len(frequencies), 256):
        stop = min(start + 256, len(frequencies))
        phase = 2.0 * math.pi * frequencies[start:stop, None] * time[None, :]
        values += amplitudes[:, start:stop].real @ np.cos(phase) - amplitudes[:, start:stop].imag @ np.sin(phase)
    values -= np.mean(values, axis=1, keepdims=True)
    values[np.all(spectra<=0,axis=0)]=0.
    return values.T


def _wang_stage_field(time: np.ndarray, points: list[dict], theta_deg: float, detail: dict, payload: dict) -> tuple[np.ndarray, np.ndarray, dict]:
    """Direct port of the selected-stage path in multistage_typhoon.m."""
    stage = str(_value(detail, payload, "typhoon_stage", "TES")).strip().upper()
    if stage not in _WANG_STAGES:
        raise RuntimeError(f"Unknown Wang typhoon stage: {stage}")
    z = np.asarray([float(point.get("z_rel", point["Z"])) for point in points])
    z_min=EPS
    mean,wm,iu_value,stage_name=_stage_mean(points,z,theta_deg,detail,payload)
    topo_ki=np.asarray([p['Topo_KI'] for p in points])
    sigma_u = iu_value * topo_ki * mean
    sigma_v = _float(detail, payload, "typhoon_iv_ratio", .75) * sigma_u
    sigma_w = _float(detail, payload, "typhoon_iw_ratio", .50) * sigma_u
    fmax = min(_float(detail, payload, "typhoon_fmax", 5.0), 0.5 / (time[1] - time[0]))
    duration = max(float(time[-1] - time[0]), float(time[1] - time[0]))
    df = 1.0 / duration
    n_frequency = min(
        max(1, int(math.floor(fmax / df + 1.0e-10))),
        max(_int(detail, payload, "typhoon_max_nfreq", 4096), 1),
    )
    if fmax < df:raise ValueError('Stage duration is too short for the requested cutoff frequency')
    frequencies = np.arange(1, n_frequency + 1, dtype=float) * df
    theta = math.radians(theta_deg)
    n_wind = np.asarray([math.cos(theta), math.sin(theta), 0.0])
    n_cross = np.asarray([-math.sin(theta), math.cos(theta), 0.0])
    coords = np.asarray([[p["X"], p["Y"], p.get("z_rel", p["Z"])] for p in points], dtype=float)
    cross_coordinate = coords[:, 0] * n_cross[0] + coords[:, 1] * n_cross[1]
    dy = cross_coordinate[:, None] - cross_coordinate[None, :]
    dz = coords[:, None, 2] - coords[None, :, 2]
    cy = _float(detail, payload, "typhoon_cy", 7.0)
    cz = _float(detail, payload, "typhoon_cz", 10.0)
    metric = np.sqrt((cy * dy) ** 2 + (cz * dz) ** 2)
    ubar = 0.5 * (mean[:, None] + mean[None, :])
    spectra_u = _wang_spectrum(frequencies, z, mean, sigma_u, stage, z_min)
    spectra_v = _wang_spectrum(frequencies, z, mean, sigma_v, stage, z_min)
    spectra_w = _wang_spectrum(frequencies, z, mean, sigma_w, stage, z_min)
    base_seed = _int(detail, payload, "typhoon_seed", 2025)
    # The original generator offsets the seed by the selected stage index.
    stage_index = list(_WANG_STAGES).index(stage) + 1
    u = _srm_from_spectra(frequencies, time, spectra_u, metric, ubar, base_seed + 1000 * stage_index + 11)
    v = _srm_from_spectra(frequencies, time, spectra_v, metric, ubar, base_seed + 1000 * stage_index + 22)
    w = _srm_from_spectra(frequencies, time, spectra_w, metric, ubar, base_seed + 1000 * stage_index + 33)
    total_u = mean[None, :] + u
    total_w = np.where(mean[None,:]>EPS,wm+w,0.)
    velocity = total_u[:, :, None] * n_wind + v[:, :, None] * n_cross
    velocity[:, :, 2] = total_w
    state = {
        "stage": stage,
        "stage_name": stage_name,
        "frequencies": frequencies,
        "spectra": spectra_u,
        "iu": np.divide(sigma_u,mean,out=np.zeros_like(mean),where=mean>EPS),
        "lu": np.zeros(len(points)),
        "u_star": float("nan"),
        "distance_metric": metric,
        "ubar": ubar,
        "distance_metric_type": "wang_stage_cy_cz",
        "alpha": 1.0,
        "cy": cy,
        "cz": cz,
        "mean": mean,
        "mean_w": np.full(len(points), wm),
        "fluctuation_u": u,
        "total_u": total_u,
        "v": v,
        "total_w": total_w,
    }
    return velocity, mean, state


_QIN_IU = {"FOVR": 0.105, "FEWR": 0.130, "ECR": 0.101, "BEWR": 0.100, "BOVR": 0.121}


def _read_holland_track(detail: dict, payload: dict) -> dict | None:
    if str(_value(detail, payload, "holland_track_mode", "straight")).strip().lower() != "csv":
        return None
    path = Path(str(_value(detail, payload, "holland_track_csv", ""))).expanduser()
    if not io_path(path).is_file():
        raise RuntimeError(f"Holland track CSV does not exist: {path}")
    data = np.genfromtxt(io_path(path), delimiter=",", names=True, dtype=None, encoding="utf-8-sig")
    if data.size == 0 or not data.dtype.names:
        raise RuntimeError("Holland track CSV is empty or has no header")
    data = np.atleast_1d(data)
    names = {name.lower(): name for name in data.dtype.names}

    def column(candidates: tuple[str, ...], default=None) -> np.ndarray:
        selected = next((names[name.lower()] for name in candidates if name.lower() in names), None)
        if selected is None:
            if default is None:
                raise RuntimeError(f"Holland track CSV is missing column: {candidates[0]}")
            return np.full(len(data), float(default), dtype=float)
        return np.asarray(data[selected], dtype=float).reshape(-1)

    result = {
        "time": column(("time_s", "time", "t")),
        "x": column(("center_x_m", "center_x", "x")),
        "y": column(("center_y_m", "center_y", "y")),
        "pc": column(("pc_hpa", "pchpa", "pc"), _float(detail, payload, "holland_pc_hpa", 940.0)),
        "vf": column(("vfmax_kmh", "forwardspeedkmh", "vf"), _float(detail, payload, "holland_forward_speed_kmh", 24.0)),
        "lat": column(("lat_deg", "latitudedeg", "lat"), _float(detail, payload, "holland_latitude_deg", 22.0)),
    }
    order = np.argsort(result["time"])
    for key in result:
        result[key] = result[key][order]
    if len(result["time"]) < 2 or np.any(np.diff(result["time"]) <= 0.0):
        raise RuntimeError("Holland track CSV requires at least two strictly increasing time points")
    return result


def _holland_track_state(t_sec: float, detail: dict, payload: dict, track: dict | None) -> dict:
    direction_deg = _float(detail, payload, "holland_track_direction_deg", 0.0)
    fallback_unit = np.asarray([math.cos(math.radians(direction_deg)), math.sin(math.radians(direction_deg))])
    if track is None:
        speed = _float(detail, payload, "holland_forward_speed_kmh", 24.0)
        center = _vector2(detail, payload, "holland_center0_xy", (-200000.0, -80000.0))
        center = center + (speed / 3.6) * t_sec * fallback_unit
        return {
            "center": center,
            "pc": _float(detail, payload, "holland_pc_hpa", 940.0),
            "vf": speed,
            "lat": _float(detail, payload, "holland_latitude_deg", 22.0),
            "unit": fallback_unit,
        }
    time = track["time"]
    if len(time)<2 or np.any(np.diff(time)<=0):
        raise ValueError("Holland CSV needs at least two strictly increasing time samples")
    nearest = int(np.clip(np.searchsorted(time,t_sec,side="right")-1,0,len(time)-2))
    adjacent = nearest + 1
    dxy = np.asarray([track["x"][adjacent] - track["x"][nearest], track["y"][adjacent] - track["y"][nearest]])
    unit = dxy / np.linalg.norm(dxy) if np.linalg.norm(dxy) > 1.0e-12 else fallback_unit
    return {
        "center": np.asarray([np.interp(t_sec, time, track["x"]), np.interp(t_sec, time, track["y"])]),
        "pc": float(np.interp(t_sec, time, track["pc"])),
        "vf": float(np.interp(t_sec, time, track["vf"])),
        "lat": float(np.interp(t_sec, time, track["lat"])),
        "unit": unit,
        "coordinate_speed_kmh":float(np.linalg.norm(dxy)/(time[adjacent]-time[nearest])*3.6),
        "speed_source":"vf_column_kmh",
        "vf_difference_kmh":float(np.interp(t_sec,time,track["vf"])-np.linalg.norm(dxy)/(time[adjacent]-time[nearest])*3.6),
    }


def _holland_site_wind(site_xy: np.ndarray, track_state: dict, detail: dict, payload: dict) -> dict:
    radial = site_xy - track_state["center"]
    radius = max(float(np.linalg.norm(radial)), 1000.0)
    er = radial / radius
    if str(_value(detail, payload, "holland_rotation", "ccw")).strip().lower() == "cw":
        tangential = np.asarray([er[1], -er[0]])
    else:
        tangential = np.asarray([-er[1], er[0]])
    rmax_km = 51.6 * math.exp(-0.022 * track_state["vf"] + 0.028 * track_state["lat"])
    holland_b = max(1.881 - 0.006 * rmax_km - 0.013 * track_state["lat"], 0.20)
    rmax = rmax_km * 1000.0
    ratio_b = (rmax / radius) ** holland_b
    rho = max(_float(detail, payload, "rho_air", 1.225), 1.0e-9)
    pressure_term = (
        ((_float(detail, payload, "holland_pn_hpa", 1010.0) - track_state["pc"]) * 100.0 * holland_b / rho)
        * ratio_b * math.exp(-ratio_b)
    )
    coriolis = 2.0 * 7.2921159e-5 * math.sin(math.radians(track_state["lat"]))
    vg = max(math.sqrt(max(pressure_term + (radius * coriolis / 2.0) ** 2, 0.0)) - radius * coriolis / 2.0, 0.0)
    surface = _float(detail, payload, "holland_surface_factor", 0.80) * vg
    vector = surface * tangential
    if _bool(detail, payload, "holland_include_forward_speed", True):
        vector = vector + (track_state["vf"] / 3.6) * track_state["unit"]
    speed10 = float(np.linalg.norm(vector))
    unit = vector / speed10 if speed10 > 1.0e-9 else track_state["unit"]
    return {
        "speed10": speed10,
        "unit": unit,
        "theta_deg": math.degrees(math.atan2(unit[1], unit[0])) % 360.0,
        "radius": radius,
        "rmax": rmax,
        "rmax_km": rmax_km,
        "b": holland_b,
        "vg": vg,
        "surface": surface,
    }


def _qin_region(site_xy: np.ndarray, track_state: dict, rmax: float) -> str:
    radial = site_xy - track_state["center"]
    radius = float(np.linalg.norm(radial))
    front = float(np.dot(radial, track_state["unit"])) >= 0.0
    if radius <= 0.5 * rmax:
        return "ECR"
    if radius <= 1.5 * rmax:
        return "FEWR" if front else "BEWR"
    return "FOVR" if front else "BOVR"


def _qin_spectrum(
    frequencies: np.ndarray,
    z: np.ndarray,
    mean: np.ndarray,
    sigma: np.ndarray,
    region: str,
    detail: dict,
    payload: dict,
) -> np.ndarray:
    n = np.maximum(np.asarray(frequencies, dtype=float)[:, None], 1.0e-12)
    z_eff = np.maximum(z[None, :], EPS)
    u_eff = np.maximum(mean[None, :], 1.0e-6)
    sigma = np.maximum(sigma[None, :], 1.0e-9)
    if region == "ECR":
        length = _float(detail, payload, "holland_ecr_integral_scale", 120.0)
        result = 4.0 * sigma**2 * (length / u_eff) / (1.0 + 6.0 * n * length / u_eff) ** (5.0 / 3.0)
    else:
        reduced = n * z_eff / u_eff
        if region == "FOVR":
            shape = 12.99 * reduced / (2.22 + 132.02 * reduced ** (5.0 / 3.0))
        elif region == "FEWR":
            shape = 12.24 * reduced / (1.07 + 194.23 * reduced ** (5.0 / 3.0))
        elif region == "BEWR":
            shape = 16.66 * reduced / (1.72 + 237.24 * reduced ** (5.0 / 3.0))
        elif region == "BOVR":
            shape = 9.25 * reduced / (1.62 + 92.67 * reduced ** (5.0 / 3.0))
        else:
            raise RuntimeError(f"Unknown Qin typhoon region: {region}")
        result = sigma**2 * shape / n
    return np.maximum(result, 1.0e-16)


def _qin_transverse_spectrum(
    frequencies: np.ndarray,
    z: np.ndarray,
    mean: np.ndarray,
    sigma_u: np.ndarray,
    sigma_v: np.ndarray,
    region: str,
    detail: dict,
    payload: dict,
) -> np.ndarray:
    frequency = np.asarray(frequencies, dtype=float)
    delta = np.maximum(0.02 * frequency, 1.0e-4)
    lower = np.maximum(frequency - delta, 1.0e-8)
    upper = frequency + delta
    base = _qin_spectrum(frequency, z, mean, sigma_u, region, detail, payload)
    derivative = (
        _qin_spectrum(upper, z, mean, sigma_u, region, detail, payload)
        - _qin_spectrum(lower, z, mean, sigma_u, region, detail, payload)
    ) / (upper - lower)[:, None]
    result = _float(detail, payload, "holland_km_transverse", 0.28) * (base - frequency[:, None] * derivative)
    scale = np.maximum(sigma_v, 1.0e-9) / np.maximum(0.75 * sigma_u, 1.0e-9)
    return np.maximum(result * scale[None, :] ** 2, 1.0e-16)


def _holland_windows(total: float, window: float, ramp: float, dt: float) -> list[tuple[float, float]]:
    step = max(window - ramp, dt)
    starts = list(np.arange(0.0, max(total, dt), step))
    starts = [value for value in starts if value < total - 1.0e-9] or [0.0]
    if starts[-1] + window < total:
        starts.append(max(0.0, total - window))
    unique = list(dict.fromkeys(round(value, 12) for value in starts))
    return [(value, min(value + window, total)) for value in unique]


def _holland_taper(local_time: np.ndarray, duration: float, ramp: float, ramp_up: bool, ramp_down: bool) -> np.ndarray:
    weight = np.ones_like(local_time)
    if ramp <= 0.0:
        return weight
    if ramp_up:
        selected = local_time < ramp
        xi = np.clip(local_time[selected] / ramp, 0.0, 1.0)
        weight[selected] = 0.5 * (1.0 - np.cos(math.pi * xi))
    if ramp_down:
        remaining = duration - local_time
        selected = remaining < ramp
        xi = np.clip(remaining[selected] / ramp, 0.0, 1.0)
        weight[selected] = np.minimum(weight[selected], 0.5 * (1.0 - np.cos(math.pi * xi)))
    return weight


def _holland_track_field(
    time: np.ndarray,
    points: list[dict],
    detail: dict,
    payload: dict,
) -> tuple[np.ndarray, np.ndarray, dict]:
    """Direct Python port of the windowed SRM route in holland_track.m."""
    point_count = len(points)
    sample_count = len(time)
    # This is an explicit in-memory WebUI path because INP generation also needs all time samples.
    if point_count * sample_count > 120_000_000:
        required_gib = point_count * sample_count * 8.0 * 7.0 / (1024.0**3)
        raise RuntimeError(
            f"Holland history requires about {required_gib:.1f} GiB before INP writing. "
            "Reduce total duration, increase dt, or reduce equivalent load points."
        )
    coords = np.asarray([[point["X"], point["Y"], point["Z"]] for point in points], dtype=float)
    z_rel = np.asarray([point.get("z_rel", point["Z"]) for point in points], dtype=float)
    site_xy = np.mean(coords[:, :2], axis=0)
    track = _read_holland_track(detail, payload)
    total = float(time[-1]) if len(time) else 0.0
    dt = float(time[1] - time[0])
    window_sec = max(_float(detail, payload, "holland_window_sec", 600.0), dt)
    ramp_sec = min(max(_float(detail, payload, "holland_ramp_sec", 60.0), 0.0), 0.5 * window_sec)
    fmax_user = _float(detail, payload, "holland_fmax", 5.0)
    max_nfreq = max(_int(detail, payload, "holland_max_nfreq", 4096), 16)
    base_seed = _int(detail, payload, "holland_seed", 2025)
    total_u = np.zeros((sample_count, point_count), dtype=float)
    cross_v = np.zeros_like(total_u)
    vertical_w = np.zeros_like(total_u)
    velocity = np.zeros((sample_count, point_count, 3), dtype=float)
    weight_sum = np.zeros(sample_count, dtype=float)
    mean_velocity_sum = np.zeros_like(velocity)
    target_variance_sum = np.zeros_like(velocity)
    raw_variance_sum = np.zeros_like(velocity)
    rows = []
    representative = None
    for window_index, (start, end) in enumerate(_holland_windows(total, window_sec, ramp_sec, dt), start=1):
        indices = np.flatnonzero((time >= start - 1.0e-9) & (time <= end + 1.0e-9))
        if indices.size == 0:
            continue
        local_time = time[indices] - start
        weights = _holland_taper(local_time, end - start, ramp_sec, start > 0.0, end < total)
        track_state = _holland_track_state(0.5 * (start + end), detail, payload, track)
        mean,mean_wind,region,iu_value,topo_mu,topo_kq,topo_ki=_holland_mean(points,z_rel,site_xy,track_state,detail,payload)
        sigma_u = iu_value * topo_ki * mean
        sigma_v = _float(detail, payload, "holland_iv_ratio", .75) * sigma_u
        sigma_w = _float(detail, payload, "holland_iw_ratio", .50) * sigma_u
        fmax = min(fmax_user, 0.5 / dt)
        period = max(float(local_time[-1] - local_time[0]), dt)
        df = 1.0 / period
        n_frequency = min(max(1, int(math.floor(fmax / df + 1.0e-10))), max_nfreq)
        if fmax < df:raise ValueError('Typhoon window is too short for the requested cutoff frequency')
        frequencies = np.arange(1, n_frequency + 1, dtype=float) * df
        n_wind = np.asarray([mean_wind["unit"][0], mean_wind["unit"][1], 0.0])
        n_cross = np.asarray([-mean_wind["unit"][1], mean_wind["unit"][0], 0.0])
        cross_coordinate = coords[:, 0] * n_cross[0] + coords[:, 1] * n_cross[1]
        dy = cross_coordinate[:, None] - cross_coordinate[None, :]
        dz = z_rel[:, None] - z_rel[None, :]
        cy = _float(detail, payload, "holland_cy", 7.0)
        cz = _float(detail, payload, "holland_cz", 10.0)
        metric = np.sqrt((cy * dy) ** 2 + (cz * dz) ** 2)
        ubar = 0.5 * (mean[:, None] + mean[None, :])
        spectrum_u = _qin_spectrum(frequencies, z_rel, mean, sigma_u, region, detail, payload)
        spectrum_v = _qin_transverse_spectrum(frequencies, z_rel, mean, sigma_u, sigma_v, region, detail, payload)
        spectrum_w = _qin_spectrum(frequencies, z_rel, mean, sigma_w, region, detail, payload)
        u = _srm_from_spectra(frequencies, local_time, spectrum_u, metric, ubar, base_seed + 1000 * window_index + 11)
        v = _srm_from_spectra(frequencies, local_time, spectrum_v, metric, ubar, base_seed + 1000 * window_index + 22)
        w = _srm_from_spectra(frequencies, local_time, spectrum_w, metric, ubar, base_seed + 1000 * window_index + 33)
        ut = mean[None, :] + u
        window_velocity = ut[:, :, None] * n_wind + v[:, :, None] * n_cross
        window_velocity[:, :, 2] = w
        weighted = weights[:, None]
        total_u[indices] += ut * weighted
        cross_v[indices] += v * weighted
        vertical_w[indices] += w * weighted
        velocity[indices] += window_velocity * weights[:, None, None]
        window_mean = mean[None,:,None]*n_wind
        mean_velocity_sum[indices] += window_mean*weights[:,None,None]
        # Global-component variances for independent u/v/w window processes.
        component_variance = (np.sum(spectrum_u,axis=0)[:,None]*df*n_wind**2
                              + np.sum(spectrum_v,axis=0)[:,None]*df*n_cross**2)
        component_variance[:,2] = np.sum(spectrum_w,axis=0)*df
        target_variance_sum[indices] += component_variance*weights[:,None,None]
        raw_variance_sum[indices] += component_variance*weights[:,None,None]**2
        weight_sum[indices] += weights
        row = {
            "window_id": window_index,
            "start_s": start,
            "end_s": end,
            "center_s": 0.5 * (start + end),
            "center_x_m": float(track_state["center"][0]),
            "center_y_m": float(track_state["center"][1]),
            "pc_hpa": float(track_state["pc"]),
            "vfmax_kmh": float(track_state["vf"]),
            "lat_deg": float(track_state["lat"]),
            "Rmax_km": float(mean_wind["rmax_km"]),
            "Bh": float(mean_wind["b"]),
            "mean_speed10_mps": float(mean_wind["speed10"]),
            "wind_dir_deg": float(mean_wind["theta_deg"]),
            "region": region,
            "Iu": iu_value,
            "nfreq": n_frequency,
            "requested_fmax":fmax_user,"actual_fmax":float(frequencies[-1]),"df":df,"Nyquist":.5/dt,
            "track_coordinate_speed_kmh":track_state.get("coordinate_speed_kmh"),
            "track_vf_difference_kmh":track_state.get("vf_difference_kmh"),
        }
        row["point_mean_u"]=mean.tolist()
        row["point_ki"]=topo_ki.tolist()
        rows.append(row)
        if representative is None or abs(row["center_s"] - 0.5 * total) < abs(representative[0]["center_s"] - 0.5 * total):
            representative = (row, frequencies, spectrum_u, metric, ubar, mean, iu_value, topo_mu, topo_kq, topo_ki)
    if np.any(weight_sum <= 1.0e-12):
        raise RuntimeError("Holland cosine windows do not cover the complete time axis")
    total_u /= weight_sum[:, None]
    cross_v /= weight_sum[:, None]
    vertical_w /= weight_sum[:, None]
    velocity /= weight_sum[:, None, None]
    window_mean = mean_velocity_sum/weight_sum[:,None,None]
    correction = overlap_variance_correction(weight_sum[:,None,None],target_variance_sum,raw_variance_sum)
    velocity = window_mean+(velocity-window_mean)*correction
    # Export corrected components; mean is weighted normally, not variance-normalized.
    mean_direction = window_mean/np.maximum(np.linalg.norm(window_mean,axis=2,keepdims=True),1e-24)
    total_u = np.sum(velocity*mean_direction,axis=2)
    cross_v = -velocity[:,:,0]*mean_direction[:,:,1]+velocity[:,:,1]*mean_direction[:,:,0]
    vertical_w = velocity[:,:,2]
    row, frequencies, spectrum_u, metric, ubar, representative_mean, iu_value, topo_mu, topo_kq, topo_ki = representative
    for index, point in enumerate(points):
        point["Topo_MU"] = float(topo_mu[index])
        point["Topo_Kq"] = float(topo_kq[index])
        point["Topo_KI"] = float(topo_ki[index])
    state = {
        "stage": "",
        "holland": True,
        "frequencies": frequencies,
        "spectra": spectrum_u,
        "iu": np.where(representative_mean>EPS,np.full(point_count,iu_value)*topo_ki,0.),
        "lu": np.zeros(point_count),
        "u_star": float("nan"),
        "distance_metric": metric,
        "ubar": ubar,
        "distance_metric_type": "qin_holland_cy_cz",
        "alpha": 1.0,
        "cy": _float(detail, payload, "holland_cy", 7.0),
        "cz": _float(detail, payload, "holland_cz", 10.0),
        "mean": np.mean(total_u, axis=0),
        "fluctuation_u": total_u - np.mean(total_u, axis=0, keepdims=True),
        "total_u": total_u,
        "v": cross_v,
        "total_w": vertical_w,
        "representative_region": row["region"],
        "representative_theta_deg": row["wind_dir_deg"],
        "window_rows": rows,
        "mean_u_time": np.linalg.norm(window_mean,axis=2),
        "representative_mean": representative_mean,
    }
    return velocity, np.mean(total_u, axis=0), state


def _read_numeric_table(path: Path) -> np.ndarray:
    delimiter = ","
    first = next((line for line in io_path(path).read_text(encoding="utf-8-sig", errors="replace").splitlines() if line.strip()), "")
    if "," not in first:
        delimiter = None
    first_cells = first.split(",") if delimiter == "," else first.split()
    has_header = False
    for cell in first_cells:
        try:
            float(cell.strip())
        except (TypeError, ValueError):
            has_header = True
            break
    data = np.genfromtxt(
        io_path(path),
        delimiter=delimiter,
        skip_header=1 if has_header else 0,
        dtype=float,
        encoding="utf-8-sig",
    )
    if data.ndim == 1:
        data = data.reshape(1, -1)
    if data.size == 0:
        raise RuntimeError(f"CFD velocity file contains invalid numeric data: {path}")
    finite_rows = np.all(np.isfinite(data), axis=1)
    if not np.all(finite_rows):
        first_bad = int(np.flatnonzero(~finite_rows)[0])
        trailing_bad = int(data.shape[0] - first_bad)
        if first_bad <= 0 or trailing_bad > 10 or np.any(finite_rows[first_bad:]):
            raise RuntimeError(f"CFD velocity file contains invalid numeric data: {path}")
        data = data[:first_bad]
    return data


def _write_matrix(path: Path, time: np.ndarray, values: np.ndarray, prefix: str) -> None:
    header = "time," + ",".join(f"{prefix}_{index + 1}" for index in range(values.shape[1]))
    np.savetxt(io_path(path), np.column_stack((time, values)), delimiter=",", header=header, comments="", fmt="%.12g")


def _write_vector_matrix(path: Path, time: np.ndarray, values: np.ndarray) -> None:
    flat = values.reshape(values.shape[0], -1)
    columns = []
    for index in range(values.shape[1]):
        columns.extend((f"P{index + 1}_Fx", f"P{index + 1}_Fy", f"P{index + 1}_Fz"))
    np.savetxt(
        io_path(path), np.column_stack((time, flat)), delimiter=",",
        header="time," + ",".join(columns), comments="", fmt="%.12g",
    )


def _write_wind_point_summary(
    path: Path,
    points: list[dict],
    mean: np.ndarray,
    state: dict,
) -> None:
    fields = list(_FORCE_POINT_FIELDS) + [
        "U_mean", "MeanU", "Iu", "Lu", "Topo_MU", "Topo_Kq", "Topo_KI",
    ]
    rows=[]
    if True:
        for index, point in enumerate(points):
            row = dict(point)
            row.update({
                "U_mean": float(mean[index]),
                "MeanU": float(mean[index]),
                "Iu": float(state["iu"][index]),
                "Lu": float(state["lu"][index]),
                "z_rel": float(point.get("z_rel", point["Z"])),
                "Topo_MU": float(point.get("Topo_MU", 1.0)),
                "Topo_Kq": float(point.get("Topo_Kq", 1.0)),
                "Topo_KI": float(point.get("Topo_KI", 1.0)),
            })
            rows.append(row)
    write_points(path,rows,fields)


def _wind_validation_metrics(fluctuations, dt, state):
    from ..services.wind_result_diagnostics import generation_summary
    return generation_summary(fluctuations,dt,state)


def _numeric_vector(raw, fallback: list[float]) -> np.ndarray:
    if raw is None or isinstance(raw,str) and raw=="":
        return np.asarray(fallback,dtype=float)
    if isinstance(raw, str):
        text = raw.strip()
        if text.startswith("[") and text.endswith("]"):
            text = text[1:-1].strip()
        tokens = [item for item in re.split(r"[\s,;]+",text) if item]
        if not tokens or any(_NUMBER_PATTERN.fullmatch(item) is None for item in tokens):
            raise ValueError("Aerodynamic interpolation table contains invalid numeric tokens")
        values = [float(item) for item in tokens]
    elif isinstance(raw, (list, tuple, np.ndarray)):
        try:
            values = [float(item) for item in raw]
        except (TypeError, ValueError) as exc:
            raise ValueError("Invalid aerodynamic interpolation table") from exc
    else:
        values = []
    if not values or not all(math.isfinite(value) for value in values):
        raise ValueError("Aerodynamic interpolation table must contain finite numbers")
    return np.asarray(values, dtype=float)


def _linear_interp_extrap(x: float, x_values: np.ndarray, y_values: np.ndarray) -> float:
    order = np.argsort(x_values)
    xs = x_values[order]
    ys = y_values[order]
    if len(xs) < 2 or len(xs) != len(ys):
        return 0.0
    if x < xs[0]:
        slope = (ys[1] - ys[0]) / max(xs[1] - xs[0], 1.0e-12)
        return float(ys[0] + slope * (x - xs[0]))
    if x > xs[-1]:
        slope = (ys[-1] - ys[-2]) / max(xs[-1] - xs[-2], 1.0e-12)
        return float(ys[-1] + slope * (x - xs[-1]))
    return float(np.interp(x, xs, ys))


def _cfd_aerodynamic_properties(
    points: list[dict], detail: dict, payload: dict
) -> tuple[np.ndarray, dict]:
    phi_table = _numeric_vector(
        _value(detail, payload, "tower_leeward_phi_table", "[0.10 0.20 0.30 0.40 0.50 0.60]"),
        [0.10, 0.20, 0.30, 0.40, 0.50, 0.60],
    )
    eta_table = _numeric_vector(
        _value(detail, payload, "tower_leeward_eta_table", "[1.00 0.85 0.66 0.50 0.33 0.15]"),
        [1.00, 0.85, 0.66, 0.50, 0.33, 0.15],
    )
    if len(phi_table) != len(eta_table) or len(phi_table) < 2:
        raise ValueError("phi/eta tables must have equal length and at least two rows")
    if np.any(np.diff(phi_table)<=0) or np.any(phi_table<0) or np.any(phi_table>1) or np.any(eta_table<0):
        raise ValueError("phi must increase within [0,1]; eta must be nonnegative")
    phi = _float(detail, payload, "tower_leeward_phi", 0.20)
    if not phi_table[0]<=phi<=phi_table[-1]:
        raise ValueError("tower_leeward_phi lies outside the supplied interpolation table")
    eta = max(_linear_interp_extrap(phi, phi_table, eta_table), 0.0)
    parameters = {
        "rho_air": _float(detail, payload, "rho_air", 1.225),
        "tower_shape_coeff": _float(detail, payload, "tower_shape_coeff", 1.30),
        "tower_leeward_phi": phi,
        "tower_leeward_eta": eta,
        "gust_tower": _float(detail, payload, "gust_tower", 1.0),
        "gust_conductor": _float(detail, payload, "gust_conductor", 1.0),
        "gust_ground": _float(detail, payload, "gust_ground", 1.0),
        "gust_insulator": _float(detail, payload, "gust_insulator", 1.0),
        "conductor_cd": _float(detail, payload, "conductor_cd", 1.0),
        "small_diameter_cd": _float(detail, payload, "small_diameter_cd", 1.2),
        "ground_cd": _float(detail, payload, "ground_cd", 1.2),
        "insulator_cd": _float(detail, payload, "insulator_cd", 1.2),
        "small_diameter_limit_m": _float(detail, payload, "small_diameter_limit_m", 0.015),
    }
    parameters["tower_effective_cd"] = parameters["tower_shape_coeff"] * (1.0 + eta)
    for key in parameters:
        if not math.isfinite(parameters[key]) or parameters[key]<0:
            raise ValueError("Invalid aerodynamic parameter: "+key)
    area_cd = np.zeros(len(points), dtype=float)
    for index, point in enumerate(points):
        type_name = str(point.get("type_name") or "").upper()
        diameter = max(float(point.get("diameter_eq") or 0.0), 0.0)
        if type_name == "TOWER":
            cd = parameters["tower_effective_cd"]
            factor = parameters["gust_tower"]
        elif type_name == "CONDUCTOR":
            is_small = diameter > 0.0 and diameter < parameters["small_diameter_limit_m"]
            cd = parameters["small_diameter_cd"] if is_small else parameters["conductor_cd"]
            factor = parameters["gust_conductor"]
        elif type_name == "GROUND":
            cd = parameters["ground_cd"]
            factor = parameters["gust_ground"]
        elif type_name == "INSULATOR":
            cd = parameters["insulator_cd"]
            factor = parameters["gust_insulator"]
        else:
            cd = max(float(point.get("Cd_default") or 1.0), 0.0)
            factor = max(float(point.get("load_factor") or 1.0), 0.0)
        point["Cd_default"] = float(cd)
        point["load_factor"] = float(factor)
        point["effective_cd"] = float(cd * factor)
        area_cd[index] = max(float(point.get("A_proj") or 0.0), 0.0) * cd * factor
    return area_cd, parameters


def _aerodynamic_properties(points, detail, payload):
    parameters=str(_value(detail,payload,"aerodynamic_parameter_set","member_area_research_approximation"))
    if parameters=="code_equivalent_parameters":
        return _cfd_aerodynamic_properties(points,detail,payload)
    if parameters!="member_area_research_approximation":
        raise ValueError("Unsupported aerodynamic_parameter_set: "+parameters)
    coefficients=[]
    for point in points:
        kind=point["type_name"]
        if kind=="TOWER":
            section=str(point.get("section_type","")).upper()
            key="tower_angle_cd" if "ANGLE" in section else "tower_round_cd" if any(token in section for token in ("CIRC","PIPE","ROUND")) else "tower_default_cd"
            cd=_float(detail,payload,key,float(point["Cd_default"]))
        else:
            key={"CONDUCTOR":"conductor_cd","GROUND":"ground_cd","INSULATOR":"insulator_cd"}.get(kind)
            if key is None:raise ValueError("Unsupported load-point aerodynamic role: "+str(kind))
            if kind=="CONDUCTOR" and 0<float(point.get("diameter_eq",0))<_float(detail,payload,"small_diameter_limit_m",.015):
                key="small_diameter_cd"
            cd=_float(detail,payload,key,float(point["Cd_default"]))
        factor=_float(detail,payload,{"TOWER":"gust_tower","CONDUCTOR":"gust_conductor","GROUND":"gust_ground","INSULATOR":"gust_insulator"}[kind],1)
        if cd<0 or factor<0:raise ValueError("Cd and load multipliers must be nonnegative")
        point.update(Cd_default=cd,load_factor=factor,effective_cd=cd*factor)
        coefficients.append(float(point["A_proj"])*cd*factor)
    return np.asarray(coefficients),None


def _cfd_velocity_for_force(velocity: np.ndarray, points: list[dict], load_mode: str) -> np.ndarray:
    adjusted = np.asarray(velocity, dtype=float).copy()
    for index, point in enumerate(points):
        type_name = str(point.get("type_name") or "").upper()
        if type_name == "TOWER" and load_mode == "code_equivalent_instant_horizontal":
            adjusted[:, index, 2] = 0.0
            continue
        if type_name not in {"CONDUCTOR", "GROUND", "INSULATOR"}:
            continue
        tangent = np.asarray([
            float(point.get("tau_x") or 0.0),
            float(point.get("tau_y") or 0.0),
            float(point.get("tau_z") or 0.0),
        ], dtype=float)
        tangent_norm = float(np.linalg.norm(tangent))
        if tangent_norm <= 1.0e-12:
            continue
        tangent /= tangent_norm
        projection = adjusted[:, index, :] @ tangent
        adjusted[:, index, :] -= projection[:, None] * tangent[None, :]
    return adjusted


def _upsample_cfd_velocity(time, velocity, oversample_factor):
    from scipy.interpolate import interp1d
    dt = float(np.median(np.diff(time))) / oversample_factor
    work_time = time_axis(float(time[-1]), dt)
    # Decimal sample spacing can put the last product a few ulps beyond the
    # input interval. Use the actual endpoint; never extrapolate CFD samples.
    work_time[-1] = time[-1]
    return work_time, interp1d(time, velocity, axis=0, kind="linear")(work_time), dt


def generate_wind_load(
    case_json: str | Path,
    output_dir: str | Path,
    payload: dict,
    *,
    cfd_path: str | Path | None = None,
    point_source_path: str | Path | None = None,
) -> dict:
    velocity_only = payload.get("generation_mode")=="wind_velocity"
    config = MultiTowerConfig.from_json(str(case_json))
    detail = payload.get("wind_detail") or payload.get("windDetail") or {}
    if not isinstance(detail, dict):
        raise ValueError("wind_detail must be an object")
    if cfd_path is not None:detail={**detail,"source_type":"cfd_velocity"}
    from .terrain_catalog import validate_direction
    validate_direction(detail,payload)
    detail = normalize_wind_detail(detail, edition=payload.get("edition", "FYP"))
    if not detail.get("seed_resolved"):detail=resolve_seed(detail)
    if not velocity_only and str(_value(detail,payload,"load_formula","full_quadratic"))!="full_quadratic":
        raise ValueError("Unsupported wind load_formula: only full_quadratic is implemented")
    for key in ("dt","z_ref","z0","kappa","u_ref","lambda_x","lambda_y","lambda_z"):
        if key in detail and (not math.isfinite(float(detail[key])) or float(detail[key])<=0):
            raise ValueError(key+" must be positive and finite")
    for key in ("coh_cx","coh_cy","coh_cz","coh_alpha","iu_ref") + (() if velocity_only else ("rho_air",)):
        if key in detail and (not math.isfinite(float(detail[key])) or float(detail[key])<0):
            raise ValueError(key+" must be nonnegative and finite")
    if not velocity_only and detail.get("aerodynamic_model") not in (None,"member_area_research_approximation","code_equivalent_parameters"):
        raise ValueError("Unsupported production aerodynamic model; complete per-member orientation/section model is not implemented")
    theta = _float(detail, payload, "theta_deg", config.wind_dir_deg)
    requested_tag = safe_name(str(payload.get("wind_case_tag") or "").strip())
    tag = requested_tag or (theta_tag(theta) if cfd_path is None else "cfd")
    ne_per_group = max(_int(detail, payload, "ne_per_group", 6), 1)
    if point_source_path is not None:
        points = read_force_points(point_source_path)
        terrain_height_model = "source_force_point_geometry"
        if cfd_path is None:
            route=[dict(x=p.x,y=p.y,z=p.z,kind=p.kind) for p in config.chain_points]
            validate_wire_clearance(points,terrain_from_detail(detail,payload),route)
            terrain_height_model=_attach_relative_heights(points,config,detail,payload)
    else:
        _, points = build_force_points(config, ne_per_group)
        route=[dict(x=p.x,y=p.y,z=p.z,kind=p.kind) for p in config.chain_points]
        terrain=terrain_from_detail(detail,payload)
        if cfd_path is None:
            points=refine_terrain_wire_groups(points,terrain,route)
            validate_wire_clearance(points,terrain,route)
            terrain_height_model = _attach_relative_heights(points, config, detail, payload)
        else:
            for p in points:p.update(h_terrain=0.,z_rel=max(float(p['Z']),0.))
            terrain_height_model='geometry_only_cfd' 
    output_dir = Path(output_dir)
    io_path(output_dir).mkdir(parents=True, exist_ok=True)
    (io_path(output_dir/"resolved_wind_parameters.json")).write_text(json.dumps({k:v for k,v in detail.items() if not k.startswith("_")},ensure_ascii=False,indent=2),encoding="utf-8")

    point_count = len(points)
    cfd_source_point_file = ""
    cfd_parameters = None
    if cfd_path is not None:
        table = _read_numeric_table(Path(cfd_path))
        if table.shape[1] != 1 + 3 * point_count:
            raise RuntimeError(
                f"CFD velocity point count {(table.shape[1] - 1) // 3} does not match force point count {point_count}"
            )
        time = table[:, 0]
        velocity = table[:, 1:].reshape(len(time), point_count, 3)
        if len(time) < 2 or not np.all(np.isfinite(table)) or time[0] != 0 or np.any(np.diff(time) <= 0.0):
            raise RuntimeError("CFD time column must be strictly increasing")
        dt = float(np.median(np.diff(time)))
        if not np.allclose(np.diff(time),dt,rtol=1e-7,atol=1e-10):
            raise ValueError("CFD antialias route requires uniform samples starting at 0 s")
        output_dt = dt
        oversample_factor = _int(detail,payload,"oversample_factor",4)
        if oversample_factor < 2:
            raise ValueError("oversample_factor must be >= 2")
        time, velocity, dt = _upsample_cfd_velocity(time, velocity, oversample_factor)
        source_type = "cfd_velocity"
        load_mode = str(_value(
            detail, payload, "cfd_load_mode", "code_equivalent_instant_horizontal"
        )).strip().lower()
        if load_mode not in {"code_equivalent_instant_horizontal", "code_equivalent_instant_3d"}:
            raise ValueError(f"Unsupported CFD load mode: {load_mode}")
        force_velocity = _cfd_velocity_for_force(velocity, points, load_mode)
        if not velocity_only: area_cd, cfd_parameters = _aerodynamic_properties(points, detail, payload)
        cfd_source_point_file = str(Path(point_source_path).resolve()) if point_source_path else ""
    else:
        dt = _float(detail, payload, "dt", 0.05)
        duration = _float(detail, payload, "tsim", 300.0)
        if dt <= 0 or duration < dt:
            raise ValueError("Wind duration must be >= positive output dt")
        oversample_factor = _int(detail,payload,"oversample_factor",4)
        if oversample_factor<2:
            raise ValueError("oversample_factor must be >= 2")
        output_dt = dt
        dt /= oversample_factor
        case_type = str(_value(detail, payload, "wind_case_type", "normal_strong_wind")).lower()
        if case_type in {"typhoon", "multistage_typhoon"}:
            time = time_axis(duration,dt)
            velocity, mean, spectral_state = _wang_stage_field(time, points, theta, detail, payload)
            fluctuation = spectral_state["fluctuation_u"]
            tag = requested_tag or f"case2_{spectral_state['stage']}_{theta_tag(theta)}"
        elif case_type in {"typhoon_full_process", "holland_track_typhoon"}:
            time = time_axis(duration,dt)
            velocity, mean, spectral_state = _holland_track_field(time, points, detail, payload)
            fluctuation = spectral_state["fluctuation_u"]
            tag = requested_tag or "case3"
        elif case_type in {"normal_strong_wind", "normal", "ordinary"}:
            time = time_axis(duration,dt)
            xyz_z = np.asarray([point.get("z_rel", point["Z"]) for point in points], dtype=float)
            mean = _mean_velocity(xyz_z, detail, payload, points)
            fluctuation, spectral_state = _spectral_fluctuations(time, points, mean, detail, payload)
            theta_rad = math.radians(theta)
            direction = np.asarray([math.cos(theta_rad), math.sin(theta_rad), 0.0])
            velocity = (mean[None, :] + fluctuation)[:, :, None] * direction[None, None, :]
        else:
            raise ValueError(f"Unsupported wind case type: {case_type}")
        source_type = str(_value(detail, payload, "source_type", "stochastic_code"))
        load_mode = "full_quadratic_total_only"
        force_velocity = velocity
        if not velocity_only: area_cd, cfd_parameters = _aerodynamic_properties(points,detail,payload)

    if cfd_path is None:
        generated_frequencies=np.asarray(spectral_state.get("frequencies",[]))
        if generated_frequencies.size and float(generated_frequencies[-1])>.5/output_dt*(1+1e-10):
            raise ValueError("Wind cutoff exceeds output Nyquist frequency; reduce the cutoff or output time step")

    forces = None
    if not velocity_only:
        rho = _float(detail, payload, "rho_air", 1.225)
        if rho <= 0:
            raise ValueError("Air density must be positive")
        forces = np.empty_like(force_velocity)
        for index,point in enumerate(points):
            model = "tower_code_equivalent" if point["type_name"]=="TOWER" else "cable_normal_drag"
            forces[:,index] = aerodynamic_force(force_velocity[:,index],{"area":1.,"tangent":[point.get("tau_x",0),point.get("tau_y",0),point.get("tau_z",0)]},model,{"rho":rho,"Cd":area_cd[index]})
    antialias = {"internal_dt":dt,"output_dt":output_dt,"antialias_filter":"polyphase Kaiser beta=8.6","output_nyquist":.5/output_dt,"oversample_factor":oversample_factor,
                 "velocity_interpolation":"linear; does not recover unresolved imported frequencies" if cfd_path else "internally synthesized"}
    if velocity_only:
        from .wind_stages import cache_velocity
        internal_path=cache_velocity(output_dir,time,velocity,output_dt,oversample_factor,detail)
    else:
        forces = decimate_force(forces,oversample_factor)
    velocity = velocity[::oversample_factor]
    time = time[::oversample_factor]
    dt = output_dt
    if cfd_path is None:
        fluctuation = fluctuation[::oversample_factor]
        for key in ("total_u","fluctuation_u","v","total_w","mean_u_time"):
            if key in spectral_state:spectral_state[key]=spectral_state[key][::oversample_factor]
    force_points_path = write_force_points(output_dir / f"simulation_force_points_{tag}.csv", points)
    u_total = velocity[:, :, 0] * math.cos(math.radians(theta)) + velocity[:, :, 1] * math.sin(math.radians(theta))
    if cfd_path is None:
        if spectral_state.get("stage") or spectral_state.get("holland"):
            u_along = spectral_state["total_u"]
        else:
            u_along = fluctuation
    else:
        u_along = u_total

    u_path = output_dir / f"wind_u_timeseries_{tag}.txt"
    fvec_path = output_dir / f"wind_Fvec_applied_timeseries_{tag}.txt"
    _write_matrix(u_path, time, u_along, "P")
    if not velocity_only:
        _write_vector_matrix(fvec_path, time, forces)
        for component, suffix in enumerate(("Fx", "Fy", "Fz")):
            _write_matrix(output_dir / f"wind_{suffix}_applied_timeseries_{tag}.txt", time, forces[:, :, component], suffix)
    if cfd_path is None and (spectral_state.get("stage") or spectral_state.get("holland")):
        _write_matrix(output_dir / f"wind_v_timeseries_{tag}.txt", time, spectral_state["v"], "P")
        _write_matrix(output_dir / f"wind_w_timeseries_{tag}.txt", time, spectral_state["total_w"], "P")

    validation = {
        "runtime": "python",
        "schema_version":2,"angle":{key:detail[key] for key in ("input_angle_value","input_angle_convention","canonical_theta_deg")},
        "antialias":antialias,
        "aerodynamic_model":"cable_normal_drag / tower_code_equivalent_parameters" if cfd_parameters is not None else "cable_normal_drag / tower_member_area_research_approximation",
        "tower_area_definition":"sum(fragment_length * section_width); research approximation, not a complete code tower-face projection",
        "cable_geometry_definition":"equivalent-group chord tangent; refine group size for curved cable convergence",
        "load_formula": "full_quadratic_total_only",
        "n_points": point_count,
        "n_steps": len(time),
        "dt": dt,
        "duration": float(time[-1]) if len(time) else 0.0,
        "all_finite": bool(np.all(np.isfinite(velocity if velocity_only else forces))),
        "f_total_abs_max": float(np.max(np.abs(forces))) if forces is not None and forces.size else 0.0,
        "source_type": source_type,
        "height_reference": "local_ground",
        "terrain_elevation_model": terrain_height_model,
        "cfd_load_mode": load_mode if cfd_path is not None else "",
        "source_force_points": cfd_source_point_file,
    }
    if cfd_parameters is not None:
        validation["aerodynamic_parameters"] = cfd_parameters
    if cfd_path is None:
        validation["spectral_verification"] = _wind_validation_metrics(fluctuation, dt, spectral_state)
        frequencies = np.asarray(spectral_state.get("frequencies", []), dtype=float)
        is_stage = bool(spectral_state.get("stage"))
        is_holland = bool(spectral_state.get("holland"))
        if is_stage:
            effective_spectrum = "wang_stage_" + str(spectral_state.get("stage", "")).lower()
        elif is_holland:
            effective_spectrum = "qin_holland_" + str(spectral_state.get("representative_region", "")).lower()
        else:
            effective_spectrum = str(_value(detail, payload, "spectrum_u", "kaimal"))
        validation.update({
            "nonstationary_model":"quasistationary independent windows with componentwise finite-band variance correction; not a strict evolutionary spectrum" if is_holland else "stationary/stage model",
            "u_timeseries_quantity": "total_along_wind" if (is_stage or is_holland) else "fluctuating_along_wind",
            "effective_spectrum_model": effective_spectrum,
            "frequency_grid": {
                "first_frequency_hz": float(frequencies[0]) if frequencies.size else 0.0,
                "last_frequency_hz": float(frequencies[-1]) if frequencies.size else 0.0,
                "frequency_spacing_hz": float(frequencies[1] - frequencies[0]) if frequencies.size > 1 else (float(frequencies[0]) if frequencies.size else 0.0),
                "frequency_count": int(frequencies.size),
                "requested_fmax_hz": float(_float(detail, payload, "typhoon_fmax" if is_stage else ("holland_fmax" if is_holland else "fmax"), 10.0)),
                "actual_fmax_hz":float(frequencies[-1]) if frequencies.size else 0.,
                "output_nyquist_hz":.5/dt,
            },
        })
    else:
        validation["u_timeseries_quantity"] = "total_along_wind"
    validation_path = output_dir / "wind_validation_summary.json"
    io_path(validation_path).write_text(json.dumps(validation, ensure_ascii=False, indent=2), encoding="utf-8")
    points_summary_path = None
    coherence_path = None
    metadata_path = None
    if cfd_path is None:
        if spectral_state.get("holland"):
            points_summary_path = output_dir / f"wind_points_case3_{tag}.csv"
        elif spectral_state.get("stage"):
            points_summary_path = output_dir / f"wind_points_case2_{spectral_state['stage']}_{theta_tag(theta)}_{tag}.csv"
        else:
            points_summary_path = output_dir / f"wind_points_Uref{round(_float(detail, payload, 'u_ref', config.u_ref))}_zref{round(_float(detail, payload, 'z_ref', 10.0))}_{tag}.csv"
        _write_wind_point_summary(points_summary_path, points, mean, spectral_state)
        is_stage = bool(spectral_state.get("stage"))
        is_holland = bool(spectral_state.get("holland"))
        coherence_summary = {
            "type": "qin_holland_exponential" if is_holland else ("wang_stage_exponential" if is_stage else str(_value(detail, payload, "coherence_type", "davenport_3d_root_coherence"))),
            "model_family": "Qin/Holland window Cy/Cz exponential coherence" if is_holland else ("Wang stage Cy/Cz exponential coherence" if is_stage else "Davenport exponential coherence"),
            "theta_deg": spectral_state.get("representative_theta_deg", theta),
            "alpha": spectral_state["alpha"],
            "C": spectral_state["alpha"],
            "distance_metric_type": spectral_state["distance_metric_type"],
            "c_x": _float(detail, payload, "coh_cx", 16.0),
            "c_y": _float(detail, payload, "coh_cy", 8.0),
            "c_z": _float(detail, payload, "coh_cz", 10.0),
            "lambda_x": _float(detail, payload, "lambda_x", 1.0),
            "lambda_y": _float(detail, payload, "lambda_y", 1.0),
            "lambda_z": _float(detail, payload, "lambda_z", 1.0),
            "cy": spectral_state.get("cy"),
            "cz": spectral_state.get("cz"),
            "stage": spectral_state.get("stage", ""),
            "representative_region": spectral_state.get("representative_region", ""),
        }
        coherence_path = output_dir / "coherence_model_summary.json"
        io_path(coherence_path).write_text(json.dumps(coherence_summary, ensure_ascii=False, indent=2), encoding="utf-8")
        metadata_path = output_dir / f"wind_model_metadata_{tag}.json"
        configured_spectrum = str(_value(detail, payload, "spectrum_u", "kaimal"))
        effective_spectrum = (
            "qin_holland_" + str(spectral_state.get("representative_region", "")).lower()
            if is_holland else (
                "wang_stage_" + str(spectral_state.get("stage", "")).lower()
                if is_stage else configured_spectrum
            )
        )
        io_path(metadata_path).write_text(json.dumps({
            "runtime": "python",
            "algorithm": "direct port of holland_track.m" if is_holland else ("direct port of multistage_typhoon.m" if is_stage else "direct port of ttl_windfield_generate_case.m spectral representation"),
            "spectrum_input": effective_spectrum,
            "configured_spectrum_input": configured_spectrum,
            "coherence_input": coherence_summary["type"],
            "davenport_C": coherence_summary["C"],
            "u_star": spectral_state["u_star"],
            "frequency_count": int(len(spectral_state["frequencies"])),
            "height_reference": "local_ground",
            "terrain_elevation_model": terrain_height_model,
            "stage": spectral_state.get("stage", ""),
            "stage_name": spectral_state.get("stage_name", ""),
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        if is_holland:
            window_path = output_dir / "holland_window_summary.csv"
            window_rows = spectral_state.get("window_rows") or []
            if window_rows:
                with io_path(window_path).open("w", encoding="utf-8-sig", newline="") as stream:
                    writer = csv.DictWriter(stream, fieldnames=list(window_rows[0]))
                    writer.writeheader()
                    writer.writerows(window_rows)
    if cfd_path is None:
        diagnostic_context={"schema_version":1,"wind_detail":{k:v for k,v in detail.items() if not k.startswith("_")},
                            "windows":spectral_state.get("window_rows",[]),"window_mean_quantity":"deterministic_local_along_wind"}
        io_path(output_dir/"wind_diagnostic_context.json").write_text(json.dumps(diagnostic_context,ensure_ascii=False),encoding="utf-8")
        if spectral_state.get("holland"):
            _write_matrix(output_dir/f"wind_mean_u_timeseries_{tag}.txt",time,spectral_state["mean_u_time"],"MeanP")
    files = {
        "force_points_csv": str(force_points_path.resolve()),
        "u_txt": str(u_path.resolve()),
        "fvec_applied_txt": str(fvec_path.resolve()),
        "fx_applied_txt": str((output_dir / f"wind_Fx_applied_timeseries_{tag}.txt").resolve()),
        "fy_applied_txt": str((output_dir / f"wind_Fy_applied_timeseries_{tag}.txt").resolve()),
        "fz_applied_txt": str((output_dir / f"wind_Fz_applied_timeseries_{tag}.txt").resolve()),
        "validation_json": str(validation_path.resolve()),
    }
    if points_summary_path is not None:
        files["points_csv"] = str(points_summary_path.resolve())
        files["coherence_summary_json"] = str(coherence_path.resolve())
        files["wind_model_metadata_json"] = str(metadata_path.resolve())
        if spectral_state.get("stage") or spectral_state.get("holland"):
            files["v_txt"] = str((output_dir / f"wind_v_timeseries_{tag}.txt").resolve())
            files["w_txt"] = str((output_dir / f"wind_w_timeseries_{tag}.txt").resolve())
        if spectral_state.get("holland"):
            files["window_summary_csv"] = str((output_dir / "holland_window_summary.csv").resolve())
    if velocity_only:
        from .wind_stages import vector_table
        files={k:v for k,v in files.items() if not k.endswith('applied_txt')}
        files['internal_npz']=str(internal_path.resolve())
        total_path=output_dir/f'wind_velocity_total_global_{tag}.txt'
        vector_table(total_path,time,velocity)
        files['velocity_total_txt']=str(total_path.resolve())
        fluct_path=output_dir/f'wind_velocity_fluctuation_along_{tag}.txt'
        values=(velocity[:,:,0]-np.mean(velocity[:,:,0],axis=0)) if cfd_path is not None else (spectral_state['total_u']-spectral_state['mean_u_time']) if spectral_state.get('holland') else fluctuation
        _write_matrix(fluct_path,time,values,'FluctU')
        files['velocity_fluctuation_txt']=str(fluct_path.resolve())
        validation.update(quantity='wind_velocity',unit='m/s',generation_mode='wind_velocity')
        validation.pop('f_total_abs_max',None)
        io_path(validation_path).write_text(json.dumps(validation,ensure_ascii=False,indent=2),encoding='utf-8')
    summary = {
        "runtime": "python",
        "case_json": str(Path(case_json).resolve()),
        "project_name": config.project_name,
        "generation_mode": "wind_velocity" if velocity_only else "wind_load",
        "wind_dir_deg": theta,
        "source_type": source_type,
        "theta_deg": theta,
        "theta_tag": tag,
        "u_ref": _float(detail, payload, "u_ref", config.u_ref),
        "height_reference": "local_ground",
        "terrain_elevation_model": terrain_height_model,
        "n_force_points": point_count,
        "output_dir": str(output_dir.resolve()),
        "force_point_summary": force_point_summary(points),
        "cfd_load_mode": load_mode if cfd_path is not None else "",
        "source_force_points": cfd_source_point_file,
        "aerodynamic_parameters": cfd_parameters or {},
        "files": files,
    }
    summary['terrain_match']=detail.get('_terrain_match_resolved',{'method':'legacy','version':0})
    geometry_record=output_dir/'terrain_match_resolution.json'
    io_path(geometry_record).write_text(json.dumps(summary['terrain_match'],ensure_ascii=False,indent=2),encoding='utf-8')
    files['terrain_match_resolution']=str(geometry_record.resolve())
    summary_path = output_dir / "wind_generation_summary.json"
    io_path(summary_path).write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    if velocity_only:
        from .wind_stages import seal_velocity
        saved=seal_velocity(output_dir,files,detail,summary)
        files['velocity_manifest_json']=str(saved.resolve())
    return {
        "summary": summary,
        "points": points,
        "time": time,
        "forces": forces,
        "dt": dt,
        "duration": float(time[-1]) if len(time) else 0.0,
        "files": files,
    }


def _normal_wind_statistics(z,mean,detail,payload):
    z=np.maximum(np.asarray(z,float),EPS);mean=np.asarray(mean,float)
    z_ref=_float(detail,payload,'z_ref',10);z0=_float(detail,payload,'z0',.05)
    if z_ref<=z0:raise ValueError('Reference height must exceed roughness length')
    u_star=_float(detail,payload,'u_ref',18)*_float(detail,payload,'kappa',.4)/math.log(z_ref/z0)
    model=str(_value(detail,payload,'spectrum_u','kaimal')).lower()
    if model in {'kaimal','ma2020_kaimal','ma_kaimal','kaimal_ma2020'}:
        iu=math.sqrt(6)*u_star/np.maximum(mean,EPS)
    else:
        iu=_float(detail,payload,'iu_ref',.16)*(z/z_ref)**(-_float(detail,payload,'iu_alpha',.15))
    iu=np.where(mean>EPS,np.maximum(iu,.001),0.)
    lu=np.maximum(_float(detail,payload,'lu_ref',120)*(z/10)**_float(detail,payload,'lu_alpha',.2),10.)
    return iu,lu,u_star

def _stage_mean(points,z,theta_deg,detail,payload):
    stage=str(_value(detail,payload,'typhoon_stage','TES')).upper()
    if stage not in _WANG_STAGES:raise ValueError('Unknown typhoon stage: '+stage)
    um,wm,iu_value,stage_name=_WANG_STAGES[stage]
    if str(_value(detail,payload,'typhoon_iu_source','wang')).lower()=='qin_table':
        iu_value={'FEWS':.130,'BEWS':.100}.get(stage,iu_value)
    profile=str(_value(detail,payload,'typhoon_profile_model','constant_stage')).lower()
    mean=mean_profile(z,um,_float(detail,payload,'z_ref',10),_float(detail,payload,'z0',.01),profile)
    mu,kq,ki=_terrain_factors(points,z,theta_deg,detail,payload)
    mean*=mu
    for i,p in enumerate(points):p.update(Topo_MU=float(mu[i]),Topo_Kq=float(kq[i]),Topo_KI=float(ki[i]))
    return mean,wm,iu_value,stage_name

def _holland_mean(points,z,site_xy,track_state,detail,payload):
    mean_wind=_holland_site_wind(site_xy,track_state,detail,payload)
    region=_qin_region(site_xy,track_state,mean_wind['rmax'])
    mean=mean_profile(z,mean_wind['speed10'],_float(detail,payload,'z_ref',10),_float(detail,payload,'z0',.01),
                      str(_value(detail,payload,'holland_profile_model','loglaw_scaled')))
    mu,kq,ki=_terrain_factors(points,z,mean_wind['theta_deg'],detail,payload);mean*=mu
    iu=_QIN_IU[region]
    if _bool(detail,payload,'holland_extreme_eyewall',False) and region in {'FEWR','BEWR'}:iu=.150
    return mean,mean_wind,region,iu,mu,kq,ki

def validate_wire_clearance(points,terrain,route):
    from ..services.terrain_preview_service import terrain_elevation
    for p in points:
        if p.get('type_name') not in {'CONDUCTOR','GROUND'}:continue
        for fragment in p.get('fragments',[]):
            a=fragment.get('fragment_start');b=fragment.get('fragment_end')
            if a is None or b is None:continue
            a=np.asarray(a,float);b=np.asarray(b,float)
            length=float(np.linalg.norm(b-a))
            steps=max(9,min(1001,int(math.ceil(length/2))+1))
            t=list(np.linspace(0,1,steps))
            # Include the analytical summit's projection even for very narrow hills.
            for local in [terrain,*[{**terrain,**z.get('values',{})} for z in terrain.get('zones',[])]]:
                if local.get('elevation_model')=='analytic':
                    origin=_vector2(local,{},'origin',(0,0))
                    v=b[:2]-a[:2];t.append(float(np.clip((origin-a[:2])@v/max(float(v@v),EPS**2),0,1)))
            q=a+np.asarray(t)[:,None]*(b-a)
            h=terrain_elevation(q[:,0],q[:,1],terrain,route)[0]
            relative_heights(q[:,2],h,[{**p,'X':float(r[0]),'Y':float(r[1])} for r in q])

def refine_terrain_wire_groups(points,terrain,route):
    if not terrain.get('enabled') or not terrain.get('zones'):return points
    output=[]
    for p in points:
        if p.get('type_name') not in {'CONDUCTOR','GROUND'}:output.append(p);continue
        groups=[]
        for f in p.get('fragments',[]):
            a=np.asarray(f['fragment_start'],float);b=np.asarray(f['fragment_end'],float)
            def zone(t):
                q=a+t*(b-a);return int(zone_indices([q[0]],[q[1]],route,terrain['zones'])[0])
            cuts={0.,1.};scan=np.linspace(0,1,65)
            # Station boundaries are located by bisection; polygons get exact line intersections.
            query=a+scan[:,None]*(b-a)
            scan_zones=zone_indices(query[:,0],query[:,1],route,terrain['zones'])
            for step,(left,right) in enumerate(zip(scan,scan[1:])):
                if scan_zones[step]!=scan_zones[step+1]:
                    lo,hi=float(left),float(right);initial=zone(lo+1e-10)
                    for _ in range(35):
                        mid=(lo+hi)/2
                        if zone(mid)==initial:lo=mid
                        else:hi=mid
                    cuts.add((lo+hi)/2)
            for region in terrain['zones']:
                poly=region.get('polygon') or []
                for c,d in zip(poly,poly[1:]+poly[:1]):
                    v=b[:2]-a[:2];w=np.asarray(d)-c
                    cross=v[0]*w[1]-v[1]*w[0]
                    if abs(cross)>EPS:
                        r=np.asarray(c)-a[:2];t=(r[0]*w[1]-r[1]*w[0])/cross;u=(r[0]*v[1]-r[1]*v[0])/cross
                        if 0<t<1 and 0<=u<=1:cuts.add(float(t))
            cuts=sorted(cuts)
            for lo,hi in zip(cuts,cuts[1:]):
                if hi-lo<1e-9:continue
                mid=(lo+hi)/2;z=zone(mid)
                piece=dict(f);piece.update(fragment_start=(a+lo*(b-a)).tolist(),fragment_end=(a+hi*(b-a)).tolist(),
                    fragment_centroid=(a+mid*(b-a)).tolist(),fragment_length=f['fragment_length']*(hi-lo),fragment_area=f['fragment_area']*(hi-lo),
                    xi_a=lo,xi_b=hi,node_weights=[1-mid,mid])
                if not groups or groups[-1][0]!=z:groups.append((z,[]))
                groups[-1][1].append(piece)
        for z,fragments in groups:
            q=dict(p);length=sum(f['fragment_length'] for f in fragments);area=sum(f['fragment_area'] for f in fragments)
            xyz=sum(np.asarray(f['fragment_centroid'])*f['fragment_length'] for f in fragments)/length
            weights={}
            for f in fragments:
                for node,w in zip(f['node_labels'],f['node_weights']):weights[node]=weights.get(node,0)+f['fragment_length']*w/length
            tangent=np.asarray(fragments[-1]['fragment_end'])-fragments[0]['fragment_start'];tangent/=max(float(np.linalg.norm(tangent)),EPS)
            q.update(X=float(xyz[0]),Y=float(xyz[1]),Z=float(xyz[2]),A_proj=area,length_sum=length,fragments=fragments,
                     node_labels=sorted(weights),node_weights=weights,slave_labels=';'.join(str(n) for n in sorted(weights)),
                     tau_x=float(tangent[0]),tau_y=float(tangent[1]),tau_z=float(tangent[2]))
            output.append(q)
    for i,p in enumerate(output,1):p['PointID']=i
    return output
