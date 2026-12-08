// Admin dashboard pages: Overview, Tickets & Maintenance, Technicians.
// The menu switches pages without reloading. All pages use the tickets the dashboard
// already loaded, so they stay live together.

window.AdminPages = (function () {
    const PAGES = ['overview', 'tickets', 'technicians'];
    const OPEN_STATUSES = ['Pending', 'In Progress'];
    let quickFilter = '';
    const openTechs = new Set(); // technicians whose job list is expanded

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : '');
    const ticketId = (t) => String(t._id || t.id || '');
    const tickets = () => (typeof allTickets !== 'undefined' && Array.isArray(allTickets) ? allTickets : []);
    const technicians = () => (typeof techniciansList !== 'undefined' && Array.isArray(techniciansList) ? techniciansList : []);

    function techIdOf(t) {
        return idOf(t.assignedTo) || idOf(t.assignedTechnicianId) || idOf(t.technicianId) || idOf(t.technician);
    }
    function techNameOf(t) {
        if (t.technicianName) return t.technicianName;
        if (t.assignedTo && t.assignedTo.name) return t.assignedTo.name;
        const tech = technicians().find((x) => String(x._id || x.id) === techIdOf(t));
        return tech ? tech.name : '';
    }
    const isOpen = (t) => OPEN_STATUSES.includes(t.status || 'Pending');
    const isResolved = (t) => t.status === 'Resolved' || t.status === 'Completed';
    const isUrgent = (t) => t.priority === 'Emergency' || t.priority === 'High';
    const isUnread = (t) => Boolean(window.Chat && Chat.isUnread(t));

    function when(date) {
        if (!date) return '';
        const d = new Date(date);
        const sameDay = d.toDateString() === new Date().toDateString();
        return sameDay
            ? d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
            : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    }

    // ---------------- Page switching ----------------

    function currentPage() {
        const page = (location.hash || '').replace('#', '');
        return PAGES.includes(page) ? page : 'overview';
    }

    function showPage(page) {
        document.querySelectorAll('[data-page-section]').forEach((el) => {
            el.hidden = el.dataset.pageSection !== page;
        });
        document.querySelectorAll('.sidebar a[data-page]').forEach((a) => {
            a.classList.toggle('active', a.dataset.page === page);
        });
        refresh();
    }

    function goTo(page) {
        if (location.hash !== '#' + page) location.hash = page; // fires hashchange -> showPage
        else showPage(page);
        window.scrollTo(0, 0);
    }

    window.addEventListener('hashchange', () => showPage(currentPage()));

    // ---------------- Overview ----------------

    function ticketLine(t) {
        return `<b>Room ${esc(t.roomNo || '?')}</b> · ${esc(t.title || 'Ticket')}`;
    }

    function renderOverview() {
        const attentionEl = document.getElementById('overviewAttention');
        const activityEl = document.getElementById('overviewActivity');
        if (!attentionEl || !activityEl) return;
        const list = tickets();

        // Needs attention: unread chats, urgent open tickets, open tickets with no technician
        const items = [];
        list.filter(isUnread).forEach((t) => items.push({
            t, icon: 'fa-comment-dots text-warning', note: 'New messages', action: 'chat', label: 'Open chat'
        }));
        list.filter((t) => isOpen(t) && isUrgent(t)).forEach((t) => items.push({
            t, icon: 'fa-bolt text-danger', note: `${esc(t.priority)}${techIdOf(t) ? ' · ' + esc(techNameOf(t)) : ' · no technician yet'}`, action: 'ticket', label: 'Open'
        }));
        list.filter((t) => isOpen(t) && !isUrgent(t) && !techIdOf(t)).forEach((t) => items.push({
            t, icon: 'fa-user-slash text-secondary', note: 'No technician yet', action: 'ticket', label: 'Assign'
        }));

        attentionEl.innerHTML = items.length
            ? items.slice(0, 10).map((i) =>
                `<div class="list-group-item px-0 d-flex align-items-center gap-2">` +
                `<i class="fas ${i.icon} fa-fw"></i>` +
                `<div class="flex-grow-1 small">${ticketLine(i.t)}<div class="text-muted">${i.note}</div></div>` +
                `<button type="button" class="btn btn-sm btn-outline-primary" data-go-${i.action}="${esc(ticketId(i.t))}">${i.label}</button>` +
                `</div>`).join('') +
              (items.length > 10 ? `<div class="small text-muted pt-2">+ ${items.length - 10} more on the Tickets page</div>` : '')
            : '<div class="text-success small"><i class="fas fa-check-circle me-1"></i>All caught up. Nothing needs your attention.</div>';

        // Latest activity: new tickets and new messages, newest first
        const events = [];
        list.forEach((t) => {
            if (t.createdAt) events.push({ at: new Date(t.createdAt), t, text: `New ticket from ${esc(t.tenantName || 'a tenant')}`, icon: 'fa-plus-circle text-primary', action: 'ticket' });
            (window.Chat ? Chat.messagesOf(t) : []).forEach((m) => {
                if (!m.createdAt) return;
                const who = m.byName || ({ tenant: 'Tenant', technician: 'Technician', admin: 'Admin' }[m.byRole] || 'Someone');
                const snippet = String(m.text || '').slice(0, 80) + (String(m.text || '').length > 80 ? '…' : '');
                events.push({ at: new Date(m.createdAt), t, text: `<b>${esc(who)}</b>: "${esc(snippet)}"`, icon: 'fa-comment text-info', action: 'chat' });
            });
        });
        events.sort((a, b) => b.at - a.at);

        activityEl.innerHTML = events.length
            ? events.slice(0, 8).map((e) =>
                `<div class="list-group-item px-0 d-flex align-items-start gap-2">` +
                `<i class="fas ${e.icon} fa-fw mt-1"></i>` +
                `<div class="flex-grow-1 small"><div>${e.text}</div><div class="text-muted">${ticketLine(e.t)} · ${esc(when(e.at))}</div></div>` +
                `<button type="button" class="btn btn-sm btn-link p-0" data-go-${e.action}="${esc(ticketId(e.t))}">View</button>` +
                `</div>`).join('')
            : '<div class="text-muted small">No activity yet.</div>';
    }

    // ---------------- Tickets page: quick filters ----------------

    function matchesQuickFilter(t) {
        if (quickFilter === 'unassigned') return isOpen(t) && !techIdOf(t);
        if (quickFilter === 'unread') return isUnread(t);
        if (quickFilter === 'urgent') return isOpen(t) && isUrgent(t);
        return true;
    }

    function updateQuickFilters() {
        const list = tickets();
        const counts = {
            unassigned: list.filter((t) => isOpen(t) && !techIdOf(t)).length,
            unread: list.filter(isUnread).length,
            urgent: list.filter((t) => isOpen(t) && isUrgent(t)).length
        };
        document.querySelectorAll('[data-quick-count]').forEach((el) => {
            const n = counts[el.dataset.quickCount] || 0;
            el.textContent = n;
            el.className = 'badge ms-1 ' + (n ? 'bg-danger' : 'bg-secondary');
        });
        document.querySelectorAll('[data-quick]').forEach((btn) => {
            const on = btn.dataset.quick === quickFilter;
            btn.className = 'btn btn-sm ' + (on ? 'btn-dark' : 'btn-outline-secondary');
        });
    }

    function setQuickFilter(value) {
        quickFilter = value || '';
        updateQuickFilters();
        if (typeof applyFilters === 'function') applyFilters();
    }

    // Show one ticket on the Tickets page: clear filters, scroll to it, highlight it.
    function openTicket(id) {
        const search = document.getElementById('searchInput');
        if (search) search.value = '';
        ['filterStatus', 'filterPriority'].forEach((fid) => { const el = document.getElementById(fid); if (el) el.value = ''; });
        quickFilter = '';
        goTo('tickets');
        setQuickFilter('');
        setTimeout(() => {
            const btn = document.querySelector(`[data-chat-open="${CSS.escape(id)}"]`);
            const row = btn && btn.closest('tr');
            if (!row) return;
            row.scrollIntoView({ behavior: 'smooth', block: 'center' });
            row.classList.add('ticket-highlight');
            setTimeout(() => row.classList.remove('ticket-highlight'), 2500);
        }, 50);
    }

    // ---------------- Technicians page ----------------

    const SPECIALTIES = ['Plumbing', 'Electrical', 'Appliance', 'Structural', 'Other'];
    const specialtyNote = {}; // technician id -> 'Saving...' / 'Saved ✓' / error

    function specialtySelect(r) {
        const current = r.tech.specialty || '';
        const known = SPECIALTIES.includes(current);
        const note = specialtyNote[r.id] || '';
        return `<select class="form-select form-select-sm d-inline-block w-auto" data-specialty-for="${esc(r.id)}" aria-label="Specialty of ${esc(r.tech.name || 'technician')}">` +
            (known ? '' : `<option value="" selected>${current ? esc(current) : 'Choose...'}</option>`) +
            SPECIALTIES.map((s) => `<option value="${s}"${s === current ? ' selected' : ''}>${s}</option>`).join('') +
            `</select>` +
            (note ? ` <span class="small ${note.startsWith('Saved') ? 'text-success' : note.startsWith('Saving') ? 'text-muted' : 'text-danger'}">${esc(note)}</span>` : '');
    }

    async function saveSpecialty(id, specialty) {
        specialtyNote[id] = 'Saving...';
        renderTechnicians();
        try {
            const res = await fetch(`/api/technicians/${encodeURIComponent(id)}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ specialty })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.message || 'Could not save.');
            const tech = technicians().find((t) => String(t._id || t.id) === id);
            if (tech) tech.specialty = data.specialty;
            specialtyNote[id] = 'Saved ✓';
            setTimeout(() => { if (specialtyNote[id] === 'Saved ✓') { delete specialtyNote[id]; renderTechnicians(); } }, 3000);
            // The assign dropdowns on the Tickets page show the specialty too
            if (typeof applyFilters === 'function') applyFilters();
        } catch (err) {
            specialtyNote[id] = err.message || 'Could not save.';
        }
        renderTechnicians();
    }

    document.addEventListener('change', (e) => {
        const sel = e.target.closest('[data-specialty-for]');
        if (sel && sel.value) saveSpecialty(sel.dataset.specialtyFor, sel.value);
    });

    function renderTechnicians() {
        const body = document.getElementById('techniciansTableBody');
        if (!body) return;
        const techs = technicians();
        if (!techs.length) {
            body.innerHTML = '<tr><td colspan="5" class="text-center py-4 text-muted">No technicians have registered yet.</td></tr>';
            return;
        }
        const list = tickets();
        const rows = techs.map((tech) => {
            const id = String(tech._id || tech.id);
            const jobs = list.filter((t) => techIdOf(t) === id);
            return { tech, id, jobs, open: jobs.filter(isOpen), done: jobs.filter(isResolved) };
        }).sort((a, b) => a.open.length - b.open.length || String(a.tech.name).localeCompare(String(b.tech.name)));

        body.innerHTML = rows.map((r) => {
            const busy = r.open.length === 0
                ? '<span class="badge bg-success">Free</span>'
                : `<span class="badge ${r.open.length >= 3 ? 'bg-danger' : 'bg-warning text-dark'}">${r.open.length}</span>`;
            const expanded = openTechs.has(r.id);
            let html = `<tr role="button" data-tech-row="${esc(r.id)}" title="Show their jobs">` +
                `<td><i class="fas fa-chevron-${expanded ? 'down' : 'right'} text-muted me-2 small"></i><b>${esc(r.tech.name || 'Technician')}</b></td>` +
                `<td>${specialtySelect(r)}</td>` +
                `<td class="small">${esc(r.tech.email || '')}</td>` +
                `<td class="text-center">${busy}</td>` +
                `<td class="text-center">${r.done.length}</td></tr>`;
            if (expanded) {
                const jobs = r.jobs.slice().sort((a, b) => Number(isResolved(a)) - Number(isResolved(b)) || new Date(b.createdAt) - new Date(a.createdAt));
                html += `<tr class="table-light"><td colspan="5">` + (jobs.length
                    ? '<div class="list-group list-group-flush">' + jobs.map((t) =>
                        `<div class="list-group-item bg-transparent d-flex align-items-center gap-2 small">` +
                        `<div class="flex-grow-1">${ticketLine(t)}</div>` +
                        `<span class="badge ${isResolved(t) ? 'bg-success' : t.status === 'Cancelled' ? 'bg-secondary' : 'bg-info text-dark'}">${esc(t.status || 'Pending')}</span>` +
                        `<button type="button" class="btn btn-sm btn-outline-primary" data-go-ticket="${esc(ticketId(t))}">Open</button></div>`).join('') + '</div>'
                    : '<div class="text-muted small py-1">No jobs assigned yet.</div>') + `</td></tr>`;
            }
            return html;
        }).join('');
    }

    // ---------------- Clicks ----------------

    document.addEventListener('click', (e) => {
        const link = e.target.closest('.sidebar a[data-page]');
        if (link) { e.preventDefault(); goTo(link.dataset.page); return; }

        const quick = e.target.closest('[data-quick]');
        if (quick) { setQuickFilter(quick.dataset.quick); return; }

        const goTicket = e.target.closest('[data-go-ticket]');
        if (goTicket) { openTicket(goTicket.dataset.goTicket); return; }

        const goChat = e.target.closest('[data-go-chat]');
        if (goChat && window.Chat) { Chat.openModal(goChat.dataset.goChat); return; }

        const techRow = e.target.closest('[data-tech-row]');
        if (techRow && !e.target.closest('select')) {
            const id = techRow.dataset.techRow;
            if (openTechs.has(id)) openTechs.delete(id); else openTechs.add(id);
            renderTechnicians();
        }
    });

    // ---------------- Refresh (called after every live reload) ----------------

    function refresh() {
        updateQuickFilters();
        const page = currentPage();
        if (page === 'overview') renderOverview();
        if (page === 'technicians') renderTechnicians();
    }

    // Start on the page in the address (e.g. after a refresh), Overview by default
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => showPage(currentPage()));
    else showPage(currentPage());

    return { refresh, matchesQuickFilter, openTicket, goTo };
})();
