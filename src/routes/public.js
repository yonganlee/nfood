/**
 * 방문자용 공개 REST API 라우터
 * - 매장 정보, 메뉴 목록, 후기 조회/작성, 온라인 예약 생성/조회/취소
 * - 개인정보는 DB 전달 전 반드시 AES-256-GCM 암호화 및 scrypt 해싱을 적용합니다.
 */

const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db/database');
const {
  encryptText,
  decryptText,
  hashPassword,
  verifyPassword,
  generateReservationCode,
  maskName
} = require('../security/crypto');

const router = express.Router();

// 쓰기/예약 조회 남용 방지를 위한 요청 횟수 제한
const writeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15분
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }
});

const STATUS_LABELS = {
  pending: '예약 접수',
  confirmed: '예약 확정',
  completed: '방문 완료',
  cancelled: '예약 취소'
};

function sanitizeString(value, maxLength) {
  return String(value || '').trim().slice(0, maxLength);
}

// 1. 매장 기본 정보 조회
router.get('/store', (req, res) => {
  const store = db.prepare('SELECT * FROM store_info WHERE id = 1').get();
  if (!store) {
    return res.status(404).json({ ok: false, message: '매장 정보를 찾을 수 없습니다.' });
  }

  let amenities = [];
  try {
    amenities = JSON.parse(store.amenities_json || '[]');
  } catch {
    amenities = [];
  }

  return res.json({
    ok: true,
    store: {
      name: store.name,
      subtitle: store.subtitle,
      description: store.description,
      address: store.address,
      addressDetail: store.address_detail,
      phone: store.phone,
      businessHours: store.business_hours,
      closedDays: store.closed_days,
      naverPlaceUrl: store.naver_place_url,
      notice: store.notice,
      amenities,
      updatedAt: store.updated_at
    }
  });
});

// 2. 공개 메뉴 목록 조회
router.get('/menus', (req, res) => {
  const category = sanitizeString(req.query.category, 30);
  let rows;

  if (category && category !== '전체') {
    rows = db.prepare(`
      SELECT id, category, name, description, price, price_label, is_signature, is_available, image_url, sort_order
      FROM menus
      WHERE category = ?
      ORDER BY sort_order ASC, id ASC
    `).all(category);
  } else {
    rows = db.prepare(`
      SELECT id, category, name, description, price, price_label, is_signature, is_available, image_url, sort_order
      FROM menus
      ORDER BY sort_order ASC, id ASC
    `).all();
  }

  const categories = db.prepare(`
    SELECT category FROM menus GROUP BY category ORDER BY MIN(sort_order) ASC
  `).all().map((r) => r.category);

  return res.json({
    ok: true,
    categories: ['전체', ...categories],
    menus: rows.map((row) => ({
      id: row.id,
      category: row.category,
      name: row.name,
      description: row.description,
      price: row.price,
      priceLabel: row.price_label || (row.price > 0 ? `${row.price.toLocaleString('ko-KR')}원` : '뷔페 포함'),
      isSignature: Boolean(row.is_signature),
      isAvailable: Boolean(row.is_available),
      imageUrl: row.image_url,
      sortOrder: row.sort_order
    }))
  });
});

// 3. 방문자 후기 목록 조회 (작성자 실명은 노출하지 않고 마스킹 이름만 반환)
router.get('/reviews', (req, res) => {
  const rows = db.prepare(`
    SELECT id, author_masked, rating, content, created_at
    FROM reviews
    WHERE is_visible = 1
    ORDER BY id DESC
    LIMIT 50
  `).all();

  const stats = db.prepare(`
    SELECT COUNT(*) AS totalCount, COALESCE(ROUND(AVG(rating), 1), 0) AS averageRating
    FROM reviews
    WHERE is_visible = 1
  `).get();

  return res.json({
    ok: true,
    stats: {
      totalCount: stats.totalCount,
      averageRating: Number(stats.averageRating)
    },
    reviews: rows.map((row) => ({
      id: row.id,
      author: row.author_masked,
      rating: row.rating,
      content: row.content,
      createdAt: row.created_at
    }))
  });
});

// 4. 방문자 후기 작성 (작성자 성함 AES-256-GCM 암호화 저장)
router.post('/reviews', writeLimiter, (req, res) => {
  const authorName = sanitizeString(req.body?.authorName, 20);
  const content = sanitizeString(req.body?.content, 500);
  const rating = Number(req.body?.rating);

  if (authorName.length < 2) {
    return res.status(400).json({ ok: false, message: '작성자 성함은 2자 이상 입력해 주세요.' });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ ok: false, message: '별점은 1점부터 5점 사이로 선택해 주세요.' });
  }
  if (content.length < 5) {
    return res.status(400).json({ ok: false, message: '후기 내용은 5자 이상 작성해 주세요.' });
  }

  const encryptedAuthor = encryptText(authorName);
  const maskedAuthor = maskName(authorName);

  const result = db.prepare(`
    INSERT INTO reviews (author_name_enc, author_masked, rating, content, is_visible)
    VALUES (?, ?, ?, ?, 1)
  `).run(encryptedAuthor, maskedAuthor, rating, content);

  return res.status(201).json({
    ok: true,
    message: '소중한 후기가 등록되었습니다. 감사합니다!',
    review: {
      id: Number(result.lastInsertRowid),
      author: maskedAuthor,
      rating,
      content
    }
  });
});

// 5. 온라인 예약 신청 (성함/연락처/요청사항 AES-256-GCM 암호화, 조회 비밀번호 scrypt 해싱)
router.post('/reservations', writeLimiter, (req, res) => {
  const guestName = sanitizeString(req.body?.guestName, 30);
  const phone = sanitizeString(req.body?.phone, 20);
  const visitDate = sanitizeString(req.body?.visitDate, 10);
  const visitTime = sanitizeString(req.body?.visitTime, 10);
  const partySize = Number(req.body?.partySize);
  const memo = sanitizeString(req.body?.memo, 300);
  const password = String(req.body?.password || '').trim();

  if (guestName.length < 2) {
    return res.status(400).json({ ok: false, message: '예약자 성함을 2자 이상 입력해 주세요.' });
  }
  if (!/^[0-9-]{9,15}$/.test(phone)) {
    return res.status(400).json({ ok: false, message: '올바른 연락처 형식(예: 010-1234-5678)으로 입력해 주세요.' });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visitDate)) {
    return res.status(400).json({ ok: false, message: '방문 날짜를 선택해 주세요.' });
  }
  if (!/^\d{2}:\d{2}$/.test(visitTime)) {
    return res.status(400).json({ ok: false, message: '방문 시간을 선택해 주세요.' });
  }
  if (!Number.isInteger(partySize) || partySize < 1 || partySize > 50) {
    return res.status(400).json({ ok: false, message: '방문 인원은 1명 이상 50명 이하로 입력해 주세요.' });
  }
  if (password.length < 4 || password.length > 32) {
    return res.status(400).json({ ok: false, message: '예약 조회용 비밀번호는 4~32자로 설정해 주세요.' });
  }

  const reservationCode = generateReservationCode();
  const guestNameEnc = encryptText(guestName);
  const phoneEnc = encryptText(phone);
  const memoEnc = encryptText(memo);
  const passwordHash = hashPassword(password);

  db.prepare(`
    INSERT INTO reservations (
      reservation_code, guest_name_enc, phone_enc, memo_enc, password_hash,
      visit_date, visit_time, party_size, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
  `).run(
    reservationCode,
    guestNameEnc,
    phoneEnc,
    memoEnc,
    passwordHash,
    visitDate,
    visitTime,
    partySize
  );

  return res.status(201).json({
    ok: true,
    message: '예약이 안전하게 접수되었습니다. 예약번호를 꼭 보관해 주세요.',
    reservation: {
      reservationCode,
      visitDate,
      visitTime,
      partySize,
      status: 'pending',
      statusLabel: STATUS_LABELS.pending
    }
  });
});

// 6. 본인 예약 조회 (예약번호 + 비밀번호 인증 통과 시에만 복호화 반환)
router.post('/reservations/lookup', writeLimiter, (req, res) => {
  const reservationCode = sanitizeString(req.body?.reservationCode, 30).toUpperCase();
  const password = String(req.body?.password || '').trim();

  if (!reservationCode || !password) {
    return res.status(400).json({ ok: false, message: '예약번호와 비밀번호를 모두 입력해 주세요.' });
  }

  const row = db.prepare(`
    SELECT * FROM reservations WHERE reservation_code = ?
  `).get(reservationCode);

  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(404).json({ ok: false, message: '예약번호 또는 비밀번호가 일치하지 않습니다.' });
  }

  return res.json({
    ok: true,
    reservation: {
      reservationCode: row.reservation_code,
      guestName: decryptText(row.guest_name_enc),
      phone: decryptText(row.phone_enc),
      memo: decryptText(row.memo_enc),
      visitDate: row.visit_date,
      visitTime: row.visit_time,
      partySize: row.party_size,
      status: row.status,
      statusLabel: STATUS_LABELS[row.status] || row.status,
      createdAt: row.created_at
    }
  });
});

// 7. 본인 예약 취소
router.post('/reservations/cancel', writeLimiter, (req, res) => {
  const reservationCode = sanitizeString(req.body?.reservationCode, 30).toUpperCase();
  const password = String(req.body?.password || '').trim();

  if (!reservationCode || !password) {
    return res.status(400).json({ ok: false, message: '예약번호와 비밀번호를 모두 입력해 주세요.' });
  }

  const row = db.prepare(`
    SELECT id, password_hash, status FROM reservations WHERE reservation_code = ?
  `).get(reservationCode);

  if (!row || !verifyPassword(password, row.password_hash)) {
    return res.status(404).json({ ok: false, message: '예약번호 또는 비밀번호가 일치하지 않습니다.' });
  }

  if (row.status === 'cancelled') {
    return res.status(400).json({ ok: false, message: '이미 취소된 예약입니다.' });
  }
  if (row.status === 'completed') {
    return res.status(400).json({ ok: false, message: '이미 방문 완료된 예약은 취소할 수 없습니다.' });
  }

  db.prepare(`
    UPDATE reservations
    SET status = 'cancelled', updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(row.id);

  return res.json({
    ok: true,
    message: '예약이 정상적으로 취소되었습니다.'
  });
});

module.exports = router;
