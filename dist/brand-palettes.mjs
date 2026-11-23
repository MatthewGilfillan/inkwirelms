const hex=channels=>'#'+channels.map(v=>Math.round(Math.max(0,Math.min(1,v))*255).toString(16).padStart(2,'0')).join('');
const rgb=colour=>colour.slice(1).match(/../g).map(v=>parseInt(v,16)/255);
const linear=v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4;
const srgb=v=>v<=.0031308?12.92*v:1.055*v**(1/2.4)-.055;
function oklab(channels){
 const [r,g,b]=channels.map(linear),l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
 return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s];
}
function fromLCH(lightness,chroma,hue){
 // Preserve hue while reducing chroma to fit the sRGB display gamut.
 for(let i=0;i<32;i++,chroma*=.9){
  const a=chroma*Math.cos(hue),b=chroma*Math.sin(hue),l=(lightness+.3963377774*a+.2158037573*b)**3,m=(lightness-.1055613458*a-.0638541728*b)**3,s=(lightness-.0894841775*a-1.291485548*b)**3;
  const values=[4.0767416621*l-3.3077115913*m+.2309699292*s,-1.2684380046*l+2.6097574011*m-.3413193965*s,-.0041960863*l-.7034186147*m+1.707614701*s];
  if(values.every(v=>v>=0&&v<=1)||i===31)return hex(values.map(srgb));
 }
}
// Related light/dark tones preserve hue and reduce chroma before clipping gamut.
export function colourTone(colour,lightness,chromaCap=.16){
 const [,a,b]=oklab(rgb(colour));return fromLCH(lightness,Math.min(chromaCap,Math.hypot(a,b)),Math.atan2(b,a));
}
const luminance=colour=>rgb(colour).map(linear).reduce((sum,value,i)=>sum+value*[.2126,.7152,.0722][i],0);
export function colourContrast(a,b){const x=luminance(a),y=luminance(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
export function readableColour(colour,background,minimum=4.5){
 if(colourContrast(colour,background)>=minimum)return colour;
 const [lightness,a,b]=oklab(rgb(colour)),end=colourContrast('#ffffff',background)>colourContrast('#000000',background)?1:0;
 for(let i=1;i<=40;i++){const candidate=fromLCH(lightness+(end-lightness)*i/40,Math.hypot(a,b),Math.atan2(b,a));if(colourContrast(candidate,background)>=minimum)return candidate;}
 return end?'#ffffff':'#000000';
}
export function logoPalettes(pixels){
 const bins=new Map();
 for(let i=0;i+3<pixels.length;i+=4){
  const weight=pixels[i+3]/255;if(weight<.6)continue;
  const values=[pixels[i],pixels[i+1],pixels[i+2]],key=values.map(v=>Math.round(v/20)).join(',');
  const bin=bins.get(key)||{sum:[0,0,0],count:0};bin.count+=weight;values.forEach((v,j)=>bin.sum[j]+=v*weight);bins.set(key,bin);
 }
 const ranked=[...bins.values()].map(b=>{const channels=b.sum.map(v=>v/b.count/255),lab=oklab(channels);return {count:b.count,colour:hex(channels),lab,chroma:Math.hypot(lab[1],lab[2])};}).filter(b=>!(b.lab[0]>.93&&b.chroma<.04)).sort((a,b)=>b.count-a.count);
 // Ignore a large white/grey paper background when the logo contains colours.
 const colourful=ranked.filter(b=>b.chroma>.04),candidates=colourful.length?colourful:ranked;
 const primary=candidates[0]?.colour||'#263544',lab=oklab(rgb(primary)),chroma=Math.hypot(lab[1],lab[2]),hue=chroma>.025?Math.atan2(lab[2],lab[1]):2.6;
 const secondary=candidates.find(b=>Math.hypot(...b.lab.map((v,i)=>v-lab[i]))>.14)?.colour;
 return [
  {name:'Close to the logo',primaryColour:primary,accentColour:secondary||fromLCH(.75,.1,hue+.55)},
  {name:'Contrasting accent',primaryColour:primary,accentColour:fromLCH(.74,Math.max(.09,Math.min(.16,chroma)),hue+Math.PI)},
  {name:'Soft & calm',primaryColour:fromLCH(Math.max(.42,Math.min(.6,lab[0])),Math.min(.11,chroma*.75),hue),accentColour:fromLCH(.82,Math.min(.08,Math.max(.04,chroma*.5)),hue+.6)}
 ];
}
