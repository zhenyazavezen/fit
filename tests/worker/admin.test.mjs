import test from 'node:test';
import assert from 'node:assert/strict';
import { handle } from '../../worker/src/index.js';
import { makeD1, makeInitData, req, BOT } from './helpers.mjs';

const env = (extra = {}) => ({ DB: makeD1(), TELEGRAM_BOT_TOKEN: BOT, ALLOWED_ORIGINS: '', ...extra });
const call = async (e, r) => { try { const res = await handle(r, e); return { status: res.status, headers: res.headers, body: await res.json() }; } catch (x) { if (x.status) return { status: x.status, body: { error: { code: x.code } } }; throw x; } };
const login = async (e, user) => (await call(e, req('POST', '/auth/telegram', { body: { initData: await makeInitData(user) } }))).body;
const W = (id, o = {}) => ({ id, at: Date.now() - 1000, durationSec: 600, programId: 'b1_full_a', title: 'Тест', completed: true, ...o });
const push = (e, token, body) => call(e, req('POST', '/sync', { token, body }));
const get = (e, token, path) => call(e, req('GET', path, { token }));

test('Админка: без входа — 401, обычный пользователь — 404 (существование не раскрывается)', async () => {
  const e = env();
  assert.equal((await get(e, null, '/admin/stats')).status, 401);
  const u = await login(e, { id: 5, first_name: 'Обычный', username: 'someone' });
  for (const p of ['/admin/me', '/admin/stats', '/admin/users', '/admin/health']) assert.equal((await get(e, u.token, p)).status, 404, p);
});
test('Админка: доступ по @нику из подписанных данных Telegram, регистр не важен', async () => {
  const e = env();
  const a = await login(e, { id: 11, first_name: 'Женя', username: 'Zhenya_Zavezen' });
  const r = await get(e, a.token, '/admin/me');
  assert.equal(r.status, 200); assert.equal(r.body.admin, true); assert.equal(r.body.telegramId, '11');
  assert.match(r.headers.get('Cache-Control'), /no-store/);
});
test('Админка: чужой ник, похожий ник и отсутствие ника — отказ; по Telegram ID — доступ', async () => {
  const e = env({ ADMIN_TELEGRAM_ID: '42' });
  for (const [id, username] of [[1, 'zhenya_zavezen_'], [2, 'zhenya_zavezeN1'], [3, undefined]]) {
    const u = await login(e, { id, first_name: 'X', username });
    if (username === 'zhenya_zavezen_' || username === 'zhenya_zavezeN1' || username === undefined) assert.equal((await get(e, u.token, '/admin/stats')).status, 404);
  }
  const byId = await login(e, { id: 42, first_name: 'Админ', username: 'other_name' });
  assert.equal((await get(e, byId.token, '/admin/me')).body.byId, true);
});
test('Админка: только чтение — POST/DELETE отклоняются', async () => {
  const e = env(); const a = await login(e, { id: 11, first_name: 'Ж', username: 'zhenya_zavezen' });
  assert.equal((await call(e, req('POST', '/admin/stats', { token: a.token, body: {} }))).status, 404);
  assert.equal((await call(e, req('DELETE', '/admin/users', { token: a.token }))).status, 404);
});
test('Админка: статистика считает пользователей, завершённые тренировки, время и топ программ', async () => {
  const e = env(); const a = await login(e, { id: 11, first_name: 'Ж', username: 'zhenya_zavezen' });
  const b = await login(e, { id: 12, first_name: 'Б', username: 'b_user' });
  await push(e, a.token, { sessions: [W('w1'), W('w2'), W('w3', { completed: false })] });
  await push(e, b.token, { sessions: [W('x1', { programId: 'b2_other', title: 'Другая', durationSec: 300 })] });
  await push(e, b.token, { deleted: ['x1'] });
  const s = (await get(e, a.token, '/admin/stats')).body;
  assert.equal(s.users, 2); assert.equal(s.new[1], 2); assert.equal(s.active[7], 2);
  assert.equal(s.workouts.total, 3); assert.equal(s.workouts.full, 2); assert.equal(s.workouts.totalSec, 1800); assert.equal(s.usersWithWorkout, 1);   // прерванная запись тоже тренировка (как в приложении и рейтинге)
  assert.equal(s.topPrograms[0].id, 'b1_full_a'); assert.equal(s.topPrograms[0].n, 3);
  assert.equal(s.growth.length, 30); assert.equal(s.growth.at(-1).n, 2);
  const txt = JSON.stringify(s); assert.ok(!/token|session/i.test(txt.replace(/workouts|usersWithWorkout/g, '')));
});
test('Админка: список пользователей — страницы, статусы, без токенов и полных id', async () => {
  const e = env(); const a = await login(e, { id: 11, first_name: 'Ж', username: 'zhenya_zavezen' });
  for (let i = 0; i < 5; i++) await login(e, { id: 100 + i, first_name: 'U' + i, username: 'u' + i });
  await push(e, a.token, { sessions: [W('w1'), W('w2', { at: Date.now() - 2 * DAY_MS }), W('w3', { completed: false })] });
  const p1 = (await get(e, a.token, '/admin/users?limit=3')).body, p2 = (await get(e, a.token, '/admin/users?limit=3&offset=3')).body;
  assert.equal(p1.total, 6); assert.equal(p1.users.length, 3); assert.equal(p2.users.length, 3);
  const me = [...p1.users, ...p2.users].find((u) => u.username === 'zhenya_zavezen');
  assert.equal(me.workouts, 3); assert.equal(me.fullWorkouts, 2); assert.equal(me.activeDays, 2); assert.equal(me.status, 'active'); assert.equal(me.id.length, 8);
  assert.ok(!('token' in me));
  assert.equal((await get(e, a.token, '/admin/users?limit=9999')).body.users.length, 6);
});
test('Админка: состояние сервера', async () => {
  const e = env(); const a = await login(e, { id: 11, first_name: 'Ж', username: 'zhenya_zavezen' });
  const h = (await get(e, a.token, '/admin/health')).body;
  assert.equal(h.db, 'ok'); assert.equal(h.rows.accounts, 1);
  assert.ok(h.audit.some((x) => x.event === 'account_created'));
});
const DAY_MS = 86400_000;

test('Заходы: /me/open считает заходы за день, обновляет «был в сети», панель показывает', async () => {
  const e = env();
  const a = await login(e, { id: 11, first_name: 'Женя', username: 'zhenya_zavezen' });
  const u = await login(e, { id: 7, first_name: 'Аня', username: 'anya' });
  e.DB.raw.prepare('UPDATE accounts SET last_seen_at = 1000').run();
  assert.equal((await call(e, req('POST', '/me/open', { token: u.token, body: {} }))).status, 200);
  assert.equal((await call(e, req('POST', '/me/open', { token: u.token, body: {} }))).status, 200);
  assert.equal((await call(e, req('POST', '/me/open', { token: null, body: {} }))).status, 401);
  const s = (await get(e, a.token, '/admin/stats')).body;
  assert.equal(s.visits[1].users, 1); assert.equal(s.visits[1].opens, 2); assert.equal(s.visits[30].opens, 2);
  const list = (await get(e, a.token, '/admin/users')).body.users;
  const anya = list.find((x) => x.username === 'anya');
  assert.equal(anya.opens7, 2); assert.ok(anya.lastSeenAt > 1000);
});
test('Новый пользователь: админу уходит сообщение в Telegram; повторный вход и сам админ — нет; сбой отправки не ломает вход', async () => {
  const e = env();
  const sent = [];
  const fetchImpl = async (url, o) => { sent.push({ url, body: JSON.parse(o.body) }); return { ok: true }; };
  const run = async (user, opts = { fetchImpl }) => { const res = await handle(req('POST', '/auth/telegram', { body: { initData: await makeInitData(user) } }), e, opts); return res.json(); };
  await run({ id: 11, first_name: 'Женя', username: 'zhenya_zavezen' });          // админ входит первым: уведомлять не о ком
  assert.equal(sent.length, 0);
  await run({ id: 7, first_name: 'Аня', last_name: 'К', username: 'anya' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.chat_id, '11'); assert.match(sent[0].body.text, /Аня К · @anya/); assert.match(sent[0].body.text, /Всего пользователей: 2/);
  assert.match(sent[0].url, /^https:\/\/api\.telegram\.org\/bot.*\/sendMessage$/);
  await run({ id: 7, first_name: 'Аня', username: 'anya' });                      // не новый
  assert.equal(sent.length, 1);
  const r = await run({ id: 8, first_name: 'Боб' }, { fetchImpl: async () => { throw new Error('net'); } });
  assert.equal(r.isNew, true);
});
