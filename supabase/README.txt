Supabase setup (already done for your project "Himalayan treks")
1. schema.sql creates the tables and locks them (only the server's secret key can use them).
2. seed.sql adds the 12 treks and the Manali upcoming trip. The server also does this by itself on start.
To use a new Supabase project, open SQL Editor, run schema.sql, then seed.sql.
