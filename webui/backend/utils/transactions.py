"""Atomic JSON storage and reentrant cross-process project transactions."""
import contextlib
import functools
import os
import threading
from pathlib import Path

_guard = threading.Lock()
_locks = {}
_held = threading.local()

@contextlib.contextmanager
def file_transaction(path):
    path = Path(path).resolve()
    key = str(path)
    with _guard:
        lock = _locks.setdefault(key, threading.RLock())
    with lock:
        held = getattr(_held, "paths", {})
        if key in held:
            yield
            return
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a+b") as stream:
            if stream.tell() == 0:
                stream.write(b"0")
                stream.flush()
            stream.seek(0)
            if os.name == "nt":
                import msvcrt
                msvcrt.locking(stream.fileno(), msvcrt.LK_LOCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_EX)
            held[key] = True
            _held.paths = held
            try:
                yield
            finally:
                held.pop(key)
                stream.seek(0)
                if os.name == "nt":
                    msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
                else:
                    fcntl.flock(stream, fcntl.LOCK_UN)

def project_transaction(function):
    @functools.wraps(function)
    def wrapped(project_id, *args, **kwargs):
        from ..services.project_service import PROJECTS_DIR, project_dir
        # Validate before resolving the lock filename; locks outlive project deletion.
        project_dir(project_id)
        with file_transaction(PROJECTS_DIR / ".locks" / (str(project_id) + ".lock")):
            return function(project_id, *args, **kwargs)
    return wrapped
