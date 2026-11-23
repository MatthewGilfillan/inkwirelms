const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,body){
  const response=await fetch('/api/family'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{Accept:'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
  const data=await response.json().catch(()=>({}));if(!response.ok)throw Object.assign(new Error(data.message||'Please try again.'),{code:data.code,status:response.status});return data;
}
export function mountFamilyAccounts(root){
  let children=[],editing=null,requestId='',busy=false;
  const header=()=>`<h3>Children’s sign-in</h3><p>Give each child their own username and password. Their work stays in their student account.</p><p class="account-hint">Already enrolled? <a class="account-link" href="/join#family=">Use the teacher’s family invitation</a> to connect their existing work before creating another child.</p>`;
  function render(message='',error=false){
    root.innerHTML=header()+`<p class="account-message${error?' is-error':''}" data-family-status role="${error?'alert':'status'}" ${message?'':'hidden'}>${escape(message)}</p><div class="family-children">${children.map(c=>`<article class="family-child"><div><strong>${escape(c.name)}</strong><p>${c.username?`Username: <code>${escape(c.username)}</code>`:c.login==='email-or-school'?'Uses an existing email or school account.':'Student sign-in not set up yet.'}</p></div>${c.login!=='email-or-school'?`<button type="button" class="family-small-button" data-family-edit="${escape(c.id)}">${c.username?'Reset password':'Create student login'}</button>`:''}</article>`).join('')}</div><button type="button" class="family-small-button" data-family-add>+ Add a child</button><div data-family-form></div>`;
    if(editing)renderForm();
  }
  function renderForm(){
    const fresh=editing==='new',child=children.find(c=>c.id===editing),reset=child?.login==='username';
    root.querySelector('[data-family-form]').innerHTML=`<form class="account-form family-form" data-family-save><fieldset><h4>${fresh?'Create a child’s student login':reset?'Reset '+escape(child.name)+'’s password':'Create '+escape(child.name)+'’s login'}</h4>${fresh?'<label for="family-child-name">First name or display name</label><input id="family-child-name" name="name" autocomplete="off" maxlength="80" required>':''}${!reset?'<label for="family-username">Username <span class="account-hint">(optional)</span></label><input id="family-username" name="username" autocomplete="off" autocapitalize="none" spellcheck="false" minlength="4" maxlength="30" pattern="[A-Za-z][A-Za-z0-9_-]{3,29}" placeholder="Leave blank to generate one"><p class="account-hint">Choose a nickname rather than a full name. Letters, numbers, hyphens and underscores.</p>':`<p>Username: <strong>${escape(child.username)}</strong></p><p class="account-hint">This signs out their existing sessions. Their notebooks, classes and grades stay in place.</p>`}<label for="family-password">${reset?'New password':'Student password'}</label><div class="account-password"><input id="family-password" name="password" type="password" autocomplete="new-password" minlength="15" maxlength="128" aria-describedby="family-password-hint" required><button type="button" data-family-show aria-label="Show student password" aria-pressed="false">Show</button></div><p class="account-hint" id="family-password-hint">Use at least 15 characters. A few unrelated words are easier to remember. Give this password to your child; we cannot show it again.</p>${fresh?'<label class="account-remember"><input name="guardianConfirmed" type="checkbox" required><span>I am this child’s parent or authorized guardian.</span></label>':''}<button type="submit" class="account-submit">${reset?'Save new password':'Create student login'}</button><button type="button" class="account-link family-cancel" data-family-cancel>Cancel</button></fieldset></form>`;
    root.querySelector('input')?.focus();
  }
  async function load(message=''){
    try{const data=await api('/children');if(!root.isConnected)return;children=data.children;render(message);}catch(error){if(root.isConnected)root.innerHTML=header()+`<p class="account-message is-error" role="alert">${escape(error.message)}</p><button class="account-link" type="button" data-family-retry>Try again</button>`;}
  }
  root.addEventListener('click',event=>{
    const button=event.target.closest('button');if(!button||busy)return;
    if(button.hasAttribute('data-family-show')){const field=root.querySelector('#family-password'),show=field.type==='password';field.type=show?'text':'password';button.textContent=show?'Hide':'Show';button.setAttribute('aria-pressed',String(show));button.setAttribute('aria-label',(show?'Hide':'Show')+' student password');}
    if(button.hasAttribute('data-family-add')||button.dataset.familyEdit){editing=button.dataset.familyEdit||'new';requestId=crypto.randomUUID();render();}
    if(button.hasAttribute('data-family-cancel')){editing=null;render();}
    if(button.hasAttribute('data-family-retry'))load();
  });
  root.addEventListener('submit',async event=>{
    const form=event.target.closest('[data-family-save]');if(!form)return;
    event.preventDefault();event.stopPropagation();if(busy||!form.reportValidity())return;
    const data=new FormData(form),fresh=editing==='new',child=children.find(c=>c.id===editing);
    const body={requestId,password:data.get('password'),...(fresh?{name:data.get('name'),guardianConfirmed:data.has('guardianConfirmed')}:{action:child?.username?'reset':'create'}),...(data.has('username')?{username:data.get('username')}:{})};
    busy=true;root.querySelectorAll('button').forEach(b=>b.disabled=true);form.querySelector('fieldset').disabled=true;
    const status=root.querySelector('[data-family-status]');status.hidden=false;status.classList.remove('is-error');status.textContent='Saving student sign-in…';
    try{const result=await api(fresh?'/children':`/children/${editing}/login`,body);if(!root.isConnected)return;form.reset();editing=null;await load(`Saved. ${result.child.name} can sign in with username “${result.child.username}” and the password you chose.`);}
    catch(error){if(!root.isConnected)return;status.textContent=error.name==='TimeoutError'||error.name==='TypeError'?'We couldn’t confirm the save. Retry this form with the same details; it won’t create a duplicate child.':error.message;status.classList.add('is-error');status.setAttribute('role','alert');
      if(error.code==='REAUTH_REQUIRED'){form.querySelector('#family-password').value='';status.insertAdjacentHTML('beforeend',' <a class="account-link" href="/account?manage=1&reauth=1">Sign in again</a>');}
      root.querySelectorAll('button').forEach(b=>b.disabled=false);form.querySelector('fieldset').disabled=false;
    }finally{busy=false;}
  });
  // Changing pages removes the form and its password. No credentials go in storage.
  load();
}
