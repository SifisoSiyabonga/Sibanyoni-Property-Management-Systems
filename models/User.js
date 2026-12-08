const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
    name: { type: String, required: true },
    email: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    role: { type: String, enum: ['tenant', 'technician', 'admin'], default: 'tenant' },
    specialty: { type: String, trim: true, default: undefined },
    // Forgot password: a scrambled (SHA-256) copy of the emailed reset code and when it stops working
    resetPasswordHash: { type: String, default: undefined },
    resetPasswordExpires: { type: Date, default: undefined }
}, { timestamps: true });

module.exports = mongoose.model('User', userSchema);
