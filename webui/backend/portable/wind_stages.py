"""Immutable velocity realizations and deterministic aerodynamic conversion."""
from pathlib import Path
import hashlib,json,shutil
import numpy as np
from ..utils.long_paths import io_path
from .force_point_io import file_sha

AERO_KEYS=frozenset(('load_formula tower_model aerodynamic_parameter_set aerodynamic_model tower_shape_coeff '
    'tower_leeward_phi tower_leeward_phi_table tower_leeward_eta_table gust_tower gust_conductor gust_ground '
    'gust_insulator tower_angle_cd tower_round_cd tower_default_cd conductor_cd small_diameter_cd ground_cd '
    'insulator_cd small_diameter_limit_m shielding_mode shielding_front_factor shielding_middle_factor '
    'shielding_rear_factor shielding_apply_to cfd_load_mode').split())
NONPHYSICAL=frozenset(('load_mode plot_enable plot_visible plot_keep_open plot_save_png seed_resolved resolved_seed '
    'legacy_tower_model_label generation_mode input_angle_value input_angle_convention duration_s dt_s sample_count '
    'fft_window_duration_s terrain_match_version wind_direction_required').split())

def nonstationary(detail):
    return detail.get('wind_case_type') in ('typhoon_full_process','holland_track_typhoon')

def velocity_parameters(detail):
    keys=AERO_KEYS|({'rho_air'} if not nonstationary(detail) else set())
    return {k:v for k,v in detail.items() if k not in keys and not k.startswith('_')}

def velocity_signature(detail):
    from ..utils.contracts import normalize_wind_detail
    data=normalize_wind_detail(velocity_parameters(detail),edition=detail.get('_edition','FYP'))
    data=velocity_parameters(data)
    if data.get('source_type')=='cfd_velocity':
        data={k:v for k,v in data.items() if k in ('source_type','ne_per_group','tower_wind_level_rows','oversample_factor')}
    else:
        if data.get('seed_mode')=='random':
            for k in ('seed','typhoon_seed','holland_seed'):data.pop(k,None)
        for k in list(data):
            if k in NONPHYSICAL or k.startswith('_'):data.pop(k,None)
    return hashlib.sha256(json.dumps(data,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()

def force_signature(detail):
    from ..utils.contracts import normalize_wind_detail
    data=normalize_wind_detail(detail,edition=detail.get('_edition','FYP'))
    selected={k:data.get(k) for k in sorted(AERO_KEYS|{'rho_air'})}
    return hashlib.sha256(json.dumps(selected,sort_keys=True,separators=(',',':'),allow_nan=False).encode()).hexdigest()

def vector_table(path,time,values,prefix='U'):
    header='time,'+','.join(f'{prefix}{axis}{i+1}' for i in range(values.shape[1]) for axis in ('x','y','z'))
    with io_path(path).open('w',encoding='utf-8',newline='') as stream:
        np.savetxt(stream,np.column_stack((time,values.reshape(len(time),-1))),delimiter=',',header=header,comments='',fmt='%.16g')

def cache_velocity(output_dir,time,velocity,output_dt,factor,detail):
    path=Path(output_dir)/'velocity_internal.npz'
    with io_path(path).open('wb') as stream:
        np.savez_compressed(stream,time=time,velocity=velocity,output_dt=output_dt,oversample_factor=factor)
    return path

def seal_velocity(directory,files,detail,summary):
    directory=Path(directory);path=directory/'velocity_manifest.json'
    point_file=Path(files['force_points_csv'])
    for suffix in ('.fragments.jsonl','.model_manifest.json'):
        sidecar=point_file.with_suffix(suffix)
        if io_path(sidecar).is_file():files['point_sidecar_'+suffix.lstrip('.')]=str(sidecar.resolve())
    content=dict(schema_version=1,quantity='total_global_velocity',unit='m/s',
        velocity_signature=velocity_signature(detail),wind_detail=velocity_parameters(detail),
        files={k:dict(name=Path(v).name,sha256=file_sha(v)) for k,v in files.items()},summary=summary)
    io_path(path).write_text(json.dumps(content,ensure_ascii=False,indent=2),encoding='utf-8')
    return path

def read_velocity(path):
    path=Path(path);record=json.loads(io_path(path).read_text(encoding='utf-8'))
    if record.get('schema_version')!=1 or record.get('unit')!='m/s':raise ValueError('Unsupported velocity snapshot')
    files={}
    for key,entry in record['files'].items():
        target=(path.parent/entry['name']).resolve()
        if target.parent!=path.parent.resolve() or not io_path(target).is_file() or file_sha(target)!=entry['sha256']:
            raise ValueError('Velocity snapshot is missing or modified: '+entry['name'])
        files[key]=target
    return record,files

def convert_velocity(path,directory,payload):
    from . import wind
    saved,source=read_velocity(path)
    detail=payload.get('wind_detail') or {}
    detail=wind.normalize_wind_detail(detail,edition=payload.get('edition','FYP'))
    if velocity_signature(detail)!=saved['velocity_signature']:
        raise ValueError('Wind parameters changed; regenerate the velocity history first')
    directory=Path(directory);io_path(directory).mkdir(parents=True,exist_ok=True)
    with np.load(io_path(source['internal_npz']),allow_pickle=False) as data:
        time=data['time'];velocity=data['velocity'];factor=int(data['oversample_factor']);dt=float(data['output_dt'])
    if velocity.ndim!=3 or velocity.shape[0]!=len(time) or velocity.shape[2]!=3 or not np.isfinite(velocity).all():
        raise ValueError('Invalid velocity snapshot shape or values')
    points=wind.read_force_points(source['force_points_csv'])
    if len(points)!=velocity.shape[1]:raise ValueError('Velocity point mapping mismatch')
    rho=wind._float(detail,payload,'rho_air',1.225)
    if not np.isfinite(rho) or rho<=0:raise ValueError('Air density must be positive and finite')
    mode=str(detail.get('cfd_load_mode','code_equivalent_instant_horizontal'))
    if detail.get('source_type')=='cfd_velocity':velocity=wind._cfd_velocity_for_force(velocity,points,mode)
    area_cd,parameters=wind._aerodynamic_properties(points,detail,payload)
    forces=np.empty_like(velocity)
    for i,p in enumerate(points):
        model='tower_code_equivalent' if p['type_name']=='TOWER' else 'cable_normal_drag'
        forces[:,i]=wind.aerodynamic_force(velocity[:,i],{'area':1.,'tangent':[p.get('tau_x',0),p.get('tau_y',0),p.get('tau_z',0)]},model,{'rho':rho,'Cd':area_cd[i]})
    forces=wind.decimate_force(forces,factor);time=time[::factor]
    if not np.isfinite(forces).all():raise ValueError('Nonfinite force history')
    files={};tag='forces'
    points_path=wind.write_force_points(directory/f'simulation_force_points_{tag}.csv',points)
    files['force_points_csv']=str(points_path.resolve())
    path=directory/f'wind_Fvec_applied_timeseries_{tag}.txt';wind._write_vector_matrix(path,time,forces);files['fvec_applied_txt']=str(path.resolve())
    for i,axis in enumerate(('Fx','Fy','Fz')):
        path=directory/f'wind_{axis}_applied_timeseries_{tag}.txt';wind._write_matrix(path,time,forces[:,:,i],axis);files[axis.lower()+'_applied_txt']=str(path.resolve())
    end=float(time[-1]);scope='stationary_record_mean'
    if nonstationary(saved['wind_detail']):
        window=float(saved['wind_detail'].get('holland_window_sec',600))
        ramp=min(float(saved['wind_detail'].get('holland_ramp_sec',60)),window*.5)
        end=min(end,max(dt,window-ramp));scope='initial_local_window_mean'
    indices=np.flatnonzero(time<=end+1e-9)
    integrate=np.trapezoid if hasattr(np,'trapezoid') else np.trapz
    initial=integrate(forces[indices],time[indices],axis=0)/(time[indices[-1]]-time[0])
    context=dict(schema_version=1,quantity='wind_force',unit='N',wind_case_type=saved['wind_detail'].get('wind_case_type','normal_strong_wind'),
        initialization_scope=scope,initial_window_s=[0,float(time[indices[-1]])],initial_point_forces=initial.tolist(),
        source_velocity_task_id=payload.get('source_velocity_ref',{}).get('task_id'),source_velocity_sha256=saved['files']['internal_npz']['sha256'],
        source_velocity_signature=saved['velocity_signature'],source_seed=saved['wind_detail'].get('resolved_seed',saved['wind_detail'].get('seed')),
        antialias=dict(internal_dt=float(time[1]-time[0])/factor,output_dt=dt,oversample_factor=factor,filter='polyphase Kaiser beta=8.6'),
        aerodynamic_parameters=parameters or {},rho_air=rho,force_configuration_signature=force_signature(detail))
    context_path=directory/'wind_force_context.json';io_path(context_path).write_text(json.dumps(context,ensure_ascii=False,indent=2),encoding='utf-8');files['force_context_json']=str(context_path.resolve())
    summary=dict(generation_mode='wind_force',quantity='wind_force',unit='N',n_force_points=len(points),n_steps=len(time),dt=dt,duration=float(time[-1]),
        source_velocity_task_id=context['source_velocity_task_id'],source_seed=context['source_seed'],initialization_scope=scope,files=files)
    io_path(directory/'wind_force_summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
    return dict(summary=summary,points=points,time=time,forces=forces,dt=dt,duration=float(time[-1]),files=files)
