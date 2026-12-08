// Sends emails for the site (currently: password reset links).
//
// Picks the first option that is set up in the environment (.env locally, Environment on Render):
//   1. Brevo email service (works on Render's free plan):  BREVO_API_KEY, MAIL_FROM, MAIL_FROM_NAME
//   2. A normal mail server, e.g. Gmail (not on Render free): SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM
//   3. Test mode (nothing set up, on your own computer only): the email is printed in the server terminal.

const nodemailer = require('nodemailer');

const FROM_EMAIL = process.env.MAIL_FROM || process.env.SMTP_USER || '';
const FROM_NAME = process.env.MAIL_FROM_NAME || 'Sibanyoni Rentals';

function mailMode() {
    if (process.env.BREVO_API_KEY && FROM_EMAIL) return 'brevo';
    if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) return 'smtp';
    return 'test';
}

async function sendWithBrevo({ to, toName, subject, html, text }) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
            'api-key': process.env.BREVO_API_KEY,
            'Content-Type': 'application/json',
            Accept: 'application/json'
        },
        body: JSON.stringify({
            sender: { name: FROM_NAME, email: FROM_EMAIL },
            to: [{ email: to, name: toName || to }],
            subject,
            htmlContent: html,
            textContent: text
        })
    });
    if (!res.ok) {
        throw new Error('Brevo send failed (' + res.status + '): ' + (await res.text()).slice(0, 300));
    }
}

let smtpTransport = null;
async function sendWithSmtp({ to, subject, html, text }) {
    if (!smtpTransport) {
        const port = Number(process.env.SMTP_PORT || 587);
        smtpTransport = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port,
            secure: port === 465,
            auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        });
    }
    await smtpTransport.sendMail({ from: `"${FROM_NAME}" <${FROM_EMAIL}>`, to, subject, html, text });
}

async function sendMail(message) {
    const mode = mailMode();
    if (mode === 'brevo') return sendWithBrevo(message);
    if (mode === 'smtp') return sendWithSmtp(message);

    if (process.env.RENDER) {
        // Never fall back to printing reset links on the live site.
        throw new Error('No email service set up. Add BREVO_API_KEY and MAIL_FROM in Render > Environment.');
    }
    console.log('\n================ TEST MODE: email not sent ================');
    console.log('To:      ' + message.to);
    console.log('Subject: ' + message.subject);
    console.log(message.text);
    console.log('===========================================================\n');
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function sendPasswordResetEmail({ to, name, link, minutes }) {
    const safeName = escapeHtml(name || 'there');
    const subject = 'Reset your Sibanyoni Rentals password';
    const text =
        `Hi ${name || 'there'},\n\n` +
        `Someone asked to reset the password for your Sibanyoni Rentals account.\n\n` +
        `Open this link to choose a new password (it works for ${minutes} minutes, once):\n${link}\n\n` +
        `If this wasn't you, ignore this email. Your password stays the same.\n`;
    const html = `
<div style="font-family:Arial,sans-serif;background:#f4f6f9;padding:24px">
  <div style="max-width:460px;margin:0 auto;background:#fff;border-radius:8px;padding:28px;color:#333">
    <h2 style="margin:0 0 12px;color:#0056b3">Sibanyoni Rentals</h2>
    <p>Hi ${safeName},</p>
    <p>Someone asked to reset the password for your Sibanyoni Rentals account.</p>
    <p style="text-align:center;margin:28px 0">
      <a href="${escapeHtml(link)}" style="background:#0056b3;color:#fff;text-decoration:none;padding:12px 22px;border-radius:6px;font-weight:bold;display:inline-block">Reset my password</a>
    </p>
    <p style="font-size:13px;color:#666">This link works for ${minutes} minutes and can only be used once.</p>
    <p style="font-size:13px;color:#666">If this wasn't you, ignore this email. Your password stays the same.</p>
  </div>
</div>`;
    await sendMail({ to, toName: name, subject, html, text });
}

module.exports = { sendPasswordResetEmail, mailMode };
