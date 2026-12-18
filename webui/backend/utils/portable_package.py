"""Relocate a clean portable data package without changing numerical records."""
from pathlib import Path
from contextlib import contextmanager
import hashlib,json,os,re
from .long_paths import io_path
from .transactions import file_transaction


@contextmanager
def _relocation_lock(root):
    if os.name!='nt':
        with file_transaction(root/'web_projects/.locks/portable_relocation.lock'):yield
        return
    import ctypes
    from ctypes import wintypes
    kernel=ctypes.WinDLL('kernel32',use_last_error=True)
    kernel.CreateMutexW.argtypes=[wintypes.LPVOID,wintypes.BOOL,wintypes.LPCWSTR];kernel.CreateMutexW.restype=wintypes.HANDLE
    kernel.WaitForSingleObject.argtypes=[wintypes.HANDLE,wintypes.DWORD];kernel.WaitForSingleObject.restype=wintypes.DWORD
    kernel.ReleaseMutex.argtypes=[wintypes.HANDLE];kernel.CloseHandle.argtypes=[wintypes.HANDLE]
    key=hashlib.sha256(os.path.normcase(str(root)).encode()).hexdigest()
    handle=kernel.CreateMutexW(None,False,'Local\\TLS-FYP-Relocate-'+key)
    if not handle:raise ctypes.WinError(ctypes.get_last_error())
    acquired=False
    try:
        code=kernel.WaitForSingleObject(handle,0xFFFFFFFF)
        if code not in (0,128):raise RuntimeError('Cannot acquire portable relocation lock')
        acquired=True;yield
    finally:
        if acquired:kernel.ReleaseMutex(handle)
        kernel.CloseHandle(handle)


def _read(path):
    return json.loads(io_path(path).read_text(encoding='utf-8-sig'))


def _save(path,data,preserve_time=True):
    path=io_path(path);stat=path.stat() if path.exists() else None
    text=json.dumps(data,ensure_ascii=False,indent=2)+'\n'
    if stat and path.read_text(encoding='utf-8-sig')==text:return False
    temporary=path.with_name(path.name+'.relocating');temporary.write_text(text,encoding='utf-8')
    os.replace(temporary,path)
    if stat and preserve_time:os.utime(path,ns=(stat.st_atime_ns,stat.st_mtime_ns))
    return True


def _translate(value,old,new):
    needle=old.replace('\\','/').lower()
    patterns=[(re.compile(re.escape(source)+r'(?=[/\\]|$|[\s\"\'])',re.I),target) for source,target in
              ((old.replace('\\','/'),new.replace('\\','/')),(old.replace('/','\\'),new.replace('/','\\')))]
    def string(s):
        if needle not in s.replace('\\','/').lower():return s
        for pattern,target in patterns:s=pattern.sub(lambda _:target,s)
        return s
    def walk(item):
        if isinstance(item,str):return string(item)
        if isinstance(item,list):return [walk(v) for v in item]
        if isinstance(item,dict):return {string(k):walk(v) for k,v in item.items()}
        return item
    return walk(value)


def model_content(root,base,manifest):
    """Physical inputs, canonicalized independently of installation directory."""
    from ..services.dependency_snapshot import input_paths,template_sources
    root=Path(root).resolve();record={};paths=input_paths(base,manifest)
    files={name:path for name,path in paths.items() if name in ('model_config.json','terrain_config.json')}
    case=Path(manifest.get('case_json') or '')
    if io_path(case).is_file():files['case_json']=case
    for directory in template_sources(manifest,{},paths):
        for path in directory.rglob('*'):
            if io_path(path).is_file() and path.suffix.lower() in ('.csv','.json','.m'):
                key=str(path.resolve()).replace(str(root),'<ROOT>');files[key]=path
    for key,path in files.items():
        if path.suffix.lower()=='.json':
            value=_translate(_read(path),str(root),'<ROOT>')
            data=json.dumps(value,sort_keys=True,separators=(',',':'),ensure_ascii=False).encode()
        else:data=io_path(path).read_bytes()
        record[key]=hashlib.sha256(data).hexdigest()
    return hashlib.sha256(json.dumps(record,sort_keys=True).encode()).hexdigest()


def ensure_data_root(root=None):
    from .paths import ROOT_DIR
    root=Path(root or ROOT_DIR).resolve();info_path=root/'PACKAGE_INFO.json'
    if not info_path.is_file():return
    info=_read(info_path);portable=info.get('portable_data',{})
    if portable.get('schema_version')!=1:return
    if portable.get('initialized') and os.path.normcase(portable.get('root',''))==os.path.normcase(str(root)):return
    with _relocation_lock(root):
        info=_read(info_path);portable=info['portable_data'];old=portable['root']
        if portable.get('initialized') and os.path.normcase(old)==os.path.normcase(str(root)):return
        seed=not portable.get('initialized');old_state=portable.get('models',{})
        projects=sorted((root/'web_projects').glob('*/manifest.json'))
        documents={};stats={};contexts={};before_hash={}
        bases=[p.parent for p in projects]
        earthquake=root/'webui/data/earthquake_outputs'
        if earthquake.is_dir():bases.append(earthquake)
        for base in bases:
            for path in base.rglob('*'):
                if path.is_symlink():raise ValueError('Portable package cannot relocate symbolic links')
                if not io_path(path).is_file():continue
                if path.suffix.lower()=='.json':
                    documents[path]=_read(path);stats[path]=io_path(path).stat()
                    contexts[path]=base
        from ..portable.force_point_io import file_sha
        def target(entry,owner):
            raw=entry.get('path') or entry.get('name')
            if not isinstance(raw,str) or not raw:return None
            path=Path(raw)
            if path.is_absolute():candidates=[path]
            else:
                base=contexts[owner];run=next((p for p in owner.parents if p.parent.name=='runs'),None)
                candidates=[base/path] if raw.replace('\\','/').startswith('runs/') else ([run/path] if run and raw.startswith(('dependencies/','artifacts/')) else [owner.parent/path,base/path])
            for value in candidates:
                value=value.resolve()
                if value.is_relative_to(root) and io_path(value).is_file() and value!=owner.resolve():return value
            return None
        def entries(value):
            if isinstance(value,dict):
                if 'sha256' in value and ('path' in value or 'name' in value):yield value
                for v in value.values():yield from entries(v)
            elif isinstance(value,list):
                for v in value:yield from entries(v)
        eligible={};hash_entries={};pending=set()
        # Record eligibility before replacing path text. Relocation must never
        # relabel user-modified numerical data as an intact historical snapshot.
        def relocate(value):
            mapped=_translate(value,str(Path(old)/'webui_outputs'),str(earthquake))
            return _translate(mapped,old,str(root))
        for owner,data in documents.items():
            mapped=relocate(data);documents[owner]=mapped
            if mapped!=data:pending.add(owner)
            hash_entries[owner]=list(entries(mapped))
            for entry in hash_entries[owner]:
                path=target(entry,owner)
                if path is not None:
                    if path not in before_hash:before_hash[path]=file_sha(path)
                    eligible[id(entry)]=seed or entry.get('sha256')==before_hash[path]
        for path in pending:_save(path,documents[path])
        pending.clear()
        # Copy-only text summaries may also carry output paths; force and
        # acceleration matrices have no installation paths and remain byte exact.
        for base in bases:
            for path in base.rglob('*.csv'):
                raw=io_path(path).read_text(encoding='utf-8-sig')
                moved=relocate(raw)
                if moved!=raw:
                    stat=io_path(path).stat();bom=io_path(path).read_bytes().startswith(b'\xef\xbb\xbf')
                    io_path(path).write_text(moved,encoding='utf-8-sig' if bom else 'utf-8')
                    os.utime(io_path(path),ns=(stat.st_atime_ns,stat.st_mtime_ns))
        from ..services.dependency_snapshot import fingerprint
        models={}
        for manifest_path in projects:
            data=documents[manifest_path];base=manifest_path.parent;pid=data['project_id']
            content=model_content(root,base,data);revision,_=fingerprint(base,data,{},'model_check')
            previous=old_state.get(pid,{})
            if content==previous.get('content_signature'):
                previous_revision=previous.get('revision')
                def revisions(value):
                    changed=False
                    if isinstance(value,dict):
                        for key,item in value.items():
                            if key in ('model_revision','current_model_revision') and item==previous_revision:
                                value[key]=revision;changed=changed or item!=revision
                            else:changed=revisions(item) or changed
                    elif isinstance(value,list):
                        for item in value:changed=revisions(item) or changed
                    return changed
                for path,doc in documents.items():
                    if contexts[path]==base and revisions(doc):pending.add(path)
            models[pid]=dict(content_signature=content,revision=revision)
        # JSON snapshots reference earlier snapshots. Refresh from the leaves
        # until all recorded sizes and digests agree with the relocated files.
        cache={}
        for iteration in range(32):
            changed=False
            for owner,data in sorted(documents.items(),key=lambda pair:(pair[0].name=='manifest.json',-len(pair[0].parts))):
                dirty=owner in pending
                for entry in hash_entries[owner]:
                    path=target(entry,owner)
                    if path is None or not eligible.get(id(entry),seed):continue
                    stat=io_path(path).stat();signature=(stat.st_size,stat.st_mtime_ns)
                    cached=cache.get(path)
                    if not cached or cached[0]!=signature:cache[path]=(signature,file_sha(path))
                    changes={'sha256':cache[path][1]}
                    if 'size' in entry:changes['size']=stat.st_size
                    if 'mtime_ns' in entry:changes['mtime_ns']=stat.st_mtime_ns
                    if any(entry.get(k)!=v for k,v in changes.items()):entry.update(changes);dirty=True
                if owner.name=='dependency_manifest.json' and isinstance(data.get('files'),list):
                    digest=hashlib.sha256(json.dumps(data['files'],sort_keys=True).encode()).hexdigest()
                    if data.get('content_hash')!=digest:data['content_hash']=digest;dirty=True
                if dirty and _save(owner,data):cache.pop(owner,None);changed=True
            pending.clear()
            if not changed:break
        else:raise RuntimeError('Portable metadata contains circular file hashes')
        portable.update(root=str(root),initialized=True,models=models)
        info['portable_data']=portable;_save(info_path,info,False)
