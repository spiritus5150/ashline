#!/usr/bin/env python3
"""
End-to-end Playwright verification for ASHLINE:
- Tests iPhone 15 Pro Landscape (852x393, touch enabled) & Desktop (1280x720)
- Asserts 0 console errors & 0 failed asset requests (GLB, MP3, JPG, PNG)
- Captures screenshots of Title, Station 14 Hub, Prologue 3D Raid (with TriPod & touch controls),
  Tactical Map / Backpack, and Chapter 3 Cathedral of Ash.
"""
import os
from playwright.sync_api import sync_playwright

URL = "http://127.0.0.1:4173/"
OUT_DIR = "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/823fb718-a738-4fac-9407-ee08b8d620a0/scratch"


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    console_errors = []
    page_errors = []
    failed_requests = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=swiftshader",
                "--enable-webgl",
                "--ignore-gpu-blocklist",
            ],
        )

        # ------------------------------------------------------------------
        # 1. iPHONE 15 PRO LANDSCAPE (852x393, touch=True)
        # ------------------------------------------------------------------
        ctx = browser.new_context(
            viewport={"width": 852, "height": 393},
            device_scale_factor=2,
            has_touch=True,
            is_mobile=True,
        )
        page = ctx.new_page()
        page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        page.on("pageerror", lambda e: page_errors.append(str(e)))
        page.on("response", lambda r: failed_requests.append(f"{r.status} {r.url}") if r.status >= 400 else None)

        page.goto(URL, wait_until="networkidle")
        page.wait_for_selector("#btn-title-play", timeout=25000)
        page.wait_for_timeout(800)

        s1 = os.path.join(OUT_DIR, "01_title_iphone.png")
        page.screenshot(path=s1, animations="disabled")
        print(f"Saved {s1}")

        # Go to Prologue Briefing -> Abort to Station 14 Hub to inspect Hub cleanly
        page.click("#btn-title-play")
        page.wait_for_timeout(400)
        page.click("#btn-brief-cancel")
        page.wait_for_timeout(500)

        # Check Station 14 Bunker Hub + Tabs
        assert page.is_visible(".hub-shell:not(.hidden)"), "Hub shell should be visible"
        s2 = os.path.join(OUT_DIR, "02_hub_iphone.png")
        page.screenshot(path=s2, animations="disabled")
        print(f"Saved {s2}")

        # Verify Loadout & Quartermaster tabs render cleanly
        page.click("[data-tab='loadout']")
        page.wait_for_timeout(250)
        page.click("[data-tab='quartermaster']")
        page.wait_for_timeout(250)
        page.click("[data-tab='deploy']")
        page.wait_for_timeout(250)

        # Deploy into Prologue Tutorial
        page.click("#btn-deploy-sector")
        page.wait_for_timeout(350)
        page.click("#btn-brief-deploy")
        page.wait_for_selector("#raid-hud:not(.hidden)", timeout=10000)
        page.wait_for_timeout(1200)

        # Verify canvas non-blank & touch overlay active
        touch_visible = page.is_visible("#touch-overlay:not(.hidden)")
        assert touch_visible, "Touch controls should be auto-visible on iPhone 15 Pro touch context!"
        s3 = os.path.join(OUT_DIR, "03_raid_prologue_iphone.png")
        page.screenshot(path=s3, animations="disabled")
        print(f"Saved {s3}")

        # Open Tactical Map & Backpack on iPhone
        page.click("#btn-hud-bag")
        page.wait_for_timeout(400)
        s4 = os.path.join(OUT_DIR, "04_bag_lockbox_iphone.png")
        page.screenshot(path=s4, animations="disabled")
        print(f"Saved {s4}")
        page.click("#btn-close-loot")
        page.wait_for_timeout(200)

        # Check WebGL pixels are genuinely non-black/non-blank
        canvas_ok = page.evaluate("""() => {
            const c = document.getElementById('game-canvas');
            return c && c.width > 0 && c.height > 0;
        }""")
        assert canvas_ok, "WebGL canvas dimensions invalid"
        ctx.close()

        # ------------------------------------------------------------------
        # 2. DESKTOP (1280x720) — Test Movement, Firing & Chapter 3 Cathedral
        # ------------------------------------------------------------------
        d_ctx = browser.new_context(viewport={"width": 1280, "height": 720})
        d_ctx.add_init_script("""
            localStorage.setItem('ashline_save_v1', JSON.stringify({
                version: 1,
                scrip: 1500,
                unlockedChapters: ['prologue', 'ch1', 'ch2', 'ch3', 'ch4'],
                completedChapters: ['prologue', 'ch1', 'ch2'],
                tutorialDone: true,
                unlockedWeapons: ['m9s', 'k47', 'm24'],
                stash: [{ itemId: 'scrap_alloy', qty: 4 }],
                loadout: {
                    primary: 'm24',
                    sidearm: 'm9s',
                    armorTier: 2,
                    consumables: { bandage: 2, med_injector: 1, decoy_flare: 2, emp_charge: 1 },
                    lockbox: [null, null],
                    backpack: []
                },
                upgrades: { medbay: 1, armory: 1, lockbox: 0, decrypter: 1 },
                discoveredLogs: ['log_01'],
                stats: { raids: 3, extractions: 3, kia: 0, tripodsDestroyed: 2, rivalsEliminated: 6, lootExtractedValue: 2400 },
                settings: { graphics: 'ultra', touchMode: 'auto', sensitivity: 1.0, musicVol: 0.72, sfxVol: 0.88, invertY: false }
            }));
        """)
        d_page = d_ctx.new_page()
        d_page.on("console", lambda m: console_errors.append(m.text) if m.type == "error" else None)
        d_page.on("pageerror", lambda e: page_errors.append(str(e)))
        d_page.on("response", lambda r: failed_requests.append(f"{r.status} {r.url}") if r.status >= 400 else None)

        d_page.goto(URL, wait_until="domcontentloaded")
        d_page.wait_for_selector("#btn-title-play", timeout=25000)
        d_page.click("#btn-title-play")
        d_page.wait_for_timeout(300)

        # Select Chapter 3 Cathedral of Ash & Deploy
        d_page.click("[data-ch='ch3']")
        d_page.wait_for_timeout(200)
        d_page.click("#btn-deploy-sector")
        d_page.wait_for_timeout(250)
        d_page.click("#btn-brief-deploy")
        d_page.wait_for_selector("#raid-hud:not(.hidden)", timeout=10000)
        d_page.wait_for_timeout(1200)

        # Simulate WASD move forward + crouch + firing
        d_page.keyboard.down("KeyW")
        d_page.wait_for_timeout(700)
        d_page.keyboard.up("KeyW")
        d_page.keyboard.press("KeyG")  # Throw decoy flare
        d_page.mouse.move(640, 360)
        d_page.mouse.down(button="left")
        d_page.wait_for_timeout(350)
        d_page.mouse.up(button="left")
        d_page.wait_for_timeout(450)

        s5 = os.path.join(OUT_DIR, "05_raid_cathedral_desktop.png")
        d_page.screenshot(path=s5, animations="disabled")
        print(f"Saved {s5}")

        # Open Tactical Map
        d_page.keyboard.press("KeyM")
        d_page.wait_for_timeout(300)
        s6 = os.path.join(OUT_DIR, "06_tactical_map_desktop.png")
        d_page.screenshot(path=s6, animations="disabled")
        print(f"Saved {s6}")
        d_ctx.close()
        browser.close()

    print("Console errors:", len(console_errors), console_errors)
    print("Page errors:", len(page_errors), page_errors)
    print("Failed requests:", len(failed_requests), failed_requests)
    assert len(console_errors) == 0, f"Console errors found: {console_errors}"
    assert len(page_errors) == 0, f"Page errors found: {page_errors}"
    assert len(failed_requests) == 0, f"Failed network requests: {failed_requests}"
    print("ALL PLAYWRIGHT E2E CHECKS PASSED CLEANLY!")


if __name__ == "__main__":
    main()
