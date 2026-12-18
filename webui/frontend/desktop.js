/* Local documents stay in desktop windows; native WebView2 handles file dialogs. */
(() => {
  function ready() {
    if (!window.pywebview?.api) return;
    document.documentElement.dataset.desktop = 'true';
    const api=window.pywebview.api, originalOpen=window.open;
    const internal=value=>{try{const u=new URL(value,location.href);return u.origin===location.origin;}catch{return false;}};
    window.open=function(value,...args){
      if(internal(value)){api.open_document(new URL(value,location.href).href).catch(console.error);return null;}
      return originalOpen.call(window,value,...args);
    };
    document.addEventListener('click',event=>{
      const link=event.target.closest?.('a');
      if(!link)return;
      if(link.download&&link.href.startsWith('blob:')){
        event.preventDefault();
        const filename=link.download;
        fetch(link.href).then(r=>r.blob()).then(blob=>new Promise((resolve,reject)=>{
          const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(blob);
        })).then(content=>api.save_file(filename,content)).catch(error=>{
          console.error(error);alert(languageText('保存失败：','Save failed: ','儲存失敗：')+error.message);
        });
      }else if(link.target==='_blank'&&!link.download&&internal(link.href)){
        event.preventDefault();api.open_document(link.href).catch(console.error);
      }
    },true);
    if(typeof setLanguage==='function'){
      const previous=setLanguage;
      setLanguage=function(language){const result=previous(language);api.set_language(language);return result;};
      api.set_language(currentLanguage);
    }
  }
  if(window.pywebview?.api)ready();else window.addEventListener('pywebviewready',ready,{once:true});
})();
