/**
 * 자연뜨락 사장님 전용 관리자 대시보드 스크립트
 * - HttpOnly 세션 쿠키 기반 인증, 암호화된 예약/후기 복호화 표시, 메뉴 CRUD, 매장정보 실시간 수정
 */

(function () {
  'use strict';

  function showToast(message, isError = false) {
    const container = document.getElementById('adminToastContainer');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 3400);
  }

  async function apiRequest(url, options = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options
    });
    const data = await res.json().catch(() => ({ ok: false, message: '응답을 처리할 수 없습니다.' }));
    if (res.status === 401) {
      showLoginScreen();
      throw new Error(data.message || '로그인이 필요합니다.');
    }
    if (!res.ok || !data.ok) {
      throw new Error(data.message || '요청 처리 중 오류가 발생했습니다.');
    }
    return data;
  }

  function showLoginScreen() {
    document.getElementById('loginScreen').classList.remove('hidden');
    document.getElementById('dashboardShell').classList.add('hidden');
  }

  function showDashboard(admin) {
    document.getElementById('loginScreen').classList.add('hidden');
    document.getElementById('dashboardShell').classList.remove('hidden');
    document.getElementById('adminWelcome').textContent = `${admin.displayName} (${admin.username}) 로그인됨`;
  }

  // 요약 통계 로드
  async function loadDashboardStats() {
    const { stats } = await apiRequest('/api/admin/dashboard');
    document.getElementById('statTotalRes').textContent = String(stats.totalReservations);
    document.getElementById('statPendingRes').textContent = String(stats.pendingReservations);
    document.getElementById('statTotalMenus').textContent = String(stats.totalMenus);
    document.getElementById('statReviews').textContent = `${stats.totalReviews} / ${Number(stats.averageRating).toFixed(1)}★`;
  }

  // 1. 예약 목록 로드
  async function loadReservations() {
    const statusFilter = document.getElementById('resStatusFilter').value;
    const query = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const { reservations } = await apiRequest(`/api/admin/reservations${query}`);

    const tbody = document.getElementById('reservationsTbody');
    tbody.innerHTML = '';

    if (!reservations.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.textContent = '해당 조건의 예약 내역이 없습니다.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }

    const statusOptions = [
      ['pending', '예약 접수'],
      ['confirmed', '예약 확정'],
      ['completed', '방문 완료'],
      ['cancelled', '예약 취소']
    ];

    reservations.forEach((r) => {
      const tr = document.createElement('tr');

      const cells = [
        r.reservationCode,
        `${r.visitDate} ${r.visitTime}`,
        `${r.partySize}명`,
        r.guestName,
        r.phone,
        r.memo || '-'
      ];

      cells.forEach((text) => {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      });

      const statusTd = document.createElement('td');
      const select = document.createElement('select');
      select.className = 'status-select';

      statusOptions.forEach(([val, label]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === r.status) opt.selected = true;
        select.appendChild(opt);
      });

      select.addEventListener('change', async () => {
        try {
          const res = await apiRequest(`/api/admin/reservations/${r.id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: select.value })
          });
          showToast(res.message);
          await loadDashboardStats();
        } catch (err) {
          showToast(err.message, true);
          await loadReservations();
        }
      });

      statusTd.appendChild(select);
      tr.appendChild(statusTd);
      tbody.appendChild(tr);
    });
  }

  // 2. 메뉴 목록 로드
  async function loadMenus() {
    const { menus } = await apiRequest('/api/admin/menus');
    const tbody = document.getElementById('menusTbody');
    tbody.innerHTML = '';

    menus.forEach((m) => {
      const tr = document.createElement('tr');

      const tdCat = document.createElement('td');
      tdCat.textContent = m.category;

      const tdName = document.createElement('td');
      tdName.textContent = m.isSignature ? `★ ${m.name}` : m.name;

      const tdPrice = document.createElement('td');
      tdPrice.textContent = m.priceLabel || `${m.price.toLocaleString('ko-KR')}원`;

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${m.isAvailable ? 'badge-ok' : 'badge-off'}`;
      badge.textContent = m.isAvailable ? '판매중' : '품절';
      tdStatus.appendChild(badge);

      const tdActions = document.createElement('td');
      const group = document.createElement('div');
      group.className = 'action-group';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-outline btn-xs';
      toggleBtn.textContent = m.isAvailable ? '품절 처리' : '판매 재개';
      toggleBtn.addEventListener('click', async () => {
        try {
          const res = await apiRequest(`/api/admin/menus/${m.id}`, {
            method: 'PUT',
            body: JSON.stringify({ isAvailable: !m.isAvailable })
          });
          showToast(res.message);
          await loadMenus();
        } catch (err) {
          showToast(err.message, true);
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-xs';
      delBtn.textContent = '삭제';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm(`"${m.name}" 메뉴를 정말 삭제하시겠습니까?`)) return;
        try {
          const res = await apiRequest(`/api/admin/menus/${m.id}`, { method: 'DELETE' });
          showToast(res.message);
          await Promise.all([loadMenus(), loadDashboardStats()]);
        } catch (err) {
          showToast(err.message, true);
        }
      });

      group.appendChild(toggleBtn);
      group.appendChild(delBtn);
      tdActions.appendChild(group);

      tr.append(tdCat, tdName, tdPrice, tdStatus, tdActions);
      tbody.appendChild(tr);
    });
  }

  // 3. 후기 목록 로드
  async function loadReviews() {
    const { reviews } = await apiRequest('/api/admin/reviews');
    const tbody = document.getElementById('reviewsTbody');
    tbody.innerHTML = '';

    reviews.forEach((rev) => {
      const tr = document.createElement('tr');

      const tdDate = document.createElement('td');
      tdDate.textContent = (rev.createdAt || '').slice(0, 10);

      const tdAuthor = document.createElement('td');
      tdAuthor.textContent = `${rev.authorName} (${rev.authorMasked})`;

      const tdRating = document.createElement('td');
      tdRating.textContent = `${'★'.repeat(rev.rating)} (${rev.rating})`;

      const tdContent = document.createElement('td');
      tdContent.textContent = rev.content;

      const tdVis = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${rev.isVisible ? 'badge-ok' : 'badge-off'}`;
      badge.textContent = rev.isVisible ? '공개' : '숨김';
      tdVis.appendChild(badge);

      const tdAct = document.createElement('td');
      const group = document.createElement('div');
      group.className = 'action-group';

      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn btn-outline btn-xs';
      toggleBtn.textContent = rev.isVisible ? '숨기기' : '공개하기';
      toggleBtn.addEventListener('click', async () => {
        try {
          const res = await apiRequest(`/api/admin/reviews/${rev.id}/visibility`, {
            method: 'PATCH',
            body: JSON.stringify({ isVisible: !rev.isVisible })
          });
          showToast(res.message);
          await loadReviews();
        } catch (err) {
          showToast(err.message, true);
        }
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-danger btn-xs';
      delBtn.textContent = '삭제';
      delBtn.addEventListener('click', async () => {
        if (!window.confirm('이 방문자 후기를 완전히 삭제하시겠습니까?')) return;
        try {
          const res = await apiRequest(`/api/admin/reviews/${rev.id}`, { method: 'DELETE' });
          showToast(res.message);
          await Promise.all([loadReviews(), loadDashboardStats()]);
        } catch (err) {
          showToast(err.message, true);
        }
      });

      group.append(toggleBtn, delBtn);
      tdAct.appendChild(group);

      tr.append(tdDate, tdAuthor, tdRating, tdContent, tdVis, tdAct);
      tbody.appendChild(tr);
    });
  }

  // 4. 매장 정보 로드
  async function loadStoreForm() {
    const { store } = await apiRequest('/api/store');
    document.getElementById('stName').value = store.name;
    document.getElementById('stPhone').value = store.phone;
    document.getElementById('stSubtitle').value = store.subtitle;
    document.getElementById('stDescription').value = store.description;
    document.getElementById('stAddress').value = store.address;
    document.getElementById('stAddressDetail').value = store.addressDetail;
    document.getElementById('stHours').value = store.businessHours;
    document.getElementById('stClosed').value = store.closedDays;
    document.getElementById('stNaverUrl').value = store.naverPlaceUrl;
    document.getElementById('stNotice').value = store.notice;
    document.getElementById('stAmenities').value = (store.amenities || []).join('\n');
  }

  async function loadAllAdminData() {
    await Promise.all([
      loadDashboardStats(),
      loadReservations(),
      loadMenus(),
      loadReviews(),
      loadStoreForm()
    ]);
  }

  function bindEvents() {
    // 로그인 제출
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = document.getElementById('loginUsername').value.trim();
      const password = document.getElementById('loginPassword').value;

      try {
        const res = await apiRequest('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({ username, password })
        });
        showToast(res.message);
        document.getElementById('loginForm').reset();
        showDashboard(res.admin);
        await loadAllAdminData();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // 로그아웃
    document.getElementById('logoutBtn').addEventListener('click', async () => {
      try {
        await apiRequest('/api/admin/logout', { method: 'POST' });
        showToast('안전하게 로그아웃되었습니다.');
        showLoginScreen();
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // 탭 전환
    const tabs = document.querySelectorAll('.admin-tab');
    const panels = document.querySelectorAll('.panel');
    tabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        tabs.forEach((t) => t.classList.remove('active'));
        panels.forEach((p) => p.classList.remove('active'));
        tab.classList.add('active');
        document.getElementById(`panel-${tab.dataset.panel}`).classList.add('active');
      });
    });

    // 예약 필터 & 새로고침
    document.getElementById('resStatusFilter').addEventListener('change', () => {
      loadReservations().catch((err) => showToast(err.message, true));
    });
    document.getElementById('refreshResBtn').addEventListener('click', () => {
      Promise.all([loadDashboardStats(), loadReservations()])
        .then(() => showToast('예약 목록을 새로고침했습니다.'))
        .catch((err) => showToast(err.message, true));
    });

    // 새 메뉴 추가
    document.getElementById('addMenuForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        category: document.getElementById('menuCategory').value,
        name: document.getElementById('menuName').value.trim(),
        priceLabel: document.getElementById('menuPriceLabel').value.trim(),
        price: Number(document.getElementById('menuPrice').value) || 0,
        imageUrl: document.getElementById('menuImage').value,
        isSignature: document.getElementById('menuSignature').checked,
        description: document.getElementById('menuDesc').value.trim()
      };

      try {
        const res = await apiRequest('/api/admin/menus', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        showToast(res.message);
        e.target.reset();
        await Promise.all([loadMenus(), loadDashboardStats()]);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // 매장 정보 저장
    document.getElementById('storeInfoForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const amenities = document
        .getElementById('stAmenities')
        .value.split('\n')
        .map((line) => line.trim())
        .filter(Boolean);

      const payload = {
        name: document.getElementById('stName').value.trim(),
        phone: document.getElementById('stPhone').value.trim(),
        subtitle: document.getElementById('stSubtitle').value.trim(),
        description: document.getElementById('stDescription').value.trim(),
        address: document.getElementById('stAddress').value.trim(),
        addressDetail: document.getElementById('stAddressDetail').value.trim(),
        businessHours: document.getElementById('stHours').value.trim(),
        closedDays: document.getElementById('stClosed').value.trim(),
        naverPlaceUrl: document.getElementById('stNaverUrl').value.trim(),
        notice: document.getElementById('stNotice').value.trim(),
        amenities
      };

      try {
        const res = await apiRequest('/api/admin/store', {
          method: 'PUT',
          body: JSON.stringify(payload)
        });
        showToast(res.message);
      } catch (err) {
        showToast(err.message, true);
      }
    });

    // 관리자 비밀번호 변경
    document.getElementById('passwordForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const currentPassword = document.getElementById('curPw').value;
      const newPassword = document.getElementById('newPw').value;

      try {
        const res = await apiRequest('/api/admin/password', {
          method: 'PUT',
          body: JSON.stringify({ currentPassword, newPassword })
        });
        showToast(res.message);
        e.target.reset();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  }

  // 기존 세션 자동 확인
  async function checkSession() {
    try {
      const res = await fetch('/api/admin/me', { credentials: 'same-origin' });
      const data = await res.json();
      if (res.ok && data.ok) {
        showDashboard(data.admin);
        await loadAllAdminData();
        return;
      }
    } catch {
      // 로그인 화면 유지
    }
    showLoginScreen();
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    checkSession();
  });
})();
