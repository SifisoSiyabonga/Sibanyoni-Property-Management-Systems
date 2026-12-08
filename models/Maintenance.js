const mongoose = require('mongoose');

const maintenanceSchema = new mongoose.Schema(
    {
        // ==========================================
        // TENANT INFORMATION
        // ==========================================

        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            required: true
        },

        tenantId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User'
        },

        tenantName: {
            type: String,
            trim: true
        },

        tenantEmail: {
            type: String,
            trim: true,
            lowercase: true
        },

        // ==========================================
        // ROOM NUMBER
        // ==========================================

        roomNo: {
            type: String,
            required: true,
            trim: true
        },

        // ==========================================
        // MAINTENANCE DETAILS
        // ==========================================

        title: {
            type: String,
            required: true,
            trim: true
        },

        category: {
            type: String,
            enum: [
                'Plumbing',
                'Electrical',
                'Appliance',
                'Structural',
                'Other'
            ],
            default: 'Other'
        },

        priority: {
            type: String,
            enum: [
                'Low',
                'Medium',
                'High',
                'Emergency'
            ],
            default: 'Medium'
        },

        description: {
            type: String,
            required: true,
            trim: true
        },

        // ==========================================
        // TICKET STATUS
        // ==========================================

        status: {
            type: String,
            enum: [
                'Pending',
                'In Progress',
                'Resolved',
                'Cancelled'
            ],
            default: 'Pending'
        },

        // ==========================================
        // TECHNICIAN ASSIGNMENT
        // ==========================================

        assignedTo: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        assignedTechnicianId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        technicianId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        technician: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'User',
            default: null
        },

        technicianName: {
            type: String,
            trim: true,
            default: ''
        },

        // ==========================================
        // TECHNICIAN UPDATES FOR THE TENANT
        // ==========================================

        // Latest message (shown first on the tenant dashboard)
        technicianMessage: {
            type: String,
            trim: true,
            default: ''
        },

        // The ticket's chat between tenant, technician and admin, oldest first
        updates: [
            {
                text: { type: String, required: true, trim: true, maxlength: 1000 },
                byId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
                byName: { type: String, trim: true, default: '' },
                // Who wrote it (older messages without this were written by the technician)
                byRole: { type: String, enum: ['tenant', 'technician', 'admin'], default: 'technician' },
                // Who can read it: everyone on the ticket, or (admin messages only) just one side
                audience: { type: String, enum: ['all', 'tenant', 'technician'], default: 'all' },
                createdAt: { type: Date, default: Date.now }
            }
        ]
    },

    {
        timestamps: true
    }
);

module.exports =
    mongoose.model(
        'Maintenance',
        maintenanceSchema
    );