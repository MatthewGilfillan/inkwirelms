import {api,escape} from './workspace-shared.js';
import {ratingFields} from './lesson-feedback-model.mjs';

export async function editLessonRatings({classId,lessonId,learnerId,button}){
  const route=`/api/lesson-feedback/classes/${encodeURIComponent(classId)}/lessons/${encodeURIComponent(lessonId)}`;
  const dialog=document.createElement('dialog');
  dialog.className='lesson-feedback lesson-rating-editor';
  dialog.setAttribute('aria-labelledby','lesson-rating-editor-title');
  dialog.innerHTML=`<h2 id="lesson-rating-editor-title">Edit lesson ratings</h2>
    <p data-rating-student></p><p data-rating-status role="status">Loading ratings…</p>
    <p data-rating-error role="alert" hidden></p>
    <form>
      <div class="lesson-rating-fields" hidden></div>
      <div class="teacher-actions">
        <button type="button" class="teacher-button secondary" data-rating-cancel autofocus>Cancel</button>
        <button type="submit" class="teacher-button" disabled>Update published ratings</button>
      </div>
    </form>`;
  const $=selector=>dialog.querySelector(selector);
  const form=$('form'),fields=$('.lesson-rating-fields'),submit=$('button[type="submit"]'),cancel=$('[data-rating-cancel]');
  const status=$('[data-rating-status]'),error=$('[data-rating-error]');
  let saving=false,updated=false;
  function showError(message){error.textContent=message;error.hidden=!message;}
  cancel.onclick=()=>dialog.close();
  dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});
  dialog.addEventListener('close',()=>{
    dialog.remove();
    button.focus({preventScroll:true});
    if(updated)document.dispatchEvent(new CustomEvent('inkwire:feedback-published',{detail:{classId,lessonId,learnerId}}));
  });
  document.body.append(dialog);
  dialog.showModal();
  try{
    const {revision,courseRevision,published,roster,busy}=await api(route);
    if(!dialog.open)return;
    const student=roster.find(student=>student.id===learnerId);
    const assessment=published?.students?.[learnerId];
    if(!student || assessment?.attendance!=='present')throw Error('This student has no editable ratings for this lesson.');
    if(busy)throw Error('A lesson report is being generated. Reopen Edit ratings when it finishes.');
    $('[data-rating-student]').textContent=student.name;
    fields.innerHTML=Object.entries(ratingFields).map(([key,label])=>`<div><label for="edit-lesson-rating-${key}">${escape(label)}</label>
      <select id="edit-lesson-rating-${key}" name="${key}"><option value="">Not assessed</option>${[1,2,3,4,5].map(score=>
      `<option value="${score}" ${assessment.ratings?.[key]===score?'selected':''}>${score} out of 5</option>`).join('')}</select></div>`).join('');
    fields.hidden=false;
    status.textContent='Updates the ratings shared with this student and their connected parents.';
    submit.disabled=false;
    fields.querySelector('select').focus();
    form.onsubmit=async event=>{
      event.preventDefault();
      if(saving)return;
      const ratings=Object.fromEntries([...new FormData(form)].map(([key,value])=>[key,value?Number(value):null]));
      showError('');
      saving=true;
      for(const control of form.elements)control.disabled=true;
      status.textContent='Updating ratings…';
      try{
        await api(route,{action:'update-ratings',learnerId,revision,courseRevision,ratings});
        updated=true;
        dialog.close();
      }catch(e){
        showError(e.message);
        status.textContent='';
      }finally{
        saving=false;
        for(const control of form.elements)control.disabled=false;
      }
    };
  }catch(e){
    if(dialog.open){showError(e.message);status.textContent='';}
  }
}
