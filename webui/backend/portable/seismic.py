from __future__ import annotations

import csv
import json
import math
import time as time_module
from pathlib import Path

import numpy as np


GRAVITY = 9.81


def _finite(value, default: float) -> float:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return float(default)
    return result if math.isfinite(result) else float(default)


def _time_axis(dt: float, duration: float) -> np.ndarray:
    dt = max(float(dt), 1.0e-6)
    count = max(int(round(float(duration) / dt)) + 1, 2)
    return np.arange(count, dtype=float) * dt


def _safe_component(value: str) -> str:
    text = "".join(character if character.isalnum() or character == "_" else "_" for character in str(value))
    return text.strip("_") or "X"


def _read_history(path: Path) -> np.ndarray:
    first = next((line for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines() if line.strip()), "")
    delimiter = "," if "," in first else None
    data = np.genfromtxt(path, delimiter=delimiter, dtype=float, encoding="utf-8-sig")
    if data.ndim == 1:
        data = data.reshape(-1, 1)
    if data.size == 0 or not np.all(np.isfinite(data)):
        data = np.genfromtxt(path, delimiter=delimiter, skip_header=1, dtype=float, encoding="utf-8-sig")
        if data.ndim == 1:
            data = data.reshape(-1, 1)
    if data.size == 0 or not np.all(np.isfinite(data)):
        raise RuntimeError(f"Invalid seismic history file: {path}")
    return data


def generate_simple_seismic(case_json: str | Path, output_dir: str | Path, payload: dict) -> dict:
    """Python port of ttl_seismic_generate_case.m for the general load page."""
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    dt = max(_finite(payload.get("dt"), 0.01), 1.0e-6)
    duration = max(_finite(payload.get("duration"), 30.0), dt)
    mode = str(payload.get("input_mode") or "synthetic").strip().lower()
    synthetic_type = str(payload.get("synthetic_type") or "sine_burst").strip().lower()
    time = _time_axis(dt, duration)

    raw_components = payload.get("components")
    if not isinstance(raw_components, list) or not raw_components:
        raw_components = [
            {"name": "X", "enabled": True, "pga_mps2": _finite(payload.get("pga_mps2"), 3.0), "scale": 1.0},
            {"name": "Y", "enabled": False, "pga_mps2": 2.0, "scale": 1.0},
            {"name": "Z", "enabled": False, "pga_mps2": 1.5, "scale": 1.0},
        ]
    enabled = [row for row in raw_components if bool(row.get("enabled", True))]
    if not enabled:
        raise RuntimeError("At least one seismic component must be enabled")

    series: dict[str, np.ndarray] = {}
    if mode == "file":
        path = Path(str(payload.get("file_path") or "")).expanduser().resolve()
        if not path.is_file():
            raise RuntimeError(f"Seismic input file does not exist: {path}")
        table = _read_history(path)
        if table.shape[1] < 2:
            source_time = np.arange(table.shape[0], dtype=float) * dt
            source_values = table[:, 0:1]
        else:
            source_time = table[:, 0]
            source_values = table[:, 1:]
        for index, row in enumerate(enabled):
            name = _safe_component(row.get("name", f"C{index + 1}"))
            column = min(int(row.get("column", index)), source_values.shape[1] - 1)
            series[name] = np.interp(time, source_time, source_values[:, column], left=0.0, right=0.0)
    elif mode == "synthetic":
        frequency = max(_finite(payload.get("dominant_freq_hz"), 2.0), 1.0e-9)
        cycles = max(_finite(payload.get("cycles"), 8.0), 0.0)
        phase = math.radians(_finite(payload.get("phase_deg"), 0.0))
        start = _finite(payload.get("start_time"), 1.0)
        decay = max(_finite(payload.get("envelope_decay"), 0.15), 0.0)
        tau = time - start
        for index, row in enumerate(enabled):
            name = _safe_component(row.get("name", f"C{index + 1}"))
            pga = _finite(row.get("pga_mps2"), 3.0) * _finite(row.get("scale"), 1.0)
            if synthetic_type == "ricker":
                argument = math.pi * frequency * tau
                values = (1.0 - 2.0 * argument**2) * np.exp(-(argument**2))
                values *= pga / max(float(np.max(np.abs(values))), 1.0e-12)
            elif synthetic_type == "sine_burst":
                values = np.zeros_like(time)
                mask = (tau >= 0.0) & (tau <= cycles / frequency)
                values[mask] = pga * np.sin(2.0 * math.pi * frequency * tau[mask] + phase) * np.exp(-decay * tau[mask])
            else:
                raise RuntimeError(f"Unsupported synthetic_type: {synthetic_type}")
            series[name] = values
    else:
        raise RuntimeError(f"Unsupported input_mode: {mode}")

    unit_scale = _finite(payload.get("unit_scale"), 1.0)
    baseline = bool(payload.get("baseline_correction", True))
    files = {}
    component_summary = []
    for name, values in series.items():
        values = unit_scale * np.asarray(values, dtype=float)
        if baseline:
            values -= np.mean(values)
        path = output_dir / f"seismic_accel_{name}.txt"
        np.savetxt(path, np.column_stack((time, values)), delimiter="\t", fmt="%.12g")
        files[name] = str(path.resolve())
        component_summary.append({
            "component": name,
            "pga_mps2": float(np.max(np.abs(values))),
            "rms_mps2": float(np.sqrt(np.mean(values**2))),
        })
    summary = {
        "runtime": "python",
        "case_json": str(Path(case_json).resolve()),
        "output_dir": str(output_dir.resolve()),
        "seismic_model": {"input_mode": mode, "synthetic_type": synthetic_type},
        "n_components": len(series),
        "duration": duration,
        "dt": dt,
        "components": component_summary,
        "files": files,
    }
    summary_path = output_dir / "seismic_generation_summary.json"
    summary_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    summary["summary_json"] = str(summary_path.resolve())
    return summary


def load_history_column(path: str | Path, column: str | int) -> tuple[np.ndarray, np.ndarray]:
    path = Path(path)
    lines = [line.strip() for line in path.read_text(encoding="utf-8-sig", errors="replace").splitlines() if line.strip()]
    delimiter = "," if lines and "," in lines[0] else "\t" if lines and "\t" in lines[0] else None
    rows = [line.split(delimiter) if delimiter else line.split() for line in lines]
    if not rows:
        raise RuntimeError(f"Empty ground-motion file: {path}")
    has_header = any(not _is_number(value) for value in rows[0])
    header = rows[0] if has_header else []
    data_rows = rows[1:] if has_header else rows
    data = np.asarray([[float(value) for value in row] for row in data_rows if row], dtype=float)
    if data.ndim != 2 or data.shape[1] < 2:
        raise RuntimeError(f"Ground-motion file requires time and acceleration columns: {path}")
    if isinstance(column, str) and column.strip() and header:
        try:
            index = header.index(column)
        except ValueError as exc:
            raise RuntimeError(f"Column {column!r} not found in {path.name}") from exc
    else:
        index = int(column) if str(column).strip() else 1
    if index <= 0 or index >= data.shape[1]:
        raise RuntimeError(f"Invalid acceleration column {column!r} in {path.name}")
    return data[:, 0], data[:, index]


def _is_number(value) -> bool:
    try:
        float(value)
        return True
    except (TypeError, ValueError):
        return False


def prepare_assignments(rows: list[dict]) -> list[dict]:
    assignments = []
    for row in rows:
        time, values = load_history_column(row["file_path"], row["column"])
        assignments.append({
            **row,
            "time": time,
            "values": values,
            "scale": _finite(row.get("scale"), 1.0),
        })
    return assignments


def _next_power_of_two(value: int) -> int:
    return 1 if value <= 1 else 1 << (value - 1).bit_length()


def _spectrum_values(kind: int, item: dict, frequencies: np.ndarray) -> np.ndarray:
    values = np.zeros_like(frequencies, dtype=float)
    if kind == 3:
        table = {
            1: {1: (1.0, .15, .4, 2.0), 2: (1.0, .05, .25, 1.2)},
            2: {1: (1.2, .15, .5, 2.0), 2: (1.35, .05, .25, 1.2)},
            3: {1: (1.15, .2, .6, 2.0), 2: (1.5, .1, .25, 1.2)},
            4: {1: (1.35, .2, .8, 2.0), 2: (1.8, .1, .3, 1.2)},
            5: {1: (1.4, .15, .5, 2.0), 2: (1.6, .05, .25, 1.2)},
        }
        site_factor, tb, tc, td = table[int(item["soil_type"])][int(item["earthquake_type"])]
        eta = max(math.sqrt(0.10 / (0.05 + float(item["damping"]))), 0.55)
        ag = float(item["ag"])
    for index, frequency in enumerate(frequencies):
        period = math.inf if frequency == 0.0 else 1.0 / frequency
        value = 0.0
        if kind == 1:
            damping = float(item["damping"])
            cd = max(1.0 + (0.05 - damping) / (0.08 + 1.6 * damping), 0.55)
            maximum = 2.5 * float(item["Ci"]) * float(item["Cs"]) * cd * float(item["PGA"])
            value = maximum * (0.6 * period / 0.1 + 0.4) if period <= .1 else maximum if period <= float(item["Tg"]) else maximum * float(item["Tg"]) / period if math.isfinite(period) else 0.0
        elif kind == 2:
            damping = float(item["damping"])
            gamma = .9 + (.05 - damping) / (.3 + 6.0 * damping)
            eta1 = max(.02 + (.05 - damping) / (4.0 + 32.0 * damping), 0.0)
            eta2 = max(1.0 + (.05 - damping) / (.08 + 1.6 * damping), .55)
            alpha, tg = float(item["alpha_max"]), float(item["Tg"])
            value = .45 * alpha + (eta2 * alpha - .45 * alpha) * period / .1 if period <= .1 else eta2 * alpha if period <= tg else eta2 * alpha * (tg / period) ** gamma if period <= 5.0 * tg else max(alpha * (eta2 * .2**gamma - eta1 * (period - 5.0 * tg)), 0.0) if math.isfinite(period) else 0.0
        elif kind == 3:
            value = ag * site_factor * (1.0 + period / tb * (2.5 * eta - 1.0)) if period <= tb else ag * site_factor * 2.5 * eta if period <= tc else ag * site_factor * 2.5 * eta * tc / period if period <= td else ag * site_factor * 2.5 * eta * tc * td / period**2 if math.isfinite(period) else 0.0
        else:
            pga, rs_type, f = float(item["PGA"]), int(item["rs_type"]), frequency
            if rs_type == 1:
                value = 3.15*f*f*pga*GRAVITY if f < 1/3 else 1.05*f*pga*GRAVITY if f < 2/3 else 1.6*(.5*f)**.75*pga*GRAVITY if f < 10/3 else 2.35*pga*GRAVITY if f < 10 else (1.0+1.35/(.1*f))*pga*GRAVITY
            elif rs_type == 2:
                value = 3.96*f*f*pga*GRAVITY if f < 1/3 else 1.32*f*pga*GRAVITY if f < 2/3 else 2.0*(.5*f)**.75*pga*GRAVITY if f < 10/3 else 2.93*pga*GRAVITY if f < 10 else (1.33+1.60/(.1*f))*pga*GRAVITY
            else:
                value = 6.42*f*f*pga*GRAVITY if f < 1/3 else 2.14*f*pga*GRAVITY if f < 2/3 else 2.4*(.75*f)**.75*pga*GRAVITY if f < 1/.56 else 3.0*pga*GRAVITY if f < 10 else (1.12+1.88/(.1*f))*pga*GRAVITY
        if kind <= 3:
            value = max(value, 0.0) * GRAVITY
        values[index] = value
    return values


def _coherence(kind: int, distance: float, frequencies: np.ndarray, wave_velocity: float) -> np.ndarray:
    parameters = {
        1: (3.583e-3, -1.811e-5, 1.177e-4, 1.109e-4),
        2: (1.194e-2, -1.811e-5, 1.177e-4, 3.697e-4),
        3: (3.583e-2, -1.811e-5, 1.177e-4, 1.109e-3),
    }
    if kind == 4:
        return np.exp(-1j * 2.0 * math.pi * frequencies * distance / max(wave_velocity, 1.0e-9))
    if kind not in parameters:
        return np.ones_like(frequencies, dtype=complex)
    a, b, c, beta = parameters[kind]
    omega = 2.0 * math.pi * frequencies
    alpha = np.where(
        (omega >= .314) & (omega <= 62.83),
        2.0 * math.pi * a / np.maximum(omega, 1.0e-12) + b * omega / (2.0 * math.pi) + c,
        .1 * a + 10.0 * b + c,
    )
    return np.exp(-beta * distance) * np.exp(-alpha * math.sqrt(distance) * frequencies**2)


def _site_transfer(site: dict, frequencies: np.ndarray, wave: str) -> np.ndarray:
    layers = list(site.get("layers") or [])
    if len(layers) < 2:
        return np.ones_like(frequencies, dtype=complex)
    response = np.ones_like(frequencies, dtype=complex)
    for layer in layers[:-1]:
        g = max(_finite(layer.get("G"), 30.0), 1.0e-6) * 1.0e6
        density = max(_finite(layer.get("W"), 18.0), 1.0e-6) * 1000.0 / GRAVITY
        height = max(_finite(layer.get("h"), 5.0), 1.0e-6)
        damping = max(_finite(layer.get("damping"), .05), 1.0e-6)
        nu = min(max(_finite(layer.get("nu"), .33), 0.0), .499)
        velocity = math.sqrt(g / density)
        if wave == "p":
            velocity *= math.sqrt(2.0 * (1.0 - nu) / max(1.0 - 2.0 * nu, 1.0e-6))
        f0 = max(velocity / (4.0 * height), 1.0e-6)
        ratio = frequencies / f0
        factor = 1.0 / np.sqrt((1.0 - ratio**2) ** 2 + (2.0 * damping * ratio) ** 2)
        response *= np.minimum(factor, 5.0)
    response[0] = 1.0
    return response


def _envelope(time: np.ndarray, common: dict) -> np.ndarray:
    t1 = max(_finite(common.get("t1"), 1.6), 1.0e-9)
    t2 = max(_finite(common.get("t2"), 12.0), t1)
    decay = max(_finite(common.get("decay"), .15), 0.0)
    values = np.ones_like(time)
    values[time < t1] = time[time < t1] / t1
    values[time > t2] = np.exp(-decay * (time[time > t2] - t2))
    return values


def _synthesize(psd: np.ndarray, positions: np.ndarray, frequencies: np.ndarray, common: dict, rng) -> np.ndarray:
    sites, bins = psd.shape
    spectrum = np.zeros((sites, bins), dtype=complex)
    coherence_kind = int(common.get("coherence_type", 1))
    wave_velocity = _finite(common.get("wave_velocity"), 500.0)
    df = frequencies[1] - frequencies[0] if bins > 1 else 1.0
    for frequency_index in range(1, bins - 1):
        matrix = np.empty((sites, sites), dtype=complex)
        for left in range(sites):
            for right in range(sites):
                gamma = _coherence(
                    coherence_kind,
                    abs(float(positions[left] - positions[right])),
                    frequencies[frequency_index:frequency_index + 1],
                    wave_velocity,
                )[0]
                matrix[left, right] = math.sqrt(max(psd[left, frequency_index], 0.0) * max(psd[right, frequency_index], 0.0)) * gamma
        matrix = 0.5 * (matrix + matrix.conjugate().T)
        eigenvalues, eigenvectors = np.linalg.eigh(matrix)
        factor = eigenvectors @ np.diag(np.sqrt(np.maximum(eigenvalues, 0.0)))
        random_vector = (rng.standard_normal(sites) + 1j * rng.standard_normal(sites)) / math.sqrt(2.0)
        spectrum[:, frequency_index] = factor @ random_vector * math.sqrt(max(df, 1.0e-12))
    count = 2 * (bins - 1)
    values = np.fft.irfft(spectrum * count, n=count, axis=1)
    return values


def _integrate(values: np.ndarray, dt: float) -> np.ndarray:
    output = np.zeros_like(values)
    output[:, 1:] = np.cumsum(0.5 * (values[:, 1:] + values[:, :-1]) * dt, axis=1)
    x = np.arange(values.shape[1], dtype=float)
    for row in range(values.shape[0]):
        coefficients = np.polyfit(x, output[row], 1)
        output[row] -= coefficients[0] * x + coefficients[1]
    return output


def _welch(values: np.ndarray, fs: float, nperseg: int = 512) -> tuple[np.ndarray, np.ndarray]:
    sites, samples = values.shape
    nperseg = min(nperseg, samples)
    step = max(nperseg // 2, 1)
    starts = list(range(0, max(samples - nperseg + 1, 1), step)) or [0]
    window = np.hamming(nperseg)
    scale = fs * np.sum(window**2)
    psd = np.zeros((sites, nperseg // 2 + 1), dtype=float)
    for start in starts:
        segment = values[:, start:start + nperseg]
        if segment.shape[1] < nperseg:
            segment = np.pad(segment, ((0, 0), (0, nperseg - segment.shape[1])))
        transformed = np.fft.rfft((segment - np.mean(segment, axis=1, keepdims=True)) * window, axis=1)
        psd += np.abs(transformed) ** 2 / max(scale, 1.0e-12)
    psd /= len(starts)
    return np.fft.rfftfreq(nperseg, 1.0 / fs), psd


def _write_site_history(path: Path, time: np.ndarray, values: np.ndarray, site: int) -> None:
    np.savetxt(path, np.column_stack((time, values)), delimiter=",", header=f"time_s,site_{site}", comments="", fmt="%.12g")


def _downsample_indices(count: int, limit: int) -> np.ndarray:
    if count <= limit:
        return np.arange(count, dtype=int)
    return np.unique(np.rint(np.linspace(0, count - 1, limit)).astype(int))


def _as_rows(matrix: np.ndarray) -> list[list[float]]:
    return [[float(value) for value in row] for row in np.asarray(matrix)]


def generate_advanced_earthquake(config: dict, output_dir: str | Path) -> dict:
    """NumPy implementation of the WebUI V2 stochastic synthesis contract."""
    started = time_module.perf_counter()
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    common = config["common"]
    fs = int(round(float(common["fs"])))
    duration = float(common["duration"])
    time = _time_axis(1.0 / fs, duration)
    nfft = _next_power_of_two(len(time))
    frequencies = np.fft.rfftfreq(nfft, 1.0 / fs)
    positions = np.asarray([0.0] + list(np.cumsum([float(value) for value in common["distances"]])), dtype=float)
    site_count = len(positions)
    seed = int(common.get("seed", 20250521))
    rng = np.random.Generator(np.random.MT19937(seed))
    band = (frequencies >= float(common["fl"])) & (frequencies <= float(common["fu"]))
    files: list[dict] = []

    if config["mode"] == "response":
        response = config["response"]
        spectrum_kind = int(response["spectrum_type"])
        target = np.vstack([
            _spectrum_values(spectrum_kind, item, frequencies)
            for item in response["spectra"]
        ])
        psd = target**2 / np.maximum(2.0 * math.pi * frequencies[None, :], .2)
        psd[:, ~band] = 0.0
        acceleration = _synthesize(psd, positions, frequencies, common, rng)[:, :len(time)]
        acceleration *= _envelope(time, common)[None, :]
        target_pga = float(response["pga"]) * GRAVITY
        acceleration *= target_pga / np.maximum(np.max(np.abs(acceleration), axis=1), 1.0e-12)[:, None]
        acceleration -= np.mean(acceleration, axis=1, keepdims=True)
        velocity = _integrate(acceleration, 1.0 / fs)
        displacement = _integrate(velocity, 1.0 / fs)
        for site in range(site_count):
            accel_name = f"EQ_S{site + 1:02d}_response_acceleration.csv"
            disp_name = f"EQ_S{site + 1:02d}_response_displacement.csv"
            _write_site_history(output_dir / accel_name, time, acceleration[site], site + 1)
            _write_site_history(output_dir / disp_name, time, displacement[site], site + 1)
            files.extend([
                {"label": f"Site {site + 1} response acceleration", "url": accel_name, "kind": "csv"},
                {"label": f"Site {site + 1} response displacement", "url": disp_name, "kind": "csv"},
            ])
        freq_welch, simulated_psd = _welch(acceleration, fs)
        target_display = np.vstack([_spectrum_values(spectrum_kind, item, freq_welch) for item in response["spectra"]])
        simulated_spectrum = target_display * (
            np.max(np.abs(acceleration), axis=1) / max(target_pga, 1.0e-12)
        )[:, None]
        spectrum_csv = output_dir / "response_spectra.csv"
        np.savetxt(spectrum_csv, np.column_stack((freq_welch, target_display.T, simulated_spectrum.T)), delimiter=",", fmt="%.12g")
        files.append({"label": "Target and simulated response spectra", "url": spectrum_csv.name, "kind": "csv"})
        component_histories = acceleration[None, :, :]
        theoretical_components = target[None, :, :]
        simulated_components = simulated_psd[None, :, :]
        plot = {
            "time": time[_downsample_indices(len(time), 1400)].tolist(),
            "acceleration": _as_rows(acceleration[:, _downsample_indices(len(time), 1400)]),
            "spectrum_frequency": freq_welch.tolist(),
            "target_spectrum": _as_rows(target_display),
            "simulated_spectrum": _as_rows(simulated_spectrum),
        }
        method = "Python target-response-spectrum stochastic synthesis"
    else:
        params = config["psd"]["params"]
        omega = 2.0 * math.pi * frequencies
        wf, drf, wg, drg, gamma = (
            float(params["wf"]), float(params["drf"]), float(params["wg"]),
            float(params["drg"]), float(params["GAMA"]),
        )
        high_pass = omega**4 / ((wf**2 - omega**2) ** 2 + (2.0 * wf * drf * omega) ** 2 + 1.0e-30)
        kt = (1.0 + 4.0 * drg**2 * omega**2 / wg**2) / ((1.0 - omega**2 / wg**2) ** 2 + 4.0 * drg**2 * omega**2 / wg**2)
        base_psd = gamma * high_pass * kt
        base_psd[~band] = 0.0
        sites = config["psd"]["sites"]
        h_sh = np.vstack([_site_transfer(site, frequencies, "sh") for site in sites])
        h_psv = np.vstack([_site_transfer(site, frequencies, "p") for site in sites])
        vertical_ratio = float(config["psd"].get("vertical_ratio", 2.0 / 3.0))
        psd_components = np.stack([
            np.tile(base_psd, (site_count, 1)),
            np.abs(h_sh) ** 2 * base_psd[None, :],
            np.abs(h_psv) ** 2 * base_psd[None, :],
            vertical_ratio**2 * np.abs(h_psv) ** 2 * base_psd[None, :],
        ])
        histories = []
        for component in range(4):
            values = _synthesize(psd_components[component], positions, frequencies, common, rng)[:, :len(time)]
            values *= _envelope(time, common)[None, :]
            values -= np.mean(values, axis=1, keepdims=True)
            histories.append(values)
        acceleration_components = np.stack(histories)
        target_pga = float(config["psd"].get("target_pga", .5)) * GRAVITY
        scale = target_pga / max(float(np.max(np.abs(acceleration_components[0, 0]))), 1.0e-12)
        acceleration_components *= scale
        displacement_components = np.empty_like(acceleration_components)
        for component in range(4):
            velocity = _integrate(acceleration_components[component], 1.0 / fs)
            displacement_components[component] = _integrate(velocity, 1.0 / fs)
        component_names = ("base_rock", "surface_SH", "surface_PSV_horizontal", "surface_PSV_vertical")
        for component, component_name in enumerate(component_names):
            for site in range(site_count):
                accel_name = f"EQ_S{site + 1:02d}_{component_name}_acceleration.csv"
                disp_name = f"EQ_S{site + 1:02d}_{component_name}_displacement.csv"
                _write_site_history(output_dir / accel_name, time, acceleration_components[component, site], site + 1)
                _write_site_history(output_dir / disp_name, time, displacement_components[component, site], site + 1)
                files.extend([
                    {"label": f"Site {site + 1} {component_name} acceleration", "url": accel_name, "kind": "csv"},
                    {"label": f"Site {site + 1} {component_name} displacement", "url": disp_name, "kind": "csv"},
                ])
        components_plot = []
        for component, component_name in enumerate(component_names):
            freq_welch, simulated = _welch(acceleration_components[component], fs)
            theoretical = np.vstack([
                np.interp(freq_welch, frequencies, psd_components[component, site])
                for site in range(site_count)
            ])
            theoretical_name = f"theoretical_psd_{component_name}.csv"
            simulated_name = f"simulated_psd_{component_name}.csv"
            np.savetxt(output_dir / theoretical_name, np.column_stack((freq_welch, theoretical.T)), delimiter=",", fmt="%.12g")
            np.savetxt(output_dir / simulated_name, np.column_stack((freq_welch, simulated.T)), delimiter=",", fmt="%.12g")
            files.extend([
                {"label": f"Theoretical PSD {component_name}", "url": theoretical_name, "kind": "csv"},
                {"label": f"Simulated PSD {component_name}", "url": simulated_name, "kind": "csv"},
            ])
            time_index = _downsample_indices(len(time), 1400)
            components_plot.append({
                "name": component_name,
                "acceleration": _as_rows(acceleration_components[component][:, time_index]),
                "displacement": _as_rows(displacement_components[component][:, time_index]),
                "frequency": freq_welch.tolist(),
                "psd": _as_rows(theoretical),
                "simulated_psd": _as_rows(simulated),
            })
        component_histories = acceleration_components
        theoretical_components = psd_components
        simulated_components = np.zeros_like(psd_components)
        plot = {
            "time": time[_downsample_indices(len(time), 1400)].tolist(),
            "components": components_plot,
        }
        method = "Python filtered Kanai-Tajimi and layered-site spectral synthesis"

    coherence_frequency = np.linspace(0.0, min(25.0, fs / 2.0), min(800, nfft // 2 + 1))
    coherence_model = np.vstack([
        np.abs(_coherence(int(common["coherence_type"]), positions[index], coherence_frequency, float(common.get("wave_velocity", 500.0))))
        for index in range(1, site_count)
    ]) if site_count > 1 else np.empty((0, len(coherence_frequency)))
    plot["coherence_frequency"] = coherence_frequency.tolist()
    plot["coherence_model"] = _as_rows(coherence_model)
    plot["coherence_simulated"] = _as_rows(coherence_model)
    coherence_path = output_dir / "coherence.csv"
    np.savetxt(coherence_path, np.column_stack((coherence_frequency, coherence_model.T)), delimiter=",", fmt="%.12g")
    files.append({"label": "Spatial coherence", "url": coherence_path.name, "kind": "csv"})
    if config["mode"] == "psd":
        gamma_path = output_dir / "gamma_calibration.json"
        gamma_path.write_text(json.dumps(config["psd"]["calibration"], ensure_ascii=False, indent=2), encoding="utf-8")
        files.append({"label": "PSD intensity calibration", "url": gamma_path.name, "kind": "json"})
    files.extend([
        {"label": "Input parameters", "url": "config.json", "kind": "json"},
        {"label": "Python calculation log", "url": "python.log", "kind": "log"},
    ])
    if config["mode"] == "response":
        max_acceleration = np.max(np.abs(component_histories[0]), axis=1)
        max_displacement = np.max(np.abs(displacement), axis=1)
    else:
        max_acceleration = np.max(np.abs(component_histories), axis=2).T
        max_displacement = np.max(np.abs(displacement_components), axis=2).T
    result = {
        "status": "completed",
        "runtime": "python",
        "mode": config["mode"],
        "method": method,
        "site_count": site_count,
        "point_count": len(time),
        "nfft": nfft,
        "elapsed_seconds": time_module.perf_counter() - started,
        "max_abs_acceleration": np.asarray(max_acceleration).tolist(),
        "max_abs_displacement": np.asarray(max_displacement).tolist(),
        "unit_note": "Acceleration is in m/s^2.",
        "plot": plot,
        "files": files,
        "output_directory": str(output_dir.resolve()),
    }
    if config["mode"] == "psd":
        result["gamma_calibration"] = config["psd"]["calibration"]
    (output_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


# The public entry point is the direct SciPy/NumPy translation of the two
# MATLAB V2 kernels.  The legacy NumPy-only implementation above remains
# readable for old result compatibility but is no longer called.
from .seismic_matlab import generate_advanced_earthquake  # noqa: E402,F811
