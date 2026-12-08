// Registers the offline helper so the site can be installed as an app,
// and shows an "Install app" bar so people don't have to find it in the browser menu.

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
            console.warn('Service worker registration failed:', err);
        });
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
        if (document.getElementById('install-bar-style')) return;
        const style = document.createElement('style');
        style.id = 'install-bar-style';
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
            #install-bar .ib-share { display: inline-block; width: 15px; height: 15px; vertical-align: -2px; }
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

    // mode: 'button' (real install button), 'ios' (Share → Add to Home Screen), 'menu' (browser menu steps)
    function showBar(mode) {
        if (bar || !document.body) return;
        addStyles();
        bar = document.createElement('div');
        bar.id = 'install-bar';
        bar.setAttribute('role', 'dialog');
        bar.setAttribute('aria-label', 'Install the Sibanyoni app');

        const shareIcon = '<svg class="ib-share" viewBox="0 0 24 24" fill="none" stroke="#0056b3" stroke-width="2" ' +
            'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/>' +
            '<path d="M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';

        let message;
        if (mode === 'button') {
            message = 'Get the Sibanyoni app on your home screen. It\'s free and quick.';
        } else if (mode === 'ios') {
            message = 'Tap ' + shareIcon + ' <b>Share</b> below, then <b>Add to Home Screen</b>.';
        } else {
            message = 'Tap the <b>&#8942;</b> menu at the top, then <b>Add to Home screen</b> or <b>Install app</b>.';
        }

        bar.innerHTML =
            '<img src="/icons/icon-192.png" alt="">' +
            '<div class="ib-text"><span class="ib-title">Install Sibanyoni</span>' + message + '</div>' +
            (mode === 'button' ? '<button type="button" class="ib-install">Install</button>' : '') +
            '<button type="button" class="ib-close" aria-label="Close">&times;</button>';

        bar.querySelector('.ib-close').addEventListener('click', dismiss);

        const installBtn = bar.querySelector('.ib-install');
        if (installBtn) {
            installBtn.addEventListener('click', async () => {
                if (!deferredPrompt) return;
                deferredPrompt.prompt();
                const choice = await deferredPrompt.userChoice;
                deferredPrompt = null;
                if (choice && choice.outcome === 'accepted') hideBar(); else dismiss();
            });
        }

        document.body.appendChild(bar);
        // Leave room at the bottom so the bar never covers the page's last button.
        document.body.style.paddingBottom = (bar.offsetHeight + 24) + 'px';
    }

    // Android Chrome, Edge, desktop Chrome: the browser tells us the app can be installed.
    window.addEventListener('beforeinstallprompt', (event) => {
        event.preventDefault();
        deferredPrompt = event;
        hideBar();
        if (document.body) showBar('button'); else window.addEventListener('DOMContentLoaded', () => showBar('button'));
    });

    window.addEventListener('appinstalled', () => {
        deferredPrompt = null;
        hideBar();
    });

    window.addEventListener('load', () => {
        if (isIOS) {
            showBar('ios');
        } else if (isAndroid) {
            // Some Android browsers never offer the install button (for example phones without
            // Google services). If nothing arrives in a few seconds, show the menu steps instead.
            setTimeout(() => { if (!deferredPrompt && !bar) showBar('menu'); }, 4000);
        }
    });
})();
