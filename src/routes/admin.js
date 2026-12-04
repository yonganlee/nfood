/**
 * 사장님 전용 관리자 REST API 라우터
 * - 로그인/로그아웃, 대시보드 통계, 예약 복호화 조회 및 상태 변경, 메뉴 CRUD, 후기 관리, 매장 정보 수정
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db/database');
const { decryptText, hashPassword, verifyPassword } = require('../security/crypto');
const {
  SESSION_COOKIE_NAME,
  createAdminSession,
  destroyAdminSession,
  setSessionCookie,
  clearSessionCookie,
  requireAdmin
} = require('../security/auth');

const router = express.Router();

// 관리자 로그인 무차별 대입 공격(Brute-force) 방어
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15분
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: '로그인 시도가 너무 많습니다. 15분 후 다시 시도해 주세요.' }
});

function sanitizeString(value, maxLength) {
  return String(value || '').trim().slice(0, maxLength);
}

// 1. 관리자 로그인
router.post('/login', loginLimiter, (req, res) => {
  const username = sanitizeString(req.body?.username, 40);
  const password = String(req.body?.password || '');

  if (!username || !password) {
    return res.status(400).json({ ok: false, message: '아이디와 비밀번호를 모두 입력해 주세요.' });
  }

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!admin || !verifyPassword(password, admin.password_hash)) {
    return res.status(401).json({ ok: false, message: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  }

  const rawToken = createAdminSession(admin.id);
  setSessionCookie(res, rawToken);

  return res.json({
    ok: true,
    message: '관리자 로그인에 성공했습니다.',
    admin: {
      id: admin.id,
      username: admin.username,
      displayName: admin.display_name
    }
  });
});

// 2. 관리자 로그아웃
router.post('/logout', (req, res) => {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME];
  destroyAdminSession(rawToken);
  clearSessionCookie(res);
  return res.json({ ok: true, message: '로그아웃되었습니다.' });
});

// 이하 모든 관리자 API는 세션 인증 필수
router.use(requireAdmin);

// 3. 현재 로그인 관리자 정보 확인
router.get('/me', (req, res) => {
  return res.json({ ok: true, admin: req.admin });
});

// 4. 관리자 비밀번호 변경
router.put('/password', (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');

  if (newPassword.length < 8 || newPassword.length > 64) {
    return res.status(400).json({ ok: false, message: '새 비밀번호는 8자 이상 64자 이하로 설정해 주세요.' });
  }

  const admin = db.prepare('SELECT id, password_hash FROM admins WHERE id = ?').get(req.admin.id);
  if (!admin || !verifyPassword(currentPassword, admin.password_hash)) {
    return res.status(400).json({ ok: false, message: '현재 비밀번호가 일치하지 않습니다.' });
  }

  db.prepare('UPDATE admins SET password_hash = ? WHERE id = ?').run(hashPassword(newPassword), req.admin.id);
  return res.json({ ok: true, message: '관리자 비밀번호가 안전하게 변경되었습니다.' });
});

// 5. 대시보드 요약 통계
router.get('/dashboard', (req, res) => {
  const totalReservations = db.prepare('SELECT COUNT(*) AS cnt FROM reservations').get().cnt;
  const pendingReservations = db.prepare("SELECT COUNT(*) AS cnt FROM reservations WHERE status = 'pending'").get().cnt;
  const confirmedReservations = db.prepare("SELECT COUNT(*) AS cnt FROM reservations WHERE status = 'confirmed'").get().cnt;
  const totalMenus = db.prepare('SELECT COUNT(*) AS cnt FROM menus').get().cnt;
  const reviewStats = db.prepare(`
    SELECT COUNT(*) AS cnt, COALESCE(ROUND(AVG(rating), 1), 0) AS avgRating
    FROM reviews
  `).get();

  return res.json({
    ok: true,
    stats: {
      totalReservations,
      pendingReservations,
      confirmedReservations,
      totalMenus,
      totalReviews: reviewStats.cnt,
      averageRating: Number(reviewStats.avgRating)
    }
  });
});

// 6. 전체 예약 목록 조회 (암호화된 개인정보를 인증된 관리자에게만 복호화 반환)
router.get('/reservations', (req, res) => {
  const statusFilter = sanitizeString(req.query.status, 20);
  const validStatuses = ['pending', 'confirmed', 'completed', 'cancelled'];

  let rows;
  if (validStatuses.includes(statusFilter)) {
    rows = db.prepare(`
      SELECT * FROM reservations
      WHERE status = ?
      ORDER BY visit_date DESC, visit_time DESC, id DESC
    `).all(statusFilter);
  } else {
    rows = db.prepare(`
      SELECT * FROM reservations
      ORDER BY id DESC
    `).all();
  }

  return res.json({
    ok: true,
    reservations: rows.map((row) => ({
      id: row.id,
      reservationCode: row.reservation_code,
      guestName: decryptText(row.guest_name_enc),
      phone: decryptText(row.phone_enc),
      memo: decryptText(row.memo_enc),
      visitDate: row.visit_date,
      visitTime: row.visit_time,
      partySize: row.party_size,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }))
  });
});

// 7. 예약 상태 변경
router.patch('/reservations/:id/status', (req, res) => {
  const id = Number(req.params.id);
  const status = sanitizeString(req.body?.status, 20);
  const validStatuses = ['pending', 'confirmed', 'completed', 'cancelled'];

  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ ok: false, message: '올바른 예약 ID가 아닙니다.' });
  }
  if (!validStatuses.includes(status)) {
    return res.status(400).json({ ok: false, message: '유효하지 않은 예약 상태입니다.' });
  }

  const result = db.prepare(`
    UPDATE reservations
    SET status = ?, updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(status, id);

  if (result.changes === 0) {
    return res.status(404).json({ ok: false, message: '예약을 찾을 수 없습니다.' });
  }

  return res.json({ ok: true, message: '예약 상태가 업데이트되었습니다.' });
});

// 8. 관리자용 전체 메뉴 조회
router.get('/menus', (req, res) => {
  const rows = db.prepare(`
    SELECT * FROM menus ORDER BY sort_order ASC, id ASC
  `).all();

  return res.json({
    ok: true,
    menus: rows.map((row) => ({
      id: row.id,
      category: row.category,
      name: row.name,
      description: row.description,
      price: row.price,
      priceLabel: row.price_label,
      isSignature: Boolean(row.is_signature),
      isAvailable: Boolean(row.is_available),
      imageUrl: row.image_url,
      sortOrder: row.sort_order
    }))
  });
});

// 9. 새 메뉴 추가
router.post('/menus', (req, res) => {
  const category = sanitizeString(req.body?.category, 30) || '계절 반찬';
  const name = sanitizeString(req.body?.name, 60);
  const description = sanitizeString(req.body?.description, 300);
  const price = Math.max(0, Number(req.body?.price) || 0);
  const priceLabel = sanitizeString(req.body?.priceLabel, 30) || (price > 0 ? `${price.toLocaleString('ko-KR')}원` : '뷔페 포함');
  const isSignature = req.body?.isSignature ? 1 : 0;
  const isAvailable = req.body?.isAvailable === false ? 0 : 1;
  const imageUrl = sanitizeString(req.body?.imageUrl, 200) || '/images/buffet-banchan.jpg';
  const sortOrder = Number(req.body?.sortOrder) || 99;

  if (name.length < 1) {
    return res.status(400).json({ ok: false, message: '메뉴 이름을 입력해 주세요.' });
  }

  const result = db.prepare(`
    INSERT INTO menus (category, name, description, price, price_label, is_signature, is_available, image_url, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(category, name, description, price, priceLabel, isSignature, isAvailable, imageUrl, sortOrder);

  return res.status(201).json({
    ok: true,
    message: '새 메뉴가 등록되었습니다.',
    id: Number(result.lastInsertRowid)
  });
});

// 10. 메뉴 수정 (품절 토글 포함)
router.put('/menus/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ ok: false, message: '올바른 메뉴 ID가 아닙니다.' });
  }

  const existing = db.prepare('SELECT * FROM menus WHERE id = ?').get(id);
  if (!existing) {
    return res.status(404).json({ ok: false, message: '메뉴를 찾을 수 없습니다.' });
  }

  const category = req.body?.category !== undefined ? sanitizeString(req.body.category, 30) : existing.category;
  const name = req.body?.name !== undefined ? sanitizeString(req.body.name, 60) : existing.name;
  const description = req.body?.description !== undefined ? sanitizeString(req.body.description, 300) : existing.description;
  const price = req.body?.price !== undefined ? Math.max(0, Number(req.body.price) || 0) : existing.price;
  const priceLabel = req.body?.priceLabel !== undefined ? sanitizeString(req.body.priceLabel, 30) : existing.price_label;
  const isSignature = req.body?.isSignature !== undefined ? (req.body.isSignature ? 1 : 0) : existing.is_signature;
  const isAvailable = req.body?.isAvailable !== undefined ? (req.body.isAvailable ? 1 : 0) : existing.is_available;
  const imageUrl = req.body?.imageUrl !== undefined ? sanitizeString(req.body.imageUrl, 200) : existing.image_url;
  const sortOrder = req.body?.sortOrder !== undefined ? Number(req.body.sortOrder) || 0 : existing.sort_order;

  db.prepare(`
    UPDATE menus
    SET category = ?, name = ?, description = ?, price = ?, price_label = ?,
        is_signature = ?, is_available = ?, image_url = ?, sort_order = ?,
        updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(category, name, description, price, priceLabel, isSignature, isAvailable, imageUrl, sortOrder, id);

  return res.json({ ok: true, message: '메뉴 정보가 수정되었습니다.' });
});

// 11. 메뉴 삭제
router.delete('/menus/:id', (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare('DELETE FROM menus WHERE id = ?').run(id);
  if (result.changes === 0) {
    return res.status(404).json({ ok: false, message: '삭제할 메뉴를 찾을 수 없습니다.' });
  }
  return res.json({ ok: true, message: '메뉴가 삭제되었습니다.' });
});

// 12. 관리자용 전체 후기 목록 조회 (작성자 실명 복호화 포함)
router.get('/reviews', (req, res) => {
  const rows = db.prepare('SELECT * FROM reviews ORDER BY id DESC').all();
  return res.json({
    ok: true,
    reviews: rows.map((row) => ({
      id: row.id,
      authorName: decryptText(row.author_name_enc),
      authorMasked: row.author_masked,
      rating: row.rating,
      content: row.content,
      isVisible: Boolean(row.is_visible),
      createdAt: row.created_at
    }))
  });
});

// 13. 후기 공개/숨김 전환
router.patch('/reviews/:id/visibility', (req, res) => {
  const id = Number(req.params.id);
  const isVisible = req.body?.isVisible ? 1 : 0;
  const result = db.prepare('UPDATE reviews SET is_visible = ? WHERE id = ?').run(isVisible, id);
  if (result.changes === 0) {
    return res.status(404).json({ ok: false, message: '후기를 찾을 수 없습니다.' });
  }
  return res.json({ ok: true, message: isVisible ? '후기가 공개되었습니다.' : '후기가 숨김 처리되었습니다.' });
});

// 14. 후기 삭제
router.delete('/reviews/:id', (req, res) => {
  const id = Number(req.params.id);
  const result = db.prepare('DELETE FROM reviews WHERE id = ?').run(id);
  if (result.changes === 0) {
    return res.status(404).json({ ok: false, message: '삭제할 후기를 찾을 수 없습니다.' });
  }
  return res.json({ ok: true, message: '후기가 삭제되었습니다.' });
});

// 15. 매장 정보 실시간 수정
router.put('/store', (req, res) => {
  const existing = db.prepare('SELECT * FROM store_info WHERE id = 1').get();
  if (!existing) {
    return res.status(404).json({ ok: false, message: '매장 정보를 찾을 수 없습니다.' });
  }

  const name = sanitizeString(req.body?.name, 50) || existing.name;
  const subtitle = sanitizeString(req.body?.subtitle, 120) || existing.subtitle;
  const description = sanitizeString(req.body?.description, 600) || existing.description;
  const address = sanitizeString(req.body?.address, 150) || existing.address;
  const addressDetail = sanitizeString(req.body?.addressDetail, 150) || existing.address_detail;
  const phone = sanitizeString(req.body?.phone, 50) || existing.phone;
  const businessHours = sanitizeString(req.body?.businessHours, 120) || existing.business_hours;
  const closedDays = sanitizeString(req.body?.closedDays, 120) || existing.closed_days;
  const naverPlaceUrl = sanitizeString(req.body?.naverPlaceUrl, 200) || existing.naver_place_url;
  const notice = sanitizeString(req.body?.notice, 400);

  let amenitiesJson = existing.amenities_json;
  if (Array.isArray(req.body?.amenities)) {
    const cleaned = req.body.amenities
      .map((item) => sanitizeString(item, 50))
      .filter((item) => item.length > 0)
      .slice(0, 12);
    amenitiesJson = JSON.stringify(cleaned);
  }

  db.prepare(`
    UPDATE store_info
    SET name = ?, subtitle = ?, description = ?, address = ?, address_detail = ?,
        phone = ?, business_hours = ?, closed_days = ?, naver_place_url = ?,
        notice = ?, amenities_json = ?, updated_at = datetime('now', 'localtime')
    WHERE id = 1
  `).run(
    name,
    subtitle,
    description,
    address,
    addressDetail,
    phone,
    businessHours,
    closedDays,
    naverPlaceUrl,
    notice,
    amenitiesJson
  );

  return res.json({ ok: true, message: '매장 정보가 홈페이지에 즉시 반영되었습니다.' });
});

module.exports = router;
