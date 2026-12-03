const express = require('express');
const { getDB } = require('../db/database');
const { authenticateToken, authorizeRole, requirePatientFamilyMember } = require('../middleware/auth');
const { joinWaitlist, respondToOffer } = require('../services/waitlistService');

const router = express.Router();

// POST /api/waitlist - Join waiting list for occupied slot
router.post('/', authenticateToken, authorizeRole('patient'), (req, res, next) => {
  try {
    const { doctor_id, appointment_date, time_slot, family_member_id, symptoms } = req.body;
    if (!doctor_id || !appointment_date || !time_slot) {
      return res.status(400).json({ error: 'doctor_id, appointment_date, and time_slot are required.' });
    }
    requirePatientFamilyMember(getDB(), req.user.id, family_member_id);
    const result = joinWaitlist({
      doctorId: Number(doctor_id),
      dateStr: appointment_date,
      timeSlot: time_slot,
      patientId: req.user.id,
      familyMemberId: family_member_id || null,
      symptoms: symptoms || null
    });
    if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
    res.status(201).json({ message: 'Added to FIFO waiting list.', ...result });
  } catch (err) {
    next(err);
  }
});

// GET /api/waitlist - Get patient's waiting list entries
router.get('/', authenticateToken, authorizeRole('patient'), (req, res) => {
  const db = getDB();
  const entries = db.prepare(`
    SELECT wl.*, u.name as doctor_name, dp.specialization, dp.consultation_fee,
           fm.name AS family_member_name
    FROM waiting_list wl
    JOIN doctor_profiles dp ON wl.doctor_id = dp.id
    JOIN users u ON dp.user_id = u.id
    LEFT JOIN family_members fm ON fm.id = wl.family_member_id AND fm.primary_user_id = wl.patient_id
    WHERE wl.patient_id = ?
    ORDER BY wl.created_at DESC
  `).all(req.user.id);
  res.json({ waiting_list: entries });
});

// POST /api/waitlist/:id/respond - Accept or reject a 10-minute reservation offer
router.post('/:id/respond', authenticateToken, authorizeRole('patient'), (req, res, next) => {
  try {
    const { action, payment_mode = 'FREE' } = req.body;
    if (!['accept', 'reject'].includes(action)) {
      return res.status(400).json({ error: "action must be 'accept' or 'reject'." });
    }
    const result = respondToOffer({
      waitlistId: Number(req.params.id),
      patientId: req.user.id,
      action,
      paymentMode: payment_mode
    });
    if (result.error) return res.status(result.statusCode || 400).json({ error: result.error });
    res.json(result);
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed')) {
      return res.status(409).json({ error: 'Slot is already booked.' });
    }
    next(err);
  }
});

module.exports = router;
