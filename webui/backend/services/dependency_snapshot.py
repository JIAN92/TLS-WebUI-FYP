from ..utils.long_paths import io_path
"""Submission-time dependency content snapshots, including explicit load refs."""
from copy import deepcopy
from pathlib import Path
import hashlib
import json
import shutil
from ..utils.json_io import read_json, write_json
from ..portable.force_point_io import file_sha
from . import project_service as projects

def input_paths(base,manifest):
    paths={p.name:p for p in (base/'input').glob('*.json')}
    for name,text in manifest.get('module_input_paths',{}).items():
        p=Path(text);old=paths.get(name)
        if io_path(p).is_file() and (old is None or io_path(p).stat().st_mtime_ns>io_path(old).stat().st_mtime_ns):paths[name]=p
    return paths

def template_sources(manifest,payload,inputs):
    from .case_template import tower_type_dir
    sources=set();case=Path(manifest.get('case_json') or '')
    if io_path(case).is_file():
        from abaqus_workflow.multitower_case import MultiTowerConfig
        sources.update(Path(t.static_dir).resolve() for t in MultiTowerConfig.from_json(str(case)).templates.values())
    candidates=[payload,payload.get('case_override') or payload.get('caseOverride') or {}]
    if 'model_config.json' in inputs:candidates.append(read_json(inputs['model_config.json'],{}).get('source',{}))
    for item in candidates:
        detail=item.get('model_detail') or item.get('modelDetail') or {}
        for row in detail.get('chainPointRows',[])+detail.get('templateRows',[]):
            if row.get('static_dir'):
                p=Path(row['static_dir'])
                from ..utils.paths import ROOT_DIR
                sources.add((p if p.is_absolute() else ROOT_DIR/p).resolve())
            name=row.get('template_name')
            if name:sources.add(tower_type_dir(name).resolve())
        if item.get('single_tower_type'):sources.add(tower_type_dir(item['single_tower_type']).resolve())
        if item.get('tower_xyz') or item.get('towerXyz'):sources.add(tower_type_dir('tower_std_generated').resolve())
    return sorted(p for p in sources if io_path(p).is_dir())

def fingerprint(base,manifest,payload,kind):
    paths=input_paths(base,manifest)
    names={'model_config.json','terrain_config.json'}
    if kind!='case':names|={'load_point_config.json'}
    if 'wind' in kind:names|={'load_config.json'}
    if 'seismic' in kind:names|={'earthquake_config.json','seismic_loading_config.json','seismic_config.json'}
    if kind.startswith('analysis_'):names|={'damping_config.json','analysis_config.json','wind_analysis_config.json','seismic_analysis_config.json','output_request_config.json'}
    values={name:file_sha(path) for name,path in paths.items() if name in names}
    if kind=='load_wind':values['source_velocity_ref']=manifest.get('artifact_refs',{}).get('wind_velocity',{})
    model_values={name:file_sha(path) for name,path in paths.items() if name in {'model_config.json','terrain_config.json'}}
    if kind.startswith('analysis_'):
        hazard = 'seismic' if 'seismic' in kind else 'wind' if 'wind' in kind else None
        if hazard:values['source_load_ref']=manifest.get('artifact_refs',{}).get(hazard,{})
    case=Path(manifest.get('case_json') or '')
    if io_path(case).is_file():values['case_json']=model_values['case_json']=file_sha(case)
    for directory in template_sources(manifest,payload,paths):
        for p in directory.rglob('*'):
            if io_path(p).is_file() and p.suffix.lower() in {'.csv','.json','.m'}:values[str(p)]=model_values[str(p)]=file_sha(p)
    def digest(record):return hashlib.sha256(json.dumps(record,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    return digest(model_values),digest(values)

def snapshot(base,run,root,manifest,payload):
    io_path(root).mkdir(parents=True,exist_ok=False);dependencies=run/'dependencies'
    paths=input_paths(base,manifest);mapping={};refs=deepcopy(manifest.get('artifact_refs',{}))
    for name,p in paths.items():
        target=dependencies/'input'/name;io_path(target.parent).mkdir(parents=True,exist_ok=True);shutil.copy2(io_path(p),io_path(target))
        if file_sha(p)!=file_sha(target):raise RuntimeError('Input changed during submission snapshot: '+str(p))
    for index,source in enumerate(template_sources(manifest,payload,paths)):
        destination=dependencies/'model'/'templates'/str(index)
        before={str(p.relative_to(source)):file_sha(p) for p in source.rglob('*') if io_path(p).is_file() and p.suffix.lower() in {'.csv','.json','.m'}}
        io_path(destination).mkdir(parents=True,exist_ok=True)
        for relative,digest in before.items():
            target=destination/relative;io_path(target.parent).mkdir(parents=True,exist_ok=True);shutil.copy2(io_path(source/relative),io_path(target))
            if file_sha(source/relative)!=digest or file_sha(target)!=digest:raise RuntimeError('Template changed during submission snapshot')
        mapping[str(source.resolve())]=str(destination.resolve())
    case=Path(manifest.get('case_json') or '')
    if io_path(case).is_file():
        from abaqus_workflow.multitower_case import MultiTowerConfig
        record=MultiTowerConfig.from_json(str(case)).to_dict()
        for template in record.get('templates',{}).values():template['static_dir']=mapping[str(Path(template['static_dir']).resolve())]
        record['output_dir']=str((root/'model').resolve())
        target=dependencies/'model'/'case_snapshot.json';write_json(target,record)
        # Workers derive output directories from case_json.parent. The consumed
        # case must therefore be a working copy, never the frozen dependency.
        working=root/'model'/'case_snapshot.json';write_json(working,record)
        manifest['case_json']=str(working.resolve())
    # The load directory is chosen only through its typed pointer, never by mtime.
    for kind,field,folder in [('wind','last_wind_dir','wind'),('seismic','last_seismic_dir','seismic_histories'),('wind_velocity','last_wind_velocity_dir','wind_velocity')]:
        stage=payload.get('generation_stage')
        if stage=='velocity' or (stage=='force' and kind!='wind_velocity'):continue
        if not stage and kind=='wind_velocity':continue
        text=manifest.get(field)
        if text and io_path(Path(text)).is_dir():
            source=Path(text).resolve();destination=dependencies/'load_refs'/folder
            shutil.copytree(io_path(source),io_path(destination),ignore=shutil.ignore_patterns('*.odb','*.sim','*.prt','*.lck'))
            mapping[str(source)]=str((root/'loads'/folder).resolve())
            shutil.copytree(io_path(destination),io_path(root/'loads'/folder))
            manifest[field]=mapping[str(source)]
    # Equivalent-point-only state, an explicit INP or CFD file, and an imported
    # earthquake job are dependencies even before a load is registered.
    for field in ['last_geometry_force_points','last_force_points','last_wind_force_points','last_wind_force_record','last_wind_force_context','last_wind_velocity_manifest','wind_inp','static_inp','last_analysis_inp','last_uploaded_inp','last_load_point_config']:
        stage=payload.get('generation_stage')
        if stage and field in ('last_wind_force_record','last_wind_force_points','last_wind_force_context','wind_inp','last_analysis_inp','last_uploaded_inp'):continue
        if stage=='velocity' and field=='last_wind_velocity_manifest':continue
        text=manifest.get(field)
        if not text or not io_path(Path(text)).is_file():continue
        source=Path(text).resolve()
        matched=next((Path(target)/source.relative_to(Path(origin)) for origin,target in mapping.items() if source.is_relative_to(Path(origin))),None)
        if matched is None:
            destination=dependencies/'load_refs'/field;io_path(destination).mkdir(parents=True,exist_ok=True)
            shutil.copy2(io_path(source),io_path(destination/source.name))
            for suffix in ['.fragments.jsonl','.model_manifest.json','.portable.json']:
                sidecar=source.with_suffix(suffix)
                if io_path(sidecar).is_file():shutil.copy2(io_path(sidecar),io_path(destination/sidecar.name))
            target=root/'loads'/field;shutil.copytree(io_path(destination),io_path(target))
            matched=target/source.name;mapping[str(source.parent)]=str(target.resolve())
        manifest[field]=str(matched.resolve())
    job=payload.get('job_id')
    if job:
        from ..main import seismic
        source=(seismic.OUTPUT_DIR/str(job)).resolve()
        if not source.is_relative_to(seismic.OUTPUT_DIR.resolve()) or not io_path(source).is_dir():raise ValueError('Earthquake dependency job not found')
        target=dependencies/'load_refs'/'earthquake_job';shutil.copytree(io_path(source),io_path(target))
        mapping[str(source)]=str(target.resolve())
    frozen_cfd = None
    cfd = payload.get('cfd_file') or manifest.get('last_cfd_file') or {}
    saved = cfd.get('saved_path') or cfd.get('path') if isinstance(cfd,dict) else ''
    if saved:
        source = (base / saved).resolve()
        if not source.is_relative_to((base/'input/cfd_wind').resolve()):
            raise ValueError('CFD file must be inside the project cfd_wind directory')
        if not io_path(source).is_file():raise FileNotFoundError(source)
        target = dependencies/'load_refs/cfd'/source.name
        io_path(target.parent).mkdir(parents=True,exist_ok=True);shutil.copy2(io_path(source),io_path(target))
        frozen_cfd = target
        mapping[str(source)] = str((root/'input/cfd_wind'/source.name).resolve())
    for field in ['inp_file','case_file']:
        item=payload.get(field);text=item.get('saved_path') if isinstance(item,dict) else item
        if text and isinstance(text,str) and io_path(Path(text)).is_file():
            source=Path(text).resolve();target=dependencies/'load_refs'/'request_files'/source.name
            io_path(target.parent).mkdir(parents=True,exist_ok=True);shutil.copy2(io_path(source),io_path(target));mapping[str(source)]=str(target.resolve())
    if (io_path(dependencies/'input')).is_dir():shutil.copytree(io_path(dependencies/'input'),io_path(root/'input'))
    else:(io_path(root/'input')).mkdir()
    if frozen_cfd is not None:
        target = root/'input/cfd_wind'/frozen_cfd.name
        io_path(target.parent).mkdir(parents=True,exist_ok=True);shutil.copy2(io_path(frozen_cfd),io_path(target))
    # Input assignments refer to the private copied history, not the public run.
    p=root/'input'/'seismic_loading_config.json'
    settings=read_json(p,{})
    for row in settings.get('assignments',[]):
        source=(base/str(row.get('file_path',''))).resolve()
        target=next((Path(dest)/source.relative_to(Path(origin)) for origin,dest in mapping.items() if source.is_relative_to(Path(origin))),None)
        if target is not None:row['file_path']=str(target.relative_to(root))
    if settings:write_json(p,settings)
    manifest['module_input_paths']={}
    write_json(root/'manifest.json',manifest)
    files=[dict(path=str(p.relative_to(run)).replace('\\','/'),sha256=file_sha(p),size=io_path(p).stat().st_size) for p in sorted(dependencies.rglob('*')) if io_path(p).is_file()]
    write_json(run/'dependency_manifest.json',dict(schema_version=3,freeze_stage='submission',source_artifact_refs=refs,path_map=mapping,files=files,content_hash=hashlib.sha256(json.dumps(files,sort_keys=True).encode()).hexdigest()))
    return {p.name:file_sha(p) for p in (root/'input').glob('*.json')},mapping
