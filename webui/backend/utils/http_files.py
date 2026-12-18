from .long_paths import io_path
"""Validated RFC 5987 file headers and bounded-memory streaming."""
import mimetypes
import re
from urllib.parse import quote

def headers(path, disposition="attachment"):
    if disposition not in ("attachment","inline"):
        raise ValueError("Invalid file disposition")
    fallback=re.sub(r"[^A-Za-z0-9._-]","_",path.name)[:160] or "download"
    encoded=quote(path.name,safe="")
    result={"Content-Type":mimetypes.guess_type(str(path))[0] or "application/octet-stream",
            "Content-Length":str(io_path(path).stat().st_size),"Cache-Control":"no-store",
            "Content-Disposition":disposition+'; filename="'+fallback+'"; filename*=UTF-8\'\''+encoded}
    for key,value in result.items():
        if "\r" in value or "\n" in value:
            raise ValueError("Invalid HTTP header")
        value.encode("latin-1")
    return result

def send_file(handler,path,disposition="inline"):
    values=headers(path,disposition)
    # Open before starting the response so a missing/inaccessible file is a single error.
    with io_path(path).open("rb") as stream:
        handler.send_response(200)
        for name,value in values.items():
            handler.send_header(name,value)
        handler.end_headers()
        try:
            for chunk in iter(lambda:stream.read(1024*1024),b""):
                handler.wfile.write(chunk)
        except (BrokenPipeError,ConnectionResetError):
            return
