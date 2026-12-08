// Ticket chat shared by the tenant, technician and admin dashboards.
// Messages are saved on the ticket; live.js tells every page involved to reload, so
// new messages show up straight away.
//
// On a page:
//   Chat.setReload(loadTickets)              // what to run after sending
//   Chat.block(ticket)                       // HTML for the chat inside a ticket (tenant / technician)
//   Chat.button(ticket) + Chat.setTicketSource(id => ticket)   // admin: a button that opens a chat window
//   Chat.beforeRender() / Chat.afterRender() // around redrawing the list, so typing isn't lost

window.Chat = (function () {
    const SHOW_LAST = 4;           // messages shown before "Show all"
    const expanded = new Set();    // tickets where "Show all" was pressed
    const feedback = {};           // ticketId -> { text, kind }
    const justSent = {};           // ticketId -> text just sent (don't restore it as a draft)
    let reload = () => {};
    let ticketSource = () => null;
    let openTicketId = null;
    let saved = null;

    function me() {
        try {
            const u = JSON.parse(localStorage.getItem('user') || '{}');
            return { id: String(u.id || u._id || ''), role: u.role || '' };
        } catch (e) { return { id: '', role: '' }; }
    }

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    function idOf(ticket) { return esc(String(ticket && (ticket._id || ticket.id) || '')); }

    function when(date) {
        if (!date) return '';
        return new Date(date).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    }

    function messagesOf(ticket) {
        let list = Array.isArray(ticket.updates) ? ticket.updates.slice() : [];
        // Very old tickets may only have one technician note
        const single = ticket.technicianMessage || ticket.technicianNote || '';
        if (!list.length && String(single).trim()) list = [{ text: single, byRole: 'technician' }];
        return list;
    }

    const ROLE_LABEL = { tenant: 'Tenant', technician: 'Technician', admin: 'Admin' };

    function messageHTML(m, viewer) {
        const role = m.byRole || 'technician';
        const mine = viewer.id && String(m.byId || '') === viewer.id;
        const who = mine ? 'You' : `${m.byName || ROLE_LABEL[role]}${m.byName ? ' (' + ROLE_LABEL[role] + ')' : ''}`;
        let privateNote = '';
        if (m.audience === 'technician') privateNote = viewer.role === 'technician' ? 'Only you and admin' : 'Only the technician sees this';
        if (m.audience === 'tenant') privateNote = viewer.role === 'tenant' ? 'Only you and admin' : 'Only the tenant sees this';
        return `<div class="chat-msg ${mine ? 'mine' : ''} role-${esc(role)}">` +
            `<div class="chat-meta"><b>${esc(who)}</b> · ${esc(when(m.createdAt))}</div>` +
            `<div class="chat-text">${esc(m.text)}</div>` +
            (privateNote ? `<div class="chat-private"><i class="fa-solid fa-lock"></i> ${esc(privateNote)}</div>` : '') +
            `</div>`;
    }

    function threadHTML(ticket) {
        const id = String(ticket._id || ticket.id || '');
        const viewer = me();
        const all = messagesOf(ticket);
        if (!all.length) return `<div class="chat-thread" data-thread="${esc(id)}"><div class="chat-empty">No messages yet.</div></div>`;
        const showAll = expanded.has(id) || all.length <= SHOW_LAST;
        const shown = showAll ? all : all.slice(-SHOW_LAST);
        const more = all.length - shown.length;
        return `<div class="chat-thread" data-thread="${esc(id)}">` +
            (more > 0 ? `<button type="button" class="chat-more" data-chat-more="${esc(id)}">Show ${more} earlier message${more > 1 ? 's' : ''}</button>` : '') +
            shown.map((m) => messageHTML(m, viewer)).join('') +
            `</div>`;
    }

    function hasTechnician(ticket) {
        return Boolean(ticket.assignedTo || ticket.assignedTechnicianId || ticket.technicianId || ticket.technician);
    }

    function composerHTML(ticket) {
        const id = idOf(ticket);
        const viewer = me();
        let placeholder = 'Write a message...';
        if (viewer.role === 'tenant') placeholder = hasTechnician(ticket) ? 'Reply to the technician or admin...' : 'Message the admin...';
        if (viewer.role === 'technician') placeholder = "e.g. I'll come on Friday at 10:00 to fix the tap.";
        if (viewer.role === 'admin') placeholder = 'Write to the tenant and/or technician...';

        const audience = viewer.role === 'admin'
            ? `<select class="chat-audience" id="chat-aud-${id}" aria-label="Who should see this message">` +
              '<option value="all">Tenant &amp; technician</option>' +
              '<option value="technician">Technician only</option>' +
              '<option value="tenant">Tenant only</option></select>'
            : '';

        return `<div class="chat-compose">` +
            `<textarea id="chat-input-${id}" data-chat-input="${id}" maxlength="1000" rows="2" placeholder="${esc(placeholder)}"></textarea>` +
            `<div class="chat-actions">${audience}` +
            `<button type="button" class="chat-send" data-chat-send="${id}"><i class="fa-solid fa-paper-plane"></i> Send</button>` +
            `<span class="chat-feedback" id="chat-feedback-${id}"></span></div></div>`;
    }

    function block(ticket) {
        addStyles();
        return `<div class="chat-box" data-chat="${idOf(ticket)}">${threadHTML(ticket)}${composerHTML(ticket)}</div>`;
    }

    // ---------- Admin: button + chat window ----------

    function seenKey(id) { return 'chatSeen:' + id; }
    function lastFromOthers(ticket) {
        const viewer = me();
        const others = messagesOf(ticket).filter((m) => String(m.byId || '') !== viewer.id && m.createdAt);
        return others.length ? new Date(others[others.length - 1].createdAt).getTime() : 0;
    }
    function isUnread(ticket) {
        const id = String(ticket._id || ticket.id || '');
        return lastFromOthers(ticket) > Number(localStorage.getItem(seenKey(id)) || 0);
    }
    function markSeen(ticket) {
        const id = String(ticket._id || ticket.id || '');
        localStorage.setItem(seenKey(id), String(Math.max(Date.now(), lastFromOthers(ticket))));
    }

    function button(ticket) {
        addStyles();
        const count = messagesOf(ticket).length;
        const unread = isUnread(ticket);
        return `<button type="button" class="chat-open ${unread ? 'unread' : ''}" data-chat-open="${idOf(ticket)}" title="Open the chat for this ticket">` +
            `<i class="fa-solid fa-comments"></i> Chat${count ? ' (' + count + ')' : ''}${unread ? ' <span class="chat-dot" aria-label="new messages"></span>' : ''}</button>`;
    }

    function openModal(ticketId) {
        openTicketId = String(ticketId);
        renderModal(true);
        const input = document.getElementById('chat-input-' + openTicketId);
        if (input) input.focus();
    }

    function closeModal() {
        openTicketId = null;
        const modal = document.getElementById('chat-modal');
        if (modal) modal.remove();
        reload(); // update the unread dots
    }

    function renderModal(first) {
        if (!openTicketId) return;
        const ticket = ticketSource(openTicketId);
        if (!ticket) { closeModal(); return; }
        addStyles();
        let modal = document.getElementById('chat-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'chat-modal';
            modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
            document.body.appendChild(modal);
        }
        const tech = ticket.technicianName || (ticket.assignedTo && ticket.assignedTo.name) || 'No technician yet';
        const state = first ? null : capture();
        modal.innerHTML =
            `<div class="chat-card" role="dialog" aria-modal="true" aria-label="Ticket chat">` +
            `<div class="chat-head"><div><b>Room ${esc(ticket.roomNo || '')} · ${esc(ticket.title || '')}</b>` +
            `<div class="chat-sub">Tenant: ${esc(ticket.tenantName || 'Tenant')} · Technician: ${esc(tech)}</div></div>` +
            `<button type="button" class="chat-close" aria-label="Close">&times;</button></div>` +
            block(ticket) + `</div>`;
        modal.querySelector('.chat-close').addEventListener('click', closeModal);
        if (state) restore(state);
        scrollThreads(first);
        markSeen(ticket);
    }

    // ---------- Sending ----------

    function showFeedback(id, text, kind) {
        if (text) feedback[id] = { text, kind }; else delete feedback[id];
        const el = document.getElementById('chat-feedback-' + id);
        if (el) { el.textContent = text || ''; el.className = 'chat-feedback' + (kind ? ' ' + kind : ''); }
    }

    async function send(id) {
        const box = document.getElementById('chat-input-' + id);
        const text = (box && box.value || '').trim();
        if (!text) { showFeedback(id, 'Write a message first.', 'err'); if (box) box.focus(); return; }

        const audienceEl = document.getElementById('chat-aud-' + id);
        const audience = audienceEl ? audienceEl.value : 'all';
        const btn = document.querySelector(`[data-chat-send="${id}"]`);
        if (btn) btn.disabled = true;
        showFeedback(id, 'Sending...');

        try {
            const res = await fetch(`/api/tickets/${encodeURIComponent(id)}/messages`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text, audience })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                throw new Error(data.message || (res.status === 404
                    ? 'Could not send: the server is out of date. Please restart it and log in again.'
                    : `Could not send the message (error ${res.status}). Please try again.`));
            }

            justSent[id] = text;
            setTimeout(() => { delete justSent[id]; }, 10000);
            // The list may have been redrawn while sending: clear the box that is on screen now.
            const current = document.getElementById('chat-input-' + id);
            if (current && current.value.trim() === text) current.value = '';
            showFeedback(id, 'Sent ✓', 'ok');
            setTimeout(() => { if (feedback[id] && feedback[id].kind === 'ok') showFeedback(id, ''); }, 4000);
            await reload();
        } catch (err) {
            showFeedback(id, err.message || 'Could not send the message.', 'err');
        } finally {
            const b = document.querySelector(`[data-chat-send="${id}"]`);
            if (b) b.disabled = false;
        }
    }

    // ---------- Keeping typing safe while the list redraws ----------

    function capture() {
        const state = { drafts: {}, audiences: {}, focus: null, scroll: {} };
        document.querySelectorAll('[data-chat-input]').forEach((el) => {
            if (el.value) state.drafts[el.dataset.chatInput] = el.value;
        });
        document.querySelectorAll('.chat-audience').forEach((el) => { state.audiences[el.id] = el.value; });
        document.querySelectorAll('[data-thread]').forEach((el) => {
            const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
            state.scroll[el.dataset.thread] = atBottom ? 'bottom' : el.scrollTop;
        });
        const active = document.activeElement;
        if (active && active.dataset && active.dataset.chatInput) {
            state.focus = { id: active.dataset.chatInput, start: active.selectionStart, end: active.selectionEnd };
        }
        return state;
    }

    function restore(state) {
        Object.keys(state.drafts).forEach((id) => {
            if (justSent[id] && state.drafts[id].trim() === justSent[id]) return;
            const el = document.getElementById('chat-input-' + id);
            if (el) el.value = state.drafts[id];
        });
        Object.keys(state.audiences).forEach((elId) => {
            const el = document.getElementById(elId);
            if (el) el.value = state.audiences[elId];
        });
        Object.keys(feedback).forEach((id) => showFeedback(id, feedback[id].text, feedback[id].kind));
        if (state.focus) {
            const el = document.getElementById('chat-input-' + state.focus.id);
            if (el) { el.focus(); try { el.setSelectionRange(state.focus.start, state.focus.end); } catch (e) { /* ignore */ } }
        }
        document.querySelectorAll('[data-thread]').forEach((el) => {
            const s = state.scroll[el.dataset.thread];
            el.scrollTop = s === undefined || s === 'bottom' ? el.scrollHeight : s;
        });
    }

    function scrollThreads() {
        document.querySelectorAll('[data-thread]').forEach((el) => { el.scrollTop = el.scrollHeight; });
    }

    function beforeRender() { saved = capture(); }
    function afterRender() {
        if (saved) restore(saved); else scrollThreads();
        saved = null;
        if (openTicketId) renderModal(false);
    }

    // ---------- Clicks and keys (one listener for the whole page) ----------

    document.addEventListener('click', (e) => {
        const sendBtn = e.target.closest('[data-chat-send]');
        if (sendBtn) { send(sendBtn.dataset.chatSend); return; }
        const more = e.target.closest('[data-chat-more]');
        if (more) {
            expanded.add(more.dataset.chatMore);
            beforeRender();
            const box = more.closest('.chat-box');
            const ticket = ticketSource(more.dataset.chatMore);
            if (box && ticket) { box.outerHTML = block(ticket); }
            else if (box) { more.remove(); }
            afterRender();
            return;
        }
        const open = e.target.closest('[data-chat-open]');
        if (open) openModal(open.dataset.chatOpen);
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && openTicketId) { closeModal(); return; }
        // Ctrl+Enter (or Cmd+Enter) sends
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.dataset && e.target.dataset.chatInput) {
            e.preventDefault();
            send(e.target.dataset.chatInput);
        }
    });

    // ---------- Looks ----------

    function addStyles() {
        if (document.getElementById('chat-style-v1')) return;
        const style = document.createElement('style');
        style.id = 'chat-style-v1';
        style.textContent = `
            .chat-box { min-width: 240px; max-width: 420px; font-size: 13px; text-align: left; }
            .chat-thread { max-height: 240px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px;
                padding: 4px 2px 6px; }
            .chat-empty { color: #9ca3af; font-style: italic; padding: 4px 0; }
            .chat-more { align-self: center; background: none; border: none; color: #2563eb; cursor: pointer;
                font-size: 12px; padding: 2px 6px; width: auto; margin: 0; }
            .chat-msg { background: #f3f4f6; border-radius: 10px; padding: 6px 9px; max-width: 92%; align-self: flex-start;
                border-left: 3px solid #9ca3af; }
            .chat-msg.role-technician { border-left-color: #2563eb; }
            .chat-msg.role-tenant { border-left-color: #10b981; }
            .chat-msg.role-admin { border-left-color: #f59e0b; background: #fffbeb; }
            .chat-msg.mine { align-self: flex-end; background: #e0ecff; }
            .chat-meta { font-size: 11px; color: #6b7280; margin-bottom: 2px; }
            .chat-text { white-space: pre-wrap; word-break: break-word; color: #1f2937; }
            .chat-private { font-size: 11px; color: #b45309; margin-top: 3px; }
            .chat-compose textarea { width: 100%; box-sizing: border-box; min-height: 52px; resize: vertical;
                border: 1px solid #d1d5db; border-radius: 8px; padding: 7px 9px; font: inherit; margin: 4px 0 0; }
            .chat-compose textarea:focus { outline: 2px solid #93c5fd; border-color: #3b82f6; }
            .chat-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 5px; }
            .chat-audience { font-size: 12px; padding: 5px 6px; border: 1px solid #d1d5db; border-radius: 6px; width: auto; margin: 0; }
            .chat-send { background: #2563eb; color: #fff; border: none; border-radius: 7px; padding: 6px 12px;
                font-size: 12px; font-weight: 600; cursor: pointer; width: auto; margin: 0; }
            .chat-send:hover { background: #1d4ed8; }
            .chat-send:disabled { opacity: .6; cursor: default; }
            .chat-feedback { font-size: 12px; color: #6b7280; }
            .chat-feedback.ok { color: #059669; }
            .chat-feedback.err { color: #dc2626; }
            .chat-open { position: relative; background: #eef2ff; color: #3730a3; border: 1px solid #c7d2fe; border-radius: 7px;
                padding: 5px 10px; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; width: auto; margin: 0; }
            .chat-open:hover { background: #e0e7ff; }
            .chat-open.unread { background: #fef3c7; border-color: #f59e0b; color: #92400e; }
            .chat-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #ef4444; margin-left: 3px; }
            #chat-modal { position: fixed; inset: 0; z-index: 100002; background: rgba(0,0,0,.45); display: flex;
                align-items: center; justify-content: center; padding: 12px; box-sizing: border-box; }
            #chat-modal .chat-card { background: #fff; border-radius: 14px; width: 100%; max-width: 520px; max-height: 90vh;
                overflow: auto; padding: 16px; box-shadow: 0 10px 30px rgba(0,0,0,.25); box-sizing: border-box; }
            #chat-modal .chat-box { max-width: none; font-size: 14px; }
            #chat-modal .chat-thread { max-height: 50vh; }
            .chat-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; margin-bottom: 8px; }
            .chat-sub { font-size: 12px; color: #6b7280; margin-top: 2px; }
            .chat-close { background: none; border: none; font-size: 26px; line-height: 1; color: #6b7280; cursor: pointer;
                width: auto; margin: 0; padding: 0 4px; }
        `;
        document.head.appendChild(style);
    }

    return {
        block,
        button,
        isUnread,
        messagesOf,
        openModal,
        beforeRender,
        afterRender,
        setReload(fn) { reload = typeof fn === 'function' ? fn : () => {}; },
        setTicketSource(fn) { ticketSource = typeof fn === 'function' ? fn : () => null; }
    };
})();
