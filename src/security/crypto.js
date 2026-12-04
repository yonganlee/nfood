/**
 * 개인정보 보호를 위한 암호화 및 해싱 유틸리티 모듈
 * - 양방향 암호화: AES-256-GCM (기밀성 + 무결성 인증 태그 보장)
 * - 비밀번호 해싱: scrypt + 16바이트 랜덤 Salt + 상수 시간 비교(timingSafeEqual)
 * - 토큰 해싱: HMAC-SHA256
 */

const crypto = require('node:crypto');
const config = require('../config/env');

const ENCRYPTION_KEY = Buffer.from(config.encryptionKeyHex, 'hex');
const AES_ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // GCM 표준 권장 IV 길이 (96비트)
const SCRYPT_KEYLEN = 64;

/**
 * 평문 문자열을 AES-256-GCM으로 암호화합니다.
 * 매 호출마다 새로운 랜덤 IV를 생성하므로 동일 평문도 매번 다른 암호문이 생성됩니다.
 * @param {string} plainText - 암호화할 평문
 * @returns {string} 'v1:<iv_hex>:<authTag_hex>:<cipher_hex>' 형식 문자열
 */
function encryptText(plainText) {
  if (plainText === null || plainText === undefined) {
    return '';
  }
  const text = String(plainText);
  if (text.length === 0) {
    return '';
  }

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(AES_ALGORITHM, ENCRYPTION_KEY, iv);

  const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * AES-256-GCM으로 암호화된 문자열을 복호화합니다.
 * 데이터가 1비트라도 위변조된 경우 인증 태그 검증에서 즉시 오류를 발생시킵니다.
 * @param {string} encryptedPayload - 암호화된 문자열
 * @returns {string} 복호화된 원문
 */
function decryptText(encryptedPayload) {
  if (!encryptedPayload) {
    return '';
  }

  const parts = String(encryptedPayload).split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('[암호화 오류] 유효하지 않은 암호문 형식입니다.');
  }

  const iv = Buffer.from(parts[1], 'hex');
  const authTag = Buffer.from(parts[2], 'hex');
  const cipherText = Buffer.from(parts[3], 'hex');

  const decipher = crypto.createDecipheriv(AES_ALGORITHM, ENCRYPTION_KEY, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(cipherText), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * 비밀번호를 16바이트 랜덤 Salt와 함께 scrypt로 안전하게 해싱합니다.
 * @param {string} password - 사용자 비밀번호 평문
 * @returns {string} 'scrypt:<salt_hex>:<derived_hex>' 형식 문자열
 */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${derivedKey}`;
}

/**
 * 입력된 비밀번호가 저장된 scrypt 해시와 일치하는지 상수 시간으로 검증합니다.
 * @param {string} password - 검증할 평문 비밀번호
 * @param {string} storedHash - DB에 저장된 해시 문자열
 * @returns {boolean} 일치 여부
 */
function verifyPassword(password, storedHash) {
  if (!password || !storedHash) {
    return false;
  }

  const parts = String(storedHash).split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const salt = parts[1];
  const expectedBuffer = Buffer.from(parts[2], 'hex');
  const actualBuffer = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);

  if (expectedBuffer.length !== actualBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, actualBuffer);
}

/**
 * 세션 토큰을 DB에 저장하기 전 HMAC-SHA256으로 단방향 해싱합니다.
 * @param {string} rawToken - 원본 세션 토큰
 * @returns {string} 해싱된 토큰 (hex)
 */
function hashToken(rawToken) {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(String(rawToken))
    .digest('hex');
}

/**
 * 암호학적으로 안전한 랜덤 세션 토큰을 생성합니다.
 * @returns {string} 64자리 16진수 랜덤 토큰
 */
function generateSecureToken() {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * 예약번호를 생성합니다. (예: JT-20261201-A3F9)
 * @returns {string} 고유 예약번호
 */
function generateReservationCode() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `JT-${y}${m}${d}-${rand}`;
}

/**
 * 공개 화면(후기 등)에 표시할 성함을 마스킹 처리합니다.
 * @param {string} name - 원본 이름
 * @returns {string} 마스킹된 이름 (예: 홍길동 -> 홍*동)
 */
function maskName(name) {
  const trimmed = String(name || '').trim();
  if (trimmed.length <= 1) return '*';
  if (trimmed.length === 2) return `${trimmed[0]}*`;
  return `${trimmed[0]}${'*'.repeat(trimmed.length - 2)}${trimmed[trimmed.length - 1]}`;
}

module.exports = {
  encryptText,
  decryptText,
  hashPassword,
  verifyPassword,
  hashToken,
  generateSecureToken,
  generateReservationCode,
  maskName
};
