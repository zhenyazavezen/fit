// @ts-check
// Панель разработчика (ADMIN): только чтение агрегатов. Права проверяются на сервере при КАЖДОМ запросе.
// Доступ: сессия Telegram + совпадение Telegram ID (ADMIN_TELEGRAM_ID) или @ника (ADMIN_USERNAME).
// Ник и имя берутся из подписанных данных Telegram при входе; позже лучше перейти на ID (ник можно сменить).
import { HttpError } from './http.js';
import { rateLimit } from './ratelimit.js';
import { ensureSchema as ensureActivity, dayOf } from './activity.js';

const DAY = 86400_000;
const DEFAULT_ADMIN_USERNAME = 'zhenya_zavezen';
const norm = (s) => String(s ?? '').trim().replace(/^@/, '').toLowerCase();

/** Бросает 404 (а не 403), чтобы не подтверждать существование панели посторонним. */
export async function requireAdmin(env, db, auth, now) {
  const notFound = () => new HttpError(404, 'not_found', 'Маршрут не найден');
  if (auth.provider !== 'telegram') throw notFound();
  const row = await db.prepare(`SELECT subject, username FROM identities WHERE account_id = ?1 AND provider = 'telegram'`).bind(auth.accountId).first();
  if (!row) throw notFound();
  const wantId = String(env.ADMIN_TELEGRAM_ID ?? '').trim();
  const wantName = norm(env.ADMIN_USERNAME ?? DEFAULT_ADMIN_USERNAME);
  const okId = wantId !== '' && row.subject === wantId;
  const okName = wantName !== '' && norm(row.username) === wantName;
  if (!okId && !okName) throw notFound();
  await rateLimit(db, 'admin:' + auth.accountId, 120, 600, now);
  return { telegramId: row.subject, username: row.username ?? null, byId: okId };
}

const DONE = `COALESCE(json_extract(data, '$.completed'), 1) != 0`;

export async function stats(db, now = Date.now()) {
  await ensureActivity(db);
  const q = (sql, ...b) => db.prepare(sql).bind(...b).first();
  const since = (d) => now - d * DAY;
  const users = await q('SELECT COUNT(*) AS n FROM accounts WHERE merged_into IS NULL');
  const newU = {}, act = {};
  for (const d of [1, 7, 30]) {
    newU[d] = (await q('SELECT COUNT(*) AS n FROM accounts WHERE merged_into IS NULL AND created_at >= ?1', since(d))).n;
    act[d] = (await q('SELECT COUNT(*) AS n FROM accounts WHERE merged_into IS NULL AND last_seen_at >= ?1', since(d))).n;
  }
  // «Тренировка» = любая сохранённая запись (так считают приложение и рейтинг); «полностью» — только доведённые до конца.
  const w = await q(`SELECT COUNT(*) AS n, SUM(CASE WHEN ${DONE} THEN 1 ELSE 0 END) AS full, COALESCE(SUM(json_extract(data, '$.durationSec')), 0) AS sec FROM workout_sessions WHERE deleted = 0`);
  const w7 = await q(`SELECT COUNT(*) AS n, COALESCE(SUM(json_extract(data, '$.durationSec')), 0) AS sec FROM workout_sessions WHERE deleted = 0 AND at >= ?1`, since(7));
  const growthRows = (await db.prepare(
    `SELECT date(created_at / 1000, 'unixepoch') AS d, COUNT(*) AS n FROM accounts WHERE merged_into IS NULL AND created_at >= ?1 GROUP BY d`).bind(since(29)).all()).results;
  const byDay = Object.fromEntries(growthRows.map((r) => [r.d, r.n]));
  const growth = [];
  for (let i = 29; i >= 0; i--) { const d = new Date(now - i * DAY).toISOString().slice(0, 10); growth.push({ day: d, n: byDay[d] || 0 }); }
  const top = (await db.prepare(
    `SELECT COALESCE(json_extract(data, '$.programId'), json_extract(data, '$.title'), '—') AS k,
            MAX(json_extract(data, '$.title')) AS title, COUNT(*) AS n
     FROM workout_sessions WHERE deleted = 0 GROUP BY k ORDER BY n DESC LIMIT 10`).all()).results;
  const withWork = await q('SELECT COUNT(DISTINCT account_id) AS n FROM workout_sessions WHERE deleted = 0');
  const rooms = await q('SELECT COUNT(*) AS n FROM sqlite_master WHERE name = \'comp_rooms\'');
  let comp = null;
  if (rooms.n) {
    comp = {
      global: (await q('SELECT COUNT(*) AS n FROM comp_profile WHERE global = 1')).n,
      rooms: (await q('SELECT COUNT(*) AS n FROM comp_rooms')).n,
    };
  }
  const visits = {};
  for (const d of [1, 7, 30]) {
    const v = await q('SELECT COUNT(DISTINCT account_id) AS u, COALESCE(SUM(opens), 0) AS o FROM daily_activity WHERE day >= ?1', dayOf(now - (d - 1) * DAY));
    visits[d] = { users: v.u, opens: v.o };
  }
  return {
    at: now, visits,
    users: users.n, new: newU, active: act,
    usersWithWorkout: withWork.n,
    workouts: { total: w.n, full: w.full || 0, totalSec: Math.round(w.sec), last7: w7.n, last7Sec: Math.round(w7.sec) },
    growth, topPrograms: top.map((r) => ({ id: r.k, title: r.title || null, n: r.n })),
    comp,
  };
}

export async function usersPage(db, limit, offset, now = Date.now()) {
  await ensureActivity(db);
  const lim = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100), off = Math.max(Math.trunc(offset) || 0, 0);
  const rows = (await db.prepare(
    `SELECT a.id, a.created_at, a.last_seen_at, i.display_name, i.username,
       (SELECT COUNT(*) FROM workout_sessions w WHERE w.account_id = a.id AND w.deleted = 0) AS workouts,
       (SELECT COUNT(*) FROM workout_sessions w WHERE w.account_id = a.id AND w.deleted = 0 AND ${DONE.replaceAll('data', 'w.data')}) AS fullw,
       (SELECT COALESCE(SUM(json_extract(w.data, '$.durationSec')), 0) FROM workout_sessions w WHERE w.account_id = a.id AND w.deleted = 0) AS sec,
       (SELECT COUNT(DISTINCT date(w.at / 1000, 'unixepoch')) FROM workout_sessions w WHERE w.account_id = a.id AND w.deleted = 0) AS days,
       (SELECT COALESCE(SUM(d.opens), 0) FROM daily_activity d WHERE d.account_id = a.id AND d.day >= ?3) AS opens7
     FROM accounts a LEFT JOIN identities i ON i.account_id = a.id AND i.provider = 'telegram'
     WHERE a.merged_into IS NULL ORDER BY a.last_seen_at DESC LIMIT ?1 OFFSET ?2`).bind(lim, off, dayOf(now - 6 * DAY)).all()).results;
  const total = (await db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE merged_into IS NULL').first()).n;
  const status = (r) => (r.last_seen_at >= now - 2 * DAY && r.workouts === 0 && r.created_at >= now - 2 * DAY ? 'new'
    : r.last_seen_at >= now - 7 * DAY ? 'active' : r.last_seen_at >= now - 30 * DAY ? 'sleeping' : 'lost');
  return {
    total, offset: off,
    users: rows.map((r) => ({
      id: String(r.id).slice(0, 8), name: r.display_name || null, username: r.username || null,
      createdAt: r.created_at, lastSeenAt: r.last_seen_at,
      workouts: r.workouts, fullWorkouts: r.fullw, totalSec: Math.round(r.sec), activeDays: r.days, opens7: r.opens7, status: status(r),
    })),
  };
}

/** Состояние сервера: версия схемы и счётчики таблиц (без содержимого). */
export async function health(db, now = Date.now()) {
  const t0 = Date.now();
  const n = async (t) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first()).n;
  const out = { at: now, db: 'ok', rows: { accounts: await n('accounts'), sessions: await n('sessions'), workouts: await n('workout_sessions'), docs: await n('user_docs') } };
  out.dbMs = Date.now() - t0;
  out.audit = (await db.prepare('SELECT event, COUNT(*) AS n FROM audit_log WHERE at >= ?1 GROUP BY event').bind(now - 7 * DAY).all()).results;
  return out;
}
