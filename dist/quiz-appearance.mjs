import {classPalettes,classPalette} from './class-palettes.mjs';
import {colourTone,readableColour} from './brand-palettes.mjs';

export const quizPalettes=classPalettes.filter(p=>p.colors.length===5);
export function cleanQuizAppearance(value){
 if(value==null)return {palette:'class',mode:'light'};
 if(!value||typeof value!=='object'||Array.isArray(value)||!['class',...quizPalettes.map(p=>p.id)].includes(value.palette)||!['light','dark'].includes(value.mode))throw Error('Choose a quiz palette and a light or dark appearance.');
 return {palette:value.palette,mode:value.mode};
}
// Activity colours are deliberately independent of the surrounding workspace.
export function quizColours(appearance,classColours=null,classId=''){
 const a=cleanQuizAppearance(appearance),p=classPalette(a.palette==='class'?classColours:{id:a.palette},classId),dark=a.mode==='dark';
 const bg=dark?p.dark:p.surface,panel=dark?p.darkPaper:p.paper,ink=readableColour(dark?p.darkInk:p.ink,bg,7);
 const accent=dark?p.darkAccent:p.accent;
 const tokens={bg,panel,ink,'panel-ink':readableColour(ink,panel,7),muted:readableColour(colourTone(p.colors[0],dark?.76:.47,.04),bg),accent,'on-accent':readableColour(dark?'#102027':'#ffffff',accent,7),line:colourTone(p.colors[3]||p.colors[0],dark?.47:.76,.05)};
 // Two main hues plus their companion tones make four distinct answer surfaces.
 const seeds=[p.colors[0],p.colors[1],p.colors[3]||p.colors[1],p.colors[4]||p.colors[0]];
 seeds.forEach((seed,i)=>{const color=colourTone(seed,dark?.37:.9,.12);tokens['answer-'+i]=color;tokens['answer-ink-'+i]=readableColour(dark?'#ffffff':'#142536',color,7);});
 for(const [name,seed]of [['success','#17815e'],['error','#b63c55']]){tokens[name]=colourTone(seed,dark?.32:.94,.07);tokens[name+'-ink']=readableColour(dark?'#e8fff2':'#174035',tokens[name],7);}
 return tokens;
}
export function ensureQuizStyles(){
 if(document.querySelector('link[data-quiz-styles]'))return;
 const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./quiz-appearance.css?v=20261123-question-types',import.meta.url).href;link.dataset.quizStyles='';document.head.append(link);
}
export function applyQuizAppearance(element,appearance,classColours=null,classId=''){
 ensureQuizStyles();const a=cleanQuizAppearance(appearance);element.dataset.quizSurface=a.mode;
 for(const [name,color]of Object.entries(quizColours(a,classColours,classId)))element.style.setProperty('--quiz-'+name,color);
}
