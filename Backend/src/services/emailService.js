
import "dotenv/config";

import { brevoRequest } from './brevoTransport.js';
import { reserveEssentialUsage, finishUsage } from './emailQuotaService.js';

export async function postBrevoEmail(emailData, apiKey) {
  const units = ['to', 'cc', 'bcc'].reduce((n, key) => n + (emailData[key]?.length ?? 0), 0);
  const usage = await reserveEssentialUsage(Math.max(1, units));
  try {
    const response = await brevoRequest('/smtp/email', { method: 'POST', body: emailData, apiKey });
    await finishUsage(usage?.id, response.ok ? 'ACCEPTED' : response.status >= 500 ? 'UNKNOWN' : 'REJECTED');
    return response;
  } catch {
    await finishUsage(usage?.id, 'UNKNOWN');
    throw new Error('Email provider unavailable');
  }
}

/**
 * Sends a customer email verification OTP using Brevo.
 *
 * @param {string} recipientEmail - Customer's email address
 * @param {string} otp - Six-digit verification code
 */
export async function sendVerificationEmail(recipientEmail, otp, recoveryToken = null) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || "Fixly";

  if (!apiKey || !senderEmail) {
    throw new Error("Verification email service is not configured");
  }

  const emailData = {
    sender: {
      name: senderName,
      email: senderEmail,
    },
    to: [
      {
        email: recipientEmail,
      },
    ],
    subject: "Verify your Fixly account",
    htmlContent: `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 24px;">
        <h2>Welcome to Fixly!</h2>

        <p>Thank you for creating your Fixly account.</p>

        <p>Use the verification code below to verify your email address:</p>

        <h1 style="font-size: 32px; letter-spacing: 6px; color: #2563eb;">
          ${otp}
        </h1>

        <p>This code will expire in <strong>5 minutes</strong>.</p>

        <p>If you didn't create a Fixly account, you can ignore this email.</p>

        ${recoveryToken ? `<p>To resume on another device, enter this recovery secret: <strong>${recoveryToken}</strong>. It expires in 5 minutes. Set a new password before verifying.</p>` : ""}
        <p>Regards,<br />The Fixly Team</p>
      </div>
    `,
    textContent: `Your Fixly verification code is ${otp}. It expires in 5 minutes.${recoveryToken ? ` To resume on another device, enter this recovery secret: ${recoveryToken}. It expires in 5 minutes. Set a new password before verifying.` : ""}`,
  };

  const response = await postBrevoEmail(emailData, apiKey);

  if (!response.ok) {
    console.error("Brevo email delivery failed:", response.status);
    throw new Error("Unable to send verification email");
  }

  return true;
}

/**
 * Send a password recovery OTP using Brevo.
 */
export async function sendPasswordResetEmail(recipientEmail, otp) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || "Fixly";

  if (!apiKey || !senderEmail) {
    throw new Error("Password reset email service is not configured");
  }

  const emailData = {
    sender: {
      name: senderName,
      email: senderEmail,
    },
    to: [{ email: recipientEmail }],
    subject: "Reset your Fixly password",
    htmlContent: `
      <div style="font-family: Arial, sans-serif; max-width: 500px; margin: auto; padding: 24px;">
        <h2>Fixly Password Recovery</h2>

        <p>We received a request to reset your Fixly account password.</p>

        <p>Use the verification code below:</p>

        <h1 style="font-size: 32px; letter-spacing: 6px; color: #2563eb;">
          ${otp}
        </h1>

        <p>This code expires in <strong>5 minutes</strong>.</p>

        <p>If you did not request a password reset, you can ignore this email.</p>

        <p>Regards,<br />The Fixly Team</p>
      </div>
    `,
    textContent: `Your Fixly password reset code is ${otp}. It expires in 5 minutes.`,
  };

  const response = await postBrevoEmail(emailData, apiKey);

  if (!response.ok) {
    console.error(
      "Brevo password reset email failed:",
      response.status
    );

    throw new Error("Unable to send password reset email");
  }

  return true;
}