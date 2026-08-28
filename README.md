# Iron & Steel Wholesale POS

Desktop inventory, POS, accounting, and reporting app for wholesale iron/steel businesses.

## Stack
- Electron
- React + Vite
- SQL.js (SQLite-compatible, file-backed)
- bcryptjs, decimal.js

## Run
```bash
npm install
npm run dev
```

## Build
```bash
npm run build
npm start
```

## Default Login
- Username: `admin`
- Password: `admin123`

## Database
- Stored in the Electron user data directory
- File: `data/iron_steel.sqlite3`

## Backup / Restore
- Use the app's Backup screen
- Backup creates a copy of the live database file
- Restore selects a backup file and replaces the current local database

## Modules
- Dashboard
- Masters: categories, gauges, customers, suppliers, products
- Inventory: stock movements, adjustments, current stock
- Sales: sales, customer payments, ledger
- Purchases: purchases, supplier payments, ledger
- Reports: stock, sales, purchases, receivables, payables
- Backup / restore

## QA
Validated with an end-to-end scenario:
1. Create supplier
2. Create customer
3. Create product/gauge
4. Purchase stock on credit
5. Sell stock partially
6. Receive customer payment
7. Pay supplier
8. Verify stock and ledgers

