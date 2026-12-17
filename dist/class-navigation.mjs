const key=userId=>'inkwire:last-class:'+userId;

export function lastClassLocation(userId){
  if(!userId)return null;
  try{
    const location=JSON.parse(localStorage.getItem(key(userId)));
    return typeof location?.classId==='string'&&typeof location.tab==='string'?location:null;
  }catch{return null;}
}

export function rememberClassLocation(userId,classId,tab){
  if(!userId)return;
  try{localStorage.setItem(key(userId),JSON.stringify({classId,tab}));}catch{ /* intentionally ignored */ }
}
