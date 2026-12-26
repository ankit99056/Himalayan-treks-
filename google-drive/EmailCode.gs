/*
  Himalayan Treks: send the sign up / password reset code from YOUR Gmail.
  Free, no domain needed. Gmail allows about 100 of these emails per day.
  Setup is in EMAIL-OTP-SETUP.txt in this folder.
*/
var SECRET = 'change-this-secret';   // must be the same as EMAIL_WEBHOOK_SECRET on your host

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  try {
    var d = JSON.parse(e.postData.contents);
    if (!SECRET || SECRET === 'change-this-secret' || d.secret !== SECRET) return out_({ ok: false, error: 'bad secret' });
    var to = String(d.to || '');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) return out_({ ok: false, error: 'bad email' });
    MailApp.sendEmail({ to: to, subject: String(d.subject || 'Your Himalayan Treks code').slice(0, 120), body: String(d.text || '').slice(0, 1000), name: 'Himalayan Treks' });
    return out_({ ok: true });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  }
}
function doGet() { return out_({ ok: true, note: 'Himalayan Treks email sender is running.' }); }
