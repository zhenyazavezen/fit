// @ts-check
// Заходы в приложение и уведомление администратору о новом пользователе.
// Хранится только: аккаунт, день (UTC), число заходов, время первого и последнего. Без IP и содержимого.
const done = new WeakSet();
const norm = (s) => String(s ?? '').trim().replace(/^@/, '').toLowerCase();
export const dayOf = (ms) => new Date(ms).toISOString().slice(0, 10);

export async function ensureSchema(db) {
  if (done.has(db)) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS daily_activity (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, day TEXT NOT NULL,
    opens INTEGER NOT NULL DEFAULT 0, first_at INTEGER NOT NULL, last_at INTEGER NOT NULL,
    PRIMARY KEY (account_id, day)) STRICT, WITHOUT ROWID`).run();
  await db.prepare('CREATE INDEX IF NOT EXISTS idx_daily_activity_day ON daily_activity(day)').run();
  done.add(db);
}

/** Запись захода: +1 к счётчику дня и «был в сети» = сейчас. */
export async function recordOpen(db, accountId, now) {
  await ensureSchema(db);
  await db.batch([
    db.prepare(`INSERT INTO daily_activity (account_id, day, opens, first_at, last_at) VALUES (?1, ?2, 1, ?3, ?3)
      ON CONFLICT(account_id, day) DO UPDATE SET opens = opens + 1, last_at = ?3`).bind(accountId, dayOf(now), now),
    db.prepare('UPDATE accounts SET last_seen_at = ?2 WHERE id = ?1').bind(accountId, now),
  ]);
}

/** Сообщение администратору в Telegram о новом пользователе. Любая ошибка проглатывается: вход важнее. */
export async function notifyNewUser(env, db, who, opts = {}) {
  try {
    const token = String(env.TELEGRAM_BOT_TOKEN || '').trim();
    if (!token) return;
    let chat = String(env.ADMIN_TELEGRAM_ID ?? '').trim();
    if (!chat) {
      const want = norm(env.ADMIN_USERNAME ?? 'zhenya_zavezen');
      const row = want ? await db.prepare(`SELECT subject FROM identities WHERE provider = 'telegram' AND lower(username) = ?1`).bind(want).first() : null;
      chat = row?.subject || '';
    }
    if (!chat || chat === String(who.subject)) return;       // админ ещё не входил / это сам админ
    const total = (await db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE merged_into IS NULL').first()).n;
    const name = [who.displayName || 'Без имени', who.username ? '@' + who.username : null].filter(Boolean).join(' · ');
    const text = `Новый пользователь ZAVEZEN_FIT\n${name}\nВсего пользователей: ${total}`;
    await (opts.fetchImpl || fetch)(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text, disable_notification: false }),
    });
  } catch { /* не критично */ }
}
