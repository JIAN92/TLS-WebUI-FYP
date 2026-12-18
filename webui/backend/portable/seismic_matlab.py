from __future__ import annotations

import json
import math
import shutil
import time
from copy import deepcopy
from pathlib import Path

import numpy as np
from scipy import integrate, signal
from . import numerical_contracts as numerical


GRAVITY = 9.81


def _next_power_of_two(value: int) -> int:
    value = max(int(value), 1)
    return 1 << (value - 1).bit_length()


def _stable_cholesky(matrix: np.ndarray) -> np.ndarray:
    return numerical.hermitian_factor(matrix)


def _coherency(
    kind: int,
    distance: float | np.ndarray,
    frequency: np.ndarray,
    wave_velocity: float = 500.0,
    phase_distance: float | np.ndarray | None = None,
) -> np.ndarray:
    """Direct translation of gama in Simu0_V2.m and Simu_RS_V2.m."""
    frequency = np.asarray(frequency, dtype=float)
    distance = np.abs(np.asarray(distance, dtype=float))
    phase_distance = distance if phase_distance is None else np.asarray(phase_distance, dtype=float)
    omega = 2.0 * math.pi * frequency
    phase = np.exp(1j * omega * phase_distance[..., None] / max(float(wave_velocity), 1.0e-12))
    if kind == 4:
        return phase
    if kind == 5:
        return np.ones(np.broadcast_shapes(distance.shape + (1,), frequency.shape), dtype=complex)
    parameters = {
        1: (3.583e-3, -1.811e-5, 1.177e-4, 1.109e-4),
        2: (1.194e-2, -1.811e-5, 1.177e-4, 3.697e-4),
        3: (3.583e-2, -1.811e-5, 1.177e-4, 1.109e-3),
    }
    if kind not in parameters:
        raise ValueError("coherence_type must be in the range 1 to 5")
    a, b, cc, beta = parameters[kind]
    alpha = np.full_like(frequency, 0.1 * a + 10.0 * b + cc)
    active = (omega >= 0.314) & (omega <= 62.83)
    alpha[active] = 2.0 * math.pi * a / omega[active] + b * omega[active] / (2.0 * math.pi) + cc
    loss = np.exp(-beta * distance[..., None]) * np.exp(
        -alpha * np.sqrt(distance[..., None]) * frequency**2
    )
    return loss * phase


def _envelope(fs: int, nfft: int, duration: float, t1: float, t2: float, decay: float) -> np.ndarray:
    axis = np.arange(nfft, dtype=float) / fs
    values = np.zeros(nfft, dtype=float)
    rise = axis <= t1
    steady = (axis > t1) & (axis <= t2)
    tail = (axis > t2) & (axis <= duration)
    values[rise] = (axis[rise] / t1) ** 2
    values[steady] = 1.0
    values[tail] = np.exp(-decay * (axis[tail] - t2))
    return values


def _bandpass_coefficients(fs: int, fl: float, fu: float) -> tuple[np.ndarray, np.ndarray]:
    order, cutoff = signal.buttord(
        [fl / (fs / 2.0), fu / (fs / 2.0)],
        [0.5 * fl / (fs / 2.0), 1.5 * fu / (fs / 2.0)],
        2.0,
        8.0,
    )
    return signal.butter(order, cutoff, btype="bandpass")


def _filter_and_integrate(values: np.ndarray, fs: int, fl: float, fu: float, *, baseline_mode="zero_final_velocity", target_displacement=0) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Port of integral/integral1: causal Butterworth filter and trapezoidal integration."""
    b, a = _bandpass_coefficients(fs, fl, fu)
    acceleration = signal.lfilter(b, a, values, axis=-1)
    dt = 1.0 / fs
    acceleration, velocity, displacement = numerical.correct_baseline(acceleration, dt, baseline_mode, target_displacement)
    return displacement, acceleration, velocity


def ec8_shape(item: dict) -> tuple[float, float, float, float]:
    table = {
        1: {1: (1.0, .15, .4, 2.0), 2: (1.0, .05, .25, 1.2)},
        2: {1: (1.2, .15, .5, 2.0), 2: (1.35, .05, .25, 1.2)},
        3: {1: (1.15, .2, .6, 2.0), 2: (1.5, .1, .25, 1.2)},
        4: {1: (1.35, .2, .8, 2.0), 2: (1.8, .1, .3, 1.2)},
        5: {1: (1.4, .15, .5, 2.0), 2: (1.6, .05, .25, 1.2)},
    }
    if item.get("direction") == "vertical":
        return 1.0, float(item.get("TB", .05)), float(item.get("TC", .15)), float(item.get("TD", 1.0))
    defaults = table[int(item["soil_type"])][int(item["earthquake_type"])]
    if item.get("shape_override"):
        return tuple(float(item.get(key, default)) for key, default in zip(("S", "TB", "TC", "TD"), defaults))
    return defaults


def response_axis_definition(config: dict, axis: str) -> tuple[int, list[dict], float]:
    """Resolve the actual target before fitting; legacy histories stay readable."""
    response = config["response"]
    kind, items = int(response["spectrum_type"]), deepcopy(response["spectra"])
    if axis == "Z" and response.get("vertical_mode") == "ec8":
        for item in items:
            item.update(direction="vertical", ag=float(item["ag"]) * float(response["vertical_ag_ratio"]),
                        TB=response["vertical_TB"], TC=response["vertical_TC"], TD=response["vertical_TD"])
    elif axis == "Z" and response.get("vertical_mode") == "custom":
        kind, items = int(response["vertical_spectrum_type"]), deepcopy(response["vertical_spectra"])
    common = config.get("common") or {}
    applies = int(response.get("schema_version", 1)) >= 2 or int(common.get("component_mode", 1)) > 1
    scale = float((common.get("component_ratios") or {}).get(axis.lower(), 1.0)) if applies else 1.0
    return kind, items, scale


def _response_spectrum_values(kind: int, item: dict, frequencies: np.ndarray) -> np.ndarray:
    frequencies = np.asarray(frequencies, dtype=float)
    period = np.divide(1.0, frequencies, out=np.full_like(frequencies, np.inf), where=frequencies != 0.0)
    values = np.zeros_like(frequencies)
    if kind == 1:
        damping = float(item["damping"])
        cd = max(1.0 + (0.05 - damping) / (0.08 + 1.6 * damping), 0.55)
        maximum = 2.5 * float(item["Ci"]) * float(item["Cs"]) * cd * float(item["PGA"])
        first = period <= 0.1
        second = (period > 0.1) & (period <= float(item["Tg"]))
        third = period > float(item["Tg"])
        values[first] = maximum * (0.6 * period[first] / 0.1 + 0.4)
        values[second] = maximum
        values[third & np.isfinite(period)] = maximum * float(item["Tg"]) / period[third & np.isfinite(period)]
        values *= GRAVITY
    elif kind == 2:
        damping = float(item["damping"])
        gamma = 0.9 + (0.05 - damping) / (0.3 + 6.0 * damping)
        eta1 = max(0.02 + (0.05 - damping) / (4.0 + 32.0 * damping), 0.0)
        eta2 = max(1.0 + (0.05 - damping) / (0.08 + 1.6 * damping), 0.55)
        alpha, tg = float(item["alpha_max"]), float(item["Tg"])
        first = period <= 0.1
        second = (period > 0.1) & (period <= tg)
        third = (period > tg) & (period <= 5.0 * tg)
        fourth = (period > 5.0 * tg) & np.isfinite(period)
        values[first] = 0.45 * alpha + (eta2 * alpha - 0.45 * alpha) * period[first] / 0.1
        values[second] = eta2 * alpha
        values[third] = eta2 * alpha * (tg / period[third]) ** gamma
        values[fourth] = alpha * (eta2 * 0.2**gamma - eta1 * (period[fourth] - 5.0 * tg))
        values = np.maximum(values, 0.0) * GRAVITY
    elif kind == 3:
        site_factor, tb, tc, td = ec8_shape(item)
        amplification = 3.0 if item.get("direction") == "vertical" else 2.5
        eta = max(math.sqrt(0.10 / (0.05 + float(item["damping"]))), 0.55)
        ag = float(item["ag"])
        first = period <= tb
        second = (period > tb) & (period <= tc)
        third = (period > tc) & (period <= td)
        fourth = (period > td) & np.isfinite(period)
        values[first] = ag * site_factor * (1.0 + period[first] / tb * (amplification * eta - 1.0))
        values[second] = ag * site_factor * amplification * eta
        values[third] = ag * site_factor * amplification * eta * tc / period[third]
        values[fourth] = ag * site_factor * amplification * eta * tc * td / period[fourth] ** 2
        values *= GRAVITY
    elif kind == 4:
        pga, rs_type = float(item["PGA"]), int(item["rs_type"])
        f = frequencies
        if rs_type == 1:
            values = np.select(
                [f < 1/3, f < 2/3, f < 10/3, f < 10],
                [3.15*f**2, 1.05*f, 1.6*(0.5*f)**0.75, np.full_like(f, 2.35)],
                default=1.0 + 1.35 / np.maximum(0.1*f, 1.0e-30),
            ) * pga * GRAVITY
        elif rs_type == 2:
            values = np.select(
                [f < 1/3, f < 2/3, f < 10/3, f < 10],
                [3.96*f**2, 1.32*f, 2.0*(0.5*f)**0.75, np.full_like(f, 2.93)],
                default=1.33 + 1.60 / np.maximum(0.1*f, 1.0e-30),
            ) * pga * GRAVITY
        else:
            values = np.select(
                [f < 1/3, f < 2/3, f < 1/.56, f < 10],
                [6.42*f**2, 2.14*f, 2.4*(.75*f)**.75, np.full_like(f, 3.0)],
                default=1.12 + 1.88 / np.maximum(.1*f, 1.0e-30),
            ) * pga * GRAVITY
    else:
        raise ValueError("spectrum_type must be in the range 1 to 4")
    values[frequencies == 0.0] = 0.0
    return values * float(item.get("_target_scale", 1.0))


def _response_psd(target: np.ndarray, frequencies: np.ndarray, damping: float, probability: float, duration: float) -> np.ndarray:
    omega = 2.0 * math.pi * frequencies
    argument = np.zeros_like(omega)
    np.divide(-math.pi * math.log(probability), omega * duration, out=argument, where=omega > 0.0)
    valid = (argument > 0.0) & (argument < 1.0)
    output = np.zeros_like(target)
    denominator = np.log(argument, out=np.zeros_like(argument), where=valid)
    output[:, valid] = -damping * target[:, valid] ** 2 / (math.pi * omega[valid] * denominator[valid])
    output[:, 0] = 0.0
    return 2.0 * math.pi * np.maximum(output.real, 0.0)


def _response_spectrum_exact(acceleration: np.ndarray, fs: int, damping: float, nfft: int, definition="absolute_acceleration") -> np.ndarray:
    frequencies = np.arange(nfft // 2 + 1, dtype=float) * fs / nfft
    return numerical.response_spectrum(acceleration, 1.0 / fs, frequencies, damping, definition)


def response_spectra_by_site(acceleration: np.ndarray, fs: int, dampings: list[float], nfft: int, definition="absolute_acceleration") -> np.ndarray:
    if len(set(dampings)) == 1:
        return _response_spectrum_exact(acceleration, fs, dampings[0], nfft, definition)
    return np.vstack([_response_spectrum_exact(acceleration[index:index + 1], fs, damping, nfft, definition)[0]
                      for index, damping in enumerate(dampings)])


def _geometry_matrices(common: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    coordinates = common.get("site_coordinates") or []
    if coordinates:
        points = np.asarray([
            [float(item.get("x", 0.0)), float(item.get("y", 0.0))]
            if isinstance(item, dict) else [float(item[0]), float(item[1])]
            for item in coordinates
        ], dtype=float)
    else:
        positions = np.concatenate(([0.0], np.cumsum(np.asarray(common["distances"], dtype=float))))
        points = np.column_stack((positions, np.zeros_like(positions)))
    delta = points[None, :, :] - points[:, None, :]
    decay_distance = np.linalg.norm(delta, axis=2)
    azimuth = math.radians(float(common.get("propagation_azimuth_deg", 0.0)))
    projection = points[:, 0] * math.cos(azimuth) + points[:, 1] * math.sin(azimuth)
    phase_distance = projection[None, :] - projection[:, None]
    return decay_distance, phase_distance, points


def _gamma_cube(
    kind: int,
    distances: np.ndarray,
    phase_distances: np.ndarray,
    frequencies: np.ndarray | float | None = None,
    wave_velocity: float | None = None,
) -> np.ndarray:
    if wave_velocity is None:
        # Backward-compatible four-argument form:
        # _gamma_cube(kind, distance_matrix, frequencies, wave_velocity)
        wave_velocity = float(frequencies)
        frequencies = np.asarray(phase_distances, dtype=float)
        phase_distances = np.asarray(distances, dtype=float).copy()
        lower = np.tril_indices_from(phase_distances, -1)
        phase_distances[lower] *= -1.0
    return _coherency(kind, distances, frequencies, wave_velocity, phase_distances)


def _synthesize_from_cholesky(
    factors: np.ndarray,
    phases: np.ndarray,
    dw: float,
    nfft: int,
    envelope: np.ndarray,
    nt: int,
    *,
    amplitudes: np.ndarray | None = None,
    band: tuple[int, int] | None = None,
) -> np.ndarray:
    sites, _, bins = factors.shape
    if amplitudes is not None:
        raise ValueError("Per-Cholesky-entry amplitude correction is unsupported; reconstruct the target spectral matrix")
    return numerical.synthesize_factors(factors, phases, dw, nfft, envelope, nt, band)


def _spectral_factors(psd: np.ndarray, gamma: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    sites, bins = psd.shape
    factors = np.zeros((sites, sites, bins), dtype=complex)
    cross = np.zeros_like(factors)
    for index in range(1, bins):
        matrix = gamma[:, :, index] * np.sqrt(psd[:, index, None] * psd[None, :, index])
        matrix = 0.5 * (matrix + matrix.conjugate().T)
        cross[:, :, index] = matrix
        factors[:, :, index] = _stable_cholesky(matrix)
    return factors, cross


def _coherence_window_length(sample_count: int, coherence_type: int | None = None) -> int:
    """Return the fixed 512-point window used by the original MATLAB kernels."""
    del coherence_type
    return min(512, max(int(sample_count), 1))


def _simulated_coherence(
    acceleration: np.ndarray,
    fs: int,
    nfft: int,
    coherence_type: int | None = None,
) -> tuple[np.ndarray, np.ndarray, dict]:
    window_length = _coherence_window_length(acceleration.shape[-1], coherence_type)
    window = np.hamming(window_length)
    curves = []
    frequency = np.fft.rfftfreq(nfft, 1.0 / fs)
    for site in range(1, acceleration.shape[0]):
        actual_frequency, magnitude_squared = signal.coherence(
            acceleration[0], acceleration[site], fs=fs, window=window,
            nperseg=window_length, noverlap=window_length // 2, nfft=nfft,
            detrend=False,
        )
        curves.append(np.sqrt(np.clip(magnitude_squared, 0.0, 1.0)))
        frequency = actual_frequency
    step = max(window_length // 2, 1)
    average_count = 1 + max(acceleration.shape[-1] - window_length, 0) // step
    return frequency, np.asarray(curves), {
        "method": "MATLAB-compatible sqrt(mscohere): 512-point Hamming, 50% overlap, full-record nfft, no detrending",
        "window_points": int(window_length),
        "overlap_points": int(window_length // 2),
        "welch_average_count": int(average_count),
    }


def _welch_rad(acceleration: np.ndarray, fs: int, nfft: int) -> tuple[np.ndarray, np.ndarray]:
    acceleration = np.atleast_2d(acceleration)
    window_length = min(512, acceleration.shape[-1])
    frequency, density_hz = signal.welch(
        acceleration, fs=fs, window=np.hamming(window_length), nperseg=window_length,
        noverlap=window_length // 2, nfft=nfft, detrend=False, axis=-1,
    )
    return frequency, density_hz


def _site_arrays(site: dict) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    layers = site["layers"]
    return tuple(np.asarray([float(layer[name]) for layer in layers], dtype=float) for name in ("G", "W", "h", "nu", "damping"))


def _solve(matrix: np.ndarray, vector: np.ndarray) -> np.ndarray:
    try:
        return np.linalg.solve(matrix, vector)
    except np.linalg.LinAlgError:
        return np.linalg.pinv(matrix, rcond=1.0e-12) @ vector


def _transfer_sh(site: dict, frequency: np.ndarray, incident_angle: float) -> np.ndarray:
    g_mod, weight, thickness, _, damping = _site_arrays(site)
    layer_count = len(g_mod)
    cs = np.sqrt(g_mod * GRAVITY * 1000.0 / weight)
    mx_rock = math.cos(math.radians(incident_angle))
    phase_velocity = cs[-1] * np.sqrt(1.0 + 2j * damping[-1]) / mx_rock
    t_rock = -1j * np.sqrt(1.0 - 1.0 / complex(mx_rock) ** 2)
    mx = cs[:-1] * np.sqrt(1.0 + 2j * damping[:-1]) / phase_velocity
    t_layer = -1j * np.sqrt(1.0 - 1.0 / mx**2)
    output = np.ones(len(frequency), dtype=complex)
    for index in range(1, len(frequency)):
        omega = 2.0 * math.pi * frequency[index]
        stiffness = np.zeros((layer_count, layer_count), dtype=complex)
        for layer in range(layer_count - 1):
            argument = omega / phase_velocity * t_layer[layer] * thickness[layer]
            scale = omega / phase_velocity * t_layer[layer] * g_mod[layer] * (1.0 + 2j * damping[layer]) / np.sin(argument)
            element = np.asarray([[scale * np.cos(argument), -scale], [-scale, scale * np.cos(argument)]])
            stiffness[layer:layer + 2, layer:layer + 2] += element
        rock = 1j * omega / phase_velocity * t_rock * g_mod[-1] * (1.0 + 2j * damping[-1])
        stiffness[-1, -1] += rock
        force = np.zeros(layer_count, dtype=complex)
        force[-1] = rock
        output[index] = _solve(stiffness, force)[0]
    return output


def _transfer_psv(site: dict, frequency: np.ndarray, incident_angle: float, vertical_ratio: float) -> tuple[np.ndarray, np.ndarray]:
    g_mod, weight, thickness, poisson, damping = _site_arrays(site)
    layer_count = len(g_mod)
    cs = np.sqrt(g_mod * GRAVITY * 1000.0 / weight)
    cp = np.sqrt((2.0 - 2.0 * poisson) / (1.0 - 2.0 * poisson) * g_mod * GRAVITY * 1000.0 / weight)
    lx_rock = math.cos(math.radians(incident_angle))
    mx_rock = math.sqrt((1.0 - 2.0 * poisson[-1]) / (2.0 - 2.0 * poisson[-1])) * lx_rock
    phase_velocity = cp[-1] * np.sqrt(1.0 + 2j * damping[-1]) / lx_rock
    s_rock = -1j * np.sqrt(1.0 - 1.0 / complex(lx_rock) ** 2)
    t_rock = -1j * np.sqrt(1.0 - 1.0 / complex(mx_rock) ** 2)
    lx = cp[:-1] * np.sqrt(1.0 + 2j * damping[:-1]) / phase_velocity
    mx = cs[:-1] * np.sqrt(1.0 + 2j * damping[:-1]) / phase_velocity
    s_layer = -1j * np.sqrt(1.0 - 1.0 / lx**2)
    t_layer = -1j * np.sqrt(1.0 - 1.0 / mx**2)
    horizontal = np.ones(len(frequency), dtype=complex)
    vertical = np.ones(len(frequency), dtype=complex)
    for index in range(1, len(frequency)):
        omega = 2.0 * math.pi * frequency[index]
        stiffness = np.zeros((2 * layer_count, 2 * layer_count), dtype=complex)
        for layer in range(layer_count - 1):
            sl, tl = s_layer[layer], t_layer[layer]
            aa = omega / phase_velocity * sl * thickness[layer]
            bb = omega / phase_velocity * tl * thickness[layer]
            denominator = 2.0 * (1.0 - np.cos(aa) * np.cos(bb)) + (sl * tl + 1.0 / (sl * tl)) * np.sin(aa) * np.sin(bb)
            factor = (1.0 + tl**2) * omega / phase_velocity * g_mod[layer] * (1.0 + 2j * damping[layer]) / denominator
            k11 = factor * (np.cos(aa) * np.sin(bb) / tl + sl * np.sin(aa) * np.cos(bb))
            k12 = factor * ((3.0 - tl**2) / (1.0 + tl**2) * (1.0 - np.cos(aa) * np.cos(bb)) + (1.0 + 2.0 * sl**2 * tl**2 - tl**2) / (sl * tl * (1.0 + tl**2)) * np.sin(aa) * np.sin(bb))
            k13 = factor * (-sl * np.sin(aa) - np.sin(bb) / tl)
            k14 = factor * (np.cos(aa) - np.cos(bb))
            k22 = factor * (np.sin(aa) * np.cos(bb) / sl + tl * np.cos(aa) * np.sin(bb))
            k23 = -k14
            k24 = factor * (-np.sin(aa) / sl - tl * np.sin(bb))
            element = np.asarray([
                [k11, k12, k13, k14], [k12, k22, k23, k24],
                [k13, k23, k11, -k12], [k14, k24, -k12, k22],
            ])
            dof = slice(2 * layer, 2 * layer + 4)
            stiffness[dof, dof] += element
        common = omega / phase_velocity * g_mod[-1] * (1.0 + 2j * damping[-1])
        kr11 = common * (1j * s_rock * (1.0 + t_rock**2) / (1.0 + s_rock * t_rock))
        kr12 = common * (2.0 - (1.0 + t_rock**2) / (1.0 + s_rock * t_rock))
        kr22 = common * (1j * t_rock * (1.0 + t_rock**2) / (1.0 + s_rock * t_rock))
        rock = np.asarray([[kr11, kr12], [kr12, kr22]])
        stiffness[-2:, -2:] += rock
        force = np.zeros(2 * layer_count, dtype=complex)
        force[-2:] = [kr11 + 1j * vertical_ratio * kr12, kr12 + 1j * vertical_ratio * kr22]
        solution = _solve(stiffness, force)
        horizontal[index] = solution[0]
        vertical[index] = solution[1] / vertical_ratio
    return horizontal, vertical


def _base_rock_psd(params: dict, frequency: np.ndarray) -> np.ndarray:
    omega = 2.0 * math.pi * frequency
    wf, drf = float(params["wf"]), float(params["drf"])
    wg, drg, gamma = float(params["wg"]), float(params["drg"]), float(params["GAMA"])
    high_pass = np.divide(
        omega**4,
        (wf**2 - omega**2) ** 2 + (2.0 * wf * omega * drf) ** 2,
        out=np.zeros_like(omega), where=omega != 0.0,
    )
    ground = (1.0 + 4.0 * drg**2 * omega**2 / wg**2) / (
        (1.0 - omega**2 / wg**2) ** 2 + 4.0 * drg**2 * omega**2 / wg**2
    )
    # Literature input is one-sided per rad/s; internal and exported PSD is per Hz.
    return 2.0 * math.pi * np.maximum(high_pass * ground * gamma, 0.0)


def _write_history(path: Path, time_axis: np.ndarray, values: np.ndarray, site: int) -> None:
    np.savetxt(path, np.column_stack((time_axis, values)), delimiter=",", header=f"time_s,site_{site}", comments="", fmt="%.12g")


def _write_table(path: Path, header: list[str], columns: list[np.ndarray]) -> None:
    np.savetxt(path, np.column_stack(columns), delimiter=",", header=",".join(header), comments="", fmt="%.12g")


def _display_indices(values: np.ndarray, maximum: float | None, limit: int) -> np.ndarray:
    indices = np.arange(len(values)) if maximum is None else np.flatnonzero(values <= maximum + np.finfo(float).eps)
    if len(indices) <= limit:
        return indices
    return np.unique(np.rint(np.linspace(0, len(indices) - 1, limit)).astype(int))


def _verification(target: np.ndarray, simulated: np.ndarray, frequency: np.ndarray, fl: float, fu: float) -> list[dict]:
    active = (frequency >= fl) & (frequency <= fu)
    rows = []
    for index in range(target.shape[0]):
        threshold = 0.05 * float(np.max(target[index, active])) if np.any(active) else 0.0
        use = active & (target[index] > threshold)
        relative = np.abs(simulated[index, use] - target[index, use]) / np.maximum(target[index, use], 1.0e-12)
        rows.append({
            "site": index + 1,
            "median_relative_error": float(np.median(relative)) if len(relative) else 0.0,
            "maximum_relative_error": float(np.max(relative)) if len(relative) else 0.0,
        })
    return rows


def _run_response(config: dict, output_dir: Path) -> dict:
    common, response = config["common"], config["response"]
    fs, duration = int(common["fs"]), float(common["duration"])
    nt, nfft = int(round(fs * duration)) + 1, _next_power_of_two(int(round(fs * duration)) + 1)
    # fs*duration is validated as an integer; preserve non-integer duration cases.
    nt = int(round(fs * duration)) + 1
    frequency = np.arange(nfft // 2 + 1, dtype=float) * fs / nfft
    dw = fs / nfft
    distance, phase_distance, coordinates = _geometry_matrices(common)
    site_count = distance.shape[0]
    target = np.vstack([_response_spectrum_values(int(response["spectrum_type"]), item, frequency) for item in response["spectra"]])
    dampings = [float(item.get("damping", response["damping"])) for item in response["spectra"]]
    psd = _response_psd(target, frequency, np.asarray(dampings)[:, None], float(response["probability"]), duration)
    wave_velocity = float(common.get("wave_velocity", 500.0))
    gamma = _gamma_cube(int(common["coherence_type"]), distance, phase_distance, frequency, wave_velocity)
    rng = np.random.Generator(np.random.MT19937(int(common["seed"])))
    phases = rng.random((site_count, len(frequency)))
    envelope = _envelope(fs, nfft, duration, float(common["t1"]), float(common["t2"]), float(common["decay"]))
    low = max(int(math.floor(0.5 * float(common["fl"]) * nfft / fs + 1.0 + 0.5)) - 1, 0)
    high = min(int(math.floor(1.5 * float(common["fu"]) * nfft / fs + 1.0 + 0.5)), len(frequency))
    displacement = acceleration = None
    simulated = None
    for _ in range(int(response["iterations"])):
        factors, _ = _spectral_factors(psd, gamma)
        raw = _synthesize_from_cholesky(factors, phases, dw, nfft, envelope, nt, band=(low, high))
        displacement, acceleration, _ = _filter_and_integrate(raw, fs, float(common["fl"]), float(common["fu"]), baseline_mode=common.get("baseline_mode", "zero_final_velocity"), target_displacement=common.get("target_displacement", 0))
        simulated = response_spectra_by_site(acceleration, fs, dampings, nfft, response.get("spectrum_definition","absolute_acceleration"))
        ratio = np.ones_like(psd)
        valid = (simulated > 1.0e-12) & (target > 0.0)
        ratio[valid] = (target[valid] / simulated[valid]) ** 2
        psd[:, 1:] *= ratio[:, 1:]
    time_axis = np.arange(nt, dtype=float) / fs
    files = []
    for site in range(site_count):
        _write_history(output_dir / f"EQ_S{site + 1:02d}_response_raw_acceleration.csv", time_axis, raw[site], site + 1)
        acceleration_name = f"EQ_S{site + 1:02d}_response_acceleration.csv"
        displacement_name = f"EQ_S{site + 1:02d}_response_displacement.csv"
        _write_history(output_dir / acceleration_name, time_axis, acceleration[site], site + 1)
        _write_history(output_dir / displacement_name, time_axis, displacement[site], site + 1)
        files.extend([
            {"label": f"场点 {site + 1} 反应谱法加速度时程", "url": acceleration_name, "kind": "csv"},
            {"label": f"场点 {site + 1} 反应谱法位移时程", "url": displacement_name, "kind": "csv"},
        ])
    spectrum_name = "response_spectra.csv"
    header, columns = ["frequency_Hz"], [frequency]
    for site in range(site_count):
        header.extend([f"site_{site + 1}_target", f"site_{site + 1}_simulated"])
        columns.extend([target[site], simulated[site]])
    _write_table(output_dir / spectrum_name, header, columns)
    files.append({"label": "目标与模拟反应谱", "url": spectrum_name, "kind": "csv"})
    coherence_frequency, coherence_simulated, coherence_estimator = _simulated_coherence(
        acceleration, fs, nfft, int(common["coherence_type"])
    )
    coherence_model = np.vstack([
        np.abs(_coherency(
            int(common["coherence_type"]), distance[0, site], coherence_frequency,
            wave_velocity, phase_distance[0, site],
        ))
        for site in range(1, site_count)
    ])
    coherence_name = "coherence.csv"
    header, columns = ["frequency_Hz"], [coherence_frequency]
    for site in range(1, site_count):
        header.extend([f"site_1_{site + 1}_model", f"site_1_{site + 1}_simulated"])
        columns.extend([coherence_model[site - 1], coherence_simulated[site - 1]])
    _write_table(output_dir / coherence_name, header, columns)
    files.append({"label": "空间相干性", "url": coherence_name, "kind": "csv"})
    sample_index = _display_indices(time_axis, None, 1400)
    frequency_index = _display_indices(frequency, 25.0, 800)
    coherence_max = min(float(common["fu"]), 10.0, fs / 2.0)
    coherence_index = _display_indices(coherence_frequency, 25.0, 800)
    coherence_active = (coherence_frequency >= float(common["fl"])) & (coherence_frequency <= coherence_max)
    coherence_error = [
        float(np.sqrt(np.mean((coherence_simulated[index, coherence_active] - coherence_model[index, coherence_active]) ** 2)))
        for index in range(max(site_count - 1, 0))
    ]
    return {
        "mode": "response",
        "method": "目标反应谱迭代匹配（Simu_RS_V2.m 的 Python 对应实现）",
        "site_count": site_count,
        "point_count": nt,
        "nfft": nfft,
        "wave_velocity": wave_velocity,
        "propagation_azimuth_deg": float(common.get("propagation_azimuth_deg", 0.0)),
        "site_coordinates": coordinates.tolist(),
        "max_abs_acceleration": np.max(np.abs(acceleration), axis=1).tolist(),
        "max_abs_displacement": np.max(np.abs(displacement), axis=1).tolist(),
        "unit_note": "目标谱与生成时程统一采用 SI 加速度单位 m/s²。",
        "verification": {
            "response_spectrum": _verification(target, simulated, frequency, float(common["fl"]), float(common["fu"])),
            "coherence_rmse": coherence_error,
            "coherence_estimator": {
                **coherence_estimator,
                "comparison_band_hz": [float(common["fl"]), coherence_max],
            },
        },
        "plot": {
            "time": time_axis[sample_index].tolist(),
            "acceleration": acceleration[:, sample_index].tolist(),
            "displacement": displacement[:, sample_index].tolist(),
            "spectrum_frequency": frequency[frequency_index].tolist(),
            "target_spectrum": target[:, frequency_index].tolist(),
            "simulated_spectrum": simulated[:, frequency_index].tolist(),
            "coherence_frequency": coherence_frequency[coherence_index].tolist(),
            "coherence_model": coherence_model[:, coherence_index].tolist(),
            "coherence_simulated": coherence_simulated[:, coherence_index].tolist(),
        },
        "files": files,
    }


def _run_psd(config: dict, output_dir: Path) -> dict:
    common, psd_config = config["common"], config["psd"]
    fs, duration = int(common["fs"]), float(common["duration"])
    nt, nfft = int(round(fs * duration)) + 1, _next_power_of_two(int(round(fs * duration)) + 1)
    frequency = np.arange(nfft // 2 + 1, dtype=float) * fs / nfft
    dw = fs / nfft
    distance, phase_distance, coordinates = _geometry_matrices(common)
    site_count = distance.shape[0]
    wave_velocity = float(common.get("wave_velocity", 500.0))
    gamma = _gamma_cube(int(common["coherence_type"]), distance, phase_distance, frequency, wave_velocity)
    base = _base_rock_psd(psd_config["params"], frequency)
    incident_angle, vertical_ratio = float(psd_config["incident_angle"]), float(psd_config["vertical_ratio"])
    h_sh, h_psvh, h_psvv = [], [], []
    for site in psd_config["sites"]:
        h_sh.append(_transfer_sh(site, frequency, incident_angle))
        horizontal, vertical = _transfer_psv(site, frequency, incident_angle, vertical_ratio)
        h_psvh.append(horizontal)
        h_psvv.append(vertical)
    h_sh, h_psvh, h_psvv = np.asarray(h_sh), np.asarray(h_psvh), np.asarray(h_psvv)
    transfer = np.stack([
        np.ones((site_count, len(frequency)), dtype=complex), h_sh, h_psvh, vertical_ratio * h_psvv,
    ])
    theoretical = base[None, None, :] * np.abs(transfer) ** 2
    factors = np.zeros((4, site_count, site_count, len(frequency)), dtype=complex)
    cross = np.zeros_like(factors)
    for component in range(4):
        for index in range(1, len(frequency)):
            matrix = gamma[:, :, index] * base[index] * (
                transfer[component, :, index, None] * np.conjugate(transfer[component, None, :, index])
            )
            matrix = 0.5 * (matrix + matrix.conjugate().T)
            cross[component, :, :, index] = matrix
            factors[component, :, :, index] = _stable_cholesky(matrix)
    rng = np.random.Generator(np.random.MT19937(int(common["seed"])))
    phases = rng.random((site_count, len(frequency), 4))
    wavefield_mode = psd_config.get("wavefield_mode", "coupled_incident")
    if wavefield_mode not in {"coupled_incident", "legacy_independent_marginals"}:
        raise ValueError(f"Unsupported wavefield_mode: {wavefield_mode}")
    if wavefield_mode == "coupled_incident":
        incident_factors, _ = _spectral_factors(np.broadcast_to(base, (site_count, len(frequency))), gamma)
        # A complex transfer has no independent real Nyquist degree of freedom.
        incident_factors[:,:,-1]=0
        theoretical[:,:,-1]=0
        for component in range(4):
            factors[component] = transfer[component, :, None, :] * incident_factors
        phases[:, :, 1] = rng.random((site_count, len(frequency)))
        phases[:, :, 2] = phases[:, :, 0]
        phases[:, :, 3] = phases[:, :, 0]
    envelope = _envelope(fs, nfft, duration, float(common["t1"]), float(common["t2"]), float(common["decay"]))
    acceleration = np.empty((4, site_count, nt), dtype=float)
    displacement = np.empty_like(acceleration)
    raw_histories = np.empty_like(acceleration)
    for component in range(4):
        raw = _synthesize_from_cholesky(factors[component], phases[:, :, component], dw, nfft, envelope, nt)
        raw_histories[component] = raw
        displacement[component], acceleration[component], _ = _filter_and_integrate(
            raw, fs, float(common["fl"]), float(common["fu"]), baseline_mode=common.get("baseline_mode", "zero_final_velocity"), target_displacement=common.get("target_displacement", 0)
        )
    np.savez_compressed(output_dir / "wavefield_transfer_audit.npz", frequency_hz=frequency,
                        incident_factor=incident_factors if wavefield_mode == "coupled_incident" else np.empty(0),
                        phases=phases, transfer=transfer, wavefield_mode=wavefield_mode)
    time_axis = np.arange(nt, dtype=float) / fs
    component_names = ("base_rock", "surface_SH", "surface_PSV_horizontal", "surface_PSV_vertical")
    component_labels = ("基岩运动", "地表 SH", "地表 PSV 水平", "地表 PSV 竖向")
    files = []
    if wavefield_mode == "coupled_incident":
        for name,phase in (("base_SH",phases[:,:,1]),("base_PSV",phases[:,:,0])):
            raw=_synthesize_from_cholesky(incident_factors,phase,dw,nfft,envelope,nt)
            displacement_base,acceleration_base,_=_filter_and_integrate(raw,fs,float(common["fl"]),float(common["fu"]),baseline_mode=common.get("baseline_mode","zero_final_velocity"),target_displacement=common.get("target_displacement",0))
            for site in range(site_count):
                for quantity,values in (("raw_acceleration",raw),("acceleration",acceleration_base),("displacement",displacement_base)):
                    filename=f"EQ_S{site+1:02d}_{name}_{quantity}.csv"
                    _write_history(output_dir/filename,time_axis,values[site],site+1)
                    files.append({"label":name+" incident process "+quantity,"url":filename,"kind":"csv"})
    plot_components = []
    sample_index = _display_indices(time_axis, None, 1400)
    frequency_index = _display_indices(frequency, 25.0, 800)
    psd_verification = []
    for component, name in enumerate(component_names):
        for site in range(site_count):
            _write_history(output_dir / f"EQ_S{site + 1:02d}_{name}_raw_acceleration.csv", time_axis, raw_histories[component, site], site + 1)
            acceleration_name = f"EQ_S{site + 1:02d}_{name}_acceleration.csv"
            displacement_name = f"EQ_S{site + 1:02d}_{name}_displacement.csv"
            _write_history(output_dir / acceleration_name, time_axis, acceleration[component, site], site + 1)
            _write_history(output_dir / displacement_name, time_axis, displacement[component, site], site + 1)
            files.extend([
                {"label": f"场点 {site + 1} {component_labels[component]}加速度时程", "url": acceleration_name, "kind": "csv"},
                {"label": f"场点 {site + 1} {component_labels[component]}位移时程", "url": displacement_name, "kind": "csv"},
            ])
        _, simulated = _welch_rad(acceleration[component], fs, nfft)
        theoretical_name = f"theoretical_psd_{name}.csv"
        simulated_name = f"simulated_psd_{name}.csv"
        _write_table(output_dir / theoretical_name, ["frequency_Hz"] + [f"site_{i + 1}" for i in range(site_count)], [frequency] + [theoretical[component, i] for i in range(site_count)])
        _write_table(output_dir / simulated_name, ["frequency_Hz"] + [f"site_{i + 1}" for i in range(site_count)], [frequency] + [simulated[i] for i in range(site_count)])
        files.extend([
            {"label": f"{component_labels[component]}理论功率谱", "url": theoretical_name, "kind": "csv"},
            {"label": f"{component_labels[component]}模拟功率谱", "url": simulated_name, "kind": "csv"},
        ])
        plot_components.append({
            "name": component_labels[component],
            # Index the component first.  Combining a slice and an advanced
            # index moves the sample axis to the front in NumPy.
            "acceleration": acceleration[component][:, sample_index].tolist(),
            "displacement": displacement[component][:, sample_index].tolist(),
            "frequency": frequency[frequency_index].tolist(),
            # Select the component first so NumPy keeps the array ordered as
            # [site, frequency].  Mixing a slice and an advanced index here
            # moves the frequency axis to the front and makes the theoretical
            # curve appear to contain only ``site_count`` points in the UI.
            "psd": theoretical[component][:, frequency_index].tolist(),
            "simulated_psd": simulated[:, frequency_index].tolist(),
        })
        psd_verification.append({
            "component": name,
            "sites": _verification(theoretical[component], simulated, frequency, float(common["fl"]), float(common["fu"])),
        })
    # V3 evaluates and displays spatial coherency on the base-rock motion.
    # Surface components include site-specific transfer functions and are
    # therefore not directly comparable with the base-rock coherency model.
    coherence_frequency, coherence_simulated, coherence_estimator = _simulated_coherence(
        acceleration[0], fs, nfft, int(common["coherence_type"])
    )
    coherence_model = np.vstack([
        np.abs(_coherency(
            int(common["coherence_type"]), distance[0, site], coherence_frequency,
            wave_velocity, phase_distance[0, site],
        ))
        for site in range(1, site_count)
    ])
    coherence_name = "coherence.csv"
    header, columns = ["frequency_Hz"], [coherence_frequency]
    for site in range(1, site_count):
        header.extend([f"site_1_{site + 1}_model", f"site_1_{site + 1}_simulated_base"])
        columns.extend([coherence_model[site - 1], coherence_simulated[site - 1]])
    _write_table(output_dir / coherence_name, header, columns)
    files.append({"label": "空间相干性", "url": coherence_name, "kind": "csv"})
    calibration_path = output_dir / "gamma_calibration.json"
    calibration_path.write_text(json.dumps(psd_config["calibration"], ensure_ascii=False, indent=2), encoding="utf-8")
    files.append({"label": "谱强度自动标定", "url": calibration_path.name, "kind": "json"})
    coherence_max = min(float(common["fu"]), 10.0, fs / 2.0)
    coherence_index = _display_indices(coherence_frequency, 25.0, 800)
    coherence_active = (coherence_frequency >= float(common["fl"])) & (coherence_frequency <= coherence_max)
    coherence_rmse = [
        float(np.sqrt(np.mean((coherence_simulated[i, coherence_active] - coherence_model[i, coherence_active]) ** 2)))
        for i in range(max(site_count - 1, 0))
    ]
    return {
        "mode": "psd",
        "method": "自动标定基岩功率谱—层状场地传递（Simu0_V2.m 的 Python 对应实现）",
        "site_count": site_count,
        "point_count": nt,
        "nfft": nfft,
        "wave_velocity": wave_velocity,
        "propagation_azimuth_deg": float(common.get("propagation_azimuth_deg", 0.0)),
        "site_coordinates": coordinates.tolist(),
        "max_abs_acceleration": np.max(np.abs(acceleration), axis=2).T.tolist(),
        "max_abs_displacement": np.max(np.abs(displacement), axis=2).T.tolist(),
        "unit_note": "加速度输出采用 m/s²；理论功率谱采用每 rad/s 的谱密度。",
        "gamma_calibration": psd_config["calibration"],
        "wave_velocity_m_s": wave_velocity,
        "verification": {
            "power_spectrum": psd_verification,
            "coherence_rmse": coherence_rmse,
            "coherence_estimator": {
                **(coherence_estimator or {}),
                "comparison_band_hz": [float(common["fl"]), coherence_max],
            },
        },
        "plot": {
            "time": time_axis[sample_index].tolist(),
            "components": plot_components,
            "coherence_frequency": coherence_frequency[coherence_index].tolist(),
            "coherence_model": coherence_model[:, coherence_index].tolist(),
            "coherence_simulated": coherence_simulated[:, coherence_index].tolist(),
        },
        "files": files,
    }


def generate_advanced_earthquake(config: dict, output_dir: str | Path) -> dict:
    from input_earthquake.seismic_webui import validate_config
    config = validate_config(config)
    started = time.perf_counter()
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    component_count = int(config.get("common", {}).get("component_mode", 1))
    ratios = config.get("common", {}).get("component_ratios") or {"x": 1.0, "y": 0.85, "z": 0.65}
    axis_names = tuple(config.get("common", {}).get("component_directions") or ("X", "Y", "Z")[:component_count])
    modern = int(config.get("response", {}).get("schema_version", 1)) >= 2
    if config["mode"] == "response" and (component_count > 1 or modern or axis_names != ("X",)):
        component_results = []
        component_dirs = []
        for index in range(component_count):
            component_config = deepcopy(config)
            component_config["common"]["seed"] = int(config["common"]["seed"]) + 104729 * index
            if modern:
                kind, spectra, scale = response_axis_definition(config, axis_names[index])
                component_config["response"].update(spectrum_type=kind, spectra=spectra)
                for item in spectra:
                    item["_target_scale"] = scale
            component_dir = output_dir / ("_component_%s" % axis_names[index])
            component_dir.mkdir(parents=True, exist_ok=True)
            component_dirs.append(component_dir)
            component_results.append(_run_response(component_config, component_dir))
        result = component_results[0]
        files = []
        for site in range(result["site_count"]):
            acceleration_columns, displacement_columns, time_axis = [], [], None
            for index, component_dir in enumerate(component_dirs):
                acceleration_data = np.loadtxt(component_dir / f"EQ_S{site + 1:02d}_response_acceleration.csv", delimiter=",", skiprows=1)
                displacement_data = np.loadtxt(component_dir / f"EQ_S{site + 1:02d}_response_displacement.csv", delimiter=",", skiprows=1)
                time_axis = acceleration_data[:, 0]
                ratio = 1.0 if modern else float(ratios[axis_names[index].lower()])
                acceleration_columns.append(acceleration_data[:, 1] * ratio)
                displacement_columns.append(displacement_data[:, 1] * ratio)
            acceleration_name = f"EQ_S{site + 1:02d}_response_acceleration.csv"
            displacement_name = f"EQ_S{site + 1:02d}_response_displacement.csv"
            _write_table(output_dir / acceleration_name, ["time_s"] + list(axis_names[:component_count]), [time_axis] + acceleration_columns)
            _write_table(output_dir / displacement_name, ["time_s"] + list(axis_names[:component_count]), [time_axis] + displacement_columns)
            files.extend([
                {"label": f"Support {site + 1} multi-axis acceleration history", "url": acceleration_name, "kind": "csv"},
                {"label": f"Support {site + 1} multi-axis displacement history", "url": displacement_name, "kind": "csv"},
            ])
        for name in ("response_spectra.csv", "coherence.csv"):
            shutil.copy2(component_dirs[0] / name, output_dir / name)
        files.extend([
            {"label": "Target and simulated response spectra", "url": "response_spectra.csv", "kind": "csv"},
            {"label": "Spatial coherency", "url": "coherence.csv", "kind": "csv"},
        ])
        result["files"] = files
        result["component_mode"] = component_count
        result["component_ratios"] = ratios
        result["method"] = "Independent multi-axis response-spectrum matching"
        for index, component_dir in enumerate(component_dirs):
            for raw_path in component_dir.glob("*raw_acceleration.csv"):
                destination = output_dir / (axis_names[index] + "_" + raw_path.name)
                shutil.copy2(raw_path, destination)
                result["files"].append({"label": "Raw acceleration before filtering/baseline correction", "url": destination.name, "kind": "csv"})
            # Component audit files remain in the new run; do not discard provenance.
    else:
        result = _run_response(config, output_dir) if config["mode"] == "response" else _run_psd(config, output_dir)
        if config["mode"] == "psd":
            if config["common"].get("psd_component_scaling") == "physical":
                ratios = {"x": 1.0, "y": 1.0, "z": 1.0}
            source_components = ("surface_PSV_horizontal", "surface_SH", "surface_PSV_vertical")
            selected = min(component_count, 3)
            for site in range(result["site_count"]):
                columns, time_axis = [], None
                for index in range(selected):
                    source_index = ("X", "Y", "Z").index(axis_names[index])
                    data = np.loadtxt(output_dir / f"EQ_S{site + 1:02d}_{source_components[source_index]}_acceleration.csv", delimiter=",", skiprows=1)
                    time_axis = data[:, 0]
                    columns.append(data[:, 1] * float(ratios[axis_names[index].lower()]))
                bundle_name = f"EQ_S{site + 1:02d}_psd_acceleration.csv"
                _write_table(output_dir / bundle_name, ["time_s"] + list(axis_names[:selected]), [time_axis] + columns)
                result["files"].append({"label": f"Support {site + 1} analysis-ready multi-axis history", "url": bundle_name, "kind": "csv"})
            result["component_mode"] = component_count
            result["component_ratios"] = ratios
    quality_records = []
    for history_path in sorted(output_dir.glob("*acceleration*.csv")):
        try:
            data = np.loadtxt(history_path, delimiter=",", skiprows=1)
            data = np.atleast_2d(data)
            time_axis = data[:, 0]
            if len(time_axis) < 2:
                continue
            for column_index in range(1, data.shape[1]):
                acceleration = data[:, column_index]
                velocity, displacement = numerical.integrate_motion(acceleration, float(time_axis[1]-time_axis[0]))
                arias_increment = math.pi / (2.0 * GRAVITY) * np.concatenate(([0.0], integrate.cumulative_trapezoid(acceleration**2, time_axis)))
                total_arias = float(arias_increment[-1])
                if total_arias > 0.0:
                    normalized = arias_increment / total_arias
                    t5 = float(time_axis[min(np.searchsorted(normalized, 0.05), len(time_axis) - 1)])
                    t95 = float(time_axis[min(np.searchsorted(normalized, 0.95), len(time_axis) - 1)])
                else:
                    t5 = t95 = 0.0
                quality_records.append({
                    "file": history_path.name,
                    "column_index": column_index,
                    "pga_m_s2": float(np.max(np.abs(acceleration))),
                    "pgv_m_s": float(np.max(np.abs(velocity))),
                    "pgd_m": float(np.max(np.abs(displacement))),
                    "arias_intensity_m_s": total_arias,
                    "significant_duration_5_95_s": t95 - t5,
                    "mean_acceleration_m_s2": float(np.mean(acceleration)),
                    "residual_velocity_m_s": float(velocity[-1]),
                    "residual_displacement_m": float(displacement[-1]),
                })
        except (OSError, ValueError):
            continue
    quality_path = output_dir / "quality_summary.json"
    quality_path.write_text(json.dumps({"records": quality_records,
        "spectrum_window_definition": "record_plus_analytic_free_response",
        "spectrum_definition": config.get("response", {}).get("spectrum_definition", "absolute_acceleration")},
        ensure_ascii=False, indent=2), encoding="utf-8")
    result["quality"] = quality_records
    result["files"].append({"label": "Ground-motion quality summary", "url": quality_path.name, "kind": "json"})
    result.update({
        "schema_version": 2,
        "psd_convention": "one-sided per Hz; acceleration SI units",
        "spectrum_definition": config.get("response", {}).get("spectrum_definition", "absolute_acceleration"),
        "spectrum_window_definition": "record_plus_analytic_free_response",
        "baseline_mode": config["common"].get("baseline_mode", "zero_final_velocity"),
        "wavefield_mode": config.get("psd", {}).get("wavefield_mode", "coupled_incident") if config["mode"] == "psd" else "not_applicable",
        "status": "completed",
        "runtime": "python-scipy",
        "elapsed_seconds": time.perf_counter() - started,
        "output_directory": str(output_dir.resolve()),
    })
    # All plots and intensity metrics must describe the final loading CSVs.
    from ..services.earthquake_result_service import persist_saved_history_result
    diagnostics = persist_saved_history_result(output_dir, config)
    for key in ("plot", "max_abs_acceleration", "component_peaks", "diagnostics_source", "diagnostics_version", "response_damping", "history_signature", "spectrum_window_definition"):
        result[key] = diagnostics[key]
    result["files"].extend([
        {"label": "输入参数", "url": "config.json", "kind": "json"},
        {"label": "Python 计算日志", "url": "python.log", "kind": "log"},
    ])
    (output_dir / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result
