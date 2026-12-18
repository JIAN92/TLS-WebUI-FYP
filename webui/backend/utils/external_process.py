from __future__ import annotations

import ctypes
import os
import subprocess
import sys
import threading
import time
from pathlib import Path


_WINDOWS_DLL_LOCK = threading.RLock()


def _inside(path_text: str, root: Path) -> bool:
    try:
        path = Path(path_text).resolve()
    except (OSError, ValueError):
        return False
    return path == root or root in path.parents


def external_process_environment(overrides: dict[str, str] | None = None) -> dict[str, str]:
    """Return an environment that does not expose PyInstaller runtime files to external tools."""
    env = os.environ.copy()
    bundle_text = str(getattr(sys, "_MEIPASS", "") or "").strip()
    if bundle_text:
        bundle_dir = Path(bundle_text).resolve()
        path_entries = []
        for entry in env.get("PATH", "").split(os.pathsep):
            if entry and not _inside(entry, bundle_dir):
                path_entries.append(entry)
        env["PATH"] = os.pathsep.join(path_entries)
        for name in ("PYTHONHOME", "PYTHONPATH"):
            value = str(env.get(name, "") or "")
            if value and any(_inside(item, bundle_dir) for item in value.split(os.pathsep) if item):
                env.pop(name, None)
    env.pop("_MEIPASS2", None)
    for name in list(env):
        if name.startswith("_PYI_"):
            env.pop(name, None)
    if overrides:
        env.update({str(key): str(value) for key, value in overrides.items()})
    return env


def _get_windows_dll_directory(kernel32) -> str:
    size = int(kernel32.GetDllDirectoryW(0, None))
    if size <= 0:
        return ""
    buffer = ctypes.create_unicode_buffer(size + 1)
    kernel32.GetDllDirectoryW(len(buffer), buffer)
    return buffer.value


def popen_external(command, **kwargs) -> subprocess.Popen:
    """Launch a non-bundled executable without PyInstaller's private DLL directory."""
    timeout=kwargs.pop("timeout",None)
    cancellation=kwargs.pop("cancellation",None)
    overrides=kwargs.pop("env_overrides",None)
    kwargs.setdefault("env", external_process_environment(overrides))
    if os.name != "nt" or not getattr(sys, "frozen", False):
        process=subprocess.Popen(command, **kwargs)
        return _watch(process,timeout,cancellation)

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.GetDllDirectoryW.argtypes = [ctypes.c_uint32, ctypes.c_wchar_p]
    kernel32.GetDllDirectoryW.restype = ctypes.c_uint32
    kernel32.SetDllDirectoryW.argtypes = [ctypes.c_wchar_p]
    kernel32.SetDllDirectoryW.restype = ctypes.c_int

    with _WINDOWS_DLL_LOCK:
        original = _get_windows_dll_directory(kernel32)
        if not kernel32.SetDllDirectoryW(None):
            raise ctypes.WinError(ctypes.get_last_error())
        try:
            process=subprocess.Popen(command, **kwargs)
            return _watch(process,timeout,cancellation)
        finally:
            restore = original if original else None
            if not kernel32.SetDllDirectoryW(restore):
                raise ctypes.WinError(ctypes.get_last_error())

def _watch(process,timeout,cancellation):
    if timeout is not None and float(timeout)<=0:
        process.kill()
        raise ValueError("External-process timeout must be positive")
    if timeout is None and cancellation is None:
        return process
    deadline=time.monotonic()+float(timeout) if timeout is not None else float("inf")
    def monitor():
        while process.poll() is None:
            reason="cancelled" if cancellation is not None and cancellation.is_set() else "timeout" if time.monotonic()>=deadline else ""
            if reason:
                process.tls_stop_reason=reason
                try:
                    if os.name=="nt":
                        taskkill=Path(os.environ.get("SystemRoot","C:\\Windows"))/"System32"/"taskkill.exe"
                        killer=popen_external([str(taskkill),"/PID",str(process.pid),"/T","/F"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                        killer.wait(timeout=10)
                    else:
                        process.kill()
                except (ImportError,ProcessLookupError):
                    pass
                finally:
                    if process.poll() is None: process.kill()
                return
            time.sleep(.05)
    threading.Thread(target=monitor,daemon=True).start()
    return process

def owner_pid_alive(pid):
    """OS liveness without an optional Python package; unknown access is treated as live."""
    pid=int(pid)
    if pid<=0 or pid>=2**32:return False
    if os.name=="nt":
        kernel=ctypes.WinDLL("kernel32",use_last_error=True)
        kernel.OpenProcess.argtypes=[ctypes.c_uint32,ctypes.c_int,ctypes.c_uint32]
        kernel.OpenProcess.restype=ctypes.c_void_p
        kernel.GetExitCodeProcess.argtypes=[ctypes.c_void_p,ctypes.POINTER(ctypes.c_uint32)]
        kernel.CloseHandle.argtypes=[ctypes.c_void_p]
        handle=kernel.OpenProcess(0x1000,False,pid)
        if not handle:return ctypes.get_last_error()==5
        try:
            result=ctypes.c_uint32()
            return not kernel.GetExitCodeProcess(handle,ctypes.byref(result)) or result.value==259
        finally:kernel.CloseHandle(handle)
    try:os.kill(pid,0);return True
    except ProcessLookupError:return False
    except PermissionError:return True
