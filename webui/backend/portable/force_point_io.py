from ..utils.long_paths import io_path
"""Version 3 point CSV plus hash-checked JSONL mapping/fragment sidecar.

The CSV is a plotting index. Fragment and large nodal mappings are not CSV cells.
Legacy inline cells are bounded to 16 MiB and the process CSV limit is restored.
"""
import csv
import hashlib
import json
import threading
from contextlib import contextmanager
from pathlib import Path

LEGACY_FIELD_LIMIT = 16 * 1024 * 1024
_CSV_LOCK = threading.RLock()
SIDECAR_FIELDS = ['point_schema_version','fragment_file','fragment_sha256','fragment_count','node_count']

def file_sha(path):
    digest=hashlib.sha256()
    with io_path(Path(path)).open('rb') as stream:
        for chunk in iter(lambda:stream.read(1024*1024),b''):digest.update(chunk)
    return digest.hexdigest()

@contextmanager
def csv_reader(path):
    with _CSV_LOCK:
        old=csv.field_size_limit()
        try:
            csv.field_size_limit(LEGACY_FIELD_LIMIT)
            with io_path(Path(path)).open('r',encoding='utf-8-sig',newline='') as stream:
                yield csv.DictReader(stream)
        finally:csv.field_size_limit(old)

def write_points(path, points, fields):
    path=Path(path);io_path(path.parent).mkdir(parents=True,exist_ok=True)
    sidecar=path.with_suffix('.fragments.jsonl')
    with io_path(sidecar).open('w',encoding='utf-8',newline='\n') as stream:
        for index,point in enumerate(points,1):
            labels=point.get('node_labels') or [int(v) for v in str(point.get('slave_labels') or point.get('node_label') or '').replace(';',' ').split()]
            stream.write(json.dumps({'point_id':int(point.get('PointID',index)), 'node_labels':labels,
                         'node_weights':point.get('node_weights',{}),'fragments':point.get('fragments',[])},ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n')
    digest=file_sha(sidecar)
    columns=list(dict.fromkeys(list(fields)+SIDECAR_FIELDS))
    with io_path(path).open('w',encoding='utf-8-sig',newline='') as stream:
        writer=csv.DictWriter(stream,fieldnames=columns,extrasaction='ignore');writer.writeheader()
        for index,point in enumerate(points,1):
            labels=point.get('node_labels',[])
            text=point.get('slave_labels') or ';'.join(map(str,labels))
            writer.writerow({**point,'slave_labels':text if len(text)<=4096 else '',
                'node_weights_json':'','fragments_json':'','point_schema_version':3,'fragment_file':sidecar.name,
                'fragment_sha256':digest,'fragment_count':len(point.get('fragments',[])),'node_count':len(labels)})
    return path

def read_points(path, include_fragments=True):
    path=Path(path)
    with csv_reader(path) as reader:rows=[dict(row) for row in reader]
    sidecars={}
    for index,row in enumerate(rows,1):
        row['fragment_count']=int(row.get('fragment_count') or 0)
        name=row.get('fragment_file')
        if name and include_fragments:
            source=(path.parent/name).resolve()
            if source.parent!=path.parent.resolve():raise ValueError('Fragment sidecar must be adjacent to point CSV')
            if name not in sidecars:
                if not io_path(source).is_file() or file_sha(source)!=row.get('fragment_sha256'):raise ValueError('Fragment sidecar SHA256 mismatch or missing file')
                with io_path(source).open(encoding='utf-8') as stream:sidecars[name]=[json.loads(line) for line in stream]
                if len(sidecars[name])!=len(rows):raise ValueError('Fragment sidecar point count mismatch')
            item=sidecars[name][index-1]
            if int(item['point_id'])!=int(row.get('PointID') or index) or len(item['fragments'])!=row['fragment_count']:raise ValueError('Fragment sidecar point identity/count mismatch')
            row.update(node_labels=item['node_labels'],node_weights=item['node_weights'],fragments=item['fragments'])
        elif include_fragments:
            row['fragments']=json.loads(row.get('fragments_json') or '[]')
            row['fragment_count']=len(row['fragments'])
        else:
            row['fragments']=[]
            # Preview never loads sidecar fragments; legacy large text is dropped.
        row.pop('fragments_json',None)
    return rows
