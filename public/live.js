// Live updates for the dashboards.
// Keeps one connection to the server (/api/live). When any ticket changes, the server sends a
// short signal and the page reloads its own ticket list straight away, with no manual refresh.
//
// Use:  Live.onTicketsChanged(function () { loadTickets(); });

window.Live = (function () {
    const listeners = [];
    const userListeners = [];
    let source = null;
    let everConnected = false;
    let debounceTimer = null;

    // Don't redraw while someone has a dropdown open; wait until they've picked something.
    function userIsChoosing() {
        const el = document.activeElement;
        return Boolean(el && el.tagName === 'SELECT');
    }

    function runListeners(detail) {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            if (userIsChoosing()) {
                const el = document.activeElement;
                const later = () => {
                    el.removeEventListener('blur', later);
                    el.removeEventListener('change', later);
                    setTimeout(() => runListeners(detail), 150);
                };
                el.addEventListener('blur', later);
                el.addEventListener('change', later);
                return;
            }
            listeners.forEach((fn) => {
                try { fn(detail || {}); } catch (e) { console.error('Live update failed:', e); }
            });
        }, 250); // several changes at once cause one reload
    }

    function checkForNewVersion() {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.getRegistration().then((reg) => reg && reg.update()).catch(() => {});
        }
    }

    function connect() {
        if (!('EventSource' in window)) return;
        if (source && source.readyState !== 2) return; // already open or connecting
        source = new EventSource('/api/live');

        source.addEventListener('hello', () => {
            if (everConnected) {
                // We were disconnected (lost signal, server restarted, new version deployed):
                // catch up on anything missed and look for a new version of the site.
                runListeners({ kind: 'reconnected' });
                checkForNewVersion();
            }
            everConnected = true;
        });

        source.addEventListener('tickets', (event) => {
            let detail = {};
            try { detail = JSON.parse(event.data); } catch (e) { /* ignore */ }
            runListeners(detail);
        });
        source.addEventListener('users', (event) => {
            let detail = {};
            try { detail = JSON.parse(event.data); } catch (e) { /* ignore */ }
            userListeners.forEach((fn) => {
                try { fn(detail); } catch (e) { console.error('Live update failed:', e); }
            });
        });
        // On error the browser reconnects by itself (the server asks for 3 seconds).
    }

    // Phones pause pages in the background; catch up when the app is opened again.
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            connect();
            if (everConnected) runListeners({ kind: 'visible' });
        }
    });
    window.addEventListener('online', () => { connect(); runListeners({ kind: 'online' }); });

    connect();

    return {
        onTicketsChanged(fn) { listeners.push(fn); },
        onUsersChanged(fn) { userListeners.push(fn); }
    };
})();
