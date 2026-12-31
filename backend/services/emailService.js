const axios = require("axios");

const sendEmail = async ({ to, subject, text, html }) => {
  if (!process.env.RESEND_API_KEY) {
    return { delivered: false, reason: "Email delivery is not configured" };
  }
  if (!process.env.EMAIL_FROM) {
    return { delivered: false, reason: "EMAIL_FROM is not configured" };
  }

  await axios.post(
    "https://api.resend.com/emails",
    { from: process.env.EMAIL_FROM, to: [to], subject, text, html },
    {
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      timeout: 10000,
    }
  );
  return { delivered: true };
};

module.exports = { sendEmail };
