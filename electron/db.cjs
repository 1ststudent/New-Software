const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const initSqlJs = require('sql.js');
const { createLogger } = require('./logger.cjs');
const { randomRef } = require('./util.cjs');

function ensureDir(dir) { fs.mkdirSync(dir, { recursive: true }); }

function makeWrapper(SQL, initialSqlite, dbPath, persist) {
  let sqlite = initialSqlite;
  const wrapper = {
    exec(sql) { const result = sqlite.exec(sql); persist(); return result; },
    pragma(sql) { const result = sqlite.run(sql); persist(); return result; },
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      return {
        run(...params) {
          sqlite.run(sql, params);
          persist();
          const match = /^\s*insert\s+(?:or\s+ignore\s+)?into\s+([a-zA-Z0-9_]+)/i.exec(sql);
          let lastInsertRowid = 0;
          if (match) {
            try {
              const row = sqlite.exec(`SELECT MAX(id) AS id FROM ${match[1]}`);
              lastInsertRowid = row[0]?.values?.[0]?.[0] ?? 0;
            } catch {}
          }
          return { lastInsertRowid, changes: 1 };
        },
        get(...params) {
          stmt.bind(params);
          const row = stmt.step() ? stmt.getAsObject() : undefined;
          stmt.free();
          return row;
        },
        all(...params) {
          stmt.bind(params);
          const rows = [];
          while (stmt.step()) rows.push(stmt.getAsObject());
          stmt.free();
          return rows;
        },
      };
    },
    transaction(fn) {
      return (...args) => {
        const snapshot = sqlite.export();
        try {
          const res = fn(...args);
          persist();
          return res;
        } catch (err) {
          try { sqlite.close(); } catch {}
          sqlite = new SQL.Database(snapshot);
          persist();
          throw err;
        }
      };
    },
    lastInsertRowId() {
      const row = sqlite.exec('SELECT last_insert_rowid() AS id');
      return row[0]?.values?.[0]?.[0] ?? 0;
    },
    export() { return sqlite.export(); },
    reloadFromFile(filePath) {
      const bytes = fs.readFileSync(filePath);
      try { sqlite.close(); } catch {}
      sqlite = new SQL.Database(bytes);
      persist();
    },
    close() { persist(); sqlite.close(); },
    raw: () => sqlite,
  };
  return wrapper;
}

async function openDatabase(app) {
  const baseDir = app.getPath('userData');
  const dbDir = path.join(baseDir, 'data');
  ensureDir(dbDir);
  const dbPath = path.join(dbDir, 'iron_steel.sqlite3');
  const logger = createLogger(path.join(baseDir, 'logs'));
  const SQL = await initSqlJs({ locateFile: (file) => path.join(path.dirname(require.resolve('sql.js/dist/sql-wasm.wasm')), file) });
  const fileExists = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0;
  const sqlite = fileExists ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  sqlite.run('PRAGMA journal_mode = WAL;');
  sqlite.run('PRAGMA foreign_keys = ON;');

  const persist = () => { fs.writeFileSync(dbPath, Buffer.from(sqlite.export())); };
  const db = makeWrapper(SQL, sqlite, dbPath, persist);

  const schema = `
  CREATE TABLE IF NOT EXISTS roles (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS permissions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, description TEXT);
  CREATE TABLE IF NOT EXISTS role_permissions (role_id INTEGER NOT NULL, permission_id INTEGER NOT NULL, PRIMARY KEY(role_id, permission_id), FOREIGN KEY(role_id) REFERENCES roles(id) ON DELETE CASCADE, FOREIGN KEY(permission_id) REFERENCES permissions(id) ON DELETE CASCADE);
  CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, password_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS user_roles (user_id INTEGER NOT NULL, role_id INTEGER NOT NULL, PRIMARY KEY(user_id, role_id), FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE, FOREIGN KEY(role_id) REFERENCES roles(id) ON DELETE CASCADE);
  CREATE TABLE IF NOT EXISTS business_settings (id INTEGER PRIMARY KEY CHECK (id = 1), business_name TEXT NOT NULL, address TEXT, phone TEXT, email TEXT, logo_path TEXT, invoice_footer TEXT, currency TEXT NOT NULL DEFAULT 'PKR', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
  CREATE TABLE IF NOT EXISTS product_categories (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS gauges (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, value TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, UNIQUE(name, value));
  CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, category_id INTEGER, product_code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, gauge_id INTEGER, description TEXT, stock_unit TEXT NOT NULL DEFAULT 'KG', purchase_rate_cents INTEGER NOT NULL DEFAULT 0, sale_rate_cents INTEGER NOT NULL DEFAULT 0, minimum_stock_kgm INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, FOREIGN KEY(category_id) REFERENCES product_categories(id), FOREIGN KEY(gauge_id) REFERENCES gauges(id));
  CREATE INDEX IF NOT EXISTS idx_products_name ON products(name);
  CREATE TABLE IF NOT EXISTS customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, business_name TEXT, phone TEXT, address TEXT, opening_balance_cents INTEGER NOT NULL DEFAULT 0, credit_limit_cents INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
  CREATE INDEX IF NOT EXISTS idx_customers_name ON customers(name);
  CREATE TABLE IF NOT EXISTS suppliers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, contact TEXT, address TEXT, opening_balance_cents INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT);
  CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name);
  CREATE TABLE IF NOT EXISTS current_stock (product_id INTEGER NOT NULL, gauge_id INTEGER NOT NULL, balance_kgm INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(product_id, gauge_id), FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(gauge_id) REFERENCES gauges(id));
  CREATE TABLE IF NOT EXISTS stock_movements (id INTEGER PRIMARY KEY AUTOINCREMENT, transaction_type TEXT NOT NULL, direction TEXT NOT NULL, ref_no TEXT NOT NULL, transaction_id TEXT NOT NULL, product_id INTEGER NOT NULL, gauge_id INTEGER NOT NULL, quantity REAL NOT NULL DEFAULT 0, weight_kgm INTEGER NOT NULL, source TEXT NOT NULL, reason TEXT, user_id INTEGER, transaction_date TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(gauge_id) REFERENCES gauges(id), FOREIGN KEY(user_id) REFERENCES users(id));
  CREATE INDEX IF NOT EXISTS idx_stock_movements_txn ON stock_movements(transaction_date, transaction_type);
  CREATE TABLE IF NOT EXISTS purchases (id INTEGER PRIMARY KEY AUTOINCREMENT, ref_no TEXT NOT NULL UNIQUE, supplier_id INTEGER NOT NULL, purchase_date TEXT NOT NULL, payment_type TEXT NOT NULL, total_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0, tax_cents INTEGER NOT NULL DEFAULT 0, net_cents INTEGER NOT NULL, paid_cents INTEGER NOT NULL DEFAULT 0, remaining_cents INTEGER NOT NULL DEFAULT 0, notes TEXT, status TEXT NOT NULL DEFAULT 'posted', created_by INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, FOREIGN KEY(supplier_id) REFERENCES suppliers(id), FOREIGN KEY(created_by) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS purchase_items (id INTEGER PRIMARY KEY AUTOINCREMENT, purchase_id INTEGER NOT NULL, product_id INTEGER NOT NULL, gauge_id INTEGER NOT NULL, quantity REAL NOT NULL, weight_kgm INTEGER NOT NULL, rate_cents INTEGER NOT NULL, line_total_cents INTEGER NOT NULL, FOREIGN KEY(purchase_id) REFERENCES purchases(id) ON DELETE CASCADE, FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(gauge_id) REFERENCES gauges(id));
  CREATE TABLE IF NOT EXISTS sales (id INTEGER PRIMARY KEY AUTOINCREMENT, ref_no TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL, sale_date TEXT NOT NULL, payment_type TEXT NOT NULL, total_cents INTEGER NOT NULL, discount_cents INTEGER NOT NULL DEFAULT 0, net_cents INTEGER NOT NULL, paid_cents INTEGER NOT NULL DEFAULT 0, remaining_cents INTEGER NOT NULL DEFAULT 0, notes TEXT, status TEXT NOT NULL DEFAULT 'posted', created_by INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT, FOREIGN KEY(customer_id) REFERENCES customers(id), FOREIGN KEY(created_by) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS sale_items (id INTEGER PRIMARY KEY AUTOINCREMENT, sale_id INTEGER NOT NULL, product_id INTEGER NOT NULL, gauge_id INTEGER NOT NULL, quantity REAL NOT NULL, weight_kgm INTEGER NOT NULL, rate_cents INTEGER NOT NULL, line_total_cents INTEGER NOT NULL, FOREIGN KEY(sale_id) REFERENCES sales(id) ON DELETE CASCADE, FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(gauge_id) REFERENCES gauges(id));
  CREATE TABLE IF NOT EXISTS customer_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, ref_no TEXT NOT NULL UNIQUE, customer_id INTEGER NOT NULL, payment_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL, notes TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(customer_id) REFERENCES customers(id), FOREIGN KEY(created_by) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS supplier_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, ref_no TEXT NOT NULL UNIQUE, supplier_id INTEGER NOT NULL, payment_date TEXT NOT NULL, amount_cents INTEGER NOT NULL, method TEXT NOT NULL, notes TEXT, created_by INTEGER, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(supplier_id) REFERENCES suppliers(id), FOREIGN KEY(created_by) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS stock_adjustments (id INTEGER PRIMARY KEY AUTOINCREMENT, ref_no TEXT NOT NULL UNIQUE, product_id INTEGER NOT NULL, gauge_id INTEGER NOT NULL, adjustment_type TEXT NOT NULL, reason TEXT NOT NULL, notes TEXT, quantity REAL NOT NULL, weight_kgm INTEGER NOT NULL, created_by INTEGER, adjustment_date TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(product_id) REFERENCES products(id), FOREIGN KEY(gauge_id) REFERENCES gauges(id), FOREIGN KEY(created_by) REFERENCES users(id));
  CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT NOT NULL, entity TEXT NOT NULL, entity_id INTEGER, detail TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(user_id) REFERENCES users(id));
  `;
  db.exec(schema);

  const defaultPerms = ['dashboard.view','master.view','master.edit','product.view','product.edit','customer.view','customer.edit','supplier.view','supplier.edit','purchase.view','purchase.edit','sale.view','sale.edit','payment.view','payment.edit','report.view','backup.manage','user.manage','settings.manage'];
  defaultPerms.forEach((name) => db.prepare('INSERT OR IGNORE INTO permissions(name, description) VALUES (?, ?)').run(name, name));
  const roleSeeds = [['Admin', 'Full access'], ['Sales User', 'Sales + customer access'], ['Inventory User', 'Stock + purchase access'], ['Accountant', 'Payments + ledgers + financial reports']];
  roleSeeds.forEach((r) => db.prepare('INSERT OR IGNORE INTO roles(name, description) VALUES (?, ?)').run(r[0], r[1]));
  const roleIds = Object.fromEntries(db.prepare('SELECT id,name FROM roles').all().map((r) => [r.name, r.id]));
  const permIds = Object.fromEntries(db.prepare('SELECT id,name FROM permissions').all().map((p) => [p.name, p.id]));
  ['Admin'].forEach((role) => defaultPerms.forEach((perm) => db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, permission_id) VALUES (?, ?)').run(roleIds[role], permIds[perm])));
  ['Sales User'].forEach((role) => ['dashboard.view','master.view','product.view','customer.view','customer.edit','sale.view','sale.edit','payment.view','report.view'].forEach((perm) => db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, permission_id) VALUES (?, ?)').run(roleIds[role], permIds[perm])));
  ['Inventory User'].forEach((role) => ['dashboard.view','master.view','product.view','product.edit','supplier.view','supplier.edit','purchase.view','purchase.edit','report.view'].forEach((perm) => db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, permission_id) VALUES (?, ?)').run(roleIds[role], permIds[perm])));
  ['Accountant'].forEach((role) => ['dashboard.view','payment.view','payment.edit','customer.view','supplier.view','report.view'].forEach((perm) => db.prepare('INSERT OR IGNORE INTO role_permissions(role_id, permission_id) VALUES (?, ?)').run(roleIds[role], permIds[perm])));
  if (!db.prepare('SELECT 1 AS x FROM business_settings WHERE id=1').get()) db.prepare('INSERT INTO business_settings(id, business_name, address, phone, email, invoice_footer, currency) VALUES (1,?,?,?,?,?,?)').run('Iron & Steel Wholesale', 'Business address', '', '', 'Thank you for your business', 'PKR');
  if (!db.prepare('SELECT 1 AS x FROM users WHERE username=?').get('admin')) {
    const hash = bcrypt.hashSync('admin123', 10);
    const info = db.prepare('INSERT INTO users(username, display_name, password_hash, active) VALUES (?,?,?,1)').run('admin', 'Administrator', hash);
    db.prepare('INSERT INTO user_roles(user_id, role_id) VALUES (?,?)').run(info.lastInsertRowid, roleIds.Admin);
  }
  persist();

  function withTx(fn) { return db.transaction(fn)(); }
  function logAction(userId, action, entity, entityId, detail) { db.prepare('INSERT INTO audit_logs(user_id, action, entity, entity_id, detail) VALUES (?,?,?,?,?)').run(userId || null, action, entity, entityId || null, detail || null); }
  function userPermissions(userId) { return db.prepare(`SELECT DISTINCT p.name FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id WHERE u.id=? AND u.active=1`).all(userId).map((r) => r.name); }
  function requirePermission(user, permission) { const perms = userPermissions(user.id); if (!perms.includes(permission) && !perms.includes('settings.manage') && !perms.includes('user.manage')) { const err = new Error('You do not have permission to perform this action.'); err.code = 'FORBIDDEN'; throw err; } }
  function getUserByUsername(username) { return db.prepare('SELECT id, username, display_name, password_hash, active FROM users WHERE username=?').get(username); }
  function getSessionUser(userId) { const user = db.prepare('SELECT id, username, display_name, active FROM users WHERE id=?').get(userId); if (!user) return null; user.permissions = userPermissions(userId); return user; }
  function currentStockRows(filters = {}) { const where = []; const args = []; if (filters.productId) { where.push('p.id = ?'); args.push(filters.productId); } if (filters.gaugeId) { where.push('g.id = ?'); args.push(filters.gaugeId); } const sql = `SELECT cs.product_id, cs.gauge_id, cs.balance_kgm, p.name AS product_name, p.product_code, g.name AS gauge_name, g.value AS gauge_value, p.minimum_stock_kgm FROM current_stock cs JOIN products p ON p.id = cs.product_id JOIN gauges g ON g.id = cs.gauge_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY p.name, g.value`; return db.prepare(sql).all(...args); }
  function nextRef(prefix) { return randomRef(prefix); }
  function movement(txType, direction, refNo, transactionId, productId, gaugeId, quantity, weightKgm, source, reason, userId, transactionDate) { db.prepare(`INSERT INTO stock_movements(transaction_type,direction,ref_no,transaction_id,product_id,gauge_id,quantity,weight_kgm,source,reason,user_id,transaction_date) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(txType, direction, refNo, transactionId, productId, gaugeId, quantity, weightKgm, source, reason || null, userId || null, transactionDate || new Date().toISOString()); const current = db.prepare('SELECT balance_kgm FROM current_stock WHERE product_id=? AND gauge_id=?').get(productId, gaugeId); const next = (current?.balance_kgm || 0) + (direction === 'IN' ? weightKgm : -weightKgm); if (next < 0) { const err = new Error('Insufficient stock for this product and gauge.'); err.code = 'INSUFFICIENT_STOCK'; throw err; } db.prepare(`INSERT INTO current_stock(product_id, gauge_id, balance_kgm, updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(product_id, gauge_id) DO UPDATE SET balance_kgm=excluded.balance_kgm, updated_at=CURRENT_TIMESTAMP`).run(productId, gaugeId, next); }
  return { db, dbPath, logger, withTx, logAction, getUserByUsername, getSessionUser, requirePermission, currentStockRows, nextRef, movement, roleIds, permIds };
}

module.exports = { openDatabase };
