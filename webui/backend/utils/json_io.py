from __future__ import annotations
from .long_paths import io_path

import json
import os
import tempfile
import time
from pathlib import Path
from typing import Any


def read_json(path: Path, default: Any = None) -> Any:
    for attempt in range(8):
        try:
            return json.loads(io_path(path).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return default
        except PermissionError as error:
            if os.name != 'nt' or getattr(error, 'winerror', None) not in (None, 5, 32, 33) or attempt == 7:raise
            time.sleep(min(.005 * 2**attempt, .1))


def write_json(path: Path, data: Any) -> None:
    path=Path(path)
    if isinstance(data,dict) and (path.name.endswith("_config.json") or path.name in ("manifest.json","request.json","normalized_config.json","result_manifest.json","model_snapshot.json")):
        version=int(data.get("schema_version",2))
        if version not in (1,2,3):
            raise ValueError("Unsupported persisted schema_version: "+str(version))
        data.setdefault("schema_version",version)
    io_path(path.parent).mkdir(parents=True, exist_ok=True)
    content = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False)
    descriptor, temporary = tempfile.mkstemp(prefix="." + path.name + ".", suffix=".tmp", dir=str(io_path(path.parent)))
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        for attempt in range(8):
            try:
                os.replace(temporary,io_path(path))
                break
            except PermissionError as error:
                # Windows readers/antivirus may momentarily deny delete-sharing.
                # Keep atomic replacement; never fall back to truncating JSON.
                if os.name!='nt' or getattr(error,'winerror',None) not in (5,32,33) or attempt==7:raise
                time.sleep(min(.005*2**attempt,.1))
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)

