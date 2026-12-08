// Login check for the dashboards.
// The real proof of login is a secure cookie the server set at login (page scripts can't read it).
// This file asks the server who is logged in, sends people to the right page, and handles logout.
//
// Use on a page:  <script src="/auth.js" data-roles="tenant,admin"></script>

window.Auth = (function () {
    const script = document.currentScript;
    const allowed = ((script && script.dataset.roles) || '').split(',').map((r) => r.trim()).filter(Boolean);
    const homeFor = { admin: 'admin-dashboard.html', technician: 'technician-dashboard.html', tenant: 'tenant-dashboard.html' };

    function clearSavedUser() {
        ['user', 'currentUser', 'userId', 'userName', 'userRole', 'token'].forEach((k) => localStorage.removeItem(k));
    }

    function toLogin() {
        clearSavedUser();
        window.location.replace('login.html');
    }

    function saveUser(user) {
        localStorage.setItem('user', JSON.stringify(user));
        localStorage.setItem('currentUser', JSON.stringify(user));
        localStorage.setItem('userId', user.id);
        localStorage.setItem('userName', user.name || '');
        localStorage.setItem('userRole', user.role || '');
    }

    // If the server says the login has ended (401), go back to the login page.
    const realFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
        return realFetch(input, init).then((res) => {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            if (res.status === 401 && /\/api\//.test(url) && !/\/api\/auth\/(login|register)/.test(url)) {
                toLogin();
            }
            return res;
        });
    };

    const ready = realFetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
        .then((res) => {
            if (res.status === 401) { toLogin(); return null; }
            if (!res.ok) return null; // server busy: keep the page, it will retry on its own
            return res.json();
        })
        .then((data) => {
            if (!data || !data.user) return null;
            const user = data.user;
            saveUser(user);
            if (allowed.length && !allowed.includes(user.role)) {
                window.location.replace(homeFor[user.role] || 'login.html');
                return null;
            }
            return user;
        })
        .catch(() => null); // offline: the page shows its own message

    function logout() {
        realFetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', keepalive: true })
            .catch(() => {})
            .finally(toLogin);
    }

    return { ready, logout, homeFor };
})();
