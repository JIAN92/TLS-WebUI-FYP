from __future__ import annotations
from ..utils.long_paths import io_path

import csv
import json
import math
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

from abaqus_workflow.multitower_case import MultiTowerConfig, build_wire_definitions, generate_catenary_3d


GRAVITY = 9.81


def safe_name(value: str, limit: int = 75) -> str:
    text = re.sub(r"[^0-9A-Za-z_]+", "_", str(value).strip())
    text = re.sub(r"_+", "_", text).strip("_") or "X"
    if text[0].isdigit():
        text = "S_" + text
    return text[:limit]


def _number(row: dict, key: str, default=0.0) -> float:
    try:
        value = float(row.get(key, default))
    except (TypeError, ValueError):
        return float(default)
    return float(default) if not math.isfinite(value) else value


def _read_csv(path: Path) -> list[dict]:
    with io_path(path).open("r", encoding="utf-8-sig", errors="replace", newline="") as stream:
        return [dict(row) for row in csv.DictReader(stream)]


def _read_nodes(path: Path) -> dict[int, tuple[float, float, float]]:
    result = {}
    for row in _read_csv(path):
        result[int(float(row["NodeID"]))] = (float(row["X"]), float(row["Y"]), float(row["Z"]))
    return result


def _read_elements(path: Path) -> list[dict]:
    result = []
    for row in _read_csv(path):
        result.append({
            "id": int(float(row["ElemID"])),
            "ni": int(float(row["Ni"])),
            "nj": int(float(row["Nj"])),
            "part": str(row.get("PartName", "")).strip(),
            "mat": str(row.get("MatTag", "")).strip(),
            "sec": str(row.get("SecTag", "")).strip(),
            "orientation": (
                _number(row, "OriX", 0.0),
                _number(row, "OriY", 0.0),
                _number(row, "OriZ", 1.0),
            ),
        })
    return result


def _read_materials(path: Path) -> dict[str, dict]:
    result={}
    for row in _read_csv(path):
        item={
            "density": float(row["Density"]),
            "e": float(row["E"]),
            "nu": float(row["Nu"]),
        }
        extras={}
        for key,text in row.items():
            if re.search(r'plastic|yield|damping|rayleigh|tangent|stress|strain',key,re.I) and str(text).strip():
                try:value=json.loads(text)
                except (ValueError,TypeError):
                    try:value=float(text)
                    except ValueError:value=str(text).strip()
                extras[key]=value
        if extras:item['library_parameters']=extras
        if not all(math.isfinite(item[key]) for key in ('density','e','nu')):raise ValueError('Nonfinite material library parameter')
        result[str(row['Name']).strip()]=item
    return result


def _read_sections(path: Path) -> dict[str, dict]:
    result = {}
    for row in _read_csv(path):
        name = str(row["Name"]).strip()
        result[name] = {
            "type": str(row.get("Type", "")).strip().replace("_", "").replace("-", "").upper(),
            "material": str(row.get("MatName", "")).strip(),
            "b": _number(row, "b"),
            "d": _number(row, "d"),
            "t": _number(row, "t"),
            "area": _number(row, "Area"),
            "spacing": _number(row, "Spacing"),
            "i11": _number(row, "I11"),
            "i12": _number(row, "I12"),
            "i22": _number(row, "I22"),
            "j": _number(row, "J"),
        }
    return result


def _unit(vector: tuple[float, float, float]) -> tuple[float, float, float]:
    length = math.sqrt(sum(value * value for value in vector))
    if length <= 1.0e-14:
        return (0.0, 1.0, 0.0)
    return tuple(value / length for value in vector)


def _rotate_about_z(vector: tuple[float, float, float], angle_deg: float) -> tuple[float, float, float]:
    angle = math.radians(float(angle_deg))
    cosine, sine = math.cos(angle), math.sin(angle)
    return (
        cosine * float(vector[0]) - sine * float(vector[1]),
        sine * float(vector[0]) + cosine * float(vector[1]),
        float(vector[2]),
    )


def _fallback_orientation(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    tangent = _unit((b[0] - a[0], b[1] - a[1], b[2] - a[2]))
    trial = (0.0, 0.0, 1.0)
    dot = sum(tangent[i] * trial[i] for i in range(3))
    normal = tuple(trial[i] - dot * tangent[i] for i in range(3))
    if math.sqrt(sum(v * v for v in normal)) < 1.0e-10:
        trial = (0.0, 1.0, 0.0)
        dot = sum(tangent[i] * trial[i] for i in range(3))
        normal = tuple(trial[i] - dot * tangent[i] for i in range(3))
    return _unit(normal)


@dataclass
class Element:
    id: int
    ni: int
    nj: int
    element_type: str
    section: str
    kind: str
    name: str
    orientation: tuple[float, float, float] = (0.0, 1.0, 0.0)
    initial_stress: float | None = None


@dataclass
class PortableMesh:
    nodes: dict[int, tuple[float, float, float]] = field(default_factory=dict)
    elements: list[Element] = field(default_factory=list)
    node_sets: dict[str, list[int]] = field(default_factory=dict)
    element_sets: dict[str, list[int]] = field(default_factory=dict)
    materials: dict[str, dict] = field(default_factory=dict)
    sections: dict[str, dict] = field(default_factory=dict)
    tower_nodes: dict[str, list[int]] = field(default_factory=dict)
    tower_elements: dict[str, list[int]] = field(default_factory=dict)
    wire_nodes: dict[str, list[int]] = field(default_factory=dict)
    wire_elements: dict[str, list[int]] = field(default_factory=dict)
    wire_metadata: dict[str, dict] = field(default_factory=dict)
    insulator_records: list[dict] = field(default_factory=list)
    next_node: int = 1
    next_element: int = 1

    def add_node(self, xyz) -> int:
        label = self.next_node
        self.next_node += 1
        self.nodes[label] = tuple(float(value) for value in xyz)
        return label

    def add_element(self, ni, nj, element_type, section, kind, name, orientation=None, initial_stress=None) -> int:
        label = self.next_element
        self.next_element += 1
        if orientation is None:
            orientation = _fallback_orientation(self.nodes[int(ni)], self.nodes[int(nj)])
        self.elements.append(Element(
            label, int(ni), int(nj), str(element_type), str(section), str(kind), str(name),
            _unit(tuple(float(value) for value in orientation)), initial_stress,
        ))
        return label


def _merge_dict(target: dict, source: dict, source_label='incoming', origins=None) -> None:
    """Equal tags may be reused, never silently override heterogeneous libraries.

    Numbers use rel_tol=1e-10 and abs_tol=1e-14 (SI); all other fields and
    nested plastic/damping records must agree. No tower-order dependency.
    """
    def equal(a,b):
        if isinstance(a,dict) and isinstance(b,dict):return a.keys()==b.keys() and all(equal(a[k],b[k]) for k in a)
        if isinstance(a,(list,tuple)) and isinstance(b,(list,tuple)):return len(a)==len(b) and all(equal(x,y) for x,y in zip(a,b))
        if isinstance(a,(int,float)) and isinstance(b,(int,float)):return math.isclose(a,b,rel_tol=1e-10,abs_tol=1e-14)
        return a==b
    for key, value in source.items():
        if key in target and not equal(target[key],value):
            previous = (origins or {}).get(key, 'existing')
            fields = sorted(set(target[key]) | set(value))
            differences = [f'{field}: {target[key].get(field)!r} versus {value.get(field)!r}'
                           for field in fields if not equal(target[key].get(field), value.get(field))]
            raise ValueError(f"Conflicting material/section tag {key}; templates {previous} versus {source_label}; "
                             + '; '.join(differences) + '; rename heterogeneous template library tags')
        target.setdefault(key, value)
        if origins is not None:origins.setdefault(key, source_label)


def _nearest_local_node(nodes: dict[int, tuple[float, float, float]], target, tolerance=1.0e-3) -> int:
    best_label = -1
    best_distance = float("inf")
    for label, xyz in nodes.items():
        distance = math.sqrt(sum((xyz[i] - float(target[i])) ** 2 for i in range(3)))
        if distance < best_distance:
            best_label, best_distance = label, distance
    if best_label < 0 or best_distance > tolerance:
        raise RuntimeError(f"no tower node near attachment {target}; nearest distance={best_distance:.6g} m")
    return best_label


def build_mesh(config: MultiTowerConfig) -> PortableMesh:
    mesh = PortableMesh()
    template_data = {}
    material_origins, section_origins = {}, {}
    for key, template in config.templates.items():
        root = Path(template.static_dir)
        nodes = _read_nodes(root / "tower_parametric_nodes.csv")
        elements = _read_elements(root / "tower_parametric_elems.csv")
        template_data[key] = {"nodes": nodes, "elements": elements, "template": template}
        _merge_dict(mesh.materials, _read_materials(root / "matlib_tls.csv"), key, material_origins)
        _merge_dict(mesh.sections, _read_sections(root / "seclib_tls.csv"), key, section_origins)

    for ins in (config.insulators.conductor, config.insulators.ground):
        if not ins.enable or ins.length <= 0:
            continue
        mesh.materials.setdefault(ins.mat_tag, {"density": 2500.0, "e": 70.0e9, "nu": 0.25})
        mesh.sections.setdefault(ins.sec_tag, {
            "type": "CABLE", "material": ins.mat_tag, "area": max(ins.section_area_m2, 1.0e-8),
            "b": 0.0, "d": ins.wind_diameter_m, "t": 0.0, "spacing": 0.0,
            "i11": 0.0, "i12": 0.0, "i22": 0.0, "j": 0.0,
        })

    point_map = config.point_map()
    tower_local_global: dict[str, dict[int, int]] = {}
    tower_local_nodes: dict[str, dict[int, tuple[float, float, float]]] = {}
    for point in config.chain_points:
        if point.kind != "tower":
            continue
        source = template_data[point.template]
        mapping = {}
        direction_deg = float(getattr(point, "tower_direction_deg", 0.0))
        for local_label, xyz in source["nodes"].items():
            rotated = _rotate_about_z(xyz, direction_deg)
            mapping[local_label] = mesh.add_node((point.x + rotated[0], point.y + rotated[1], point.z + rotated[2]))
        tower_local_global[point.name] = mapping
        tower_local_nodes[point.name] = source["nodes"]
        mesh.tower_nodes[point.name] = list(mapping.values())
        element_labels = []
        for item in source["elements"]:
            section_name = item["sec"]
            material_name = str(item.get("mat") or "").strip()
            base_section = mesh.sections.get(section_name)
            if base_section is not None and material_name and material_name != str(base_section.get("material") or ""):
                section_name = "%s__MAT__%s" % (section_name, material_name)
                if section_name not in mesh.sections:
                    mesh.sections[section_name] = dict(base_section, material=material_name)
            label = mesh.add_element(
                mapping[item["ni"]], mapping[item["nj"]], "B31", section_name, "tower", point.name,
                _rotate_about_z(item["orientation"], direction_deg),
            )
            element_labels.append(label)
        mesh.tower_elements[point.name] = element_labels
        mesh.element_sets[f"SET_TOWER_ELEMS_{safe_name(point.name)}"] = element_labels
        base_labels = []
        for xyz in source["template"].base_points_local:
            local_label = _nearest_local_node(source["nodes"], xyz)
            base_labels.append(mapping[local_label])
        mesh.node_sets[f"SET_BASE_{safe_name(point.name)}"] = sorted(set(base_labels))

    support_nodes: dict[tuple[str, str, str], int] = {}
    tower_top_nodes: dict[tuple[str, str, str], int] = {}
    for point in config.chain_points:
        if point.kind != "tower":
            continue
        group = config.slot_groups[point.slot_group]
        for kind, slots, ins in (
            ("conductor", group.conductor, config.insulators.conductor),
            ("ground", group.ground, config.insulators.ground),
        ):
            for slot in slots:
                local_target = (slot.x, slot.y, slot.z)
                local_label = _nearest_local_node(tower_local_nodes[point.name], local_target)
                top_label = tower_local_global[point.name][local_label]
                key = (point.name, kind, slot.name)
                tower_top_nodes[key] = top_label
                if ins.enable and ins.length > 0:
                    top_xyz = mesh.nodes[top_label]
                    bottom_label = mesh.add_node((top_xyz[0], top_xyz[1], top_xyz[2] - ins.length))
                    element_label = mesh.add_element(
                        top_label, bottom_label, "T3D2", ins.sec_tag, "insulator",
                        f"{point.name}_{kind}_{slot.name}",
                    )
                    support_nodes[key] = bottom_label
                    mesh.insulator_records.append({
                        "tower_name": point.name, "wire_kind": kind, "slot_name": slot.name,
                        "top_node": top_label, "bottom_node": bottom_label, "element": element_label,
                        "length": ins.length, "diameter": ins.wind_diameter_m,
                    })
                else:
                    support_nodes[key] = top_label

    terminal_nodes: dict[str, list[int]] = {}
    for source_wire in build_wire_definitions(config):
        wire = dict(source_wire)
        from_slot_name = wire.get("from_slot_name", wire["slot_name"])
        to_slot_name = wire.get("to_slot_name", wire["slot_name"])
        if wire["from_point_kind"] == "tower":
            from_key = (wire["from_point"], wire["wire_kind"], from_slot_name)
            from_anchor = mesh.nodes[support_nodes[from_key]]
            wire["from_slot_top"] = mesh.nodes[tower_top_nodes[from_key]]
        else:
            from_anchor = tuple(wire["from_wire_anchor"])
        if wire["to_point_kind"] == "tower":
            to_key = (wire["to_point"], wire["wire_kind"], to_slot_name)
            to_anchor = mesh.nodes[support_nodes[to_key]]
            wire["to_slot_top"] = mesh.nodes[tower_top_nodes[to_key]]
        else:
            to_anchor = tuple(wire["to_wire_anchor"])
        wire["from_wire_anchor"] = from_anchor
        wire["to_wire_anchor"] = to_anchor
        wire["geom"] = generate_catenary_3d(
            from_anchor, to_anchor, wire["nseg"], wire["t_horizontal_n"], wire["w_npm"]
        )
        geom_points = list(zip(wire["geom"]["x"], wire["geom"]["y"], wire["geom"]["z"]))
        labels: list[int] = []
        if wire["from_point_kind"] == "tower":
            labels.append(support_nodes[(wire["from_point"], wire["wire_kind"], from_slot_name)])
        else:
            labels.append(mesh.add_node(geom_points[0]))
            terminal_nodes.setdefault(wire["from_point"], []).append(labels[-1])
        for xyz in geom_points[1:-1]:
            labels.append(mesh.add_node(xyz))
        if wire["to_point_kind"] == "tower":
            labels.append(support_nodes[(wire["to_point"], wire["wire_kind"], to_slot_name)])
        else:
            labels.append(mesh.add_node(geom_points[-1]))
            terminal_nodes.setdefault(wire["to_point"], []).append(labels[-1])

        element_labels = []
        area = max(float(mesh.sections.get(wire["sec_tag"], {}).get("area", 0.0)), 1.0e-12)
        for index in range(len(labels) - 1):
            tension = float(wire["geom"]["elem_tension_n"][index])
            element_labels.append(mesh.add_element(
                labels[index], labels[index + 1], wire["elem_type"], wire["sec_tag"],
                wire["wire_kind"], wire["name"], initial_stress=tension / area,
            ))
        mesh.wire_nodes[wire["name"]] = labels
        mesh.wire_elements[wire["name"]] = element_labels
        mesh.wire_metadata[wire["name"]] = wire
        mesh.node_sets[f"SET_WIRE_{safe_name(wire['name'])}"] = labels
        mesh.element_sets[f"E_WIRE_{safe_name(wire['name'])}"] = element_labels

    for name, labels in terminal_nodes.items():
        mesh.node_sets[f"SET_TERM_{safe_name(name)}"] = sorted(set(labels))

    all_tower_base = []
    all_tower_top = []
    for point in config.chain_points:
        if point.kind != "tower":
            continue
        safe_tower = safe_name(point.name)
        base_labels = mesh.node_sets.get(f"SET_BASE_{safe_tower}", [])
        all_tower_base.extend(base_labels)
        tower_labels = mesh.tower_nodes.get(point.name, [])
        if tower_labels:
            maximum_z = max(mesh.nodes[label][2] for label in tower_labels)
            top_labels = [label for label in tower_labels if abs(mesh.nodes[label][2] - maximum_z) <= 1.0e-8]
            mesh.node_sets[f"SET_TOP_{safe_tower}"] = sorted(top_labels)
            all_tower_top.extend(top_labels)
    mesh.node_sets["SET_TOWER_BASE"] = sorted(set(all_tower_base))
    mesh.node_sets["SET_TOWER_TOP"] = sorted(set(all_tower_top))

    wire_supports = []
    conductor_midspan = []
    ground_midspan = []
    for wire_name, labels in mesh.wire_nodes.items():
        if not labels:
            continue
        wire_supports.extend((labels[0], labels[-1]))
        midpoint = labels[len(labels) // 2]
        mesh.node_sets[f"SET_MID_{safe_name(wire_name)}"] = [midpoint]
        kind = str(mesh.wire_metadata.get(wire_name, {}).get("wire_kind") or "").lower()
        if kind == "conductor":
            conductor_midspan.append(midpoint)
        elif kind == "ground":
            ground_midspan.append(midpoint)
    mesh.node_sets["SET_WIRE_SUPPORTS"] = sorted(set(wire_supports))
    mesh.node_sets["SET_CONDUCTOR_MIDSPAN"] = sorted(set(conductor_midspan))
    mesh.node_sets["SET_GROUND_MIDSPAN"] = sorted(set(ground_midspan))
    mesh.element_sets["E_ALL"] = [element.id for element in mesh.elements]
    return mesh


def _write_labels(lines: list[str], keyword: str, name: str, labels: list[int]) -> None:
    if not labels:
        return
    lines.append(f"*{keyword}, {keyword.lower()}={safe_name(name)}")
    for start in range(0, len(labels), 16):
        lines.append(", ".join(str(int(value)) for value in labels[start:start + 16]))


def _section_groups(mesh: PortableMesh) -> tuple[dict, dict]:
    beam_groups: dict[tuple, list[int]] = {}
    truss_groups: dict[str, list[int]] = {}
    for element in mesh.elements:
        if element.element_type.upper().startswith("B"):
            orientation = tuple(round(value, 6) for value in element.orientation)
            beam_groups.setdefault((element.section, orientation), []).append(element.id)
        else:
            truss_groups.setdefault(element.section, []).append(element.id)
    return beam_groups, truss_groups


def _material_nonlinearity_enabled(config: dict | None) -> bool:
    if not isinstance(config, dict):
        return False
    model = str(config.get("model") or "").strip().lower()
    return bool(config.get("enabled")) and model == "bilinear_kinematic"


def _material_presets(config: dict | None) -> dict[str, dict]:
    if not _material_nonlinearity_enabled(config):
        return {}
    rows = config.get("materials") or []
    if isinstance(rows, dict):
        rows = [dict(value, name=name) for name, value in rows.items() if isinstance(value, dict)]
    result = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip().upper()
        if name not in {"Q235", "Q345", "Q420"}:
            continue
        result[name] = dict(row)
    return result


def _yield_stress_for_thickness(preset: dict, thickness_m: float) -> tuple[float, str]:
    bands = preset.get("yield_strength_bands") or []
    normalized = []
    for band in bands:
        if not isinstance(band, dict):
            continue
        maximum = _number(band, "max_thickness_m", math.inf)
        stress = _number(band, "yield_stress_pa", 0.0)
        if stress > 0.0:
            normalized.append((maximum, stress, str(band.get("label") or "")))
    normalized.sort(key=lambda item: item[0])
    for maximum, stress, label in normalized:
        if thickness_m <= maximum + 1.0e-12:
            return stress, label or ("TLE_%gMM" % (maximum * 1000.0))
    fallback = _number(preset, "fallback_yield_stress_pa", 0.0)
    if fallback > 0.0:
        return fallback, "TFALLBACK"
    raise ValueError("No yield-strength band covers material %s at thickness %.6g m" % (
        preset.get("name", ""), thickness_m,
    ))


def _resolved_materials(
    mesh: PortableMesh,
    material_nonlinearity: dict | None,
) -> tuple[dict[str, dict], dict[str, str], list[dict]]:
    materials = {name: dict(value) for name, value in mesh.materials.items()}
    section_materials = {
        name: str(section.get("material") or "")
        for name, section in mesh.sections.items()
    }
    presets = _material_presets(material_nonlinearity)
    audit = []
    used_sections = {element.section for element in mesh.elements}
    for section_name, section in mesh.sections.items():
        if section_name not in used_sections:
            continue
        base_name = str(section.get("material") or "").strip()
        preset = presets.get(str(materials.get(base_name,{}).get("_base_material") or base_name).upper())
        if not preset:
            continue
        thickness_m = max(float(section.get("t") or 0.0), 0.0)
        if thickness_m <= 0.0:
            thickness_m = float(material_nonlinearity.get("fallback_thickness_m") or 0.04)
        yield_stress, band_label = _yield_stress_for_thickness(preset, thickness_m)
        elastic_modulus = _number(preset, "elastic_modulus_pa", materials.get(base_name, {}).get("e", 206.0e9))
        poisson = _number(preset, "nu", materials.get(base_name, {}).get("nu", 0.3))
        density = _number(preset, "density_kg_m3", materials.get(base_name, {}).get("density", 7850.0))
        tangent_ratio = _number(preset, "tangent_ratio", material_nonlinearity.get("tangent_ratio", 0.01))
        reference_plastic_strain = _number(
            preset,
            "reference_plastic_strain",
            material_nonlinearity.get("reference_plastic_strain", 0.01),
        )
        if elastic_modulus <= 0.0 or not (0.0 <= tangent_ratio < 1.0) or reference_plastic_strain <= 0.0:
            raise ValueError("Invalid bilinear kinematic parameters for material %s" % base_name)
        tangent_modulus = tangent_ratio * elastic_modulus
        plastic_modulus = 0.0 if tangent_modulus <= 0.0 else elastic_modulus * tangent_modulus / (elastic_modulus - tangent_modulus)
        second_stress = yield_stress + plastic_modulus * reference_plastic_strain
        band_tag = "TLE16" if thickness_m <= 0.016 + 1.0e-12 else "T16_40"
        derived_name = safe_name("%s_KIN_%s" % (base_name, band_tag))
        materials[derived_name] = {
            "_damping":materials.get(base_name,{}).get("_damping"),
            "density": density,
            "e": elastic_modulus,
            "nu": poisson,
            "plastic": {
                "hardening": "KINEMATIC",
                "table": ((yield_stress, 0.0), (second_stress, reference_plastic_strain)),
            },
        }
        section_materials[section_name] = derived_name
        audit.append({
            "section": section_name,
            "base_material": base_name,
            "derived_material": derived_name,
            "thickness_m": thickness_m,
            "yield_stress_pa": yield_stress,
            "yield_band": band_label,
            "tangent_ratio": tangent_ratio,
            "reference_plastic_strain": reference_plastic_strain,
        })
    return materials, section_materials, audit


def _write_materials(lines: list[str], materials: dict[str, dict], damping: dict | None) -> None:
    alpha = beta = 0.0
    if damping:
        alpha = float(damping.get("rayleigh_alpha") or 0.0)
        beta = float(damping.get("rayleigh_beta") or 0.0)
    for name, material in sorted(materials.items()):
        selected=material.get("_damping") or damping or {}
        alpha,beta=(float(selected.get(key,0)) for key in ("rayleigh_alpha","rayleigh_beta"))
        if not all(math.isfinite(value) and value>=0 for value in (alpha,beta)):
            raise ValueError("Rayleigh alpha/beta must be finite and nonnegative")
        lines.extend([
            f"*Material, name={safe_name(name)}",
            "*Density",
            f"{material['density']:.16g}",
            "*Elastic",
            f"{material['e']:.16g}, {material['nu']:.16g}",
        ])
        plastic = material.get("plastic") or {}
        table = plastic.get("table") or []
        if table:
            lines.append("*Plastic, hardening=KINEMATIC")
            lines.extend(f"{float(stress):.16g}, {float(strain):.16g}" for stress, strain in table)
        if alpha > 0.0 or beta > 0.0:
            lines.extend(["*Damping, alpha=%.16g, beta=%.16g" % (alpha, beta)])


def _write_sections(lines: list[str], mesh: PortableMesh, section_materials: dict[str, str] | None = None, materials=None, damping=None) -> None:
    section_materials = section_materials or {}
    beam_groups, truss_groups = _section_groups(mesh)
    for index, ((section_name, orientation), labels) in enumerate(sorted(beam_groups.items()), 1):
        set_name = f"E_BEAM_SEC_{index:05d}"
        _write_labels(lines, "Elset", set_name, labels)
        section = mesh.sections[section_name]
        material = safe_name(section_materials.get(section_name) or section.get("material") or "Q420")
        profile_type = section.get("type", "ANGLE")
        if profile_type in ("ANGLE", "L", "EQUALANGLE", "UNEQUALANGLE"):
            b = max(float(section.get("b", 0.0)), 1.0e-6)
            d = max(float(section.get("d", 0.0)), 1.0e-6)
            t = max(float(section.get("t", 0.0)), 1.0e-6)
            lines.extend([
                f"*Beam Section, elset={set_name}, material={material}, temperature=GRADIENTS, section=L",
                f"{b:.16g}, {d:.16g}, {t:.16g}, {t:.16g}",
                ", ".join(f"{value:.16g}" for value in orientation),
            ])
        else:
            area, i11, i22, torsion = (float(section.get(key, 0)) for key in ("area", "i11", "i22", "j"))
            if any(not math.isfinite(value) or value <= 0 for value in (area,i11,i22,torsion)):
                raise ValueError(f"GENERAL section {section_name} requires positive finite A, I11, I22, J")
            material_data = (materials or mesh.materials).get(material)
            if material_data is None:
                raise ValueError(f"GENERAL material {material} is missing")
            density, young, nu = (float(material_data[key]) for key in ("density", "e", "nu"))
            if not all(math.isfinite(v) for v in (density,young,nu)) or density <= 0 or young <= 0 or not -1 < nu < .5:
                raise ValueError(f"Invalid GENERAL elastic properties: {material}")
            if material_data.get("plastic", {}).get("table"):
                raise ValueError("GENERAL linear sections do not support the requested material plasticity; use integrated ANGLE sections")
            i12 = float(section.get("i12",0))
            if not math.isfinite(i12) or i11*i22 <= i12*i12:
                raise ValueError("GENERAL bending inertia matrix must be positive definite")
            shear = young/(2*(1+nu))
            lines.extend([
                f"*Beam General Section, elset={set_name}, density={density:.16g}, section=GENERAL",
                f"{area:.16g}, {i11:.16g}, {float(section.get('i12', 0.0)):.16g}, {i22:.16g}, {torsion:.16g}",
                ", ".join(f"{value:.16g}" for value in orientation),
                f"{young:.16g}, {shear:.16g}",
            ])
            selected=material_data.get("_damping") or damping
            if selected:
                alpha, beta = (float(selected.get(key,0)) for key in ("rayleigh_alpha","rayleigh_beta"))
                if not all(math.isfinite(v) and v>=0 for v in (alpha,beta)):
                    raise ValueError("Rayleigh alpha/beta must be finite and nonnegative")
                lines.append(f"*Damping, alpha={alpha:.16g}, beta={beta:.16g}")
    for section_name, labels in sorted(truss_groups.items()):
        set_name = f"E_TRUSS_{safe_name(section_name)}"
        _write_labels(lines, "Elset", set_name, labels)
        section = mesh.sections[section_name]
        material = safe_name(section_materials.get(section_name) or section.get("material") or section_name)
        area = max(float(section.get("area", 0.0)), 1.0e-12)
        lines.extend([
            f"*Solid Section, elset={set_name}, material={material}",
            f"{area:.16g}",
        ])


def _write_bc_rows(lines: list[str], set_name: str, bc, excluded_dof=None) -> None:
    excluded_dofs = set(excluded_dof or []) if isinstance(excluded_dof, (set, list, tuple)) else ({excluded_dof} if excluded_dof else set())
    values = ((1, bc.u1), (2, bc.u2), (3, bc.u3), (4, bc.ur1), (5, bc.ur2), (6, bc.ur3))
    for dof, enabled in values:
        if enabled and dof not in excluded_dofs:
            lines.append(f"{safe_name(set_name)}, {dof}, {dof}")


def _amplitude_lines(name: str, time_values, values, *, time_mode="STEP TIME") -> list[str]:
    if time_mode != "STEP TIME":
        raise ValueError("Cross-step TOTAL TIME amplitudes are unsupported without explicit event time shifts")
    if len(time_values) != len(values) or len(time_values) < 2 or float(time_values[0]) != 0:
        raise ValueError("Dynamic amplitude must contain matching arrays starting at step time 0")
    if any(not math.isfinite(float(t)) or not math.isfinite(float(v)) for t,v in zip(time_values,values)) or any(float(b)<=float(a) for a,b in zip(time_values,time_values[1:])):
        raise ValueError("Dynamic amplitude time must be finite and strictly increasing")
    lines = [f"*Amplitude, name={safe_name(name)}, time={time_mode}"]
    pairs = [(float(t), float(v)) for t, v in zip(time_values, values)]
    for start in range(0, len(pairs), 4):
        tokens = []
        for t, value in pairs[start:start + 4]:
            tokens.extend([f"{t:.12g}", f"{value:.12g}"])
        lines.append(", ".join(tokens))
    return lines


def wind_node_series(wind):
    """Assemble shared nodes before writing one load per node/DOF."""
    import numpy as np
    forces=np.asarray(wind["forces"],dtype=float)
    if forces.shape!=(len(wind["time"]),len(wind["points"]),3) or not np.all(np.isfinite(forces)):
        raise ValueError("Wind force tensor must be finite [time,point,XYZ]")
    mapping={}
    for index,point in enumerate(wind["points"]):
        weights=point.get("node_weights")
        if not weights or abs(sum(float(value) for value in weights.values())-1)>1e-9:
            raise ValueError("Regenerate legacy load points: conservative node weights are required")
        for node,weight in weights.items():
            if not math.isfinite(float(weight)) or float(weight)<0:
                raise ValueError("Invalid wind mapping weight")
            mapping.setdefault(int(node),[]).append((index,float(weight)))
    for node,terms in sorted(mapping.items()):
        values=sum((forces[:,index,:]*weight for index,weight in terms),np.zeros((len(wind["time"]),3)))
        for component in range(3):
            if np.max(np.abs(values[:,component]))>1e-14:
                yield node,component+1,values[:,component]

def write_inp(
    config: MultiTowerConfig,
    output_path: Path,
    *,
    wind: dict | None = None,
    seismic: dict | None = None,
    damping: dict | None = None,
    material_nonlinearity: dict | None = None,
) -> dict:
    """Write a solver-ready Abaqus keyword file without Abaqus/CAE."""
    mesh = build_mesh(config)
    if seismic and seismic.get("support_mode","tower_surface_motion_fixed_terminals")!="tower_surface_motion_fixed_terminals":
        raise ValueError("Unsupported support mode: only explicit tower-surface motion with fixed terminal anchors is implemented")
    damping=dict(damping or {})
    for key,value in damping.items():
        if key.startswith("rayleigh_") and (not math.isfinite(float(value)) or float(value)<0):
            raise ValueError("Rayleigh coefficients must be finite and nonnegative: "+key)
    mode=damping.get("mode","overall")
    if mode not in ("overall","separate","tower_line_separate"):
        raise ValueError("Unsupported damping mode: "+str(mode))
    if mode in ("separate","tower_line_separate"):
        for element in mesh.elements:
            role="tower" if element.kind in ("tower","insulator") else "line"
            original=element.section
            derived=original+"__DAMP_"+role
            if derived not in mesh.sections:
                section=dict(mesh.sections[original])
                name=section["material"]+"__DAMP_"+role
                mesh.materials[name]=dict(mesh.materials[section["material"]],_base_material=section["material"],_damping={
                    "rayleigh_alpha":damping.get("rayleigh_alpha_"+role,0),
                    "rayleigh_beta":damping.get("rayleigh_beta_"+role,0)})
                section["material"]=name
                mesh.sections[derived]=section
            element.section=derived
    lines = [
        "*Heading",
        f"** TLS WebUI portable model: {config.model_name}",
        "** Generated without MATLAB or Abaqus/CAE",
        "*Preprint, echo=NO, model=NO, history=NO, contact=NO",
        "*Node",
    ]
    lines.extend(f"{label}, {xyz[0]:.16g}, {xyz[1]:.16g}, {xyz[2]:.16g}" for label, xyz in sorted(mesh.nodes.items()))
    by_type: dict[str, list[Element]] = {}
    for element in mesh.elements:
        by_type.setdefault(element.element_type.upper(), []).append(element)
    for element_type, elements in sorted(by_type.items()):
        lines.append(f"*Element, type={element_type}")
        lines.extend(f"{item.id}, {item.ni}, {item.nj}" for item in elements)
    for name, labels in sorted(mesh.node_sets.items()):
        _write_labels(lines, "Nset", name, labels)
    for name, labels in sorted(mesh.element_sets.items()):
        _write_labels(lines, "Elset", name, labels)

    wind_sets = {}
    if wind:
        for index, point in enumerate(wind["points"], 1):
            set_name = f"SET_WIND_{index:05d}"
            labels = sorted(set(int(value) for value in point["node_labels"]))
            _write_labels(lines, "Nset", set_name, labels)
            wind_sets[index - 1] = (set_name, max(len(labels), 1))

    resolved_materials, section_materials, material_audit = _resolved_materials(mesh, material_nonlinearity)
    _write_materials(lines, resolved_materials, damping)
    _write_sections(lines, mesh, section_materials, resolved_materials, damping)
    stress_rows = [element for element in mesh.elements if element.initial_stress is not None]
    if stress_rows:
        lines.append("*Initial Conditions, type=STRESS")
        lines.extend(f"{item.id}, {float(item.initial_stress):.16g}" for item in stress_rows)

    if wind:
        time_values = wind["time"]
        forces = wind["forces"]
        initial_values=wind.get('initial_forces')
        initial_node_forces={}
        if initial_values is not None:
            import numpy as np
            initial_values=np.asarray(initial_values,dtype=float)
            if initial_values.shape!=(len(wind['points']),3) or not np.isfinite(initial_values).all():
                raise ValueError('Invalid initial wind-force mapping')
            for node,dof,values in wind_node_series(dict(points=wind['points'],time=[0.,1.],forces=np.repeat(initial_values[None,:,:],2,axis=0))):
                initial_node_forces[(node,dof)]=float(values[0])
        wind_active=[]
        import numpy as np
        for node,dof,series in wind_node_series(wind):
            name=f"AMP_WIND_NODE_{node}_{dof}"
            lines.extend(_amplitude_lines(name,time_values,series))
            mean=float(np.trapezoid(series,time_values)/(time_values[-1]-time_values[0])) if hasattr(np,"trapezoid") else float(np.trapz(series,time_values)/(time_values[-1]-time_values[0]))
            if initial_values is not None:mean=initial_node_forces.get((node,dof),0.)
            wind_active.append((node,dof,name,mean))
        initialization=(wind.get("analysis") or {}).get("wind_initialization","ramp_mean_then_fluctuation")
        requested_initialization=initialization
        if initialization=='auto_equilibrium':initialization='ramp_mean_then_fluctuation'
        if initialization not in ("sudden","ramp_mean_then_fluctuation"):
            raise ValueError("Unsupported wind_initialization")
        ramp_duration=1. if requested_initialization=="auto_equilibrium" else float((wind.get("analysis") or {}).get("mean_ramp_duration_s",1))
        if not math.isfinite(ramp_duration) or ramp_duration<=0:
            raise ValueError("Mean-wind ramp duration must be positive and finite")
        if initialization=="ramp_mean_then_fluctuation":
            lines.extend(_amplitude_lines("AMP_MEAN_WIND_RAMP",[0,ramp_duration],[0,1]))
    if seismic:
        for index, assignment in enumerate(seismic.get("assignments", []), 1):
            lines.extend(_amplitude_lines(
                f"AMP_SEIS_{safe_name(assignment['tower_name'])}_{assignment['direction']}",
                assignment["time"], assignment["values"],
            ))

        tower_transforms = {}
        for assignment in seismic.get("assignments", []):
            coordinate_system = str(assignment.get("coordinate_system") or "global").strip().lower()
            if coordinate_system == "global":
                continue
            tower_name = str(assignment["tower_name"])
            angle = float(assignment.get("axis_angle_deg", 0.0) or 0.0)
            existing = tower_transforms.get(tower_name)
            if existing is not None and abs(existing - angle) > 1.0e-9:
                raise ValueError(f"Inconsistent seismic axis angle for tower {tower_name}")
            tower_transforms[tower_name] = angle
        for tower_name, angle in sorted(tower_transforms.items()):
            theta = math.radians(angle)
            c, s = math.cos(theta), math.sin(theta)
            lines.extend([
                f"*Transform, nset=SET_BASE_{safe_name(tower_name)}, type=R",
                f"{c:.16g}, {s:.16g}, 0., {-s:.16g}, {c:.16g}, 0.",
            ])

    lines.append("** INITIAL BOUNDARY CONDITIONS")
    lines.append("*Boundary")
    for point in config.chain_points:
        if point.kind == "tower":
            _write_bc_rows(lines, f"SET_BASE_{safe_name(point.name)}", config.tower_base_bc)
        elif point.kind == "terminal":
            _write_bc_rows(lines, f"SET_TERM_{safe_name(point.name)}", config.terminal_bc)

    lines.extend([
        "*Step, name=Step-Gravity, nlgeom=YES, inc=5000",
        "*Static, stabilize=0.0002",
        "0.005, 1., 1e-08, 0.02",
        "*Dload",
        "E_ALL, GRAV, 9.81, 0., 0., -1.",
        "*Output, field, number interval=1",
        "*Node Output",
        "RF, U",
        "*Element Output, directions=YES",
        "NFORC, S, SF",
        "*Output, history, variable=PRESELECT, frequency=1",
        "*End Step",
        "** Remove the artificial viscous support introduced during gravity seating.",
        "** Gravity load and boundary conditions propagate into this unstabilized step.",
        "*Step, name=Step-Gravity-Relax, nlgeom=YES, inc=5000",
        "*Static",
        "0.005, 1., 1e-08, 0.02",
        "*Output, field, number interval=1",
        "*Node Output",
        "RF, U",
        "*Element Output, directions=YES",
        "NFORC, S, SF",
        "*Output, history, variable=PRESELECT, frequency=1",
        "*End Step",
    ])

    if wind:
        duration = float(wind["time"][-1]) if len(wind["time"]) else float(wind.get("duration", 1.0))
        dt = float(wind.get("dt", 0.05))
        analysis = wind.get("analysis", {})
        initial = float(analysis.get("initial_time_step",max(dt * 0.1, 1.0e-8)))
        minimum = float(analysis.get("min_time_step",max(dt * 1.0e-4, 1.0e-8)))
        maximum = float(analysis.get("max_time_step",dt))
        if not all(math.isfinite(value) and value>0 for value in (initial,minimum,maximum)) or not minimum<=initial<=maximum:
            raise ValueError("Wind increments must satisfy 0 < minimum <= initial <= maximum")
        field_frequency = int(analysis.get("output_interval_field",10))
        history_frequency = int(analysis.get("output_interval_history",1))
        if field_frequency<1 or history_frequency<1:
            raise ValueError("Output frequencies must be positive integers")
        if initialization=="ramp_mean_then_fluctuation":
            lines.extend(["*Step, name=Step-Mean-Wind, nlgeom=YES, inc=10000","*Static",
                          f"{min(.01,ramp_duration/20):.16g}, {ramp_duration:.16g}, 1e-08, {ramp_duration/20:.16g}",
                          "*Cload, amplitude=AMP_MEAN_WIND_RAMP"])
            lines.extend(f"{node}, {dof}, {mean:.16g}" for node,dof,name,mean in wind_active)
            lines.extend(["*Output, field, number interval=1","*Node Output","U, RF","*Output, history, variable=PRESELECT","*End Step"])
        lines.extend([
            "*Step, name=Step-Wind, nlgeom=YES, inc=1000000",
            "*Dynamic",
            f"{initial:.16g}, {duration:.16g}, {minimum:.16g}, {maximum:.16g}",
        ])
        for node,dof,name,mean in wind_active:
            lines.extend([f"*Cload, amplitude={name}, op=NEW",f"{node}, {dof}, 1."])
        lines.extend([
            f"*Output, field, frequency={field_frequency}",
            "*Node Output",
            "A, RF, U, V",
            "*Element Output, directions=YES",
            "E, LE, NFORC, PE, PEEQ, S, SF",
        ])
        history_sets = [
            name for name in sorted(mesh.node_sets)
            if name.startswith("SET_TOP_")
            or name.startswith("SET_BASE_")
            or name.startswith("SET_MID_")
        ]
        for set_name in history_sets:
            lines.extend([
                f"*Output, history, frequency={history_frequency}",
                f"*Node Output, nset={set_name}",
                "A, RF, U, V",
            ])
        lines.append("*End Step")

    if seismic:
        assignments = seismic.get("assignments", [])
        history_duration = max((float(item["time"][-1]) for item in assignments if len(item["time"])), default=1.0)
        duration = float(seismic.get("duration", history_duration))
        if not assignments or not math.isfinite(duration) or duration<=0 or any(abs(float(item["time"][-1])-duration)>1e-8 for item in assignments):
            raise ValueError("All seismic records must end at the declared analysis duration; no implicit tail hold/truncation")
        initial = float(seismic.get("initial_time_step", 0.01))
        minimum = float(seismic.get("min_time_step", 1.0e-6))
        maximum = float(seismic.get("max_time_step", 0.02))
        if not all(math.isfinite(v) and v>0 for v in (initial,minimum,maximum)) or not minimum<=initial<=maximum:
            raise ValueError("Seismic increments must satisfy 0 < minimum <= initial <= maximum")
        direction_dofs = {}
        for item in assignments:
            direction_dofs.setdefault(item["tower_name"], set()).add(
                {"X": 1, "Y": 2, "Z": 3}[str(item["direction"]).upper()]
            )
        lines.extend([
            "*Step, name=Step-Seismic, nlgeom=YES, inc=1000000",
            "*Dynamic",
            f"{initial:.16g}, {duration:.16g}, {minimum:.16g}, {maximum:.16g}",
            "*Boundary, op=NEW",
        ])
        for point in config.chain_points:
            if point.kind == "tower":
                _write_bc_rows(
                    lines, f"SET_BASE_{safe_name(point.name)}", config.tower_base_bc,
                    excluded_dof=direction_dofs.get(point.name),
                )
            elif point.kind == "terminal":
                _write_bc_rows(lines, f"SET_TERM_{safe_name(point.name)}", config.terminal_bc)
        for item in assignments:
            direction = str(item["direction"]).upper()
            dof = {"X": 1, "Y": 2, "Z": 3}[direction]
            lines.extend([
                f"*Boundary, amplitude=AMP_SEIS_{safe_name(item['tower_name'])}_{direction}, type=ACCELERATION, op=NEW",
                f"SET_BASE_{safe_name(item['tower_name'])}, {dof}, {dof}, {float(item.get('scale', 1.0)):.16g}",
            ])
        lines.extend([
            f"*Output, field, frequency={max(1, int(seismic.get('field_frequency', 1)))}",
            "*Node Output",
            "A, RF, U, V",
            "*Element Output, directions=YES",
            "E, LE, NFORC, PE, PEEQ, S, SF",
            f"*Output, history, variable=PRESELECT, frequency={max(1, int(seismic.get('history_frequency', 1)))}",
            "*End Step",
        ])

    output_path = Path(output_path)
    io_path(output_path.parent).mkdir(parents=True, exist_ok=True)
    io_path(output_path).write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    towers=[{"name":name,"node_labels":labels,"element_labels":mesh.tower_elements[name],
             "base_set":"SET_BASE_"+safe_name(name),"top_set":"SET_TOP_"+safe_name(name)} for name,labels in mesh.tower_nodes.items()]
    wires=[{"name":name,"node_labels":labels,"element_labels":mesh.wire_elements[name],**mesh.wire_metadata[name]} for name,labels in mesh.wire_nodes.items()]
    supports=[{"name":point.name,"role":point.kind,"node_set":("SET_BASE_" if point.kind=="tower" else "SET_TERM_")+safe_name(point.name),
               "binding":"moving_with_site" if seismic and point.name in direction_dofs else "fixed"}
              for point in config.chain_points if point.kind in ("tower","terminal")]
    model_manifest={"schema_version":2,"layout":"flat","instance_name":"resolve-single-odb-instance",
        "towers":towers,"conductors":[row for row in wires if row.get("kind")=="conductor"],
        "ground_wires":[row for row in wires if row.get("kind")!="conductor"],"wires":wires,
        "insulators":mesh.insulator_records,"terminal_anchors":[row for row in supports if row["role"]=="terminal"],
        "supports":supports,"node_sets":mesh.node_sets,"element_sets":mesh.element_sets,
        "nodes":mesh.nodes,"elements":[vars(item) for item in mesh.elements]}
    model_path=output_path.with_suffix(".model_manifest.json")
    io_path(model_path).write_text(json.dumps(model_manifest,ensure_ascii=False,indent=2),encoding="utf-8")
    metadata = {
        "runtime": "python",
        "schema_version": 2,
        "amplitude_time": "STEP TIME",
        "pre_dynamic_total_time_s": 2.0 + (ramp_duration if wind and initialization=='ramp_mean_then_fluctuation' else 0.0),
        "gravity_equilibrium_step": "Step-Gravity-Relax",
        "gravity_relaxation_unstabilized": True,
        "model_manifest":str(model_path.resolve()),"support_manifest":supports,"damping":damping,
        "seismic_support_assumption":"tower motion with explicitly fixed terminal anchors" if seismic else "fixed ground supports",
        "wind_initialization":requested_initialization if wind else "not_applicable",
        "wind_initial_equilibrium":wind.get('initial_equilibrium',{'scope':'record_mean'}) if wind else {},
        "damping_groups":{'tower':['tower','insulator'],'line':['conductor','ground']} if mode in ('separate','tower_line_separate') else {'overall':['tower','insulator','conductor','ground']},
        "inp_file": str(output_path.resolve()),
        "node_count": len(mesh.nodes),
        "element_count": len(mesh.elements),
        "tower_count": len(mesh.tower_nodes),
        "wire_count": len(mesh.wire_nodes),
        "wind_step": bool(wind),
        "seismic_step": bool(seismic),
        "material_nonlinearity": {
            "enabled": _material_nonlinearity_enabled(material_nonlinearity),
            "model": str((material_nonlinearity or {}).get("model") or "elastic"),
            "section_assignments": material_audit,
        },
    }
    io_path(output_path.with_suffix(".portable.json")).write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return metadata


def write_static_inp(case_json: str | Path, output_path: str | Path) -> dict:
    return write_inp(MultiTowerConfig.from_json(str(case_json)), Path(output_path))


def copy_as_analysis_inp(source: str | Path, target: str | Path) -> None:
    io_path(Path(target).parent).mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)
