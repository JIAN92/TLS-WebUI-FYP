from __future__ import annotations

import math
import re
from typing import Any

import numpy as np
from scipy.interpolate import CloughTocher2DInterpolator, LinearNDInterpolator, NearestNDInterpolator

from .model_service import preview_model_geometry


_NUMBER = re.compile(r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?")
_ANALYTIC_SHAPES = {
    "bell3d",
    "gaussian3d",
    "cos2_3d",
    "ridge_bell2d",
    "sinusoidal2d",
    "escarpment",
}


def _number(value: Any, default: float = 0.0) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return float(default)
    return result if math.isfinite(result) else float(default)


def _positive(value: Any, default: float) -> float:
    result = _number(value, default)
    return result if result > 0.0 else float(default)


def _vector(value: Any, default: tuple[float, float] = (0.0, 0.0)) -> tuple[float, float]:
    if isinstance(value, (list, tuple)):
        values = [_number(item, math.nan) for item in value]
    else:
        values = [_number(item, math.nan) for item in _NUMBER.findall(str(value or ""))]
    values = [item for item in values if math.isfinite(item)]
    if not values:
        return default
    if len(values) == 1:
        return values[0], default[1]
    return values[0], values[1]


def parse_elevation_points(value: Any) -> np.ndarray:
    """Parse a MATLAB-style [x y h; ...] matrix or an array of rows."""
    if isinstance(value, (list, tuple)):
        rows: list[list[float]] = []
        for row in value:
            if isinstance(row, dict):
                items = [row.get("x"), row.get("y"), row.get("h", row.get("z"))]
            elif isinstance(row, (list, tuple)):
                items = list(row[:3])
            else:
                continue
            parsed = [_number(item, math.nan) for item in items]
            if len(parsed) == 3 and all(math.isfinite(item) for item in parsed):
                rows.append(parsed)
        return np.asarray(rows, dtype=float).reshape((-1, 3)) if rows else np.empty((0, 3), dtype=float)

    text = str(value or "").strip().strip("[]")
    if not text:
        return np.empty((0, 3), dtype=float)
    rows = []
    for row_text in re.split(r"[;\r\n]+", text):
        values = [_number(item, math.nan) for item in _NUMBER.findall(row_text)]
        if len(values) >= 3 and all(math.isfinite(item) for item in values[:3]):
            rows.append(values[:3])
    return np.asarray(rows, dtype=float).reshape((-1, 3)) if rows else np.empty((0, 3), dtype=float)


def _route_arrays(route_points: list[dict]) -> tuple[np.ndarray, np.ndarray]:
    xy = np.asarray(
        [[_number(point.get("x")), _number(point.get("y"))] for point in route_points],
        dtype=float,
    )
    z = np.asarray([_number(point.get("z")) for point in route_points], dtype=float)
    return xy, z


def case_linear_elevation(x, y, route_points, method='linear', point_source='route'):
    from scipy.interpolate import PchipInterpolator
    from ..portable.terrain_rules import route_station
    source=route_points
    if point_source=='route' and len(source)<2:return np.zeros_like(np.asarray(x,float))
    if point_source=='tower_bases':
        source=[p for p in route_points if str(p.get('kind','')).lower()=='tower' or p.get('ground_control') is True]
    if not source:raise ValueError('No tower-base ground control points / 缺少塔底地面控制点')
    xy,z=_route_arrays(source)
    lengths=np.linalg.norm(np.diff(xy,axis=0),axis=1)
    s=np.r_[0,np.cumsum(lengths)]
    if np.any((lengths<=1e-9)&(np.abs(np.diff(z))>1e-6)):
        raise ValueError('Conflicting elevations at coincident ground control points')
    unique=np.r_[True,np.diff(s)>1e-9];s=s[unique];z=z[unique]
    if len(s)==1:return np.full_like(np.asarray(x,float),z[0])
    q=route_station(x,y,source);q=np.clip(q,s[0],s[-1])
    if method=='nearest':values=z[np.abs(q[:,None]-s).argmin(axis=1)]
    elif method=='pchip':values=PchipInterpolator(s,z,extrapolate=False)(q)
    elif method=='linear':values=np.interp(q,s,z)
    else:raise ValueError('Unsupported route interpolation: '+str(method))
    return values.reshape(np.asarray(x).shape)


def analytic_elevation(x: np.ndarray, y: np.ndarray, terrain: dict) -> np.ndarray:
    """Mirror terrain_elevation_analytic in ttl_windfield_generate_case.m."""
    origin_x, origin_y = _vector(terrain.get("origin"), (0.0, 0.0))
    height = _positive(terrain.get("H", terrain.get("h")), 0.0)
    length_x = _positive(terrain.get("Lx", terrain.get("lx")), 300.0)
    length_y = _positive(terrain.get("Ly", terrain.get("ly")), length_x)
    angle = math.radians(_number(terrain.get("ridge_axis_deg"), 90.0))
    dx = np.asarray(x, dtype=float) - origin_x
    dy = np.asarray(y, dtype=float) - origin_y
    xp = dx * math.cos(angle) + dy * math.sin(angle)
    yp = -dx * math.sin(angle) + dy * math.cos(angle)
    shape = str(terrain.get("shape") or "bell3d").strip().lower()
    if shape not in _ANALYTIC_SHAPES:
        raise ValueError(f"Unsupported analytic terrain shape: {shape}")
    if shape == "bell3d":
        return height / (1.0 + (xp / length_x) ** 2 + (yp / length_y) ** 2)
    if shape == "gaussian3d":
        return height * np.exp(-((xp / length_x) ** 2 + (yp / length_y) ** 2))
    if shape == "cos2_3d":
        radius = np.sqrt((xp / length_x) ** 2 + (yp / length_y) ** 2)
        result = np.zeros_like(radius)
        inside = radius < 2.0
        result[inside] = height * np.cos(math.pi * radius[inside] / 4.0) ** 2
        return result
    if shape == "ridge_bell2d":
        return height / (1.0 + (xp / length_x) ** 2)
    if shape == "sinusoidal2d":
        result = 0.5 * height * (1.0 + np.cos(math.pi * xp / max(2.0 * length_x, 1.0e-6)))
        return np.where(np.abs(xp) > 2.0 * length_x, 0.0, result)
    return height / (1.0 + np.exp(-xp / max(0.15 * length_x, 1.0e-6)))


def _deduplicate_points(points: np.ndarray) -> np.ndarray:
    grouped: dict[tuple[float, float], list[float]] = {}
    for x_value, y_value, height in points:
        grouped.setdefault((float(x_value), float(y_value)), []).append(float(height))
    return np.asarray(
        [[xy[0], xy[1], float(np.mean(heights))] for xy, heights in grouped.items()],
        dtype=float,
    )


def custom_elevation(
    x: np.ndarray,
    y: np.ndarray,
    points: np.ndarray,
    method: str = "linear",
) -> tuple[np.ndarray, str]:
    """Preview equivalent of MATLAB scatteredInterpolant(..., extrap='nearest')."""
    query_shape = np.asarray(x).shape
    query = np.column_stack((np.asarray(x, dtype=float).ravel(), np.asarray(y, dtype=float).ravel()))
    points = _deduplicate_points(np.asarray(points, dtype=float)) if len(points) else np.empty((0, 3))
    if not len(points):
        return np.zeros(query_shape, dtype=float), "empty"
    if len(points) == 1:
        return np.full(query_shape, points[0, 2], dtype=float), "constant"

    xy = points[:, :2]
    values = points[:, 2]
    method = str(method or "linear").strip().lower()
    method = method if method in {"linear", "nearest", "natural"} else "linear"
    centered = xy - np.mean(xy, axis=0)
    rank = int(np.linalg.matrix_rank(centered))
    if rank < 2:
        _, _, axes = np.linalg.svd(centered, full_matrices=False)
        axis = axes[0]
        station = centered @ axis
        order = np.argsort(station)
        query_station = (query - np.mean(xy, axis=0)) @ axis
        if method == "nearest":
            indices = np.abs(query_station[:, None] - station[order][None, :]).argmin(axis=1)
            result = values[order][indices]
        else:
            result = np.interp(query_station, station[order], values[order])
        return result.reshape(query_shape), "collinear"

    if method == "nearest":
        result = NearestNDInterpolator(xy, values)(query)
    else:
        interpolator = CloughTocher2DInterpolator(xy, values) if method == "natural" else LinearNDInterpolator(xy, values)
        result = np.asarray(interpolator(query), dtype=float)
        missing = ~np.isfinite(result)
        if np.any(missing):
            result[missing] = NearestNDInterpolator(xy, values)(query[missing])
    return np.asarray(result, dtype=float).reshape(query_shape), method


def terrain_elevation_raw(x,y,terrain,route_points):
    from ..portable.terrain_rules import checked_zones, zone_indices
    if not bool(terrain.get('enabled',True)):
        return np.zeros_like(np.asarray(x,float)), 'disabled'
    model=str(terrain.get('elevation_model') or 'flat').lower()
    if model=='case_linear':
        elevation=case_linear_elevation(x,y,route_points,str(terrain.get('case_interpolation_method') or 'linear'),str(terrain.get('route_point_source') or 'route'))
        interpolation='case_'+str(terrain.get('case_interpolation_method') or 'linear')
    elif model=='analytic':elevation,interpolation=analytic_elevation(x,y,terrain),str(terrain.get('shape') or 'bell3d')
    elif model=='custom_table':
        elevation,interpolation=custom_elevation(x,y,parse_elevation_points(terrain.get('custom_elevation_points')),str(terrain.get('custom_elevation_method') or 'linear'))
    elif model=='flat':elevation,interpolation=np.zeros_like(np.asarray(x,float)),'flat'
    else:raise ValueError('Unsupported terrain elevation model: '+model)
    zones=checked_zones(terrain.get('zones'))
    if zones:
        indices=zone_indices(x,y,route_points,zones);result=np.asarray(elevation).ravel().copy()
        for i,zone in enumerate(zones):
            mask=indices==i
            if not np.any(mask):continue
            local={**terrain,**zone.get('values',{}),'zones':[]}
            result[mask]=terrain_elevation_raw(np.asarray(x).ravel()[mask],np.asarray(y).ravel()[mask],local,route_points)[0]
        elevation=result.reshape(np.asarray(x).shape)
    return elevation,interpolation


def terrain_elevation(
    x: np.ndarray,
    y: np.ndarray,
    terrain: dict,
    route_points: list[dict],
) -> tuple[np.ndarray, str]:
    elevation, interpolation = terrain_elevation_raw(x, y, terrain, route_points)
    return apply_tower_foundation_pads(x, y, elevation, terrain, route_points), interpolation


def apply_tower_foundation_pads(
    x: np.ndarray,
    y: np.ndarray,
    elevation: np.ndarray,
    terrain: dict,
    route_points: list[dict],
) -> np.ndarray:
    """Flatten terrain around every tower and blend it into the original surface."""
    result = np.asarray(elevation, dtype=float).copy()
    if not bool(terrain.get("enabled", True)) or not bool(terrain.get("foundation_pads_enabled", False)):
        return result
    half_width = _positive(terrain.get("foundation_pad_half_width"), 6.0)
    transition = max(_number(terrain.get("foundation_transition_width"), 4.0), 0.0)
    x_values = np.asarray(x, dtype=float)
    y_values = np.asarray(y, dtype=float)
    for point in route_points:
        if str(point.get("kind") or "").strip().lower() != "tower":
            continue
        distance = np.maximum(
            np.abs(x_values - _number(point.get("x"))),
            np.abs(y_values - _number(point.get("y"))),
        )
        if transition > 0.0:
            blend = np.clip((half_width + transition - distance) / transition, 0.0, 1.0)
            blend = blend * blend * (3.0 - 2.0 * blend)
        else:
            blend = (distance <= half_width).astype(float)
        result = result * (1.0 - blend) + _number(point.get("z")) * blend
    return result


def _sampling_bounds(geometry: dict, terrain: dict, custom_points: np.ndarray) -> tuple[float, float, float, float]:
    horizontal: list[tuple[float, float]] = []
    for point in geometry.get("points") or []:
        horizontal.append((_number(point.get("x")), _number(point.get("y"))))
    for wire in geometry.get("wires") or []:
        for point in wire.get("points") or []:
            horizontal.append((_number(point.get("x")), _number(point.get("y"))))
    for tower in geometry.get("towers") or []:
        base = tower.get("base") or {}
        horizontal.append((_number(base.get("x")), _number(base.get("y"))))
    if len(custom_points):
        horizontal.extend((float(row[0]), float(row[1])) for row in custom_points)
    if not horizontal:
        horizontal = [(-250.0, -100.0), (250.0, 100.0)]

    x_values = [item[0] for item in horizontal]
    y_values = [item[1] for item in horizontal]
    model = str(terrain.get("elevation_model") or "flat").strip().lower()
    if model == "analytic":
        origin_x, origin_y = _vector(terrain.get("origin"), (0.0, 0.0))
        characteristic = max(
            _positive(terrain.get("Lx", terrain.get("lx")), 300.0),
            _positive(terrain.get("Ly", terrain.get("ly")), 300.0),
        )
        x_values.extend((origin_x - 2.2 * characteristic, origin_x + 2.2 * characteristic))
        y_values.extend((origin_y - 2.2 * characteristic, origin_y + 2.2 * characteristic))

    x_min, x_max = min(x_values), max(x_values)
    y_min, y_max = min(y_values), max(y_values)
    x_span = max(x_max - x_min, 100.0)
    y_span = max(y_max - y_min, 60.0)
    route_span = max(x_span, y_span)
    x_margin = max(0.08 * x_span, 30.0)
    y_margin = max(0.12 * route_span, 50.0)
    if y_max - y_min > 0.25 * route_span:
        y_margin = max(0.08 * y_span, 30.0)
    def nice(lo,hi):
        lo=min(lo,0.);hi=max(hi,0.);raw=max(hi-lo,1.)/6
        scale=10**math.floor(math.log10(raw))
        step=max(5.,next(v*scale for v in (1,2,2.5,5,10) if v*scale>=raw))
        return math.floor(lo/step)*step,math.ceil(hi/step)*step
    a,b=nice(x_min-x_margin,x_max+x_margin);c,d=nice(y_min-y_margin,y_max+y_margin)
    return a,b,c,d


def _mesh_indices(nx: int, ny: int) -> list[int]:
    triangles: list[int] = []
    for row in range(ny - 1):
        for column in range(nx - 1):
            lower_left = row * nx + column
            lower_right = lower_left + 1
            upper_left = lower_left + nx
            upper_right = upper_left + 1
            triangles.extend((lower_left, upper_left, lower_right, lower_right, upper_left, upper_right))
    return triangles


def preview_wind_terrain(payload: dict) -> dict:
    model_payload = payload.get("model") or payload.get("model_payload") or payload.get("modelPayload") or {}
    terrain = dict(payload.get("terrain") or {})
    geometry = preview_model_geometry(model_payload)
    route_points = list(geometry.get("points") or [])
    custom_points = parse_elevation_points(terrain.get("custom_elevation_points"))
    x_min, x_max, y_min, y_max = _sampling_bounds(geometry, terrain, custom_points)
    fixed=payload.get('view_bounds')
    if isinstance(fixed,dict):
        values=[_number(fixed.get(k),math.nan) for k in ('x_min','x_max','y_min','y_max')]
        if not all(math.isfinite(v) for v in values) or values[1]<=values[0] or values[3]<=values[2]:raise ValueError('Invalid fixed terrain bounds')
        x_min,x_max,y_min,y_max=values
    nx = max(31, min(int(_number(payload.get("nx"), 73)), 121))
    ny = max(21, min(int(_number(payload.get("ny"), 43)), 81))
    x_axis, y_axis = list(np.linspace(x_min, x_max, nx)), list(np.linspace(y_min, y_max, ny))
    if str(terrain.get("elevation_model") or "").lower() == "analytic":
        origin_x, origin_y = _vector(terrain.get("origin"))
        x_axis.append(origin_x)
        y_axis.append(origin_y)
    for point in route_points:
        cx, cy = _number(point.get("x")), _number(point.get("y"))
        x_axis.append(cx)
        y_axis.append(cy)
        if str(point.get("kind") or "").lower() == "tower":
            half = _positive(terrain.get("foundation_pad_half_width"), 6.0)
            outer = half + max(_number(terrain.get("foundation_transition_width"), 4.0), 0.0)
            x_axis.extend(cx + delta for delta in (-outer, -half, half, outer))
            y_axis.extend(cy + delta for delta in (-outer, -half, half, outer))
    x_axis = sorted(set(value for value in x_axis if x_min <= value <= x_max))
    y_axis = sorted(set(value for value in y_axis if y_min <= value <= y_max))
    nx, ny = len(x_axis), len(y_axis)
    grid_x, grid_y = np.meshgrid(x_axis, y_axis)
    # The terrain model is independent of structural placement. Foundation
    # grading is a separate, explicitly selected engineering surface.
    raw_grid_z, interpolation = terrain_elevation_raw(grid_x, grid_y, terrain, route_points)
    surface_mode = "foundation" if payload.get("surface_mode") == "foundation" else "raw"
    grid_z = (apply_tower_foundation_pads(grid_x, grid_y, raw_grid_z, terrain, route_points)
              if surface_mode == "foundation" else raw_grid_z)

    # Sample the section with the same height functions used by queries and
    # loads. Insert origins and platform edges instead of interpolating a
    # coarse mesh, which could miss narrow peaks and foundation grading.
    axis = "y" if payload.get("profile_axis") == "y" else "x"
    origin = _vector(terrain.get("origin"), (0.0, 0.0))
    if str(terrain.get("elevation_model") or "").lower() != "analytic" and route_points:
        origin = (_number(route_points[0].get("x")), _number(route_points[0].get("y")))
    def sample_profile(profile_axis: str, cross: float) -> dict:
        start, stop = (y_min, y_max) if profile_axis == "y" else (x_min, x_max)
        stations = list(np.linspace(start, stop, 201))
        stations.append(origin[1] if profile_axis == "y" else origin[0])
        half_width = _positive(terrain.get("foundation_pad_half_width"), 6.0)
        outer_width = half_width + max(_number(terrain.get("foundation_transition_width"), 4.0), 0.0)
        for point in route_points:
            coordinate = _number(point.get(profile_axis))
            stations.append(coordinate)
            if str(point.get("kind") or "").lower() == "tower":
                stations.extend(coordinate + delta for delta in (-outer_width, -half_width, half_width, outer_width))
        stations = np.asarray(sorted(set(float(value) for value in stations if start <= value <= stop)))
        profile_x = np.full_like(stations, cross) if profile_axis == "y" else stations
        profile_y = stations if profile_axis == "y" else np.full_like(stations, cross)
        raw_profile, _ = terrain_elevation_raw(profile_x, profile_y, terrain, route_points)
        graded_profile = apply_tower_foundation_pads(profile_x, profile_y, raw_profile, terrain, route_points)
        return {
            "axis": profile_axis,
            "cross": cross,
            "samples": np.column_stack((stations, raw_profile, graded_profile)).tolist(),
        }

    profiles = {
        "x": sample_profile("x", _number(payload.get("profile_x_cross"), origin[1])),
        "y": sample_profile("y", _number(payload.get("profile_y_cross"), origin[0])),
    }
    sections={}
    wind_angle=_number((payload.get('wind') or {}).get('theta_deg'),0)
    crest=_vector(terrain.get('crest'),origin)
    for name,angle,center in [('local_x',_number(terrain.get('ridge_axis_deg'),90),origin),
                              ('local_y',_number(terrain.get('ridge_axis_deg'),90)+90,origin),('wind',wind_angle,crest)]:
        unit=np.asarray([math.cos(math.radians(angle)),math.sin(math.radians(angle))])
        corners=np.asarray([[x_min,y_min],[x_min,y_max],[x_max,y_min],[x_max,y_max]])
        extents=(corners-np.asarray(center))@unit
        s=np.unique(np.r_[np.linspace(float(extents.min()),float(extents.max()),401),0.])
        q=np.asarray(center)+s[:,None]*unit
        raw=terrain_elevation_raw(q[:,0],q[:,1],terrain,route_points)[0]
        graded=apply_tower_foundation_pads(q[:,0],q[:,1],raw,terrain,route_points)
        sections[name]=dict(axis=name,cross=0,samples=np.column_stack((s,raw,graded)).tolist(),origin=list(center),angle_deg=angle)
    # Retain the previous single-section API for callers that use it.
    profile = profiles[axis]
    if payload.get("profile_cross") not in (None, ""):
        profile = sample_profile(axis, _number(payload.get("profile_cross"), profile["cross"]))

    vertices = np.column_stack((grid_x.ravel(), grid_y.ravel(), grid_z.ravel()))
    tower_diagnostics = []
    for tower in geometry.get("towers") or []:
        base = tower.get("base") or {}
        base_x = _number(base.get("x"))
        base_y = _number(base.get("y"))
        base_z = _number(base.get("z"))
        query_x, query_y = np.asarray([base_x]), np.asarray([base_y])
        raw_z, _ = terrain_elevation_raw(query_x, query_y, terrain, route_points)
        ground_z = float(raw_z[0])
        surface_z = float(apply_tower_foundation_pads(query_x, query_y, raw_z, terrain, route_points)[0])
        tower_diagnostics.append(
            {
                "name": str(tower.get("name") or ""),
                "x": base_x,
                "y": base_y,
                "structure_z": base_z,
                "terrain_z": ground_z,
                "surface_z": surface_z,
                "foundation_delta_z": surface_z - ground_z,
                "delta_z": base_z - ground_z,
                "aligned": abs(base_z - ground_z) <= 0.05,
                "surface_aligned": abs(base_z - surface_z) <= 0.05,
                "cut_depth": max(ground_z - base_z, 0.0),
                "fill_height": max(base_z - ground_z, 0.0),
            }
        )

    model = str(terrain.get("elevation_model") or "flat").strip().lower()
    warnings: list[str] = []
    if model == "custom_table" and len(custom_points) < 1:
        warnings.append("custom_elevation_points_required")
    if model == "custom_table" and str(terrain.get("custom_elevation_method") or "linear").strip().lower() == "natural":
        warnings.append("natural_preview_uses_smooth_triangulation")
    mismatches = [item for item in tower_diagnostics if not item["aligned"]]
    if mismatches and bool(terrain.get("enabled", True)):
        warnings.append("tower_base_terrain_mismatch")
        if bool(terrain.get("foundation_pads_enabled", False)):
            warnings.append("foundation_grading_required")
    return {
        "geometry": geometry,
        "terrain": {
            "enabled": bool(terrain.get("enabled", True)),
            "elevation_model": model,
            "shape": str(terrain.get("shape") or ""),
            "interpolation": interpolation,
            "surface_mode": surface_mode,
            "foundation_pads_enabled": bool(terrain.get("enabled", True)) and bool(terrain.get("foundation_pads_enabled", False)),
            "nx": nx,
            "ny": ny,
            "vertices": vertices.tolist(),
            "indices": _mesh_indices(nx, ny),
            "profile": profile,
            "profiles": profiles,
            "sections": sections,
            "parameters": terrain,
            "raw_bounds": {
                "z_min": float(np.min(raw_grid_z)),
                "z_max": float(np.max(raw_grid_z)),
            },
            "bounds": {
                "x_min": x_min,
                "x_max": x_max,
                "y_min": y_min,
                "y_max": y_max,
                "z_min": float(np.min(grid_z)),
                "z_max": float(np.max(grid_z)),
            },
        },
        "diagnostics": {
            "tower_bases": tower_diagnostics,
            "warnings": warnings,
            "custom_point_count": int(len(custom_points)),
            "physical_scale": True,
            "max_tower_base_offset": max((abs(item["delta_z"]) for item in tower_diagnostics), default=0.0),
        },
    }


def query_wind_terrain_elevation(payload: dict) -> dict:
    model_payload = payload.get("model") or payload.get("model_payload") or payload.get("modelPayload") or {}
    terrain = dict(payload.get("terrain") or {})
    query = payload.get("query") or {}
    try:
        x_value = float(query.get("x"))
        y_value = float(query.get("y"))
    except (TypeError, ValueError):
        raise ValueError("Terrain query requires finite x and y coordinates") from None
    if not math.isfinite(x_value) or not math.isfinite(y_value):
        raise ValueError("Terrain query requires finite x and y coordinates")
    geometry = preview_model_geometry(model_payload)
    route_points = list(geometry.get("points") or [])
    query_x = np.asarray([x_value], dtype=float)
    query_y = np.asarray([y_value], dtype=float)
    elevation, interpolation = terrain_elevation_raw(
        query_x,
        query_y,
        terrain,
        route_points,
    )
    z_value = float(elevation[0])
    surface_z = float(apply_tower_foundation_pads(query_x, query_y, elevation, terrain, route_points)[0])
    return {
        "query": {"x": x_value, "y": y_value, "z": z_value, "surface_z": surface_z,
                  "foundation_delta_z": surface_z - z_value},
        "terrain": {
            "enabled": bool(terrain.get("enabled", True)),
            "elevation_model": str(terrain.get("elevation_model") or "flat").strip().lower(),
            "shape": str(terrain.get("shape") or ""),
            "interpolation": interpolation,
            "query_surface": "raw",
            "foundation_pads_enabled": bool(terrain.get("enabled", True)) and bool(terrain.get("foundation_pads_enabled", False)),
        },
        "units": {"x": "m", "y": "m", "z": "m"},
    }
