"""A task sees a private project snapshot; public state stores artifact pointers."""
from contextvars import ContextVar
from contextlib import contextmanager
from pathlib import Path

_execution = ContextVar("tls_task_execution", default=None)

def execution_root(project_id):
    record = _execution.get()
    return record[1] if record and record[0] == project_id else None

def frozen_path(path):
    path=Path(path).resolve();record=_execution.get()
    if record and len(record)>2:
        for source,target in record[2].items():
            try:return Path(target)/path.relative_to(Path(source))
            except ValueError:pass
    return path

def snapshot_active():
    return _execution.get() is not None

@contextmanager
def task_execution(project_id, root, path_map=None):
    token = _execution.set((project_id, root, path_map or {}))
    try:
        yield
    finally:
        _execution.reset(token)
