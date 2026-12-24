/* User-initiated attachment ingestion. Never polls or reads clipboard text. */
(() => {
  'use strict';
  const media={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',pdf:'application/pdf'};
  const textExtensions=new Set(['txt','md','csv','json','py','js','ts','cs']);
  const imageTypes=new Set(['image/png','image/jpeg','image/gif','image/webp']);
  const MiB=1024*1024;
  function bytes(item){
    const source=item.attachment?.source;
    if(source?.type==='base64'&&typeof source.data==='string')return Math.floor(source.data.length*3/4)-(source.data.endsWith('==')?2:source.data.endsWith('=')?1:0);
    if(source?.type==='text')return new TextEncoder().encode(source.data||'').length;
    return Number.isFinite(item.size)?item.size:0;
  }
  function validate(items){
    if(items.length>5)throw Error('一次最多添加5个附件。');
    if(items.some(item=>bytes(item)>10*MiB))throw Error('单个附件不能超过10 MiB。');
    if(items.reduce((total,item)=>total+bytes(item),0)>14*MiB)throw Error('附件总大小不能超过14 MiB。');
  }
  async function read(file){
    const extension=(file.name||'').split('.').at(-1).toLowerCase(),type=imageTypes.has(file.type)?file.type:media[extension];
    if(!type&&!textExtensions.has(extension))throw Error((file.name||'此文件')+' 的格式暂不支持，请添加图片、PDF或文本文件。');
    if(file.size>(type?10*MiB:256*1024))throw Error(type?'单个附件不能超过10 MiB。':'文本附件不能超过256 KiB。');
    const name=file.name||'粘贴图片-'+new Date().toISOString().replace(/[:.]/g,'-')+'.png';
    let attachment;
    if(type){
      if(!file.size)throw Error('图片或PDF文件为空，无法添加。');
      const base64=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('附件读取失败，请重新添加。'));reader.onabort=()=>reject(Error('附件读取已取消。'));reader.readAsDataURL(file);});
      attachment={type:type==='application/pdf'?'document':'image',title:name,source:{type:'base64',media_type:type,data:base64}};
    }else{
      const text=await file.text();if(text.includes('\0'))throw Error('此文件不是有效的文本附件。');
      attachment={type:'document',title:name,source:{type:'text',media_type:'text/plain',data:text}};
    }
    return {name,size:file.size,attachment};
  }
  function create({input,zone,container,getItems,setItems,scope,canAdd,request,changed,notify,icon}){
    let pending=0,queue=Promise.resolve(),rendered=[];const urls=new Map();
    function enqueue(load){
      if(!canAdd())return notify('正在切换或处理会话，请稍后添加附件。');
      if(pending>=5)return notify('正在添加附件，请稍候。');
      const context=scope();pending++;changed();
      const job=async()=>{
        try{
          if(context!==scope())return;
          const added=await load();if(context!==scope()||!added?.length)return;
          const next=[...getItems(),...added];validate(next);setItems(next);
        }catch(e){if(context===scope())notify(e.message||'附件添加失败，请重试。');}
        finally{pending--;changed();}
      };
      queue=queue.then(job,job);return queue;
    }
    function files(list){
      const values=Array.from(list);
      return enqueue(async()=>{if(getItems().length+values.length>5)throw Error('一次最多添加5个附件。');if(values.reduce((sum,file)=>sum+file.size,0)+getItems().reduce((sum,item)=>sum+bytes(item),0)>14*MiB)throw Error('附件总大小不能超过14 MiB。');return Promise.all(values.map(read));});
    }
    function paste(event){
      const data=event.clipboardData;if(!data)return;
      const incoming=Array.from(data.files||[]);
      if(!incoming.length)for(const item of data.items||[])if(item.kind==='file'){const file=item.getAsFile();if(file)incoming.push(file);}
      if(incoming.length){event.preventDefault();void files(incoming);return;}
      // Plain text/HTML keeps the browser's native caret, selection and undo behavior.
      if(data.getData('text/plain')||Array.from(data.types||[]).some(type=>type.startsWith('text/'))||!event.isTrusted)return;
      event.preventDefault();void enqueue(()=>request('pasteAttachments'));
    }
    input.addEventListener('paste',paste);
    zone.addEventListener('dragover',event=>{if(Array.from(event.dataTransfer?.types||[]).includes('Files')){event.preventDefault();event.dataTransfer.dropEffect='copy';zone.classList.add('wb-file-drop');}});
    zone.addEventListener('dragleave',event=>{if(!zone.contains(event.relatedTarget))zone.classList.remove('wb-file-drop');});
    zone.addEventListener('drop',event=>{zone.classList.remove('wb-file-drop');if(event.dataTransfer?.files.length){event.preventDefault();event.stopPropagation();void files(event.dataTransfer.files);}});
    function render(){
      const items=getItems();container.hidden=!items.length&&!pending;
      for(const [item,url] of urls)if(!items.includes(item)){URL.revokeObjectURL(url);urls.delete(item);}
      if(items.length!==rendered.length||items.some((item,i)=>item!==rendered[i])){
        container.replaceChildren();rendered=items.slice();
        items.forEach((item,index)=>{
          const chip=document.createElement('span');chip.className='wb-attachment';
          const preview=document.createElement('button');preview.type='button';preview.className='wb-attachment-preview';preview.dataset.previewAttachment=index;preview.title=item.name;preview.setAttribute('aria-label','预览'+item.name);
          const source=item.attachment?.source;
          if(item.attachment?.type==='image'&&source?.type==='base64'&&imageTypes.has(source.media_type)){
            chip.classList.add('wb-attachment-image');
            if(!urls.has(item)){const raw=atob(source.data);urls.set(item,URL.createObjectURL(new Blob([Uint8Array.from(raw,c=>c.charCodeAt(0))],{type:source.media_type})));}
            const image=document.createElement('img');image.src=urls.get(item);image.alt='';preview.append(image);
          }else{preview.innerHTML=icon('file');}
          const label=document.createElement('span');label.textContent=item.name;preview.append(label);
          const remove=document.createElement('button');remove.type='button';remove.dataset.removeAttachment=index;remove.className='wb-attachment-remove';remove.textContent='×';remove.setAttribute('aria-label','移除'+item.name);
          chip.append(preview,remove);container.append(chip);
        });
      }
      let status=container.querySelector('.wb-attachment-pending');
      if(pending){if(!status){status=document.createElement('span');status.className='wb-attachment-pending';status.setAttribute('role','status');container.append(status);}status.textContent='正在添加附件…';}else status?.remove();
    }
    return {files,pick:()=>enqueue(()=>request('attachments')),busy:()=>pending>0,render};
  }
  window.PokeCodeAttachments={create,validate,bytes};
})();
