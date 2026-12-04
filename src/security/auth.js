/**
 * 관리자 세션 생성·검증·파기 보안 미들웨어 모듈
 * - 쿠키에는 원본 세션 토큰을 HttpOnly + SameSite=Strict로 저장합니다.
 * - DB에는 원본 토큰이 아닌 HMAC-SHA256 해시만 저장하여 DB 유출 시에도 세션 탈취를 방지합니다.
 */

const db = require('../db/database');
const config = require('../config/env');
const { generateSecureToken, hashToken } = require('./crypto');

const SESSION_COOKIE_NAME = 'jt_admin_session';
const SESSION_TTL_HOURS = 8;

function cleanupExpiredSessions() {
  db.prepare(`DELETE FROM admin_sessions WHERE expires_at <= datetime('now', 'localtime')`).run();
}

function createAdminSession(adminId) {
  cleanupExpiredSessions();
  const rawToken = generateSecureToken();
  const tokenHash = hashToken(rawToken);

  db.prepare(`
    INSERT INTO admin_sessions (token_hash, admin_id, expires_at)
    VALUES (?, ?, datetime('now', 'localtime', ?))
  `).run(tokenHash, adminId, `+${SESSION_TTL_HOURS} hours`);

  return rawToken;
}

function destroyAdminSession(rawToken) {
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(tokenHash);
}

function setSessionCookie(res, rawToken) {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.nodeEnv === 'production',
    maxAge: SESSION_TTL_HOURS * 60 * 60 * 1000,
    path: '/'
  });
}

function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.nodeEnv === 'production',
    path: '/'
  });
}

function requireAdmin(req, res, next) {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (!rawToken) {
    return res.status(401).json({ ok: false, message: '관리자 로그인이 필요합니다.' });
  }

  const tokenHash = hashToken(rawToken);
  const session = db.prepare(`
    SELECT s.id AS session_id, a.id AS admin_id, a.username, a.display_name
    FROM admin_sessions s
    JOIN admins a ON a.id = s.admin_id
    WHERE s.token_hash = ?
      AND s.expires_at > datetime('now', 'localtime')
  `).get(tokenHash);

  if (!session) {
    clearSessionCookie(res);
    return res.status(401).json({ ok: false, message: '세션이 만료되었거나 유효하지 않습니다. 다시 로그인해 주세요.' });
  }

  req.admin = {
    id: session.admin_id,
    username: session.username,
    displayName: session.display_name
  };
  return next();
}

module.exports = {
  SESSION_COOKIE_NAME,
  createAdminSession,
  destroyAdminSession,
  setSessionCookie,
  clearSessionCookie,
  requireAdmin
};
