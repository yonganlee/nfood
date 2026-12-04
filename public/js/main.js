/**
 * 자연뜨락 메인 홈페이지 클라이언트 스크립트
 * - 백엔드 REST API와 연동하여 매장정보, 메뉴, 예약, 후기를 실시간으로 처리합니다.
 * - XSS 방지를 위해 모든 동적 텍스트는 textContent로 안전하게 렌더링합니다.
 */

(function () {
  'use strict';

  const state = {
    store: null,
    selectedCategory: '전체',
    lastLookupPayload: null
  };

  // 토스트 알림 표시
  function showToast(message, isError = false) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3400);
  }

  // API 호출 공통 유틸리티
  async function apiRequest(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({ ok: false, message: '응답을 처리할 수 없습니다.' }));
    if (!res.ok || !data.ok) {
      throw new Error(data.message || '요청 처리 중 오류가 발생했습니다.');
    }
    return data;
  }

  // 별점 텍스트 생성
  function formatStars(rating) {
    const count = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    return '★'.repeat(count) + '☆'.repeat(5 - count);
  }

  // 클립보드 복사
  async function copyToClipboard(text, successMsg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      showToast('복사에 실패했습니다. 직접 선택하여 복사해 주세요.', true);
    }
  }

  // 1. 매장 정보 로드 및 바인딩
  async function loadStoreInfo() {
    try {
      const { store } = await apiRequest('/api/store');
      state.store = store;

      document.title = `${store.name} | 제주 연동 한식·쌈밥 전문점`;
      document.getElementById('headerStoreName').textContent = store.name;
      document.getElementById('heroSubtitle').textContent = store.subtitle;
      document.getElementById('storeNotice').textContent = store.notice;
      document.getElementById('storeDescription').textContent = store.description;
      document.getElementById('reserveHours').textContent = store.businessHours;

      document.getElementById('infoAddress').textContent = store.address;
      document.getElementById('infoAddressDetail').textContent = store.addressDetail;
      document.getElementById('infoHours').textContent = store.businessHours;
      document.getElementById('infoClosed').textContent = store.closedDays;
      document.getElementById('infoPhone').textContent = store.phone;

      document.getElementById('mapStoreName').textContent = store.name;
      document.getElementById('mapStoreAddr').textContent = store.address;
      document.getElementById('footerStoreName').textContent = store.name;
      document.getElementById('footerAddress').textContent = store.address;

      const naverUrls = ['heroNaverLink', 'mapNaverLink', 'footerNaverLink'];
      naverUrls.forEach((id) => {
        const link = document.getElementById(id);
        if (link && store.naverPlaceUrl) {
          link.href = store.naverPlaceUrl;
        }
      });

      const amenitiesList = document.getElementById('amenitiesList');
      amenitiesList.innerHTML = '';
      (store.amenities || []).forEach((item) => {
        const chip = document.createElement('span');
        chip.className = 'amenity-chip';
        chip.textContent = item;
        amenitiesList.appendChild(chip);
      });
    } catch (err) {
      showToast(err.message, true);
    }
  }

  // 2. 메뉴 목록 로드 및 카테고리 필터링
  async function loadMenus(category = '전체') {
    state.selectedCategory = category;
    try {
      const query = category && category !== '전체' ? `?category=${encodeURIComponent(category)}` : '';
      const { categories, menus } = await apiRequest(`/api/menus${query}`);

      renderMenuFilters(categories);
      renderMenuCards(menus);
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function renderMenuFilters(categories) {
    const container = document.getElementById('menuFilters');
    container.innerHTML = '';

    categories.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `filter-btn${cat === state.selectedCategory ? ' active' : ''}`;
      btn.textContent = cat;
      btn.addEventListener('click', () => loadMenus(cat));
      container.appendChild(btn);
    });
  }

  function renderMenuCards(menus) {
    const grid = document.getElementById('menuGrid');
    grid.innerHTML = '';

    if (!menus.length) {
      const empty = document.createElement('p');
      empty.textContent = '등록된 메뉴가 없습니다.';
      grid.appendChild(empty);
      return;
    }

    menus.forEach((menu) => {
      const card = document.createElement('article');
      card.className = `menu-card${menu.isAvailable ? '' : ' sold-out'}`;

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'menu-thumb-wrap';

      const img = document.createElement('img');
      img.className = 'menu-thumb';
      img.src = menu.imageUrl || '/images/buffet-banchan.jpg';
      img.alt = `${menu.name} 이미지`;
      img.loading = 'lazy';
      thumbWrap.appendChild(img);

      const badges = document.createElement('div');
      badges.className = 'menu-badges';

      const catBadge = document.createElement('span');
      catBadge.className = 'menu-badge category';
      catBadge.textContent = menu.category;
      badges.appendChild(catBadge);

      if (menu.isSignature) {
        const sigBadge = document.createElement('span');
        sigBadge.className = 'menu-badge signature';
        sigBadge.textContent = '대표 추천';
        badges.appendChild(sigBadge);
      }

      if (!menu.isAvailable) {
        const soldBadge = document.createElement('span');
        soldBadge.className = 'menu-badge soldout';
        soldBadge.textContent = '오늘 품절';
        badges.appendChild(soldBadge);
      }

      thumbWrap.appendChild(badges);
      card.appendChild(thumbWrap);

      const body = document.createElement('div');
      body.className = 'menu-card-body';

      const top = document.createElement('div');
      top.className = 'menu-card-top';

      const title = document.createElement('h3');
      title.textContent = menu.name;

      const price = document.createElement('span');
      price.className = 'menu-price';
      price.textContent = menu.priceLabel;

      top.appendChild(title);
      top.appendChild(price);

      const desc = document.createElement('p');
      desc.textContent = menu.description;

      body.appendChild(top);
      body.appendChild(desc);
      card.appendChild(body);
      grid.appendChild(card);
    });
  }

  // 3. 방문자 후기 로드 및 등록
  async function loadReviews() {
    try {
      const { stats, reviews } = await apiRequest('/api/reviews');

      document.getElementById('avgRatingScore').textContent = Number(stats.averageRating || 0).toFixed(1);
      document.getElementById('avgStarsDisplay').textContent = formatStars(stats.averageRating);
      document.getElementById('totalReviewCount').textContent = String(stats.totalCount || 0);

      const grid = document.getElementById('reviewsGrid');
      grid.innerHTML = '';

      if (!reviews.length) {
        const empty = document.createElement('p');
        empty.textContent = '아직 등록된 후기가 없습니다. 첫 번째 후기를 남겨주세요!';
        grid.appendChild(empty);
        return;
      }

      reviews.forEach((rev) => {
        const card = document.createElement('article');
        card.className = 'review-card';

        const head = document.createElement('div');
        head.className = 'review-card-head';

        const author = document.createElement('span');
        author.className = 'review-author';
        author.textContent = `${rev.author} 님`;

        const stars = document.createElement('span');
        stars.className = 'review-stars';
        stars.textContent = formatStars(rev.rating);

        head.appendChild(author);
        head.appendChild(stars);

        const content = document.createElement('p');
        content.className = 'review-content';
        content.textContent = rev.content;

        const date = document.createElement('span');
        date.className = 'review-date';
        date.textContent = (rev.createdAt || '').slice(0, 10);

        card.appendChild(head);
        card.appendChild(content);
        card.appendChild(date);
        grid.appendChild(card);
      });
    } catch (err) {
      showToast(err.message, true);
    }
  }

  function setupReviewForm() {
    const starBtns = Array.from(document.querySelectorAll('#starPicker .star-btn'));
    const ratingInput = document.getElementById('revRating');

    function updateStars(value) {
      ratingInput.value = String(value);
      starBtns.forEach((btn) => {
        const v = Number(btn.dataset.value);
        btn.classList.toggle('active', v <= value);
      });
    }

    starBtns.forEach((btn) => {
      btn.addEventListener('click', () => updateStars(Number(btn.dataset.value)));
    });

    const form = document.getElementById('reviewForm');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const authorName = document.getElementById('revAuthor').value.trim();
      const rating = Number(ratingInput.value);
      const content = document.getElementById('revContent').value.trim();

      try {
        const res = await apiRequest('/api/reviews', {
          method: 'POST',
          body: JSON.stringify({ authorName, rating, content })
        });
        showToast(res.message);
        form.reset();
        updateStars(5);
        await loadReviews();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  // 4. 예약 신청 / 조회 / 취소 기능
  function setupReservationSection() {
    // 오늘 날짜를 기본값 및 최소값으로 설정
    const dateInput = document.getElementById('resDate');
    const today = new Date();
    const yyyy = today.getFullYear();
    const mm = String(today.getMonth() + 1).padStart(2, '0');
    const dd = String(today.getDate()).padStart(2, '0');
    const todayStr = `${yyyy}-${mm}-${dd}`;
    dateInput.min = todayStr;
    dateInput.value = todayStr;

    // 탭 전환
    const tabBtns = document.querySelectorAll('.tab-btn');
    const tabCreate = document.getElementById('tabCreate');
    const tabLookup = document.getElementById('tabLookup');

    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        tabBtns.forEach((b) => {
          b.classList.remove('active');
          b.setAttribute('aria-selected', 'false');
        });
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');

        const isCreate = btn.dataset.tab === 'create';
        tabCreate.classList.toggle('active', isCreate);
        tabLookup.classList.toggle('active', !isCreate);
      });
    });

    // 예약 접수 제출
    const resForm = document.getElementById('reservationForm');
    const successBox = document.getElementById('reservationSuccessBox');
    const issuedCodeEl = document.getElementById('issuedCode');
    const issuedMetaEl = document.getElementById('issuedMeta');

    resForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = document.getElementById('resSubmitBtn');
      submitBtn.disabled = true;

      const payload = {
        guestName: document.getElementById('resName').value.trim(),
        phone: document.getElementById('resPhone').value.trim(),
        visitDate: document.getElementById('resDate').value,
        visitTime: document.getElementById('resTime').value,
        partySize: Number(document.getElementById('resParty').value),
        password: document.getElementById('resPassword').value,
        memo: document.getElementById('resMemo').value.trim()
      };

      try {
        const res = await apiRequest('/api/reservations', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        showToast(res.message);

        issuedCodeEl.textContent = res.reservation.reservationCode;
        issuedMetaEl.textContent = `${res.reservation.visitDate} ${res.reservation.visitTime} · ${res.reservation.partySize}명 (${res.reservation.statusLabel})`;
        successBox.classList.remove('hidden');

        resForm.reset();
        dateInput.value = todayStr;
        document.getElementById('resParty').value = '2';
      } catch (err) {
        showToast(err.message, true);
      } finally {
        submitBtn.disabled = false;
      }
    });

    document.getElementById('copyCodeBtn').addEventListener('click', () => {
      copyToClipboard(issuedCodeEl.textContent, '예약번호가 복사되었습니다.');
    });

    // 내 예약 조회
    const lookupForm = document.getElementById('lookupForm');
    const lookupResultBox = document.getElementById('lookupResultBox');
    const cancelBtn = document.getElementById('cancelReservationBtn');

    function renderLookupResult(r) {
      document.getElementById('foundCode').textContent = r.reservationCode;
      const statusEl = document.getElementById('foundStatus');
      statusEl.textContent = r.statusLabel;
      statusEl.className = `status-pill ${r.status}`;

      document.getElementById('foundName').textContent = r.guestName;
      document.getElementById('foundPhone').textContent = r.phone;
      document.getElementById('foundDateTime').textContent = `${r.visitDate} ${r.visitTime}`;
      document.getElementById('foundParty').textContent = `${r.partySize}명`;
      document.getElementById('foundMemo').textContent = r.memo || '없음';

      const canCancel = r.status === 'pending' || r.status === 'confirmed';
      cancelBtn.classList.toggle('hidden', !canCancel);
      lookupResultBox.classList.remove('hidden');
    }

    lookupForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        reservationCode: document.getElementById('lookupCode').value.trim().toUpperCase(),
        password: document.getElementById('lookupPassword').value
      };

      try {
        const res = await apiRequest('/api/reservations/lookup', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        state.lastLookupPayload = payload;
        renderLookupResult(res.reservation);
      } catch (err) {
        lookupResultBox.classList.add('hidden');
        showToast(err.message, true);
      }
    });

    cancelBtn.addEventListener('click', async () => {
      if (!state.lastLookupPayload) return;
      if (!window.confirm('정말 이 예약을 취소하시겠습니까?')) return;

      try {
        const res = await apiRequest('/api/reservations/cancel', {
          method: 'POST',
          body: JSON.stringify(state.lastLookupPayload)
        });
        showToast(res.message);
        const refreshed = await apiRequest('/api/reservations/lookup', {
          method: 'POST',
          body: JSON.stringify(state.lastLookupPayload)
        });
        renderLookupResult(refreshed.reservation);
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  // 5. 헤더 스크롤, 모바일 메뉴, 주소 복사
  function setupNavigationAndUtilities() {
    const header = document.getElementById('siteHeader');
    const mobileBtn = document.getElementById('mobileMenuBtn');
    const nav = document.getElementById('mainNav');

    function handleScroll() {
      header.classList.toggle('scrolled', window.scrollY > 40);
    }
    window.addEventListener('scroll', handleScroll, { passive: true });
    handleScroll();

    mobileBtn.addEventListener('click', () => {
      const isOpen = nav.classList.toggle('open');
      mobileBtn.setAttribute('aria-expanded', String(isOpen));
    });

    nav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        nav.classList.remove('open');
        mobileBtn.setAttribute('aria-expanded', 'false');
      });
    });

    document.getElementById('copyAddressBtn').addEventListener('click', () => {
      const addr = state.store?.address || document.getElementById('infoAddress').textContent;
      copyToClipboard(addr, '매장 주소가 클립보드에 복사되었습니다.');
    });
  }

  // 초기화 실행
  document.addEventListener('DOMContentLoaded', () => {
    setupNavigationAndUtilities();
    setupReservationSection();
    setupReviewForm();
    loadStoreInfo();
    loadMenus('전체');
    loadReviews();
  });
})();
