from ..utils.long_paths import io_path
"""Typed current-result references and conservative, read-only legacy resolution."""
from copy import deepcopy
from pathlib import Path
from ..portable.force_point_io import file_sha

POINTERS = ('last_model_run_id','last_model_dir','last_wind_run_id','last_wind_dir',
            'last_wind_force_record','last_wind_force_points','last_seismic_run_id','last_seismic_dir',
            'last_earthquake_job_id','last_analysis_wind_run_id','last_analysis_seismic_run_id','last_postprocess_run_id')

def resolve_legacy(manifest, base=None):
    result=dict(manifest)
    def path(value):
        p=Path(str(value or ''))
        return (Path(base)/p).resolve() if base is not None and not p.is_absolute() else p
    if not result.get('last_wind_force_record'):
        candidates={}
        directories={path(result.get('wind_inp')).parent} if result.get('wind_inp') else set()
        if result.get('last_load_dir'):directories.add(path(result['last_load_dir']))
        for directory in directories:
            if io_path(directory).is_dir():
                for record in directory.glob('wind_Fvec_applied_timeseries_*.txt'):candidates[str(record.resolve())]=record
        if len(candidates)==1:
            record=next(iter(candidates.values()))
            point_files=list(record.parent.glob('simulation_force_points_*.csv'))
            saved=path(result.get('last_force_points'))
            if io_path(saved).is_file() and saved.parent.resolve()==record.parent.resolve():point_files=[saved]
            if len(point_files)==1:
                result.update(last_wind_force_record=str(record.resolve()),last_wind_force_points=str(point_files[0].resolve()),last_wind_dir=str(record.parent.resolve()),wind_reference_state='legacy_resolved')
            else:result['wind_reference_state']='legacy_unresolved'
        elif candidates:result['wind_reference_state']='legacy_unresolved'
    if not result.get('last_seismic_dir'):
        directories=[]
        if result.get('last_load_dir'):directories.append(path(result['last_load_dir']))
        if base is not None:directories.append(Path(base)/'loads/seismic_histories')
        found={str(p.resolve()):p for p in directories if io_path(p).is_dir() and any(p.glob('*acceleration*.csv'))}
        if len(found)==1:result.update(last_seismic_dir=next(iter(found)),seismic_reference_state='legacy_resolved')
        elif found:result['seismic_reference_state']='legacy_unresolved'
    return result

def artifact_ref(task, kind, path, model_revision='', input_revision=''):
    path=Path(path)
    return dict(task_id=task['task_id'],artifact_type=kind,schema_version=3,path=str(path.resolve()),
                sha256=file_sha(path) if io_path(path).is_file() else '',model_revision=model_revision,input_revision=input_revision)

def register_result(manifest, task, output, model_revision, input_revision):
    """Called for a private result, before guarded publication of current pointers."""
    kind=task['task_type'];tid=task['task_id']
    refs=deepcopy(manifest.get('artifact_refs',{}))
    if kind=='case':
        p=output.get('case_json') or manifest.get('case_json')
        if p:
            manifest.update(last_model_run_id=tid,last_model_dir=str(Path(p).parent))
            refs['model']=artifact_ref(task,'model',p,model_revision,input_revision)
    elif kind=='load_force_points':
        points=output.get('force_points') or manifest.get('last_geometry_force_points')
        if points:
            refs['load_points']=artifact_ref(task,'force_point_geometry',points,model_revision,input_revision)
            refs['load_points']['model_run_id']=manifest.get('last_model_run_id','')
    elif kind=='load_wind_velocity':
        path=output['wind_files']['velocity_manifest_json']
        manifest.update(last_wind_velocity_run_id=tid,last_wind_velocity_dir=str(Path(path).parent),last_wind_velocity_manifest=path)
        refs['wind_velocity']=artifact_ref(task,'wind_velocity',path,model_revision,input_revision)
        refs['wind_velocity']['model_run_id']=manifest.get('last_model_run_id','')
        refs['wind_velocity']['geometry_revision']=output.get('source_geometry_revision','')
    elif kind=='load_wind':
        files=output.get('force_files') or output.get('wind_files') or output.get('cfd_outputs') or {}
        record=files.get('fvec_applied_txt') or output.get('summary',{}).get('force_file') or manifest.get('last_wind_force_record')
        points=files.get('force_points_csv') or manifest.get('last_force_points')
        # Legacy MATLAB is explicit but has no typed files map: resolve only a
        # unique record in the directory this worker actually produced.
        if not record:
            records=list(Path(manifest.get('last_wind_dir') or '').glob('wind_Fvec_applied_timeseries_*.txt'))
            if len(records)==1:record=str(records[0].resolve())
        if record and points:
            manifest.update(last_wind_run_id=tid,last_wind_dir=str(Path(record).parent),last_wind_force_record=record,last_wind_force_points=points)
            refs['wind']=artifact_ref(task,'wind_force_record',record,model_revision,input_revision)
            refs['wind']['model_run_id']=manifest.get('last_model_run_id','')
            refs['wind']['source_velocity_task_id']=(output.get('source_velocity_ref') or {}).get('task_id','')
    elif kind=='load_seismic':
        directory=output.get('seismic_dir') or manifest.get('last_seismic_dir')
        if directory:
            manifest.update(last_seismic_run_id=tid,last_seismic_dir=directory)
            p=Path(directory)/'config.json'
            refs['seismic']=artifact_ref(task,'seismic_histories',p,model_revision,input_revision)
            refs['seismic']['model_run_id']=manifest.get('last_model_run_id','')
    elif kind.startswith('analysis_'):
        hazard='seismic' if 'seismic' in kind else 'wind' if 'wind' in kind else 'modal'
        manifest['last_analysis_'+hazard+'_run_id']=tid
        p=output.get('inp_file') or manifest.get('last_analysis_inp')
        if p:
            manifest['last_analysis_'+hazard+'_inp']=p
            refs['analysis_'+hazard]=artifact_ref(task,'analysis_inp',p,model_revision,input_revision)
    elif kind.startswith('postprocess_'):manifest['last_postprocess_run_id']=tid
    manifest['artifact_refs']=refs
    return manifest

def load_states(manifest, base=None):
    from .dependency_snapshot import input_paths
    from ..utils.json_io import read_json
    states={}
    revision=None
    if base is not None:
        from .dependency_snapshot import fingerprint
        try:revision,_=fingerprint(Path(base),manifest,{},'model_check')
        except (ValueError,OSError,KeyError):revision='unresolved'
    for kind,pointer in [('wind','last_wind_force_record'),('seismic','last_seismic_dir')]:
        p=Path(manifest.get(pointer) or '')
        exists=io_path(p).is_file() if kind=='wind' else io_path(p).is_dir() and any(p.glob('*acceleration*.csv'))
        ref=manifest.get('artifact_refs',{}).get(kind,{})
        stale=exists and (ref.get('model_run_id','')!=manifest.get('last_model_run_id','') or
                         (revision is not None and ref.get('model_revision') and ref['model_revision']!=revision))
        states[kind]=dict(status='stale' if stale else 'generated' if exists else 'missing',path=str(p) if exists else '',run_id=manifest.get('last_'+kind+'_run_id',''))
    velocity=manifest.get('artifact_refs',{}).get('wind_velocity',{})
    exists=io_path(Path(manifest.get('last_wind_velocity_manifest') or '')).is_file()
    stale=exists and (velocity.get('model_run_id','')!=manifest.get('last_model_run_id','') or (revision is not None and velocity.get('model_revision')!=revision))
    if exists and velocity.get('geometry_revision'):
        from .wind_stage_service import geometry_revision
        stale=stale or geometry_revision(manifest.get('last_geometry_force_points'))!=velocity['geometry_revision']
    if exists and base is not None and not stale:
        try:
            from .dependency_snapshot import input_paths
            from ..portable.wind_stages import velocity_signature
            from ..utils.json_io import read_json
            from .wind_stage_service import prepare
            paths=input_paths(base,manifest);p=paths.get('load_config.json')
            current=read_json(p,{}) if p else {}
            if current:
                _,detail=prepare(current,True)
                saved=read_json(Path(manifest['last_wind_velocity_manifest']),{})
                stale=velocity_signature(detail)!=saved.get('velocity_signature')
        except (ValueError,TypeError,OSError):stale=True
    states['wind_velocity']=dict(status='stale' if stale else 'generated' if exists else 'missing',run_id=velocity.get('task_id',''))
    wind=manifest.get('artifact_refs',{}).get('wind',{})
    if wind.get('source_velocity_task_id') and (stale or wind['source_velocity_task_id']!=velocity.get('task_id')):
        states['wind']['status']='stale'
    if wind.get('source_velocity_task_id') and base is not None:
        try:
            from ..portable.wind_stages import force_signature
            paths=input_paths(base,manifest);p=paths.get('load_config.json')
            current=read_json(p,{}) if p else {}
            context=read_json(Path(manifest.get('last_wind_force_context') or ''),{})
            if current and force_signature(current.get('wind_detail',{}))!=context.get('force_configuration_signature'):
                states['wind']['status']='stale'
        except (ValueError,TypeError,OSError):states['wind']['status']='stale'
    return states
