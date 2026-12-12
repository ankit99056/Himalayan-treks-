/*
  Himalayan Treks: keep every booking in this Google Sheet (in your Google Drive).
  The website sends each new booking, payment, cancellation and change here.
  Setup is in README.txt in this folder.
*/
var SECRET = 'change-this-secret';   // must be the same as SHEET_WEBHOOK_SECRET on your host
var SHEET_NAME = 'Bookings';
var CUST_SHEET = 'Customers';
var CUST_HEAD = ['id','created_at','name','phone','email'];
var HEAD = ['id','created_at','updated_at','event','status','name','phone','email','trek','month','start_date','people','travellers','emergency_name','emergency_phone','medical','message','pay_status','pay_method','pay_ref','pay_amount','pay_at','terms_version','admin_note'];

function tab_(name, head) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.appendRow(head);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, head.length).setFontWeight('bold');
  }
  sh.getRange(1, 1, sh.getMaxRows(), head.length).setNumberFormat('@'); // keep phone numbers and IDs as text
  return sh;
}
function sheet_() { return tab_(SHEET_NAME, HEAD); }

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return out_({ ok: false, error: 'bad secret' });
    if (d.customer) {
      var c = d.customer, cs = tab_(CUST_SHEET, CUST_HEAD), cl = cs.getLastRow();
      var cids = cl > 1 ? cs.getRange(2, 1, cl - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
      var crow = CUST_HEAD.map(function (h) { return c[h] === undefined || c[h] === null ? '' : String(c[h]); });
      var ci = cids.indexOf(String(c.id));
      if (ci >= 0) cs.getRange(ci + 2, 1, 1, CUST_HEAD.length).setValues([crow]); else cs.appendRow(crow);
      return out_({ ok: true });
    }
    var b = d.booking || {};
    if (!b.id) return out_({ ok: false, error: 'no id' });
    var sh = sheet_();
    var row = HEAD.map(function (h) { return b[h] === undefined || b[h] === null ? '' : String(b[h]); });
    var last = sh.getLastRow();
    var ids = last > 1 ? sh.getRange(2, 1, last - 1, 1).getValues().map(function (r) { return String(r[0]); }) : [];
    var i = ids.indexOf(String(b.id));
    if (i >= 0) sh.getRange(i + 2, 1, 1, HEAD.length).setValues([row]);   // update the same booking
    else sh.appendRow(row);                                                // or add a new one
    return out_({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function doGet() { return out_({ ok: true, service: 'Himalayan Treks bookings sheet' }); }
