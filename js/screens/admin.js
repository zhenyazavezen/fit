// Панель разработчика. Данные — только агрегаты с сервера; права проверяет сервер при каждом запросе.
import { h } from '../util.js';
import { t } from '../i18n.js';
import { topbar, spinner, badge, empty } from '../ui.js';
import { api } from '../api.js';
import { auth } from '../auth.js';
import { spentLabel } from '../format.js';
import { CONFIG } from '../config.js';

const get = (path) => api('/admin' + path, { token: auth.token });
const DAY = 86400_000;

function ago(ts, now) {
  const m = Math.floor((now - ts) / 60_000);
  if (m < 5) return t('admin.justNow');
  if (m < 60) return t('admin.minAgo', { n: m });
  if (m < 24 * 60 && new Date(ts).getUTCDate() === new Date(now).getUTCDate()) return t('admin.hoursAgo', { n: Math.floor(m / 60) });
  const d = Math.floor((now - ts) / DAY);
  return d <= 0 ? t('admin.today') : d === 1 ? t('admin.yesterday') : t('admin.daysAgo', { n: d });
}
const fact = (v, l) => h('div', { class: 'fact' }, h('div', { class: 'v' }, String(v)), h('div', { class: 'l' }, l));
const group = (title) => h('h2', { class: 'h3 group-title' }, title);

function bars(growth) {
  const max = Math.max(1, ...growth.map((g) => g.n));
  return h('div', { class: 'adm-bars', role: 'img', 'aria-label': t('admin.growth') },
    ...growth.map((g) => h('i', { class: g.n ? '' : 'zero', style: { height: Math.max(4, Math.round((g.n / max) * 100)) + '%' }, title: `${g.day}: ${g.n}` })));
}

export default function admin() {
  const el = h('div');
  const body = h('div', { class: 'pad stack' }, spinner());
  el.append(topbar({ title: t('admin.title') }), body);
  let alive = true;
  const STATUS = { new: t('admin.st.new'), active: t('admin.st.active'), sleeping: t('admin.st.sleeping'), lost: t('admin.st.lost') };

  const userRow = (u, now) => h('div', { class: 'item adm-user' },
    h('div', { class: 'grow' },
      h('div', { class: 't' }, u.name || t('admin.noName'), u.username ? h('span', { class: 'muted' }, ' · @' + u.username) : null),
      h('div', { class: 'small muted' }, t('admin.userLine', { seen: ago(u.lastSeenAt, now), o: u.opens7 || 0, w: u.workouts, d: u.activeDays, time: u.totalSec ? spentLabel(u.totalSec) : '—' }))),
    badge(STATUS[u.status] || u.status));

  async function load() {
    try {
      const [s, us, hl] = await Promise.all([get('/stats'), get('/users?limit=20'), get('/health')]);
      if (!alive) return;
      const now = s.at;
      const usersList = h('div', { class: 'list' }, ...us.users.map((u) => userRow(u, now)));
      let offset = us.users.length;
      const more = h('button', { class: 'btn secondary', onClick: async (e) => {
        e.currentTarget.disabled = true;
        try { const p = await get('/users?limit=20&offset=' + offset); p.users.forEach((u) => usersList.append(userRow(u, now))); offset += p.users.length; if (offset >= p.total) more.remove(); else more.disabled = false; }
        catch { more.disabled = false; }
      } }, t('admin.more'));
      body.replaceChildren(
        group(t('admin.audience')),
        h('div', { class: 'facts' }, fact(s.users, t('admin.users')), fact(s.usersWithWorkout, t('admin.trained')), fact(s.comp ? s.comp.global : '—', t('admin.ratingGlobal'))),
        h('h3', { class: 'small muted', style: { margin: '10px 0 -4px' } }, t('admin.new')),
        h('div', { class: 'facts' }, fact(s.new[1], t('admin.day')), fact(s.new[7], t('admin.weekP')), fact(s.new[30], t('admin.monthP'))),
        h('h3', { class: 'small muted', style: { margin: '10px 0 -4px' } }, t('admin.active')),
        h('div', { class: 'facts' }, fact(s.active[1], t('admin.day')), fact(s.active[7], t('admin.weekP')), fact(s.active[30], t('admin.monthP'))),
        h('h3', { class: 'small muted', style: { margin: '10px 0 -4px' } }, t('admin.visited')),
        h('div', { class: 'facts' }, fact(s.visits[1].users, t('admin.day')), fact(s.visits[7].users, t('admin.weekP')), fact(s.visits[30].users, t('admin.monthP'))),
        h('div', { class: 'small muted' }, t('admin.opensLine', { a: s.visits[1].opens, b: s.visits[7].opens })),
        h('div', { class: 'small muted' }, t('admin.periodNote')),
        group(t('admin.workouts')),
        h('div', { class: 'facts' }, fact(s.workouts.total, t('admin.done')), fact(s.workouts.full, t('admin.full')), fact(spentLabel(s.workouts.totalSec), t('admin.time'))),
        h('div', { class: 'small muted' }, t('admin.week', { n: s.workouts.last7, time: spentLabel(s.workouts.last7Sec) })),
        group(t('admin.growth')), h('div', { class: 'card' }, bars(s.growth), h('div', { class: 'small muted', style: { marginTop: '6px' } }, t('admin.growthNote'))),
        group(t('admin.top')),
        s.topPrograms.length ? h('div', { class: 'list' }, ...s.topPrograms.map((p) => h('div', { class: 'item' }, h('div', { class: 'grow t' }, p.title || p.id), h('div', { class: 'value' }, String(p.n))))) : empty({ icon: 'info', title: t('admin.noData') }),
        ...(s.comp ? [group(t('admin.rating')), h('div', { class: 'facts' }, fact(s.comp.global, t('admin.ratingGlobal')), fact(s.comp.rooms, t('admin.ratingRooms')))] : []),
        group(t('admin.usersList', { n: us.total })), usersList, us.total > offset ? more : null,
        group(t('admin.server')),
        h('div', { class: 'list' },
          h('div', { class: 'item' }, h('div', { class: 'grow t' }, t('admin.db')), h('div', { class: 'value' }, hl.db === 'ok' ? `OK · ${hl.dbMs} ${t('admin.ms')}` : hl.db)),
          h('div', { class: 'item' }, h('div', { class: 'grow t' }, t('admin.version')), h('div', { class: 'value' }, CONFIG.version + ' · ' + (document.querySelector('meta[name="build"]')?.content || 'dev'))),
          h('div', { class: 'item' }, h('div', { class: 'grow t' }, t('admin.rows')), h('div', { class: 'value' }, `${hl.rows.accounts} / ${hl.rows.workouts} / ${hl.rows.docs}`))),
        h('div', { class: 'small muted' }, t('admin.rowsNote')),
        h('button', { class: 'btn secondary', onClick: () => { body.replaceChildren(spinner()); load(); } }, t('admin.refresh')));
    } catch (e) {
      if (alive) body.replaceChildren(empty({ icon: 'info', title: t('admin.denied'), text: e?.status === 404 ? t('admin.deniedText') : t('admin.errText') }));
    }
  }
  load();
  return { el, destroy() { alive = false; } };
}
