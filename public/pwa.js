// Registers the offline helper so the site can be installed as an app,
// and shows an "Install app" bar so people don't have to find it in the browser menu.

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').then((reg) => {
            // Look for a new version when the app is opened again, and every 30 minutes.
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'visible') reg.update().catch(() => {});
            });
            setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000);
        }).catch((err) => {
            console.warn('Service worker registration failed:', err);
        });
    });

    // When a new version of the site takes over, load it automatically,
    // unless the person is halfway through filling in a form.
    const hadVersion = Boolean(navigator.serviceWorker.controller);
    let reloading = false;

    function formHasTypedText() {
        return Array.from(document.querySelectorAll('input, textarea')).some((el) => {
            if (['button', 'submit', 'checkbox', 'radio', 'hidden'].includes(el.type)) return false;
            return el.value !== el.defaultValue;
        });
    }

    function reloadForNewVersion() {
        if (reloading) return;
        if (!formHasTypedText()) { reloading = true; window.location.reload(); return; }
        // Typing in progress: offer the update instead of losing their text.
        if (document.getElementById('new-version-bar')) return;
        const barEl = document.createElement('div');
        barEl.id = 'new-version-bar';
        barEl.setAttribute('role', 'status');
        barEl.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:100001;' +
            'background:#0056b3;color:#fff;padding:10px 16px;border-radius:10px;font:14px Arial,sans-serif;' +
            'box-shadow:0 6px 20px rgba(0,0,0,.2);cursor:pointer;max-width:90%;text-align:center;';
        barEl.textContent = 'A new version is ready. Tap here to update.';
        barEl.addEventListener('click', () => { reloading = true; window.location.reload(); });
        document.body.appendChild(barEl);
    }

    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadVersion) reloadForNewVersion(); // first-ever install doesn't need a reload
    });
}

(function () {
    const DISMISS_KEY = 'installBarDismissedAt';
    const DISMISS_DAYS = 7; // after ✕, stay hidden for a week

    const ua = navigator.userAgent || '';
    const isIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /android/i.test(ua);
    const isInstalled = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

    function recentlyDismissed() {
        const at = Number(localStorage.getItem(DISMISS_KEY) || 0);
        return at && (Date.now() - at) < DISMISS_DAYS * 24 * 60 * 60 * 1000;
    }

    if (isInstalled || recentlyDismissed()) return;

    let deferredPrompt = null;
    let bar = null;

    function addStyles() {
        if (document.getElementById('install-bar-style-v2')) return;
        const style = document.createElement('style');
        style.id = 'install-bar-style-v2';
        style.textContent = `
            #install-bar { position: fixed; left: 12px; right: 12px; bottom: 12px; z-index: 99999;
                max-width: 520px; margin: 0 auto; display: flex; align-items: center; gap: 12px;
                background: #ffffff; color: #333; border-radius: 12px; padding: 12px 14px;
                box-shadow: 0 6px 24px rgba(0,0,0,0.18); font-family: Arial, sans-serif; font-size: 14px;
                line-height: 1.4; box-sizing: border-box; animation: install-bar-in .25s ease-out; }
            #install-bar img { width: 40px; height: 40px; border-radius: 9px; flex: 0 0 auto; }
            #install-bar .ib-text { flex: 1 1 auto; min-width: 0; }
            #install-bar .ib-title { font-weight: bold; color: #222; display: block; }
            #install-bar .ib-install { flex: 0 0 auto; background: #0056b3; color: #fff; border: none;
                border-radius: 8px; padding: 10px 16px; font-size: 14px; font-weight: bold; cursor: pointer;
                width: auto; margin: 0; }
            #install-bar .ib-install:hover { background: #004085; }
            #install-bar .ib-close { flex: 0 0 auto; background: transparent; color: #888; border: none;
                font-size: 22px; line-height: 1; padding: 4px 6px; cursor: pointer; width: auto; margin: 0; }
            #install-bar .ib-share, #install-guide .ib-share { display: inline-block; width: 16px; height: 16px; vertical-align: -2px; }
            #install-guide { position: fixed; inset: 0; z-index: 100000; background: rgba(0,0,0,0.45);
                display: flex; align-items: flex-end; justify-content: center; padding: 12px; box-sizing: border-box;
                font-family: Arial, sans-serif; }
            #install-guide .ig-card { background: #fff; color: #333; border-radius: 14px; padding: 20px 20px 16px;
                width: 100%; max-width: 420px; box-sizing: border-box; text-align: center;
                box-shadow: 0 10px 30px rgba(0,0,0,0.25); animation: install-bar-in .2s ease-out; }
            #install-guide img { width: 56px; height: 56px; border-radius: 12px; }
            #install-guide h2 { font-size: 18px; margin: 10px 0 8px; color: #222; }
            #install-guide ol { text-align: left; margin: 0 0 10px; padding-left: 22px; font-size: 15px; line-height: 1.5; }
            #install-guide li { margin-bottom: 8px; }
            #install-guide p { font-size: 13px; color: #666; margin: 0 0 12px; }
            #install-guide .ig-ok { width: 100%; margin: 0; padding: 12px; background: #0056b3; color: #fff; border: none;
                border-radius: 8px; font-size: 15px; font-weight: bold; cursor: pointer; }
            #install-guide .ig-ok:hover { background: #004085; }
            @keyframes install-bar-in { from { transform: translateY(20px); opacity: 0; } to { transform: none; opacity: 1; } }
        `;
        document.head.appendChild(style);
    }

    function hideBar() {
        if (bar) { bar.remove(); bar = null; }
        if (document.body) document.body.style.paddingBottom = '';
    }

    function dismiss() {
        localStorage.setItem(DISMISS_KEY, String(Date.now()));
        hideBar();
    }

    const SHARE_ICON = '<svg class="ib-share" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#0056b3" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/>' +
        '<path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';

    // Step-by-step guide for browsers that don't allow a one-tap install.
    function showGuide() {
        if (document.getElementById('install-guide')) return;
        let steps;
        if (isIOS) {
            steps = [
                'Tap the ' + SHARE_ICON + ' <b>Share</b> button at the bottom of Safari.',
                'Scroll down and tap <b>Add to Home Screen</b>.',
                'Tap <b>Add</b> at the top right.'
            ];
        } else if (isAndroid) {
            steps = [
                'Tap the <b>&#8942;</b> menu at the top right of the browser.',
                'Tap <b>Add to Home screen</b> (or <b>Install app</b>).',
                'Tap <b>Install</b> or <b>Add</b> to confirm.'
            ];
        } else {
            steps = [
                'Click the install icon at the right end of the address bar, or open the browser\'s <b>&#8942;</b> menu.',
                'Choose <b>Install Sibanyoni</b> (in Chrome: <b>Cast, save and share</b> &rarr; <b>Install page as app</b>).',
                'Click <b>Install</b>.'
            ];
        }
        const guide = document.createElement('div');
        guide.id = 'install-guide';
        guide.innerHTML =
            '<div class="ig-card" role="dialog" aria-modal="true" aria-label="How to install the Sibanyoni app">' +
            '<img src="/icons/icon-192.png" alt="">' +
            '<h2>Install Sibanyoni</h2>' +
            '<ol>' + steps.map((s) => '<li>' + s + '</li>').join('') + '</ol>' +
            '<p>The blue house icon will appear on your home screen.</p>' +
            '<button type="button" class="ig-ok">Got it</button>' +
            '</div>';
        const close = () => guide.remove();
        guide.addEventListener('click', (e) => { if (e.target === guide) close(); });
        guide.querySelector('.ig-ok').addEventListener('click', close);
        document.body.appendChild(guide);
    }

    function showBar() {
        if (bar || !document.body) return;
        addStyles();
        bar = document.createElement('div');
        bar.id = 'install-bar';
        bar.setAttribute('role', 'dialog');
        bar.setAttribute('aria-label', 'Install the Sibanyoni app');

        bar.innerHTML =
            '<img src="/icons/icon-192.png" alt="">' +
            '<div class="ib-text"><span class="ib-title">Install Sibanyoni</span>' +
            'Get the Sibanyoni app on your home screen. It\'s free and quick.</div>' +
            '<button type="button" class="ib-install">Install</button>' +
            '<button type="button" class="ib-close" aria-label="Close">&times;</button>';

        bar.querySelector('.ib-close').addEventListener('click', dismiss);

        // One tap where the browser allows it; otherwise show the steps for this phone.
        bar.querySelector('.ib-install').addEventListener('click', async () => {
            if (!deferredPrompt) { showGuide(); return; }
            deferredPrompt.prompt();
            const choice = await deferredPrompt.userChoice;
            deferredPrompt = null;
            if (choice && choice.outcome === 'accepted') hideBar(); else dismiss();
        });

        document.body.appendChild(bar);
        // Leave room at the bottom so the bar never covers the page's last button.
        document.body.style.paddingBottom = (bar.offsetHeight + 24) + 'px';
    }

    // Android Chrome, Edge, desktop Chrome: the browser tells us the app can be installed.
    window.addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault();
        deferredPrompt = event;
        if (document.body) showBar(); else window.addEventListener('DOMContentLoaded', showBar);
    });

    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        hideBar();
    });

    window.addEventListener('load', () => {
        if (isIOS) {
            showBar();
        } else if (isAndroid) {
            // Some Android browsers never offer one-tap install (for example phones without
            // Google services). Show the bar anyway; its button then opens the steps.
            setTimeout(showBar, 2500);
        }
    });
})();
