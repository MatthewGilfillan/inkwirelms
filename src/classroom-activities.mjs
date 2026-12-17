import { ClassroomClient } from './classroom-client.mjs';

const el = (id) => document.getElementById(id);
const make = (tag, text) =>
  Object.assign(document.createElement(tag), { textContent: text });

function duration(ms) {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  return [Math.floor(seconds / 60), seconds % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':');
}

export function initTeacherActivities(getClient, refresh) {
  let current;
  let clock;
  let dialogClient;
  const dialog = el('poll-dialog');
  const form = el('poll-form');
  function render(state) {
    current = state;
    const { poll, buzzer, stopwatch, picker } = state.tools || {};
    const elapsed = () =>
      (stopwatch?.elapsed || 0) +
      (stopwatch?.startedAt
        ? Date.now() + (getClient()?.offset || 0) - stopwatch.startedAt
        : 0);
    clearInterval(clock);
    el('stopwatch').textContent = duration(elapsed());
    if (stopwatch?.startedAt)
      clock = setInterval(() => {
        el('stopwatch').textContent = duration(elapsed());
      }, 250);
    el('watch-toggle').textContent = stopwatch?.startedAt ? 'Pause' : 'Start';
    el('picked-student').textContent = picker?.name || '';
    el('buzzer-toggle').textContent = buzzer?.open
      ? 'Close buzzer'
      : 'Open buzzer';
    el('buzzer-result').textContent =
      buzzer?.winner || (buzzer?.open ? 'Waiting for a student' : '');
    if (dialog.open && getClient() !== dialogClient) dialog.close();
    el('poll-results').replaceChildren();
    if (poll) {
      el('poll-results').append(make('strong', poll.question));
      const list = make('ul', '');
      poll.options.forEach((option, i) =>
        list.append(make('li', option + ' · ' + (poll.counts?.[i] || 0))),
      );
      el('poll-results').append(list);
    }
    el('poll-fields').hidden = !!poll?.open;
    el('poll-open').hidden = !!poll?.open;
    el('poll-close').hidden = !poll?.open;
  }
  async function send(button, body, message = 'tool-message') {
    const active = getClient();
    if (!active || button.disabled) return;
    button.disabled = true;
    el(message).textContent = '';
    try {
      await active.tool(body);
      if (getClient() === active) await refresh();
    } catch (error) {
      if (getClient() === active) el(message).textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }
  el('watch-toggle').onclick = (e) =>
    send(e.currentTarget, {
      tool: 'stopwatch',
      action: current?.tools?.stopwatch?.startedAt ? 'pause' : 'start',
    });
  el('watch-reset').onclick = (e) =>
    send(e.currentTarget, { tool: 'stopwatch', action: 'reset' });
  el('pick-student').onclick = (e) => send(e.currentTarget, { tool: 'picker' });
  el('buzzer-toggle').onclick = (e) =>
    send(e.currentTarget, {
      tool: 'buzzer',
      action: current?.tools?.buzzer?.open ? 'close' : 'open',
    });
  el('polls').onclick = () => {
    dialogClient = getClient();
    el('poll-message').textContent = '';
    dialog.showModal();
  };
  el('poll-dismiss').onclick = () => dialog.close();
  el('poll-close').onclick = (e) =>
    send(e.currentTarget, { tool: 'poll', action: 'close' }, 'poll-message');
  form.onsubmit = (event) => {
    event.preventDefault();
    const options = form.elements.choices.value
      .split('\n')
      .map((option) => option.trim())
      .filter(Boolean);
    send(
      el('poll-open'),
      {
        tool: 'poll',
        action: 'open',
        question: form.elements.question.value.trim(),
        options,
      },
      'poll-message',
    );
  };
  return render;
}

export async function initStudentActivities(classId) {
  const client = new ClassroomClient(classId);
  const root = el('student-activities');
  const heading = make('h1', 'Class activities');
  const activities = make('section', '');
  const message = make('p', '');
  message.setAttribute('role', 'status');
  root.replaceChildren(heading, activities, message);
  root.hidden = false;
  let previous = '',
    busy = false;
  async function update() {
    if (busy) return;
    busy = true;
    try {
      const state = await client.refresh();
      if (!state.canRespond)
        throw Error('Open this page with an enrolled student account.');
      const { poll, buzzer } = state.tools || {};
      const key = JSON.stringify([poll, buzzer, state.learners]);
      if (previous === key) return;
      previous = key;
      activities.replaceChildren();
      async function respond(button, body) {
        button.disabled = true;
        try {
          await client.request('/respond', {
            ...body,
            learnerId: state.learners[0]?.id,
          });
          message.textContent = 'Response received.';
        } catch (error) {
          message.textContent = error.message;
        } finally {
          previous = '';
          await update();
        }
      }
      if (poll?.open) {
        activities.append(make('h2', poll.question));
        poll.options.forEach((option, choice) => {
          const button = make('button', option);
          button.disabled = Number.isInteger(poll.myChoice);
          if (poll.myChoice === choice) button.textContent += ' ✓';
          button.onclick = () =>
            respond(button, { tool: 'poll', id: poll.id, choice });
          activities.append(button);
        });
      }
      if (buzzer?.open || buzzer?.winner) {
        activities.append(make('h2', 'Buzzer'));
        if (buzzer.winner)
          activities.append(make('p', buzzer.winner + ' buzzed first.'));
        else {
          const button = make('button', 'Buzz in');
          button.onclick = () =>
            respond(button, { tool: 'buzzer', id: buzzer.id });
          activities.append(button);
        }
      }
      if (!activities.children.length)
        activities.append(
          make('p', 'Waiting for your teacher to open a poll or buzzer.'),
        );
    } catch (error) {
      message.textContent = error.message;
    } finally {
      busy = false;
    }
  }
  await update();
  const timer = setInterval(update, 2000);
  window.addEventListener('pagehide', () => clearInterval(timer), {
    once: true,
  });
}
