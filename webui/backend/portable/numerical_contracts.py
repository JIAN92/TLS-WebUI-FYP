"""Auditable numerical primitives. SI units; PSD is one-sided per Hz."""
from __future__ import annotations
import math
import numpy as np
from scipy import integrate, linalg, signal

BASELINE_MODES = {"none", "zero_final_velocity", "zero_final_velocity_and_target_displacement", "preserve_permanent_displacement"}

def integrate_motion(acceleration, dt):
    a = np.asarray(acceleration, dtype=float)
    if a.shape[-1] < 2 or not np.all(np.isfinite(a)) or not np.isfinite(dt) or dt <= 0:
        raise ValueError("Finite acceleration and positive dt with at least two samples are required")
    velocity = integrate.cumulative_trapezoid(a, dx=dt, axis=-1, initial=0)
    displacement = integrate.cumulative_trapezoid(velocity, dx=dt, axis=-1, initial=0)
    return velocity, displacement

def correct_baseline(acceleration, dt, mode="zero_final_velocity", target_displacement=0):
    if mode not in BASELINE_MODES:
        raise ValueError(f"Unsupported baseline mode: {mode}")
    raw = np.asarray(acceleration, dtype=float)
    corrected = raw.copy()
    velocity, displacement = integrate_motion(corrected, dt)
    time = np.arange(raw.shape[-1]) * dt
    if mode == "zero_final_velocity":
        corrected -= velocity[..., -1, None] / time[-1]
    elif mode in {"zero_final_velocity_and_target_displacement", "preserve_permanent_displacement"}:
        # Use the same quadrature for constraints and exported a/v/d.
        basis = np.vstack((np.ones_like(time), time / time[-1]))
        bv, bd = integrate_motion(basis, dt)
        matrix = np.vstack((bv[:, -1], bd[:, -1]))
        target = displacement[..., -1] if mode == "preserve_permanent_displacement" else float(target_displacement)
        residual = np.stack((velocity[..., -1], displacement[..., -1] - target), axis=-1)
        coefficients = np.linalg.solve(matrix, residual.reshape(-1, 2).T).T.reshape(raw.shape[:-1] + (2,))
        corrected -= np.einsum("...k,kt->...t", coefficients, basis)
    velocity, displacement = integrate_motion(corrected, dt)
    return corrected, velocity, displacement

def response_spectrum(acceleration, dt, frequencies, damping, definition="absolute_acceleration", include_free_response=True):
    """Causal FOH, initially at rest; analytic post-record free-response maximum.

    include_free_response=False is explicitly record_window_only, not a complete
    response spectrum. After the last sample the forcing is zero (no wraparound).
    """
    if definition not in {"absolute_acceleration", "pseudo_acceleration"}:
        raise ValueError(f"Unsupported spectrum definition: {definition}")
    a = np.atleast_2d(np.asarray(acceleration, dtype=float))
    frequencies = np.asarray(frequencies, dtype=float)
    if not np.all(np.isfinite(a)) or not np.all(np.isfinite(frequencies)) or np.any(frequencies < 0) or not 0 <= damping < 1 or dt <= 0:
        raise ValueError("Invalid SDOF input")
    out = np.zeros((a.shape[0], len(frequencies)))
    transitions = np.zeros((len(frequencies), 2, 2))
    previous_input = np.zeros((len(frequencies), 2))
    input_slope = np.zeros((len(frequencies), 2))
    for k, frequency in enumerate(frequencies):
        if frequency == 0:
            continue
        wn = 2 * math.pi * frequency
        augmented = np.zeros((4, 4))
        augmented[:2, :2] = [[0, 1], [-wn * wn, -2 * damping * wn]]
        augmented[1, 2], augmented[2, 3] = -1, 1
        e = linalg.expm(augmented * dt)
        transitions[k], previous_input[k], input_slope[k] = e[:2, :2], e[:2, 2], e[:2, 3] / dt
    state = np.zeros((a.shape[0], len(frequencies), 2))
    wn = 2 * math.pi * frequencies
    for j in range(1, a.shape[-1]):
        state = np.einsum("kij,skj->ski", transitions, state) + a[:,j-1,None,None]*previous_input + (a[:,j]-a[:,j-1])[:,None,None]*input_slope
        value = wn**2*state[:,:,0] if definition == "pseudo_acceleration" else -2*damping*wn*state[:,:,1]-wn**2*state[:,:,0]
        out = np.maximum(out, np.abs(value))
    if include_free_response:
        active=wn>0
        omega=wn[active];alpha=damping*omega;wd=omega*np.sqrt(1-damping*damping)
        q,v=state[:,active,0],state[:,active,1]
        if definition=="pseudo_acceleration":
            c=omega**2*q;derivative=omega**2*v
        else:
            c=-omega**2*q-2*alpha*v
            derivative=2*alpha*omega**2*q+(4*alpha**2-omega**2)*v
        d=(derivative+alpha*c)/wd
        # The first stationary point in [0, pi/wd] bounds all later ones;
        # successive extrema attenuate by exp(-alpha*pi/wd), including zeta=0.
        theta=np.mod(np.arctan2(-derivative,-alpha*d-wd*c),np.pi)
        peak=np.abs(np.exp(-alpha*theta/wd)*(c*np.cos(theta)+d*np.sin(theta)))
        out[:,active]=np.maximum(out[:,active],np.maximum(np.abs(c),peak))
    return out

def hermitian_factor(matrix, diagnostics=None):
    """PSD square root preserving exact low rank; never inject independent jitter."""
    matrix = np.asarray(matrix, dtype=complex)
    if not np.all(np.isfinite(matrix)):
        raise ValueError("Nonfinite cross-spectral matrix")
    matrix = (matrix + matrix.conj().T) / 2
    values, vectors = np.linalg.eigh(matrix)
    scale = max(float(np.max(np.abs(values))), 1e-30)
    if values.min() < -1e-9 * scale:
        raise ValueError(f"Cross-spectral matrix is not positive semidefinite: min eigenvalue={values.min():g}")
    if diagnostics is not None:
        diagnostics.update(min_eigenvalue=float(values.min()), clipped_negative_eigenvalue_sum=float(-np.minimum(values, 0).sum()), rank=int(np.sum(values > 1e-12 * scale)))
    return vectors * np.sqrt(np.maximum(values, 0))[None, :]

def synthesize_factors(factors, phases, df, nfft, envelope, nt, band=None):
    """Random-phase synthesis, factor factor* = S_f; Parseval-normalized irfft."""
    factors, phases = np.asarray(factors), np.asarray(phases)
    bins = nfft // 2 + 1
    if factors.shape[-1] != bins or df <= 0 or nt > nfft:
        raise ValueError("Invalid FFT grid")
    positive = np.zeros((factors.shape[0], bins), complex)
    low, high = (1, bins) if band is None else band
    for k in range(max(low, 1), min(high, bins)):
        coefficients = factors[:, :, k] @ np.exp(2j * math.pi * phases[:, k])
        if nfft % 2 == 0 and k == nfft // 2:
            # A real coefficient has one, not two, Fourier partners.
            coefficients = np.sqrt(2) * coefficients.real
            positive[:, k] = nfft * math.sqrt(df) * coefficients
        else:
            positive[:, k] = nfft * math.sqrt(df / 2) * coefficients
    return np.fft.irfft(positive, n=nfft, axis=-1)[:, :nt] * np.asarray(envelope)[:nt]

def clip_member(a, b, low, high, *, last=False):
    a, b = np.asarray(a, float), np.asarray(b, float)
    length = float(np.linalg.norm(b-a))
    dz = b[2] - a[2]
    if length <= 0:
        raise ValueError("Zero-length member")
    if abs(dz) < 1e-14:
        if not (low <= a[2] < high or (last and a[2] == high)):
            return None
        xa, xb = 0., 1.
    else:
        xa, xb = sorted(((low-a[2])/dz, (high-a[2])/dz))
        xa, xb = max(0., xa), min(1., xb)
        if xb-xa <= 1e-14:
            return None
    centroid = a + (xa+xb)/2 * (b-a)
    return {"xi_a": xa, "xi_b": xb, "fragment_length": (xb-xa)*length, "fragment_centroid": centroid.tolist(), "node_weights": [1-(xa+xb)/2, (xa+xb)/2]}

def aerodynamic_force(velocity, geometry, model, parameters):
    velocity = np.asarray(velocity, float)
    rho, cd, area = (float(parameters.get("rho", 1.225)), float(parameters["Cd"]), float(geometry["area"]))
    if not np.all(np.isfinite(velocity)) or not all(np.isfinite(x) and x >= 0 for x in (rho, cd, area)):
        raise ValueError("Invalid aerodynamic input")
    if model in {"cable_normal_drag", "tower_member_drag"}:
        tau = np.asarray(geometry["tangent"], float)
        norm = np.linalg.norm(tau)
        if not np.isfinite(norm) or norm <= 0:
            raise ValueError("A nonzero member tangent is required")
        tau /= norm
        velocity = velocity - np.sum(velocity*tau, axis=-1)[..., None]*tau
    elif model != "tower_code_equivalent":
        raise ValueError(f"Unsupported aerodynamic model: {model}")
    return .5*rho*cd*area*np.linalg.norm(velocity, axis=-1)[..., None]*velocity

def decimate_force(force, factor):
    if int(factor) != factor or factor < 2:
        raise ValueError("Internal oversample_factor must be an integer >= 2")
    return signal.resample_poly(force, 1, int(factor), axis=0, window=("kaiser", 8.6), padtype="line")

def overlap_variance_correction(weight_sum, weighted_variance, squared_weight_variance):
    weight_sum, target, raw = np.broadcast_arrays(weight_sum, weighted_variance, squared_weight_variance)
    if np.any(weight_sum <= 0) or np.any(target < 0) or np.any(raw < 0):
        raise ValueError("Invalid window weights or variance")
    target = target / weight_sum
    raw = raw / weight_sum**2
    return np.sqrt(np.divide(target, raw, out=np.ones_like(target), where=raw > 1e-24))
