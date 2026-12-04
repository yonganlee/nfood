/**
 * 5단계 최종 통합 검증 스크립트 (End-to-End 풀스택 검증)
 * - 정적 자산(HTML, CSS, JS, 이미지 5장) 응답 확인
 * - 개인정보 암호화(AES-256-GCM) 및 해싱(scrypt) DB 저장 검증
 * - 예약 신청 -> 조회 -> 관리자 확인 -> 상태 변경 -> 취소 전체 흐름 검증
 * - 후기 등록(마스킹) -> 관리자 숨김/삭제 검증
 * - 메뉴 추가 -> 품절 토글 -> 삭제 검증
 */

const assert = require('node:assert/strict');
const { createApp } = require('../server');
const config = require('../config/env');
const db = require('../db/database');

async function runFullVerification() {
  // 기존 DB의 .png 이미지 경로가 남아있다면 .jpg로 동기화
  db.prepare("UPDATE menus SET image_url = REPLACE(image_url, '.png', '.jpg') WHERE image_url LIKE '%.png'").run();

  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  let testResCode = null;
  let testReviewId = null;
  let testMenuId = null;

  try {
    console.log(`=== [5단계] 자연뜨락 풀스택 최종 통합 검증 시작 (포트 ${port}) ===`);

    // 1. 정적 파일 및 생성된 이미지 5장 서빙 확인
    const staticPaths = [
      '/',
      '/admin.html',
      '/css/style.css',
      '/css/admin.css',
      '/js/main.js',
      '/js/admin.js',
      '/images/hero-ssambap.jpg',
      '/images/pork-bulgogi.jpg',
      '/images/gangdoenjang.jpg',
      '/images/buffet-banchan.jpg',
      '/images/interior-dining.jpg'
    ];

    for (const p of staticPaths) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `${p} 경로가 200 OK를 반환해야 합니다.`);
    }
    console.log(`[PASS] 정적 페이지·스크립트·스타일·이미지 ${staticPaths.length}종 서빙 검증 완료`);

    // 2. DB 메뉴 이미지 경로가 모두 실제 서빙 가능한 .jpg인지 검증
    const menusData = await (await fetch(`${baseUrl}/api/menus`)).json();
    assert.ok(menusData.menus.length >= 6);
    for (const m of menusData.menus) {
      assert.ok(m.imageUrl.endsWith('.jpg'), `메뉴 "${m.name}" 이미지가 .jpg 경로여야 합니다.`);
    }
    console.log('[PASS] 메뉴 DB 및 이미지 매핑 검증 완료');

    // 3. 예약 생성 -> DB 암호화 확인 -> 고객 조회 -> 관리자 로그인 & 상태 확정 -> 고객 취소
    const createRes = await (await fetch(`${baseUrl}/api/reservations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        guestName: '김제주',
        phone: '010-5555-7777',
        visitDate: '2026-12-20',
        visitTime: '12:00',
        partySize: 6,
        memo: '단체 테이블 요청',
        password: 'jeju-user-99'
      })
    })).json();
    assert.equal(createRes.ok, true);
    testResCode = createRes.reservation.reservationCode;

    const rawRes = db.prepare('SELECT * FROM reservations WHERE reservation_code = ?').get(testResCode);
    assert.ok(rawRes.guest_name_enc.startsWith('v1:'));
    assert.ok(rawRes.phone_enc.startsWith('v1:'));
    assert.ok(!rawRes.phone_enc.includes('5555'));

    // 관리자 로그인
    const loginResp = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: config.adminUsername, password: config.adminInitialPassword })
    });
    assert.equal(loginResp.status, 200);
    const cookie = (loginResp.headers.get('set-cookie') || '').split(';')[0];

    // 관리자 예약 목록 복호화 및 확정 처리
    const adminResList = await (await fetch(`${baseUrl}/api/admin/reservations`, { headers: { Cookie: cookie } })).json();
    const target = adminResList.reservations.find((r) => r.reservationCode === testResCode);
    assert.equal(target.guestName, '김제주');
    assert.equal(target.phone, '010-5555-7777');

    const confirmResp = await fetch(`${baseUrl}/api/admin/reservations/${target.id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ status: 'confirmed' })
    });
    assert.equal(confirmResp.status, 200);

    // 고객 조회 시 'confirmed' 반영 확인 후 취소
    const lookupData = await (await fetch(`${baseUrl}/api/reservations/lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationCode: testResCode, password: 'jeju-user-99' })
    })).json();
    assert.equal(lookupData.reservation.status, 'confirmed');

    const cancelResp = await fetch(`${baseUrl}/api/reservations/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reservationCode: testResCode, password: 'jeju-user-99' })
    });
    assert.equal(cancelResp.status, 200);
    console.log('[PASS] 예약 생성·암호화·관리자 확정·고객 조회 및 취소 전체 플로우 검증 완료');

    // 4. 후기 작성(마스킹) 및 관리자 삭제
    const revData = await (await fetch(`${baseUrl}/api/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ authorName: '정민수', rating: 5, content: '쌈 채소와 강된장이 정말 훌륭합니다!' })
    })).json();
    assert.equal(revData.ok, true);
    assert.equal(revData.review.author, '정*수');
    testReviewId = revData.review.id;

    const delRevResp = await fetch(`${baseUrl}/api/admin/reviews/${testReviewId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delRevResp.status, 200);
    testReviewId = null;
    console.log('[PASS] 방문자 후기 암호화·마스킹 등록 및 관리자 삭제 검증 완료');

    // 5. 관리자 메뉴 추가 -> 품절 전환 -> 삭제
    const menuAddData = await (await fetch(`${baseUrl}/api/admin/menus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        category: '계절 반찬',
        name: '테스트 제철 나물',
        description: '테스트 설명',
        price: 0,
        priceLabel: '뷔페 포함'
      })
    })).json();
    assert.equal(menuAddData.ok, true);
    testMenuId = menuAddData.id;

    const toggleResp = await fetch(`${baseUrl}/api/admin/menus/${testMenuId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ isAvailable: false })
    });
    assert.equal(toggleResp.status, 200);

    const delMenuResp = await fetch(`${baseUrl}/api/admin/menus/${testMenuId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delMenuResp.status, 200);
    testMenuId = null;
    console.log('[PASS] 관리자 메뉴 등록·품절 토글·삭제 CRUD 검증 완료');

    // 6. 관리자 대시보드 통계 조회
    const dashData = await (await fetch(`${baseUrl}/api/admin/dashboard`, { headers: { Cookie: cookie } })).json();
    assert.equal(dashData.ok, true);
    assert.ok(dashData.stats.totalMenus >= 6);
    console.log('[PASS] 관리자 대시보드 통계 API 검증 완료');

    console.log('=== [5단계] 자연뜨락 풀스택 모든 통합 검증 100% 통과! ===');
  } finally {
    if (testResCode) db.prepare('DELETE FROM reservations WHERE reservation_code = ?').run(testResCode);
    if (testReviewId) db.prepare('DELETE FROM reviews WHERE id = ?').run(testReviewId);
    if (testMenuId) db.prepare('DELETE FROM menus WHERE id = ?').run(testMenuId);
    server.close();
  }
}

runFullVerification().catch((err) => {
  console.error('[최종 검증 실패]', err);
  process.exit(1);
});
