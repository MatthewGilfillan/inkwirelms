import {zoomURL} from './zoom-model.mjs';
import {escape} from './workspace-shared.js';
import {calendarGrid,zonedClock,shiftMonth} from './calendar-model.mjs';
export const monthTitle=month=>new Intl.DateTimeFormat('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(month+'-01T12:00:00Z'));
export const dayLabel=day=>new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
export function calendarRequestRange(month){
 const days=calendarGrid(month),end=new Date(days.at(-1)+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+1);
 return {from:days[0],to:end.toISOString().slice(0,10)};
}
export function followingMonths(month,count=2){return Array.from({length:count},(_,i)=>shiftMonth(month,i)).filter(value=>value>='2000-01'&&value<='2100-12');}
export function monthEvents(events,month,classId=''){
 return events.filter(event=>(!classId||event.classId===classId)&&(event.dates||[event.date]).some(day=>day.startsWith(month)));
}
function eventLabel(event,zone,day){
 const start=zonedClock(event.startsAt,zone),end=zonedClock(event.endsAt,zone);
 if(day>start.date)return 'Until '+end.time+' · continued';
 return `${start.time}–${end.time}${end.date!==start.date?' (ends '+end.date+')':''}`;
}
function eventButton(event,zone,day){
 const label=eventLabel(event,zone,day);let join='';try{join=event.status!=='cancelled'?zoomURL(event.zoom?.joinURL):'';}catch{ /* intentionally ignored */ }
 const org=event.organisation,icon=org&&/^\/api\/organisation-branding\/[a-f0-9-]{36}\/(icon|logo)\?v=\d+$/.test(org.iconUrl||'');
 const mark=org?`<span class="calendar-school-mark" title="${escape(org.name)}">${icon?`<img src="${escape(org.iconUrl)}" alt="${escape(org.name)}" loading="lazy">`:`<span role="img" aria-label="${escape(org.name)}">${escape((org.name||'S').slice(0,1))}</span>`}</span>`:'';
 const zoom=join?`<a class="calendar-zoom" href="${escape(join)}" target="_blank" rel="noopener noreferrer" aria-label="${escape('Join Zoom lesson · '+event.className+' · '+event.title)}" title="${escape('Join Zoom'+(event.zoom.meetingId?' · '+event.zoom.meetingId:'')+(event.zoom.passcode?' · Passcode: '+event.zoom.passcode:''))}"><svg viewBox="0 0 24 24" width="19" height="19" fill="currentColor" aria-hidden="true"><path d="M3 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a3 3 0 0 1-3-3V6a1 1 0 0 1 1-1Zm15 4 4-3v12l-4-3Z"/></svg><span>Join Zoom</span></a>`:'';
 return `<article class="calendar-lesson ${event.status==='cancelled'?'is-cancelled':''}" data-calendar-class="${escape(event.classId)}" data-calendar-palette="${escape(JSON.stringify(event.classPalette||null))}"><button type="button" class="calendar-event ${event.status==='cancelled'?'is-cancelled':''}" data-event="${escape(event.id)}" aria-label="${escape(label+' · '+event.className+(org?' · '+org.name:'')+' · '+event.title+(event.status==='cancelled'?' · Cancelled':''))}"><time datetime="${escape(event.startsAt)}">${escape(label)}</time><strong class="calendar-class-name">${mark}<span>${escape(event.className)}</span></strong><span>${escape(event.title)}</span>${event.status==='cancelled'?'<span>Cancelled</span>':''}${event.billing?`<small>${escape(event.billing)}</small>`:''}</button>${zoom}</article>`;
}
export function calendarMonthHTML({month,events,mode,zone,classId='',first=false,now=Date.now()}){
 const selected=monthEvents(events,month,classId),today=zonedClock(now,zone).date;
 const heading=`<div class="calendar-section-heading ${first?'calendar-first-heading':''}"><h2>${monthTitle(month)}</h2><span>${selected.filter(e=>e.status!=='cancelled').length} scheduled${selected.some(e=>e.status==='cancelled')?' · '+selected.filter(e=>e.status==='cancelled').length+' cancelled':''}</span></div>`;
 const body=mode==='month'?`<div class="calendar-weekdays" aria-hidden="true">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=>`<span>${day}</span>`).join('')}</div><div class="calendar-month">${calendarGrid(month).map(day=>{const inside=day.startsWith(month);return `<section class="calendar-day ${inside?'':'outside-month'} ${day===today?'is-today':''}" ${inside?`aria-label="${dayLabel(day)}"`:'aria-hidden="true"'}><h3><time datetime="${day}" ${day===today?'aria-current="date"':''}>${Number(day.slice(-2))}</time></h3>${inside?selected.filter(event=>(event.dates||[event.date]).includes(day)).map(event=>eventButton(event,zone,day)).join(''):''}</section>`;}).join('')}</div>`:
 selected.length?`<div class="calendar-agenda">${[...new Set(selected.flatMap(event=>event.dates||[event.date]).filter(day=>day.startsWith(month)))].sort().map(day=>`<section aria-label="${dayLabel(day)}"><h3>${dayLabel(day)}</h3>${selected.filter(event=>(event.dates||[event.date]).includes(day)).map(event=>eventButton(event,zone,day)).join('')}</section>`).join('')}</div>`:'<p class="calendar-empty">No lessons scheduled this month.</p>';
 return `<section class="calendar-month-section" data-calendar-month="${month}" aria-label="${monthTitle(month)}">${heading}${body}</section>`;
}
