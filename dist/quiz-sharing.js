import {api,escape,copy} from './workspace-shared.js';

let qrReady;
function loadQR(){
  if(window.InkWireQR)return Promise.resolve();
  if(!qrReady)qrReady=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src='/invitation-qr.js';
    script.onload=resolve;script.onerror=()=>{script.remove();qrReady=null;reject(Error('QR code could not load. You can still copy the link.'));};
    document.head.append(script);
  });return qrReady;
}
export function createQuizShare(){
  if(!document.querySelector('link[data-quiz-joining-styles]')){const link=document.createElement('link');link.rel='stylesheet';link.href='/quiz-joining.css';link.dataset.quizJoiningStyles='';document.head.append(link);}
  const dialog=document.createElement('dialog');dialog.className='quiz-share-dialog';dialog.setAttribute('aria-labelledby','quiz-share-title');document.body.append(dialog);
  let share=null,context=null,busy=false,epoch=0,trigger;
  const $=s=>dialog.querySelector(s),url=()=>location.origin+'/play#code='+share.code;
  function render(message=''){
    dialog.innerHTML=`<header><div><p class="quiz-join-eyebrow">INVITE YOUR CLASS</p><h2 id="quiz-share-title">Join this quiz</h2></div><button type="button" data-close-share aria-label="Close quiz sharing">×</button></header><p class="quiz-share-name">${escape(context.title)}</p><p class="quiz-join-muted">${context.draft?'This shares the assigned version. Your draft edits stay private.':'Students use their existing class account. A second device resumes the same attempt.'}</p>${share?`<div class="quiz-share-join"><div class="quiz-share-qr"><canvas role="img" aria-label="Scan to open this quiz"></canvas><span data-qr-status role="status">Preparing QR code…</span></div><div><p>Visit <strong>${escape(location.host)}/play</strong></p><label for="quiz-share-code">Game code</label><input id="quiz-share-code" readonly value="${share.code.slice(0,4)} ${share.code.slice(4)}" aria-label="Game code"><button type="button" data-copy-code>Copy code</button></div></div><div class="quiz-share-link"><label for="quiz-share-url">Share in Zoom chat or open on another device</label><div><input id="quiz-share-url" readonly value="${escape(url())}"><button type="button" class="quiz-join-primary" data-copy-link>Copy link</button></div></div><p class="quiz-join-muted">Code expires ${escape(new Date(share.expiresAt).toLocaleDateString(undefined,{day:'numeric',month:'short',year:'numeric'}))}. Only students enrolled in this class can join.</p><footer><button type="button" data-renew-share>Replace code</button><button type="button" data-revoke-share>Turn off link</button></footer>`:'<p>This link is off. The quiz and saved responses remain in the class timeline.</p><button type="button" class="quiz-join-primary" data-create-share>Create a new link</button>'}<p data-share-status role="status">${escape(message)}</p><p data-share-error role="alert" hidden></p>`;
    if(share){const version=epoch;loadQR().then(()=>{if(version!==epoch||!dialog.open)return;window.InkWireQR($('canvas'),url());$('[data-qr-status]').textContent='Scan to join';}).catch(error=>{if(version===epoch&&dialog.open)$('[data-qr-status]').textContent=error.message;});}
  }
  async function update(action){
    if(busy)return;busy=true;const version=++epoch;
    dialog.querySelectorAll('button').forEach(b=>b.disabled=true);
    if($('[data-share-error]'))$('[data-share-error]').hidden=true;
    try{
      const result=await api(context.route,{action,revision:context.revision,courseRevision:context.courseRevision,...(share?{code:share.code}:{})});
      if(version!==epoch)return;share=result.share;render(action==='renew-link'?'New code ready. The old link no longer works.':action==='revoke-link'?'Link turned off.':'');
      $('[data-copy-link], [data-create-share]')?.focus();
    }catch(error){if(version===epoch){$('[data-share-error]').hidden=false;$('[data-share-error]').textContent=error.message;$('[data-share-status]').textContent='';}}
    finally{if(version===epoch){busy=false;dialog.querySelectorAll('button').forEach(b=>b.disabled=false);}}
  }
  function close(){if(busy)return;epoch++;dialog.close();trigger?.focus();}
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('click',e=>{
    const b=e.target.closest('button');if(!b||busy)return;
    if(b.hasAttribute('data-close-share'))close();
    if(b.hasAttribute('data-copy-link'))copy(url(),$('#quiz-share-url'),$('[data-share-status]'));
    if(b.hasAttribute('data-copy-code'))copy(share.code,$('#quiz-share-code'),$('[data-share-status]'));
    if(b.hasAttribute('data-create-share'))update('share-link');
    if(b.hasAttribute('data-renew-share'))update('renew-link');
    if(b.hasAttribute('data-revoke-share'))update('revoke-link');
  });
  return {
    open(next,button){if(dialog.open)return;context=next;trigger=button;share=null;dialog.innerHTML='<h2 id="quiz-share-title">Join this quiz</h2><p data-share-status role="status">Getting your class link…</p><p data-share-error role="alert" hidden></p><button type="button" data-close-share aria-label="Close quiz sharing">Close</button>';dialog.showModal();update('share-link');},
    destroy(){epoch++;dialog.remove();}
  };
}
