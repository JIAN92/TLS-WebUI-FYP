from __future__ import annotations

import csv
import math
import re
import shutil
from dataclasses import dataclass
from pathlib import Path


def _number(value, default=0.0) -> float:
    try:
        if value in (None, ""):
            return float(default)
        number = float(value)
        return number if math.isfinite(number) else float(default)
    except (TypeError, ValueError):
        return float(default)


def _text(row: dict, key: str, default: str) -> str:
    value = row.get(key, default)
    return str(default if value in (None, "") else value).strip()


def _numbers(value) -> list[float]:
    if isinstance(value, (list, tuple)):
        items = value
    else:
        items = re.findall(r"[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?", str(value or ""))
    return [_number(item) for item in items]


@dataclass
class _Element:
    ni: int
    nj: int
    part: str
    role: str
    mat: str
    sec: str


class _Mesh:
    def __init__(self, tolerance=1.0e-7):
        self.tolerance = float(tolerance)
        self.nodes: list[tuple[float, float, float]] = []
        self.elements: list[_Element] = []
        self._node_index: dict[tuple[int, int, int], int] = {}
        self._element_index: set[tuple[int, int, str]] = set()

    def node(self, x: float, y: float, z: float) -> int:
        xyz = (float(x), float(y), float(z))
        key = tuple(round(value / self.tolerance) for value in xyz)
        existing = self._node_index.get(key)
        if existing is not None:
            return existing
        self.nodes.append(xyz)
        label = len(self.nodes)
        self._node_index[key] = label
        return label

    def element(self, ni: int, nj: int, part: str, role: str, mat: str, sec: str) -> None:
        if ni == nj:
            return
        key = (min(ni, nj), max(ni, nj), part)
        if key in self._element_index:
            return
        self._element_index.add(key)
        self.elements.append(_Element(ni, nj, part, role, mat, sec))


def _normalized_body(rows: list[dict]) -> list[dict]:
    result = []
    z = 0.0
    for index, source in enumerate(sorted(rows, key=lambda row: _number(row.get("segment_no"))), 1):
        row = dict(source)
        height = _number(row.get("height"))
        if height <= 0.0:
            raise ValueError(f"tower body segment {index} height must be positive")
        z += height
        row["segment_no"] = index
        row["height"] = height
        row["z_top"] = z
        result.append(row)
    if not result:
        raise ValueError("tower body table must not be empty")
    return result


def _level_widths(rows: list[dict]) -> list[float]:
    controls = []
    for row in rows:
        value = row.get("width_control")
        if value not in (None, ""):
            controls.append((int(row["segment_no"]), _number(value)))
    if not controls:
        controls = [(1, 8.0), (len(rows), 2.0)]
    elif len(controls) == 1:
        controls.append((len(rows), controls[0][1]))
    controls = sorted({index: width for index, width in controls}.items())
    if controls[0][0] != 1:
        controls.insert(0, (1, controls[0][1]))
    if controls[-1][0] != len(rows):
        controls.append((len(rows), controls[-1][1]))

    heights = [float(row["height"]) for row in rows]
    widths: list[float | None] = [None] * (len(rows) + 1)
    for (start, w0), (end, w1) in zip(controls, controls[1:]):
        start = max(1, min(start, len(rows)))
        end = max(start, min(end, len(rows)))
        local_heights = heights[start - 1:end]
        total = sum(local_heights)
        elapsed = 0.0
        for offset in range(len(local_heights) + 1):
            fraction = elapsed / total if total > 0 else 0.0
            widths[start - 1 + offset] = w0 + (w1 - w0) * fraction
            if offset < len(local_heights):
                elapsed += local_heights[offset]
    first = next((value for value in widths if value is not None), 2.0)
    last = first
    for index, value in enumerate(widths):
        if value is None:
            widths[index] = last
        else:
            last = value
    if any(float(value) <= 0 for value in widths):
        raise ValueError("tower width controls must be positive")
    return [float(value) for value in widths]


def _tower_widths(data: dict, rows: list[dict]) -> list[float]:
    """Use the editable width profile; retain legacy controls only when absent."""
    profile = data.get("width_profile_rows")
    if profile is not None:
        points = [(float(row["z_level"]), float(row["width"])) for row in profile]
        if len(points) < 2 or any(not math.isfinite(z) or not math.isfinite(w) or w <= 0 for z, w in points):
            raise ValueError("tower width profile requires at least two finite positive width controls")
        levels = [0.0]
        for row in rows:
            levels.append(levels[-1] + float(row["height"]))
        if abs(points[0][0]) > 1e-6 or abs(points[-1][0] - levels[-1]) > 1e-6:
            raise ValueError("tower width profile must cover the complete body height")
        if any(upper[0] <= lower[0] for lower, upper in zip(points, points[1:])):
            raise ValueError("tower width profile elevations must be strictly increasing")
        if any(not any(abs(z - level) <= 1e-6 for level in levels) for z, _ in points):
            raise ValueError("tower width profile controls must coincide with body segment boundaries")
        return [_width_at_z(z, [point[0] for point in points], [point[1] for point in points]) for z in levels]
    if all(row.get("width_bottom") not in (None, "") and row.get("width_top") not in (None, "") for row in rows):
        widths = [float(rows[0]["width_bottom"]), *(float(row["width_top"]) for row in rows)]
        if any(not math.isfinite(width) or width <= 0 for width in widths):
            raise ValueError("tower body widths must be finite and positive")
        if any(abs(float(row["width_bottom"]) - widths[index]) > 1e-5 for index, row in enumerate(rows)):
            raise ValueError("adjacent tower body widths must be continuous")
        return widths
    return _level_widths(rows)


def _midpoint(first: tuple[float, float, float], second: tuple[float, float, float]) -> tuple[float, float, float]:
    return tuple((first[index] + second[index]) / 2.0 for index in range(3))


def _interpolate(
    first: tuple[float, float, float],
    second: tuple[float, float, float],
    fraction: float,
) -> tuple[float, float, float]:
    return tuple(first[index] + (second[index] - first[index]) * fraction for index in range(3))


def _normalized_diaphragms(data: dict, body_rows: list[dict]) -> list[dict]:
    """Normalize the independent diaphragm table, with legacy body-row fallback."""
    if "diaphragm_rows" in data and data.get("diaphragm_rows") is not None:
        source_rows = [dict(row) for row in (data.get("diaphragm_rows") or []) if isinstance(row, dict)]
    else:
        source_rows = []
        for body_row in body_rows:
            if body_row.get("diaphragm_type") in (None, ""):
                continue
            source_rows.append({
                "segment_top_index": body_row.get("segment_no"),
                "diaphragm_type": body_row.get("diaphragm_type"),
                "diag_mat": body_row.get("diaphragm_diag_mat"),
                "diag_sec": body_row.get("diaphragm_diag_sec"),
                "sec_mat": body_row.get("diaphragm_sec_mat"),
                "sec_sec": body_row.get("diaphragm_sec_sec"),
            })

    result = []
    used_segments: set[int] = set()
    for index, source in enumerate(sorted(source_rows, key=lambda row: _number(row.get("segment_top_index"))), 1):
        segment_value = _number(source.get("segment_top_index"))
        diaphragm_value = _number(source.get("diaphragm_type"))
        if not segment_value.is_integer() or not diaphragm_value.is_integer():
            raise ValueError(f"diaphragm {index} segment index and type must be integers")
        segment = int(segment_value)
        diaphragm_type = int(diaphragm_value)
        if segment < 1 or segment > len(body_rows):
            raise ValueError(f"diaphragm {index} segment_top_index must be within 1..{len(body_rows)}")
        if segment in used_segments:
            raise ValueError(f"duplicate diaphragm at body segment top {segment}")
        if diaphragm_type not in (1, 2, 3, 4):
            raise ValueError(f"unsupported diaphragm type: {diaphragm_type}")
        used_segments.add(segment)
        body_row = body_rows[segment - 1]
        diag_mat = _text(source, "diag_mat", _text(body_row, "diag_mat", "Q345"))
        diag_sec = _text(source, "diag_sec", _text(body_row, "diag_sec", "L90X7"))
        sec_mat = _text(source, "sec_mat", _text(body_row, "sec_mat", diag_mat))
        sec_sec = _text(source, "sec_sec", _text(body_row, "sec_sec", diag_sec))
        result.append({
            "diaphragm_no": index,
            "segment_top_index": segment,
            "diaphragm_type": diaphragm_type,
            "diag_mat": diag_mat,
            "diag_sec": diag_sec,
            "sec_mat": sec_mat,
            "sec_sec": sec_sec,
        })
    return result


def _diaphragm_reference(
    diaphragm_type: int,
    width: float,
) -> tuple[list[tuple[float, float, float]], dict[str, list[tuple[int, int]]]]:
    """Return the four canonical MATLAB diaphragm topologies in the x-y plane."""
    p1 = (-width / 2.0, -width / 2.0, 0.0)
    p2 = (width / 2.0, -width / 2.0, 0.0)
    p3 = (-width / 2.0, width / 2.0, 0.0)
    p4 = (width / 2.0, width / 2.0, 0.0)
    p5 = _midpoint(p1, p2)
    p6 = _midpoint(p1, p3)
    p7 = _midpoint(p2, p4)
    p8 = _midpoint(p3, p4)
    perimeter_8 = [(1, 6), (6, 3), (1, 5), (5, 2), (3, 8), (8, 4), (2, 7), (7, 4)]

    if diaphragm_type == 1:
        p9 = _midpoint(p5, p6)
        p10 = _midpoint(p5, p7)
        p11 = _midpoint(p6, p8)
        p12 = _midpoint(p7, p8)
        return [p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12], {
            "diag": perimeter_8,
            "sec": [
                (1, 9), (3, 11), (12, 4), (10, 2),
                (6, 9), (9, 5), (6, 11), (11, 8),
                (5, 10), (10, 7), (8, 12), (12, 7),
                (9, 10), (9, 11), (10, 12), (11, 12),
            ],
        }

    p9 = _midpoint(p6, p7)
    if diaphragm_type == 2:
        return [p1, p2, p3, p4, p5, p6, p7, p8, p9], {
            "diag": perimeter_8,
            "sec": [(6, 5), (6, 8), (5, 7), (8, 7), (6, 9), (9, 7), (5, 9), (9, 8)],
        }

    if diaphragm_type == 3:
        q = _interpolate
        points = [
            p1, p2, p3, p4,
            q(p1, p2, 1.0 / 4.0), q(p1, p2, 2.0 / 4.0), q(p1, p2, 3.0 / 4.0),
            q(p1, p3, 1.0 / 4.0), q(p1, p3, 2.0 / 4.0), q(p1, p3, 3.0 / 4.0),
            q(p3, p4, 1.0 / 4.0), q(p3, p4, 2.0 / 4.0), q(p3, p4, 3.0 / 4.0),
            q(p2, p4, 1.0 / 4.0), q(p2, p4, 2.0 / 4.0), q(p2, p4, 3.0 / 4.0),
        ]
        p5, p6, p7, p8, p9, p10, p11, p12, p13, p14, p15, p16 = points[4:16]
        points.extend([
            q(p8, p6, 1.0 / 3.0), q(p8, p6, 2.0 / 3.0),
            q(p6, p14, 1.0 / 3.0), q(p6, p14, 2.0 / 3.0),
            q(p7, p15, 2.0 / 3.0),
            q(p15, p13, 1.0 / 3.0), q(p15, p13, 2.0 / 3.0),
            q(p16, p12, 2.0 / 3.0),
            q(p12, p10, 1.0 / 3.0), q(p12, p10, 2.0 / 3.0),
            q(p11, p9, 2.0 / 3.0), q(p9, p5, 1.0 / 3.0),
        ])
        return points, {
            "diag": [
                (1, 5), (5, 6), (6, 7), (7, 2),
                (1, 8), (8, 9), (9, 10), (10, 3),
                (3, 11), (11, 12), (12, 13), (13, 4),
                (2, 14), (14, 15), (15, 16), (16, 4),
            ],
            "sec": [
                (8, 17), (17, 18), (18, 6), (6, 19), (19, 20), (20, 14),
                (7, 20), (20, 21), (21, 15), (15, 22), (22, 23), (23, 13),
                (16, 23), (23, 24), (24, 12), (12, 25), (25, 26), (26, 10),
                (11, 26), (26, 27), (27, 9), (9, 28), (28, 17), (17, 5),
                (1, 17), (5, 18), (18, 19), (7, 19), (2, 20), (14, 21),
                (21, 22), (16, 22), (4, 23), (13, 24), (24, 25), (11, 25),
                (3, 26), (10, 27), (27, 28), (8, 28),
            ],
        }

    if diaphragm_type == 4:
        return [p1, p2, p3, p4, p5, p6, p7, p8, p9], {
            "diag": [(1, 5), (5, 2), (1, 6), (6, 3), (3, 8), (8, 4), (2, 7), (7, 4)],
            "sec": [(1, 9), (9, 4), (2, 9), (9, 3)],
        }
    raise ValueError(f"unsupported diaphragm type: {diaphragm_type}")


def _segment_reference(
    segment_type: int,
    bottom_width: float,
    top_width: float,
    height: float,
) -> tuple[list[tuple[float, float, float]], dict[str, list[tuple[int, int]]]]:
    """Return the canonical single-face topology used by the MATLAB tower builder."""
    p1 = (-bottom_width / 2.0, -bottom_width / 2.0, 0.0)
    p2 = (bottom_width / 2.0, -bottom_width / 2.0, 0.0)
    p3 = (-top_width / 2.0, -top_width / 2.0, height)
    p4 = (top_width / 2.0, -top_width / 2.0, height)

    if segment_type == 1001:
        p5 = _midpoint(p3, p4)
        p6 = _midpoint(p1, p3)
        p7 = _midpoint(p1, p5)
        p8 = _midpoint(p2, p5)
        p9 = _midpoint(p2, p4)
        points = [
            p1, p2, p3, p4, p5, p6, p7, p8, p9,
            _midpoint(p1, p6), _midpoint(p1, p7), _midpoint(p2, p8),
            _midpoint(p2, p9), _midpoint(p6, p3), _midpoint(p7, p3),
            _midpoint(p8, p4), _midpoint(p9, p4),
        ]
        return points, {
            "main": [(1, 10), (10, 6), (6, 14), (14, 3), (4, 17), (17, 9), (9, 13), (13, 2)],
            "diag": [(1, 11), (11, 7), (7, 5), (5, 8), (8, 12), (12, 2)],
            "sec": [
                (10, 11), (6, 11), (6, 7), (6, 15), (14, 15), (3, 15), (15, 7),
                (12, 13), (12, 9), (8, 9), (8, 16), (16, 4), (16, 9), (16, 17),
            ],
        }

    if segment_type == 1002:
        p5 = _midpoint(p3, p4)
        points = [p1, p2, p3, p4, p5]
        for step in range(1, 6):
            fraction = step / 6.0
            points.extend([
                _interpolate(p1, p3, fraction),
                _interpolate(p1, p5, fraction),
                _interpolate(p2, p5, fraction),
                _interpolate(p2, p4, fraction),
            ])
        return points, {
            "main": [
                (1, 6), (6, 10), (10, 14), (14, 18), (18, 22), (22, 3),
                (4, 25), (25, 21), (21, 17), (17, 13), (13, 9), (9, 2),
            ],
            "diag": [
                (1, 7), (7, 11), (11, 15), (15, 19), (19, 23), (23, 5),
                (5, 24), (24, 20), (20, 16), (16, 12), (12, 8), (8, 2),
            ],
            "sec": [
                (6, 7), (10, 11), (14, 15), (18, 19), (22, 23),
                (10, 7), (14, 11), (18, 15), (22, 19), (3, 23),
                (8, 9), (12, 13), (16, 17), (20, 21), (24, 25),
                (13, 8), (17, 12), (21, 16), (25, 20), (4, 24),
            ],
        }

    # The two face diagonals intersect on the symmetry axis.  This is the
    # lineIntersectInPlane result used by the canonical MATLAB implementation.
    diagonal_fraction = bottom_width / (bottom_width + top_width)
    p5_cross = _interpolate(p1, p4, diagonal_fraction)

    if segment_type == 1:
        p5 = _midpoint(p1, p2)
        p6 = _midpoint(p1, p3)
        p7 = _midpoint(p5, p3)
        p8 = _midpoint(p5, p4)
        p9 = _midpoint(p2, p4)
        return [p1, p2, p3, p4, p5, p6, p7, p8, p9], {
            "main": [(1, 6), (6, 3), (4, 9), (9, 2)],
            "diag": [(3, 7), (7, 5), (5, 8), (8, 4)],
            "sec": [(1, 7), (6, 7), (8, 2), (8, 9)],
        }
    if segment_type == 2:
        p6 = _midpoint(p1, p5_cross)
        p7 = _midpoint(p5_cross, p2)
        p8 = _midpoint(p3, p5_cross)
        p9 = _midpoint(p5_cross, p4)
        points = [
            p1, p2, p3, p4, p5_cross, p6, p7, p8, p9,
            _interpolate(p1, p3, 1.0 / 3.0), _interpolate(p1, p3, 2.0 / 3.0),
            _interpolate(p2, p4, 1.0 / 3.0), _interpolate(p2, p4, 2.0 / 3.0),
        ]
        return points, {
            "main": [(1, 10), (10, 11), (11, 3), (4, 13), (13, 12), (12, 2)],
            "diag": [(1, 6), (6, 5), (5, 9), (9, 4), (3, 8), (8, 5), (5, 7), (7, 2)],
            "sec": [(10, 6), (11, 6), (6, 8), (11, 8), (7, 12), (7, 13), (9, 7), (9, 13)],
        }
    if segment_type == 3:
        return [p1, p2, p3, p4, p5_cross], {
            "main": [(1, 3), (4, 2)],
            "diag": [(1, 5), (5, 4), (3, 5), (5, 2)],
            "sec": [],
        }
    if segment_type in (4, 7):
        p5 = _midpoint(p3, p4)
        p6 = _midpoint(p1, p5)
        p7 = _midpoint(p5, p2)
        return [p1, p2, p3, p4, p5, p6, p7], {
            "main": [(1, 3), (4, 2)],
            "diag": [(1, 6), (6, 5), (5, 7), (7, 2)],
            "sec": [] if segment_type == 7 else [(3, 6), (7, 4)],
        }
    if segment_type in (5, 6):
        p6 = _midpoint(p1, p5_cross)
        p7 = _midpoint(p5_cross, p2)
        p8 = _midpoint(p3, p5_cross)
        p9 = _midpoint(p5_cross, p4)
        p10 = _midpoint(p1, p3)
        p11 = _midpoint(p2, p4)
        points = [p1, p2, p3, p4, p5_cross, p6, p7, p8, p9, p10, p11]
        if segment_type == 6:
            points.append(_midpoint(p1, p2))
        secondary = [(10, 6), (6, 8), (10, 8), (7, 11), (9, 7), (9, 11)]
        if segment_type == 6:
            secondary.append((12, 5))
        return points, {
            "main": [(1, 10), (10, 3), (4, 11), (11, 2)],
            "diag": [(1, 6), (6, 5), (5, 9), (9, 4), (3, 8), (8, 5), (5, 7), (7, 2)],
            "sec": secondary,
        }
    raise ValueError(f"unsupported tower body segment type: {segment_type}")


def _body(mesh: _Mesh, rows: list[dict], widths: list[float]) -> tuple[list[float], list[list[int]]]:
    z_levels = [0.0]
    for row in rows:
        z_levels.append(float(row["z_top"]))
    corner_levels: list[list[int]] = []
    for z, width in zip(z_levels, widths):
        half = width / 2.0
        corner_levels.append([
            mesh.node(-half, -half, z), mesh.node(half, -half, z),
            mesh.node(half, half, z), mesh.node(-half, half, z),
        ])

    for index, row in enumerate(rows):
        main_mat = _text(row, "main_mat", "Q420")
        main_sec = _text(row, "main_sec", "L160X12")
        diag_mat = _text(row, "diag_mat", "Q345")
        diag_sec = _text(row, "diag_sec", "L90X7")
        sec_mat = _text(row, "sec_mat", diag_mat)
        sec_sec = _text(row, "sec_sec", diag_sec)
        segment_type = int(round(_number(row.get("body_type"), 1)))
        points, connections = _segment_reference(
            segment_type,
            widths[index],
            widths[index + 1],
            float(row["height"]),
        )
        role_data = {
            "main": ("tower_body_main", main_mat, main_sec),
            "diag": ("tower_body_diagonal", diag_mat, diag_sec),
            "sec": ("tower_body_secondary", sec_mat, sec_sec),
        }
        for rotation in range(4):
            angle = rotation * math.pi / 2.0
            cosine, sine = math.cos(angle), math.sin(angle)
            local_nodes = []
            for x, y, local_z in points:
                local_nodes.append(mesh.node(
                    cosine * x - sine * y,
                    sine * x + cosine * y,
                    z_levels[index] + local_z,
                ))
            for role, pairs in connections.items():
                role_name, material, section = role_data[role]
                for first, second in pairs:
                    mesh.element(
                        local_nodes[first - 1], local_nodes[second - 1],
                        "body", role_name, material, section,
                    )

    return z_levels, corner_levels


def _diaphragms(
    mesh: _Mesh,
    rows: list[dict],
    z_levels: list[float],
    widths: list[float],
) -> None:
    for row in rows:
        segment = int(row["segment_top_index"])
        z_level = z_levels[segment]
        width = widths[segment]
        points, connections = _diaphragm_reference(int(row["diaphragm_type"]), width)
        local_nodes = [mesh.node(x, y, z_level + local_z) for x, y, local_z in points]
        role_data = {
            "diag": ("tower_diaphragm_diagonal", row["diag_mat"], row["diag_sec"]),
            "sec": ("tower_diaphragm_secondary", row["sec_mat"], row["sec_sec"]),
        }
        for role, pairs in connections.items():
            role_name, material, section = role_data[role]
            for first, second in pairs:
                mesh.element(
                    local_nodes[first - 1], local_nodes[second - 1],
                    "dia", role_name, material, section,
                )


def _width_at_z(z: float, z_levels: list[float], widths: list[float]) -> float:
    if z <= z_levels[0]:
        return widths[0]
    if z >= z_levels[-1]:
        return widths[-1]
    for index in range(len(z_levels) - 1):
        if z_levels[index] - 1.0e-9 <= z <= z_levels[index + 1] + 1.0e-9:
            fraction = (z - z_levels[index]) / max(z_levels[index + 1] - z_levels[index], 1.0e-12)
            return widths[index] + (widths[index + 1] - widths[index]) * fraction
    return widths[-1]


def _heads(mesh: _Mesh, rows: list[dict], z_levels: list[float], widths: list[float]) -> None:
    for head_index, row in enumerate(sorted(rows, key=lambda item: _number(item.get("head_no"))), 1):
        head_no = int(round(_number(row.get("head_no"), head_index)))
        head_type = int(round(_number(row.get("head_type"), 1)))
        z_ref = _number(row.get("z_ref"))
        root_height = max(_number(row.get("root_height")), 0.0)
        reaches = _numbers(row.get("reach_segments")) or [4.0]
        tip_widths = _numbers(row.get("tip_widths")) or [0.2]
        tip_heights = _numbers(row.get("tip_heights")) or [0.0]
        segment_counts = [max(1, int(round(value))) for value in (_numbers(row.get("nseg_per_reach")) or [3])]
        while len(tip_widths) < len(reaches):
            tip_widths.append(tip_widths[-1])
        while len(tip_heights) < len(reaches):
            tip_heights.append(tip_heights[-1])
        while len(segment_counts) < len(reaches):
            segment_counts.append(segment_counts[-1])

        reference_layer = min(z_levels, key=lambda value: abs(value - z_ref))
        if head_type == 1:
            lower_root = reference_layer
            candidates = [value for value in z_levels if value > lower_root + 1.0e-9]
            if not candidates:
                raise ValueError(f"head {head_no} has no tower-body layer above its root")
            upper_root = min(candidates, key=lambda value: abs(value - (lower_root + root_height)))
        elif head_type == 2:
            upper_root = reference_layer
            candidates = [value for value in z_levels if value < upper_root - 1.0e-9]
            if not candidates:
                raise ValueError(f"head {head_no} has no tower-body layer below its root")
            lower_root = min(candidates, key=lambda value: abs(value - (upper_root - root_height)))
        else:
            raise ValueError(f"unsupported tower head type: {head_type}")
        lower_root_width = max(_width_at_z(lower_root, z_levels, widths), 0.1)
        upper_root_width = max(_width_at_z(upper_root, z_levels, widths), 0.1)
        main_mat = _text(row, "main_mat", "Q420")
        main_sec = _text(row, "main_sec", "L140X10")
        aux_mat = _text(row, "aux_mat", "Q345")
        aux_sec = _text(row, "aux_sec", "L45X4")

        lower_root_half = lower_root_width / 2.0
        upper_root_half = upper_root_width / 2.0
        stations = [(
            lower_root_half, upper_root_half,
            lower_root_half, upper_root_half,
            lower_root, upper_root,
        )]
        previous_low_reach = lower_root_half
        previous_high_reach = upper_root_half
        previous_low_half = lower_root_half
        previous_high_half = upper_root_half
        previous_low = lower_root
        previous_high = upper_root
        previous_target_reach = 0.0
        for reach_index, reach_value in enumerate(reaches):
            target_reach = reach_value if reach_index == 0 else previous_target_reach + reach_value
            target_half = max(tip_widths[reach_index] / 2.0, 0.0)
            target_z = z_ref + tip_heights[reach_index]
            count = segment_counts[reach_index]
            for step in range(1, count + 1):
                fraction = step / count
                y_low = previous_low_reach + (target_reach - previous_low_reach) * fraction
                y_high = previous_high_reach + (target_reach - previous_high_reach) * fraction
                x_low_half = previous_low_half + (target_half - previous_low_half) * fraction
                x_high_half = previous_high_half + (target_half - previous_high_half) * fraction
                z_low = previous_low + (target_z - previous_low) * fraction
                z_high = previous_high + (target_z - previous_high) * fraction
                stations.append((y_low, y_high, x_low_half, x_high_half, z_low, z_high))
            previous_low_reach = target_reach
            previous_high_reach = target_reach
            previous_low_half = target_half
            previous_high_half = target_half
            previous_target_reach = target_reach
            previous_low = target_z
            previous_high = target_z

        for side in (-1.0, 1.0):
            part = f"head{head_no}_{'front' if side > 0 else 'back'}"
            layers = []
            for y_low, y_high, x_low_half, x_high_half, z_low, z_high in stations:
                layers.append([
                    mesh.node(-x_low_half, side * y_low, z_low),
                    mesh.node(x_low_half, side * y_low, z_low),
                    mesh.node(-x_high_half, side * y_high, z_high),
                    mesh.node(x_high_half, side * y_high, z_high),
                ])
            for station_index, layer in enumerate(layers):
                if station_index == len(layers) - 1:
                    # The wire/insulator attachment is the midpoint of the
                    # outermost transverse crossarm member.  Make that midpoint
                    # an actual tower node so every downstream model can reuse it.
                    for first, second in ((layer[0], layer[1]), (layer[2], layer[3])):
                        a, b = mesh.nodes[first - 1], mesh.nodes[second - 1]
                        midpoint = mesh.node(
                            0.5 * (a[0] + b[0]),
                            0.5 * (a[1] + b[1]),
                            0.5 * (a[2] + b[2]),
                        )
                        mesh.element(first, midpoint, part, "tower_head_secondary", aux_mat, aux_sec)
                        mesh.element(midpoint, second, part, "tower_head_secondary", aux_mat, aux_sec)
                else:
                    mesh.element(layer[0], layer[1], part, "tower_head_secondary", aux_mat, aux_sec)
                    mesh.element(layer[2], layer[3], part, "tower_head_secondary", aux_mat, aux_sec)
                if station_index == 0:
                    continue
                prior = layers[station_index - 1]
                for lane in range(4):
                    mesh.element(prior[lane], layer[lane], part, "tower_head_main", main_mat, main_sec)
                mesh.element(prior[0], layer[2], part, "tower_head_diagonal", aux_mat, aux_sec)
                mesh.element(prior[2], layer[0], part, "tower_head_diagonal", aux_mat, aux_sec)
                mesh.element(prior[1], layer[3], part, "tower_head_diagonal", aux_mat, aux_sec)
                mesh.element(prior[3], layer[1], part, "tower_head_diagonal", aux_mat, aux_sec)


def _orientation(a: tuple[float, float, float], b: tuple[float, float, float]) -> tuple[float, float, float]:
    dx, dy, dz = (b[index] - a[index] for index in range(3))
    length = math.sqrt(dx * dx + dy * dy + dz * dz)
    if length <= 1.0e-12:
        return (0.0, 1.0, 0.0)
    tx, ty, tz = dx / length, dy / length, dz / length
    trial = (0.0, 0.0, 1.0) if abs(tz) < 0.95 else (0.0, 1.0, 0.0)
    dot = tx * trial[0] + ty * trial[1] + tz * trial[2]
    vector = (trial[0] - dot * tx, trial[1] - dot * ty, trial[2] - dot * tz)
    norm = math.sqrt(sum(value * value for value in vector))
    return tuple(value / norm for value in vector)


def _write_csvs(mesh: _Mesh, output_dir: Path) -> None:
    with (output_dir / "tower_parametric_nodes.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["NodeID", "X", "Y", "Z"])
        for label, xyz in enumerate(mesh.nodes, 1):
            writer.writerow([label, *("%.12g" % value for value in xyz)])
    with (output_dir / "tower_parametric_elems.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["ElemID", "Ni", "Nj", "PartName", "MatRoleName", "MatTag", "SecTag", "Length", "OriX", "OriY", "OriZ"])
        for label, element in enumerate(mesh.elements, 1):
            a, b = mesh.nodes[element.ni - 1], mesh.nodes[element.nj - 1]
            length = math.sqrt(sum((b[index] - a[index]) ** 2 for index in range(3)))
            ori = _orientation(a, b)
            writer.writerow([
                label, element.ni, element.nj, element.part, element.role, element.mat, element.sec,
                "%.12g" % length, *("%.12g" % value for value in ori),
            ])


def _write_library_csvs(output_dir: Path, library: dict) -> None:
    materials = [row for row in library.get("materials", []) if isinstance(row, dict)]
    sections = [row for row in library.get("sections", []) if isinstance(row, dict)]
    with (output_dir / "matlib_tls.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["Name", "Density", "E", "Nu"])
        for row in materials:
            writer.writerow([
                row.get("name", ""), row.get("density", ""),
                row.get("elastic_modulus", row.get("e", "")), row.get("nu", ""),
            ])
    fields = ["SecID", "Name", "Type", "MatName", "Role", "b", "d", "t", "Area", "Spacing", "I11", "I12", "I22", "J", "GammaO", "GammaW"]
    with (output_dir / "seclib_tls.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(fields)
        for row in sections:
            writer.writerow([
                row.get("sec_id", ""), row.get("name", ""), row.get("type", ""),
                row.get("mat_name", ""), row.get("role", ""), row.get("b", ""),
                row.get("d", ""), row.get("t", ""), row.get("area", ""),
                row.get("spacing", ""), row.get("i11", ""), row.get("i12", ""),
                row.get("i22", ""), row.get("j", ""), row.get("gamma_o", ""),
                row.get("gamma_w", ""),
            ])


def build_tower_type(data: dict, output_dir: Path, library_dir: Path, library: dict | None = None) -> dict:
    """Generate the portable tower CSV contract without MATLAB or Abaqus."""
    body_rows = _normalized_body(list(data.get("body_rows") or []))
    diaphragm_rows = _normalized_diaphragms(data, body_rows)
    head_rows = list(data.get("head_rows") or [])
    widths = _tower_widths(data, body_rows)
    mesh = _Mesh()
    z_levels, _ = _body(mesh, body_rows, widths)
    _diaphragms(mesh, diaphragm_rows, z_levels, widths)
    _heads(mesh, head_rows, z_levels, widths)
    if not mesh.nodes or not mesh.elements:
        raise RuntimeError("portable tower generation produced an empty mesh")

    output_dir.mkdir(parents=True, exist_ok=True)
    _write_csvs(mesh, output_dir)
    if library and library.get("materials") and library.get("sections"):
        _write_library_csvs(output_dir, library)
    else:
        for filename in ("matlib_tls.csv", "seclib_tls.csv"):
            source = library_dir / filename
            if not source.is_file():
                raise FileNotFoundError(f"bundled tower library is missing {filename}")
            shutil.copy2(source, output_dir / filename)
    return {
        "node_count": len(mesh.nodes),
        "elem_count": len(mesh.elements),
        "height": max(point[2] for point in mesh.nodes) - min(point[2] for point in mesh.nodes),
        "body_rows": body_rows,
        "diaphragm_rows": diaphragm_rows,
        "head_rows": head_rows,
    }
