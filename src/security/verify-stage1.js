/**
 * 1단계 검증 스크립트: 암호화·해싱 및 SQLite DB 초기화 동작 검증
 */

const assert = require('node:assert/strict');
const db = require('../db/database');
const {
  encryptText,
  decryptText,
  hashPassword,
  verifyPassword,
  maskName
} = require('./crypto');

console.log('=== [1단계] 보안·암호화 및 DB 초기화 검증 시작 ===');

// 1. AES-256-GCM 암호화/복호화 및 랜덤 IV 검증
const samplePhone = '010-1234-5678';
const enc1 = encryptText(samplePhone);
const enc2 = encryptText(samplePhone);
assert.notEqual(enc1, samplePhone, '암호문은 평문과 달라야 합니다.');
assert.notEqual(enc1, enc2, '동일 평문이라도 매번 다른 IV로 암호화되어야 합니다.');
assert.equal(decryptText(enc1), samplePhone, '복호화 결과가 원문과 일치해야 합니다.');
assert.equal(decryptText(enc2), samplePhone, '복호화 결과가 원문과 일치해야 합니다.');
console.log('[PASS] AES-256-GCM 양방향 암호화 및 랜덤 IV 검증 완료');

// 2. 암호문 위변조 감지(GCM AuthTag) 검증
let tamperDetected = false;
try {
  const tampered = enc1.slice(0, -2) + (enc1.endsWith('aa') ? 'bb' : 'aa');
  decryptText(tampered);
} catch {
  tamperDetected = true;
}
assert.equal(tamperDetected, true, '위변조된 암호문은 복호화가 거부되어야 합니다.');
console.log('[PASS] AES-256-GCM 무결성(위변조 차단) 검증 완료');

// 3. scrypt 비밀번호 해싱 및 상수 시간 검증
const pwHash = hashPassword('MySecretPass!23');
assert.equal(verifyPassword('MySecretPass!23', pwHash), true, '올바른 비밀번호는 통과해야 합니다.');
assert.equal(verifyPassword('WrongPass!23', pwHash), false, '틀린 비밀번호는 거부되어야 합니다.');
console.log('[PASS] scrypt 비밀번호 해싱 및 검증 완료');

// 4. 이름 마스킹 검증
assert.equal(maskName('홍길동'), '홍*동');
assert.equal(maskName('김철'), '김*');
console.log('[PASS] 성함 마스킹 검증 완료');

// 5. SQLite 초기 시딩 및 DB 내 평문 미노출 확인
const store = db.prepare('SELECT name, address FROM store_info WHERE id = 1').get();
const menuCount = db.prepare('SELECT COUNT(*) AS cnt FROM menus').get().cnt;
const reviewRow = db.prepare('SELECT author_name_enc, author_masked FROM reviews LIMIT 1').get();
const adminRow = db.prepare('SELECT username, password_hash FROM admins LIMIT 1').get();

assert.equal(store.name, '자연뜨락');
assert.ok(menuCount >= 6, '초기 메뉴가 6개 이상 시딩되어야 합니다.');
assert.ok(reviewRow.author_name_enc.startsWith('v1:'), '후기 작성자 실명은 암호화되어 저장되어야 합니다.');
assert.ok(adminRow.password_hash.startsWith('scrypt:'), '관리자 비밀번호는 scrypt 해시로 저장되어야 합니다.');

console.log(`[PASS] SQLite 시딩 확인: 매장="${store.name}", 메뉴=${menuCount}개, 암호화 컬럼 정상`);
console.log('=== [1단계] 모든 보안 및 DB 검증 통과! ===');
