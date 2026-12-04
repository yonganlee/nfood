/**
 * SQLite 데이터베이스 초기화 및 자연뜨락 초기 데이터 시딩 모듈
 * - Node.js 24 내장 node:sqlite (DatabaseSync) 사용
 * - 모든 개인정보 컬럼은 암호화(*_enc) 또는 해싱(*_hash)된 상태로만 저장됩니다.
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('../config/env');
const { encryptText, hashPassword, maskName } = require('../security/crypto');

const dataDir = path.dirname(config.dbPath);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new DatabaseSync(config.dbPath);

// 동시성 향상(WAL 모드) 및 외래키 무결성 활성화
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function initializeSchema() {
  db.exec(`
    -- 1. 매장 기본 정보 테이블 (관리자 페이지에서 실시간 수정 가능)
    CREATE TABLE IF NOT EXISTS store_info (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL,
      subtitle TEXT NOT NULL,
      description TEXT NOT NULL,
      address TEXT NOT NULL,
      address_detail TEXT NOT NULL,
      phone TEXT NOT NULL,
      business_hours TEXT NOT NULL,
      closed_days TEXT NOT NULL,
      naver_place_url TEXT NOT NULL,
      notice TEXT NOT NULL,
      amenities_json TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- 2. 오늘의 상차림 및 메뉴 테이블
    CREATE TABLE IF NOT EXISTS menus (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      price INTEGER NOT NULL DEFAULT 0,
      price_label TEXT NOT NULL DEFAULT '',
      is_signature INTEGER NOT NULL DEFAULT 0,
      is_available INTEGER NOT NULL DEFAULT 1,
      image_url TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- 3. 온라인 예약 테이블 (성함/연락처/요청사항 AES-256-GCM 암호화, 비밀번호 scrypt 해싱)
    CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reservation_code TEXT NOT NULL UNIQUE,
      guest_name_enc TEXT NOT NULL,
      phone_enc TEXT NOT NULL,
      memo_enc TEXT NOT NULL DEFAULT '',
      password_hash TEXT NOT NULL,
      visit_date TEXT NOT NULL,
      visit_time TEXT NOT NULL,
      party_size INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'completed', 'cancelled')),
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- 4. 방문자 후기 테이블 (작성자 실명 암호화 저장, 공개 화면은 마스킹 표시)
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      author_name_enc TEXT NOT NULL,
      author_masked TEXT NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      content TEXT NOT NULL,
      is_visible INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- 5. 관리자 계정 테이블
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- 6. 관리자 세션 테이블 (원본 토큰 대신 HMAC-SHA256 해시만 저장)
    CREATE TABLE IF NOT EXISTS admin_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      admin_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE CASCADE
    );
  `);
}

function seedInitialData() {
  // 1) 매장 정보 초기 시딩
  const storeCount = db.prepare('SELECT COUNT(*) AS cnt FROM store_info').get().cnt;
  if (storeCount === 0) {
    const amenities = [
      '신선한 쌈 채소 셀프바',
      '즉석 셀프 라면 코너',
      '단체 식사 예약 가능',
      '매일 바뀌는 제철 집밥 반찬',
      '깔끔하고 아늑한 홀 좌석',
      '인근 공영/골목 주차 가능'
    ];

    db.prepare(`
      INSERT INTO store_info (
        id, name, subtitle, description, address, address_detail,
        phone, business_hours, closed_days, naver_place_url, notice, amenities_json
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      '자연뜨락',
      '제주의 자연과 정성을 담은 한식·쌈밥의 뜨락',
      '제주 제주시 연동에서 현지 도민과 여행객 모두에게 사랑받는 정갈한 한식 뷔페·쌈밥 전문점입니다. 매일 아침 손질한 싱싱한 쌈 채소, 구수한 수제 강된장, 감칠맛 나는 돼지불고기와 손맛 가득한 계절 반찬을 부담 없는 가격에 든든하게 즐기실 수 있습니다.',
      '제주특별자치도 제주시 연화로2길 16-1',
      '제주 연동(신제주) 중심가 인근 · 도민 추천 한식 맛집',
      '매장 문의 (네이버 플레이스 확인)',
      '매일 11:00 ~ 20:00 (재료 소진 시 조기 마감될 수 있습니다)',
      '매장 사정에 따라 변동 (방문 전 확인 권장)',
      'https://naver.me/FMctXsnn',
      '매일 신선한 쌈 채소와 제철 반찬을 정성껏 준비합니다. 6인 이상 단체 방문 시 미리 온라인 예약해 주시면 더욱 편안하게 모시겠습니다.',
      JSON.stringify(amenities)
    );
  }

  // 2) 메뉴 및 오늘의 상차림 초기 시딩
  const menuCount = db.prepare('SELECT COUNT(*) AS cnt FROM menus').get().cnt;
  if (menuCount === 0) {
    const insertMenu = db.prepare(`
      INSERT INTO menus (category, name, description, price, price_label, is_signature, is_available, image_url, sort_order)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);

    const initialMenus = [
      [
        '대표 정식',
        '자연뜨락 한식 뷔페 (성인 1인)',
        '향긋한 흑미밥, 돼지불고기, 수제 강된장, 신선한 쌈 채소, 계절 나물 반찬과 셀프 라면까지 푸짐하게 즐기는 자연뜨락의 대표 한 상입니다.',
        10000,
        '10,000원',
        1,
        '/images/hero-ssambap.jpg',
        1
      ],
      [
        '대표 정식',
        '매콤달콤 돼지불고기 & 제육볶음',
        '매일 아침 특제 양념으로 정성껏 볶아내어 싱싱한 쌈 채소와 최고의 궁합을 자랑하는 자연뜨락 인기 메인 메뉴입니다.',
        0,
        '뷔페 포함',
        1,
        '/images/pork-bulgogi.jpg',
        2
      ],
      [
        '대표 정식',
        '구수한 수제 강된장 & 쌈장',
        '깊은 맛의 재래 된장에 두부와 채소를 듬뿍 넣어 자작하게 끓여낸 밥도둑 강된장입니다. 흑미밥에 비벼 쌈 싸 드시면 일품입니다.',
        0,
        '뷔페 포함',
        1,
        '/images/gangdoenjang.jpg',
        3
      ],
      [
        '계절 반찬',
        '신선 쌈 채소 & 계절 샐러드 바',
        '아삭한 상추, 깻잎, 청경채 등 제철 쌈 채소와 신선한 샐러드를 매일 깨끗하게 손질하여 넉넉히 채워둡니다.',
        0,
        '무제한 셀프',
        0,
        '/images/buffet-banchan.jpg',
        4
      ],
      [
        '계절 반찬',
        '엄마 손맛 제철 나물 & 밑반찬 모음',
        '시금치·고사리·콩나물 등 정갈한 나물류부터 바삭한 돈가스, 매콤 떡볶이, 소시지 볶음까지 남녀노소 누구나 좋아하는 집밥 반찬이 매일 달라집니다.',
        0,
        '매일 변경',
        0,
        '/images/buffet-banchan.jpg',
        5
      ],
      [
        '셀프바',
        '즉석 셀프 라면 & 숭늉 코너',
        '든든한 한식 식사 후 따끈하게 즐길 수 있는 즉석 셀프 라면 코너와 구수한 숭늉이 마련되어 있어 식사의 만족도를 더해줍니다.',
        0,
        '무료 이용',
        0,
        '/images/interior-dining.jpg',
        6
      ]
    ];

    for (const item of initialMenus) {
      insertMenu.run(...item);
    }
  }

  // 3) 초기 방문자 후기 시딩 (실명은 암호화 저장, 화면에는 마스킹 표시)
  const reviewCount = db.prepare('SELECT COUNT(*) AS cnt FROM reviews').get().cnt;
  if (reviewCount === 0) {
    const insertReview = db.prepare(`
      INSERT INTO reviews (author_name_enc, author_masked, rating, content, is_visible)
      VALUES (?, ?, ?, ?, 1)
    `);

    const initialReviews = [
      [
        '김현우',
        5,
        '제주 연동에서 만 원에 이렇게 푸짐하고 깔끔한 한식 뷔페를 먹을 수 있다니 정말 감동입니다. 쌈 채소가 엄청 싱싱하고 강된장이 진짜 밥도둑이에요!'
      ],
      [
        '박지연',
        5,
        '집밥이 그리울 때마다 찾아오는 도민 찐맛집입니다. 반찬 하나하나 간이 딱 맞고 돼지불고기에 흑미밥, 쌈 싸 먹으면 속이 든든해요.'
      ],
      [
        '이성민',
        5,
        '점심시간에 직장 동료들과 자주 방문합니다. 나물 반찬이 정갈하고 셀프 라면 코너까지 있어서 모두 만족하는 곳이에요.'
      ],
      [
        '최수진',
        4,
        '제주 여행 중 현지인이 많이 가는 식당을 찾다가 들렀는데 가성비 최고였습니다. 매장이 아늑하고 친절하셔서 기분 좋게 식사했어요.'
      ]
    ];

    for (const [name, rating, content] of initialReviews) {
      insertReview.run(encryptText(name), maskName(name), rating, content);
    }
  }

  // 4) 기본 관리자 계정 시딩
  const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get().cnt;
  if (adminCount === 0) {
    db.prepare(`
      INSERT INTO admins (username, password_hash, display_name)
      VALUES (?, ?, ?)
    `).run(
      config.adminUsername,
      hashPassword(config.adminInitialPassword),
      '자연뜨락 사장님'
    );
  }
}

initializeSchema();
seedInitialData();

module.exports = db;
