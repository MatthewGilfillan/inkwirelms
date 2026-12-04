import {api,escape} from './workspace-shared.js';
import {courseIcon} from './course-overview.js?v=20261123-class-transcripts';

export function createClassFiles({root,teacher=false,onPlan}){
  root.classList.add('class-files');let classId='',epoch=0,busy=false,state=null;
  root.innerHTML=`<div class="files-heading"><div><p class="teacher-eyebrow">YOUR COURSE LIBRARY</p><h2>Class files</h2><p>${teacher?'Keep books, unit plans and lesson resources together. Choose who can use each file.':'Download the resources your teacher has shared for this class.'}</p></div>${teacher?'<button type="button" class="teacher-button secondary" data-files-plan>Populate overview with AI</button>':''}</div>
  ${teacher?`<div class="files-upload" data-files-upload-panel><h3>${courseIcon('document')} Add class files</h3><div class="setup-fields"><label>Files<input type="file" data-files-input multiple accept=".pdf,.doc,.docx,.csv,.xls,.xlsx,.txt,.vtt,.png,.jpg,.jpeg,.mp3"></label><label>File type<select data-files-kind><option value="resource">Teaching resource</option><option value="unit-plan">Unit plan / overview</option><option value="book">Book / chapter excerpt</option></select></label><label>Upload to<select data-files-destination><option value="">Class library</option></select></label></div><div class="file-sharing"><label><input type="checkbox" data-files-ai> Use with AI <small>Send to OpenAI for course plans and quizzes</small></label><label><input type="checkbox" data-files-students> Allow student downloads <small>Enrolled students and linked parents</small></label></div><p>Leave both off for teacher-only storage. Documents, images and MP3 · 20 MiB each · 32 files / 200 MiB per class. AI uses documents only, up to 8 files / 40 MiB including earlier AI resources.</p><button type="button" class="teacher-button" data-files-upload>Upload files</button></div>`:''}
  <p data-files-message role="status"></p><button type="button" class="text-button" data-files-refresh>Refresh files</button>
  ${teacher?`<div class="file-folders" data-file-folders></div>
    <form class="file-folder-form" data-folder-form hidden><label>Folder name<input name="folderName" maxlength="80" required></label>
      <button type="submit" class="teacher-button">Create folder</button><button type="button" class="text-button" data-folder-cancel>Cancel</button></form>
    <div class="teacher-actions" data-folder-heading hidden><button type="button" class="text-button" data-folder-root>Back to library</button><h3></h3></div>`:''}
  <div data-files-list></div><div data-files-legacy></div>`;
  const $=s=>root.querySelector(s),message=t=>$('[data-files-message]').textContent=t;
  const size=n=>n>=1024*1024?(n/(1024*1024)).toFixed(1)+' MiB':Math.ceil(n/1024)+' KiB';
  let folder='';
  const folders=()=>state?.folders||[];
  const folderOptions=selected=>'<option value="">Class library</option>'+folders().map(f=>`<option value="${escape(f.id)}" ${f.id===selected?'selected':''}>${escape(f.name)}</option>`).join('');
  function showFolder(id){
    folder=id;
    render();
    $('[data-folder-heading] h3')?.focus();
  }

  function render(){
    const folderName=folder==='transcripts'?'Class transcripts':folders().find(item=>item.id===folder)?.name;
    const regular=state.files.filter(file=>!teacher|| (folder==='transcripts'?file.transcript:!file.transcript&&(file.folderId||'')===folder));
    if(teacher){
      const heading=$('[data-folder-heading]');
      heading.hidden=!folderName;
      heading.querySelector('h3').textContent=folderName||'';
      heading.querySelector('h3').tabIndex=-1;
      $('[data-files-upload-panel]').hidden=folder==='transcripts';
      const destination=$('[data-files-destination]');
      destination.innerHTML=folderOptions(folder);
      $('[data-file-folders]').innerHTML=`<button type="button" class="file-folder-tile" data-open-folder="transcripts" aria-pressed="${folder==='transcripts'}">${courseIcon('folder')}<span>Class transcripts</span></button>
        ${folders().map(item=>`<button type="button" class="file-folder-tile" data-open-folder="${escape(item.id)}" aria-pressed="${folder===item.id}">${courseIcon('folder')}<span>${escape(item.name)}</span></button>`).join('')}
        <button type="button" class="file-folder-tile file-folder-create" data-folder-create>${courseIcon('folder-plus')}<span>Create folder</span></button>`;
    }
    const fileCard=f=>`<article class="class-file" data-file="${escape(f.id)}"><div class="class-file-title">${courseIcon(f.kind==='book'?'book':'document')}<div><h3>${escape(f.filename)}</h3><p>${size(f.bytes)}${teacher&&!f.transcript?' · '+escape(f.kind==='unit-plan'?'Unit plan':f.kind==='book'?'Book / excerpt':'Teaching resource'):''}</p></div><a class="teacher-button secondary" href="${escape(f.downloadURL)}" download>Download<span class="visually-hidden"> ${escape(f.filename)}</span></a></div>${teacher&&!f.transcript?`<div class="file-sharing"><label><input type="checkbox" data-file-ai ${f.aiEnabled?'checked':''} ${f.aiSupported?'':'disabled'}> Use with AI <small>${f.aiSupported?'Available for planning and quiz generation':'Upload a PDF or transcript for AI'}</small></label><label><input type="checkbox" data-file-students ${f.studentDownload?'checked':''}> Allow student downloads <small>${f.studentDownload?'Visible to this class and linked parents':'Hidden from students and parents'}</small></label></div><div class="teacher-actions"><button type="button" class="text-button" data-file-save="${escape(f.id)}" ${f.busy?'disabled':''}>Save sharing<span class="visually-hidden"> for ${escape(f.filename)}</span></button><button type="button" class="text-button danger-text" data-file-remove="${escape(f.id)}" ${f.busy?'disabled':''}>Remove<span class="visually-hidden"> ${escape(f.filename)}</span></button>${f.busy?'<span>Updating… Refresh shortly.</span>':''}</div>
      ${folders().length?`<div class="file-move"><label>Folder<select data-file-destination>${folderOptions(f.folderId)}</select></label><button type="button" class="text-button" data-file-move="${escape(f.id)}" ${f.busy?'disabled':''}>Move</button></div>`:''}`:f.transcript?`<div class="teacher-actions"><button type="button" class="text-button danger-text" data-file-remove="${escape(f.id)}" ${f.busy?'disabled':''}>Remove<span class="visually-hidden"> ${escape(f.filename)}</span></button></div>`:''}</article>`;
    const empty=folder==='transcripts'?'No saved transcripts for this class yet. To check Zoom, open a lesson on the timeline and choose Get lesson transcript.':folder?'This folder is empty. Upload files here or move an existing file.':teacher?'Upload a file or open a folder.':'Files will appear here when your teacher shares them.';
    $('[data-files-list]').innerHTML=(folder==='transcripts'?'<p>Private to teachers of this class.</p>':'')+(regular.map(fileCard).join('')||`<p class="files-empty">${escape(empty)}</p>`);
    $('[data-files-legacy]').innerHTML=teacher&&state.legacy.length?`<details class="planner-source"><summary>Earlier AI resources (${state.legacy.length})</summary><p>These files are already available to AI. Upload a copy above to also make them downloadable. Removing a source does not remove previously generated plans or quizzes.</p>${state.legacy.map(f=>`<p class="legacy-file"><span>${escape(f.filename)} · ${size(f.bytes)}</span><button type="button" class="text-button danger-text" data-legacy-remove="${escape(f.id)}">Remove<span class="visually-hidden"> ${escape(f.filename)}</span></button></p>`).join('')}</details>`:'';
  }
  async function refresh(){const version=epoch,id=classId;const result=await api(`/api/class-files/classes/${id}`);if(version!==epoch)return;state=result;render();}
  async function run(work){if(busy)return;busy=true;const version=epoch;root.querySelectorAll('button,input,select').forEach(e=>e.disabled=true);try{await work(version);}catch(e){if(version===epoch)message(e.message);}finally{if(version===epoch){busy=false;root.querySelectorAll('button,input,select').forEach(e=>e.disabled=false);if(state)render();}}}
  $('[data-files-refresh]').onclick=()=>run(async()=>{await refresh();message('Files refreshed.');});
  if(teacher){
    const folderForm=$('[data-folder-form]');
    $('[data-folder-cancel]').onclick=()=>{folderForm.hidden=true;$('[data-folder-create]')?.focus();};
    $('[data-folder-root]').onclick=()=>showFolder('');
    folderForm.onsubmit=event=>{
      event.preventDefault();
      if(!state)return;
      const name=folderForm.elements.folderName.value;
      run(async version=>{
        const result=await api(`/api/class-files/classes/${classId}`,{action:'create-folder',name});
        if(version!==epoch)return;
        state=result;folderForm.reset();folderForm.hidden=true;showFolder(result.folderId);message('Folder ready.');
      });
    };
    $('[data-files-plan]').onclick=()=>{if(!busy)onPlan?.(classId);};
    $('[data-files-upload]').onclick=()=>run(async version=>{
      const files=[...$('[data-files-input]').files],id=classId,ai=$('[data-files-ai]').checked,students=$('[data-files-students]').checked,kind=$('[data-files-kind]').value,destination=$('[data-files-destination]').value;
      if(!files.length)throw Error('Choose at least one file.');if(files.length>32||files.some(f=>!f.size||f.size>20*1024*1024))throw Error('Choose up to 32 files, each 20 MiB or smaller.');
      let uploaded=0;
      try{for(const file of files){message(`Uploading ${file.name} (${uploaded+1} of ${files.length})…`);const body=new FormData();body.append('file',file);body.append('kind',kind);if(destination)body.append('folderId',destination);body.append('aiEnabled',String(ai));body.append('studentDownload',String(students));state=await api(`/api/class-files/classes/${id}`,body,{timeoutMs:115000});if(version!==epoch)return;uploaded++;render();}}finally{$('[data-files-input]').value='';}
      message(`${uploaded} ${uploaded===1?'file':'files'} uploaded. ${students?'Student downloads are enabled.':'Files are hidden from students and parents.'}`);
      document.dispatchEvent(new CustomEvent('inkwire:class-files-changed',{detail:{classId:id}}));
    });
    root.addEventListener('click',event=>{
      if(busy)return;
      const folderTile=event.target.closest('[data-open-folder]');
      if(folderTile){showFolder(folderTile.dataset.openFolder);return;}
      if(event.target.closest('[data-folder-create]')){folderForm.hidden=false;folderForm.elements.folderName.focus();return;}
      const move=event.target.closest('[data-file-move]');
      if(move){
        const row=state.files.find(f=>f.id===move.dataset.fileMove);
        const folderId=move.closest('[data-file]').querySelector('[data-file-destination]').value||null;
        if(folderId===row.folderId)return;
        run(async version=>{
          const result=await api(`/api/class-files/classes/${classId}`,{action:'move',id:row.id,revision:row.revision,folderId});
          if(version!==epoch)return;
          state=result;message('File moved.');
        });
        return;
      }
      const save=event.target.closest('[data-file-save]'),remove=event.target.closest('[data-file-remove]'),legacy=event.target.closest('[data-legacy-remove]');if(!save&&!remove&&!legacy||busy)return;
      const id=save?.dataset.fileSave||remove?.dataset.fileRemove,row=state.files.find(f=>f.id===id),card=save?.closest('[data-file]');
      if((remove||legacy)&&!confirm(row?.transcript?'Remove this saved class transcript?':'Remove this file from the class and AI? Existing plans and quiz drafts will remain.'))return;
      const body=legacy?{action:'remove',id:legacy.dataset.legacyRemove}:{action:save?'sharing':'remove',id,revision:row.revision,...(save?{aiEnabled:card.querySelector('[data-file-ai]').checked,studentDownload:card.querySelector('[data-file-students]').checked}:{})};
      run(async()=>{message(save?'Saving sharing settings…':'Removing file…');await api(legacy?`/api/course-resources/classes/${classId}`:`/api/class-files/classes/${classId}`,body,{timeoutMs:115000});await refresh();message(save?'Sharing settings saved. Turning off AI stops future use of this source; existing drafts remain.':'File removed.');document.dispatchEvent(new CustomEvent('inkwire:class-files-changed',{detail:{classId}}));});
    });
  }
  return {isBusy:()=>busy,clear(){epoch++;classId='';state=null;folder='';busy=false;$('[data-files-list]').replaceChildren();$('[data-file-folders]')?.replaceChildren();},async open(id){if(busy)return;const changed=id!==classId;classId=id;epoch++;state=null;if(changed)folder='';$('[data-files-list]').replaceChildren();$('[data-file-folders]')?.replaceChildren();$('[data-files-legacy]').replaceChildren();if(teacher){$('[data-folder-form]').hidden=true;$('[data-folder-heading]').hidden=true;$('[data-files-upload-panel]').hidden=false;$('[data-files-input]').value='';$('[data-files-ai]').checked=false;$('[data-files-students]').checked=false;}message('Loading class files…');try{await refresh();message('');}catch(e){message(e.message);}}};
}
