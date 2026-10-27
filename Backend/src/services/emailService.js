
import "dotenv/config";

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

/**
 * Sends a customer email verification OTP using Brevo.
 *
 * @param {string} recipientEmail - Customer's email address
 * @param {string} otp - Six-digit verification code
 */
export async function sendVerificationEmail(recipientEmail, otp) {
  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || "Fixly";

  if (!apiKey || !senderEmail) {
    console.log('\n======================================================');
    console.log(`[DEV OTP] Brevo credentials not configured in .env`);
    console.log(`Verification code for ${recipientEmail}: ${otp}`);
    console.log('======================================================\n');
    return true;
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

        <p>Regards,<br />The Fixly Team</p>
      </div>
    `,
    textContent: `Your Fixly verification code is ${otp}. It expires in 5 minutes.`,
  };

  const response = await fetch(BREVO_API_URL, {
    method: "POST",
    headers: {
      "accept": "application/json",
      "api-key": apiKey,
      "content-type": "application/json",
    },
    body: JSON.stringify(emailData),
    signal: AbortSignal.timeout(10000),
  });

 
if (!response.ok) {
  const errorBody = await response.text();

  console.error(
    "Brevo email delivery failed:",
    response.status,
    errorBody
  );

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

  // Development fallback when Brevo is not configured.
  if (!apiKey || !senderEmail) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Password reset email service is not configured");
    }

    console.log("\n==========================================");
    console.log("[DEV PASSWORD RESET OTP]");
    console.log(`Email: ${recipientEmail}`);
    console.log(`OTP: ${otp}`);
    console.log("==========================================\n");

    return true;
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

  const response = await fetch(
    "https://api.brevo.com/v3/smtp/email",
    {
      method: "POST",
      headers: {
        accept: "application/json",
        "api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify(emailData),
      signal: AbortSignal.timeout(10000),
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();

    console.error(
      "Brevo password reset email failed:",
      response.status,
      errorBody
    );

    throw new Error("Unable to send password reset email");
  }

  return true;
}