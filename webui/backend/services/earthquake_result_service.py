"""Recover earthquake diagnostics from the exact saved loading histories."""
from __future__ import annotations

import csv
import hashlib
import json
import time
from pathlib import Path

import numpy as np

from ..portable import seismic_matlab as kernel

DIAGNOSTICS_VERSION = 6


def history_signature(directory: Path, config: dict) -> str:
    from ..main import APP_BUILD_ID
    digest = hashlib.sha256(json.dumps({"version": DIAGNOSTICS_VERSION, "build_id":APP_BUILD_ID, "config": config}, sort_keys=True).encode())
    for path in sorted(directory.glob("*acceleration*.csv")):
        digest.update(path.name.encode())
        with path.open("rb") as stream:
            for chunk in iter(lambda:stream.read(1024*1024),b""):
                digest.update(chunk)
    return digest.hexdigest()


def saved_history_result(directory: Path, config: dict) -> dict:
    """Calculate spectra/coherency only; never synthesize or modify a history."""
    started = time.perf_counter()
    mode = str(config.get("mode") or "response")
    paths = sorted(directory.glob("EQ_S*_%s_acceleration.csv" % ("psd" if mode == "psd" else "response")))
    if not paths and mode == "psd":
        # Older PSD jobs used the response filename for the consolidated axes.
        paths = sorted(directory.glob("EQ_S*_response_acceleration.csv"))
        if not paths:
            # Physical channels are not independent supports.
            raise FileNotFoundError("PSD axis bundles are missing; regenerate ground motions")
    if not paths:
        paths = sorted(directory.glob("*acceleration*.csv"))
    if not paths:
        raise FileNotFoundError("No saved acceleration histories in this project")
    sites, time_axis = [], None
    for path in paths:
        with path.open(encoding="utf-8-sig", newline="") as stream:
            header = next(csv.reader(stream))
        data = np.atleast_2d(np.loadtxt(path, delimiter=",", skiprows=1))
        if data.shape[0] < 2 or data.shape[1] < 2 or not np.isfinite(data).all():
            raise ValueError("Invalid acceleration history: " + path.name)
        if time_axis is None:
            time_axis = data[:, 0]
        elif len(time_axis) != len(data) or not np.allclose(time_axis, data[:, 0], rtol=0, atol=1e-8):
            raise ValueError("Saved support histories have inconsistent time axes")
        axes = [value.upper() if value.upper() in ("X", "Y", "Z") else "X" for value in header[1:]]
        sites.append((axes, data[:, 1:].T))
    steps = np.diff(time_axis)
    dt = float(np.mean(steps))
    if dt <= 0 or not np.allclose(steps, dt, rtol=1e-5, atol=1e-9):
        raise ValueError("Saved acceleration histories require uniform sampling")
    fs, count = 1.0 / dt, len(time_axis)
    nfft = kernel._next_power_of_two(count)
    frequency = np.fft.rfftfreq(nfft, dt)
    mode = str(config.get("mode") or "response")
    common = config.get("common") or {}
    response = config.get("response") or {}
    site_count = len(sites)
    axes = [axis for axis in ("X", "Y", "Z") if all(axis in item[0] for item in sites)]
    if not axes:
        raise ValueError("Saved support histories have inconsistent component columns")
    f_index = kernel._display_indices(frequency, min(25.0, fs / 2), 800)
    t_index = kernel._display_indices(time_axis, None, 3001)
    decay_distance = phase_distance = None
    if mode != "imported" and site_count > 1:
        geometry = dict(common)
        geometry.setdefault("distances", [0.0] * (site_count - 1))
        decay_distance, phase_distance, _ = kernel._geometry_matrices(geometry)
        if len(decay_distance) != site_count:
            raise ValueError("Earthquake geometry does not match the saved support histories")
    components = []
    for axis in axes:
        acceleration = np.vstack([values[names.index(axis)] for names, values in sites])
        psd_frequency, density = kernel._welch_rad(acceleration, fs, nfft)
        amplitude = np.abs(np.fft.rfft(acceleration, n=nfft, axis=1)) / count
        amplitude[:, 1:-1] *= 2
        component = {
            "name": axis, "acceleration": acceleration[:, t_index].tolist(),
            "frequency": psd_frequency[f_index].tolist(),
            "simulated_psd": density[:, f_index].tolist(),
            "fourier_amplitude": amplitude[:, f_index].tolist(),
            "psd": [], "target_spectrum": [],
        }
        if mode == "response":
            kind, spectra, ratio = kernel.response_axis_definition(config, axis)
            if len(spectra) != site_count:
                raise ValueError("Target response spectra do not match the saved support histories")
            dampings = [float(item.get("damping", response.get("damping", 0.05))) for item in spectra]
            simulated = kernel.response_spectra_by_site(acceleration, fs, dampings, nfft,response.get("spectrum_definition","absolute_acceleration"))
            target = np.vstack([kernel._response_spectrum_values(kind, item, frequency) for item in spectra]) * ratio
            component.update(spectrum_kind="response", target_spectrum=target[:, f_index].tolist(), simulated_spectrum=simulated[:, f_index].tolist())
        elif mode == "psd":
            psd_config = config.get("psd") or {}
            profiles = psd_config.get("sites") or []
            if psd_config.get("params") and len(profiles) == site_count:
                base = kernel._base_rock_psd(psd_config["params"], frequency)
                rows = []
                for profile in profiles:
                    if axis == "Y":
                        transfer = kernel._transfer_sh(profile, frequency, float(psd_config.get("incident_angle", 60)))
                    else:
                        horizontal, vertical = kernel._transfer_psv(profile, frequency, float(psd_config.get("incident_angle", 60)), float(psd_config.get("vertical_ratio", 2 / 3)))
                        transfer = float(psd_config.get("vertical_ratio", 2 / 3)) * vertical if axis == "Z" else horizontal
                    ratio = 1.0 if common.get("psd_component_scaling") == "physical" else float((common.get("component_ratios") or {}).get(axis.lower(), 1))
                    rows.append(base * np.abs(transfer) ** 2 * ratio ** 2)
                component["psd"] = np.asarray(rows)[:, f_index].tolist()
            component["spectrum_kind"] = "psd"
        else:
            damping = float((config.get("record_import") or {}).get("damping", 0.05))
            if not np.isfinite(damping) or not 0 < damping < 1:
                raise ValueError("Response-spectrum damping ratio must be between 0 and 1")
            simulated = kernel._response_spectrum_exact(acceleration, fs, damping, nfft)
            component.update(spectrum_kind="response", simulated_spectrum=simulated[:, f_index].tolist())
        coh_frequency, realized, estimator = kernel._simulated_coherence(acceleration, fs, nfft)
        coh_index = kernel._display_indices(coh_frequency, min(25.0, fs / 2), 800)
        model = []
        if decay_distance is not None:
            model = [np.abs(kernel._coherency(int(common.get("coherence_type", 1)), decay_distance[0, site], coh_frequency, float(common.get("wave_velocity", 500)), phase_distance[0, site])).tolist() for site in range(1, site_count)]
        component.update(
            coherence_frequency=coh_frequency[coh_index].tolist(),
            coherence_simulated=realized[:, coh_index].tolist() if site_count > 1 else [],
            coherence_model=np.asarray(model)[:, coh_index].tolist() if model else [],
        )
        components.append(component)
    plot = {"time": time_axis[t_index].tolist(), "components": components}
    first = components[0]
    plot.update({key: first[key] for key in ("acceleration", "target_spectrum", "coherence_frequency", "coherence_model", "coherence_simulated")})
    if mode in ("response", "imported"):
        plot.update(spectrum_frequency=first["frequency"], simulated_spectrum=first["simulated_spectrum"])
    return {
        "status": "completed", "mode": mode, "method": "Saved-history diagnostics",
        "diagnostics_source": "saved_acceleration_histories", "site_count": site_count,
        "point_count": count, "nfft": nfft, "elapsed_seconds": time.perf_counter() - started,
        "history_signature": history_signature(directory, config),
        "diagnostics_version": DIAGNOSTICS_VERSION,
        "spectrum_window_definition": "record_plus_analytic_free_response",
        "response_damping": float((config.get("record_import") or {}).get("damping", 0.05)) if mode == "imported" else float(response.get("damping", 0.05)),
        "max_abs_acceleration": [float(np.max(np.abs(values))) for _, values in sites],
        "component_peaks": [{"name": axis,
                             "pga_m_s2": [float(np.max(np.abs(values[names.index(axis)]))) for names, values in sites],
                             "pga_g": [float(np.max(np.abs(values[names.index(axis)]))) / kernel.GRAVITY for names, values in sites]}
                            for axis in axes],
        "verification": {"coherence_estimator": estimator}, "plot": plot,
        "files": [{"url": path.name, "label": path.name, "kind": "csv"} for path in paths],
    }


def load_saved_history_result(directory: Path, config: dict) -> dict:
    snapshot = directory / "project_result.json"
    if snapshot.is_file():
        result = json.loads(snapshot.read_text(encoding="utf-8"))
        if result.get("history_signature") == history_signature(directory, config):
            return result
    return saved_history_result(directory, config)


def persist_saved_history_result(directory: Path, config: dict) -> dict:
    result = saved_history_result(directory, config)
    for component in result["plot"]["components"]:
        name = component["name"]
        header = ["frequency_Hz"]
        columns = [np.asarray(component["frequency"])]
        for key in ("fourier_amplitude", "simulated_psd", "target_spectrum", "simulated_spectrum", "psd"):
            for index, row in enumerate(component.get(key) or []):
                header.append("site_%s_%s" % (index + 1, key))
                columns.append(np.asarray(row))
        kernel._write_table(directory / ("diagnostics_%s_spectra.csv" % name), header, columns)
        if component["coherence_simulated"]:
            header = ["frequency_Hz"]
            columns = [np.asarray(component["coherence_frequency"])]
            for key in ("coherence_model", "coherence_simulated"):
                for index, row in enumerate(component[key]):
                    header.append("pair_1_%s_%s" % (index + 2, key))
                    columns.append(np.asarray(row))
            kernel._write_table(directory / ("diagnostics_%s_coherence.csv" % name), header, columns)
    (directory / "project_result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result
