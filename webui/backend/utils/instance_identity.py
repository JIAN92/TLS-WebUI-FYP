import hashlib
import os
import uuid
from .paths import ROOT_DIR

APPLICATION_ID = "tls-tower-line-webui"
INSTANCE_ID = uuid.uuid4().hex

def identity(build_id, edition):
    normalized=os.path.normcase(str(ROOT_DIR.resolve()))
    return {"application_id":APPLICATION_ID,"build_id":build_id,"edition":edition,
            "normalized_root":normalized,"data_root_id":hashlib.sha256(normalized.encode("utf-8")).hexdigest(),"instance_id":INSTANCE_ID}

def compatible(actual, expected):
    return isinstance(actual,dict) and all(actual.get(k)==expected[k] for k in ("application_id","build_id","edition","data_root_id"))
