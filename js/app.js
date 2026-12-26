/* =========================================================
   모두레일 MRT-1 · app.js — 시즌 1 부산 완주 & 명예의 전당 에디션
   데이터: ./data/seats.json (2026-12-26 시즌 1 부산역 최종 도착 · 91명 완주)
   ========================================================= */
(function () {
  'use strict';

  var CARS = [1, 2, 3, 4, 5];
  var COLS = ['A', 'B', 'C', 'D'];
  var ROWS = 15;
  var TOTAL_SEATS = 300;
  var FAMILY_CAR = 4;
  var POSTMAN_KEY = '4-4D'; // 타로 우체국 우체부 지정석 (blocked_seats 표기는 그대로 두고 화면에서만 특별 좌석으로 그린다)
  var FINALE_DATE = '2026.12.26';
  // 가족석 안내용 미니 아이콘 — 마주 보는 4석 + 가운데 테이블 (이모지 대신 SVG로 어느 기기에서나 같게 보이게)
  var FAM_ICON = '<svg class="fam-icon" viewBox="0 0 18 14" aria-hidden="true">' +
    '<rect x="1" y="1" width="7" height="4.4" rx="1.2"/>' +
    '<rect x="10" y="1" width="7" height="4.4" rx="1.2"/>' +
    '<rect class="fam-icon-bar" x="1" y="6.3" width="16" height="1.5" rx="0.75"/>' +
    '<rect x="1" y="8.6" width="7" height="4.4" rx="1.2"/>' +
    '<rect x="10" y="8.6" width="7" height="4.4" rx="1.2"/></svg>';
  var DATA_URL = './data/seats.json';
  var HALL_URL = './data/hall-of-fame.json';
  var REFRESH_MS = 180000; // 3분마다 조용히 다시 읽기

  var state = {
    car: 1,
    mode: 'single',        // single | overview
    view: 'hall',          // hall(기본) | seats
    data: null,
    seats: new Map(),      // "1-1A" -> { id, at, note, reassigned, vip, staff }
    reserved: new Map(),   // "1-4D" -> id
    blocked: new Set(),    // "4-4D"
    hall: null,
    loadedAt: null,
    lastFocused: null,
    openKey: null
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var el = {
    tabHall: $('#tabHall'),
    tabSeats: $('#tabSeats'),
    hallCount: $('#hallCount'),
    hallCountBig: $('#hallCountBig'),
    hallRuleCount: $('#hallRuleCount'),
    viewSeats: $('#viewSeats'),
    viewHall: $('#viewHall'),
    statAssigned: $('#statAssigned'),
    finaleNotice: $('#finaleNotice'),
    recordCount: $('#recordCount'),
    recordCount2: $('#recordCount2'),
    progressBar: $('#progressBar'),
    progressFill: $('#progressFill'),
    lastUpdated: $('#lastUpdated'),
    searchForm: $('#searchForm'),
    searchInput: $('#searchInput'),
    tabRow: $('#tabRow'),
    overviewBtn: $('#overviewBtn'),
    ovLabel: $('.ov-label'),
    seatPanel: $('#seatPanel'),
    seatEyebrow: $('#seatEyebrow'),
    seatTitle: $('#seatTitle'),
    seatSub: $('#seatSub'),
    seatBody: $('#seatBody'),
    hallSurvivors: $('#hallSurvivors'),
    modal: $('#modal'),
    ticket: $('.ticket'),
    ticketKind: $('#ticketKind'),
    ticketSeat: $('#ticketSeat'),
    ticketVipBadge: $('#ticketVipBadge'),
    ticketStaffBadge: $('#ticketStaffBadge'),
    ticketId: $('#ticketId'),
    ticketDetail: $('#ticketDetail'),
    ticketNote: $('#ticketNote'),
    ticketCopy: $('#ticketCopy'),
    letterModal: $('#letterModal'),
    letter: $('.letter'),
    letterCount: $('#letterCount'),
    toast: $('#toast')
  };

  /* ---------------- 유틸 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // "2026-11-29T19:03+09:00" -> "2026.11.29 19:03" (원본 문자열의 시각을 그대로 사용)
  function fmtStamp(iso) {
    if (!iso) return '—';
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return String(iso);
    return m[1] + '.' + m[2] + '.' + m[3] + ' ' + m[4] + ':' + m[5];
  }
  function parseSeatKey(k) {
    var m = String(k).match(/^(\d+)\s*(?:호차)?\s*-\s*(\d+)\s*([A-Da-d])$/);
    if (!m) return null;
    return { car: Number(m[1]), num: m[2], col: m[3].toUpperCase() };
  }
  function keyOf(car, num, col) { return car + '-' + num + col; }
  function seatSortKey(key) {
    var p = String(key).split('-');
    var car = Number(p[0]) || 0;
    var m = String(p[1] || '').match(/^(\d+)([A-Da-d])$/);
    var num = m ? Number(m[1]) : 0;
    var col = m ? m[2].toUpperCase().charCodeAt(0) - 65 : 0;
    return car * 100000 + num * 10 + col;
  }

  var toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    requestAnimationFrame(function () { el.toast.classList.add('is-on'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('is-on');
      setTimeout(function () { el.toast.hidden = true; }, 220);
    }, 2600);
  }

  /* ---------------- 데이터 ---------------- */
  function buildState(raw) {
    var seats = new Map();
    var reserved = new Map();
    var blocked = new Set();
    var times = new Map();
    var reassigned = new Map();
    var results = new Map();

    ((raw.processed_comments) || []).forEach(function (c) {
      if (c && c.seat) {
        times.set(c.seat, { at: c.replied_at || c.reply_at || null, author: c.author || null });
        results.set(c.seat, c.result || '');
        if (c.result && c.result.indexOf('reassigned') === 0) {
          reassigned.set(c.seat, c.requested || null);
        }
      }
      if (c && c.author && !c.seat) results.set('author:' + c.author, c.result || '');
    });

    var vipSet = new Map();
    (raw.vip_tickets || []).forEach(function (v) {
      if (v && v.seat) {
        var p = parseSeatKey(v.seat);
        if (p) vipSet.set(keyOf(p.car, p.num, p.col), v);
      }
    });

    var staffSet = new Map();
    (raw.staff_members || []).forEach(function (s) {
      if (s && s.seat) {
        var p = parseSeatKey(s.seat);
        if (p) staffSet.set(keyOf(p.car, p.num, p.col), s);
      }
    });

    Object.keys(raw.seats || {}).forEach(function (k) {
      var p = parseSeatKey(k);
      if (!p) return;
      var key = keyOf(p.car, p.num, p.col);
      var id = raw.seats[k];
      var t = times.get(k);
      if (t && t.author && String(t.author).toLowerCase() !== String(id).toLowerCase()) t = null;
      var vip = vipSet.get(key) || null;
      var staff = staffSet.get(key) || null;
      seats.set(key, {
        id: id,
        at: t ? t.at : null,
        requested: reassigned.get(k) || null,
        result: results.get(k) || '',
        vip: vip,
        staff: staff
      });
    });

    Object.keys(raw.reserved_seats || {}).forEach(function (k) {
      var p = parseSeatKey(k);
      if (!p) return;
      reserved.set(keyOf(p.car, p.num, p.col), raw.reserved_seats[k]);
    });

    (raw.blocked_seats || []).forEach(function (k) {
      var p = parseSeatKey(k);
      if (p) blocked.add(keyOf(p.car, p.num, p.col));
    });

    state.data = raw;
    state.seats = seats;
    state.reserved = reserved;
    state.blocked = blocked;
    state.loadedAt = new Date();
  }

  function usablePerCar(car) {
    var blocked = 0;
    state.blocked.forEach(function (k) { if (Number(k.split('-')[0]) === car) blocked++; });
    return ROWS * COLS.length - blocked;
  }
  function assignedPerCar(car) {
    var n = 0;
    state.seats.forEach(function (v, k) { if (Number(k.split('-')[0]) === car) n++; });
    return n;
  }

  function loadData(silent) {
    var bust = DATA_URL + '?t=' + Date.now();
    return fetch(bust, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var lm = res.headers.get('Last-Modified');
        state.lastModified = lm ? new Date(lm) : null;
        return res.json();
      })
      .then(function (json) {
        buildState(json);
        renderAll();
        if (silent !== true) fetchHall();
        return true;
      })
      .catch(function (err) {
        if (silent === true) return false;
        renderError(err);
        return false;
      });
  }

  function fetchHall() {
    return fetch(HALL_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { state.hall = j || null; })
      .catch(function () { state.hall = null; })
      .then(function () { if (state.view === 'hall') renderHall(); });
  }

  /* ---------------- 상단 요약 (시즌 1 완주) ---------------- */
  function renderSummary() {
    var assigned = state.seats.size;

    if (el.statAssigned) el.statAssigned.textContent = assigned;
    if (el.progressFill) el.progressFill.style.width = '100%';
    if (el.progressBar) {
      el.progressBar.setAttribute('aria-valuenow', '100');
      el.progressBar.setAttribute('aria-valuetext', assigned + '명 완주 · 시즌 1 완료');
    }
    if (el.finaleNotice) {
      el.finaleNotice.textContent = '서울역 출발 → 부산역 최종 도착 · ' + assigned + '명 전원 명예의 전당 등재';
    }
    if (el.recordCount) el.recordCount.textContent = assigned;
    if (el.recordCount2) el.recordCount2.textContent = assigned;
    if (el.hallCount) el.hallCount.textContent = assigned;
    if (el.hallCountBig) el.hallCountBig.textContent = assigned;
    if (el.hallRuleCount) el.hallRuleCount.textContent = assigned;
    if (el.letterCount) el.letterCount.textContent = assigned;

    var stamp = state.lastModified
      ? fmtKstDate(state.lastModified)
      : (state.loadedAt ? fmtKstDate(state.loadedAt) + ' (불러온 시각)' : '—');
    if (el.lastUpdated) el.lastUpdated.textContent = stamp;
  }

  // Date 객체를 KST 벽시계로 "YYYY.MM.DD HH:mm"
  function fmtKstDate(d) {
    var k = new Date(d.getTime() + 9 * 3600 * 1000);
    return k.getUTCFullYear() + '.' + pad(k.getUTCMonth() + 1) + '.' + pad(k.getUTCDate()) +
      ' ' + pad(k.getUTCHours()) + ':' + pad(k.getUTCMinutes());
  }

  /* ---------------- 호차 탭 ---------------- */
  function renderTabs() {
    el.tabRow.innerHTML = CARS.map(function (car) {
      var sel = (car === state.car && state.mode === 'single') ? 'true' : 'false';
      var flag = car === FAMILY_CAR ? '<span class="tab-flag">가족석</span>' : '';
      return '<button class="tab" type="button" role="tab" data-car="' + car + '" aria-selected="' + sel + '"' +
        ' aria-label="' + car + '호차 좌석도">' + car + '호차' +
        '<small>' + assignedPerCar(car) + '/' + usablePerCar(car) + '</small>' + flag + '</button>';
    }).join('');
  }

  /* ---------------- 좌석 셀 ---------------- */
  function cellInfo(car, num, col) {
    var key = keyOf(car, num, col);
    if (key === POSTMAN_KEY) return { key: key, type: 'postman' };
    if (state.blocked.has(key)) return { key: key, type: 'blocked' };
    if (state.seats.has(key)) return { key: key, type: 'taken', seat: state.seats.get(key) };
    if (state.reserved.has(key)) return { key: key, type: 'hold', id: state.reserved.get(key) };
    return { key: key, type: 'open' };
  }

  function seatHTML(car, num, col) {
    var info = cellInfo(car, num, col);
    var label = num + col;
    var cls = 'seat is-' + info.type;
    var title = '';
    var inner = '';

    if (info.type === 'taken') {
      var isVip = Boolean(info.seat.vip);
      var isStaff = Boolean(info.seat.staff);
      if (isVip) cls += ' is-vip';
      if (isStaff) cls += ' is-staff';
      title = car + '호차 ' + label + ' · ' + info.seat.id +
        (isVip ? ' · VIP 골든티켓' : '') +
        (isStaff ? ' · 1기 ' + info.seat.staff.role : '');
      var badgeHtml = '';
      if (isVip && isStaff) {
        badgeHtml = '<span class="seat-vip" aria-hidden="true">👑 VIP·🎖️</span>';
      } else if (isVip) {
        badgeHtml = '<span class="seat-vip" aria-hidden="true">👑 VIP</span>';
      } else if (isStaff) {
        badgeHtml = '<span class="seat-staff" aria-hidden="true">🎖️ 직원</span>';
      }
      inner = badgeHtml +
        '<span class="seat-num">' + label + '</span><span class="seat-id">' + esc(info.seat.id) + '</span>';
    } else if (info.type === 'hold') {
      title = car + '호차 ' + label + ' · 팔로우 확인 대기';
      inner = '<span class="seat-num">' + label + '</span><span class="seat-id">' + esc(info.id) + '</span>';
    } else if (info.type === 'postman') {
      title = '4호차 ' + label + ' · 타로 우체국 우체부 지정석 · 눌러서 마지막 편지 보기';
      inner = '<span class="seat-postman-tag" aria-hidden="true">✉</span>' +
        '<span class="seat-num">' + label + ' · 우체부</span>';
    } else if (info.type === 'blocked') {
      title = car + '호차 ' + label + ' · 배정 불가';
      inner = '<span class="seat-icon" aria-hidden="true">🔒</span><span class="seat-num">' + label + '</span>';
    } else {
      title = car + '호차 ' + label + ' · 선택 가능';
      inner = '<span class="seat-num">' + label + '</span>';
    }

    return '<button type="button" class="' + cls + '" data-seat="' + info.key + '" data-type="' + info.type + '"' +
      ' title="' + esc(title) + '" aria-label="' + esc(title) + '">' + inner + '</button>';
  }

  /* ---------------- 좌석도 렌더 ---------------- */
  // 한 줄(1열 = A·B·복도·C·D)을 그대로 만든다. facing 은 가족석에서 좌석 등받이 방향.
  function rowHTML(car, r, facing) {
    return '<div class="row' + (facing ? ' is-face-' + facing : '') + '">' +
      '<span class="row-no" aria-hidden="true">' + r + '</span>' +
      seatHTML(car, r, 'A') + seatHTML(car, r, 'B') +
      '<span class="aisle-cell" aria-hidden="true"></span>' +
      seatHTML(car, r, 'C') + seatHTML(car, r, 'D') +
    '</div>';
  }

  function plainRowsHTML(car) {
    var rows = [];
    for (var r = 1; r <= ROWS; r++) rows.push(rowHTML(car, r, ''));
    return rows.join('');
  }

  // 마주 보는 가족석: 홀수 열 + 바로 다음 짝수 열이 테이블을 사이에 두고 마주 본다.
  // (A·B 창가 쪽 / C·D 창가 쪽 각각 4인 1조 · 15열만 단독 줄)
  function familyRowsHTML(car) {
    var out = [];
    for (var r = 1; r <= ROWS; r += 2) {
      if (r + 1 <= ROWS) {
        out.push(
          '<div class="fam-block">' +
            rowHTML(car, r, 'up') +
            '<div class="fam-table" aria-hidden="true">' +
              '<span class="ft-bar is-left"></span><span class="ft-bar is-right"></span>' +
            '</div>' +
            rowHTML(car, r + 1, 'down') +
          '</div>'
        );
      } else {
        out.push('<div class="fam-block is-solo">' + rowHTML(car, r, '') + '</div>');
      }
    }
    return out.join('');
  }

  function renderSeatPanel() {
    var car = state.car;
    var family = car === FAMILY_CAR;

    if (state.mode === 'overview') {
      el.seatPanel.classList.remove('is-family');
      el.seatEyebrow.textContent = '전체 5호차 · 한눈에';
      el.seatTitle.textContent = '300석 전체 현황';
      el.seatSub.textContent = '색으로만 표시했어요 · 좌석을 누르면 탑승권이 열려요';
      renderOverview();
      return;
    }

    el.seatPanel.classList.toggle('is-family', family);
    el.seatEyebrow.innerHTML = family
      ? FAM_ICON + ' 제' + car + '호차 · 마주 보는 가족석'
      : '제' + car + '호차 · 좌석도';
    el.seatTitle.textContent = assignedPerCar(car) + '석 배정 · ' + (usablePerCar(car) - assignedPerCar(car)) + '석 남음';
    el.seatSub.textContent = family
      ? '1·2열처럼 두 줄이 테이블을 사이에 두고 마주 봐요'
      : '창가 A · D / 복도 B · C';

    el.seatBody.innerHTML =
      '<div class="map' + (family ? ' is-family' : '') + '" role="group" aria-label="제' + car + '호차' +
        (family ? ' 마주 보는 가족석' : '') + ' 좌석도">' +
        '<div class="map-head"><span>창가</span><span class="mh-center">복도</span><span>창가</span></div>' +
        '<div class="letters"><span class="lbl"></span><span>A</span><span>B</span>' +
          '<span class="aisle-cell" aria-hidden="true"></span><span>C</span><span>D</span></div>' +
        '<div class="rows">' + (family ? familyRowsHTML(car) : plainRowsHTML(car)) + '</div>' +
        (family
          ? '<p class="fam-note"><span>같은 블록은 테이블을 사이에 두고 마주 보는 4인 가족석이에요</span>' +
            '<span>15A~15D는 단독 줄이에요 · 4D는 타로 우체국 우체부 지정석이에요</span></p>'
          : '') +
      '</div>';
  }

  function ovCellHTML(car, r, col) {
    var info = cellInfo(car, r, col);
    var extra = '';
    if (info.type === 'postman') extra = ' is-postman';
    else if (info.type === 'taken' && info.seat && info.seat.vip) extra = ' is-vip';
    var lbl = car + '호차 ' + r + col + (info.type === 'postman' ? ' 우체부 지정석' : '');
    return '<button type="button" class="ov-seat is-' + info.type + extra + '" data-seat="' + info.key +
      '" data-type="' + info.type + '" aria-label="' + esc(lbl) + '"></button>';
  }
  function ovLineHTML(car, r) {
    return '<div class="ov-line">' + COLS.map(function (c) { return ovCellHTML(car, r, c); }).join('') + '</div>';
  }

  function renderOverview() {
    var cards = CARS.map(function (car) {
      var family = car === FAMILY_CAR;
      var cells = [];
      var grid;
      if (family) {
        // 마주 보는 가족석: 홀수 열 + 짝수 열을 테이블로 묶어 미니 좌석도에도 그대로 보여 준다
        var groups = [];
        for (var g = 1; g <= ROWS; g += 2) {
          if (g + 1 <= ROWS) {
            groups.push('<div class="ov-group">' + ovLineHTML(car, g) +
              '<div class="ov-table"></div>' + ovLineHTML(car, g + 1) + '</div>');
          } else {
            groups.push('<div class="ov-group is-solo">' + ovLineHTML(car, g) + '</div>');
          }
        }
        grid = '<div class="ov-grid is-family">' + groups.join('') + '</div>';
      } else {
        for (var r = 1; r <= ROWS; r++) {
          for (var i = 0; i < COLS.length; i++) cells.push(ovCellHTML(car, r, COLS[i]));
        }
        grid = '<div class="ov-grid">' + cells.join('') + '</div>';
      }
      return '<div class="ov-card' + (family ? ' is-family' : '') + '">' +
        '<button type="button" class="ov-head" data-ov-car="' + car + '" aria-label="' + car + '호차 자세히 보기">' +
          '<span class="ov-name">' + car + '호차</span>' +
          '<span class="ov-sum">' + assignedPerCar(car) + '/' + usablePerCar(car) + '</span>' +
        '</button>' +
        (family ? '<span class="ov-tag">마주 보는 가족석</span>' : '') +
        grid +
        '</div>';
    }).join('');

    el.seatBody.innerHTML =
      '<div class="overview">' + cards + '</div>' +
      '<div class="ov-legend">' +
        '<span><i class="ovk ovk-taken"></i>배정 완료</span><span><i class="ovk ovk-open"></i>선택 가능</span><span><i class="ovk ovk-postman"></i>우체부 지정석</span>' +
      '</div>';
  }

  /* ---------------- 명예의 전당 (91명 전원 · seats.json 기준) ---------------- */
  function hallExtras() {
    var map = {};
    ((state.hall && state.hall.survivors) || []).forEach(function (s) {
      if (!s) return;
      var key = s.seat || ('1-' + (s.seat_no || ''));
      var p = parseSeatKey(key);
      if (p) key = keyOf(p.car, p.num, p.col);
      if (!key) return;
      map[key] = s.note || (s.arrived_at ? fmtStamp(s.arrived_at) + ' 부산 도착' : '부산역 완주');
    });
    return map;
  }

  function riderCardHTML(key, info) {
    var p = key.split('-');
    var car = p[0], seatNo = p[1];
    var isVip = Boolean(info.vip);
    var isStaff = Boolean(info.staff);
    var badges = '';
    if (isVip) badges += '<span class="rider-badge is-vip">👑 VIP</span>';
    if (isStaff) badges += '<span class="rider-badge is-staff">🎖️ 직원</span>';
    var note = info.extraNote || (isStaff ? '1기 ' + info.staff.role + ' · 부산역 완주' : '🏁 부산역 완주');
    var aria = car + '호차 ' + seatNo + ' ' + info.id + (isVip ? ' VIP' : '') + (isStaff ? ' 직원' : '') + ' 골드 탑승권 보기';
    return '<button type="button" class="rider" data-rider="' + esc(key) + '" aria-label="' + esc(aria) + '">' +
      '<span class="rider-seat"><small>' + esc(car) + '호차</small><b>' + esc(seatNo) + '</b></span>' +
      '<span class="rider-main">' +
        '<span class="rider-top"><span class="rider-id">' + esc(info.id) + '</span>' + badges + '</span>' +
        '<span class="rider-note">' + esc(note) + '</span>' +
      '</span>' +
      '<span class="rider-cta">골드 티켓 ›</span>' +
    '</button>';
  }

  function renderHall() {
    var list = [];
    var extras = hallExtras();
    state.seats.forEach(function (v, key) {
      list.push({ key: key, id: v.id, vip: v.vip, staff: v.staff, extraNote: extras[key] || null });
    });

    if (!list.length) {
      if (!state.loadedAt) {
        el.hallSurvivors.innerHTML = '<div class="hall-loading">완주자 명단을 불러오는 중…</div>';
      } else {
        el.hallSurvivors.innerHTML =
          '<div class="hall-empty">' +
            '<div class="hall-empty-icon" aria-hidden="true">🚉</div>' +
            '<p class="hall-empty-title">아직 등재된 완주자가 없어요</p>' +
            '<p class="hall-empty-desc">시즌 1이 부산 종착역에 닿는 순간,<br>그때까지 자리를 지킨 탑승자가 이곳에 등재돼요.</p>' +
          '</div>';
      }
      return;
    }

    list.sort(function (a, b) { return seatSortKey(a.key) - seatSortKey(b.key); });

    el.hallSurvivors.innerHTML = CARS.map(function (car) {
      var rows = list.filter(function (x) { return Number(x.key.split('-')[0]) === car; });
      if (!rows.length) return '';
      return '<section class="hall-group" aria-label="' + car + '호차 완주자 ' + rows.length + '명">' +
        '<div class="hall-group-head">' +
          '<span class="hall-group-name">' + car + '호차</span>' +
          '<span class="hall-group-count">' + rows.length + '명</span>' +
          (car === FAMILY_CAR ? '<span class="hall-group-tag">마주 보는 가족석</span>' : '') +
        '</div>' +
        '<div class="hall-list">' + rows.map(function (r) { return riderCardHTML(r.key, r); }).join('') + '</div>' +
      '</section>';
    }).join('');
  }

  /* ---------------- 전체 렌더 ---------------- */
  function renderAll() {
    renderSummary();
    renderTabs();
    if (state.view === 'seats') renderSeatPanel();
    else renderHall();
  }

  function renderError(err) {
    var desc = location.protocol === 'file:'
      ? '파일을 직접 열면 데이터를 읽을 수 없어요.<br>폴더에서 <b>python3 -m http.server</b> 로 열거나<br>GitHub Pages 주소로 접속해 주세요.'
      : '잠시 뒤 다시 시도해 주세요. 계속 안 되면 잠시 후 새로고침해 주세요.';
    var box = '<div class="error-box">' +
      '<p class="error-title">좌석 데이터를 불러오지 못했어요</p>' +
      '<p class="error-desc">' + desc + '</p>' +
      '<button type="button" class="retry-btn">다시 불러오기</button>' +
      '</div>';
    el.seatBody.innerHTML = box;
    if (el.hallSurvivors) el.hallSurvivors.innerHTML = box;
    $$('.retry-btn').forEach(function (b) {
      b.addEventListener('click', function () { loadData(); });
    });
    if (el.lastUpdated) el.lastUpdated.textContent = '불러오기 실패';
    console.warn('[modurail] seats.json load failed:', err);
  }

  /* ---------------- 티켓 모달 (시즌 1 완주 골드 탑승권) ---------------- */
  function openTicket(opts) {
    var key = opts.key;
    var p = key.split('-');
    var car = p[0], seatNo = p[1];
    var seat = state.seats.get(key);
    var isVip = Boolean(seat && seat.vip);
    var isStaff = Boolean(seat && seat.staff);

    el.ticket.classList.add('is-finale');
    el.ticketKind.textContent = isVip
      ? 'MODURAIL VIP GOLDEN TICKET #' + ((seat.vip && seat.vip.no) || 1)
      : (isStaff ? 'MODURAIL STAFF BOARDING TICKET' : 'MODURAIL SEASON 1 FINALE TICKET');

    el.ticketVipBadge.hidden = !isVip;
    if (el.ticketStaffBadge) {
      el.ticketStaffBadge.hidden = !isStaff;
      if (isStaff) el.ticketStaffBadge.textContent = '🎖️ ' + seat.staff.role;
    }

    el.ticketSeat.textContent = seatNo;
    el.ticketId.textContent = (seat && seat.id) || opts.id || '';

    var rank = isVip
      ? '👑 VIP 골든티켓 · 시즌 1 완주'
      : (isStaff ? '🎖️ 1기 공식 직원 · 시즌 1 완주' : '🏆 시즌 1 완주 탑승자 · 명예의 전당 등재');

    el.ticketDetail.innerHTML =
      row('열차 편성', 'MRT-1 · 제' + car + '호차') +
      row('운행 구간', '서울역 → 부산역') +
      row('배정 일시', (seat && seat.at) ? fmtStamp(seat.at) : '—') +
      row('완주 일자', FINALE_DATE + ' · 부산역 최종 도착') +
      (isStaff ? row('직원 직무', '🎖️ 1기 ' + seat.staff.role, true) : '') +
      row('등급', rank, true);

    var notes = [];
    if (seat && seat.requested) notes.push('희망하신 ' + seat.requested + ' 대신 빈자리로 배정됐어요.');
    if (opts.note) notes.push(opts.note);
    if (!seat || !seat.at) notes.push('배정 시각은 좌석표 기록에 없어 표시하지 못했어요.');
    el.ticketNote.hidden = !notes.length;
    el.ticketNote.textContent = notes.join(' ');

    el.modal.hidden = false;
    document.body.style.overflow = 'hidden';
    state.lastFocused = document.activeElement;
    state.openKey = key;
    el.ticket.focus();
    history.replaceState(null, '', '#seat=' + key);
  }

  function row(label, value, status) {
    return '<div class="dt-row"><dt>' + esc(label) + '</dt><dd' + (status ? ' class="is-status"' : '') + '>' + esc(value) + '</dd></div>';
  }

  function closeTicket() {
    el.modal.hidden = true;
    document.body.style.overflow = '';
    if (state.openKey && location.hash === '#seat=' + state.openKey) {
      history.replaceState(null, '', location.pathname + location.search);
    }
    state.openKey = null;
    if (state.lastFocused && state.lastFocused.focus) state.lastFocused.focus();
  }

  /* ---------------- 타로 우체국 우체부의 마지막 편지 ---------------- */
  function openPostmanLetter() {
    state.lastFocused = document.activeElement;
    el.letterModal.hidden = false;
    document.body.style.overflow = 'hidden';
    el.letter.focus();
    history.replaceState(null, '', '#letter');
  }

  function closePostmanLetter() {
    el.letterModal.hidden = true;
    document.body.style.overflow = '';
    if (location.hash === '#letter') {
      history.replaceState(null, '', location.pathname + location.search);
    }
    if (state.lastFocused && state.lastFocused.focus) state.lastFocused.focus();
  }

  function copyTicketLink() {
    var key = state.openKey;
    if (!key) return;
    var url = location.origin + location.pathname + '#seat=' + key;
    var done = function () { toast('탑승권 링크를 복사했어요'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { legacyCopy(url, done); });
    } else {
      legacyCopy(url, done);
    }
  }
  function legacyCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('복사하지 못했어요'); }
    document.body.removeChild(ta);
  }

  /* ---------------- 좌석 클릭 ---------------- */
  function onSeatClick(btn) {
    var key = btn.getAttribute('data-seat');
    var type = btn.getAttribute('data-type');
    var p = key.split('-');
    var label = p[1];

    if (type === 'taken') {
      openTicket({ key: key, kind: 'finale' });
    } else if (type === 'postman') {
      openPostmanLetter();
    } else if (type === 'hold') {
      toast(p[0] + '호차 ' + label + ' 자리는 팔로우 확인을 기다리는 중이에요');
    } else if (type === 'blocked') {
      toast(p[0] + '호차 ' + label + ' 자리는 배정할 수 없는 자리예요');
    } else {
      toast(p[0] + '호차 ' + label + ' 자리는 비어 있어요 · 시즌 1 운행이 끝나 새 배정은 없어요');
    }
  }

  /* ---------------- 검색 ---------------- */
  function findPassenger(raw) {
    var q = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
    if (!q) return { q: '', found: null };
    var found = null;
    state.seats.forEach(function (v, k) {
      if (!found && String(v.id).replace(/^@+/, '').toLowerCase() === q) found = { key: k, id: v.id };
    });
    if (!found) {
      var partial = null;
      state.seats.forEach(function (v, k) {
        if (!partial && String(v.id).toLowerCase().indexOf(q) !== -1) partial = { key: k, id: v.id };
      });
      if (partial) found = partial;
    }
    return { q: q, found: found };
  }

  function searchId(raw) {
    var res = findPassenger(raw);
    var q = res.q;
    if (!q) { toast('아이디를 입력해 주세요'); return; }
    var found = res.found;
    if (!found) {
      toast('@' + q + ' 님의 탑승권을 찾지 못했어요 · 아이디를 확인해 주세요');
      return;
    }
    var p = found.key.split('-');

    if (state.view === 'hall') {
      // 명예의 전당에서 바로 찾기: 카드를 강조하고 골드 탑승권을 연다
      var card = el.hallSurvivors.querySelector('[data-rider="' + found.key + '"]');
      if (card) {
        $$('.rider.is-found', el.hallSurvivors).forEach(function (c) { c.classList.remove('is-found'); });
        card.classList.add('is-found');
        card.scrollIntoView({ block: 'center', behavior: 'smooth' });
        setTimeout(function () { card.classList.remove('is-found'); }, 5200);
      }
      toast(found.id + ' 님은 ' + p[0] + '호차 ' + p[1] + ' · 명예의 전당에 등재됐어요');
      setTimeout(function () { openTicket({ key: found.key, kind: 'finale' }); }, 520);
      return;
    }

    state.car = Number(p[0]);
    state.mode = 'single';
    state.view = 'seats';
    syncView();
    renderTabs();
    renderSeatPanel();

    var cell = el.seatBody.querySelector('[data-seat="' + found.key + '"]');
    if (cell) {
      cell.classList.add('is-hit');
      cell.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(function () { cell.classList.remove('is-hit'); }, 5200);
    }
    toast(found.id + ' 님은 ' + p[0] + '호차 ' + p[1] + ' 자리에 앉아 계세요');
    setTimeout(function () { openTicket({ key: found.key, kind: 'finale' }); }, 520);
  }

  /* ---------------- 뷰 전환 ---------------- */
  function syncView() {
    // 관리자 모드가 열려 있으면 일반 뷰를 건드리지 않는다 (js/admin.js 가 body.is-admin 을 토글)
    if (document.body.classList.contains('is-admin')) {
      el.viewSeats.hidden = true;
      el.viewHall.hidden = true;
      return;
    }
    var hall = state.view === 'hall';
    el.viewSeats.hidden = hall;
    el.viewHall.hidden = !hall;
    if (el.tabHall) el.tabHall.setAttribute('aria-pressed', hall ? 'true' : 'false');
    if (el.tabSeats) el.tabSeats.setAttribute('aria-pressed', hall ? 'false' : 'true');
  }

  function setView(next) {
    state.view = next === 'seats' ? 'seats' : 'hall';
    syncView();
    if (state.view === 'hall') {
      renderHall();
      if (!state.hall) fetchHall();
    } else {
      renderSeatPanel();
    }
    window.scrollTo(0, 0);
  }

  /* ---------------- 이벤트 ---------------- */
  function bind() {
    if (el.tabHall) el.tabHall.addEventListener('click', function () { if (state.view !== 'hall') setView('hall'); });
    if (el.tabSeats) el.tabSeats.addEventListener('click', function () { if (state.view !== 'seats') setView('seats'); });

    el.tabRow.addEventListener('click', function (e) {
      var btn = e.target.closest('.tab');
      if (!btn) return;
      state.car = Number(btn.getAttribute('data-car'));
      state.mode = 'single';
      el.overviewBtn.setAttribute('aria-pressed', 'false');
      el.ovLabel.textContent = '전체 5호차 한눈에 보기';
      renderTabs();
      renderSeatPanel();
    });

    el.overviewBtn.addEventListener('click', function () {
      state.mode = state.mode === 'overview' ? 'single' : 'overview';
      var on = state.mode === 'overview';
      el.overviewBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      el.ovLabel.textContent = on ? '호차별로 자세히 보기' : '전체 5호차 한눈에 보기';
      if (!on) {
        // 전체 보기에서 빠져나오면, 마지막으로 누른 호차 탭을 다시 선택 상태로
        $$('.tab', el.tabRow).forEach(function (t) {
          t.setAttribute('aria-selected', Number(t.getAttribute('data-car')) === state.car ? 'true' : 'false');
        });
      } else {
        $$('.tab', el.tabRow).forEach(function (t) { t.setAttribute('aria-selected', 'false'); });
      }
      renderSeatPanel();
    });

    el.seatBody.addEventListener('click', function (e) {
      var ovHead = e.target.closest('[data-ov-car]');
      if (ovHead) {
        state.car = Number(ovHead.getAttribute('data-ov-car'));
        state.mode = 'single';
        el.overviewBtn.setAttribute('aria-pressed', 'false');
        el.ovLabel.textContent = '전체 5호차 한눈에 보기';
        renderTabs();
        renderSeatPanel();
        el.seatPanel.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      var btn = e.target.closest('[data-seat]');
      if (btn) onSeatClick(btn);
    });

    el.searchForm.addEventListener('submit', function (e) {
      e.preventDefault();
      searchId(el.searchInput.value);
      el.searchInput.blur();
    });

    el.hallSurvivors.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-rider]');
      if (!btn) return;
      openTicket({ key: btn.getAttribute('data-rider'), kind: 'finale' });
    });

    el.modal.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) closeTicket();
    });
    el.ticketCopy.addEventListener('click', copyTicketLink);

    if (el.letterModal) {
      el.letterModal.addEventListener('click', function (e) {
        if (e.target.closest('[data-letter-close]')) closePostmanLetter();
      });
    }

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (el.letterModal && !el.letterModal.hidden) { closePostmanLetter(); return; }
      if (!el.modal.hidden) closeTicket();
    });

    window.addEventListener('hashchange', handleHash);
  }

  function handleHash() {
    var m = String(location.hash || '').match(/^#seat=(\d+-\d+[A-Da-d])$/i);
    if (m) {
      var key = m[1].toUpperCase();
      if (key === POSTMAN_KEY) {
        state.car = 4;
        state.mode = 'single';
        state.view = 'seats';
        syncView();
        renderTabs();
        renderSeatPanel();
        openPostmanLetter();
        return;
      }
      if (state.seats.has(key)) {
        var p = key.split('-');
        state.car = Number(p[0]);
        state.mode = 'single';
        state.view = 'seats';
        syncView();
        renderTabs();
        renderSeatPanel();
        openTicket({ key: key, kind: 'finale' });
      }
      return;
    }
    if (location.hash === '#letter') {
      state.car = 4;
      state.mode = 'single';
      state.view = 'seats';
      syncView();
      renderTabs();
      renderSeatPanel();
      openPostmanLetter();
    }
  }

  /* ---------------- 시작 ---------------- */
  function init() {
    bind();
    renderTabs();
    syncView();
    loadData().then(function (ok) {
      if (ok) handleHash();
      setInterval(function () { if (!document.hidden) loadData(true); }, REFRESH_MS);
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) loadData(true);
    });
  }

  // 관리자 모드(js/admin.js)가 공홈 화면을 다시 읽을 수 있게 작은 훅만 노출한다.
  window.MODURAIL = {
    reload: function () { return loadData(true); },
    applyLocal: function (json) { buildState(json); renderAll(); },
    showSeats: function () { state.view = 'seats'; syncView(); renderSeatPanel(); }
  };

  init();
})();
