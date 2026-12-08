const mongoose = require('mongoose');

// One row per logged-in device. The browser keeps a random code in a secure cookie;
// only a scrambled (SHA-256) copy of that code is stored here, so a database leak
// does not let anyone log in. Rows are removed automatically when they expire.
const sessionSchema = new mongoose.Schema({
    tokenHash: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    expiresAt: { type: Date, required: true }
}, { timestamps: true });

sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('Session', sessionSchema);
