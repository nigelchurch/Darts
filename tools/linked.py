"""Two phones linked.  python tools/linked.py          (database faked here, live relay real)
                        python tools/linked.py --live   (real database too: needs supabase/darts.sql run)"""
import functools, http.server, json, sys, threading, time
from playwright.sync_api import sync_playwright
from browser import Quiet, ROOT, SHOTS

live = "--live" in sys.argv
rows, failed, problems = {}, [], []


def expect(ok, what):
    print(("PASS " if ok else "FAIL ") + what)
    if not ok:
        failed.append(what)


def database(route):  # the same rules as supabase/darts.sql
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*"}
    if route.request.method == "OPTIONS":
        return route.fulfill(status=204, headers=cors)
    body = route.request.post_data_json
    row = rows.get(body["p_code"])
    if route.request.url.endswith("darts_get"):
        answer = row
    elif row is None or (row["rev"] <= body["p_base"] and body["p_rev"] > row["rev"]):
        rows[body["p_code"]] = {"rev": body["p_rev"], "state": body["p_state"]}
        answer = {"ok": True}
    else:
        answer = {"ok": False, **row}
    route.fulfill(status=200, headers=cors, content_type="application/json", body=json.dumps(answer))


with sync_playwright() as pw:
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(channel="msedge")

    def phone():
        ctx = browser.new_context(viewport={"width": 841, "height": 673}, service_workers="block")
        if not live:
            ctx.route("**/rest/v1/rpc/**", database)
        page = ctx.new_page()
        page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
        page.on("pageerror", lambda e: problems.append(str(e)))
        page.add_init_script("window.said = []; speechSynthesis.speak = u => said.push(u.text);")
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        page.evaluate("Math.random = () => 0.999999")
        return ctx, page

    def until(page, js, what, seconds=10):
        try:
            page.wait_for_function(js, timeout=seconds * 1000)
            expect(True, what)
        except Exception:
            expect(False, what)

    on = lambda who, n: f"document.querySelector('#name').textContent === '{who}' && document.querySelector('#number').textContent === '{n}'"
    dot = "document.querySelector('#dot').className === 'on'"
    (ctx_a, a), (ctx_b, b) = phone(), phone()
    a.click("#burger")
    a.click("#newcode")
    until(a, dot, "first phone gets a code and connects")
    code = a.inner_text("#code")
    a.screenshot(path=str(SHOTS / "linking.png"))
    b.click("#burger")
    b.fill("#entry", code.lower())
    b.click("#join")
    until(b, dot, "second phone joins")
    a.select_option("#owner", "Nigel")
    b.select_option("#owner", "Jop")
    b.screenshot(path=str(SHOTS / "owner.png"))
    a.click("h1")
    b.click("h1")
    a.click("text=Start game")
    until(b, on("Nigel", 1), "starting on one phone starts the other")
    b.evaluate("window.t = 0")
    start = time.time()
    a.click("#hit")
    until(b, on("Nigel", 2), "a hit on A shows on B")
    print(f"     ({(time.time() - start) * 1000:.0f} ms)")
    until(a, dot, "A saved")
    b.click("#next")
    until(a, on("Jop", 1), "B can referee: A follows")
    until(b, dot, "B saved")

    # B asleep while A plays on, then wakes
    ctx_b.set_offline(True)
    b.evaluate("disconnect()")
    a.click("#hit")
    a.click("#hit")
    until(a, dot, "A saved while B was away")
    ctx_b.set_offline(False)
    b.evaluate("connect()")
    until(b, on("Jop", 3), "B catches up on waking")

    # A tap on a stale phone must not wipe what happened since
    b.evaluate("disconnect()")
    a.click("#hit")
    until(a, dot, "A saved again")
    b.click("#hit")
    until(b, on("Jop", 4), "stale tap is dropped in favour of the newer copy")
    b.evaluate("connect()")
    a.wait_for_timeout(1000)
    expect(a.inner_text("#number") == "4", "A unaffected")
    until(b, dot, "B back in step")

    # The thrower's own phone speaks, whoever taps (Jop is throwing, on 4)
    def spoken(tapper, button, speaker, text, what):
        a.evaluate("said.length = 0")
        b.evaluate("said.length = 0")
        tapper.click(button)
        until(speaker, f"said.includes({json.dumps(text)})", what)
        a.wait_for_timeout(1100)  # past the fallback, so a second voice would show up
        total = len(a.evaluate("said")) + len(b.evaluate("said"))
        expect(total == 1, f"  and only one phone spoke ({total})")
        until(a, dot, "  A in step")

    spoken(a, "#hit", b, "Now on 5", "Nigel taps for Jop: Jop's phone speaks")
    spoken(b, "#next", a, "Nigel, you're on 2", "Jop taps Next: Nigel's phone speaks")
    until(b, dot, "B in step")
    spoken(a, "#hit", a, "Now on 3", "Nigel taps for himself: his own phone speaks")
    b.click("#voice")
    spoken(a, "#next", a, "Jop, you're on 5", "Jop's phone muted: the tapped phone speaks")
    b.click("#voice")
    b.evaluate("disconnect()")
    spoken(a, "#undo", a, "Nigel, you're on 3", "own turn, other phone asleep: speaks here")
    spoken(a, "#next", a, "Jop, you're on 5", "Jop's phone asleep: the tapped phone speaks")
    expect(a.evaluate("sayElsewhere('x', 'Guest')") is False, "Guest: always the tapped phone")
    b.evaluate("connect()")
    until(b, dot, "B awake again")
    a.click("#menu")
    a.locator("#rows select").nth(1).select_option("4")
    a.click("#resume")
    until(b, on("Jop", "BULL"), "a finish changed mid-game on A shows on B")

    b.click("#menu")
    b.click("#burger")
    b.click("#unlink")
    expect(b.is_visible("#newcode"), "unlink")
    relevant = [p for p in problems if "ERR_INTERNET_DISCONNECTED" not in p and "blocked by Playwright" not in p]
    expect(not relevant, f"no console errors or warnings {relevant or ''}")
    browser.close()
    server.shutdown()
print(f"{len(failed)} failed")
sys.exit(1 if failed else 0)
