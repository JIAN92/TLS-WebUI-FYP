# -*- coding: utf-8 -*-
from __future__ import print_function

"""多塔多跨 case 数据解析模块。

功能定位：
- 读取 MATLAB 导出的 multitower_case.json；
- 解析塔位、塔型、挂点、导线、地线、绝缘子和边界条件；
- 生成导线/地线悬链线几何定义，供 Abaqus 建模脚本使用。
"""

# 多塔多跨 case 数据模型：负责读取 JSON、校验拓扑，并生成导线悬链线定义。

import csv
import io
import json
import math
import os
import re
import sys


try:
    text_type = unicode
except NameError:
    text_type = str

try:
    binary_type = str
except NameError:
    binary_type = bytes


def _f(value, label):
    try:
        return float(value)
    except Exception as exc:
        raise ValueError("%s must be numeric, got %r" % (label, value))


def _safe_name(text):
    name = re.sub(r"[^0-9A-Za-z_]+", "_", text_type(text).strip())
    name = re.sub(r"_+", "_", name).strip("_")
    if not name:
        name = "X"
    if name[0].isdigit():
        name = "S_" + name
    return name[:60]


def _read_json(path):
    with io.open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def _write_json(path, data):
    with io.open(path, "w", encoding="utf-8") as f:
        f.write(text_type(json.dumps(data, ensure_ascii=False, indent=2)))


def _abspath(base_dir, path_text):
    path_text = _to_text(path_text or "")
    if not path_text:
        return os.path.abspath(base_dir)
    if os.path.isabs(path_text):
        return os.path.abspath(path_text)
    return os.path.abspath(os.path.join(base_dir, path_text))


def _to_text(value):
    if isinstance(value, text_type):
        return value
    if isinstance(value, binary_type):
        fsenc = sys.getfilesystemencoding() or "utf-8"
        try:
            return value.decode(fsenc)
        except Exception:
            return value.decode("utf-8")
    return text_type(value)


def _to_bool(value, default=False):
    if value is None:
        return bool(default)
    if isinstance(value, bool):
        return value
    s = text_type(value).strip().lower()
    if s in ("1", "true", "yes", "y", "on"):
        return True
    if s in ("0", "false", "no", "n", "off"):
        return False
    return bool(value)


def _ensure_list(value):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    if isinstance(value, tuple):
        return list(value)
    return [value]


def _obj_to_dict(value):
    if isinstance(value, list):
        return [_obj_to_dict(v) for v in value]
    if isinstance(value, tuple):
        return [_obj_to_dict(v) for v in value]
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            out[key] = _obj_to_dict(item)
        return out
    if hasattr(value, "to_dict"):
        return value.to_dict()
    return value


class Slot(object):
    def __init__(self, name, x, y, z):
        self.name = _to_text(name)
        self.x = float(x)
        self.y = float(y)
        self.z = float(z)

    def to_dict(self):
        return {
            "name": self.name,
            "x": self.x,
            "y": self.y,
            "z": self.z,
        }


class SlotGroup(object):
    def __init__(self, conductor=None, ground=None):
        self.conductor = list(conductor or [])
        self.ground = list(ground or [])

    def to_dict(self):
        return {
            "conductor": _obj_to_dict(self.conductor),
            "ground": _obj_to_dict(self.ground),
        }


class TemplateDef(object):
    def __init__(
        self,
        static_dir,
        base_points_local,
        tower_part_name="P_TOWER",
        tower_wind_z_levels_local=None,
        tower_segment_types=None,
        tower_segment_source="",
    ):
        self.static_dir = _to_text(static_dir)
        self.base_points_local = [list(map(float, row)) for row in (base_points_local or [])]
        self.tower_part_name = _to_text(tower_part_name)
        self.tower_wind_z_levels_local = [float(v) for v in (tower_wind_z_levels_local or [])]
        self.tower_segment_types = [_to_text(v) for v in (tower_segment_types or [])]
        self.tower_segment_source = _to_text(tower_segment_source)

    def to_dict(self):
        return {
            "static_dir": self.static_dir,
            "base_points_local": self.base_points_local,
            "tower_part_name": self.tower_part_name,
            "tower_wind_z_levels_local": self.tower_wind_z_levels_local,
            "tower_segment_types": self.tower_segment_types,
            "tower_segment_source": self.tower_segment_source,
        }


class ChainPoint(object):
    def __init__(self, name, kind, x, y, z, template="", slot_group="default", tower_direction_deg=0.0):
        self.name = _to_text(name)
        self.kind = _to_text(kind).lower()
        self.x = float(x)
        self.y = float(y)
        self.z = float(z)
        self.template = _to_text(template)
        self.slot_group = _to_text(slot_group)
        self.tower_direction_deg = float(tower_direction_deg)

    def to_dict(self):
        return {
            "name": self.name,
            "kind": self.kind,
            "x": self.x,
            "y": self.y,
            "z": self.z,
            "template": self.template,
            "slot_group": self.slot_group,
            "tower_direction_deg": self.tower_direction_deg,
        }


class WireKindParams(object):
    # nseg 按悬链线节点数计。
    # 默认 nseg=31，表示 31 个节点、30 个单元。
    def __init__(
        self,
        enabled=True,
        nseg=31,
        t_horizontal_n=0.0,
        w_npm=0.0,
        mat_tag="",
        sec_tag="",
        elem_type="T3D2",
    ):
        self.enabled = bool(enabled)
        self.nseg = int(nseg)
        self.t_horizontal_n = float(t_horizontal_n)
        self.w_npm = float(w_npm)
        self.mat_tag = _to_text(mat_tag)
        self.sec_tag = _to_text(sec_tag)
        self.elem_type = _to_text(elem_type)

    def copy(self):
        return WireKindParams(
            enabled=self.enabled,
            nseg=self.nseg,
            t_horizontal_n=self.t_horizontal_n,
            w_npm=self.w_npm,
            mat_tag=self.mat_tag,
            sec_tag=self.sec_tag,
            elem_type=self.elem_type,
        )

    def to_dict(self):
        return {
            "enabled": self.enabled,
            "nseg": self.nseg,
            "t_horizontal_n": self.t_horizontal_n,
            "w_npm": self.w_npm,
            "mat_tag": self.mat_tag,
            "sec_tag": self.sec_tag,
            "elem_type": self.elem_type,
        }


class SpanDef(object):
    def __init__(self, name, from_name, to_name, conductor, ground):
        self.name = _to_text(name)
        self.from_name = _to_text(from_name)
        self.to_name = _to_text(to_name)
        self.conductor = conductor
        self.ground = ground

    def to_dict(self):
        return {
            "name": self.name,
            "from_name": self.from_name,
            "to_name": self.to_name,
            "from": self.from_name,
            "to": self.to_name,
            "conductor": _obj_to_dict(self.conductor),
            "ground": _obj_to_dict(self.ground),
        }


class InsulatorKind(object):
    def __init__(
        self,
        enable=False,
        length=0.0,
        part_name="",
        mat_tag="INSULATOR_EQ",
        sec_tag="INS_SUS_EQ",
        wind_diameter_m=0.25,
        section_area_m2=1.0e-4,
    ):
        self.enable = bool(enable)
        self.length = float(length)
        self.part_name = _to_text(part_name)
        self.mat_tag = _to_text(mat_tag)
        self.sec_tag = _to_text(sec_tag)
        self.wind_diameter_m = float(wind_diameter_m)
        self.section_area_m2 = float(section_area_m2)

    def to_dict(self):
        return {
            "enable": self.enable,
            "length": self.length,
            "part_name": self.part_name,
            "mat_tag": self.mat_tag,
            "sec_tag": self.sec_tag,
            "wind_diameter_m": self.wind_diameter_m,
            "section_area_m2": self.section_area_m2,
        }


class InsulatorConfig(object):
    def __init__(self, conductor, ground):
        self.conductor = conductor
        self.ground = ground

    def to_dict(self):
        return {
            "conductor": _obj_to_dict(self.conductor),
            "ground": _obj_to_dict(self.ground),
        }


class BoundaryConfig(object):
    def __init__(self, u1=True, u2=True, u3=True, ur1=False, ur2=False, ur3=False):
        self.u1 = bool(u1)
        self.u2 = bool(u2)
        self.u3 = bool(u3)
        self.ur1 = bool(ur1)
        self.ur2 = bool(ur2)
        self.ur3 = bool(ur3)

    def to_dict(self):
        return {
            "u1": self.u1,
            "u2": self.u2,
            "u3": self.u3,
            "ur1": self.ur1,
            "ur2": self.ur2,
            "ur3": self.ur3,
        }


class MultiTowerConfig(object):
    def __init__(
        self,
        project_name,
        model_name,
        output_dir,
        templates,
        slot_groups,
        chain_points,
        span_defaults,
        spans,
        insulators,
        tower_base_bc,
        terminal_bc,
        wind_dir_deg=30.0,
        u_ref=18.0,
        wind_model=None,
    ):
        self.project_name = _to_text(project_name)
        self.model_name = _to_text(model_name)
        self.output_dir = _to_text(output_dir)
        self.templates = templates
        self.slot_groups = slot_groups
        self.chain_points = list(chain_points)
        self.span_defaults = span_defaults
        self.spans = list(spans)
        self.insulators = insulators
        self.tower_base_bc = tower_base_bc
        self.terminal_bc = terminal_bc
        self.wind_dir_deg = float(wind_dir_deg)
        self.u_ref = float(u_ref)
        self.wind_model = _obj_to_dict(wind_model or {})

    @classmethod
    def from_json(cls, path):
        path = os.path.abspath(_to_text(path))
        data = _read_json(path)
        return cls.from_dict(data, base_dir=os.path.dirname(path))

    @classmethod
    def from_dict(cls, data, base_dir=None):
        base_dir = os.path.abspath("." if base_dir is None else _to_text(base_dir))

        templates = {}
        for key, item in data.get("templates", {}).items():
            static_dir = _to_text(item.get("static_dir", ""))
            templates[_to_text(key)] = TemplateDef(
                static_dir=_abspath(base_dir, static_dir),
                base_points_local=item.get("base_points_local", []),
                tower_part_name=item.get("tower_part_name", "P_TOWER"),
                tower_wind_z_levels_local=item.get("tower_wind_z_levels_local", []),
                tower_segment_types=item.get("tower_segment_types", []),
                tower_segment_source=item.get("tower_segment_source", ""),
            )

        slot_groups = {}
        for key, item in data.get("slot_groups", {}).items():
            slot_groups[_to_text(key)] = SlotGroup(
                conductor=[Slot(**slot) for slot in item.get("conductor", [])],
                ground=[Slot(**slot) for slot in item.get("ground", [])],
            )

        chain_points = []
        for item in data.get("chain_points", []):
            chain_points.append(
                ChainPoint(
                    name=item.get("name", ""),
                    kind=item.get("kind", ""),
                    x=item.get("x", 0.0),
                    y=item.get("y", 0.0),
                    z=item.get("z", 0.0),
                    template=item.get("template", ""),
                    slot_group=item.get("slot_group", "default"),
                    tower_direction_deg=item.get("tower_direction_deg", item.get("direction_deg", 0.0)),
                )
            )

        span_defaults = {}
        for key, item in data.get("span_defaults", {}).items():
            span_defaults[_to_text(key)] = WireKindParams(
                enabled=item.get("enabled", True),
                nseg=item.get("nseg", 31),
                t_horizontal_n=item.get("t_horizontal_n", 0.0),
                w_npm=item.get("w_npm", 0.0),
                mat_tag=item.get("mat_tag", ""),
                sec_tag=item.get("sec_tag", ""),
                elem_type=item.get("elem_type", "T3D2"),
            )

        raw_spans = data.get("spans", [])
        if not raw_spans:
            raw_spans = []
            for idx in range(len(chain_points) - 1):
                raw_spans.append(
                    {
                        "name": "SPAN_%02d" % (idx + 1),
                        "from": chain_points[idx].name,
                        "to": chain_points[idx + 1].name,
                    }
                )

        spans = []
        for item in raw_spans:
            spans.append(
                SpanDef(
                    name=item.get("name", ""),
                    from_name=item.get("from", ""),
                    to_name=item.get("to", ""),
                    conductor=_merge_wire_kind(span_defaults.get("conductor"), item.get("conductor", {})),
                    ground=_merge_wire_kind(span_defaults.get("ground"), item.get("ground", {})),
                )
            )

        ins_data = data.get("insulators", {})
        insulators = InsulatorConfig(
            conductor=_parse_insulator_kind(ins_data.get("conductor", {}), "P_INS_SUS_COND"),
            ground=_parse_insulator_kind(ins_data.get("ground", {}), "P_INS_SUS_GND"),
        )

        tower_base_bc = _parse_bc(data.get("tower_base_bc", {}), rotations=True)
        terminal_bc = _parse_bc(data.get("terminal_bc", {}), rotations=False)

        cfg = cls(
            project_name=data.get("project_name", "tls_multi"),
            model_name=data.get("model_name", "TLS_MULTI"),
            output_dir=_abspath(base_dir, data.get("output_dir", "out")),
            templates=templates,
            slot_groups=slot_groups,
            chain_points=chain_points,
            span_defaults=span_defaults,
            spans=spans,
            insulators=insulators,
            tower_base_bc=tower_base_bc,
            terminal_bc=terminal_bc,
            wind_dir_deg=data.get("wind_dir_deg", 30.0),
            u_ref=data.get("u_ref", 18.0),
            wind_model=data.get("wind_model", {}),
        )
        cfg.validate()
        return cfg

    def to_dict(self):
        return {
            "project_name": self.project_name,
            "model_name": self.model_name,
            "output_dir": self.output_dir,
            "templates": _obj_to_dict(self.templates),
            "slot_groups": _obj_to_dict(self.slot_groups),
            "chain_points": _obj_to_dict(self.chain_points),
            "span_defaults": _obj_to_dict(self.span_defaults),
            "spans": _obj_to_dict(self.spans),
            "insulators": _obj_to_dict(self.insulators),
            "tower_base_bc": _obj_to_dict(self.tower_base_bc),
            "terminal_bc": _obj_to_dict(self.terminal_bc),
            "wind_dir_deg": self.wind_dir_deg,
            "u_ref": self.u_ref,
            "wind_model": _obj_to_dict(self.wind_model),
        }

    def validate(self):
        single_tower = len(self.chain_points) == 1 and self.chain_points[0].kind == "tower"
        if not single_tower:
            if len(self.chain_points) < 3:
                raise ValueError("chain_points must contain one isolated tower or terminal -> tower -> terminal")
            if self.chain_points[0].kind != "terminal" or self.chain_points[-1].kind != "terminal":
                raise ValueError("first and last chain point must be terminal")
            for point in self.chain_points[1:-1]:
                if point.kind != "tower":
                    raise ValueError("intermediate chain points must be tower: %s" % point.name)

        names = [p.name for p in self.chain_points]
        if len(names) != len(set(names)):
            raise ValueError("chain point names must be unique")

        for point in self.chain_points:
            if point.slot_group not in self.slot_groups:
                raise ValueError("slot_group %s not found for point %s" % (point.slot_group, point.name))
            if point.kind == "tower" and point.template not in self.templates:
                raise ValueError("template %s not found for tower %s" % (point.template, point.name))

        span_map = set()
        for i in range(len(self.chain_points) - 1):
            span_map.add((self.chain_points[i].name, self.chain_points[i + 1].name))

        seen = set()
        point_names = set(names)
        point_map = self.point_map()
        for span in self.spans:
            key = (span.from_name, span.to_name)
            if key not in span_map:
                raise ValueError("span %s must connect successive chain points: %s -> %s" % (span.name, span.from_name, span.to_name))
            if span.name in seen:
                raise ValueError("duplicate span name: %s" % span.name)
            if span.from_name not in point_names or span.to_name not in point_names:
                raise ValueError("span %s references unknown points" % span.name)
            seen.add(span.name)
            self._validate_wire_kind(span.name + ".conductor", span.conductor)
            self._validate_wire_kind(span.name + ".ground", span.ground)

            start_group = self.slot_groups[point_map[span.from_name].slot_group]
            end_group = self.slot_groups[point_map[span.to_name].slot_group]
            if span.conductor.enabled and len(start_group.conductor) != len(end_group.conductor):
                raise ValueError("span %s conductor slot counts differ at both ends" % span.name)
            if span.ground.enabled and len(start_group.ground) != len(end_group.ground):
                raise ValueError("span %s ground slot counts differ at both ends" % span.name)

        for name, tpl in self.templates.items():
            static_dir = tpl.static_dir
            for req in ("tower_parametric_nodes.csv", "tower_parametric_elems.csv", "matlib_tls.csv", "seclib_tls.csv"):
                if not os.path.isfile(os.path.join(static_dir, req)):
                    raise ValueError("template %s missing %s under %s" % (name, req, static_dir))
            if not tpl.base_points_local:
                raise ValueError("template %s must define base_points_local" % name)

    def _validate_wire_kind(self, label, kind):
        if not kind.enabled:
            return
        if kind.nseg < 2:
            raise ValueError("%s nseg must be >= 2" % label)
        if kind.t_horizontal_n <= 0.0:
            raise ValueError("%s t_horizontal_n must be positive" % label)
        if kind.w_npm <= 0.0:
            raise ValueError("%s w_npm must be positive" % label)
        if not kind.mat_tag or not kind.sec_tag:
            raise ValueError("%s mat_tag and sec_tag are required" % label)

    def point_map(self):
        return dict((item.name, item) for item in self.chain_points)

    def span_summary(self):
        rows = []
        point_map = self.point_map()
        for span in self.spans:
            p0 = point_map[span.from_name]
            p1 = point_map[span.to_name]
            rows.append(
                {
                    "name": span.name,
                    "from": span.from_name,
                    "to": span.to_name,
                    "length": math.sqrt((p1.x - p0.x) ** 2 + (p1.y - p0.y) ** 2 + (p1.z - p0.z) ** 2),
                    "conductor_enabled": span.conductor.enabled,
                    "ground_enabled": span.ground.enabled,
                }
            )
        return rows


def _merge_wire_kind(base, override):
    base = WireKindParams() if base is None else base.copy()
    for key in ("enabled", "nseg", "t_horizontal_n", "w_npm", "mat_tag", "sec_tag", "elem_type"):
        if key in override:
            setattr(base, key, override[key])
    base.enabled = _to_bool(base.enabled, True)
    base.nseg = int(base.nseg)
    base.t_horizontal_n = float(base.t_horizontal_n)
    base.w_npm = float(base.w_npm)
    base.mat_tag = _to_text(base.mat_tag)
    base.sec_tag = _to_text(base.sec_tag)
    base.elem_type = _to_text(base.elem_type)
    return base


def _parse_insulator_kind(data, default_part_name):
    return InsulatorKind(
        enable=_to_bool(data.get("enable", False), False),
        length=float(data.get("length", 0.0)),
        part_name=data.get("part_name", default_part_name),
        mat_tag=data.get("mat_tag", "INSULATOR_EQ"),
        sec_tag=data.get("sec_tag", "INS_SUS_EQ"),
        wind_diameter_m=float(data.get("wind_diameter_m", 0.25)),
        section_area_m2=float(data.get("section_area_m2", 1.0e-4)),
    )


def _parse_bc(data, rotations):
    return BoundaryConfig(
        u1=_to_bool(data.get("u1", True), True),
        u2=_to_bool(data.get("u2", True), True),
        u3=_to_bool(data.get("u3", True), True),
        ur1=_to_bool(data.get("ur1", rotations), rotations),
        ur2=_to_bool(data.get("ur2", rotations), rotations),
        ur3=_to_bool(data.get("ur3", rotations), rotations),
    )


def absolute_slot_xyz(point, slot):
    theta = math.radians(float(getattr(point, "tower_direction_deg", 0.0)))
    cosine, sine = math.cos(theta), math.sin(theta)
    local_x = cosine * slot.x - sine * slot.y
    local_y = sine * slot.x + cosine * slot.y
    return (point.x + local_x, point.y + local_y, point.z + slot.z)


def slot_list_for_kind(group, wire_kind):
    return group.conductor if wire_kind == "conductor" else group.ground


def safe_name(text):
    return _safe_name(text)


def tower_instance_name(point_name):
    return _safe_name("I_%s" % point_name)


def wire_part_name(wire_name):
    return _safe_name("P_" + wire_name)


def wire_instance_name(wire_name):
    return _safe_name("I_" + wire_name)


def insulator_instance_name(tower_name, wire_kind, slot_name):
    return _safe_name("I_INS_%s_%s_%s" % (tower_name, wire_kind, slot_name))


def generate_catenary_3d(point_a, point_b, nseg, t_horizontal_n, w_npm):
    dx = point_b[0] - point_a[0]
    dy = point_b[1] - point_a[1]
    dz = point_b[2] - point_a[2]
    h = math.sqrt(dx * dx + dy * dy)
    if h < 1.0e-9:
        raise ValueError("Catenary endpoints have zero horizontal projection.")

    a = t_horizontal_n / w_npm
    u = h / (2.0 * a)
    sinh_u = math.sinh(u)
    if abs(sinh_u) < 1.0e-12:
        raise ValueError("Invalid catenary parameter.")
    c = a * math.asinh(-dz / (2.0 * a * sinh_u))
    b = -a * math.cosh((-h / 2.0 - c) / a)
    length = a * (math.sinh((h / 2.0 - c) / a) - math.sinh((-h / 2.0 - c) / a))

    dir_x = dx / h
    dir_y = dy / h
    xs = []
    ys = []
    zs = []
    x_local = []
    for i in range(int(nseg)):
        xl = -h / 2.0 + h * i / float(int(nseg) - 1)
        yl = a * math.cosh((xl - c) / a) + b
        s = xl + h / 2.0
        xs.append(point_a[0] + s * dir_x)
        ys.append(point_a[1] + s * dir_y)
        zs.append(point_a[2] + yl)
        x_local.append(xl)

    elem_xmid = []
    elem_tension = []
    for i in range(int(nseg) - 1):
        xm = 0.5 * (x_local[i] + x_local[i + 1])
        elem_xmid.append(xm)
        elem_tension.append(t_horizontal_n * math.cosh((xm - c) / a))

    return {
        "x": xs,
        "y": ys,
        "z": zs,
        "a": a,
        "b": b,
        "c": c,
        "h": h,
        "v": dz,
        "length": length,
        "elem_tension_n": elem_tension,
        "elem_xmid_local": elem_xmid,
    }


def build_wire_definitions(config):
    point_map = config.point_map()
    wires = []
    for span in config.spans:
        p0 = point_map[span.from_name]
        p1 = point_map[span.to_name]
        for wire_kind in ("conductor", "ground"):
            params = span.conductor if wire_kind == "conductor" else span.ground
            if not params.enabled:
                continue
            g0 = config.slot_groups[p0.slot_group]
            g1 = config.slot_groups[p1.slot_group]
            slots0 = slot_list_for_kind(g0, wire_kind)
            slots1 = slot_list_for_kind(g1, wire_kind)
            ins = config.insulators.conductor if wire_kind == "conductor" else config.insulators.ground
            dz_ins = float(ins.length) if ins.enable else 0.0
            for idx, pair in enumerate(zip(slots0, slots1), start=1):
                s0, s1 = pair
                slot_name = s0.name if s0.name == s1.name else "%s_%02d" % (wire_kind.upper(), idx)
                abs0_top = absolute_slot_xyz(p0, s0)
                abs1_top = absolute_slot_xyz(p1, s1)
                abs0_wire = (abs0_top[0], abs0_top[1], abs0_top[2] - dz_ins)
                abs1_wire = (abs1_top[0], abs1_top[1], abs1_top[2] - dz_ins)
                geom = generate_catenary_3d(abs0_wire, abs1_wire, params.nseg, params.t_horizontal_n, params.w_npm)
                wires.append(
                    {
                        "name": _safe_name("%s_%s_%s" % (span.name, wire_kind.upper(), slot_name)),
                        "span_name": span.name,
                        "wire_kind": wire_kind,
                        "wire_index": idx,
                        "slot_name": slot_name,
                        "from_slot_name": s0.name,
                        "to_slot_name": s1.name,
                        "from_point": p0.name,
                        "to_point": p1.name,
                        "from_point_kind": p0.kind,
                        "to_point_kind": p1.kind,
                        "from_slot_top": abs0_top,
                        "to_slot_top": abs1_top,
                        "from_wire_anchor": abs0_wire,
                        "to_wire_anchor": abs1_wire,
                        "mat_tag": params.mat_tag,
                        "sec_tag": params.sec_tag,
                        "elem_type": params.elem_type,
                        "nseg": params.nseg,
                        "t_horizontal_n": params.t_horizontal_n,
                        "w_npm": params.w_npm,
                        "geom": geom,
                    }
                )
    return wires


def build_tower_summary_rows(config):
    rows = []
    for idx, point in enumerate(config.chain_points, start=1):
        rows.append(
            {
                "index": idx,
                "name": point.name,
                "kind": point.kind,
                "x": point.x,
                "y": point.y,
                "z": point.z,
                "slot_group": point.slot_group,
                "template": point.template,
                "tower_direction_deg": point.tower_direction_deg,
            }
        )
    return rows


def build_wire_summary_rows(config):
    rows = []
    for wire in build_wire_definitions(config):
        geom = wire["geom"]
        rows.append(
            {
                "name": wire["name"],
                "span_name": wire["span_name"],
                "wire_kind": wire["wire_kind"],
                "wire_index": wire["wire_index"],
                "slot_name": wire["slot_name"],
                "from_point": wire["from_point"],
                "to_point": wire["to_point"],
                "from_point_kind": wire["from_point_kind"],
                "to_point_kind": wire["to_point_kind"],
                "from_x": wire["from_wire_anchor"][0],
                "from_y": wire["from_wire_anchor"][1],
                "from_z": wire["from_wire_anchor"][2],
                "to_x": wire["to_wire_anchor"][0],
                "to_y": wire["to_wire_anchor"][1],
                "to_z": wire["to_wire_anchor"][2],
                "nseg": wire["nseg"],
                "nelem": wire["nseg"] - 1,
                "t_horizontal_n": wire["t_horizontal_n"],
                "w_npm": wire["w_npm"],
                "mat_tag": wire["mat_tag"],
                "sec_tag": wire["sec_tag"],
                "elem_type": wire["elem_type"],
                "horizontal_projection_m": geom["h"],
                "vertical_delta_m": geom["v"],
                "curve_length_m": geom["length"],
                "catenary_a_m": geom["a"],
            }
        )
    return rows


def _write_csv(path, rows):
    path = os.path.abspath(_to_text(path))
    parent = os.path.dirname(path)
    if parent and not os.path.isdir(parent):
        os.makedirs(parent)
    fieldnames = []
    for row in rows:
        for key in row.keys():
            if key not in fieldnames:
                fieldnames.append(key)
    with io.open(path, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for row in rows:
            writer.writerow(row)


def export_case_bundle(config, out_dir):
    out_dir = os.path.abspath(text_type(out_dir))
    if not os.path.isdir(out_dir):
        os.makedirs(out_dir)

    summary = {
        "project_name": config.project_name,
        "model_name": config.model_name,
        "output_dir": config.output_dir,
        "wind_dir_deg": config.wind_dir_deg,
        "u_ref": config.u_ref,
        "n_chain_points": len(config.chain_points),
        "n_towers": sum(1 for item in config.chain_points if item.kind == "tower"),
        "n_terminals": sum(1 for item in config.chain_points if item.kind == "terminal"),
        "n_spans": len(config.spans),
        "n_wires": len(build_wire_definitions(config)),
        "span_summary": config.span_summary(),
    }

    paths = {
        "config_json": os.path.abspath(os.path.join(out_dir, "multitower_case.json")),
        "summary_json": os.path.abspath(os.path.join(out_dir, "multitower_summary.json")),
        "tower_csv": os.path.abspath(os.path.join(out_dir, "tower_points.csv")),
        "span_csv": os.path.abspath(os.path.join(out_dir, "span_summary.csv")),
        "wire_csv": os.path.abspath(os.path.join(out_dir, "wire_summary.csv")),
    }

    _write_json(paths["config_json"], config.to_dict())
    _write_json(paths["summary_json"], summary)
    _write_csv(paths["tower_csv"], build_tower_summary_rows(config))
    _write_csv(paths["span_csv"], config.span_summary())
    _write_csv(paths["wire_csv"], build_wire_summary_rows(config))
    return paths

