/**
 * 자연뜨락 풀스택 Express 메인 서버
 * - Helmet 보안 헤더(CSP 포함), 전역 Rate Limiting, Cookie Parser 적용
 * - 정적 프론트엔드 서빙 및 공개/관리자 REST API 제공
 */

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const config = require('./config/env');
require('./db/database'); // DB 스키마 및 초기 데이터 보장

const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');

function createApp() {
  const app = express();

  // 리버스 프록시 환경 대비 및 X-Powered-By 제거
  app.disable('x-powered-by');

  // 보안 HTTP 헤더 설정 (XSS, 클릭재킹, MIME 스니핑 방어)
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"]
        }
      },
      crossOriginEmbedderPolicy: false
    })
  );

  // 전역 API 요청 제한
  app.use(
    '/api',
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 300,
      standardHeaders: true,
      legacyHeaders: false,
      message: { ok: false, message: '요청 횟수가 초과되었습니다. 잠시 후 다시 시도해 주세요.' }
    })
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // 헬스 체크
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: '자연뜨락 풀스택 서버', timestamp: new Date().toISOString() });
  });

  // REST API 라우터 마운트
  app.use('/api', publicRoutes);
  app.use('/api/admin', adminRoutes);

  // 정적 파일 서빙 (메인 홈페이지 & 관리자 대시보드)
  const publicDir = path.join(config.rootDir, 'public');
  app.use(express.static(publicDir));

  // 정의되지 않은 API 경로 처리
  app.use('/api', (req, res) => {
    res.status(404).json({ ok: false, message: '요청하신 API 경로를 찾을 수 없습니다.' });
  });

  // 전역 에러 핸들러 (내부 오류 세부 정보 외부 노출 차단)
  app.use((err, req, res, next) => {
    console.error('[서버 오류]', err.message);
    if (res.headersSent) {
      return next(err);
    }
    return res.status(500).json({
      ok: false,
      message: '서버 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.'
    });
  });

  return app;
}

if (require.main === module) {
  const app = createApp();
  app.listen(config.port, () => {
    console.log('======================================================');
    console.log(` 🌿 자연뜨락 풀스택 서버가 시작되었습니다!`);
    console.log(` ▶ 홈페이지 주소 : http://localhost:${config.port}`);
    console.log(` ▶ 관리자 페이지 : http://localhost:${config.port}/admin.html`);
    console.log(` ▶ 개인정보 암호화: AES-256-GCM + scrypt 활성화`);
    console.log('======================================================');
  });
}

module.exports = { createApp };
