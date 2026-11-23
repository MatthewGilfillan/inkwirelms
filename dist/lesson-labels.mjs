import {lessonInstant,zonedClock} from './calendar-model.mjs';
import {validDate} from './course-model.mjs';
import {lessonTiming} from './schedule-model.mjs';

const generatedTitle=/^(?:week\s+\d+(?:(?:\s*[-–—·:]\s*|\s+)lesson\s+\d+)?|lesson\s+\d+)$/i;

export function lessonTopic(title){
  const value=title?.trim()||'';
  return generatedTitle.test(value)?'':value;
}

const dateFormat=new Intl.DateTimeFormat('en-US',{
  timeZone:'UTC',weekday:'long',month:'long',day:'numeric',year:'numeric',
});

export function timelineLessonDateTime(course,lesson){
  const {date,startTime,lessonMinutes}=lessonTiming(course,lesson);
  if(!validDate(date))return 'Date to be set';
  const day=dateFormat.format(new Date(date+'T12:00:00Z')).replace(', ',' ');
  try{
    const start=lessonInstant(date,startTime,course.timeZone);
    const end=zonedClock(start+lessonMinutes*60000,course.timeZone);
    const overnight=end.date!==date?' (next day)':'';
    return `${day} - ${startTime}-${end.time}${overnight}`;
  }catch{
    return day;
  }
}
