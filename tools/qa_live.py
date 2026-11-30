"""라이브(Pages) 사이트에서 관리자 모드가 실제로 열리는지 확인.
— 실제 저장소에는 아무것도 쓰지 않는다 (PAT 를 넣지 않고 'PAT 없음' 경로만 확인)
  python3 tools/qa_live.py
"""
import os, json, sys
from playwright.sync_api import sync_playwright

LIVE = 'https://555555788888.github.io/modurail/'
# 관리자 비밀번호는 저장소에 남기지 않는다 (공개 저장소) — 실행할 때 환경변수로 넘긴다
PW = os.environ.get('MODURAIL_ADMIN_PW', '')
if not PW:
    sys.exit('MODURAIL_ADMIN_PW 환경변수에 관리자 비밀번호를 넣고 실행해 주세요.')
SHOTS = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'modurail-admin-qa'))
os.makedirs(SHOTS, exist_ok=True)
out = {}

with sync_playwright() as p:
    b = p.chromium.launch(args=['--force-color-profile=srgb'])
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        locale='ko-KR', timezone_id='Asia/Seoul', is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errs = []
    page.on('console', lambda m: errs.append(m.type + ': ' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    page.goto(LIVE, wait_until='networkidle')
    page.wait_for_function("() => { const e = document.querySelector('#statAssigned'); return e && e.textContent !== '—'; }", timeout=30000)
    page.evaluate('() => document.fonts.ready')
    page.wait_for_timeout(600)

    out['assigned'] = page.inner_text('#statAssigned')
    out['total'] = page.inner_text('#statTotal')
    out['admin_btn'] = page.inner_text('#adminBtn')

    page.evaluate("() => document.querySelector('#adminBtn').scrollIntoView({block:'center'})")
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(SHOTS, 'live_01_footer.png'))

    page.click('#adminBtn')
    page.wait_for_selector('#adminLogin:not([hidden])', timeout=8000)
    page.fill('#admPw', PW)
    page.click('#admLoginForm button[type=submit]')
    page.wait_for_selector('#viewAdmin:not([hidden])', timeout=10000)
    page.wait_for_function("() => document.querySelectorAll('#admMap .seat').length > 0", timeout=15000)
    out['admin_stats'] = page.inner_text('#admStats').replace('\n', ' ')
    out['cells'] = page.eval_on_selector_all('#admMap .seat', 'e => e.length')
    out['conn'] = page.inner_text('#admConnText')
    page.screenshot(path=os.path.join(SHOTS, 'live_02_admin.png'))

    # PAT 없이 확정 → 로컬 반영 + '공홈 반영 안 됨' 안내가 떠야 한다 (실제 쓰기 없음)
    page.fill('#admHandle', '@qa_live_check')
    page.wait_for_timeout(500)
    page.evaluate("() => document.querySelector('#admMap .seat[data-type=\"open\"]').click()")
    page.wait_for_timeout(300)
    seat = page.evaluate("() => document.querySelector('#admPick .adm-pick-line b').textContent.trim()")
    page.click('#admConfirm')
    page.wait_for_timeout(1200)
    out['no_pat_result'] = page.inner_text('#admResult').replace('\n', ' | ')
    out['comment'] = page.inner_text('#admCommentText')
    out['seat'] = seat
    page.screenshot(path=os.path.join(SHOTS, 'live_03_no_pat.png'))

    out['errors'] = errs[:8]
    b.close()

print(json.dumps(out, ensure_ascii=False, indent=1))
