from ..utils.long_paths import io_path
"""Bounded execution against private, immutable per-task project snapshots."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
import hashlib
import os
import shutil
import threading
import traceback

from ..utils.json_io import read_json, write_json
from ..utils.run_context import task_execution
from ..utils.transactions import file_transaction
from . import project_service as projects
from .dependency_snapshot import snapshot, fingerprint
from .artifact_registry import register_result

_pool = ThreadPoolExecutor(max_workers=4, thread_name_prefix="tls-task")
_capacity = threading.BoundedSemaphore(12)

def _sha(path):
    digest = hashlib.sha256()
    with io_path(path).open("rb") as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b""):
            digest.update(chunk)
    return digest.hexdigest()

def submit(task, worker):
    from . import command_runner as runner
    if not _capacity.acquire(blocking=False):
        raise RuntimeError("Task queue capacity exceeded (4 workers, 8 pending)")
    try:
        project_id,task_id = task["project_id"],task["task_id"]
        base = projects.project_dir(project_id).resolve()
        run = base/"runs"/task_id
        root = run/"artifacts"
        log = run/"task.log"
        io_path(run).mkdir(parents=True,exist_ok=False)
        from ..main import APP_BUILD_ID, APP_EDITION
        from ..utils.instance_identity import identity
        version=identity(APP_BUILD_ID,APP_EDITION)
        task.update(schema_version=2,run_directory=str(run),log_file=str(log),owner_pid=os.getpid(),version=version)
        write_json(run/"request.json",{"schema_version":2,"task_id":task_id,"task_type":task["task_type"],"payload":task["input"],"version":version})
        normalized=deepcopy(task["input"])
        if task["task_type"] == "load_force_points":
            from ..utils.contracts import normalize_force_point_payload
            normalized = normalize_force_point_payload(normalized)
        elif isinstance(normalized.get("wind_detail"),dict):
            from ..utils.contracts import normalize_wind_detail
            normalized["wind_detail"]=normalize_wind_detail(normalized["wind_detail"],edition=APP_EDITION)
        write_json(run/"normalized_config.json",{"schema_version":2,"payload":normalized,"version":version})
        task['input']=deepcopy(task['input'])
        # Freeze dependencies while holding the same lock as all project input
        # saves. This completes BEFORE queuing and before the HTTP 202 response.
        with file_transaction(projects.PROJECTS_DIR/'.locks'/(project_id+'.lock')):
            original=deepcopy(projects.get_project(project_id))
            model_revision,input_revision=fingerprint(base,original,task['input'],task['task_type'])
            generations=deepcopy(original.get('module_generations',{}))
            state=generations.setdefault(task['task_type'],{})
            generation=int(state.get('generation',0))+1
            task.update(generation=generation,model_revision=model_revision,input_revision=input_revision,freeze_stage='submission')
            private=deepcopy(original)
            initial,path_map=snapshot(base,run,root,private,task['input'])
            task['source_artifact_refs']=deepcopy(original.get('artifact_refs',{}))
            write_json(run/'model_snapshot.json',dict(schema_version=3,project_manifest=original,
                case_snapshot=read_json(Path(private['case_json']),{}) if private.get('case_json') else {},input_hashes=initial,
                model_revision=model_revision,input_revision=input_revision))
            state.update(generation=generation,latest_requested=task_id,submitted_revision=input_revision)
            public=projects.get_project(project_id);public['module_generations']=generations;projects.save_project(public)
            projects.add_task(project_id,task)
        with runner.TASK_LOCK:
            runner.TASKS[task_id] = task
    except Exception:
        _capacity.release()
        raise

    def execute():
        status,output,artifacts,error = "failed",{}, {},""
        try:
            task.update(status="running",start_time=projects.now_text())
            projects.update_task(project_id,task_id,status="running",start_time=task["start_time"])
            runner._append_log(log,"STATUS: running")
            with task_execution(project_id,root,path_map):
                output = worker(task,log)
                private_result = projects.get_project(project_id)
            dependency_manifest=read_json(run/'dependency_manifest.json')
            expected={item['path']:item['sha256'] for item in dependency_manifest['files']}
            actual={p.relative_to(run).as_posix():_sha(p) for p in (run/'dependencies').rglob('*') if io_path(p).is_file()}
            if actual!=expected:raise RuntimeError('Worker modified the immutable dependency snapshot')
            if task['task_type'].startswith('analysis_'):
                hazard='seismic' if 'seismic' in task['task_type'] else 'wind' if 'wind' in task['task_type'] else 'modal'
                output['model_ref']=task['source_artifact_refs'].get('model',{})
                output['load_ref']=task['source_artifact_refs'].get(hazard,{})
            register_result(private_result,task,output,model_revision,input_revision)
            # Publish pointers only. No artifact is written to a shared output directory.
            with file_transaction(projects.PROJECTS_DIR/".locks"/(project_id+".lock")):
                public = projects.get_project(project_id)
                state=public.get('module_generations',{}).get(task['task_type'],{})
                try:current_model,current_revision=fingerprint(base,public,task['input'],task['task_type'])
                except (ValueError,OSError,KeyError):current_revision='unresolved_current_dependencies'
                publish=state.get('latest_requested')==task_id and state.get('generation')==generation and current_revision==input_revision
                task['publication_state']='current' if publish else 'historical_only'
                task['current_input_revision']=current_revision
                if publish:
                    for key,value in private_result.items():
                        if key not in ('tasks','updated_at','status','module_input_paths','module_generations','artifact_refs') and private.get(key)!=value:public[key]=value
                    # Merge typed refs; concurrent wind and earthquake results
                    # do not replace each other's reference dictionaries.
                    refs=deepcopy(public.get('artifact_refs',{}))
                    for key,value in private_result.get('artifact_refs',{}).items():
                        if private.get('artifact_refs',{}).get(key)!=value:refs[key]=value
                    public['artifact_refs']=refs
                    pointers=dict(public.get('module_input_paths',{}))
                    for path in (root/'input').glob('*.json'):
                        if initial.get(path.name)!=_sha(path):pointers[path.name]=str(path.resolve())
                    public['module_input_paths']=pointers
                    generations=deepcopy(public.get('module_generations',{}));generations[task['task_type']]['latest_successful']=task_id
                    public['module_generations']=generations
                    projects.save_project(public)
            files=[]
            for path in sorted(root.rglob("*")):
                if io_path(path).is_file():
                    files.append({"path":path.relative_to(base).as_posix(),"size":io_path(path).stat().st_size,"mtime_ns":io_path(path).stat().st_mtime_ns,"sha256":_sha(path),"created":True})
            artifacts={"schema_version":2,"tracked":True,"immutable_snapshot":True,"version_state":"immutable",
                "output_directory":str(root),"files":files,"file_count":len(files),
                "size_bytes":sum(row["size"] for row in files),"created_file_count":len(files),"modified_file_count":0}
            status="success"
        except Exception as exc:
            error=str(exc)
            runner._append_log(log,"ERROR: "+error)
            runner._append_log(log,traceback.format_exc())
        finally:
            ended=projects.now_text()
            record={"schema_version":3,"task_id":task_id,"status":status,"output":output,"artifacts":artifacts,"error_message":error,"end_time":ended,"version":version,
                'generation':generation,'model_revision':model_revision,'input_revision':input_revision,
                'publication_state':task.get('publication_state','not_published'),'current_input_revision':task.get('current_input_revision',''),
                'source_artifact_refs':task['source_artifact_refs']}
            try:
                write_json(run/"result_manifest.json",record)
                projects.update_task(project_id,task_id,**{k:v for k,v in record.items() if k!="task_id"})
                runner._append_log(log,"STATUS: "+status)
                # Expose terminal status only after all disk writes and lock releases.
                task.update(record)
            finally:
                _capacity.release()
    try:
        _pool.submit(execute)
    except Exception as exc:
        try:
            task.update(status="failed",error_message=str(exc),end_time=projects.now_text())
            write_json(run/"result_manifest.json",{"schema_version":2,**task})
            projects.update_task(project_id,task_id,status="failed",error_message=str(exc),end_time=task["end_time"])
            runner._append_log(log,"ERROR: Task submission failed: "+str(exc))
        finally:
            _capacity.release()
        raise
    return task

def recover_interrupted():
    """Called at startup; live foreign instances are not marked interrupted."""
    for manifest in projects.list_projects():
        for task in manifest.get("tasks",[]):
            if task.get("status") not in ("queued","running"):
                continue
            pid=task.get("owner_pid")
            alive=False
            if pid:
                from ..utils.external_process import owner_pid_alive
                alive=owner_pid_alive(pid)
            if not alive:
                projects.update_task(manifest["project_id"],task["task_id"],status="interrupted",end_time=projects.now_text(),error_message="Previous task owner is no longer running")
