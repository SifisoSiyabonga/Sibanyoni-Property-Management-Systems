require('dotenv').config();

const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { sendPasswordResetEmail, mailMode } = require('./mailer');

const User = require('./models/User');
const Maintenance = require('./models/Maintenance');
const Session = require('./models/Session');

const app = express();
app.set('trust proxy', 1); // Render sits in front of the app; use the visitor's real address
app.disable('x-powered-by');

const isObjectId = (value) => mongoose.Types.ObjectId.isValid(String(value || ''));
const sha256 = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');

// Compares two secrets without leaking how many characters matched.
function sameSecret(a, b) {
    return crypto.timingSafeEqual(Buffer.from(sha256(a), 'hex'), Buffer.from(sha256(b), 'hex'));
}

// =====================================================
// SECURITY HEADERS
// =====================================================

const CDNS = 'https://cdn.jsdelivr.net https://cdnjs.cloudflare.com';
const CONTENT_POLICY = [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' ${CDNS}`,
    `style-src 'self' 'unsafe-inline' ${CDNS}`,
    `font-src 'self' data: ${CDNS}`,
    "img-src 'self' data:",
    "connect-src 'self'",
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'"
].join('; ');

app.use((req, res, next) => {
    res.set({
        'Content-Security-Policy': CONTENT_POLICY,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
        'Cross-Origin-Opener-Policy': 'same-origin'
    });
    if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
});

// =====================================================
// MIDDLEWARE
// =====================================================

app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Block requests that change data when they come from another website.
function sameSiteAddresses(req) {
    const list = [req.get('host')];
    for (const fixed of [process.env.APP_URL, process.env.RENDER_EXTERNAL_URL]) {
        if (fixed) { try { list.push(new URL(fixed).host); } catch (e) { /* ignore */ } }
    }
    return list;
}
app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.get('origin');
    if (origin) {
        let host = '';
        try { host = new URL(origin).host; } catch (e) { /* bad origin */ }
        if (!sameSiteAddresses(req).includes(host)) {
            return res.status(403).json({ message: 'Request blocked.' });
        }
    }
    next();
});

// =====================================================
// MONGODB CONNECTION
// =====================================================

const MONGO_URI = process.env.MONGO_URI;

mongoose
    .connect(MONGO_URI)
    .then(() => {
        console.log('Connected to MongoDB Atlas successfully!');
    })
    .catch((err) => {
        console.error('MongoDB connection error:', err);
    });

// =====================================================
// RATE LIMITS (kept in memory)
// =====================================================

const attemptLog = new Map(); // key -> [timestamps]

function recentAttempts(key, windowMs) {
    const now = Date.now();
    const recent = (attemptLog.get(key) || []).filter((t) => now - t < windowMs);
    attemptLog.set(key, recent);
    return recent.length;
}
function recordAttempt(key) {
    const list = attemptLog.get(key) || [];
    list.push(Date.now());
    attemptLog.set(key, list);
}
// Counts this attempt and says whether the limit is passed.
function tooManyRequests(key, max, windowMs) {
    recordAttempt(key);
    return recentAttempts(key, windowMs) > max;
}
setInterval(() => {
    const hour = 60 * 60 * 1000;
    for (const [key, list] of attemptLog) {
        const recent = list.filter((t) => Date.now() - t < hour);
        if (recent.length) attemptLog.set(key, recent); else attemptLog.delete(key);
    }
}, 10 * 60 * 1000).unref();

// =====================================================
// LOGIN SESSIONS
// After login the browser gets a random code in a cookie that page scripts
// cannot read (HttpOnly). Every request is checked against it, so the server
// always knows who is asking, and nobody can pretend to be someone else.
// =====================================================

const SESSION_COOKIE = 'sid';
const SESSION_DAYS = 30;
const sessionCache = new Map(); // tokenHash -> { user, until }

function readCookie(req, name) {
    const header = req.get('cookie') || '';
    for (const part of header.split(';')) {
        const i = part.indexOf('=');
        if (i > -1 && part.slice(0, i).trim() === name) {
            try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { return ''; }
        }
    }
    return '';
}

function setSessionCookie(req, res, token, maxAgeSeconds) {
    const parts = [
        `${SESSION_COOKIE}=${token}`,
        'Path=/',
        'HttpOnly',
        'SameSite=Lax',
        `Max-Age=${maxAgeSeconds}`
    ];
    if (req.secure) parts.push('Secure');
    res.append('Set-Cookie', parts.join('; '));
}

function publicUser(user) {
    return {
        id: user._id.toString(),
        _id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
        specialty: user.specialty
    };
}

async function startSession(req, res, user) {
    const token = crypto.randomBytes(32).toString('hex');
    await Session.create({
        tokenHash: sha256(token),
        user: user._id,
        expiresAt: new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000)
    });
    setSessionCookie(req, res, token, SESSION_DAYS * 24 * 60 * 60);
}

async function sessionUser(req) {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const tokenHash = sha256(token);

    const cached = sessionCache.get(tokenHash);
    if (cached && cached.until > Date.now()) return cached.user;

    const session = await Session.findOne({ tokenHash, expiresAt: { $gt: new Date() } });
    const user = session && await User.findById(session.user).select('name email role specialty').lean();
    if (!user) { sessionCache.delete(tokenHash); return null; }

    sessionCache.set(tokenHash, { user, until: Date.now() + 30 * 1000 });
    return user;
}

function forgetCachedSessionsOf(userId) {
    for (const [key, value] of sessionCache) {
        if (String(value.user._id) === String(userId)) sessionCache.delete(key);
    }
}

// Use on a route: requireLogin() for anyone logged in, requireLogin('admin') for admins only, etc.
function requireLogin(...roles) {
    return async (req, res, next) => {
        try {
            const user = await sessionUser(req);
            if (!user) {
                return res.status(401).json({ message: 'Please log in again.' });
            }
            if (roles.length && !roles.includes(user.role)) {
                return res.status(403).json({ message: "You don't have access to this." });
            }
            req.user = user;
            next();
        } catch (err) {
            console.error('Session check error:', err);
            res.status(500).json({ message: 'Something went wrong. Please try again.' });
        }
    };
}

// =====================================================
// AUTHENTICATION ROUTES
// =====================================================

// Sign-up codes for staff accounts come from the server's settings (ADMIN_CODE, TECHNICIAN_CODE),
// never from the website's code, so nobody can read them from the page.
// Staff sign-up codes: the usual 23232 (admin) and 23123 (technician),
// unless ADMIN_CODE / TECHNICIAN_CODE are set in the server's settings.
const STAFF_CODES = {
    admin: process.env.ADMIN_CODE || '23232',
    technician: process.env.TECHNICIAN_CODE || '23123'
};

// REGISTER
app.post('/api/auth/register', async (req, res) => {
    try {
        const name = String(req.body.name || '').trim();
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');
        const role = String(req.body.role || '');
        const specialty = String(req.body.specialty || '').trim();
        const secretCode = String(req.body.secretCode || '').trim();
        const agreedToTerms = req.body.agreedToTerms === true || req.body.agreedToTerms === 'true';

        if (!name || !email || !password || !role) {
            return res.status(400).json({ message: 'Please provide all required fields.' });
        }
        if (!['tenant', 'technician', 'admin'].includes(role)) {
            return res.status(400).json({ message: 'Please choose a valid account type.' });
        }
        if (name.length > 100) {
            return res.status(400).json({ message: 'Name is too long.' });
        }
        if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ message: 'Please enter a valid email address.' });
        }
        if (password.length < 6 || password.length > 200) {
            return res.status(400).json({ message: 'Your password must be at least 6 characters.' });
        }
        if (role === 'technician' && !CATEGORIES.includes(specialty)) {
            return res.status(400).json({ message: 'Please choose your specialty.' });
        }
        if (!agreedToTerms) {
            return res.status(400).json({ message: 'You must accept the Terms and Conditions to register.' });
        }

        if (tooManyRequests('register:' + req.ip, 20, 60 * 60 * 1000)) {
            return res.status(429).json({ message: 'Too many sign-ups from this connection. Please try again later.' });
        }

        // Staff accounts need the right code
        if (role === 'admin' || role === 'technician') {
            const label = role === 'admin' ? 'Admin' : 'Technician';
            if (!STAFF_CODES[role]) {
                return res.status(403).json({ message: `${label} sign-up is turned off. Please contact the site owner.` });
            }
            if (recentAttempts('code:' + req.ip, 60 * 60 * 1000) >= 10) {
                return res.status(429).json({ message: 'Too many wrong codes. Please try again in an hour.' });
            }
            if (!secretCode || !sameSecret(secretCode, STAFF_CODES[role])) {
                recordAttempt('code:' + req.ip);
                return res.status(403).json({ message: `Invalid ${label} security code.` });
            }
        }

        const existingUser = await User.findOne({ email });
        if (existingUser) {
            return res.status(400).json({ message: 'User already exists with this email address.' });
        }

        const hashedPassword = await bcrypt.hash(password, await bcrypt.genSalt(10));

        const newUser = new User({
            name,
            email,
            password: hashedPassword,
            role,
            specialty: role === 'technician' ? specialty : undefined,
            agreedToTerms
        });

        await newUser.save();
        notifyUsersChanged(newUser.role);

        res.status(201).json({ message: 'User registered successfully' });

    } catch (err) {
        console.error('Registration error:', err);
        res.status(500).json({ message: 'Something went wrong. Please try again.' });
    }
});

// LOGIN
app.post('/api/auth/login', async (req, res) => {
    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');

        if (!email || !password) {
            return res.status(400).json({ message: 'Email and password are required.' });
        }

        const fifteenMinutes = 15 * 60 * 1000;
        if (recentAttempts('login-fail:' + email, fifteenMinutes) >= 8 ||
            recentAttempts('login-fail-ip:' + req.ip, fifteenMinutes) >= 40) {
            return res.status(429).json({ message: 'Too many failed logins. Please wait 15 minutes, or reset your password.' });
        }

        const user = await User.findOne({ email });

        let isMatch = false;
        if (user && typeof user.password === 'string') {
            if (user.password.startsWith('$2')) {
                isMatch = await bcrypt.compare(password, user.password);
            } else if (sameSecret(password, user.password)) {
                // Very old account saved without scrambling: scramble it now.
                isMatch = true;
                user.password = await bcrypt.hash(password, await bcrypt.genSalt(10));
                await user.save({ validateBeforeSave: false });
            }
        }

        if (!isMatch) {
            recordAttempt('login-fail:' + email);
            recordAttempt('login-fail-ip:' + req.ip);
            // Same answer for a wrong email or a wrong password, so nobody can test which emails are registered.
            return res.status(400).json({ message: 'Incorrect email or password.' });
        }

        await startSession(req, res, user);

        res.status(200).json({ message: 'Login successful', user: publicUser(user) });

    } catch (err) {
        console.error('Login error:', err);
        res.status(500).json({ message: 'Something went wrong. Please try again.' });
    }
});

// WHO AM I (pages use this to check the login is still valid)
app.get('/api/auth/me', requireLogin(), (req, res) => {
    res.json({ user: publicUser(req.user) });
});

// LOGOUT
app.post('/api/auth/logout', async (req, res) => {
    try {
        const token = readCookie(req, SESSION_COOKIE);
        if (token) {
            const tokenHash = sha256(token);
            sessionCache.delete(tokenHash);
            await Session.deleteOne({ tokenHash });
        }
    } catch (err) {
        console.error('Logout error:', err);
    }
    setSessionCookie(req, res, '', 0);
    res.json({ message: 'Logged out.' });
});

// =====================================================
// FORGOT PASSWORD
// =====================================================

const RESET_LINK_MINUTES = 60;
const hashResetCode = (code) => sha256(code);

// The address put in reset emails. Set APP_URL to fix it; Render provides RENDER_EXTERNAL_URL itself.
// Falling back to the request's own address is only safe on your own computer.
function siteAddress(req) {
    const fixed = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
    if (fixed) return fixed.replace(/\/+$/, '');
    return `${req.protocol}://${req.get('host')}`;
}

// STEP 1: email a reset link
app.post('/api/auth/forgot-password', async (req, res) => {
    // Same answer whether or not the email has an account, so the form can't reveal who is registered.
    const genericReply = {
        message: "If that email is registered, we've sent a reset link. Check your inbox and spam folder."
    };

    try {
        const email = String(req.body.email || '').trim().toLowerCase();
        if (!email) {
            return res.status(400).json({ message: 'Please enter your email address.' });
        }

        if (tooManyRequests('ip:' + req.ip, 10, 15 * 60 * 1000) ||
            tooManyRequests('email:' + email, 3, 15 * 60 * 1000)) {
            return res.status(429).json({ message: 'Too many reset requests. Please wait 15 minutes and try again.' });
        }

        const user = await User.findOne({ email });
        if (!user) {
            return res.json(genericReply);
        }

        const code = crypto.randomBytes(32).toString('hex');
        user.resetPasswordHash = hashResetCode(code); // a new request replaces any older link
        user.resetPasswordExpires = new Date(Date.now() + RESET_LINK_MINUTES * 60 * 1000);
        await user.save({ validateBeforeSave: false });

        const link = `${siteAddress(req)}/reset-password.html?token=${code}`;

        try {
            await sendPasswordResetEmail({ to: user.email, name: user.name, link, minutes: RESET_LINK_MINUTES });
        } catch (mailErr) {
            console.error('Password reset email failed:', mailErr.message);
            return res.status(500).json({ message: "We couldn't send the reset email right now. Please try again later." });
        }

        res.json(genericReply);

    } catch (err) {
        console.error('Forgot password error:', err);
        res.status(500).json({ message: 'Something went wrong. Please try again.' });
    }
});

// STEP 2: check a reset link is still valid (used when the reset page opens)
app.get('/api/auth/reset-password/check', async (req, res) => {
    try {
        const code = String(req.query.token || '');
        const user = code && await User.findOne({
            resetPasswordHash: hashResetCode(code),
            resetPasswordExpires: { $gt: new Date() }
        });
        res.json({ valid: Boolean(user) });
    } catch (err) {
        console.error('Reset link check error:', err);
        res.status(500).json({ valid: false });
    }
});

// STEP 3: save the new password
app.post('/api/auth/reset-password', async (req, res) => {
    try {
        const code = String(req.body.token || '');
        const password = String(req.body.password || '');

        if (password.length < 6 || password.length > 200) {
            return res.status(400).json({ message: 'Your new password must be at least 6 characters.' });
        }

        const user = code && await User.findOne({
            resetPasswordHash: hashResetCode(code),
            resetPasswordExpires: { $gt: new Date() }
        });
        if (!user) {
            return res.status(400).json({ message: 'This reset link has expired or was already used. Please request a new one.' });
        }

        user.password = await bcrypt.hash(password, await bcrypt.genSalt(10));
        user.resetPasswordHash = undefined;   // the link only works once
        user.resetPasswordExpires = undefined;
        await user.save({ validateBeforeSave: false });

        // Log out every device that was logged in with the old password.
        await Session.deleteMany({ user: user._id });
        forgetCachedSessionsOf(user._id);

        res.json({ message: 'Password changed! You can now log in with your new password.' });

    } catch (err) {
        console.error('Reset password error:', err);
        res.status(500).json({ message: 'Something went wrong. Please try again.' });
    }
});

// =====================================================
// LIVE UPDATES (Server-Sent Events)
// Every open dashboard keeps one connection to /api/live.
// When a ticket changes, the server sends a short signal only to the
// people involved (its tenant, its technician, and admins), and their
// dashboards reload. No ticket details travel over this channel.
// =====================================================

const liveClients = new Set(); // { res, userId, role }

app.get('/api/live', requireLogin(), (req, res) => {
    res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no'
    });
    res.flushHeaders();
    res.write('retry: 3000\n\n'); // reconnect after 3 seconds if the connection drops
    res.write('event: hello\ndata: {}\n\n');

    const client = { res, userId: String(req.user._id), role: req.user.role };
    liveClients.add(client);
    req.on('close', () => liveClients.delete(client));
});

// Keep connections open through proxies (Render closes silent connections)
setInterval(() => {
    for (const client of liveClients) client.res.write(': ping\n\n');
}, 25000).unref();

function notifyUsersChanged(role) {
    const payload = JSON.stringify({ role: role || null, at: Date.now() });
    for (const client of liveClients) {
        if (client.role === 'admin') client.res.write(`event: users\ndata: ${payload}\n\n`);
    }
}

// ticket: the ticket after the change. alsoTell: other user ids to signal (e.g. a technician who was taken off it).
function notifyTicketsChanged(ticket, kind, alsoTell = []) {
    if (!ticket) return;
    const people = new Set([...ticketTenantIds(ticket), ...ticketTechnicianIds(ticket), ...alsoTell.map(String)]);
    const payload = JSON.stringify({ ticketId: String(ticket._id), kind, at: Date.now() });
    for (const client of liveClients) {
        if (client.role === 'admin' || people.has(client.userId)) {
            client.res.write(`event: tickets\ndata: ${payload}\n\n`);
        }
    }
}

// =====================================================
// TICKET ACCESS RULES
// Tenants: only their own tickets. Technicians: only tickets assigned to them.
// Admins: everything.
// =====================================================

const TECH_FIELDS = ['assignedTo', 'assignedTechnicianId', 'technicianId', 'technician'];
const idOf = (value) => (value && value._id ? String(value._id) : value ? String(value) : '');

function ticketTenantIds(ticket) {
    return [idOf(ticket.userId), idOf(ticket.tenantId)].filter(Boolean);
}
function ticketTechnicianIds(ticket) {
    return [...new Set(TECH_FIELDS.map((f) => idOf(ticket[f])).filter(Boolean))];
}
function canAccessTicket(ticket, user) {
    const me = String(user._id);
    if (user.role === 'admin') return true;
    if (user.role === 'technician') return ticketTechnicianIds(ticket).includes(me);
    return ticketTenantIds(ticket).includes(me);
}
function assignedToFilter(userId) {
    return { $or: TECH_FIELDS.map((f) => ({ [f]: userId })) };
}

// What each person may see of a ticket's chat: admins see everything;
// tenants and technicians don't see the admin's private notes to the other side.
function shapeTicket(ticket, user) {
    const t = typeof ticket.toObject === 'function' ? ticket.toObject() : { ...ticket };
    const updates = Array.isArray(t.updates) ? t.updates : [];
    t.updates = user.role === 'admin'
        ? updates
        : updates.filter((m) => !m.audience || m.audience === 'all' || m.audience === user.role);
    if (user.role !== 'admin') delete t.tenantEmail;
    return t;
}

const TECH_POPULATE = 'name role specialty';

async function findTicketFor(req, res) {
    if (!isObjectId(req.params.id)) {
        res.status(400).json({ message: 'Invalid ticket.' });
        return null;
    }
    const ticket = await Maintenance.findById(req.params.id);
    if (!ticket || !canAccessTicket(ticket, req.user)) {
        res.status(404).json({ message: 'Ticket not found.' });
        return null;
    }
    return ticket;
}

// =====================================================
// MAINTENANCE / TICKET ROUTES
// =====================================================

const CATEGORIES = ['Plumbing', 'Electrical', 'Appliance', 'Structural', 'Other'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Emergency'];
const STATUSES = ['Pending', 'In Progress', 'Resolved', 'Cancelled'];

// CREATE MAINTENANCE TICKET (the ticket always belongs to whoever is logged in)
app.post(['/api/tickets', '/api/maintenance'], requireLogin('tenant', 'admin'), async (req, res) => {
    try {
        const roomNo = String(req.body.roomNo || '').trim();
        const title = String(req.body.title || '').trim();
        const description = String(req.body.description || '').trim();
        const category = CATEGORIES.includes(req.body.category) ? req.body.category : 'Other';
        const priority = PRIORITIES.includes(req.body.priority) ? req.body.priority : 'Medium';

        if (!roomNo) return res.status(400).json({ message: 'Room No is required.' });
        if (!title) return res.status(400).json({ message: 'Issue title is required.' });
        if (!description) return res.status(400).json({ message: 'Description is required.' });
        if (roomNo.length > 20 || title.length > 150 || description.length > 3000) {
            return res.status(400).json({ message: 'Some details are too long. Please shorten them.' });
        }

        const newTicket = new Maintenance({
            userId: req.user._id,
            tenantName: req.user.name,
            tenantEmail: req.user.email,
            roomNo,
            title,
            category,
            priority,
            description,
            status: 'Pending'
        });

        await newTicket.save();
        notifyTicketsChanged(newTicket, 'created');

        res.status(201).json({
            message: 'Ticket created successfully',
            ticket: shapeTicket(newTicket, req.user)
        });

    } catch (err) {
        console.error('Create ticket error:', err);
        res.status(500).json({ message: 'Could not create the ticket. Please try again.' });
    }
});

// GET TICKETS (each person only gets the tickets they're allowed to see)
app.get(['/api/tickets', '/api/maintenance'], requireLogin(), async (req, res) => {
    try {
        let filter;
        if (req.user.role === 'admin') {
            const assignedTo = String(req.query.assignedTo || '');
            filter = assignedTo && isObjectId(assignedTo) ? assignedToFilter(assignedTo) : {};
        } else if (req.user.role === 'technician') {
            filter = assignedToFilter(req.user._id);
        } else {
            filter = { $or: [{ userId: req.user._id }, { tenantId: req.user._id }] };
        }

        const tickets = await Maintenance.find(filter)
            .populate('assignedTo', TECH_POPULATE)
            .populate('assignedTechnicianId', TECH_POPULATE)
            .sort({ createdAt: -1 });

        res.json(tickets.map((t) => shapeTicket(t, req.user)));

    } catch (err) {
        console.error('Fetch tickets error:', err);
        res.status(500).json({ message: 'Could not load tickets. Please try again.' });
    }
});

// GET TECHNICIAN'S ASSIGNED TASKS (technicians always get their own)
app.get(
    ['/api/maintenance/assigned/:technicianId', '/api/tickets/assigned/:technicianId'],
    requireLogin('technician', 'admin'),
    async (req, res) => {
        try {
            const technicianId = req.user.role === 'technician' ? req.user._id : req.params.technicianId;
            if (!isObjectId(technicianId)) {
                return res.status(400).json({ message: 'Invalid technician.' });
            }

            const tickets = await Maintenance.find(assignedToFilter(technicianId))
                .populate('assignedTo', TECH_POPULATE)
                .sort({ createdAt: -1 });

            res.json(tickets.map((t) => shapeTicket(t, req.user)));

        } catch (err) {
            console.error('Assigned tickets error:', err);
            res.status(500).json({ message: 'Could not load your tasks. Please try again.' });
        }
    }
);

// GET ALL TECHNICIANS (admins only)
app.get('/api/technicians', requireLogin('admin'), async (req, res) => {
    try {
        const technicians = await User.find({ role: 'technician' }).select('name email role specialty');
        res.json(technicians);
    } catch (err) {
        console.error('Technician fetch error:', err);
        res.status(500).json({ message: 'Could not load technicians.' });
    }
});

// SET A TECHNICIAN'S SPECIALTY (admins only)
app.put('/api/technicians/:id', requireLogin('admin'), async (req, res) => {
    try {
        const specialty = String(req.body.specialty || '');
        if (!isObjectId(req.params.id)) {
            return res.status(400).json({ message: 'Invalid technician.' });
        }
        if (!CATEGORIES.includes(specialty)) {
            return res.status(400).json({ message: 'Please choose a valid specialty.' });
        }
        const technician = await User.findOneAndUpdate(
            { _id: req.params.id, role: 'technician' },
            { $set: { specialty } },
            { returnDocument: 'after' }
        ).select('name email role specialty');
        if (!technician) {
            return res.status(404).json({ message: 'Technician not found.' });
        }
        forgetCachedSessionsOf(technician._id);
        notifyUsersChanged('technician');
        res.json(technician);
    } catch (err) {
        console.error('Set specialty error:', err);
        res.status(500).json({ message: 'Could not save the specialty. Please try again.' });
    }
});

// Puts a technician on a ticket (or takes them off with null). Returns the ids of anyone taken off.
async function setTechnician(ticket, technicianId) {
    const before = ticketTechnicianIds(ticket);
    if (!technicianId) {
        TECH_FIELDS.forEach((f) => { ticket[f] = null; });
        ticket.technicianName = '';
        return before;
    }
    const technician = await User.findOne({ _id: technicianId, role: 'technician' });
    if (!technician) return null;
    TECH_FIELDS.forEach((f) => { ticket[f] = technician._id; });
    ticket.technicianName = technician.name;
    return before.filter((id) => id !== String(technician._id));
}

// ASSIGN TECHNICIAN (admins only)
app.put(
    ['/api/maintenance/assign/:id', '/api/tickets/assign/:id'],
    requireLogin('admin'),
    async (req, res) => {
        try {
            const technicianId = req.body.technicianId ? String(req.body.technicianId) : '';
            if (!technicianId || !isObjectId(technicianId)) {
                return res.status(400).json({ message: 'Technician ID is required.' });
            }

            const ticket = await findTicketFor(req, res);
            if (!ticket) return;

            const removed = await setTechnician(ticket, technicianId);
            if (!removed) return res.status(404).json({ message: 'Technician not found.' });
            ticket.status = 'In Progress';
            await ticket.save();
            await ticket.populate('assignedTo', TECH_POPULATE);

            notifyTicketsChanged(ticket, 'assigned', removed);

            res.status(200).json({
                message: 'Technician assigned successfully.',
                ticket: shapeTicket(ticket, req.user)
            });

        } catch (err) {
            console.error('Assign technician error:', err);
            res.status(500).json({ message: 'Could not assign the technician. Please try again.' });
        }
    }
);

// SEND A CHAT MESSAGE ON A TICKET
// Tenant (own ticket), assigned technician, or admin. Admins can also send to one side only.
app.post(
    ['/api/tickets/:id/messages', '/api/maintenance/:id/messages', '/api/tickets/:id/updates', '/api/maintenance/:id/updates'],
    requireLogin(),
    async (req, res) => {
        try {
            const text = String(req.body.text || '').trim();
            if (!text) {
                return res.status(400).json({ message: 'Please write a message first.' });
            }
            if (text.length > 1000) {
                return res.status(400).json({ message: 'Messages can be at most 1000 characters.' });
            }
            if (tooManyRequests('msg:' + req.user._id, 30, 60 * 1000)) {
                return res.status(429).json({ message: "You're sending messages too quickly. Please wait a moment." });
            }

            const ticket = await findTicketFor(req, res);
            if (!ticket) return;

            let audience = 'all';
            if (req.user.role === 'admin' && ['tenant', 'technician'].includes(req.body.audience)) {
                audience = req.body.audience;
            }

            const message = {
                text,
                byId: req.user._id,
                byName: req.user.name,
                byRole: req.user.role,
                audience,
                createdAt: new Date()
            };

            const change = { $push: { updates: message } };
            if (req.user.role === 'technician') change.$set = { technicianMessage: text };

            const updatedTicket = await Maintenance.findByIdAndUpdate(ticket._id, change, { returnDocument: 'after' });

            notifyTicketsChanged(updatedTicket, 'message');

            res.status(201).json({ message: 'Message sent.', ticket: shapeTicket(updatedTicket, req.user) });

        } catch (err) {
            console.error('Chat message error:', err);
            res.status(500).json({ message: 'Could not send the message. Please try again.' });
        }
    }
);

// UPDATE STATUS (admin, or the technician assigned to the ticket)
app.put(
    ['/api/maintenance/update-status/:id', '/api/tickets/update-status/:id'],
    requireLogin('admin', 'technician'),
    async (req, res) => {
        try {
            const status = String(req.body.status || '');
            if (!STATUSES.includes(status)) {
                return res.status(400).json({ message: 'Invalid status.' });
            }

            const ticket = await findTicketFor(req, res);
            if (!ticket) return;

            ticket.status = status;
            await ticket.save();

            notifyTicketsChanged(ticket, 'status');
            res.json(shapeTicket(ticket, req.user));

        } catch (err) {
            console.error('Status update error:', err);
            res.status(500).json({ message: 'Could not update the status. Please try again.' });
        }
    }
);

// UPDATE TICKET (admins only; only these fields can be changed)
app.put(['/api/tickets/:id', '/api/maintenance/:id'], requireLogin('admin'), async (req, res) => {
    try {
        const ticket = await findTicketFor(req, res);
        if (!ticket) return;

        const body = req.body || {};
        let removed = [];

        if (body.status !== undefined) {
            if (!STATUSES.includes(body.status)) return res.status(400).json({ message: 'Invalid status.' });
            ticket.status = body.status;
        }
        if (body.priority !== undefined) {
            if (!PRIORITIES.includes(body.priority)) return res.status(400).json({ message: 'Invalid priority.' });
            ticket.priority = body.priority;
        }
        if (body.category !== undefined) {
            if (!CATEGORIES.includes(body.category)) return res.status(400).json({ message: 'Invalid category.' });
            ticket.category = body.category;
        }

        const techKeys = ['technicianId', 'assignedTechnicianId', 'assignedTo'];
        if (techKeys.some((k) => k in body)) {
            const wanted = techKeys.map((k) => body[k]).find((v) => v) || null;
            if (wanted && !isObjectId(wanted)) return res.status(400).json({ message: 'Invalid technician.' });
            removed = await setTechnician(ticket, wanted ? String(wanted) : null);
            if (!removed) return res.status(404).json({ message: 'Technician not found.' });
        }

        await ticket.save();
        await ticket.populate('assignedTo', TECH_POPULATE);

        notifyTicketsChanged(ticket, 'updated', removed);
        res.json(shapeTicket(ticket, req.user));

    } catch (err) {
        console.error('Update ticket error:', err);
        res.status(500).json({ message: 'Could not update the ticket. Please try again.' });
    }
});

// =====================================================
// FRONTEND ROUTING
// =====================================================

// Unknown API address
app.use('/api', (req, res) => {
    res.status(404).json({ message: 'Not found.' });
});

// Any other unknown page goes to the login page
app.use((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(404).end();
    res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

// Errors (bad JSON, too-large requests...): short message, no internal details
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error('Unexpected error:', err);
    res.status(status).json({ message: status === 413 ? 'That request is too large.' : status < 500 ? 'Bad request.' : 'Something went wrong.' });
});

// =====================================================
// START SERVER
// =====================================================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Password reset emails: ${mailMode() === 'test' ? 'TEST MODE (links are printed here, not emailed)' : mailMode()}`);
});
