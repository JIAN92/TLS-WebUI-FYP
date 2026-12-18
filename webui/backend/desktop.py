"""Windows desktop host. Numerical services and project formats remain shared."""
from __future__ import annotations

import ctypes
import base64
from ctypes import wintypes
import hashlib
import json
import logging
import os
from pathlib import Path
import threading
import time
import uuid
from urllib.parse import urljoin, urlparse

from .utils.paths import ROOT_DIR

TITLE = 'TLS FYP Desktop'
ACTIVE = {'queued','running','pending','in_progress'}

def _read(path):
    try: return json.loads(path.read_text(encoding='utf-8'))
    except (OSError, ValueError): return {}

def _write(path, data):
    tmp=path.with_suffix('.tmp')
    tmp.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
    os.replace(tmp,path)

class Instance:
    """One window owner per project root, including during initial startup."""
    def __init__(self, directory):
        self.directory=directory
        self.handle=None
        self.owner=False

    def acquire(self):
        kernel=ctypes.WinDLL('kernel32',use_last_error=True)
        kernel.CreateMutexW.argtypes=[wintypes.LPVOID,wintypes.BOOL,wintypes.LPCWSTR]
        kernel.CreateMutexW.restype=wintypes.HANDLE
        self.kernel=kernel
        key=hashlib.sha256(os.path.normcase(str(ROOT_DIR)).encode()).hexdigest()
        self.handle=kernel.CreateMutexW(None,False,'Local\\TLS-FYP-Desktop-'+key)
        if not self.handle: raise ctypes.WinError(ctypes.get_last_error())
        self.owner=ctypes.get_last_error()!=183
        return self.owner

    def focus_existing(self):
        user=ctypes.windll.user32
        user.IsWindow.argtypes=[wintypes.HWND]
        user.GetWindowThreadProcessId.argtypes=[wintypes.HWND,ctypes.POINTER(wintypes.DWORD)]
        user.ShowWindow.argtypes=[wintypes.HWND,ctypes.c_int]
        user.SetForegroundWindow.argtypes=[wintypes.HWND]
        for _ in range(100):
            state=_read(self.directory/'instance.json'); hwnd=state.get('hwnd',0)
            pid=wintypes.DWORD()
            if hwnd and user.IsWindow(hwnd):
                user.GetWindowThreadProcessId(hwnd,ctypes.byref(pid))
                if pid.value==state.get('pid'):
                    if user.IsIconic(wintypes.HWND(hwnd)): user.ShowWindow(hwnd,9)
                    user.SetForegroundWindow(hwnd)
                    return True
            time.sleep(.1)
        return False

    def close(self):
        if self.owner:
            (self.directory/'instance.json').unlink(missing_ok=True)
        if self.handle:
            self.kernel.CloseHandle.argtypes=[wintypes.HANDLE]
            self.kernel.CloseHandle(self.handle); self.handle=None

class Bridge:
    def __init__(self,host): self._host=host
    def open_document(self,value): return self._host.open_document(value)
    def set_language(self,language): return self._host.set_language(language)
    def save_file(self,name,content): return self._host.save_file(name,content)

class Desktop:
    def __init__(self, webview, directory, server, url):
        self.webview=webview; self.directory=directory; self.server=server; self.url=url
        self.window=None; self.children=[]; self.language='zh-CN'
        self.last_size=(1440,960); self.maximized=False
        self._saving=0

    def save_file(self,name,content):
        filename=Path(str(name).replace('\\','/')).name
        if not filename or len(content)>180_000_000: raise ValueError('Invalid export')
        data=base64.b64decode(content,validate=True)
        self._saving+=1
        try:
            selected=self.window.create_file_dialog(self.webview.FileDialog.SAVE,save_filename=filename)
            if not selected:return False
            target=Path(selected[0] if isinstance(selected,(tuple,list)) else selected)
            temporary=target.with_name('.'+target.name+'.'+uuid.uuid4().hex+'.tmp')
            try:
                temporary.write_bytes(data);os.replace(temporary,target)
            finally:temporary.unlink(missing_ok=True)
            return True
        finally:self._saving-=1

    def open_document(self, value):
        target=urljoin(self.url+'/',str(value))
        if urlparse(target).netloc!=urlparse(self.url).netloc or urlparse(target).scheme!='http':
            raise ValueError('Only application documents can be opened in this window')
        window=self.webview.create_window(TITLE+' — '+('帮助' if self.language!='en' else 'Help'),target,
            width=1100,height=850,min_size=(680,480),text_select=True,zoomable=True)
        self.children.append(window)
        return True

    def set_language(self, language):
        if language in ('zh-CN','zh-TW','en'): self.language=language

    def shown(self):
        hwnd=int(self.window.native.Handle.ToInt64())
        _write(self.directory/'instance.json',dict(hwnd=hwnd,pid=os.getpid(),url=self.url))

    def resized(self, width, height):
        if not self.maximized and width>=680 and height>=480: self.last_size=(int(width),int(height))

    def closing(self):
        from .services.command_runner import TASKS, TASK_LOCK
        with TASK_LOCK:
            active=any(t.get('status') in ACTIVE for t in TASKS.values())
        # Earthquake jobs are managed separately from the project task pool.
        from .main import seismic
        jobs=getattr(seismic,'JOBS',{})
        with seismic.JOBS_LOCK:
            active=active or any(t.get('status') in ACTIVE for t in list(jobs.values()) if isinstance(t,dict))
        active=active or self._saving>0
        if active:
            texts={
                'en':'A task is running. Close the application after it finishes.',
                'zh-TW':'任務正在執行，完成後才能關閉應用程式。',
                'zh-CN':'任务正在执行，完成后才能关闭应用程序。'}
            ctypes.windll.user32.MessageBoxW(None,texts[self.language],TITLE,0x40)
            return False
        _write(self.directory/'window.json',dict(width=self.last_size[0],height=self.last_size[1],maximized=self.maximized))
        for child in list(self.children):
            try: child.destroy()
            except Exception: logging.exception('Closing document window')

def main():
    directory=ROOT_DIR/'.desktop'; directory.mkdir(parents=True,exist_ok=True)
    logging.basicConfig(filename=directory/'desktop.log',encoding='utf-8',level=logging.INFO,
        format='%(asctime)s %(levelname)s %(message)s',force=True)
    instance=Instance(directory); server=None; serving=False
    try:
        if not instance.acquire():
            if not instance.focus_existing():
                ctypes.windll.user32.MessageBoxW(None,'应用正在启动，请稍后重试。\nThe application is starting. Retry shortly.',TITLE,0x40)
            return
        import webview
        from .main import select_local_server
        # Use a private local server; the desktop host never starts a browser.
        server,url=select_local_server('127.0.0.2',int(os.environ.get('TLS_WEBUI_PORT','8782')),20)
        if server is None:
            raise RuntimeError('An existing service owns this data root. Close it before starting the desktop application.')
        from .services.task_execution_service import recover_interrupted
        recover_interrupted()
        threading.Thread(target=server.serve_forever,daemon=True,name='tls-desktop-http').start()
        serving=True
        webview.settings['ALLOW_DOWNLOADS']=True
        webview.settings['OPEN_EXTERNAL_LINKS_IN_BROWSER']=True
        # Optional bundled fixed runtime; otherwise use the system WebView2 runtime.
        runtime=ROOT_DIR/'WebView2Runtime'
        if (runtime/'msedgewebview2.exe').is_file(): webview.settings['WEBVIEW2_RUNTIME_PATH']=str(runtime)
        debug_port=os.environ.get('TLS_DESKTOP_DEBUG_PORT')
        if debug_port: webview.settings['REMOTE_DEBUGGING_PORT']=int(debug_port)
        state=_read(directory/'window.json'); host=Desktop(webview,directory,server,url)
        width=max(680,min(int(state.get('width',1440)),2400)); height=max(480,min(int(state.get('height',960)),1600))
        host.window=webview.create_window(TITLE,url,js_api=Bridge(host),width=width,height=height,min_size=(680,480),
            maximized=bool(state.get('maximized',False)),text_select=True,zoomable=True)
        host.window.events.shown+=host.shown
        host.window.events.resized+=host.resized
        host.window.events.maximized+=lambda: setattr(host,'maximized',True)
        host.window.events.restored+=lambda: setattr(host,'maximized',False)
        host.window.events.closing+=host.closing
        host.last_size=(width,height);host.maximized=bool(state.get('maximized',False))
        logging.info('Desktop started; root=%s; url=%s',ROOT_DIR,url)
        webview.start(gui='edgechromium',private_mode=False,storage_path=str(directory/'profile'),debug=False)
    except Exception as exc:
        logging.exception('Desktop startup failed')
        ctypes.windll.user32.MessageBoxW(None,
            '桌面应用无法启动 / Desktop startup failed\n\n'+str(exc)+'\n\n'
            '需要 Microsoft Edge WebView2 Runtime。\nRequires Microsoft Edge WebView2 Runtime.\n'
            '日志 / Log: '+str(directory/'desktop.log'),TITLE,0x10)
        raise
    finally:
        if server:
            if serving: server.shutdown()
            server.server_close()
        instance.close()
        logging.info('Desktop stopped')
