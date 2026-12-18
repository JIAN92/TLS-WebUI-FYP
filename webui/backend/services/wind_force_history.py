"""Read only the selected immutable force result; graph decimation is display-only."""
from pathlib import Path
import math
from ..utils.long_paths import io_path
from ..portable.force_point_io import read_points

def force_history(base,manifest,task_id='',point=1):
    tasks=[t for t in manifest.get('tasks',[]) if t.get('task_type')=='load_wind' and t.get('status')=='success']
    if task_id:tasks=[t for t in tasks if t['task_id']==task_id]
    if not tasks:raise ValueError('Generate wind-force histories before viewing forces')
    task=max(tasks,key=lambda t:(t.get('end_time',''),t['task_id']))
    files=task.get('output',{}).get('force_files') or task.get('output',{}).get('wind_files') or {}
    def inside(key):
        path=Path(files.get(key,''))
        if not path.is_absolute():path=base/path
        path=path.resolve()
        if not path.is_relative_to(base) or not io_path(path).is_file():raise ValueError('Wind-force result is missing')
        entry=next((f for f in task.get('artifacts',{}).get('files',[]) if (base/f['path']).resolve()==path),None)
        stat=io_path(path).stat()
        if not entry or stat.st_size!=entry['size'] or stat.st_mtime_ns!=entry['mtime_ns']:raise ValueError('Wind-force result was modified after generation')
        return path
    record=inside('fvec_applied_txt');points=read_points(io_path(inside('force_points_csv')),include_fragments=False)
    if not 1<=point<=len(points):raise ValueError('Invalid force point index')
    times=[];vectors=[]
    with io_path(record).open(encoding='utf-8-sig') as stream:
        next(stream)
        for line in stream:
            cells=line.strip().split(',')
            if len(cells)!=1+3*len(points):raise ValueError('Wind-force history does not match point mapping')
            t=float(cells[0]);start=1+3*(point-1);values=[float(v) for v in cells[start:start+3]]
            if not all(math.isfinite(v) for v in (t,*values)) or times and t<=times[-1]:raise ValueError('Invalid force history values or time grid')
            times.append(t);vectors.append(values)
    stride=max(1,math.ceil(len(times)/4000));indices=list(range(0,len(times),stride))
    if indices[-1]!=len(times)-1:indices.append(len(times)-1)
    return dict(task_id=task['task_id'],unit='N',quantity='wind_force',point_index=point,
        points=[dict(id=i+1,label='P'+str(i+1)+' · '+str(p.get('name') or p.get('object_name') or p.get('type_name') or '')) for i,p in enumerate(points)],
        time=[times[i] for i in indices],forces=[vectors[i] for i in indices],sample_count=len(times),
        source_velocity_task_id=(task.get('output',{}).get('source_velocity_ref') or {}).get('task_id','legacy_combined'))
