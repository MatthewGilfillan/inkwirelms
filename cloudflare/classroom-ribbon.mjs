const fail = (message, status = 400) =>
  Object.assign(new Error(message), { status });

export function changeRibbonTool(state, input, roster, now) {
  switch (input.tool) {
    case 'stopwatch': {
      const watch = state.stopwatch || { elapsed: 0, startedAt: null };
      if (input.action === 'reset')
        state.stopwatch = { elapsed: 0, startedAt: null };
      else if (input.action === 'start')
        state.stopwatch = { ...watch, startedAt: watch.startedAt ?? now };
      else if (input.action === 'pause')
        state.stopwatch = {
          elapsed:
            watch.elapsed +
            (watch.startedAt == null ? 0 : Math.max(0, now - watch.startedAt)),
          startedAt: null,
        };
      else throw fail('Choose a stopwatch action.');
      break;
    }
    case 'picker': {
      if (!roster.length) throw fail('There are no students to pick.');
      const student = roster[Math.floor(Math.random() * roster.length)];
      state.picker = { name: student.name, at: now };
      break;
    }
    case 'poll': {
      if (input.action === 'close' && state.poll) {
        state.poll.open = false;
        break;
      }
      const question = String(input.question || '').trim();
      const options = Array.isArray(input.options)
        ? input.options.map((value) => String(value).trim())
        : [];
      if (
        input.action !== 'open' ||
        !question ||
        question.length > 300 ||
        options.length < 2 ||
        options.length > 6 ||
        options.some((value) => !value || value.length > 120) ||
        new Set(options).size !== options.length
      )
        throw fail('Enter a question and two to six distinct choices.');
      state.poll = {
        id: crypto.randomUUID(),
        question,
        options,
        open: true,
        ballots: {},
      };
      break;
    }
    case 'buzzer': {
      if (input.action === 'open')
        state.buzzer = { id: crypto.randomUUID(), open: true, winner: null };
      else if (input.action === 'close' && state.buzzer)
        state.buzzer.open = false;
      else throw fail('Choose a buzzer action.');
      break;
    }
    default:
      throw fail('Unknown classroom tool.');
  }
}

export function visibleTools(state, own = []) {
  if (!state.poll) return state;
  const { ballots = {}, ...poll } = state.poll;
  const counts = poll.options.map(() => 0);
  for (const choice of Object.values(ballots))
    if (Number.isInteger(choice) && choice >= 0 && choice < counts.length)
      counts[choice]++;
  return {
    ...state,
    poll: {
      ...poll,
      counts,
      myChoice: own.length === 1 ? (ballots[own[0].id] ?? null) : null,
    },
  };
}

export async function submitResponse(db, cid, student, input, now) {
  let result;
  if (
    input.tool === 'poll' &&
    Number.isInteger(input.choice) &&
    input.choice >= 0
  ) {
    const path = '$.poll.ballots.' + JSON.stringify(student.id);
    result = await db
      .prepare(
        `UPDATE classroom_tools SET state_json=json_set(state_json,?,?), revision=revision+1,updated_at=? WHERE class_id=? AND json_extract(state_json,'$.poll.id')=? AND json_extract(state_json,'$.poll.open')=1 AND json_type(state_json,?) IS NULL AND ? < json_array_length(state_json,'$.poll.options')`,
      )
      .bind(path, input.choice, now, cid, input.id, path, input.choice)
      .run();
  } else if (input.tool === 'buzzer') {
    result = await db
      .prepare(
        `UPDATE classroom_tools SET state_json=json_set(state_json,'$.buzzer.winner',?), revision=revision+1,updated_at=? WHERE class_id=? AND json_extract(state_json,'$.buzzer.id')=? AND json_extract(state_json,'$.buzzer.open')=1 AND json_extract(state_json,'$.buzzer.winner') IS NULL`,
      )
      .bind(student.name, now, cid, input.id)
      .run();
  } else throw fail('Invalid classroom response.');
  if (!result.meta.changes)
    throw fail(
      'This activity has already received a response or has closed.',
      409,
    );
}
