// «Мой день»: расписание дел по дням недели и история дел. Дела расписания сами появляются в списке «Дела на сегодня».
import { h, icon, uid } from '../util.js';
import { t } from '../i18n.js';
import { todos as todayTodos, workoutsToday, weekdayOf } from '../store.js';
import { dayKey } from '../dates.js';
import { topbar, chip, confirmDialog, toast } from '../ui.js';

const ALL = [1, 2, 3, 4, 5, 6, 7];
const daysLabel = (days) => (days.length === 7 ? t('myday.everyDay') : days.map((n) => t('day.' + (n - 1))).join(', '));

export default function myday({ kind } = {}) {
  const wk = kind === 'workouts', todos = wk ? workoutsToday : todayTodos, P = wk ? 'mywk' : 'myday';
  const today = dayKey(Date.now());
  const st = { wd: weekdayOf(today), all: false };
  const el = h('div'), body = h('div', { class: 'pad stack' });
  el.append(topbar({ title: t(P + '.title') }), body);

  const input = h('input', { class: 'input', type: 'text', maxlength: '160', placeholder: t(P + '.add'), 'aria-label': t(P + '.add'), enterkeyhint: 'done', autocomplete: 'off' });   // один раз: набранный текст не пропадает при смене дня
  const add = () => { const v = input.value.replace(/\s+/g, ' ').trim(); if (v) schedule(v, st.all ? ALL : [st.wd]); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  const schedule = (text, days) => {
    let cur = todos.daily();
    for (const x of [].concat(text)) {
      const key = x.trim().toLowerCase(), ex = cur.find((r) => r.t.trim().toLowerCase() === key);
      if (ex) cur = cur.map((r) => (r === ex ? { ...r, days: [...new Set([...r.days, ...days])].sort((a, b) => a - b) } : r));
      else cur = [...cur, { id: 'r_' + uid(), t: x, days }];
    }
    todos.setDaily(cur); input.value = ''; draw();
  };
  const unschedule = (r, wd) => {
    const rest = r.days.filter((n) => n !== wd), all = todos.daily();
    todos.setDaily(rest.length ? all.map((x) => (x.id === r.id ? { ...x, days: rest } : x)) : all.filter((x) => x.id !== r.id));
    if (wd === weekdayOf(today)) todos.set(today, todos.get(today).filter((x) => x.src !== r.id));   // сегодняшняя копия тоже уходит
    draw();
  };

  const forget = async (text) => {
    if (!(await confirmDialog({ title: t('myday.forgetTitle'), text: t('myday.forgetText', { name: text }), confirm: t('common.delete'), danger: true }))) return;
    todos.forget(text); toast(t('myday.forgotten')); draw();
  };

  function draw() {
    const mine = todos.daily().filter((r) => r.days.includes(st.wd));
    const hist = todos.history().filter((x) => x.t.trim());

    body.replaceChildren(
      h('p', { class: 'muted small' }, t(P + '.intro')),
      h('h2', { class: 'h3 group-title' }, t(P + '.schedule')),
      h('div', { class: 'days-row', role: 'group' }, ...ALL.map((n) => chip({ label: t('day.' + (n - 1)), pressed: st.wd === n, onClick: () => { st.wd = n; draw(); } }))),
      mine.length
        ? h('div', { class: 'list' }, ...mine.map((r) => h('div', { class: 'item' }, icon('repeat'),
            h('div', { class: 'grow' }, h('div', { class: 't' }, r.t), h('div', { class: 's' }, daysLabel(r.days))),
            h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('myday.removeFromDay'), onClick: () => unschedule(r, st.wd) }, icon('x', 18)))))
        : h('p', { class: 'muted small' }, t(P + '.emptyDay', { day: t('day.' + (st.wd - 1)) })),
      h('div', { class: 'cl-addrow' }, input, h('button', { class: 'btn cl-add', type: 'button', 'aria-label': t(P + '.add'), onClick: add }, icon('plus'))),
      chip({ label: t('myday.everyDay'), pressed: st.all, iconName: 'repeat', onClick: () => { st.all = !st.all; draw(); } }),
      h('h2', { class: 'h3 group-title' }, t(P + '.history')),
      hist.length
        ? h('div', { class: 'stack', style: { gap: '8px' } }, h('p', { class: 'small muted' }, t(P + '.historyHint', { day: t('day.' + (st.wd - 1)) })),
            h('div', { class: 'list' }, ...hist.map((x) => h('div', { class: 'item' }, h('div', { class: 'grow t' }, x.t),
              h('button', { class: 'link-btn row-flex', type: 'button', style: { gap: '4px' }, onClick: () => schedule(x.t, st.all ? ALL : [st.wd]) }, icon('plus', 16), t('myday.toSchedule')),
              h('button', { class: 'icon-btn', type: 'button', 'aria-label': t('myday.forget'), onClick: () => forget(x.t) }, icon('trash', 18))))))
        : h('p', { class: 'muted small' }, t(P + '.noHistory')));
  }
  draw();
  return { el };
}
