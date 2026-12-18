from __future__ import annotations

import runpy
import sys
from pathlib import Path


def _dispatch_python_script() -> bool:
    if len(sys.argv) < 2:
        return False
    script = Path(sys.argv[1])
    if script.suffix.lower() != ".py":
        return False
    if not script.is_absolute():
        script = (Path.cwd() / script).resolve()
    if not script.is_file():
        return False
    root = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else Path.cwd()
    for item in (str(root), str(script.parent)):
        if item not in sys.path:
            sys.path.insert(0, item)
    sys.argv = [str(script), *sys.argv[2:]]
    runpy.run_path(str(script), run_name="__main__")
    return True


if __name__ == "__main__":
    if not _dispatch_python_script():
        from webui.backend.utils.portable_package import ensure_data_root
        ensure_data_root()
        if "--web" in sys.argv:
            from webui.backend.main import main
        else:
            from webui.backend.desktop import main
        main()
