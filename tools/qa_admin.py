"""모두레일 관리자 모드 전 과정 QA (모바일 390x844 · 데스크탑 1440x900)

  python3 tools/qa_admin.py

- 사이트는 http://localhost/ 로 라우팅해서 서빙(보안 컨텍스트 → crypto.subtle, clipboard 사용 가능)
- api.github.com 은 목(mock)으로 가로채서 실제 저장소는 건드리지 않는다.
  PUT 본문을 디코드해 브랜치별 seats.json 상태를 유지하므로, 연속 배정/좌석변경까지 검증된다.
- 결과 JSON + 스크린샷(qa_admin_shots/) 출력
"""
import os, re, json, base64, hashlib, mimetypes, sys
from playwright.sync_api import sync_playwright

SITE = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SHOTS = os.path.abspath(os.path.join(SITE, '..', 'modurail-admin-qa'))
BASE = 'http://localhost/'
REPO = '555555788888/modurail'
# 관리자 비밀번호는 저장소에 남기지 않는다 (공개 저장소) — 실행할 때 환경변수로 넘긴다
#   MODURAIL_ADMIN_PW=... python3 tools/qa_admin.py
PASSWD = os.environ.get('MODURAIL_ADMIN_PW', '')
if not PASSWD:
    sys.exit('MODURAIL_ADMIN_PW 환경변수에 관리자 비밀번호를 넣고 실행해 주세요.')
os.makedirs(SHOTS, exist_ok=True)

checks = []


def check(name, ok, detail=''):
    checks.append({'name': name, 'ok': bool(ok), 'detail': detail})
    print(('PASS ' if ok else 'FAIL ') + name + (' | ' + str(detail) if detail else ''), flush=True)


class MockGH:
    """브랜치별 seats.json 상태를 들고 있는 최소 GitHub Contents API."""

    def __init__(self, seed_path):
        raw = open(seed_path, encoding='utf-8').read()
        self.branches = {}
        for b in ('gh-pages', 'main'):
            self.branches[b] = {'content': raw, 'sha': hashlib.sha1((b + raw[:80]).encode()).hexdigest()}
        self.puts = []
        self.repo_eta = False

    def sha_for(self, branch, content):
        return hashlib.sha1((branch + content).encode()).hexdigest()[:40]

    def handle(self, route, request):
        url = request.url
        path = url.split('api.github.com')[1].split('?')[0]
        qs = dict(p.split('=') for p in url.split('?')[1].split('&')) if '?' in url else {}

        def send(status, payload):
            route.fulfill(status=status, body=json.dumps(payload),
                          headers={'content-type': 'application/json',
                                   'access-control-allow-origin': '*',
                                   'access-control-expose-headers': '*'})

        if request.method == 'OPTIONS':
            return route.fulfill(status=204, headers={
                'access-control-allow-origin': '*',
                'access-control-allow-methods': 'GET,PUT,POST,OPTIONS',
                'access-control-allow-headers': 'authorization,content-type,accept,x-github-api-version',
                'access-control-max-age': '600'})

        if path == '/repos/' + REPO:
            return send(200, {'full_name': REPO, 'default_branch': 'main',
                              'permissions': {'admin': True, 'maintain': True, 'push': True,
                                              'triage': True, 'pull': True}})

        if path == '/repos/' + REPO + '/contents/data/seats.json':
            if request.method == 'PUT':
                # 실제 GitHub 과 같이 PUT 은 본문의 branch 로 대상을 정한다
                body_pre = json.loads(request.post_data or '{}')
                branch = body_pre.get('branch') or 'main'
            else:
                branch = qs.get('ref', 'gh-pages')
            st = self.branches.get(branch)
            if not st:
                return send(404, {'message': 'Not Found'})
            if request.method == 'GET':
                return send(200, {'type': 'file', 'encoding': 'base64', 'name': 'seats.json',
                                  'path': 'data/seats.json',
                                  'content': base64.b64encode(st['content'].encode('utf-8')).decode('ascii'),
                                  'sha': st['sha'], 'size': len(st['content'])})
            if request.method == 'PUT':
                body = json.loads(request.post_data or '{}')
                if body.get('sha') != st['sha']:
                    return send(409, {'message': 'sha does not match'})
                content = base64.b64decode(body['content']).decode('utf-8')
                new_sha = self.sha_for(branch, content)
                self.branches[branch] = {'content': content, 'sha': new_sha}
                self.puts.append({'branch': branch, 'message': body.get('message'),
                                  'sha': new_sha, 'content': content})
                return send(200, {'content': {'sha': new_sha}, 'commit': {'sha': new_sha}})

        return send(404, {'message': 'mock: unhandled ' + path})

    # helpers
    def seats(self, branch='gh-pages'):
        return json.loads(self.branches[branch]['content']).get('seats', {})


def serve_site(route, mock=None):
    url = route.request.url
    if mock is not None and url.startswith('https://api.github.com/'):
        return mock.handle(route, route.request)
    if url.startswith(BASE):
        rel = url[len(BASE):].split('?')[0]
        if rel in ('', '/'):
            rel = 'index.html'
        p = os.path.join(SITE, rel)
        if not os.path.isfile(p):
            return route.fulfill(status=404, body='not found')
        ctype = mimetypes.guess_type(p)[0] or 'application/octet-stream'
        with open(p, 'rb') as f:
            return route.fulfill(status=200, body=f.read(),
                                 headers={'content-type': ctype, 'cache-control': 'no-store'})
    return route.continue_()


def seat_label(key):
    """'2호차-5C' -> '2호차 5C번'"""
    m = re.match(r'^(\d+)호차-(\d+)([A-D])$', key)
    return '%s호차 %s%s번' % (m.group(1), m.group(2), m.group(3))


def run(pw, label, viewport, is_mobile, out):
    mock = MockGH(os.path.join(SITE, 'data', 'seats.json'))
    browser = pw.chromium.launch(args=['--force-color-profile=srgb'])
    ctx = browser.new_context(viewport=viewport, device_scale_factor=2, locale='ko-KR',
                              timezone_id='Asia/Seoul', is_mobile=is_mobile,
                              has_touch=is_mobile)
    # Playwright 는 나중에 등록한 route 가 우선이므로, 하나의 핸들러에서 API 를 먼저 가른다.
    ctx.route('**/*', lambda route: serve_site(route, mock))
    try:
        ctx.grant_permissions(['clipboard-read', 'clipboard-write'])
    except Exception:
        pass

    page = ctx.new_page()
    errors = []
    page.on('console', lambda m: errors.append(m.type + ': ' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))

    res = {'label': label, 'viewport': viewport, 'steps': [], 'shots': []}

    def shot(name):
        p = os.path.join(SHOTS, '%s_%s.png' % (label, name))
        page.screenshot(path=p, full_page=False)
        res['shots'].append(os.path.basename(p))

    def text(sel):
        return page.eval_on_selector(sel, 'el => el.textContent.trim()') if page.query_selector(sel) else None

    page.goto(BASE, wait_until='networkidle')
    page.wait_for_function("() => { const e = document.querySelector('#statAssigned'); return e && e.textContent !== '—'; }", timeout=20000)
    page.evaluate('() => document.fonts.ready')
    page.wait_for_timeout(400)

    # 0) 푸터 관리자 버튼
    page.evaluate("() => document.querySelector('#adminBtn').scrollIntoView({block:'center'})")
    page.wait_for_timeout(350)
    btn = page.query_selector('#adminBtn')
    box = btn.bounding_box() if btn else None
    check('%s · 푸터에 관리자 전용 버튼 노출' % label, bool(btn),
          (text('#adminBtn') or '') + (' box=%s' % {k: round(v) for k, v in box.items()} if box else ''))
    shot('01_footer')

    # 1) 비밀번호 모달 — 틀린 비밀번호
    page.click('#adminBtn')
    page.wait_for_selector('#adminLogin:not([hidden])', timeout=5000)
    page.fill('#admPw', 'wrong-password')
    page.click('#admLoginForm button[type=submit]')
    page.wait_for_timeout(500)
    err_visible = page.eval_on_selector('#admLoginErr', 'el => !el.hidden && el.textContent.trim()')
    check('%s · 틀린 비밀번호 거부' % label, bool(err_visible), err_visible)
    shot('02_login_error')

    # 2) 올바른 비밀번호
    page.fill('#admPw', PASSWD)
    page.click('#admLoginForm button[type=submit]')
    page.wait_for_selector('#viewAdmin:not([hidden])', timeout=6000)
    page.wait_for_function("() => document.querySelectorAll('#admMap .seat').length > 0", timeout=10000)
    res['stats'] = text('#admStats')
    res['car_tabs'] = page.eval_on_selector_all('#admCarTabs .tab', 'els => els.map(e => e.textContent.trim())')
    check('%s · 관리자 모드 진입 + 좌석표 렌더' % label, True, res['stats'].replace('\n', ' '))
    check('%s · 5개 호차 탭/60석 그리드' % label,
          len(res['car_tabs']) == 5 and page.eval_on_selector_all('#admMap .seat', 'e => e.length') == 60,
          '%s cells' % page.eval_on_selector_all('#admMap .seat', 'e => e.length'))
    page.evaluate("() => document.querySelector('#viewAdmin').scrollIntoView({block:'start'})")
    page.wait_for_timeout(300)
    shot('03_admin_map')

    # 3) PAT 저장 + 연결 테스트
    page.fill('#admPat', 'github_pat_' + 'MOCKtoken0123456789abcdef')
    page.click('#admPatSave')
    page.wait_for_function("() => document.querySelector('#admConnText').textContent.indexOf('연결됨') >= 0", timeout=8000)
    conn = text('#admConnText')
    check('%s · PAT 저장 → 연결 테스트 성공' % label, '연결됨' in (conn or ''), conn)
    res['conn'] = conn
    stored = page.evaluate("() => localStorage.getItem('modurail_admin_pat') ? 'yes' : 'no'")
    check('%s · PAT 가 localStorage 에 저장됨' % label, stored == 'yes', stored)
    shot('04_pat_connected')

    def admin_shot(name):
        page.evaluate("() => document.querySelector('#viewAdmin').scrollIntoView({block:'start'})")
        page.wait_for_timeout(250)
        shot(name)

    def pick_open_seat(car=2):
        page.click('#admCarTabs .tab[data-adm-car="%d"]' % car)
        page.wait_for_timeout(180)
        key = page.evaluate("""() => {
          const b = document.querySelector('#admMap .seat[data-type="open"]');
          return b ? b.getAttribute('data-adm-seat') : null; }""")
        page.evaluate("""(k) => { const b = document.querySelector('#admMap .seat[data-adm-seat="' + k + '"]');
                                  b.scrollIntoView({block:'center'}); b.click(); }""", key)
        page.wait_for_timeout(260)
        return key

    def confirm_and_read(expected_handle):
        page.click('#admConfirm')
        page.wait_for_selector('#admResult.is-ok, #admResult.is-err, #admResult.is-warn', timeout=15000)
        page.wait_for_timeout(250)
        kind = page.get_attribute('#admResult', 'class')
        result_txt = text('#admResult')
        comment = text('#admCommentText')
        tabs = page.eval_on_selector_all('#admCommentTabs .adm-ctab',
                                         'els => els.map(e => e.textContent.trim() + (e.disabled ? "(disabled)" : "") + (e.getAttribute("aria-selected")==="true"?"*":""))')
        return {'kind': kind, 'result': result_txt, 'comment': comment, 'tabs': tabs,
                'puts': len(mock.puts)}

    # ---------------- 케이스 1: 신규 ----------------
    page.fill('#admHandle', '@qa_newbie01')
    page.wait_for_timeout(500)
    msg1 = text('#admHandleMsg')
    check('%s · 케이스1 신규 아이디 안내' % label, '신규' in (msg1 or ''), msg1)

    seat1 = pick_open_seat(2)
    lab1 = seat_label(seat1)
    pick1 = text('#admPick')
    check('%s · 케이스1 좌석 선택(%s)' % (label, lab1), lab1 in (pick1 or '') and '좌석 신청 완료' in (pick1 or ''), pick1)
    admin_shot('05_case1_selected')

    r1 = confirm_and_read('qa_newbie01')
    exp1 = '%s 좌석 신청 완료!🚂\n팔로우를 유지해야 좌석이 유지돼요.' % lab1
    check('%s · 케이스1 댓글 문구 정확 일치' % label, r1['comment'] == exp1,
          repr(r1['comment']))
    check('%s · 케이스1 공홈 반영 성공(gh-pages+main)' % label, 'is-ok' in (r1['kind'] or '') and r1['puts'] == 2,
          r1['kind'] + ' / puts=%d' % r1['puts'])
    check('%s · 케이스1 seats.json 에 기록' % label,
          mock.seats().get(seat1, '').lower() == '@qa_newbie01',
          str(mock.seats().get(seat1)))
    res['case1'] = {'seat': seat1, 'comment': r1['comment'], 'tabs': r1['tabs'], 'result': r1['result']}
    shot('06_case1_done')

    # 4개 유형 탭 문구 확인 (케이스1 기준)
    tab_texts = {}
    for t in ('new', 'soldout', 'change', 'format'):
        b = page.query_selector('#admCommentTabs .adm-ctab[data-adm-type="%s"]' % t)
        if b and b.is_enabled():
            b.click()
            page.wait_for_timeout(120)
            tab_texts[t] = text('#admCommentText')
    check('%s · 케이스1은 매진좌석 탭 비활성' % label, 'soldout' not in tab_texts, str(list(tab_texts)))
    check('%s · 케이스1 문구 탭 전환(좌석변경/형식오류)' % label,
          tab_texts.get('change') == '좌석 변경 반영되어 %s으로 이동되었어요! 🚂 팔로우를 유지해야 좌석이 유지돼요.' % lab1
          and tab_texts.get('format') == '좌석 형식이 정확하지 않아 빈자리인 %s으로 랜덤 배정해 드렸어요! 🚂\n팔로우를 유지해야 좌석이 유지돼요.' % lab1,
          json.dumps(tab_texts, ensure_ascii=False))
    res['case1_tabs'] = tab_texts

    # 복사 버튼
    page.click('#admCommentTabs .adm-ctab[data-adm-type="new"]')
    page.wait_for_timeout(120)
    page.click('#admCommentCopy')
    page.wait_for_timeout(400)
    copy_txt = text('#admCommentCopy')
    clip = ''
    try:
        clip = page.evaluate('() => navigator.clipboard.readText()')
    except Exception as e:
        clip = 'read-fail: ' + str(e)[:60]
    check('%s · 원클릭 복사 버튼' % label, '복사됨' in (copy_txt or ''), '%s / clipboard=%r' % (copy_txt, clip))
    res['copy'] = {'button': copy_txt, 'clipboard': clip}

    # ---------------- 케이스 2: 매진좌석 ----------------
    page.fill('#admHandle', '@qa_sold02')
    page.wait_for_timeout(450)
    page.click('#admCarTabs .tab[data-adm-car="1"]')
    page.wait_for_timeout(180)
    taken = page.evaluate("""() => { const b = document.querySelector('#admMap .seat[data-type="taken"]');
                                    return b ? b.getAttribute('data-adm-seat') : null; }""")
    page.evaluate("""(k) => { const b = document.querySelector('#admMap .seat[data-adm-seat="' + k + '"]');
                              b.scrollIntoView({block:'center'}); b.click(); }""", taken)
    page.wait_for_timeout(300)
    req_lab = seat_label(taken)
    new_key = page.evaluate("() => document.querySelector('#admPick .adm-pick-line b').textContent.trim()")
    pick2 = text('#admPick')
    check('%s · 케이스2 매진 좌석 클릭 → 임의 배정' % label,
          '매진좌석' in (pick2 or '') and seat_label(taken) in (pick2 or '') and new_key != seat_label(taken),
          pick2.replace('\n', ' | '))
    check('%s · 케이스2 매진 좌석은 그대로 유지' % label, mock.seats().get(taken) == json.load(open(os.path.join(SITE, 'data', 'seats.json')))['seats'].get(taken),
          '%s=%s' % (taken, mock.seats().get(taken)))
    admin_shot('07_case2_soldout')
    r2 = confirm_and_read('qa_sold02')
    exp2 = '%s은 이미 매진돼서, 빈자리인 %s으로 임의 배정해 드렸어요! 🚂\n팔로우를 유지해야 좌석이 유지돼요.' % (req_lab, new_key)
    check('%s · 케이스2 댓글 문구 정확 일치' % label, r2['comment'] == exp2, repr(r2['comment']))
    res['case2'] = {'requested': req_lab, 'assigned': new_key, 'comment': r2['comment']}
    shot('08_case2_done')

    # 4호차 4D 배정 불가 확인 (확정하지 않음)
    page.fill('#admHandle', '@qa_block04')
    page.wait_for_timeout(400)
    page.click('#admCarTabs .tab[data-adm-car="4"]')
    page.wait_for_timeout(200)
    has_4d = page.query_selector('#admMap .seat[data-adm-seat="4호차-4D"]')
    page.evaluate("""() => { const b = document.querySelector('#admMap .seat[data-adm-seat="4호차-4D"]');
                              b.scrollIntoView({block:'center'}); b.click(); }""")
    page.wait_for_timeout(300)
    pick4d = text('#admPick')
    check('%s · 4호차 4D 선택 → 배정 불가/랜덤 전환' % label,
          bool(has_4d) and '매진좌석' in (pick4d or '') and '4호차 4D번' in (pick4d or ''),
          pick4d.replace('\n', ' | '))
    admin_shot('09_case_4d')

    # ---------------- 케이스 3: 좌석변경 ----------------
    page.fill('#admHandle', '@qa_newbie01')
    page.wait_for_timeout(500)
    msg3 = text('#admHandleMsg')
    check('%s · 케이스3 기존 좌석 안내 + 유형 자동 전환' % label,
          ('현재 %s 배정 중' % lab1) in (msg3 or '') and '좌석변경' in (msg3 or ''), msg3)
    seat3 = pick_open_seat(3)
    lab3 = seat_label(seat3)
    pick3 = text('#admPick')
    check('%s · 케이스3 좌석변경 선택' % label, '좌석변경' in (pick3 or ''), pick3.replace('\n', ' | '))
    r3 = confirm_and_read('qa_newbie01')
    exp3 = '좌석 변경 반영되어 %s으로 이동되었어요! 🚂 팔로우를 유지해야 좌석이 유지돼요.' % lab3
    check('%s · 케이스3 댓글 문구 정확 일치' % label, r3['comment'] == exp3, repr(r3['comment']))
    s = mock.seats()
    check('%s · 케이스3 기존 좌석 자동 취소' % label, seat1 not in s and s.get(seat3, '').lower() == '@qa_newbie01',
          'old=%s new=%s' % (s.get(seat1), s.get(seat3)))
    res['case3'] = {'from': lab1, 'to': lab3, 'comment': r3['comment']}
    shot('10_case3_done')

    # ---------------- 케이스 4: 형식오류 ----------------
    page.fill('#admHandle', '@qa_format03')
    page.wait_for_timeout(420)
    page.click('#admRandomBtn')
    page.wait_for_timeout(300)
    lab4 = page.evaluate("() => document.querySelector('#admPick .adm-pick-line b').textContent.trim()")
    pick4 = text('#admPick')
    check('%s · 케이스4 형식오류 → 빈자리 랜덤' % label, '형식오류' in (pick4 or ''), pick4.replace('\n', ' | '))
    r4 = confirm_and_read('qa_format03')
    exp4 = '좌석 형식이 정확하지 않아 빈자리인 %s으로 랜덤 배정해 드렸어요! 🚂\n팔로우를 유지해야 좌석이 유지돼요.' % lab4
    check('%s · 케이스4 댓글 문구 정확 일치' % label, r4['comment'] == exp4, repr(r4['comment']))
    res['case4'] = {'assigned': lab4, 'comment': r4['comment']}
    admin_shot('11_case4_done')

    # 직접 입력 (유효 좌석)
    page.fill('#admHandle', '@qa_direct05')
    page.wait_for_timeout(400)
    page.select_option('#admCarSel', '5')
    page.fill('#admSeatInput', '12D')
    page.click('#admDirectApply')
    page.wait_for_timeout(300)
    direct = page.evaluate("() => { const b = document.querySelector('#admMap .seat.is-selected'); return b ? b.getAttribute('data-adm-seat') : null; }")
    check('%s · 직접 입력(5호차 12D) 선택' % label, direct == '5호차-12D', str(direct))
    # 잘못된 형식 입력 → 형식오류
    page.fill('#admSeatInput', '99Z')
    page.click('#admDirectApply')
    page.wait_for_timeout(300)
    bad = text('#admPick')
    check('%s · 잘못된 직접 입력 → 형식오류 랜덤' % label, '형식오류' in (bad or ''), bad.replace('\n', ' | '))

    # ---------------- 공홈(공개 뷰)에도 즉시 반영됐는지 ----------------
    site_seats = page.evaluate("""() => {
      const m = window.MODURAIL;
      return true; }""")
    page.click('#adminClose')
    page.wait_for_timeout(700)
    page.fill('#searchInput', '@qa_newbie01')
    page.evaluate("() => document.querySelector('#searchForm').dispatchEvent(new Event('submit', {cancelable:true}))")
    page.wait_for_timeout(900)
    ticket = page.query_selector('#modal:not([hidden]) #ticketSeat')
    ticket_seat = text('#ticketSeat')
    ticket_id = text('#ticketId')
    check('%s · 공개 화면에 즉시 반영(검색으로 확인)' % label,
          bool(ticket) and ticket_seat == lab3.split(' ')[1].replace('번', '') and 'qa_newbie01' in (ticket_id or ''),
          'ticket=%s id=%s' % (ticket_seat, ticket_id))
    shot('12_public_search')

    # 관리자 모드 잠금 해제 확인 (닫은 뒤 다시 열면 비밀번호 재요구)
    page.keyboard.press('Escape')
    page.wait_for_timeout(300)
    page.evaluate("() => document.querySelector('#adminBtn').scrollIntoView({block:'center'})")
    page.click('#adminBtn')
    page.wait_for_timeout(500)
    relock = page.eval_on_selector('#adminLogin', 'el => !el.hidden')
    check('%s · 닫은 뒤에는 비밀번호를 다시 요구' % label, bool(relock))

    res['api_puts'] = [{'branch': p['branch'], 'message': p['message']} for p in mock.puts]
    res['final_seats_gh_pages'] = mock.seats('gh-pages')
    res['main_equals_gh_pages'] = mock.branches['main']['content'] == mock.branches['gh-pages']['content']
    check('%s · gh-pages / main 동일 내용' % label, res['main_equals_gh_pages'])

    res['errors'] = errors[:10]
    check('%s · 콘솔/페이지 오류 없음' % label, len(errors) == 0, str(errors[:4]))
    browser.close()
    return res




def run_no_pat(pw, out):
    """PAT 없이 확정 → 안내 → PAT 저장 → '공홈에 다시 반영' 경로 확인"""
    label = 'nopat'
    mock = MockGH(os.path.join(SITE, 'data', 'seats.json'))
    browser = pw.chromium.launch(args=['--force-color-profile=srgb'])
    ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                              locale='ko-KR', timezone_id='Asia/Seoul', is_mobile=True, has_touch=True)
    ctx.route('**/*', lambda route: serve_site(route, mock))
    page = ctx.new_page()
    errs = []
    page.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))

    page.goto(BASE, wait_until='networkidle')
    page.wait_for_function("() => { const e = document.querySelector('#statAssigned'); return e && e.textContent !== '—'; }", timeout=20000)
    page.click('#adminBtn')
    page.wait_for_selector('#adminLogin:not([hidden])')
    page.fill('#admPw', PASSWD)
    page.click('#admLoginForm button[type=submit]')
    page.wait_for_selector('#viewAdmin:not([hidden])')
    page.wait_for_function("() => document.querySelectorAll('#admMap .seat').length > 0")

    page.fill('#admHandle', '@qa_retry01')
    page.wait_for_timeout(450)
    page.click('#admCarTabs .tab[data-adm-car="2"]')
    page.wait_for_timeout(150)
    key = page.evaluate("() => document.querySelector('#admMap .seat[data-type=\"open\"]').getAttribute('data-adm-seat')")
    page.evaluate("(k) => { const b = document.querySelector('#admMap .seat[data-adm-seat=\"' + k + '\"]'); b.scrollIntoView({block:'center'}); b.click(); }", key)
    page.wait_for_timeout(250)
    page.click('#admConfirm')
    page.wait_for_timeout(900)
    res = page.inner_text('#admResult')
    retry = page.query_selector('#admRetry')
    check('%s · PAT 없이 확정 → 공홈 미반영 안내' % label,
          'PAT' in res and retry is not None and len(mock.puts) == 0, res.replace(chr(10), ' | '))
    seats_local = page.evaluate("() => document.querySelectorAll('#admMap .seat[data-type=\"taken\"]').length")

    page.fill('#admPat', 'github_pat_' + 'MOCKtoken0123456789abcdef')
    page.click('#admPatSave')
    page.wait_for_function("() => document.querySelector('#admConnText').textContent.indexOf('연결됨') >= 0", timeout=8000)
    page.click('#admRetry')
    page.wait_for_selector('#admResult.is-ok', timeout=15000)
    page.wait_for_timeout(300)
    pushed = mock.seats()
    check('%s · PAT 저장 후 [다시 반영] → gh-pages·main 커밋' % label,
          len(mock.puts) == 2 and pushed.get(key, '').lower() == '@qa_retry01',
          'puts=%d seat=%s' % (len(mock.puts), pushed.get(key)))
    cmts = [c for c in json.loads(mock.branches['gh-pages']['content'])['processed_comments']
            if str(c.get('author', '')).lower() == '@qa_retry01']
    check('%s · 재시도 후 기록 중복 없음' % label, len(cmts) == 1, 'entries=%d' % len(cmts))
    page.evaluate("() => document.querySelector('#viewAdmin').scrollIntoView({block:'start'})")
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(SHOTS, 'nopat_retry_done.png'))

    # PAT 삭제
    page.click('#admPatClear')
    page.wait_for_timeout(400)
    conn = page.inner_text('#admConnText')
    ls = page.evaluate("() => localStorage.getItem('modurail_admin_pat')")
    check('%s · PAT 삭제 → 저장소 비움' % label, conn.startswith('PAT를 저장하면') and ls is None, '%s / ls=%s' % (conn, ls))

    res = {'label': label, 'errors': errs[:6]}
    check('%s · 콘솔/페이지 오류 없음' % label, len(errs) == 0, str(errs[:3]))
    browser.close()
    return res


def main():
    out = {'checks': checks, 'runs': []}
    with sync_playwright() as pw:
        out['runs'].append(run(pw, 'mobile', {'width': 390, 'height': 844}, True, out))
        out['runs'].append(run(pw, 'desktop', {'width': 1440, 'height': 900}, False, out))
        out['runs'].append(run_no_pat(pw, out))
    bad = [c for c in checks if not c['ok']]
    out['summary'] = {'total': len(checks), 'failed': len(bad)}
    print('\n=== %d checks, %d failed ===' % (len(checks), len(bad)))
    with open(os.path.join(SHOTS, 'result.json'), 'w', encoding='utf-8') as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print('shots + result.json ->', SHOTS)
    sys.exit(1 if bad else 0)


main()
