Keep all bookings in your Google Drive (Google Sheet)

Your live data stays in Supabase (fast and safe). This adds a second copy: every new booking, payment,
cancellation and change is also written to a Google Sheet in your Drive, one row per booking, and every new customer account is added to a Customers tab.

Set up once (about 5 minutes):
1. In Google Drive, open the sheet "Himalayan Treks Bookings" (or create a new Google Sheet).
2. Menu: Extensions, Apps Script. Delete the sample code and paste everything from Code.gs. Change
   SECRET on the first line to a long private text. Click Save.
3. Click Deploy, New deployment, type "Web app". Execute as: Me. Who has access: Anyone. Deploy.
   Allow the permissions Google asks for. Copy the Web app URL.
4. On your host add two settings:
   SHEET_WEBHOOK_URL    = the Web app URL
   SHEET_WEBHOOK_SECRET = the same secret you put in Code.gs
5. Two tabs fill automatically: Bookings (every booking and change) and Customers (every new account: name, phone, email).
6. Restart the app and make a test booking. A row should appear in the Bookings tab within a few seconds.

Notes
- The sheet holds customer names, phones and medical notes. Keep it private: do not share the sheet link.
- If the sheet is unreachable, bookings still save safely in Supabase.
- To change a booking, use /admin. The row in the sheet updates by itself.
