import {colourTone,readableColour} from './brand-palettes.mjs';
export const classPalettes=[
 {id:'olive-harvest',name:'Olive & ochre',colors:['#566337','#ba6e24','#fbf5dd','#a6ad78','#25311b']},
 {id:'tidal-flame',name:'Tide & flame',colors:['#063b50','#c51d3a','#fff1d6','#71aac0','#031f2c']},
 {id:'rosewater',name:'Rose & lagoon',colors:['#9b244c','#53a7b2','#fff0f3','#ed8cab','#3e1324']},
 {id:'forest-linen',name:'Forest & linen',colors:['#315c46','#b6bb82','#f1eedf','#7f9a76','#203b30']},
 {id:'golden-fields',name:'Summer fields',colors:['#6c7c42','#c28c56','#fff8e2','#cbd4a3','#344128']},
 {id:'autumn-ink',name:'Autumn & amber',colors:['#80322e','#c3984c','#fff0cb','#b86438','#3d231b']},
 {id:'twilight-lilac',name:'Dusk & lavender',colors:['#59516f','#bd9486','#f4edf2','#ada2c2','#252333']},
 {id:'cobalt-citrus',name:'Cobalt & citrus',colors:['#125694','#f5bd22','#eef4f9','#4f8dc0','#071d36']},
 {id:'mint',name:'Sea glass',colors:['#2b8978','#8cdbc5','#e4f6f0']},
 {id:'periwinkle',name:'Periwinkle',colors:['#6454b8','#b4b9ef','#efedfc']},
 {id:'ocean',name:'Ocean',colors:['#2774b8','#8cc9ef','#e7f3fc']},
 {id:'peach',name:'Peach',colors:['#b65e40','#efb59c','#fff0e8']},
 {id:'rose',name:'Rose',colors:['#a84674','#e5a1bd','#fcecf3']},
 {id:'gold',name:'Golden hour',colors:['#99701d','#e9ca75','#fff6db']},
 {id:'forest',name:'Forest',colors:['#4f7b44','#accb8a','#edf5e5']},
 {id:'slate',name:'Slate',colors:['#536d87','#a9bdd0','#edf2f7']},
];
export function cleanClassPalette(value){
 if(value==null||value.id==='auto')return null;
 if(classPalettes.some(p=>p.id===value.id))return {id:value.id};
 if(value.id!=='cover'||!Array.isArray(value.colors)||value.colors.length!==3||value.colors.some(c=>typeof c!=='string'||!/^#[0-9a-f]{6}$/i.test(c)))throw Error('Choose a class palette or a book cover.');
 return {id:'cover',colors:value.colors.map(c=>c.toLowerCase())};
}
const rgb=hex=>hex.slice(1).match(/../g).map(x=>parseInt(x,16));
const hex=values=>'#'+values.map(x=>Math.round(x).toString(16).padStart(2,'0')).join('');
const mix=(color,target,amount)=>hex(rgb(color).map((x,i)=>x*(1-amount)+rgb(target)[i]*amount));
function automaticPalette(hash){
 const hue=hash%360,chroma=.52*(1-Math.abs(2*.43-1)),x=chroma*(1-Math.abs(hue/60%2-1)),m=.43-chroma/2;
 const channels=hue<60?[chroma,x,0]:hue<120?[x,chroma,0]:hue<180?[0,chroma,x]:hue<240?[0,x,chroma]:hue<300?[x,0,chroma]:[chroma,0,x],seed=hex(channels.map(c=>(c+m)*255));
 return {id:'auto',name:'Automatic',colors:[seed,mix(seed,'#ffffff',.48),mix(seed,'#ffffff',.9)]};
}
export function classPalette(value,id=''){
 let hash=0;for(const c of id)hash=(hash*31+c.charCodeAt(0))>>>0;
 let selected;try{selected=cleanClassPalette(value);}catch{ /* intentionally ignored */ }
 const palette=selected?.id==='cover'?{...selected,name:'Book cover'}:classPalettes.find(p=>p.id===selected?.id)||(id?automaticPalette(hash):classPalettes.find(p=>p.id==='mint'));
 // Five-colour sets supply primary, companion, paper, soft accent and dark anchor.
 const [seed,companion,neutral]=palette.colors,softAccent=palette.colors[3]||seed,anchor=palette.colors[4]||seed;
 const surface=colourTone(neutral,.972,.025),paper=colourTone(neutral,.993,.008),dark=colourTone(anchor,.24,.035),darkPaper=colourTone(anchor,.195,.025);
 const accent=readableColour(mix(seed,'#142c45',.2),surface),secondarySurface=colourTone(companion,.94,.04),darkSecondarySurface=colourTone(companion,.31,.045);
 const darkAccent=readableColour(colourTone(seed,.77,.12),dark),secondary=readableColour(colourTone(companion,.49,.15),surface),darkSecondary=readableColour(colourTone(companion,.8,.12),dark);
 return {...palette,calendar:colourTone(softAccent,.94,.05),darkCalendar:colourTone(softAccent,.29,.05),accent,surface,paper,border:colourTone(softAccent,.8,.06),ink:readableColour(colourTone(seed,.3,.055),surface,7),secondary,secondarySurface,secondaryInk:readableColour(colourTone(companion,.32,.07),secondarySurface,7),onAccent:readableColour('#ffffff',accent),dark,darkPaper,darkInk:readableColour(colourTone(neutral,.93,.025),dark,7),darkAccent,darkBorder:colourTone(softAccent,.43,.055),darkSecondary,darkSecondarySurface,darkSecondaryInk:readableColour(colourTone(companion,.93,.025),darkSecondarySurface,7),darkOnAccent:readableColour(colourTone(anchor,.2,.03),darkAccent)};
}
export function classPaletteStyle(value,id=''){
 const p=classPalette(value,id),tokens={calendar:p.calendar,'dark-calendar':p.darkCalendar,accent:p.accent,surface:p.surface,paper:p.paper,border:p.border,ink:p.ink,secondary:p.secondary,'secondary-surface':p.secondarySurface,'secondary-ink':p.secondaryInk,'on-accent':p.onAccent,dark:p.dark,'dark-paper':p.darkPaper,'dark-ink':p.darkInk,'dark-accent':p.darkAccent,'dark-border':p.darkBorder,'dark-secondary':p.darkSecondary,'dark-secondary-surface':p.darkSecondarySurface,'dark-secondary-ink':p.darkSecondaryInk,'dark-on-accent':p.darkOnAccent};
 return Object.entries(tokens).map(([name,colour])=>`--class-${name}:${colour}`).join(';');
}
export function applyClassPalette(element,value,id=''){
 if(!element)return;
 element.dataset.classTheme=id;
 for(const declaration of classPaletteStyle(value,id).split(';')){
  const [name,color]=declaration.split(':');element.style.setProperty(name,color);
 }
}
// Dominant, distinct colours rather than the cover's average muddy colour.
export function paletteFromPixels(pixels){
 const bins=new Map();for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]<180)continue;const color=[pixels[i],pixels[i+1],pixels[i+2]],max=Math.max(...color),min=Math.min(...color);if(max>238&&min>220||max<35)continue;const key=color.map(x=>Math.min(255,Math.round(x/32)*32)).join(',');bins.set(key,(bins.get(key)||0)+1);}
 const ranked=[...bins].map(([key,count])=>({color:key.split(',').map(Number),count})).sort((a,b)=>b.count-a.count),chosen=[];
 for(const {color}of ranked){if(chosen.every(other=>color.reduce((sum,x,i)=>sum+(x-other[i])**2,0)>3600))chosen.push(color);if(chosen.length===3)break;}
 if(!chosen.length)chosen.push([83,109,135]);while(chosen.length<3)chosen.push(chosen[0].map(x=>Math.min(255,x+45*chosen.length)));
 return {id:'cover',colors:chosen.map(hex)};
}
