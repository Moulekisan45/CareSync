const TEMPLATES = {
  en: {
    APPOINTMENT_CONFIRMED: {
      title: 'Appointment Confirmed',
      message: (d) => `Your appointment with ${d.doctorName} on ${d.date} at ${d.timeSlot} is confirmed.`
    },
    REMINDER_24H: {
      title: 'Appointment Reminder (24 Hours)',
      message: (d) => `Reminder: You have an appointment with ${d.doctorName} tomorrow (${d.date}) at ${d.timeSlot}.`
    },
    REMINDER_2H: {
      title: 'Appointment Reminder (2 Hours)',
      message: (d) => `Reminder: Your consultation with ${d.doctorName} is in 2 hours (${d.date} at ${d.timeSlot}). Please arrive 15 minutes early for check-in.`
    },
    APPOINTMENT_CANCELLED: {
      title: 'Appointment Cancelled',
      message: (d) => `Your appointment with ${d.doctorName} on ${d.date} at ${d.timeSlot} has been cancelled. ${d.reason || ''}`.trim()
    },
    WAITLIST_OFFER: {
      title: 'Slot Available — 10 Min Hold',
      message: (d) => `A slot with ${d.doctorName} on ${d.date} at ${d.timeSlot} is now available! Please accept within 10 minutes before it is offered to the next patient.`
    },
    WAITLIST_EXPIRED: {
      title: 'Waiting List Offer Expired',
      message: (d) => `Your 10-minute reservation for ${d.doctorName} on ${d.date} at ${d.timeSlot} has expired.`
    },
    CONSULTATION_DELAY: {
      title: 'Consultation Delay Notice',
      message: (d) => `Your appointment with ${d.doctorName} (original: ${d.originalSlot}) is estimated to be delayed by ~${d.delayMins} mins. Revised estimate: ${d.estimatedSlot}.${d.overflow ? ' Schedule overflow detected; alternative slots are available.' : ''}`
    },
    EMERGENCY_QUEUE_DELAY: {
      title: 'OPD Queue Delay Alert',
      message: (d) => `Due to an urgent clinical priority in ${d.departmentName || 'the clinic'}, routine consultations are paused/adjusted. Your revised estimated wait is ~${d.waitMins} mins.`
    },
    DOCTOR_LEAVE: {
      title: 'Doctor Leave & Reschedule Offer',
      message: (d) => `${d.doctorName} is unavailable on ${d.date}. Alternative slot options have been prepared for your confirmation.`
    },
    RESCHEDULE_CONFIRMED: {
      title: 'Appointment Rescheduled',
      message: (d) => `Your appointment has been rescheduled to ${d.doctorName} on ${d.date} at ${d.timeSlot}.`
    },
    REFERRAL_CREATED: {
      title: 'Specialist Referral Issued',
      message: (d) => `You have been referred to ${d.departmentName} for follow-up evaluation. You may book an appointment using your referral.`
    },
    RECOMMENDATION_UPDATED: {
      title: 'Pre-Consultation Instructions Updated',
      message: (d) => `${d.doctorName} added/updated preparation notes or report requirements for your visit on ${d.date}.`
    },
    PAYMENT_UPDATE: {
      title: 'Payment Status Updated',
      message: (d) => `Payment status for appointment #${d.appointmentId} is now ${d.status} (Amount: INR ${d.amount}).`
    }
  },
  ta: {
    APPOINTMENT_CONFIRMED: {
      title: 'மருத்துவ சந்திப்பு உறுதி செய்யப்பட்டது',
      message: (d) => `${d.date} அன்று ${d.timeSlot} மணிக்கு ${d.doctorName} உடனான உங்கள் சந்திப்பு உறுதி செய்யப்பட்டது.`
    },
    REMINDER_24H: {
      title: 'சந்திப்பு நினைவூட்டல் (24 மணி நேரம்)',
      message: (d) => `நினைவூட்டல்: நாளை (${d.date}) ${d.timeSlot} மணிக்கு ${d.doctorName} உடனான சந்திப்பு உள்ளது.`
    },
    REMINDER_2H: {
      title: 'சந்திப்பு நினைவூட்டல் (2 மணி நேரம்)',
      message: (d) => `நினைவூட்டல்: ${d.doctorName} உடனான சந்திப்பு இன்னும் 2 மணி நேரத்தில் (${d.timeSlot}) உள்ளது. 15 நிமிடம் முன்னதாக வருகை தரவும்.`
    },
    APPOINTMENT_CANCELLED: {
      title: 'சந்திப்பு ரத்து செய்யப்பட்டது',
      message: (d) => `${d.date} (${d.timeSlot}) அன்று ${d.doctorName} உடனான சந்திப்பு ரத்து செய்யப்பட்டது.`
    },
    WAITLIST_OFFER: {
      title: 'காலி இடம் உள்ளது — 10 நிமிட சலுகை',
      message: (d) => `${d.date} அன்று ${d.timeSlot} மணிக்கு ${d.doctorName} சந்திப்பு காலி உள்ளது. 10 நிமிடங்களுக்குள் உறுதிப்படுத்தவும்.`
    },
    WAITLIST_EXPIRED: {
      title: 'காத்திருப்பு பட்டியல் சலுகை காலாவதியானது',
      message: (d) => `${d.date} (${d.timeSlot}) ${d.doctorName} சந்திப்புக்கான 10 நிமிட சலுகை முடிந்துவிட்டது.`
    },
    CONSULTATION_DELAY: {
      title: 'மருத்துவ ஆலோசனை தாமத அறிவிப்பு',
      message: (d) => `${d.doctorName} சந்திப்பு (முதல் நேரம்: ${d.originalSlot}) சுமார் ${d.delayMins} நிமிடங்கள் தாமதமாகும். புதிய நேரம்: ${d.estimatedSlot}.`
    },
    EMERGENCY_QUEUE_DELAY: {
      title: 'அவசர சிகிச்சை வரிசை மாற்றம்',
      message: (d) => `அவசர மருத்துவ முன்னுரிமை காரணமாக வரிசை நேரம் மாற்றப்பட்டுள்ளது. உங்கள் எதிர்பார்க்கப்படும் காத்திருப்பு நேரம் சுமார் ${d.waitMins} நிமிடங்கள்.`
    },
    DOCTOR_LEAVE: {
      title: 'மருத்துவர் விடுப்பு & மாற்று நேரம்',
      message: (d) => `${d.date} அன்று ${d.doctorName} விடுப்பில் உள்ளார். மாற்று சந்திப்பு நேரங்கள் உங்கள் ஒப்புதலுக்காக வழங்கப்பட்டுள்ளன.`
    },
    RESCHEDULE_CONFIRMED: {
      title: 'சந்திப்பு மாற்றப்பட்டது',
      message: (d) => `உங்கள் சந்திப்பு ${d.date} அன்று ${d.timeSlot} மணிக்கு ${d.doctorName} உடன் மாற்றப்பட்டுள்ளது.`
    },
    REFERRAL_CREATED: {
      title: 'சிறப்பு மருத்துவர் பரிந்துரை',
      message: (d) => `${d.departmentName} துறைக்கு நீங்கள் பரிந்துரைக்கப்பட்டுள்ளீர்கள். இந்த பரிந்துரை மூலம் சந்திப்பு பதிவு செய்யலாம்.`
    },
    RECOMMENDATION_UPDATED: {
      title: 'ஆலோசனைக்கு முந்தைய வழிகாட்டுதல்',
      message: (d) => `${d.date} சந்திப்புக்கான தயாரிப்பு குறிப்புகள் / பரிசோதனை அறிவுரைகளை ${d.doctorName} பதிவிட்டுள்ளார்.`
    },
    PAYMENT_UPDATE: {
      title: 'கட்டண நிலை தகவல்',
      message: (d) => `சந்திப்பு #${d.appointmentId} கட்டண நிலை: ${d.status} (தொகை: ₹${d.amount}).`
    }
  }
};

function renderNotification(type, language = 'en', data = {}) {
  if(type.startsWith('CARE_')){
    const names={report:['Report available','அறிக்கை தயார்'],collection:['Collection update','மருந்து விவரம்'],dispensed:['Collection updated','மருந்து விவரம்'],due:['Booking reminder','முன்பதிவு நினைவூட்டல்'],plan:['Return visit','மறு சந்திப்பு'],missed:['Visit update','சந்திப்பு விவரம்']};
    return {title:names[type.slice(5)][language==='ta'?1:0],message:language==='ta'?'விவரங்களைப் பார்க்க உள்நுழையவும்.':'Sign in to view the update.'};
  }
  const langPack = TEMPLATES[language] || TEMPLATES.en;
  const tpl = langPack[type] || TEMPLATES.en[type];
  if (!tpl) {
    return { title: type, message: JSON.stringify(data) };
  }
  return {
    title: tpl.title,
    message: typeof tpl.message === 'function' ? tpl.message(data) : tpl.message
  };
}

module.exports = { renderNotification, TEMPLATES };
