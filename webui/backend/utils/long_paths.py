"""Windows extended paths for I/O only; persisted artifact paths stay canonical."""
import os
from pathlib import Path

def io_path(path):
    path=Path(path)
    if os.name!='nt':return path
    value=str(path.absolute())
    if value.startswith('\\\\?\\'):return path
    return Path('\\\\?\\UNC\\'+value[2:] if value.startswith('\\\\') else '\\\\?\\'+value)
