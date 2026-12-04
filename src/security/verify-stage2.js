/**
 * 2단계 검증 스크립트: Express REST API, 보안 헤더, 예약 암호화 저장, 관리자 인증 통합 테스트
 */

const assert = require('node:assert/strict');
const { createApp } = require('../server');
const config = require('../config/env');
const db = require('../db/database');

async function runTests() {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  let createdReservationCode = null;

  try {
    console.log(`=== [2단계] 백엔드 REST API 및 보안 검증 시작 (포트 ${port}) ===`);

    // 1. 공개 매장 정보 및 보안 헤더 검증
    const storeRes = await fetch(`${baseUrl}/api/store`);
    assert.equal(storeRes.status, 200);
    assert.ok(storeRes.headers.get('content-security-policy'), 'CSP 보안 헤더가 존재해야 합니다.');
    assert.equal(storeRes.headers.get('x-content-type-options'), 'nosniff');
    const storeData = await storeRes.json();
    assert.equal(storeData.store.name, '자연뜨락');
    console.log('[PASS] GET /api/store 및 Helmet 보안 헤더 검증 완료');

    // 2. 메뉴 목록 및 후기 목록 조회
    const menusRes = await fetch(`${baseUrl}/api/menus`);
    const menusData = await menusRes.json();
    assert.equal(menusRes.status, 200);
    assert.ok(menusData.menus.length >= 6);

    const reviewsRes = await fetch(`${baseUrl}/api/reviews`);
    const reviewsData = await reviewsRes.json();
    assert.equal(reviewsRes.status, 200);
    assert.ok(reviewsData.reviews.every((r) => r.author.includes('*')), '공개 후기 작성자는 마스킹되어야 합니다.');
    console.log('[PASS] GET /api/menus 및 GET /api/reviews 마스킹 검증 완료');

    // 3. 온라인 예약 생성 및 DB 암호화 저장 실물 검증
    const createRes = await fetch(`${baseUrl}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: '테스트고객',
        phone: '010-9876-5432',
        visitDate: '2026-12-10',
        visitTime: '12:30',
        partySize: 4,
        memo: '창가 자리 부탁드립니다',
        password: 'test-pass-1234'
      })
    });
    const createData = await createRes.json();
    assert.equal(createRes.status, 201);
    createdReservationCode = createData.reservation.reservationCode;

    // DB 직접 조회: 평문이 전혀 없어야 함
    const rawRow = db.prepare('SELECT * FROM reservations WHERE reservation_code = ?').get(createdReservationCode);
    assert.ok(rawRow.guest_name_enc.startsWith('v1:'), '이름이 암호화되어 저장되어야 합니다.');
    assert.ok(rawRow.phone_enc.startsWith('v1:'), '전화번호가 암호화되어 저장되어야 합니다.');
    assert.ok(!rawRow.phone_enc.includes('9876'), '암호문에 평문 숫자가 포함되면 안 됩니다.');
    assert.ok(rawRow.password_hash.startsWith('scrypt:'), '비밀번호는 scrypt 해시여야 합니다.');
    console.log('[PASS] POST /api/reservations 암호화 저장 DB 직접 검증 완료');

    // 4. 예약 조회 (오답 차단 & 정답 복호화 확인)
    const wrongLookup = await fetch(`${baseUrl}/api/reservations/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationCode: createdReservationCode, password: 'wrong-password' })
    });
    assert.equal(wrongLookup.status, 404);

    const okLookup = await fetch(`${baseUrl}/api/reservations/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationCode: createdReservationCode, password: 'test-pass-1234' })
    });
    const okLookupData = await okLookup.json();
    assert.equal(okLookup.status, 200);
    assert.equal(okLookupData.reservation.guestName, '테스트고객');
    assert.equal(okLookupData.reservation.phone, '010-9876-5432');
    console.log('[PASS] POST /api/reservations/lookup 인증 및 복호화 검증 완료');

    // 5. 관리자 비인증 차단 및 로그인 -> 세션 쿠키로 예약 복호화 조회
    const unauthAdmin = await fetch(`${baseUrl}/api/admin/reservations`);
    assert.equal(unauthAdmin.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: config.adminUsername,
        password: config.adminInitialPassword
      })
    });
    assert.equal(loginRes.status, 200);
    const setCookieHeader = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookieHeader.includes('HttpOnly'), '세션 쿠키에 HttpOnly 속성이 있어야 합니다.');
    assert.ok(setCookieHeader.includes('SameSite=Strict'), '세션 쿠키에 SameSite=Strict 속성이 있어야 합니다.');

    const cookiePair = setCookieHeader.split(';')[0];
    const adminListRes = await fetch(`${baseUrl}/api/admin/reservations`, {
      headers: { Cookie: cookiePair }
    });
    const adminListData = await adminListRes.json();
    assert.equal(adminListRes.status, 200);
    const matched = adminListData.reservations.find((r) => r.reservationCode === createdReservationCode);
    assert.ok(matched, '관리자 목록에 방금 생성한 예약이 보여야 합니다.');
    assert.equal(matched.guestName, '테스트고객');
    assert.equal(matched.phone, '010-9876-5432');
    console.log('[PASS] 관리자 보안 로그인(HttpOnly 쿠키) 및 복호화 목록 검증 완료');

    // 로그아웃 확인
    const logoutRes = await fetch(`${baseUrl}/api/admin/logout`, {
      method: 'POST',
      headers: { Cookie: cookiePair }
    });
    assert.equal(logoutRes.status, 200);

    const afterLogoutRes = await fetch(`${baseUrl}/api/admin/reservations`, {
      headers: { Cookie: cookiePair }
    });
    assert.equal(afterLogoutRes.status, 401);
    console.log('[PASS] 관리자 로그아웃 및 세션 무효화 검증 완료');

    console.log('=== [2단계] 모든 백엔드 API 및 보안 검증 통과! ===');
  } finally {
    if (createdReservationCode) {
      db.prepare('DELETE FROM reservations WHERE reservation_code = ?').run(createdReservationCode);
    }
    server.close();
  }
}

runTests().catch((err) => {
  console.error('[2단계 테스트 실패]', err);
  process.exit(1);
});
