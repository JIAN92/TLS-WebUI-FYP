"""Regenerate analysis keywords from immutable force records, never recalculate wind."""
from pathlib import Path
import json,math
from ..utils.long_paths import io_path
import numpy as np
from abaqus_workflow.multitower_case import MultiTowerConfig
from ..portable.wind import read_force_points
from ..portable.inp_writer import write_inp

def write_saved_wind_analysis(manifest, payload, target):
    case = Path(str(manifest.get("case_json") or ""))
    from .artifact_registry import resolve_legacy
    manifest=resolve_legacy(manifest)
    record=Path(str(manifest.get("last_wind_force_record") or ""))
    records=[record] if io_path(record).is_file() else []
    points_file = Path(str(manifest.get("last_wind_force_points") or ""))
    if not io_path(case).is_file() or not io_path(points_file).is_file() or len(records) != 1:
        raise ValueError("Rebuild model/load: exactly one traceable force record and conservative load-point file are required")
    points = read_force_points(points_file)
    data = np.loadtxt(io_path(records[0]), delimiter=",", skiprows=1, ndmin=2)
    if data.shape[1] != 1 + 3*len(points) or len(data)<2 or not np.all(np.isfinite(data)):
        raise ValueError("Wind force record does not match load-point mapping")
    time = data[:,0]
    dt = float(time[1]-time[0])
    if abs(time[0])>1e-12 or dt<=0 or not np.allclose(np.diff(time),dt,rtol=1e-7,atol=1e-10):
        raise ValueError("Wind record must start at zero on a uniform time grid")
    duration = float(payload.get("duration",time[-1]))
    if not np.isclose(duration,time[-1],rtol=0,atol=1e-8):
        raise ValueError("Analysis duration must equal the saved wind-record duration; regenerate the load for a different duration")
    analysis = dict(payload)
    requests = payload.get("output_requests") or {}
    analysis.setdefault("output_interval_field",requests.get("field_frequency",1))
    analysis.setdefault("output_interval_history",requests.get("history_frequency",1))
    analysis.setdefault('wind_initialization','auto_equilibrium')
    forces=data[:,1:].reshape(len(time),len(points),3)
    context_path=record.parent/'wind_force_context.json'
    if io_path(context_path).is_file():
        context=json.loads(io_path(context_path).read_text(encoding='utf-8'))
        initial=context['initial_point_forces']
        equilibrium={'scope':context['initialization_scope'],'window_s':context['initial_window_s']}
    else:
        from .project_service import project_load_input
        # Legacy joint results must use their own saved wind configuration.
        # The current editable form may now describe a different wind case.
        resolved=record.parent/'resolved_wind_parameters.json'
        saved_config=record.parent.parent/'input/load_config.json'
        if io_path(resolved).is_file():detail=json.loads(io_path(resolved).read_text(encoding='utf-8'))
        elif io_path(saved_config).is_file():detail=json.loads(io_path(saved_config).read_text(encoding='utf-8')).get('wind_detail',{})
        else:detail=project_load_input(manifest['project_id']).get('wind_detail',{})
        from ..portable.wind_stages import nonstationary
        end=float(time[-1]);scope='stationary_record_mean'
        if nonstationary(detail):
            window=float(detail.get('holland_window_sec',600));ramp=min(float(detail.get('holland_ramp_sec',60)),window*.5)
            end=min(end,max(dt,window-ramp));scope='initial_local_window_mean_legacy'
        indices=np.flatnonzero(time<=end+1e-9)
        integrate=np.trapezoid if hasattr(np,'trapezoid') else np.trapz
        initial=integrate(forces[indices],time[indices],axis=0)/(time[indices[-1]]-time[0])
        equilibrium={'scope':scope,'window_s':[0,float(time[indices[-1]])]}
    damping=dict(payload.get('damping') or {})
    if any(k in damping and damping[k] not in ('',None) for k in ('xi_global','xi_tower','xi_line')):
        f1=float(damping.get('f1',.2));f2=float(damping.get('f2',2.))
        if not all(math.isfinite(f) and f>0 for f in (f1,f2)) or f1==f2:raise ValueError('Two distinct positive damping reference frequencies are required')
        for role,key,default in [('','xi_global',.02),('_tower','xi_tower',.02),('_line','xi_line',.01)]:
            value=damping.get(key,default);xi=default if value in ('',None) else float(value)
            if not math.isfinite(xi) or xi<0:raise ValueError('Damping ratios must be nonnegative and finite')
            w1,w2=2*math.pi*f1,2*math.pi*f2
            damping['rayleigh_alpha'+role]=2*xi*w1*w2/(w1+w2)
            damping['rayleigh_beta'+role]=2*xi/(w1+w2)
    metadata = write_inp(MultiTowerConfig.from_json(str(case)),Path(target),
        wind={"points":points,"time":time,"forces":forces,"initial_forces":initial,"initial_equilibrium":equilibrium,
              "duration":duration,"dt":dt,"analysis":analysis},
        damping=damping,material_nonlinearity=payload.get("material_nonlinearity") or {})
    return metadata
