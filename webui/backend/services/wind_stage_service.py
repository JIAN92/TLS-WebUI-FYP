"""Two explicit tasks: velocity realization, then conversion of that realization."""
from pathlib import Path
from copy import deepcopy
import json,math,hashlib
from ..utils.long_paths import io_path
from ..utils.run_context import frozen_path
from ..utils.json_io import write_json
from ..portable.wind_stages import velocity_parameters,velocity_signature,convert_velocity,nonstationary
from . import project_service as projects

def helper(workflow,name):
    return getattr(workflow,'_portable_'+name,None) or getattr(workflow,'_bundled_'+name)

def geometry_revision(value):
    from ..portable.force_point_io import file_sha
    path=Path(value or '')
    if not io_path(path).is_file():return ''
    files=[path,*[path.with_suffix(suffix) for suffix in ('.fragments.jsonl','.model_manifest.json') if io_path(path.with_suffix(suffix)).is_file()]]
    return hashlib.sha256('|'.join(file_sha(p) for p in files).encode()).hexdigest()

def prepare(payload,velocity=False):
    from . import workflow_service as wf
    raw=deepcopy(payload.get('wind_detail') or {})
    if velocity:raw=velocity_parameters(raw)
    detail=wf._normalize_webui_wind_detail(raw)
    result,detail=helper(wf,'typhoon_defaults')(dict(payload),detail)
    if velocity:
        detail=velocity_parameters(detail)
        if nonstationary(detail) and (not math.isfinite(float(detail.get('rho_air',1.225))) or float(detail.get('rho_air',1.225))<=0):
            raise ValueError('Air density must be positive and finite')
    result.pop('case_override',None);result.pop('caseOverride',None)
    result['wind_detail']=detail
    return result,detail

def build_velocity(project_id,payload):
    from . import workflow_service as wf
    from .dependency_snapshot import fingerprint
    from ..portable.terrain_rules import resolve_seed
    state=projects.get_project(project_id)
    point_ref=state.get('artifact_refs',{}).get('load_points',{})
    if point_ref:
        revision,_=fingerprint(projects.project_dir(project_id),state,{},'model_check')
        if (point_ref.get('model_run_id','')!=state.get('last_model_run_id','') or
            (point_ref.get('model_revision') and point_ref['model_revision']!=revision)):
            raise ValueError('Model changed; regenerate load points and velocity history first')
    prepared,detail=prepare(payload,True)
    config=projects.project_input_record(project_id,'load_point_config.json')
    if config.get('ne_per_group') is not None and int(config['ne_per_group'])!=int(detail.get('ne_per_group',6)):
        raise ValueError('Load-point grouping changed; regenerate equivalent load points first')
    detail=resolve_seed(detail);prepared['wind_detail']=detail
    if detail.get('source_type')=='cfd_velocity' and not prepared.get('cfd_file'):prepared['cfd_file']=wf._project_cfd_file(project_id)
    tag,label=helper(wf,'wind_case_tag')(prepared,detail)
    prepared.update(generation_stage='velocity',generation_mode='wind_velocity',wind_case_tag=tag,wind_task_label=label)
    def worker(task,log):
        task['command']='bundled Python: wind velocity realization (m/s); no aerodynamic conversion'
        case=helper(wf,'case_json')(project_id)
        points=helper(wf,'cfd_point_source')(project_id)
        cfd=None
        if detail.get('source_type')=='cfd_velocity':
            supplied=prepared.get('cfd_file') or {}
            if supplied.get('content'):
                cfd=projects.project_dir(project_id)/'input/cfd_wind'/Path(supplied.get('filename','velocity.csv')).name
                io_path(cfd.parent).mkdir(parents=True,exist_ok=True);io_path(cfd).write_text(supplied['content'],encoding='utf-8')
            else:cfd=wf._resolve_saved_cfd_path(project_id,supplied,projects.project_dir(project_id)/'input/cfd_wind')
        directory=projects.project_dir(project_id)/'velocity'
        result=helper(wf,'wind_load')(case,directory,prepared,cfd_path=cfd,point_source_path=points)
        record={'runtime':'python','generation_stage':'velocity',**prepared}
        config=projects.project_dir(project_id)/'input/wind_velocity_config.json';write_json(config,record)
        previous=projects.project_load_input(project_id)
        combined={**previous,**record,'wind_detail':{**previous.get('wind_detail',{}),**detail}}
        write_json(projects.project_dir(project_id)/'input/load_config.json',combined)
        manifest=projects.get_project(project_id)
        manifest.update(status='wind_velocity_built',last_wind_velocity_dir=str(directory.resolve()),
            last_wind_velocity_manifest=result['files']['velocity_manifest_json'])
        projects.save_project(manifest)
        wf._append_text_log(log,'Velocity histories saved in m/s; no forces or analysis INP generated.')
        return dict(generation_stage='velocity',summary=result['summary'],wind_files=result['files'],output_dir=str(directory.resolve()),
            generated_velocity_config=str(config.resolve()),wind_task_label=label,quantity='wind_velocity',unit='m/s',source_geometry_revision=geometry_revision(points))
    return wf.start_task(project_id,'load_wind_velocity',prepared,worker)

def selected_velocity(project_id,detail):
    from .dependency_snapshot import fingerprint
    manifest=projects.get_project(project_id)
    ref=manifest.get('artifact_refs',{}).get('wind_velocity',{})
    path=Path(manifest.get('last_wind_velocity_manifest') or '')
    if not ref or not io_path(path).is_file():raise ValueError('Generate the velocity history before generating wind forces')
    from ..portable.force_point_io import file_sha
    if file_sha(path)!=ref.get('sha256'):raise ValueError('Velocity snapshot is missing or modified')
    model_revision,_=fingerprint(projects.project_dir(project_id),manifest,{},'model_check')
    if ref.get('model_revision')!=model_revision or ref.get('model_run_id')!=manifest.get('last_model_run_id',''):
        raise ValueError('Model changed; regenerate load points and velocity history first')
    if ref.get('geometry_revision') and geometry_revision(manifest.get('last_geometry_force_points'))!=ref['geometry_revision']:
        raise ValueError('Model changed; regenerate load points and velocity history first')
    saved=json.loads(io_path(path).read_text(encoding='utf-8'))
    if velocity_signature(detail)!=saved['velocity_signature']:raise ValueError('Wind parameters changed; regenerate the velocity history first')
    return ref,path

def build_forces(project_id,payload):
    from . import workflow_service as wf
    prepared,detail=prepare(payload)
    ref,path=selected_velocity(project_id,detail)
    prepared.update(source_velocity_ref=deepcopy(ref),generation_stage='force')
    def worker(task,log):
        task['command']='bundled Python: deterministic aerodynamic conversion of saved high-rate velocity (N)'
        directory=projects.project_dir(project_id)/'wind_forces'
        result=convert_velocity(frozen_path(path),directory,prepared)
        config=projects.project_dir(project_id)/'input/wind_force_config.json'
        write_json(config,dict(runtime='python',**prepared))
        write_json(projects.project_dir(project_id)/'input/load_config.json',dict(runtime='python',**prepared))
        manifest=projects.get_project(project_id)
        manifest.update(status='wind_force_built',last_wind_dir=str(directory.resolve()),
            last_wind_force_record=result['files']['fvec_applied_txt'],last_wind_force_points=result['files']['force_points_csv'],
            last_wind_force_context=result['files']['force_context_json'],wind_inp='',last_odb='')
        projects.save_project(manifest)
        wf._append_text_log(log,'Wind-force histories saved in N from velocity task '+ref['task_id']+'; no new seed or wind synthesis.')
        return dict(generation_stage='force',summary=result['summary'],force_files=result['files'],source_velocity_ref=ref,
            output_dir=str(directory.resolve()),generated_force_config=str(config.resolve()),quantity='wind_force',unit='N')
    return wf.start_task(project_id,'load_wind',prepared,worker)

def build_analysis(project_id,payload):
    from . import workflow_service as wf
    from .artifact_registry import load_states
    manifest=projects.get_project(project_id)
    if manifest.get('artifact_refs',{}).get('wind',{}).get('source_velocity_task_id') and load_states(manifest,projects.project_dir(project_id))['wind']['status']!='generated':
        raise ValueError('Wind forces are stale; regenerate forces first')
    prepared=dict(payload);prepared['wind_initialization']='auto_equilibrium'
    def worker(task,log):
        from .wind_analysis_input import write_saved_wind_analysis
        from ..main import APP_EDITION
        state=projects.get_project(project_id)
        record=Path(state.get('last_wind_force_record') or '')
        if not io_path(record).is_file():raise ValueError('Generate wind-force histories before generating analysis INP')
        directory=projects.project_dir(project_id)/'analysis/wind';io_path(directory).mkdir(parents=True,exist_ok=True)
        job=wf.safe_name(prepared.get('job_name') or 'wind_analysis');target=directory/(job+'.inp')
        duration=float(prepared.get('duration',300));start=float(prepared.get('statistics_start_time_s',prepared.get('discard_initial_time',0)));end=float(prepared.get('statistics_end_time_s',duration))
        if not all(math.isfinite(v) for v in (duration,start,end)) or not 0<=start<end<=duration:raise ValueError('Wind response statistics window must lie within the dynamic step')
        metadata=write_saved_wind_analysis(state,prepared,target)
        config=dict(prepared,runtime='python',generated_inp=str(target.resolve()),solver_submitted=False,
            statistics_start_time_s=start,statistics_end_time_s=end,pre_dynamic_total_time_s=metadata['pre_dynamic_total_time_s'],
            step_sequence=['Step-Gravity','Step-Gravity-Relax','Step-Mean-Wind','Step-Wind'] if prepared['wind_initialization']!='sudden' else ['Step-Gravity','Step-Gravity-Relax','Step-Wind'])
        for filename in ('analysis_config.json','wind_analysis_config.json'):write_json(projects.project_dir(project_id)/'input'/filename,config)
        write_json(projects.project_dir(project_id)/'input/damping_config.json',metadata['damping'])
        task['command']='bundled Python: analysis INP from saved force histories; gravity and initial wind equilibrium'
        state.update(status='wind_dynamic_inp_ready',last_job_name=job,last_result_dir=str(directory.resolve()),last_analysis_inp=str(target.resolve()),last_odb='')
        projects.save_project(state)
        write_json(projects.project_dir(project_id)/'input/job_status.json',dict(job_name=job,status='inp_generated',inp_file=str(target.resolve()),solver_submitted=False))
        if APP_EDITION!='FYP' and prepared.get('write_only') is False and not prepared.get('no_submit'):
            import sys
            wf.run_process([sys.executable,str(wf.TLS_CLI),'run','--inp',str(target),'--job',job],wf.ROOT_DIR,log)
        return dict(result_dir=str(directory.resolve()),job_name=job,inp_file=str(target.resolve()),write_only=True,metadata=metadata)
    return wf.start_task(project_id,'analysis_wind_dynamic',prepared,worker)
