import {escape} from './workspace-shared.js';

// Aggregate votes only. The API withholds counts until the teacher shares
// results and the viewing student has submitted their own first response.
export function pollChartHTML(poll){
  if(!Array.isArray(poll.counts))return `<p class="quiz-poll-message">${poll.responded?'Response saved. Your teacher has not shared the class results yet.':'Submit your response to see the results when your teacher shares them.'}</p>`;
  return `<div class="quiz-poll-chart"><p class="quiz-poll-total"><strong>${poll.totalVotes} response${poll.totalVotes===1?'':'s'}</strong> · Not graded</p>${poll.options.map((option,i)=>{
    const count=poll.counts[i]||0,percent=poll.totalVotes?Math.round(count/poll.totalVotes*100):0;
    return `<div class="quiz-poll-row"><span>${escape(option)}</span><strong>${count} <small>(${percent}%)</small></strong><progress value="${count}" max="${Math.max(1,poll.totalVotes)}" aria-label="${escape(option)}: ${count} responses, ${percent}%"></progress></div>`;
  }).join('')}</div>`;
}

// Refresh only the chart: preserve focus and never replace a response in progress.
export function watchPollResults({root,load,select=value=>value,preview=false}){
  let alive=true,inFlight=false;
  async function refresh(){
    if(!alive||inFlight||document.hidden)return;
    if(preview){root.innerHTML='<p class="quiz-poll-message">Class results will appear here after your teacher shares them. This preview does not collect votes.</p>';return;}
    if(!load)return;
    inFlight=true;
    try{const polls=select(await load());if(alive)root.innerHTML=polls.map(p=>`<article class="quiz-poll-result"><h4>${escape(p.prompt)}</h4>${pollChartHTML(p)}</article>`).join('');}
    catch{if(alive)root.textContent='Results are temporarily unavailable. Reconnecting…';}
    finally{inFlight=false;}
  }
  root.setAttribute('aria-label','Class poll results');refresh();
  const interval=preview?null:setInterval(refresh,5000);
  document.addEventListener('visibilitychange',refresh);
  return {destroy(){alive=false;clearInterval(interval);document.removeEventListener('visibilitychange',refresh);}};
}
