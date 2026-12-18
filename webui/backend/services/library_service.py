from __future__ import annotations

import json
import math
import re
from pathlib import Path

from ..utils.paths import RESOURCE_DIR, ROOT_DIR


LIBRARY_PATH = ROOT_DIR / "webui" / "data" / "library.json"
BUNDLED_LIBRARY_PATH = RESOURCE_DIR / "webui" / "data" / "library.json"
MATERIAL_SECTION_SOURCE = ROOT_DIR / "tower_type_builder" / "build_tower_material_section_library.m"


DEFAULT_LIBRARY = {
    "sections": [
        {"sec_id": 1, "name": "L45X4", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.045, "d": 0.045, "t": 0.004, "area": ""},
        {"sec_id": 2, "name": "L45X5", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.045, "d": 0.045, "t": 0.005, "area": ""},
        {"sec_id": 3, "name": "L50X4", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.05, "d": 0.05, "t": 0.004, "area": ""},
        {"sec_id": 4, "name": "L56X5", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.056, "d": 0.056, "t": 0.005, "area": ""},
        {"sec_id": 5, "name": "L60X10", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.06, "d": 0.06, "t": 0.01, "area": ""},
        {"sec_id": 6, "name": "L63X5", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.063, "d": 0.063, "t": 0.005, "area": ""},
        {"sec_id": 7, "name": "L63X6", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.063, "d": 0.063, "t": 0.006, "area": ""},
        {"sec_id": 8, "name": "L70X5", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.07, "d": 0.07, "t": 0.005, "area": ""},
        {"sec_id": 9, "name": "L70X6", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.07, "d": 0.07, "t": 0.006, "area": ""},
        {"sec_id": 10, "name": "L75X5", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.075, "d": 0.075, "t": 0.005, "area": ""},
        {"sec_id": 11, "name": "L75X6", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.075, "d": 0.075, "t": 0.006, "area": ""},
        {"sec_id": 12, "name": "L80X6", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.08, "d": 0.08, "t": 0.006, "area": ""},
        {"sec_id": 13, "name": "L80X7", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.08, "d": 0.08, "t": 0.007, "area": ""},
        {"sec_id": 14, "name": "L90X6", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.09, "d": 0.09, "t": 0.006, "area": ""},
        {"sec_id": 15, "name": "L90X7", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.09, "d": 0.09, "t": 0.007, "area": ""},
        {"sec_id": 16, "name": "L90X8", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.09, "d": 0.09, "t": 0.008, "area": ""},
        {"sec_id": 17, "name": "L90X9", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.09, "d": 0.09, "t": 0.009, "area": ""},
        {"sec_id": 18, "name": "L100X7", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.1, "d": 0.1, "t": 0.007, "area": ""},
        {"sec_id": 19, "name": "L100X8", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.1, "d": 0.1, "t": 0.008, "area": ""},
        {"sec_id": 20, "name": "L110X8", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.11, "d": 0.11, "t": 0.008, "area": ""},
        {"sec_id": 21, "name": "L110X10", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.11, "d": 0.11, "t": 0.01, "area": ""},
        {"sec_id": 22, "name": "L125X8", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.125, "d": 0.125, "t": 0.008, "area": ""},
        {"sec_id": 23, "name": "L125X10", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.125, "d": 0.125, "t": 0.01, "area": ""},
        {"sec_id": 24, "name": "L140X10", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.14, "d": 0.14, "t": 0.01, "area": ""},
        {"sec_id": 25, "name": "L140X12", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.14, "d": 0.14, "t": 0.012, "area": ""},
        {"sec_id": 26, "name": "L150X12", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.15, "d": 0.15, "t": 0.012, "area": ""},
        {"sec_id": 27, "name": "L160X12", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.16, "d": 0.16, "t": 0.012, "area": ""},
        {"sec_id": 28, "name": "L160X14", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.16, "d": 0.16, "t": 0.014, "area": ""},
        {"sec_id": 29, "name": "L180X6", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.18, "d": 0.18, "t": 0.006, "area": ""},
        {"sec_id": 30, "name": "L180X12", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.18, "d": 0.18, "t": 0.012, "area": ""},
        {"sec_id": 31, "name": "L180X16", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.18, "d": 0.18, "t": 0.016, "area": ""},
        {"sec_id": 32, "name": "L200X20", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.2, "d": 0.2, "t": 0.02, "area": ""},
        {"sec_id": 33, "name": "L220X16", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.22, "d": 0.22, "t": 0.016, "area": ""},
        {"sec_id": 34, "name": "L220X18", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.22, "d": 0.22, "t": 0.018, "area": ""},
        {"sec_id": 35, "name": "L220X20", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.22, "d": 0.22, "t": 0.02, "area": ""},
        {"sec_id": 36, "name": "L220X22", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.22, "d": 0.22, "t": 0.022, "area": ""},
        {"sec_id": 37, "name": "L220X24", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.22, "d": 0.22, "t": 0.024, "area": ""},
        {"sec_id": 38, "name": "L250X24", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.25, "d": 0.25, "t": 0.024, "area": ""},
        {"sec_id": 39, "name": "L250X26", "type": "Angle", "mat_name": "Q420", "role": "tower", "b": 0.26, "d": 0.26, "t": 0.026, "area": ""},
        {"sec_id": 1001, "name": "ACSR240_30", "type": "Cable", "mat_name": "ACSR_EQ", "role": "wire", "b": "", "d": "", "t": "", "area": 0.00027},
        {"sec_id": 1002, "name": "ACSR300_40", "type": "Cable", "mat_name": "ACSR_EQ", "role": "wire", "b": "", "d": "", "t": "", "area": 0.00034},
        {"sec_id": 1003, "name": "ACSR400_50", "type": "Cable", "mat_name": "ACSR_EQ", "role": "wire", "b": "", "d": "", "t": "", "area": 0.00045},
        {"sec_id": 1004, "name": "AAAC300", "type": "Cable", "mat_name": "AAAC_EQ", "role": "wire", "b": "", "d": "", "t": "", "area": 0.0003},
        {"sec_id": 1005, "name": "GND50", "type": "Cable", "mat_name": "SteelGroundWire", "role": "wire", "b": "", "d": "", "t": "", "area": 0.00005},
        {"sec_id": 1006, "name": "GND70", "type": "Cable", "mat_name": "SteelGroundWire", "role": "wire", "b": "", "d": "", "t": "", "area": 0.00007},
        {"sec_id": 1007, "name": "GND80", "type": "Cable", "mat_name": "SteelGroundWire", "role": "wire", "b": "", "d": "", "t": "", "area": 0.00008},
        {"sec_id": 1008, "name": "ACSR_GA", "type": "Cable", "mat_name": "ACSR_GA_EQ", "role": "wire", "b": "", "d": "", "t": "", "area": 0.000903120001853},
        {"sec_id": 1009, "name": "OPGW24", "type": "Cable", "mat_name": "OPGW24_EQ", "role": "wire", "b": "", "d": "", "t": "", "area": 0.000143138815279},
        {"sec_id": 2001, "name": "INS_SUS_EQ", "type": "Cable", "mat_name": "INSULATOR_EQ", "role": "insulator", "b": "", "d": "", "t": "", "area": 0.01},
    ],
    "materials": [
        {
            "name": "Q420", "density": 7850, "elastic_modulus": 206000000000, "nu": 0.3,
            "nonlinear_model": "bilinear_kinematic", "yield_le_16_mpa": 420,
            "yield_16_40_mpa": 410, "tangent_ratio": 0.01,
            "reference_plastic_strain": 0.01, "parameter_source": "GB/T 1591-2018 + engineering hardening assumption",
        },
        {
            "name": "Q345", "density": 7850, "elastic_modulus": 206000000000, "nu": 0.3,
            "nonlinear_model": "bilinear_kinematic", "yield_le_16_mpa": 345,
            "yield_16_40_mpa": 335, "tangent_ratio": 0.01,
            "reference_plastic_strain": 0.01, "parameter_source": "GB/T 1591-2008 legacy grade + engineering hardening assumption",
        },
        {
            "name": "Q235", "density": 7850, "elastic_modulus": 206000000000, "nu": 0.3,
            "nonlinear_model": "bilinear_kinematic", "yield_le_16_mpa": 235,
            "yield_16_40_mpa": 225, "tangent_ratio": 0.01,
            "reference_plastic_strain": 0.01, "parameter_source": "GB/T 700-2006 + engineering hardening assumption",
        },
        {"name": "AL1350", "density": 2700, "elastic_modulus": 69000000000, "nu": 0.33},
        {"name": "ACSR_EQ", "density": 3300, "elastic_modulus": 70000000000, "nu": 0.3},
        {"name": "AAAC_EQ", "density": 2600, "elastic_modulus": 68000000000, "nu": 0.3},
        {"name": "SteelGroundWire", "density": 7850, "elastic_modulus": 200000000000, "nu": 0.3},
        {"name": "ACSR_GA_EQ", "density": 2258.83603044, "elastic_modulus": 62000000000, "nu": 0.3},
        {"name": "OPGW24_EQ", "density": 3842.42386614, "elastic_modulus": 110000000000, "nu": 0.3},
        {"name": "INSULATOR_EQ", "density": 3500, "elastic_modulus": 5000000000, "nu": 0.25},
    ],
    "member_types": [
        {"code": "1001", "scope": "tower_body", "family": "塔腿", "name": "塔腿类型1001", "description": "塔腿；单参考侧面含17个节点，主材、斜材、辅材齐全。"},
        {"code": "1002", "scope": "tower_body", "family": "塔腿", "name": "塔腿类型1002", "description": "塔腿；单参考侧面含25个节点，四条六等分主材链，其余连接按斜材处理。"},
        {"code": "1", "scope": "tower_body", "family": "塔身", "name": "塔身类型1", "description": "单斜塔身节段。"},
        {"code": "2", "scope": "tower_body", "family": "塔身", "name": "塔身类型2", "description": "交点分段塔身节段。"},
        {"code": "3", "scope": "tower_body", "family": "塔身", "name": "塔身类型3", "description": "V形塔身节段。"},
        {"code": "4", "scope": "tower_body", "family": "塔身", "name": "塔身类型4", "description": "倒V形塔身节段。"},
        {"code": "5", "scope": "tower_body", "family": "塔身", "name": "塔身类型5", "description": "K形塔身节段。"},
        {"code": "6", "scope": "tower_body", "family": "塔身", "name": "塔身类型6", "description": "带顶部中点辅材的K形塔身节段。"},
        {"code": "7", "scope": "tower_body", "family": "塔身", "name": "塔身类型7", "description": "基于类型4，去掉3-6和7-4辅材。"},
        {"code": "1", "scope": "tower_head", "family": "塔头", "name": "导线横担", "description": "head_type=1，根部区间为 [z_ref, z_ref + root_height]。"},
        {"code": "2", "scope": "tower_head", "family": "塔头", "name": "地线支架", "description": "head_type=2，根部区间为 [z_ref - root_height, z_ref]。"},
        {"code": "0", "scope": "head_side_rib", "family": "侧面肋杆", "name": "侧面类型0", "description": "无腹杆。"},
        {"code": "1", "scope": "head_side_rib", "family": "侧面肋杆", "name": "侧面类型1", "description": "分段斜撑并带局部辅助杆。"},
        {"code": "2", "scope": "head_side_rib", "family": "侧面肋杆", "name": "侧面类型2", "description": "两根单斜撑。"},
        {"code": "3", "scope": "head_side_rib", "family": "侧面肋杆", "name": "侧面类型3", "description": "X形交叉撑。"},
        {"code": "0", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型0", "description": "无腹杆。"},
        {"code": "1", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型1", "description": "复杂交叉撑并带辅助杆。"},
        {"code": "2", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型2", "description": "两根斜撑并带中部主材。"},
        {"code": "3", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型3", "description": "X形交叉撑。"},
        {"code": "4", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型4", "description": "X形交叉撑并带中部主材。"},
        {"code": "5", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型5", "description": "仅保留中部主材。"},
        {"code": "6", "scope": "head_plan_rib", "family": "顶面/底面肋杆", "name": "平面类型6", "description": "单斜撑，外观与侧面类型2一致。"},
        {"code": "1", "scope": "diaphragm", "family": "横隔", "name": "type1", "description": "12个节点；8根横隔斜材和16根横隔辅材。"},
        {"code": "2", "scope": "diaphragm", "family": "横隔", "name": "type2", "description": "9个节点；8根横隔斜材和8根横隔辅材。"},
        {"code": "3", "scope": "diaphragm", "family": "横隔", "name": "type3", "description": "28个节点；16根外边界横隔斜材和40根内部横隔辅材。"},
        {"code": "4", "scope": "diaphragm", "family": "横隔", "name": "type4", "description": "9个节点；保留类型2的8根横隔斜材，辅材为1-4和2-3两条对角线并在点9相交。"},
        {"code": "T3D2", "scope": "element", "family": "Abaqus单元", "name": "T3D2", "description": "导线、地线等桁架单元。"},
        {"code": "B31", "scope": "element", "family": "Abaqus单元", "name": "B31", "description": "梁单元预留。"},
    ],
    "component_topologies": [],
}


TOPOLOGY_SCOPES = {"tower_body", "diaphragm", "head_side_rib", "head_plan_rib"}
TOPOLOGY_ANCHORS = {"BL", "BR", "TL", "TR"}
TOPOLOGY_ROLES = {
    "tower_body": {"main", "diag", "sec"},
    "diaphragm": {"diag", "sec"},
    "head_side_rib": {"main", "diag", "sec"},
    "head_plan_rib": {"main", "diag", "sec"},
}


def _legacy_section(row: dict) -> dict:
    if "sec_id" in row:
        return row
    return {
        "sec_id": row.get("sec_id", row.get("id", "")),
        "name": row.get("name", row.get("tag", "")),
        "type": row.get("type", row.get("shape", "")),
        "mat_name": row.get("mat_name", row.get("material", "")),
        "role": row.get("role", ""),
        "b": row.get("b", ""),
        "d": row.get("d", ""),
        "t": row.get("t", ""),
        "area": row.get("area", row.get("area_m2", "")),
    }


def _legacy_material(row: dict) -> dict:
    if "density" in row:
        return row
    return {
        "name": row.get("name", row.get("tag", "")),
        "density": row.get("density", row.get("density_kg_m3", "")),
        "elastic_modulus": row.get("elastic_modulus", row.get("elastic_modulus_pa", "")),
        "nu": row.get("nu", row.get("poisson", "")),
    }


def _topology_number(value, label: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("%s must be numeric" % label) from exc
    if not math.isfinite(number):
        raise ValueError("%s must be finite" % label)
    return number


def _normalize_topology(row: dict) -> dict:
    scope = str(row.get("scope", "")).strip()
    code = str(row.get("code", "")).strip()
    name = str(row.get("name", "")).strip()
    description = str(row.get("description", "")).strip()
    if scope not in TOPOLOGY_SCOPES:
        raise ValueError("Unsupported component topology scope: %s" % scope)
    if not re.fullmatch(r"[1-9][0-9]*", code):
        raise ValueError("Component topology code must be a positive integer: %s" % code)
    if not name:
        raise ValueError("Component topology name is required")

    raw_nodes = row.get("nodes")
    raw_members = row.get("members")
    if not isinstance(raw_nodes, list) or not isinstance(raw_members, list):
        raise ValueError("Component topology nodes and members must be arrays")

    nodes = []
    node_ids: set[str] = set()
    anchors: set[str] = set()
    for index, node in enumerate(raw_nodes, start=1):
        if not isinstance(node, dict):
            raise ValueError("Component topology node %d is invalid" % index)
        node_id = str(node.get("id", "")).strip()
        kind = str(node.get("kind", "uv")).strip().lower()
        if not node_id or node_id in node_ids:
            raise ValueError("Component topology node IDs must be non-empty and unique")
        node_ids.add(node_id)
        if kind == "anchor":
            anchor = str(node.get("anchor", "")).strip().upper()
            if anchor not in TOPOLOGY_ANCHORS or anchor in anchors:
                raise ValueError("Component topology anchors must contain BL, BR, TL and TR exactly once")
            anchors.add(anchor)
            nodes.append({
                "id": node_id, "kind": "anchor", "anchor": anchor, "u": "", "v": "",
                "position_mode": "anchor", "ref_ni": "", "ref_nj": "",
                "fraction_num": "", "fraction_den": "",
                "line_a1": "", "line_a2": "", "line_b1": "", "line_b2": "",
            })
        elif kind == "uv":
            u = _topology_number(node.get("u"), "node u")
            v = _topology_number(node.get("v"), "node v")
            if u < 0.0 or u > 1.0 or v < 0.0 or v > 1.0:
                raise ValueError("Component topology node coordinates must be within [0, 1]")
            position_mode = str(node.get("position_mode", "uv") or "uv").strip().lower()
            if position_mode not in {"uv", "member_fraction", "line_intersection"}:
                raise ValueError("Unsupported component topology node position mode: %s" % position_mode)
            normalized_node = {
                "id": node_id, "kind": "uv", "anchor": "", "u": round(u, 9), "v": round(v, 9),
                "position_mode": position_mode,
                "ref_ni": str(node.get("ref_ni", "")).strip(),
                "ref_nj": str(node.get("ref_nj", "")).strip(),
                "fraction_num": "", "fraction_den": "",
                "line_a1": str(node.get("line_a1", "")).strip(),
                "line_a2": str(node.get("line_a2", "")).strip(),
                "line_b1": str(node.get("line_b1", "")).strip(),
                "line_b2": str(node.get("line_b2", "")).strip(),
            }
            if position_mode == "member_fraction":
                numerator = _topology_number(node.get("fraction_num"), "fraction numerator")
                denominator = _topology_number(node.get("fraction_den"), "fraction denominator")
                if not numerator.is_integer() or not denominator.is_integer():
                    raise ValueError("Component topology fraction numerator and denominator must be integers")
                normalized_node["fraction_num"] = int(numerator)
                normalized_node["fraction_den"] = int(denominator)
            nodes.append(normalized_node)
        else:
            raise ValueError("Unsupported component topology node kind: %s" % kind)
    if anchors != TOPOLOGY_ANCHORS:
        raise ValueError("Component topology requires BL, BR, TL and TR anchor nodes")

    dependencies: dict[str, list[str]] = {}
    for node in nodes:
        if node["kind"] != "uv":
            continue
        node_id = node["id"]
        position_mode = node["position_mode"]
        references: list[str] = []
        if position_mode == "member_fraction":
            ni = node["ref_ni"]
            nj = node["ref_nj"]
            numerator = node["fraction_num"]
            denominator = node["fraction_den"]
            if ni not in node_ids or nj not in node_ids or ni == nj:
                raise ValueError("Component topology fraction references an invalid member")
            if node_id in {ni, nj}:
                raise ValueError("Component topology fraction node cannot reference itself")
            if numerator <= 0 or denominator <= 1 or numerator >= denominator:
                raise ValueError("Component topology fraction must satisfy 0 < numerator < denominator")
            references = [ni, nj]
        elif position_mode == "line_intersection":
            references = [node["line_a1"], node["line_a2"], node["line_b1"], node["line_b2"]]
            if any(reference not in node_ids for reference in references):
                raise ValueError("Component topology line intersection references an invalid node")
            if references[0] == references[1] or references[2] == references[3]:
                raise ValueError("Component topology line intersection requires two valid lines")
            if node_id in references:
                raise ValueError("Component topology intersection node cannot reference itself")
        dependencies[node_id] = references

    dependency_state: dict[str, int] = {}

    def has_dependency_cycle(node_id: str) -> bool:
        state = dependency_state.get(node_id, 0)
        if state == 1:
            return True
        if state == 2:
            return False
        dependency_state[node_id] = 1
        cyclic = any(
            reference in dependencies and has_dependency_cycle(reference)
            for reference in dependencies[node_id]
        )
        dependency_state[node_id] = 2
        return cyclic

    if any(has_dependency_cycle(node_id) for node_id in dependencies):
        raise ValueError("Component topology node position constraints contain a cycle")

    members = []
    member_keys: set[tuple[str, str]] = set()
    adjacency: dict[str, set[str]] = {node_id: set() for node_id in node_ids}
    for index, member in enumerate(raw_members, start=1):
        if not isinstance(member, dict):
            raise ValueError("Component topology member %d is invalid" % index)
        ni = str(member.get("ni", "")).strip()
        nj = str(member.get("nj", "")).strip()
        role = str(member.get("role", "diag")).strip().lower()
        if ni not in node_ids or nj not in node_ids:
            raise ValueError("Component topology member endpoints must reference existing nodes")
        if ni == nj:
            raise ValueError("Component topology members cannot connect a node to itself")
        if role not in TOPOLOGY_ROLES[scope]:
            raise ValueError("Unsupported member role %s for scope %s" % (role, scope))
        key = tuple(sorted((ni, nj)))
        if key in member_keys:
            raise ValueError("Duplicate component topology member: %s-%s" % key)
        member_keys.add(key)
        adjacency[ni].add(nj)
        adjacency[nj].add(ni)
        members.append({"ni": ni, "nj": nj, "role": role})
    if not members and scope in {"tower_body", "diaphragm"}:
        raise ValueError("Component topology requires at least one member")
    internal_ids = {
        node["id"] for node in nodes if node["kind"] == "uv"
    }
    isolated = [node_id for node_id in internal_ids if not adjacency[node_id]]
    if isolated:
        raise ValueError("Component topology has isolated nodes: %s" % ", ".join(isolated))

    used_ids = {node_id for node_id, linked in adjacency.items() if linked}
    if used_ids:
        if scope in {"tower_body", "diaphragm"}:
            pending = [next(iter(used_ids))]
            visited: set[str] = set()
            while pending:
                current = pending.pop()
                if current in visited:
                    continue
                visited.add(current)
                pending.extend(adjacency[current] - visited)
            if visited != node_ids:
                raise ValueError("Component topology graph must be connected")
        else:
            remaining = set(used_ids)
            anchor_ids = {node["id"] for node in nodes if node["kind"] == "anchor"}
            while remaining:
                pending = [next(iter(remaining))]
                component: set[str] = set()
                while pending:
                    current = pending.pop()
                    if current in component:
                        continue
                    component.add(current)
                    pending.extend(adjacency[current] - component)
                if not component & anchor_ids:
                    raise ValueError("Each rib topology component must connect to a frame anchor")
                remaining -= component

    return {
        "code": code,
        "scope": scope,
        "name": name,
        "description": description,
        "version": max(int(_topology_number(row.get("version", 1), "topology version")), 1),
        "nodes": nodes,
        "members": members,
    }


def _normalize_topologies(data: dict) -> list[dict]:
    raw = data.get("component_topologies", DEFAULT_LIBRARY["component_topologies"])
    if not isinstance(raw, list):
        raise ValueError("component_topologies must be an array")
    rows = [_normalize_topology(row) for row in raw if isinstance(row, dict)]
    keys: set[tuple[str, str]] = set()
    for row in rows:
        key = (row["scope"], row["code"])
        if key in keys:
            raise ValueError("Duplicate component topology scope/code: %s/%s" % key)
        keys.add(key)
    return rows


def _sync_topology_member_types(member_types: list, topologies: list[dict]) -> list[dict]:
    rows = [
        dict(row) for row in member_types
        if isinstance(row, dict) and row.get("source") != "custom_topology"
    ]
    by_key = {(str(row.get("scope", "")), str(row.get("code", ""))): index for index, row in enumerate(rows)}
    families = {
        "tower_body": "塔身",
        "diaphragm": "横隔",
        "head_side_rib": "侧面肋杆",
        "head_plan_rib": "顶面/底面肋杆",
    }
    for topology in topologies:
        item = {
            "code": topology["code"],
            "scope": topology["scope"],
            "family": families[topology["scope"]],
            "name": topology["name"],
            "description": topology["description"] or "WebUI参数化拓扑类型。",
            "source": "custom_topology",
        }
        key = (item["scope"], item["code"])
        if key in by_key:
            rows[by_key[key]] = item
        else:
            by_key[key] = len(rows)
            rows.append(item)
    return rows


def _normalize(data: dict) -> dict:
    topologies = _normalize_topologies(data)
    member_types = data.get("member_types", DEFAULT_LIBRARY["member_types"])
    if not isinstance(member_types, list):
        member_types = DEFAULT_LIBRARY["member_types"]
    topology_keys = {(row["scope"], row["code"]) for row in topologies}
    reserved_keys = {
        (str(row.get("scope", "")), str(row.get("code", "")))
        for row in member_types
        if isinstance(row, dict) and row.get("source") != "custom_topology"
    }
    conflicts = sorted(topology_keys & reserved_keys)
    if conflicts:
        scope, code = conflicts[0]
        raise ValueError("Component topology code conflicts with a built-in member type: %s/%s" % (scope, code))
    return {
        "sections": [_legacy_section(row) for row in data.get("sections", DEFAULT_LIBRARY["sections"]) if isinstance(row, dict)],
        "materials": [_legacy_material(row) for row in data.get("materials", DEFAULT_LIBRARY["materials"]) if isinstance(row, dict)],
        "member_types": _sync_topology_member_types(member_types, topologies),
        "component_topologies": topologies,
    }


def get_library() -> dict:
    source = LIBRARY_PATH if LIBRARY_PATH.is_file() else BUNDLED_LIBRARY_PATH
    if not source.is_file():
        return DEFAULT_LIBRARY
    try:
        data = json.loads(source.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        data = {}
    return _normalize(data)


def save_library(data: dict) -> dict:
    library = _normalize(data)
    LIBRARY_PATH.parent.mkdir(parents=True, exist_ok=True)
    LIBRARY_PATH.write_text(json.dumps(library, ensure_ascii=False, indent=2), encoding="utf-8")
    return library


def reset_library() -> dict:
    return save_library(DEFAULT_LIBRARY)


def matlab_string(value) -> str:
    return "'" + str(value).replace("'", "''") + "'"


def matlab_number(value, integer=False) -> str:
    if value in ("", None):
        return "nanv"
    if isinstance(value, str) and value.strip().lower() == "nan":
        return "nanv"
    return str(int(float(value))) if integer else "%.12g" % float(value)


def material_line(row: dict, last: bool) -> str:
    suffix = "};" if last else "; ..."
    return "    %s, %s, %s, %s%s" % (
        matlab_string(row.get("name", "")),
        matlab_number(row.get("density")),
        matlab_number(row.get("elastic_modulus")),
        matlab_number(row.get("nu")),
        suffix,
    )


def section_line(row: dict, last: bool) -> str:
    suffix = "};" if last else "; ..."
    return "    %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s%s" % (
        matlab_number(row.get("sec_id"), integer=True),
        matlab_string(row.get("name", "")),
        matlab_string(row.get("type", "")),
        matlab_string(row.get("mat_name", "")),
        matlab_string(row.get("role", "")),
        matlab_number(row.get("b")),
        matlab_number(row.get("d")),
        matlab_number(row.get("t")),
        matlab_number(row.get("area")),
        matlab_number(row.get("spacing")),
        matlab_number(row.get("i11")),
        matlab_number(row.get("i12")),
        matlab_number(row.get("i22")),
        matlab_number(row.get("j")),
        matlab_number(row.get("gamma_o")),
        matlab_number(row.get("gamma_w")),
        suffix,
    )


def generated_default_library_function(library: dict) -> str:
    materials = library["materials"]
    sections = library["sections"]
    lines = [
        "function [materials, sections] = default_material_section_library()",
        "% Generated from TLS WebUI database. Edit the WebUI database page for persistent changes.",
        "materials = { ...",
    ]
    lines.extend(material_line(row, i == len(materials) - 1) for i, row in enumerate(materials))
    lines.extend(["", "nanv = NaN;", "sections = { ..."])
    lines.extend(section_line(row, i == len(sections) - 1) for i, row in enumerate(sections))
    lines.append("end")
    return "\n".join(lines)


def sync_material_section_source(library: dict) -> None:
    if not MATERIAL_SECTION_SOURCE.is_file():
        return
    text = MATERIAL_SECTION_SOURCE.read_text(encoding="utf-8")
    replacement = generated_default_library_function(library)
    pattern = r"(?ms)^function \[materials, sections\] = default_material_section_library\(\).*?^end\s*$"
    new_text, count = re.subn(pattern, replacement, text, count=1)
    if count != 1:
        raise RuntimeError("Cannot update default_material_section_library in %s" % MATERIAL_SECTION_SOURCE)
    MATERIAL_SECTION_SOURCE.write_text(new_text, encoding="utf-8")
