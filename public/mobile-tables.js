// On phones, wide tables become a list of cards: each row is a card and each cell
// shows its column name above it, so nothing needs sideways scrolling.
// Works on every table that has a header row, including rows redrawn by live updates.

(function () {
    const style = document.createElement('style');
    style.id = 'mobile-tables-style';
    style.textContent = `
        @media (max-width: 991.98px) {
            table.stack-mobile,
            table.stack-mobile tbody,
            table.stack-mobile tr,
            table.stack-mobile td { display: block; width: 100% !important; box-sizing: border-box; }
            table.stack-mobile { min-width: 0 !important; border: none !important; }
            table.stack-mobile thead { display: none; }
            table.stack-mobile tr { background: #fff; border: 1px solid #e5e7eb; border-radius: 12px;
                margin: 0 0 14px; padding: 6px 14px; box-shadow: 0 1px 4px rgba(0,0,0,.06); }
            table.stack-mobile tr:hover { background: #fff; }
            table.stack-mobile td { border: none !important; padding: 7px 0 !important; text-align: left !important;
                white-space: normal !important; min-width: 0 !important; max-width: none !important; }
            table.stack-mobile td + td { border-top: 1px dashed #eef0f3 !important; }
            table.stack-mobile td[data-label]::before { content: attr(data-label); display: block; font-size: 11px;
                font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; margin-bottom: 4px; }
            table.stack-mobile td[colspan] { text-align: center !important; }
            table.stack-mobile td[colspan]::before { display: none; }
            table.stack-mobile select, table.stack-mobile .form-select { width: 100% !important; max-width: none !important; }
            .table-responsive, .table-container, .table-wrapper { overflow-x: visible !important; box-shadow: none !important;
                background: transparent !important; padding-left: 0 !important; padding-right: 0 !important; }
            .chat-box { max-width: none !important; min-width: 0 !important; }
        }
    `;
    document.head.appendChild(style);

    function addLabels(table) {
        const heads = Array.from(table.querySelectorAll('thead th')).map((th) => th.textContent.trim().replace(/\s+/g, ' '));
        table.querySelectorAll('tbody tr').forEach((tr) => {
            Array.from(tr.children).forEach((td, i) => {
                if (td.tagName === 'TD' && !td.hasAttribute('colspan') && heads[i] && td.dataset.label !== heads[i]) {
                    td.dataset.label = heads[i];
                }
            });
        });
    }

    function setup() {
        document.querySelectorAll('table').forEach((table) => {
            if (!table.querySelector('thead th')) return;
            table.classList.add('stack-mobile');
            addLabels(table);
            new MutationObserver(() => addLabels(table)).observe(table, { childList: true, subtree: true });
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', setup);
    else setup();
})();
