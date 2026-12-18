from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import math
import mimetypes
import os
import shutil
import subprocess
import sys
import threading
import time
import traceback
import uuid
import webbrowser
from datetime import datetime
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from webui.backend.utils.matlab import find_matlab_executable
from webui.backend.utils.external_process import popen_external
from webui.backend.utils.json_io import read_json, write_json
from webui.backend.portable.seismic import generate_advanced_earthquake
from urllib.parse import parse_qs, unquote, urlparse


FROZEN = bool(getattr(sys, "frozen", False))
APP_DIR = Path(sys.executable).resolve().parent if FROZEN else Path(__file__).resolve().parent
RESOURCE_DIR = Path(getattr(sys, "_MEIPASS", APP_DIR)).resolve()
BASE_DIR = APP_DIR
WEB_DIR = RESOURCE_DIR / "seismic_webui"
OUTPUT_DIR = APP_DIR / "webui_outputs"
MATLAB_WRAPPER = APP_DIR / "webui_run_case.m"
if not MATLAB_WRAPPER.is_file():
    MATLAB_WRAPPER = RESOURCE_DIR / "webui_run_case.m"
THEORY_DOC = APP_DIR / "理论合理性分析.md"
if not THEORY_DOC.is_file():
    THEORY_DOC = RESOURCE_DIR / "理论合理性分析.md"
THEORY_DOC_TW = APP_DIR / "理論合理性分析_繁體.md"
if not THEORY_DOC_TW.is_file():
    THEORY_DOC_TW = RESOURCE_DIR / "理論合理性分析_繁體.md"
THEORY_DOC_EN = APP_DIR / "Theory_Assessment_EN.md"
if not THEORY_DOC_EN.is_file():
    THEORY_DOC_EN = RESOURCE_DIR / "Theory_Assessment_EN.md"
JOBS: dict[str, dict] = {}
JOBS_LOCK = threading.Lock()
JOB_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix="tls-earthquake")
JOB_CAPACITY = threading.BoundedSemaphore(6)
KT_SOIL_PRESETS = {
    "hard": {"label": "硬土", "wf": 1.5, "drf": 0.6, "wg": 15.0, "drg": 0.6},
    "medium": {"label": "中硬土", "wf": 1.0, "drf": 0.6, "wg": 10.0, "drg": 0.4},
    "soft": {"label": "软土", "wf": 0.5, "drf": 0.6, "wg": 5.0, "drg": 0.2},
    "custom": {"label": "自定义", "wf": 0.5 * math.pi, "drf": 0.6, "wg": 10.0 * math.pi, "drg": 0.6},
}
KT_SOIL_ALIASES = {
    "硬": "hard", "硬土": "hard", "hard": "hard", "firm": "hard",
    "中": "medium", "中硬": "medium", "中硬土": "medium", "medium": "medium",
    "软": "soft", "软土": "soft", "soft": "soft",
    "自定义": "custom", "custom": "custom",
    "文献": "custom", "文献基岩": "custom", "paper": "custom", "base rock": "custom", "baserock": "custom",
}


def now_text() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def find_matlab() -> str | None:
    return find_matlab_executable()


def finite_number(value, name: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} 必须为数值") from exc
    if not math.isfinite(number):
        raise ValueError(f"{name} 必须为有限数值")
    return number


def require_range(value, name: str, lower: float, upper: float, *, left_open=False, right_open=False) -> float:
    number = finite_number(value, name)
    low_ok = number > lower if left_open else number >= lower
    high_ok = number < upper if right_open else number <= upper
    if not (low_ok and high_ok):
        left = "(" if left_open else "["
        right = ")" if right_open else "]"
        raise ValueError(f"{name} 必须位于 {left}{lower}, {upper}{right}")
    return number


def canonical_kt_soil(value) -> str:
    key = str(value or "hard").strip().lower()
    if key not in KT_SOIL_ALIASES:
        raise ValueError("基岩谱土质必须为硬土、中硬土、软土或自定义")
    return KT_SOIL_ALIASES[key]


def simpson_integral(values: list[float], spacing: float) -> float:
    if len(values) < 3 or len(values) % 2 == 0:
        raise ValueError("谱强度标定的 Simpson 积分点数必须为奇数且不少于 3")
    return spacing / 3.0 * (
        values[0] + values[-1]
        + 4.0 * sum(values[1:-1:2])
        + 2.0 * sum(values[2:-1:2])
    )


def calculate_gamma_parameters(soil_type, pga_g, duration, custom_parameters=None) -> dict:
    """Python mirror of calculate_gamma.m for validation and immediate WebUI feedback."""
    soil_key = canonical_kt_soil(soil_type)
    pga = require_range(pga_g, "目标 PGA", 0.0, 2.0, left_open=True)
    duration_s = require_range(duration, "地震动持续时间", 0.0, 600.0, left_open=True)
    preset = dict(KT_SOIL_PRESETS[soil_key])
    if soil_key == "custom" and custom_parameters is not None:
        if not isinstance(custom_parameters, dict):
            raise ValueError("自定义 KT 参数必须为对象")
        preset["wf"] = require_range(custom_parameters.get("wf"), "KT 谱高通圆频率", 0.001, 1000.0, left_open=True)
        preset["drf"] = require_range(custom_parameters.get("drf"), "KT 谱高通阻尼比", 0.001, 5.0, left_open=True)
        preset["wg"] = require_range(custom_parameters.get("wg"), "KT 谱场地圆频率", 0.001, 1000.0, left_open=True)
        preset["drg"] = require_range(custom_parameters.get("drg"), "KT 谱场地阻尼比", 0.001, 5.0, left_open=True)
    gravity = 9.8
    cutoff_hz = 25.0
    frequency_step_hz = 0.016
    d_omega = 2.0 * math.pi * frequency_step_hz
    omega_cutoff = 2.0 * math.pi * cutoff_hz
    first_omega = 0.1 * d_omega
    point_count = math.floor((omega_cutoff - first_omega) / d_omega + 1.0e-12) + 1
    omega = [first_omega + index * d_omega for index in range(point_count)]

    wf = preset["wf"]
    drf = preset["drf"]
    wg = preset["wg"]
    drg = preset["drg"]
    spectrum_unit = []
    for value in omega:
        high_pass = value**4 / ((wf**2 - value**2) ** 2 + (2.0 * wf * drf * value) ** 2)
        tajimi_kanai = (1.0 + 4.0 * drg**2 * value**2 / wg**2) / (
            (1.0 - value**2 / wg**2) ** 2 + 4.0 * drg**2 * value**2 / wg**2
        )
        spectrum_unit.append(high_pass * tajimi_kanai)

    lambda0 = simpson_integral(spectrum_unit, d_omega)
    lambda1 = simpson_integral([value * spectrum for value, spectrum in zip(omega, spectrum_unit)], d_omega)
    lambda2 = simpson_integral([value**2 * spectrum for value, spectrum in zip(omega, spectrum_unit)], d_omega)
    zero_crossing_rate = math.sqrt(lambda2 / lambda0) / math.pi
    ratio = min(max(lambda1**2 / (lambda0 * lambda2), 0.0), 1.0)
    bandwidth_factor = math.sqrt(1.0 - ratio)
    if bandwidth_factor < 0.1:
        effective_peak_count = max(2.1, 2.0 * bandwidth_factor * duration_s)
    elif bandwidth_factor < 0.69:
        effective_peak_count = (
            1.63 * bandwidth_factor**0.45 - 0.38
        ) * zero_crossing_rate * duration_s
    else:
        effective_peak_count = zero_crossing_rate * duration_s
    if effective_peak_count <= 1.0:
        raise ValueError("当前持续时间超出 calculate_gamma.m 平均峰值公式的适用范围")
    peak_factor = math.sqrt(2.0 * math.log(effective_peak_count)) + 0.5772 / math.sqrt(
        2.0 * math.log(effective_peak_count)
    )
    unit_gamma_peak = peak_factor * math.sqrt(lambda0)
    gamma = (pga * gravity / unit_gamma_peak) ** 2
    parameters = {"wf": wf, "drf": drf, "wg": wg, "drg": drg, "GAMA": gamma}
    return {
        "soil_type": soil_key,
        "soil_label": preset["label"],
        "target_pga_g": pga,
        "duration_s": duration_s,
        "parameters": parameters,
        "spectral_moments_unit_gamma": [lambda0, lambda1, lambda2],
        "zero_crossing_rate_hz": zero_crossing_rate,
        "bandwidth_factor": bandwidth_factor,
        "effective_peak_count": effective_peak_count,
        "peak_factor": peak_factor,
        "unit_gamma_peak_acceleration_m_s2": unit_gamma_peak,
        "method": "calculate_gamma.m / Bi et al. peak-factor calibration",
    }


def validate_layer(layer: dict, site_index: int, layer_index: int) -> None:
    prefix = f"场点 {site_index} 第 {layer_index} 层"
    require_range(layer.get("G"), f"{prefix}剪切模量", 0.001, 1.0e7, left_open=True)
    require_range(layer.get("W"), f"{prefix}重度", 0.1, 100.0, left_open=True)
    require_range(layer.get("h"), f"{prefix}厚度", 0.001, 1.0e5, left_open=True)
    require_range(layer.get("nu"), f"{prefix}泊松比", 0.0, 0.499, right_open=True)
    require_range(layer.get("damping"), f"{prefix}阻尼比", 0.0, 0.5, left_open=True, right_open=True)


def validate_spectrum(kind: int, item: dict, index: int) -> None:
    prefix = f"场点 {index} 反应谱"
    if kind == 1:
        require_range(item.get("Tg"), f"{prefix}特征周期", 0.05, 10.0, left_open=True)
        require_range(item.get("Ci"), f"{prefix}重要性系数", 0.01, 10.0, left_open=True)
        require_range(item.get("Cs"), f"{prefix}场地系数", 0.01, 10.0, left_open=True)
        require_range(item.get("PGA"), f"{prefix} PGA", 0.001, 2.0, left_open=True)
        require_range(item.get("damping"), f"{prefix}阻尼比", 0.001, 0.5, left_open=True, right_open=True)
    elif kind == 2:
        require_range(item.get("Tg"), f"{prefix}特征周期", 0.05, 10.0, left_open=True)
        require_range(item.get("damping"), f"{prefix}阻尼比", 0.001, 0.5, left_open=True, right_open=True)
        require_range(item.get("alpha_max"), f"{prefix}最大影响系数", 0.001, 2.0, left_open=True)
    elif kind == 3:
        soil = int(finite_number(item.get("soil_type"), f"{prefix}场地类别"))
        eq = int(finite_number(item.get("earthquake_type"), f"{prefix}地震类型"))
        if soil not in (1, 2, 3, 4, 5):
            raise ValueError(f"{prefix} EC8 场地类别必须为 1–5")
        if eq not in (1, 2):
            raise ValueError(f"{prefix} EC8 地震类型必须为 1 或 2")
        require_range(item.get("damping"), f"{prefix}阻尼比", 0.001, 0.5, left_open=True, right_open=True)
        require_range(item.get("ag"), f"{prefix}设计地震加速度", 0.001, 2.0, left_open=True)
        if item.get("shape_override"):
            for key in ("S", "TB", "TC", "TD"):
                require_range(item.get(key), "EC8 " + key, 0, 20, left_open=True)
            if not float(item["TB"]) <= float(item["TC"]) <= float(item["TD"]):
                raise ValueError("EC8 periods must satisfy TB <= TC <= TD")
    elif kind == 4:
        require_range(item.get("PGA"), f"{prefix} PGA", 0.001, 2.0, left_open=True)
        rs_type = int(finite_number(item.get("rs_type"), f"{prefix}场地类别"))
        if rs_type not in (1, 2, 3):
            raise ValueError(f"{prefix}澳新谱场地类别必须为 1–3")
        require_range(item.get("damping"), f"{prefix}阻尼比", 0.001, 0.5, left_open=True, right_open=True)
        if not math.isclose(float(item["damping"]), 0.05):
            raise ValueError("The legacy AU/NZ template only defines a 5% damping target shape")
    else:
        raise ValueError("未知反应谱类型")


def response_spectrum_defaults(kind: int, pga: float) -> dict:
    """Build the hidden code-spectrum parameters from the user PGA."""
    if kind == 1:
        return {"Tg": 2.0, "Ci": 1.0, "Cs": 0.75, "PGA": pga, "damping": 0.05}
    if kind == 2:
        return {"Tg": 0.4, "damping": 0.05, "alpha_max": pga}
    if kind == 3:
        return {"soil_type": 2, "earthquake_type": 1, "damping": 0.05, "ag": pga}
    if kind == 4:
        return {"PGA": pga, "rs_type": 2, "damping": 0.05}
    raise ValueError("未知反应谱类型")


def apply_hidden_defaults(common: dict, fs: float, duration: float) -> None:
    """Apply the p_simu0_v2/P_RS_V2 defaults that are intentionally hidden."""
    common["fl"] = 0.1
    common["fu"] = min(25.0, fs / 4.0)
    common["t1"] = min(1.6, duration * 0.2)
    common["t2"] = min(12.0, duration * 0.8)
    common["decay"] = 0.15
    common["seed"] = 20250521


def validate_psd(kind: int, params: dict) -> None:
    if kind == 1:
        require_range(params.get("wg"), "KT 谱场地圆频率", 0.001, 1000.0, left_open=True)
        require_range(params.get("drg"), "KT 谱场地阻尼比", 0.001, 5.0, left_open=True)
        require_range(params.get("wf"), "KT 谱高通圆频率", 0.001, 1000.0, left_open=True)
        require_range(params.get("drf"), "KT 谱高通阻尼比", 0.001, 5.0, left_open=True)
        require_range(params.get("GAMA"), "KT 谱强度因子 Γ", 1.0e-12, 1.0e6, left_open=True)
    elif kind == 2:
        validate_spectrum(1, params, 1)
    elif kind == 3:
        validate_spectrum(2, params, 1)
    elif kind == 4:
        validate_spectrum(3, params, 1)
    elif kind == 5:
        validate_spectrum(4, params, 1)
    else:
        raise ValueError("未知基岩功率谱类型")


def validate_config(raw: dict) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("请求体必须为 JSON 对象")
    config = json.loads(json.dumps(raw, ensure_ascii=False))
    version = int(config.get("schema_version", 1))
    if version not in (1, 2):
        raise ValueError("Unsupported earthquake schema_version")
    config["schema_version"] = 2
    mode = str(config.get("mode", "")).lower()
    if mode not in ("response", "psd"):
        raise ValueError("计算方法必须为 response 或 psd")

    common = config.get("common")
    if not isinstance(common, dict):
        raise ValueError("缺少公共参数")
    common.setdefault("baseline_mode", "zero_final_velocity")
    if common["baseline_mode"] not in ("none", "zero_final_velocity", "zero_final_velocity_and_target_displacement", "preserve_permanent_displacement"):
        raise ValueError("Unsupported baseline_mode")
    common["target_displacement"] = finite_number(common.get("target_displacement", 0), "target_displacement")
    geometry_mode = str(common.get("geometry_mode", "manual_distances")).strip().lower()
    if geometry_mode not in ("manual_distances", "tower_coordinates"):
        raise ValueError("场点来源必须为手工距离或塔位坐标")
    coordinates = common.get("site_coordinates") or []
    if geometry_mode == "tower_coordinates":
        if not isinstance(coordinates, list) or not (2 <= len(coordinates) <= 8):
            raise ValueError("自动塔位坐标必须包含 2–8 个场点")
        normalized_coordinates = []
        for index, item in enumerate(coordinates, 1):
            if not isinstance(item, dict):
                raise ValueError(f"第 {index} 个塔位坐标格式错误")
            normalized_coordinates.append({
                "name": str(item.get("name") or f"T{index}"),
                "x": finite_number(item.get("x"), f"第 {index} 个塔位 X 坐标"),
                "y": finite_number(item.get("y"), f"第 {index} 个塔位 Y 坐标"),
            })
        distances = [
            math.hypot(
                normalized_coordinates[index]["x"] - normalized_coordinates[index - 1]["x"],
                normalized_coordinates[index]["y"] - normalized_coordinates[index - 1]["y"],
            )
            for index in range(1, len(normalized_coordinates))
        ]
        if any(value <= 0.001 for value in distances):
            raise ValueError("相邻塔位的平面距离必须大于 0.001 m")
        common["site_coordinates"] = normalized_coordinates
        common["distances"] = distances
    else:
        distances = common.get("distances")
        if not isinstance(distances, list) or not (1 <= len(distances) <= 7):
            raise ValueError("相邻场点距离必须包含 1–7 个数值")
        for index, distance in enumerate(distances, 1):
            require_range(distance, f"第 {index} 个相邻距离", 0.001, 1.0e6, left_open=True)
        positions = [0.0]
        for distance in distances:
            positions.append(positions[-1] + float(distance))
        common["site_coordinates"] = [
            {"name": f"S{index + 1}", "x": value, "y": 0.0}
            for index, value in enumerate(positions)
        ]
    common["geometry_mode"] = geometry_mode
    site_count = len(common["site_coordinates"])
    common["propagation_azimuth_deg"] = require_range(
        common.get("propagation_azimuth_deg", 0.0), "传播方向角", -360.0, 360.0
    )
    angle = math.radians(common["propagation_azimuth_deg"])
    coordinates = common["site_coordinates"]
    common["physical_distances"] = [
        math.hypot(b["x"] - a["x"], b["y"] - a["y"])
        for a, b in zip(coordinates, coordinates[1:])
    ]
    common["projected_distances"] = [
        (b["x"] - a["x"]) * math.cos(angle) + (b["y"] - a["y"]) * math.sin(angle)
        for a, b in zip(coordinates, coordinates[1:])
    ]
    if geometry_mode == "tower_coordinates":
        # Displayed distances are signed wave-passage projections, not the
        # Euclidean separations used by the coherency-loss kernel.
        common["distances"] = common["projected_distances"][:]

    fs = require_range(common.get("fs"), "采样频率", 2.0, 1000.0, left_open=True)
    duration = require_range(common.get("duration"), "持续时间", 1.0, 600.0, left_open=True)
    apply_hidden_defaults(common, fs, duration)
    if abs(fs - round(fs)) > 1.0e-9:
        raise ValueError("V2 内核要求采样频率为整数")
    if abs(fs * duration - round(fs * duration)) > 1.0e-7:
        raise ValueError("采样频率与持续时间的乘积必须为整数")
    if fs * duration + 1 < 512:
        raise ValueError("时程点数不得少于 512；原程序的相干分析窗长固定为 512")
    fl = require_range(common.get("fl"), "低截止频率", 0.0, fs / 2, left_open=True, right_open=True)
    fu = require_range(common.get("fu"), "高截止频率", fl, fs / 3, left_open=True, right_open=True)
    t1 = require_range(common.get("t1"), "强震起始时刻", 0.0, duration, left_open=True, right_open=True)
    t2 = require_range(common.get("t2"), "强震结束时刻", t1, duration, left_open=True, right_open=True)
    require_range(common.get("decay"), "衰减系数", 0.0, 10.0, left_open=True)
    coherence = int(finite_number(common.get("coherence_type"), "相干函数类型"))
    if coherence not in (1, 2, 3, 4, 5):
        raise ValueError("相干函数类型必须为 1–5")
    wave_velocity = require_range(
        common.get("wave_velocity", 500.0), "表观波速", 0.0, 1.0e6, left_open=True
    )
    common["wave_velocity"] = wave_velocity
    component_mode = int(finite_number(common.get("component_mode", 1), "加载分量数"))
    if component_mode not in (1, 2, 3):
        raise ValueError("加载分量数必须为 1、2 或 3")
    ratios = common.get("component_ratios") or {}
    if not isinstance(ratios, dict):
        raise ValueError("方向强度比例格式错误")
    common["component_mode"] = component_mode
    axes = common.get("component_directions", list("XYZ"[:component_mode]))
    if not isinstance(axes, list) or len(axes) != component_mode or len(set(axes)) != len(axes) or any(axis not in ("X", "Y", "Z") for axis in axes):
        raise ValueError("Loading components must be distinct X, Y or Z axes")
    common["component_directions"] = [axis for axis in "XYZ" if axis in axes]
    common["component_ratios"] = {
        "x": require_range(ratios.get("x", 1.0), "X 向强度比例", 0.0, 100.0, left_open=True),
        "y": require_range(ratios.get("y", 0.85), "Y 向强度比例", 0.0, 100.0, left_open=True),
        "z": require_range(ratios.get("z", 0.65), "Z 向强度比例", 0.0, 100.0, left_open=True),
    }
    coordinate_system = str(common.get("coordinate_system", "global")).strip().lower()
    if coordinate_system not in ("global", "tower_local", "seismic_principal"):
        raise ValueError("加载坐标系必须为 global、tower_local 或 seismic_principal")
    common["coordinate_system"] = coordinate_system
    common["principal_azimuth_deg"] = require_range(
        common.get("principal_azimuth_deg", 0.0), "加载主轴方位角", -360.0, 360.0
    )
    if mode == "psd" and common.get("psd_component_scaling") == "physical":
        common["component_ratios"] = {"x": 1.0, "y": 1.0, "z": 1.0}
    seed = int(finite_number(common.get("seed"), "随机种子"))
    if not (0 <= seed <= 2_147_483_647):
        raise ValueError("随机种子必须位于 [0, 2147483647]")

    if mode == "response":
        response = config.get("response")
        if isinstance(response,dict):
            response.setdefault("spectrum_definition","absolute_acceleration")
            if response["spectrum_definition"] not in ("absolute_acceleration","pseudo_acceleration"):
                raise ValueError("Unsupported spectrum_definition")
        if not isinstance(response, dict):
            raise ValueError("缺少反应谱参数")
        kind = int(finite_number(response.get("spectrum_type"), "反应谱类型"))
        if kind not in (1, 2, 3, 4):
            raise ValueError("反应谱类型必须为 1–4")
        pga = require_range(response.get("pga", 0.24), "谱强度参考值", 0.001, 2.0, left_open=True)
        response["damping"] = require_range(response.get("damping", 0.05), "总体阻尼比", 0.001, 0.5, left_open=True, right_open=True)
        response["probability"] = require_range(response.get("probability", 0.85), "不超越概率", 0.5, 1.0, right_open=True)
        iterations = require_range(response.get("iterations", 5), "迭代次数", 1, 30)
        if iterations != int(iterations):
            raise ValueError("Iteration count must be an integer")
        response["iterations"] = int(iterations)
        spectra = response.get("spectra")
        if spectra is None:
            spectra = [{} for _ in range(site_count)]
        if not isinstance(spectra, list) or len(spectra) != site_count:
            raise ValueError(f"反应谱参数必须与 {site_count} 个场点一一对应")
        normalized = []
        for index, item in enumerate(spectra, 1):
            if not isinstance(item, dict):
                raise ValueError("Response-spectrum parameters must be objects")
            merged = {**response_spectrum_defaults(kind, pga), "damping": response["damping"], **item}
            validate_spectrum(kind, merged, index)
            if kind == 3 and merged.get("shape_override"):
                for key in ("S", "TB", "TC", "TD"):
                    merged[key] = require_range(merged.get(key), "EC8 " + key, 0, 20, left_open=True)
                if not merged["TB"] <= merged["TC"] <= merged["TD"]:
                    raise ValueError("EC8 periods must satisfy TB <= TC <= TD")
            normalized.append(merged)
        response["spectra"] = normalized
        response.setdefault("schema_version", 1)
        response.setdefault("code_reference", {1: "JTG/T 2231-01-2020, acceleration response spectrum", 2: "GB/T 50011-2010 (2024), horizontal spectrum", 3: "EN 1998-1:2004, elastic spectrum", 4: "Legacy AU/NZ empirical template (not a full code implementation)"}[kind])
        vertical_mode = response.setdefault("vertical_mode", "scaled_horizontal")
        if vertical_mode not in ("scaled_horizontal", "ec8", "custom"):
            raise ValueError("Invalid vertical response-spectrum mode")
        if vertical_mode == "ec8":
            if kind != 3:
                raise ValueError("EC8 vertical spectrum requires the EC8 horizontal spectrum")
            response["vertical_ag_ratio"] = require_range(response.get("vertical_ag_ratio", 0.9 if int(normalized[0]["earthquake_type"]) == 1 else 0.45), "Vertical ag / horizontal ag", 0, 10, left_open=True)
            for key, default in (("vertical_TB", 0.05), ("vertical_TC", 0.15), ("vertical_TD", 1.0)):
                response[key] = require_range(response.get(key, default), key, 0, 20, left_open=True)
            if not response["vertical_TB"] <= response["vertical_TC"] <= response["vertical_TD"]:
                raise ValueError("Vertical periods must satisfy TB <= TC <= TD")
        if vertical_mode == "custom":
            vertical_kind = int(response.get("vertical_spectrum_type", kind))
            vertical_spectra = response.get("vertical_spectra")
            if not isinstance(vertical_spectra, list) or len(vertical_spectra) != site_count:
                raise ValueError("Custom vertical spectra must match the support count")
            for index, item in enumerate(vertical_spectra, 1):
                validate_spectrum(vertical_kind, item, index)
    else:
        psd = config.get("psd")
        if not isinstance(psd, dict):
            raise ValueError("缺少功率谱参数")
        if fu < 25.0 - 1.0e-9:
            raise ValueError("自动谱强度标定采用 25 Hz 积分上限；功率谱法要求采样频率不低于 100 Hz")
        psd["psd_type"] = 1
        soil_type = canonical_kt_soil(psd.get("soil_type", "hard"))
        client_params = psd.get("params") if isinstance(psd.get("params"), dict) else None
        calibration = calculate_gamma_parameters(
            soil_type,
            psd.get("target_pga", 0.5),
            duration,
            client_params if soil_type == "custom" else None,
        )
        psd["soil_type"] = calibration["soil_type"]
        psd["target_pga"] = calibration["target_pga_g"]
        psd["params"] = dict(calibration["parameters"])
        psd["calibration"] = calibration
        validate_psd(1, psd["params"])
        psd["incident_angle"] = require_range(psd.get("incident_angle", 60.0), "入射角（相对水平面，端点极限尚未实现）", 0.0, 90.0, left_open=True, right_open=True)
        psd["incident_angle_reference"] = "horizontal_plane"
        psd.setdefault("wavefield_mode", "legacy_independent_marginals" if version == 1 else "coupled_incident")
        if psd["wavefield_mode"] not in ("coupled_incident", "legacy_independent_marginals"):
            raise ValueError("Unsupported wavefield_mode")
        psd["vertical_ratio"] = require_range(psd.get("vertical_ratio", 2.0 / 3.0), "竖向/水平比", 0.0, 10.0, left_open=True)
        sites = psd.get("sites")
        if not isinstance(sites, list) or len(sites) != site_count:
            raise ValueError(f"场地剖面必须与 {site_count} 个场点一一对应")
        for site_index, site in enumerate(sites, 1):
            layers = site.get("layers") if isinstance(site, dict) else None
            if not isinstance(layers, list) or not (2 <= len(layers) <= 12):
                raise ValueError(f"场点 {site_index} 必须包含 1–11 个土层及末行基岩")
            for layer_index, layer in enumerate(layers, 1):
                if not isinstance(layer, dict):
                    raise ValueError(f"场点 {site_index} 第 {layer_index} 层格式错误")
                validate_layer(layer, site_index, layer_index)
    return config


def next_power_of_two(value: int) -> int:
    return 1 if value <= 1 else 1 << (value - 1).bit_length()


def _legacy_spectrum_values(kind: int, item: dict, frequencies: list[float]) -> list[float]:
    values: list[float] = []
    if kind == 3:
        soil_table = {
            1: {1: (1.0, 0.15, 0.4, 2.0), 2: (1.0, 0.05, 0.25, 1.2)},
            2: {1: (1.2, 0.15, 0.5, 2.0), 2: (1.35, 0.05, 0.25, 1.2)},
            3: {1: (1.15, 0.20, 0.6, 2.0), 2: (1.5, 0.10, 0.25, 1.2)},
            4: {1: (1.35, 0.20, 0.8, 2.0), 2: (1.8, 0.10, 0.30, 1.2)},
            5: {1: (1.4, 0.15, 0.5, 2.0), 2: (1.6, 0.05, 0.25, 1.2)},
        }
        soil = int(item["soil_type"])
        eq = int(item["earthquake_type"])
        site_factor, tb, tc, td = soil_table[soil][eq]
        damping = float(item["damping"])
        eta = max(math.sqrt(0.10 / (0.05 + damping)), 0.55)
        ag = float(item["ag"])
    for frequency in frequencies:
        period = math.inf if frequency == 0 else 1.0 / frequency
        value = 0.0
        if kind == 1:
            damping = float(item["damping"])
            cd = max(1.0 + (0.05 - damping) / (0.08 + 1.6 * damping), 0.55)
            maximum = 2.5 * float(item["Ci"]) * float(item["Cs"]) * cd * float(item["PGA"])
            if period <= 0.1:
                value = maximum * (0.6 * period / 0.1 + 0.4)
            elif period <= float(item["Tg"]):
                value = maximum
            elif math.isfinite(period):
                value = maximum * float(item["Tg"]) / period
        elif kind == 2:
            damping = float(item["damping"])
            gamma = 0.9 + (0.05 - damping) / (0.3 + 6.0 * damping)
            eta1 = max(0.02 + (0.05 - damping) / (4.0 + 32.0 * damping), 0.0)
            eta2 = max(1.0 + (0.05 - damping) / (0.08 + 1.6 * damping), 0.55)
            alpha = float(item["alpha_max"])
            tg = float(item["Tg"])
            if period <= 0.1:
                value = 0.45 * alpha + (eta2 * alpha - 0.45 * alpha) * period / 0.1
            elif period <= tg:
                value = eta2 * alpha
            elif period <= 5.0 * tg:
                value = eta2 * alpha * (tg / period) ** gamma
            elif math.isfinite(period):
                value = max(alpha * (eta2 * 0.2**gamma - eta1 * (period - 5.0 * tg)), 0.0)
        elif kind == 3:
            if period <= tb:
                value = ag * site_factor * (1.0 + period / tb * (2.5 * eta - 1.0))
            elif period <= tc:
                value = ag * site_factor * 2.5 * eta
            elif period <= td:
                value = ag * site_factor * 2.5 * eta * tc / period
            elif math.isfinite(period):
                value = ag * site_factor * 2.5 * eta * tc * td / period**2
        else:
            pga = float(item["PGA"])
            rs_type = int(item["rs_type"])
            f = frequency
            if rs_type == 1:
                if f < 1 / 3:
                    value = 3.15 * f**2 * pga * 9.81
                elif f < 2 / 3:
                    value = 1.05 * f * pga * 9.81
                elif f < 10 / 3:
                    value = 1.6 * (0.5 * f) ** 0.75 * pga * 9.81
                elif f < 10:
                    value = 2.35 * pga * 9.81
                else:
                    value = (1.0 + 1.35 / (0.1 * f)) * pga * 9.81
            elif rs_type == 2:
                if f < 1 / 3:
                    value = 3.96 * f**2 * pga * 9.81
                elif f < 2 / 3:
                    value = 1.32 * f * pga * 9.81
                elif f < 10 / 3:
                    value = 2.0 * (0.5 * f) ** 0.75 * pga * 9.81
                elif f < 10:
                    value = 2.93 * pga * 9.81
                else:
                    value = (1.33 + 1.60 / (0.1 * f)) * pga * 9.81
            else:
                if f < 1 / 3:
                    value = 6.42 * f**2 * pga * 9.81
                elif f < 2 / 3:
                    value = 2.14 * f * pga * 9.81
                elif f < 1 / 0.56:
                    value = 2.4 * (0.75 * f) ** 0.75 * pga * 9.81
                elif f < 10:
                    value = 3.0 * pga * 9.81
                else:
                    value = (1.12 + 1.88 / (0.1 * f)) * pga * 9.81
        if kind <= 3:
            value = max(value, 0.0) * 9.81
        values.append(value)
    return values


def spectrum_values(kind: int, item: dict, frequencies: list[float]) -> list[float]:
    from webui.backend.portable.seismic_matlab import _response_spectrum_values
    return _response_spectrum_values(kind, item, frequencies).tolist()


def coherence_values(kind: int, distance: float, frequencies: list[float]) -> list[float]:
    parameters = {
        1: (3.583e-3, -1.811e-5, 1.177e-4, 1.109e-4),
        2: (1.194e-2, -1.811e-5, 1.177e-4, 3.697e-4),
        3: (3.583e-2, -1.811e-5, 1.177e-4, 1.109e-3),
    }
    values = []
    for frequency in frequencies:
        omega = 2.0 * math.pi * frequency
        if kind in parameters:
            a, b, c, beta = parameters[kind]
            if 0.314 <= omega <= 62.83:
                alpha = 2.0 * math.pi * a / omega + b * omega / (2.0 * math.pi) + c
            else:
                alpha = 0.1 * a + 10.0 * b + c
            values.append(math.exp(-beta * distance) * math.exp(-alpha * math.sqrt(distance) * frequency**2))
        else:
            values.append(1.0)
    return values


def coherence_phase_values(kind: int, phase_distance: float, frequencies: list[float], wave_velocity: float) -> list[float]:
    if kind == 5:
        return [0.0 for _ in frequencies]
    return [2.0 * math.pi * frequency * phase_distance / wave_velocity for frequency in frequencies]


def build_preview(config: dict) -> dict:
    common = config["common"]
    fs = int(round(float(common["fs"])))
    nt = int(round(fs * float(common["duration"]))) + 1
    nfft = next_power_of_two(nt)
    upper = min(float(common["fu"]), fs / 2)
    samples = 360
    frequencies = [upper * i / (samples - 1) for i in range(samples)]
    coherence_upper = min(10.0, upper)
    coherence_frequencies = [coherence_upper * i / (samples - 1) for i in range(samples)]
    coordinates = common["site_coordinates"]
    positions = [math.hypot(float(item["x"] - coordinates[0]["x"]), float(item["y"] - coordinates[0]["y"])) for item in coordinates]
    angle = math.radians(float(common.get("propagation_azimuth_deg", 0.0)))
    projections = [float(item["x"]) * math.cos(angle) + float(item["y"]) * math.sin(angle) for item in coordinates]
    phase_distances = [value - projections[0] for value in projections]
    wave_velocity = float(common.get("wave_velocity", 500.0))
    coherence = [
        {
            "name": f"场点 1–{index + 1}",
            "values": coherence_values(int(common["coherence_type"]), position, coherence_frequencies),
            "phase": coherence_phase_values(int(common["coherence_type"]), phase_distances[index], coherence_frequencies, wave_velocity),
        }
        for index, position in enumerate(positions[1:], 1)
    ]
    warnings = [
        "V2 使用固定 512 点 Welch 窗；当前输入已满足最小点数约束。",
        "互谱矩阵采用数值稳定 Cholesky 分解，兼容仅行波与一致激励。",
    ]
    warning_codes = ["welch", "cholesky"]
    spectra = []
    unit = ""
    if config["mode"] == "response":
        from webui.backend.portable.seismic_matlab import response_axis_definition
        kind = int(config["response"]["spectrum_type"])
        for axis in common["component_directions"]:
            axis_kind, items, scale = response_axis_definition(config, axis)
            spectra.extend({"name": f"{axis} / {index}", "axis": axis, "site_index": index - 1,
                            "values": [value * scale for value in spectrum_values(axis_kind, item, frequencies)]}
                           for index, item in enumerate(items, 1))
        unit = "m/s²"
        warnings.append("规范谱与生成时程已统一采用 SI 加速度单位 m/s²。")
        warning_codes.append("si")
        if kind == 3:
            warnings.append("EC8 阻尼调整系数按小数阻尼比计算；5% 阻尼时 η=1.0。")
            warning_codes.append("ec8")
        if kind == 2:
            warnings.append("中国建筑谱长周期段已施加非负约束。")
            warning_codes.append("building")
    else:
        kind = int(config["psd"]["psd_type"])
        unit = "PSD 输入单位"
        if kind != 1:
            warnings.append("当前选择先由反应谱近似反演功率谱；源文件已注明该路径匹配效果较差。")
            warning_codes.append("inverse")
        else:
            warnings.append("KT 谱直接定义基岩随机过程，是功率谱方法中理论闭合程度最高的路径。")
            warning_codes.append("kt")
            warnings.append("谱强度因子已按所选土质、目标 PGA 和持续时间自动标定。")
            warning_codes.append("gamma")
    preview = {
        "site_count": len(coordinates),
        "positions": positions,
        "site_coordinates": coordinates,
        "phase_distances": phase_distances,
        "physical_distances": common["physical_distances"],
        "projected_distances": common["projected_distances"],
        "arrival_delays": [0.0 if int(common["coherence_type"]) == 5 else value / wave_velocity for value in phase_distances],
        "wave_velocity": wave_velocity,
        "propagation_azimuth_deg": float(common.get("propagation_azimuth_deg", 0.0)),
        "nt": nt,
        "nfft": nfft,
        "df": fs / nfft,
        "duration": float(common["duration"]),
        "frequencies": frequencies,
        "coherence_frequencies": coherence_frequencies,
        "spectra": spectra,
        "spectrum_unit": unit,
        "coherence": coherence,
        "warnings": warnings,
        "warning_codes": warning_codes,
    }
    if config["mode"] == "psd":
        preview["psd_calibration"] = config["psd"]["calibration"]
        if int(common["coherence_type"]) == 4:
            preview["warnings"].append(
                f"仅行波模型采用用户定义表观波速 {float(common['wave_velocity']):g} m/s。"
            )
            preview["warning_codes"].append("waveVelocity")
    return preview


def matlab_string(path: Path) -> str:
    return path.resolve().as_posix().replace("'", "''")


def matlab_process_failure_detail(log_path: Path, default: str = "MATLAB 计算失败") -> str:
    """Translate failures that occur before the earthquake scripts start."""
    try:
        log_text = log_path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return default
    if "File system inconsistency" in log_text:
        return (
            "MATLAB 启动失败：File system inconsistency。MATLAB 尚未进入地震动计算；"
            "请使用正常桌面权限启动 TLS WebUI，并检查 MathWorks Service Host 状态。"
        )
    if "Fatal Startup Error" in log_text:
        return "MATLAB 启动失败：请查看 MATLAB 日志中的 Fatal Startup Error 详细信息。"
    if "License Manager Error" in log_text or "Licensing Error" in log_text:
        return "MATLAB 许可证初始化失败；请检查本机许可证与 MathWorks Service Host。"
    return default


def job_snapshot(job_id: str) -> dict | None:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job:
            return dict(job)
    job_dir = OUTPUT_DIR / job_id
    if not job_dir.is_dir():
        return None
    saved = read_json(job_dir / "job_status.json", {})
    if saved:
        if saved.get("status") in ("queued", "running"):
            from webui.backend.utils.external_process import owner_pid_alive
            if not owner_pid_alive(saved.get("owner_pid", 0)):
                return {**saved, "status": "interrupted", "message": "Previous job owner is no longer running"}
        return saved
    if (job_dir / "result.json").is_file():
        status = "completed"
    elif (job_dir / "error.json").is_file():
        status = "failed"
    else:
        status = "unknown"
    return {"id": job_id, "status": status, "output_url": f"/outputs/{job_id}/"}


def submit_job(config: dict, *, output_url_prefix="/earthquake-outputs/") -> dict:
    """Bounded independent simulations; all input/state writes are task-local."""
    if not JOB_CAPACITY.acquire(blocking=False):
        raise ValueError("Earthquake task queue capacity exceeded (2 workers, 4 pending)")
    job_dir = None
    job_id = datetime.now().strftime("%Y%m%d-%H%M%S-") + uuid.uuid4().hex[:8]
    try:
        from webui.backend.main import APP_BUILD_ID, APP_EDITION
        from webui.backend.utils.instance_identity import identity
        version = identity(APP_BUILD_ID, APP_EDITION)
        job_dir = OUTPUT_DIR / job_id
        job_dir.mkdir(parents=True, exist_ok=False)
        config_path = job_dir / "config.json"
        write_json(config_path, config)
        job = {"schema_version": 2, "id": job_id, "status": "queued",
               "message": "Calculation queued", "created_at": now_text(), "mode": config["mode"],
               "output_url": output_url_prefix + job_id + "/", "owner_pid": os.getpid(), "version": version}
        write_json(job_dir / "request.json", {"schema_version": 2, "job_id": job_id, "normalized_config": config,
                   "version": version, "config_sha256": hashlib.sha256(config_path.read_bytes()).hexdigest()})
        write_json(job_dir / "job_status.json", job)
        with JOBS_LOCK:
            JOBS[job_id] = job

        def execute():
            try:
                run_job(job_id, config_path, job_dir, "bundled-python")
            finally:
                JOB_CAPACITY.release()

        JOB_POOL.submit(execute)
        return dict(job)
    except Exception as exc:
        JOB_CAPACITY.release()
        if job_dir is not None and job_dir.is_dir():
            write_json(job_dir / "submission_error.json", {"status": "failed", "message": str(exc)})
            saved = read_json(job_dir / "job_status.json", {})
            if saved:
                write_json(job_dir / "job_status.json", {**saved, "status": "failed", "message": str(exc)})
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id].update(status="failed", message=str(exc))
        raise


def _run_job_matlab_legacy(job_id: str, config_path: Path, job_dir: Path, matlab_exe: str) -> None:
    with JOBS_LOCK:
        JOBS[job_id].update(status="running", started_at=now_text(), message="MATLAB 内核正在计算")
    command_text = (
        f"addpath('{matlab_string(APP_DIR)}');"
        f"addpath('{matlab_string(MATLAB_WRAPPER.parent)}');"
        f"webui_run_case('{matlab_string(config_path)}','{matlab_string(job_dir)}')"
    )
    log_path = job_dir / "matlab.log"
    try:
        with log_path.open("w", encoding="utf-8", errors="replace") as log_file:
            log_file.write(f"[TLS WebUI] 地震激励任务：{job_id}\n")
            log_file.write(f"[TLS WebUI] 结果目录：{job_dir.resolve()}\n")
            log_file.write(f"[TLS WebUI] 配置文件：{config_path.resolve()}\n\n")
            log_file.flush()
            process = popen_external(
                [matlab_exe, "-batch", command_text],
                cwd=str(BASE_DIR),
                stdout=log_file,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            process.wait()
        result_exists = (job_dir / "result.json").is_file()
        error_exists = (job_dir / "error.json").is_file()
        if process.returncode == 0 and result_exists:
            update = {"status": "completed", "message": "计算完成", "completed_at": now_text()}
        else:
            detail = matlab_process_failure_detail(log_path)
            if error_exists:
                try:
                    detail = json.loads((job_dir / "error.json").read_text(encoding="utf-8")).get("message", detail)
                except (OSError, ValueError):
                    pass
            update = {"status": "failed", "message": detail, "completed_at": now_text(), "returncode": process.returncode}
    except Exception as exc:  # pragma: no cover - defensive process boundary
        (job_dir / "server_error.txt").write_text(traceback.format_exc(), encoding="utf-8")
        update = {"status": "failed", "message": str(exc), "completed_at": now_text()}
    if update["status"] == "failed":
        error_path = job_dir / "error.json"
        if not error_path.is_file():
            error_path.write_text(json.dumps({
                "status": "failed",
                "message": update["message"],
                "returncode": update.get("returncode"),
                "failed_at": update["completed_at"],
            }, ensure_ascii=False, indent=2), encoding="utf-8")
    try:
        with log_path.open("a", encoding="utf-8", errors="replace") as log_file:
            if update["status"] == "failed":
                log_file.write(f"\n[TLS WebUI] ERROR: {update['message']}\n")
            log_file.write(f"\n[TLS WebUI] 状态：{update['status']}\n")
            log_file.write(f"[TLS WebUI] 结果目录：{job_dir.resolve()}\n")
            log_file.write(f"[TLS WebUI] 结果索引：{(job_dir / 'result.json').resolve()}\n")
            log_file.write(f"[TLS WebUI] 运行日志：{log_path.resolve()}\n")
    except OSError:
        pass
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(update)


def run_job(job_id: str, config_path: Path, job_dir: Path, runtime: str | None = None) -> None:
    """Generate earthquake histories with the bundled NumPy/SciPy core."""
    with JOBS_LOCK:
        JOBS[job_id].update(
            status="running",
            started_at=now_text(),
            message="Python numerical core is running",
        )
        running = dict(JOBS[job_id])
    log_path = job_dir / "python.log"
    try:
        write_json(job_dir / "job_status.json", running)
        with log_path.open("w", encoding="utf-8", errors="replace") as log_file:
            log_file.write(f"[TLS WebUI] earthquake job: {job_id}\n")
            log_file.write(f"[TLS WebUI] output: {job_dir.resolve()}\n")
            log_file.write(f"[TLS WebUI] config: {config_path.resolve()}\n")
            log_file.write("[TLS WebUI] runtime: bundled Python/NumPy/SciPy\n\n")
            config = json.loads(config_path.read_text(encoding="utf-8"))
            result = generate_advanced_earthquake(config, job_dir)
            log_file.write(
                "[TLS WebUI] completed: sites=%s, points=%s, elapsed=%.6fs\n"
                % (result["site_count"], result["point_count"], result["elapsed_seconds"])
            )
        update = {
            "status": "completed",
            "message": "Calculation completed",
            "completed_at": now_text(),
        }
    except Exception as exc:  # pragma: no cover - defensive process boundary
        (job_dir / "server_error.txt").write_text(traceback.format_exc(), encoding="utf-8")
        update = {"status": "failed", "message": str(exc), "completed_at": now_text()}
        (job_dir / "error.json").write_text(
            json.dumps({"status": "failed", "message": str(exc)}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        try:
            with log_path.open("a", encoding="utf-8", errors="replace") as log_file:
                log_file.write("\n[TLS WebUI] ERROR: %s\n" % exc)
                log_file.write(traceback.format_exc())
        except OSError:
            pass
    try:
        final = {**running, **update}
        files = []
        for path in sorted(job_dir.iterdir()):
            if path.is_file() and path.name not in ("job_status.json", "result_manifest.json"):
                digest = hashlib.sha256()
                with path.open("rb") as stream:
                    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                        digest.update(chunk)
                files.append({"path": path.name, "size": path.stat().st_size, "sha256": digest.hexdigest()})
        write_json(job_dir / "result_manifest.json", {"schema_version": 2, "job": final, "files": files})
        write_json(job_dir / "job_status.json", final)
    except Exception as exc:
        update = {"status": "failed", "message": "Cannot persist job audit: " + str(exc), "completed_at": now_text()}
        with log_path.open("a", encoding="utf-8") as stream:
            stream.write(traceback.format_exc())
    with JOBS_LOCK:
        if job_id in JOBS:
            JOBS[job_id].update(update)


class Handler(SimpleHTTPRequestHandler):
    server_version = "SeismicWebUI/1.0"

    def log_message(self, format_string: str, *args) -> None:
        print(f"[{self.log_date_time_string()}] {format_string % args}")

    def send_json(self, payload, status=HTTPStatus.OK) -> None:
        encoded = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(encoded)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(encoded)

    def read_json(self) -> dict:
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 5_000_000:
            raise ValueError("请求体为空或超过 5 MB")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def serve_path(self, path: Path, *, cache=False) -> None:
        try:
            resolved = path.resolve(strict=True)
        except OSError:
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        allowed = [WEB_DIR.resolve(), OUTPUT_DIR.resolve(), APP_DIR.resolve(), RESOURCE_DIR.resolve()]
        if not any(resolved == base or base in resolved.parents for base in allowed):
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        if not resolved.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        from webui.backend.utils.http_files import send_file
        send_file(self, resolved, disposition="inline")

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        route = unquote(parsed.path)
        if route == "/api/health":
            matlab = find_matlab()
            self.send_json({
                "status": "ok",
                "matlab_available": bool(matlab),
                "matlab_path": matlab or "",
                "wrapper_available": MATLAB_WRAPPER.is_file(),
                "output_directory": str(OUTPUT_DIR),
            })
            return
        if route.startswith("/api/jobs/"):
            parts = [part for part in route.split("/") if part]
            if len(parts) < 3:
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            job_id = parts[2]
            job = job_snapshot(job_id)
            if not job:
                self.send_json({"error": "任务不存在"}, HTTPStatus.NOT_FOUND)
                return
            if len(parts) == 4 and parts[3] == "result":
                result_path = OUTPUT_DIR / job_id / "result.json"
                if not result_path.is_file():
                    self.send_json({"error": "结果尚未生成", "job": job}, HTTPStatus.CONFLICT)
                    return
                self.serve_path(result_path)
                return
            if len(parts) == 4 and parts[3] == "log":
                self.serve_path(OUTPUT_DIR / job_id / "matlab.log")
                return
            self.send_json(job)
            return
        if route.startswith("/outputs/"):
            relative = route.removeprefix("/outputs/").strip("/")
            if not relative:
                self.send_error(HTTPStatus.NOT_FOUND)
                return
            self.serve_path(OUTPUT_DIR / relative)
            return
        if route == "/docs/theory":
            self.serve_path(WEB_DIR / "theory.html")
            return
        if route == "/docs/i18n.js":
            self.serve_path(WEB_DIR / "i18n.js", cache=True)
            return
        if route in ("", "/"):
            self.serve_path(WEB_DIR / "index.html")
            return
        self.serve_path(WEB_DIR / route.lstrip("/"), cache=True)

    def do_POST(self) -> None:  # noqa: N802
        route = urlparse(self.path).path
        try:
            payload = self.read_json()
            config = validate_config(payload)
            if route == "/api/preview":
                self.send_json(build_preview(config))
                return
            if route == "/api/jobs":
                self.send_json(submit_job(config, output_url_prefix="/outputs/"), HTTPStatus.ACCEPTED)
                return
            self.send_error(HTTPStatus.NOT_FOUND)
        except (ValueError, TypeError, KeyError, json.JSONDecodeError) as exc:
            self.send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except Exception as exc:  # pragma: no cover - server boundary
            self.send_json({"error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)


def main() -> None:
    parser = argparse.ArgumentParser(description="多维多点地震动时程 WebUI")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    if not WEB_DIR.is_dir():
        raise SystemExit(f"前端目录不存在：{WEB_DIR}")
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    url = f"http://{args.host}:{args.port}/"
    print(f"多维多点地震动 WebUI：{url}")
    print(f"MATLAB：{find_matlab() or '未检测到'}")
    print("按 Ctrl+C 停止服务")
    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
