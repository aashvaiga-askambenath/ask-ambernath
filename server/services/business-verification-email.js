const nodemailer = require('nodemailer');

const EMAIL_BATCH_SIZE = 50;

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character]);
}

async function listActiveVerifiedEmails(client) {
  const activeProfileIds = new Set();
  const pageSize = 1000;

  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await client.from('profiles')
      .select('id').eq('is_active', true).range(offset, offset + pageSize - 1);
    if (error) throw error;
    if (!data?.length) break;
    for (const profile of data) activeProfileIds.add(profile.id);
    if (data.length < pageSize) break;
  }

  const emails = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await client.auth.admin.listUsers({ page, perPage: pageSize });
    if (error) throw error;
    const users = data.users || [];
    for (const user of users) {
      if (user.email_confirmed_at && user.email && activeProfileIds.has(user.id)) emails.push(user.email);
    }
    if (users.length < pageSize) break;
  }
  return [...new Set(emails)];
}

function createBusinessVerificationMailer({ gmailUser, gmailAppPassword, appUrl, transportFactory = nodemailer.createTransport }) {
  if (!gmailUser && !gmailAppPassword) return null;
  if (!gmailUser || !gmailAppPassword) {
    throw new Error('GMAIL_USER and GMAIL_APP_PASSWORD must be configured together');
  }

  const transport = transportFactory({
    service: 'gmail',
    auth: { user: gmailUser, pass: gmailAppPassword.replace(/\s+/g, '') },
  });

  return async (client, business) => {
    const recipients = await listActiveVerifiedEmails(client);
    if (!recipients.length) return { status: 'no_recipients', recipients: 0, sent: 0 };

    const businessName = String(business.name);
    const businessUrl = `${appUrl.replace(/\/+$/, '')}/business/${encodeURIComponent(business.slug)}`;
    const text = [
      'Hello,',
      '',
      `Good news! ${businessName} is now verified on Ask Ambernath.`,
      'Discover the business and explore its services here:',
      businessUrl,
      '',
      'Thank you for supporting local businesses in Ambernath.',
      'Ask Ambernath',
    ].join('\n');
    const html = [
      '<p>Hello,</p>',
      `<p>Good news! <strong>${escapeHtml(businessName)}</strong> is now verified on Ask Ambernath.</p>`,
      '<p>Discover the business and explore its services:</p>',
      `<p><a href="${escapeHtml(businessUrl)}">Explore ${escapeHtml(businessName)} on Ask Ambernath</a></p>`,
      '<p>Thank you for supporting local businesses in Ambernath.</p>',
      '<p>Ask Ambernath</p>',
    ].join('');

    let sent = 0;
    let failed = 0;
    for (let offset = 0; offset < recipients.length; offset += EMAIL_BATCH_SIZE) {
      const bcc = recipients.slice(offset, offset + EMAIL_BATCH_SIZE);
      try {
        const info = await transport.sendMail({
          from: { name: 'Ask Ambernath', address: gmailUser },
          to: gmailUser,
          bcc,
          subject: `${businessName} is now verified on Ask Ambernath`,
          text,
          html,
        });
        const accepted = info?.accepted
          ? new Set(info.accepted.map((recipient) => {
            const email = typeof recipient === 'string' ? recipient : recipient?.address;
            return typeof email === 'string' ? email.toLowerCase() : '';
          }))
          : null;
        const acceptedCount = accepted
          ? bcc.filter((email) => accepted.has(email.toLowerCase())).length
          : bcc.length;
        sent += acceptedCount;
        failed += bcc.length - acceptedCount;
      } catch (error) {
        failed += bcc.length;
        console.error(JSON.stringify({
          level: 'error',
          message: 'Business verification announcement email failed',
          batch: Math.floor(offset / EMAIL_BATCH_SIZE) + 1,
          errorCode: error.code || 'SMTP_SEND_FAILED',
        }));
      }
    }
    return { status: failed ? (sent ? 'partial' : 'failed') : 'sent', recipients: recipients.length, sent };
  };
}

module.exports = { createBusinessVerificationMailer, listActiveVerifiedEmails };
