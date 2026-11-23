const hex=/^#[\da-f]{6}$/i;
export const safeColour=(value,fallback='#246B56')=>hex.test(value||'')?value:fallback;
export function contrastInk(colour){
 const c=safeColour(colour).slice(1).match(/../g).map(v=>{const n=parseInt(v,16)/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;});
 const luminance=.2126*c[0]+.7152*c[1]+.0722*c[2];return (luminance+.05)/.05>=1.05/(luminance+.05)?'#000000':'#FFFFFF';
}
export function tint(colour,amount=.9){return '#'+safeColour(colour).slice(1).match(/../g).map(v=>Math.round(parseInt(v,16)*(1-amount)+255*amount).toString(16).padStart(2,'0')).join('');}
const vars=['--school-primary','--school-primary-ink','--school-primary-soft','--school-accent','--school-accent-ink','--school-accent-soft','--school-primary-light','--school-accent-light','--school-dark-bg','--school-dark-panel','--school-primary-text'];
export function applyBrandColours(element,brand){
 const primary=safeColour(brand.primaryColour),accent=safeColour(brand.accentColour,'#C7A34D');
 const values=[primary,contrastInk(primary),tint(primary),accent,contrastInk(accent),tint(accent,.88),tint(primary,.58),tint(accent,.5),darkTint(primary,.87),darkTint(primary,.76),contrastInk(primary)==='#FFFFFF'?primary:darkTint(primary,.58)];vars.forEach((name,i)=>element.style.setProperty(name,values[i]));
}
function darkTint(colour,amount){return '#'+safeColour(colour).slice(1).match(/../g).map(v=>Math.round(parseInt(v,16)*(1-amount)+12*amount).toString(16).padStart(2,'0')).join('');}
const originals=new Map();let originalIcons;
const imageURL=(url,slot)=>typeof url==='string'&&new RegExp('^/api/organisation-branding/[a-f0-9-]{36}/'+slot+'\\?v=\\d+$').test(url);
function updateFavicon(url){
 if(!originalIcons)originalIcons=[...document.head.querySelectorAll('link[rel="icon"],link[rel="apple-touch-icon"]')];
 document.head.querySelectorAll('[data-school-favicon]').forEach(node=>node.remove());
 for(const node of originalIcons){if(url)node.remove();else if(!node.isConnected)document.head.append(node);}
 if(url){const link=document.createElement('link');link.rel='icon';link.type='image/png';link.sizes='256x256';link.href=url;link.dataset.schoolFavicon='';document.head.append(link);}
}
function renderClassBadge(brand){
 for(const holder of document.querySelectorAll('[data-class-organisation]')){
  holder.replaceChildren();holder.hidden=!brand?.enabled;if(holder.hidden)continue;
  holder.className='class-organisation-badge';applyBrandColours(holder,brand);
  const icon=imageURL(brand.iconUrl,'icon'),wordmark=imageURL(brand.logoUrl,'logo'),mark=document.createElement(icon||wordmark?'img':'span');
  if(icon||wordmark){mark.src=icon?brand.iconUrl:brand.logoUrl;mark.alt='';mark.className=icon?'school-badge-icon':'school-badge-wordmark';}else{mark.textContent=(brand.displayName||'S').slice(0,1);mark.className='school-badge-initial';mark.setAttribute('aria-hidden','true');}
  const name=document.createElement('span');name.textContent=brand.displayName;holder.append(mark,name);holder.setAttribute('aria-label','School: '+brand.displayName);
 }
}
export function applyOrganisationBranding(brand,{teacher=false}={}){
 const body=document.body,headers=document.querySelectorAll('.today-brand,.admin-header>a'),sharedTeacher=body.hasAttribute('data-teacher-workspace')||teacher;
 if(sharedTeacher)renderClassBadge(brand);
 if(!brand?.enabled||sharedTeacher){
  updateFavicon('');window.dispatchEvent(new CustomEvent('school-theme-default',{detail:{mode:'light'}}));delete body.dataset.schoolBrand;vars.forEach(name=>body.style.removeProperty(name));
  for(const el of headers){const original=originals.get(el);if(original){el.innerHTML=original.html;el.setAttribute('aria-label',original.label);delete el.dataset.hasSchoolIcon;}}return;
 }
 body.dataset.schoolBrand='true';applyBrandColours(body,brand);updateFavicon(imageURL(brand.iconUrl,'icon')?brand.iconUrl:'');window.dispatchEvent(new CustomEvent('school-theme-default',{detail:{mode:brand.defaultMode||'light'}}));
 for(const el of headers){
  if(!originals.has(el))originals.set(el,{html:el.innerHTML,label:el.getAttribute('aria-label')||'Ink Wire home'});
  const name=brand.displayName||'School',logo=imageURL(brand.logoUrl,'logo'),icon=imageURL(brand.iconUrl,'icon');
  const node=document.createElement(logo?'img':'span');if(logo){node.src=brand.logoUrl;node.alt=name;node.className='school-header-wordmark';}else{node.textContent=name;node.className='school-wordmark';}el.replaceChildren(node);
  if(icon){const mark=document.createElement('img');mark.src=brand.iconUrl;mark.alt=name;mark.className='school-header-icon';el.append(mark);el.dataset.hasSchoolIcon='';}else delete el.dataset.hasSchoolIcon;
  el.setAttribute('aria-label',name+' workspace');
 }
}
let generation=0;
export async function loadOrganisationBranding(classId='',options={}){
 const epoch=++generation;applyOrganisationBranding(null,options);
 if(!classId&&(document.body.hasAttribute('data-teacher-workspace')||options.teacher))return;
 try{const response=await fetch('/api/organisation-branding'+(classId?'?classId='+encodeURIComponent(classId):''),{credentials:'same-origin',cache:'no-store'});if(!response.ok)return;const data=await response.json();if(epoch===generation)applyOrganisationBranding(data.branding,options);}catch{/* Branding never blocks a class opening. */}
}
