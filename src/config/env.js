/**
 * 환경변수 로드 및 보안 키 자동 초기화 모듈
 * - .env 파일이 없으면 암호학적으로 안전한 랜덤 키를 자동 생성하여 저장합니다.
 * - 소스 코드에 암호화 키를 하드코딩하지 않아 보안을 강화합니다.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');

function ensureEnvFile() {
  if (!fs.existsSync(ENV_PATH)) {
    const encryptionKey = crypto.randomBytes(32).toString('hex');
    const sessionSecret = crypto.randomBytes(32).toString('hex');
    const defaultEnv = [
      '# 자연뜨락 풀스택 서버 보안 환경변수 (외부 유출 금지)',
      'PORT=3000',
      'NODE_ENV=development',
      '',
      '# AES-256-GCM 개인정보 암호화 키 (64자리 16진수 = 32바이트)',
      `ENCRYPTION_KEY=${encryptionKey}`,
      '',
      '# 세션 토큰 서명용 비밀키 (64자리 16진수 = 32바이트)',
      `SESSION_SECRET=${sessionSecret}`,
      '',
      '# 최초 실행 시 생성되는 기본 관리자 계정 (운영 전 반드시 비밀번호를 변경하세요)',
      'ADMIN_USERNAME=admin',
      'ADMIN_INITIAL_PASSWORD=Jayeon@2026!',
      ''
    ].join('\n');

    fs.writeFileSync(ENV_PATH, defaultEnv, { encoding: 'utf8', mode: 0o600 });
  }
}

ensureEnvFile();
dotenv.config({ path: ENV_PATH });

const config = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  encryptionKeyHex: process.env.ENCRYPTION_KEY || '',
  sessionSecret: process.env.SESSION_SECRET || '',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminInitialPassword: process.env.ADMIN_INITIAL_PASSWORD || 'Jayeon@2026!',
  rootDir: ROOT_DIR,
  dbPath: path.join(ROOT_DIR, 'data', 'jayeontteurak.db')
};

if (!/^[0-9a-fA-F]{64}$/.test(config.encryptionKeyHex)) {
  throw new Error(
    '[보안 오류] ENCRYPTION_KEY는 반드시 64자리 16진수(32바이트)여야 합니다. web/.env 파일을 확인해 주세요.'
  );
}

if (config.sessionSecret.length < 32) {
  throw new Error(
    '[보안 오류] SESSION_SECRET은 최소 32자 이상이어야 합니다. web/.env 파일을 확인해 주세요.'
  );
}

module.exports = config;
