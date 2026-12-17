import {loadGoogle} from './drive-course-import.js';
const ticket=new URLSearchParams(location.hash.slice(1)).get('ticket')||'';
// Keep the one-use ticket out of history, referrers, and subsequent URLs.
history.replaceState(null,'',location.pathname);
const status=document.querySelector('#status'),button=document.querySelector('#connect');
let config=null,busy=false;
async function request(action,body={}){
  const response=await fetch('/api/google-forms-imports/'+action,{method:'POST',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket,...body}),signal:AbortSignal.timeout(40000)});
  const value=await response.json();if(!response.ok)throw Error(value.message||'Could not connect. Try again.');return value;
}
try{
  if(!/^[a-f0-9]{64}$/.test(ticket))throw Error('Open this connection from the Google Forms importer in Ink Wire.');
  config=await request('describe');if(!config.clientId)throw Error('Google Forms is not connected to Ink Wire yet.');
  await loadGoogle();status.textContent='Ready. Use the account with editor access to your form.';button.disabled=false;
}catch(error){status.textContent=error.message;}
button.addEventListener('click',()=>{
  if(!config||busy)return;busy=true;button.disabled=true;status.textContent='Complete Google sign-in in the window that opens.';
  let timer;
  const reset=message=>{clearTimeout(timer);busy=false;button.disabled=false;status.textContent=message;};
  timer=setTimeout(()=>reset('Google sign-in timed out. Try again.'),90000);
  window.google.accounts.oauth2.initTokenClient({client_id:config.clientId,scope:config.scope,include_granted_scopes:false,
    error_callback:()=>reset('Google sign-in was closed or blocked. Try again.'),
    callback:async response=>{
      clearTimeout(timer);let accessToken=response.access_token;delete response.access_token;
      // eslint-disable-next-line no-useless-assignment -- the OAuth access token is cleared on purpose
      if(response.error||!accessToken||!window.google.accounts.oauth2.hasGrantedAllScopes(response,config.scope)){accessToken='';reset('Allow read-only form access to import the questions.');return;}
      try{status.textContent='Reading your questions and answer keys…';await request('complete',{accessToken});button.hidden=true;status.textContent='Questions sent to Ink Wire. Return to the Mac app to review them. You can close this tab.';}
      catch(error){reset(error.name==='TimeoutError'?'The import took too long. Return to Ink Wire to check it.':error.message);}
      // eslint-disable-next-line no-useless-assignment -- the OAuth access token is cleared on purpose
      finally{accessToken='';}
    }
  }).requestAccessToken({prompt:'select_account'});
});
