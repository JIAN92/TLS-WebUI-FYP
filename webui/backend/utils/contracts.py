"""Versioned parameter boundaries; migration preserves the formula, not its name."""
from __future__ import annotations

import copy
import math
import numpy as np

SCHEMA_VERSION = 2
WIND_COHERENCE = frozenset({"davenport_physical_3d", "davenport_weighted_wind_axes", "anisotropic_length_scale"})
LEGACY_COHERENCE = {
    "ma2020_davenport": "davenport_physical_3d", "ma_davenport": "davenport_physical_3d",
    "davenport_physical": "davenport_physical_3d",
    "davenport_3d_root_coherence": "davenport_weighted_wind_axes",
    "davenport_root_coherence": "davenport_weighted_wind_axes",
    "davenport_3d_root": "davenport_weighted_wind_axes", "davenport_3d": "davenport_weighted_wind_axes",
    "anisotropic": "anisotropic_length_scale", "anisotropic_exp": "anisotropic_length_scale",
    "davenport_anisotropic": "anisotropic_length_scale",
    "davenport_anisotropic_zrel":"anisotropic_length_scale",
}

def finite(value, name, *, positive=False):
    value = float(value)
    if not math.isfinite(value) or (positive and value <= 0):
        raise ValueError(f"{name} must be {'positive and ' if positive else ''}finite")
    return value

def time_axis(duration_s, dt_s):
    duration, dt = finite(duration_s, "duration_s", positive=True), finite(dt_s, "dt_s", positive=True)
    intervals = duration / dt
    if not math.isclose(intervals, round(intervals), rel_tol=0, abs_tol=1e-7):
        raise ValueError("duration_s / dt_s must be an integer; no implicit time truncation is allowed")
    return np.arange(int(round(intervals)) + 1, dtype=float) * dt

def canonical_wind_angle(value, convention="global_x_ccw_flow_to"):
    angle = finite(value, "wind angle")
    if convention == "legacy_typhoon_sin_minus_cos":
        angle -= 90.0
    elif convention == "meteorological_north_cw_from":
        angle = 270.0 - angle
    elif convention != "global_x_ccw_flow_to":
        raise ValueError(f"Unsupported wind-angle convention: {convention}")
    return angle % 360.0

def coherence_model(value, *, edition="V3", schema_version=1):
    value = str(value).strip().lower()
    if value in WIND_COHERENCE:
        return value
    if int(schema_version) >= SCHEMA_VERSION:
        raise ValueError(f"Noncanonical coherence enum in schema {schema_version}: {value}")
    if value == "davenport":
        return "davenport_physical_3d" if edition == "FYP" else "davenport_weighted_wind_axes"
    if value not in LEGACY_COHERENCE:
        raise ValueError(f"Unsupported wind coherence: {value}")
    return LEGACY_COHERENCE[value]

def positive_integer(value, name="ne_per_group", *, default=6):
    if value is None or (isinstance(value, str) and not value.strip()):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        raise ValueError(f"{name} must be a positive integer") from None
    if isinstance(value, bool) or not math.isfinite(number) or not number.is_integer() or not 1 <= number <= 9007199254740991:
        raise ValueError(f"{name} must be a positive integer")
    return int(number)


def normalize_force_point_payload(raw):
    """Geometry contract. Ignore all unrelated wind/terrain/aerodynamic fields."""
    detail = raw.get("wind_detail") or raw.get("windDetail") or {}
    if not isinstance(detail, dict):
        raise ValueError("Point geometry detail must be an object")
    group = positive_integer(raw.get("ne_per_group", raw.get("nePerGroup", detail.get("ne_per_group", 6))))
    rows = detail.get("tower_wind_level_rows", detail.get("towerWindLevelRows", []))
    if not isinstance(rows, list) or any(not isinstance(row, dict) for row in rows):
        raise ValueError("Tower wind level rows must be a list of objects")
    override = raw.get("case_override") or raw.get("caseOverride")
    if rows and not isinstance(override, dict):
        raise ValueError("Tower wind level overrides require a saved model case")
    result = dict(backend=raw.get("backend", "python"), load_mode="force_point_geometry", ne_per_group=group,
                  wind_detail=dict(schema_version=2, source_type="geometry", load_mode="force_point_geometry",
                                   ne_per_group=group, tower_wind_level_rows=copy.deepcopy(rows)))
    if override:
        result["case_override"] = copy.deepcopy(override)
    return result


def normalize_wind_detail(raw, *, edition="V3"):
    from ..portable.terrain_catalog import validate_direction
    validate_direction(raw if isinstance(raw,dict) else {})
    data = copy.deepcopy(raw)
    if data.get("source_type") == "cfd_velocity":
        applicable = frozenset(['schema_version', 'source_type', 'load_mode', 'wind_case_type', 'theta_deg', 'input_angle_convention', 'coherence_type', 'ne_per_group', 'tower_wind_level_rows', 'cfd_load_mode', 'cfd_velocity_file', 'load_formula', 'tower_model', 'aerodynamic_parameter_set', 'aerodynamic_model', 'oversample_factor', 'tower_shape_coeff', 'tower_leeward_phi', 'tower_leeward_phi_table', 'tower_leeward_eta_table', 'rho_air', 'gust_tower', 'gust_conductor', 'gust_ground', 'gust_insulator', 'tower_angle_cd', 'tower_round_cd', 'tower_default_cd', 'conductor_cd', 'small_diameter_cd', 'ground_cd', 'insulator_cd', 'small_diameter_limit_m', 'shielding_mode', 'shielding_front_factor', 'shielding_middle_factor', 'shielding_rear_factor', 'shielding_apply_to', 'plot_enable', 'plot_visible', 'plot_keep_open', 'plot_save_png'])
        data = {key: value for key, value in data.items() if key in applicable}
        data.update(theta_deg=0, input_angle_convention="global_x_ccw_flow_to",
                    coherence_type="davenport_physical_3d", wind_case_type="normal_strong_wind")
    version = int(data.get("schema_version", 1))
    if version not in (1, SCHEMA_VERSION):
        raise ValueError(f"Unsupported wind schema_version: {version}")
    default = ("davenport_physical_3d" if edition == "FYP" else "davenport_weighted_wind_axes") if version >= SCHEMA_VERSION else ("ma2020_davenport" if edition == "FYP" else "davenport_3d_root_coherence")
    data["coherence_type"] = coherence_model(data.get("coherence_type", default), edition=edition, schema_version=version)
    old_stage=version==1 and data.get("wind_case_type") in ("typhoon","multistage_typhoon")
    convention = data.get("input_angle_convention", "legacy_typhoon_sin_minus_cos" if old_stage else "global_x_ccw_flow_to")
    input_angle = data.get("input_angle_value", data.get("theta_deg", 0))
    data.update(input_angle_value=finite(input_angle, "input_angle_value"), input_angle_convention=convention,
                canonical_theta_deg=canonical_wind_angle(input_angle, convention), schema_version=SCHEMA_VERSION)
    data["theta_deg"] = data["canonical_theta_deg"]
    tower_model=data.get("tower_model")
    if tower_model not in (None,"code_equivalent_leeward","fragment_projection"):
        raise ValueError(f"Unsupported tower aerodynamic parameter model: {tower_model}")
    if "aerodynamic_parameter_set" not in data:
        if data.get("source_type")=="cfd_velocity":
            data["aerodynamic_parameter_set"]="code_equivalent_parameters"
        elif version==1 or tower_model!="code_equivalent_leeward":
            data["aerodynamic_parameter_set"]="member_area_research_approximation"
        else:
            data["aerodynamic_parameter_set"]="code_equivalent_parameters"
        if version==1 and tower_model is not None:
            data["legacy_tower_model_label"]=tower_model
    parameters=data["aerodynamic_parameter_set"]
    if parameters not in ("member_area_research_approximation","code_equivalent_parameters"):
        raise ValueError(f"Unsupported aerodynamic parameter set: {parameters}")
    data["tower_model"]="code_equivalent_leeward" if parameters=="code_equivalent_parameters" else "fragment_projection"
    if "dt" in data or "tsim" in data:
        times = time_axis(data.get("tsim", 300), data.get("dt", .05))
        data.update(duration_s=float(times[-1]), dt_s=float(times[1]), sample_count=len(times),
                    fft_window_duration_s=len(times) * float(times[1]))
    if data.get("source_type")!="cfd_velocity":
        prefix="typhoon_" if data.get("wind_case_type") in ("typhoon","multistage_typhoon") else ("holland_" if data.get("wind_case_type") in ("typhoon_full_process","holland_track_typhoon") else "")
        output_dt=finite(data.get(prefix+"dt",data.get("dt",.05)),"output dt",positive=True)
        cutoff=finite(data.get(prefix+"fmax",data.get("fmax",5 if prefix else 10)),"cutoff",positive=True)
        if cutoff>.5/output_dt*(1+1e-10):raise ValueError("Wind cutoff exceeds output Nyquist frequency; reduce the cutoff or output time step")
    return data

def configuration(kind, raw):
    if kind not in {"project", "model", "wind", "earthquake", "analysis", "task_request", "task_result"}:
        raise ValueError(f"Unsupported configuration kind: {kind}")
    data = copy.deepcopy(raw)
    version = int(data.get("schema_version", 1))
    if version not in (1, SCHEMA_VERSION):
        raise ValueError(f"Unsupported {kind} schema_version: {version}")
    data.update(schema_version=SCHEMA_VERSION, configuration_kind=kind)
    return data
