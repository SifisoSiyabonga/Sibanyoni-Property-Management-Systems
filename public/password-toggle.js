// Adds an eye button inside every password box so people can see what they typed.
// Tap once to show the password, tap again to hide it. Include on any page with password boxes.

(function () {
    const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" ' +
        'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 19c-6.5 0-10-7-10-7a18.5 18.5 0 0 1 5.06-5.94"/>' +
        '<path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.16 3.19"/>' +
        '<path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

    function addStyles() {
        if (document.getElementById('pw-toggle-style')) return;
        const style = document.createElement('style');
        style.id = 'pw-toggle-style';
        style.textContent = `
            .pw-wrap { position: relative; display: block; width: 100%; }
            .pw-wrap input { padding-right: 46px !important; }
            .pw-wrap .pw-eye { position: absolute; top: 50%; right: 6px; transform: translateY(-50%);
                width: 36px !important; height: 36px; margin: 0 !important; padding: 0 !important;
                display: flex; align-items: center; justify-content: center;
                background: transparent !important; color: #666; border: none; border-radius: 6px; cursor: pointer; }
            .pw-wrap .pw-eye:hover { color: #0056b3; background: #eef3fa !important; }
            .pw-wrap .pw-eye:focus-visible { outline: 2px solid #0056b3; outline-offset: 1px; }
        `;
        document.head.appendChild(style);
    }

    function enhance(input) {
        if (input.dataset.pwToggle) return;
        input.dataset.pwToggle = '1';

        const wrap = document.createElement('span');
        wrap.className = 'pw-wrap';
        input.parentNode.insertBefore(wrap, input);
        wrap.appendChild(input);

        const btn = document.createElement('button');
        btn.type = 'button'; // never submits the form
        btn.className = 'pw-eye';
        btn.innerHTML = EYE;
        btn.setAttribute('aria-label', 'Show password');
        btn.setAttribute('aria-pressed', 'false');
        btn.title = 'Show password';
        wrap.appendChild(btn);

        btn.addEventListener('click', () => {
            const show = input.type === 'password';
            input.type = show ? 'text' : 'password';
            btn.innerHTML = show ? EYE_OFF : EYE;
            const label = show ? 'Hide password' : 'Show password';
            btn.setAttribute('aria-label', label);
            btn.setAttribute('aria-pressed', String(show));
            btn.title = label;
            // keep typing where the person left off
            input.focus();
            const end = input.value.length;
            try { input.setSelectionRange(end, end); } catch (e) { /* some input types don't support this */ }
        });
    }

    function init() {
        addStyles();
        document.querySelectorAll('input[type="password"]').forEach(enhance);
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
