const bcrypt = require('bcryptjs');
const { nowIso, toKgm, toCents, fromCents, fromKgm, kgmToTon, calculateLineTotalCents } = require('./util.cjs');

function createServices(store) {
  const { db, withTx, logAction, getUserByUsername, getSessionUser, requirePermission, currentStockRows, nextRef, movement } = store;

  const mapId = (row) => ({ ...row, id: row.id });

  function login(username, password) {
    const user = getUserByUsername(username);
    if (!user || !user.active) return { ok: false, message: 'Invalid username or password.' };
    const ok = bcrypt.compareSync(password, user.password_hash);
    if (!ok) return { ok: false, message: 'Invalid username or password.' };
    const session = getSessionUser(user.id);
    logAction(user.id, 'login', 'user', user.id, 'User login');
    return { ok: true, user: session };
  }

  function listLookups() {
    return {
      categories: db.prepare('SELECT * FROM product_categories ORDER BY name').all(),
      gauges: db.prepare('SELECT * FROM gauges ORDER BY name, value').all(),
      products: db.prepare('SELECT p.*, c.name AS category_name, g.value AS gauge_value FROM products p LEFT JOIN product_categories c ON c.id=p.category_id LEFT JOIN gauges g ON g.id=p.gauge_id ORDER BY p.name').all(),
      customers: db.prepare('SELECT * FROM customers ORDER BY name').all(),
      suppliers: db.prepare('SELECT * FROM suppliers ORDER BY name').all(),
      users: db.prepare('SELECT id, username, display_name, active FROM users ORDER BY display_name').all(),
      roles: db.prepare('SELECT * FROM roles ORDER BY name').all(),
      settings: db.prepare('SELECT * FROM business_settings WHERE id=1').get(),
    };
  }

  function dashboard() {
    const today = new Date().toISOString().slice(0, 10);
    const todaySales = db.prepare('SELECT COALESCE(SUM(net_cents),0) total FROM sales WHERE sale_date LIKE ? || "%" AND status="posted"').get(today).total;
    const todayPurchases = db.prepare('SELECT COALESCE(SUM(net_cents),0) total FROM purchases WHERE purchase_date LIKE ? || "%" AND status="posted"').get(today).total;
    const stock = db.prepare('SELECT COALESCE(SUM(balance_kgm),0) total FROM current_stock').get().total;
    const stockValue = db.prepare('SELECT COALESCE(SUM(cs.balance_kgm * p.purchase_rate_cents / 1000),0) total FROM current_stock cs JOIN products p ON p.id = cs.product_id').get().total;
    const receivable = db.prepare('SELECT COALESCE(SUM(net_cents),0) total FROM sales').get().total - db.prepare('SELECT COALESCE(SUM(amount_cents),0) total FROM customer_payments').get().total + db.prepare('SELECT COALESCE(SUM(opening_balance_cents),0) total FROM customers').get().total;
    const payable = db.prepare('SELECT COALESCE(SUM(net_cents),0) total FROM purchases').get().total - db.prepare('SELECT COALESCE(SUM(amount_cents),0) total FROM supplier_payments').get().total + db.prepare('SELECT COALESCE(SUM(opening_balance_cents),0) total FROM suppliers').get().total;
    const cashSales = db.prepare('SELECT COALESCE(SUM(paid_cents),0) total FROM sales WHERE sale_date LIKE ? || "%"').get(today).total;
    const cashPurchases = db.prepare('SELECT COALESCE(SUM(paid_cents),0) total FROM purchases WHERE purchase_date LIKE ? || "%"').get(today).total;
    const cashCustomerPayments = db.prepare('SELECT COALESCE(SUM(amount_cents),0) total FROM customer_payments WHERE payment_date LIKE ? || "%" AND method = "Cash"').get(today).total;
    const cashSupplierPayments = db.prepare('SELECT COALESCE(SUM(amount_cents),0) total FROM supplier_payments WHERE payment_date LIKE ? || "%" AND method = "Cash"').get(today).total;
    const cashSummary = cashSales + cashCustomerPayments - cashPurchases - cashSupplierPayments;
    const lowStock = db.prepare(`SELECT p.name, g.value gauge, cs.balance_kgm, p.minimum_stock_kgm
      FROM current_stock cs JOIN products p ON p.id=cs.product_id JOIN gauges g ON g.id=cs.gauge_id
      WHERE cs.balance_kgm <= p.minimum_stock_kgm ORDER BY cs.balance_kgm ASC LIMIT 20`).all();
    const recentTransactions = db.prepare(`SELECT * FROM (
      SELECT 'Sale' type, ref_no, sale_date dt, net_cents amount FROM sales
      UNION ALL SELECT 'Purchase', ref_no, purchase_date, net_cents FROM purchases
      UNION ALL SELECT 'Customer Payment', ref_no, payment_date, amount_cents FROM customer_payments
      UNION ALL SELECT 'Supplier Payment', ref_no, payment_date, amount_cents FROM supplier_payments
    ) ORDER BY dt DESC LIMIT 20`).all();
    return { todaySales, todayPurchases, stock, stockValue, receivable, payable, cashSales, cashPurchases, cashCustomerPayments, cashSupplierPayments, cashSummary, lowStock, recentTransactions };
  }

  function validateProductGauge(productId, gaugeId) {
    const p = db.prepare('SELECT * FROM products WHERE id=?').get(productId);
    if (!p || !p.active) throw new Error('The selected product is not available.');
    const g = db.prepare('SELECT * FROM gauges WHERE id=?').get(gaugeId);
    if (!g || !g.active) throw new Error('The selected gauge is not available.');
    if (p.gauge_id && p.gauge_id !== gaugeId) throw new Error('The selected gauge does not match the product.');
    return { product: p, gauge: g };
  }

  function upsertCategory(payload, user) {
    requirePermission(user, 'master.edit');
    const info = db.prepare('INSERT INTO product_categories(name, active) VALUES (?, ?)').run(payload.name.trim(), payload.active ? 1 : 0);
    logAction(user.id, 'create', 'category', info.lastInsertRowid, payload.name);
    return info.lastInsertRowid;
  }

  function upsertGauge(payload, user) {
    requirePermission(user, 'master.edit');
    const info = db.prepare('INSERT INTO gauges(name, value, active) VALUES (?,?,?)').run(payload.name.trim(), String(payload.value).trim(), payload.active ? 1 : 0);
    logAction(user.id, 'create', 'gauge', info.lastInsertRowid, payload.name);
    return info.lastInsertRowid;
  }

  function upsertProduct(payload, user) {
    requirePermission(user, 'product.edit');
    if (payload.gaugeId) {
      const gauge = db.prepare('SELECT * FROM gauges WHERE id=?').get(payload.gaugeId);
      if (!gauge || !gauge.active) throw new Error('The selected gauge is not available.');
    }
    const info = payload.id
      ? db.prepare(`UPDATE products SET category_id=?, product_code=?, name=?, gauge_id=?, description=?, stock_unit=?, purchase_rate_cents=?, sale_rate_cents=?, minimum_stock_kgm=?, active=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
          .run(payload.categoryId || null, payload.productCode.trim(), payload.name.trim(), payload.gaugeId || null, payload.description || '', payload.stockUnit || 'KG', toCents(payload.purchaseRate), toCents(payload.saleRate), toKgm(payload.minimumStockKg), payload.active ? 1 : 0, payload.id)
      : db.prepare(`INSERT INTO products(category_id, product_code, name, gauge_id, description, stock_unit, purchase_rate_cents, sale_rate_cents, minimum_stock_kgm, active) VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .run(payload.categoryId || null, payload.productCode.trim(), payload.name.trim(), payload.gaugeId || null, payload.description || '', payload.stockUnit || 'KG', toCents(payload.purchaseRate), toCents(payload.saleRate), toKgm(payload.minimumStockKg), payload.active ? 1 : 0);
    logAction(user.id, payload.id ? 'update' : 'create', 'product', payload.id || info.lastInsertRowid, payload.name);
    return payload.id || info.lastInsertRowid;
  }

  function upsertCustomer(payload, user) {
    requirePermission(user, 'customer.edit');
    const info = payload.id
      ? db.prepare(`UPDATE customers SET name=?, business_name=?, phone=?, address=?, opening_balance_cents=?, credit_limit_cents=?, active=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
        .run(payload.name.trim(), payload.businessName || '', payload.phone || '', payload.address || '', toCents(payload.openingBalance), toCents(payload.creditLimit), payload.active ? 1 : 0, payload.id)
      : db.prepare(`INSERT INTO customers(name, business_name, phone, address, opening_balance_cents, credit_limit_cents, active) VALUES (?,?,?,?,?,?,?)`)
        .run(payload.name.trim(), payload.businessName || '', payload.phone || '', payload.address || '', toCents(payload.openingBalance), toCents(payload.creditLimit), payload.active ? 1 : 0);
    logAction(user.id, payload.id ? 'update' : 'create', 'customer', payload.id || info.lastInsertRowid, payload.name);
    return payload.id || info.lastInsertRowid;
  }

  function upsertSupplier(payload, user) {
    requirePermission(user, 'supplier.edit');
    const info = payload.id
      ? db.prepare(`UPDATE suppliers SET name=?, contact=?, address=?, opening_balance_cents=?, active=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`)
        .run(payload.name.trim(), payload.contact || '', payload.address || '', toCents(payload.openingBalance), payload.active ? 1 : 0, payload.id)
      : db.prepare(`INSERT INTO suppliers(name, contact, address, opening_balance_cents, active) VALUES (?,?,?,?,?)`)
        .run(payload.name.trim(), payload.contact || '', payload.address || '', toCents(payload.openingBalance), payload.active ? 1 : 0);
    logAction(user.id, payload.id ? 'update' : 'create', 'supplier', payload.id || info.lastInsertRowid, payload.name);
    return payload.id || info.lastInsertRowid;
  }

  function savePurchase(payload, user) {
    requirePermission(user, 'purchase.edit');
    return withTx(() => {
      const supplier = db.prepare('SELECT * FROM suppliers WHERE id=? AND active=1').get(payload.supplierId);
      if (!supplier) throw new Error('Unable to save the purchase because the selected supplier is no longer available.');
      const ref = payload.refNo || nextRef('PUR');
      const purchaseDate = payload.purchaseDate || nowIso();
      const items = payload.items || [];
      if (!items.length) throw new Error('At least one purchase item is required.');
      let purchaseId;
      const mappedItems = items.map((item) => {
        const { product, gauge } = validateProductGauge(item.productId, item.gaugeId);
        const weightKgm = toKgm(item.weightKg);
        if (weightKgm <= 0) throw new Error('Weight must be greater than zero.');
        const quantity = Number(item.quantity || 0);
        const rateCents = toCents(item.rate);
        const lineTotalCents = calculateLineTotalCents(weightKgm, rateCents);
        return { product, gauge, quantity, weightKgm, rateCents, lineTotalCents };
      });
      const total = mappedItems.reduce((s, i) => s + i.lineTotalCents, 0);
      const discount = toCents(payload.discount || 0);
      const tax = toCents(payload.tax || 0);
      const net = total - discount + tax;
      const paymentType = payload.paymentType || 'Credit';
      const paid = paymentType === 'Cash' ? net : paymentType === 'Credit' ? 0 : Math.min(toCents(payload.paid || 0), net);
      const remaining = net - paid;
      purchaseId = db.prepare(`INSERT INTO purchases(ref_no, supplier_id, purchase_date, payment_type, total_cents, discount_cents, tax_cents, net_cents, paid_cents, remaining_cents, notes, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(ref, payload.supplierId, purchaseDate, paymentType, total, discount, tax, net, paid, remaining, payload.notes || '', user.id).lastInsertRowid;
      mappedItems.forEach((item, idx) => {
        db.prepare('INSERT INTO purchase_items(purchase_id, product_id, gauge_id, quantity, weight_kgm, rate_cents, line_total_cents) VALUES (?,?,?,?,?,?,?)')
          .run(purchaseId, items[idx].productId, items[idx].gaugeId, item.quantity, item.weightKgm, item.rateCents, item.lineTotalCents);
        movement('Purchase', 'IN', ref, purchaseId, items[idx].productId, items[idx].gaugeId, item.quantity, item.weightKgm, 'Purchase', payload.notes || '', user.id, purchaseDate);
      });
      logAction(user.id, 'create', 'purchase', purchaseId, ref);
      return { purchaseId, refNo: ref, total, net, paid, remaining };
    });
  }

  function saveSale(payload, user) {
    requirePermission(user, 'sale.edit');
    return withTx(() => {
      const customer = db.prepare('SELECT * FROM customers WHERE id=? AND active=1').get(payload.customerId);
      if (!customer) throw new Error('Unable to save the sale because the selected customer is no longer available.');
      const ref = payload.refNo || nextRef('SAL');
      const saleDate = payload.saleDate || nowIso();
      const items = payload.items || [];
      if (!items.length) throw new Error('At least one sale item is required.');
      const mappedItems = items.map((item) => {
        const { product, gauge } = validateProductGauge(item.productId, item.gaugeId);
        const weightKgm = toKgm(item.weightKg);
        if (weightKgm <= 0) throw new Error('Weight must be greater than zero.');
        const current = db.prepare('SELECT balance_kgm FROM current_stock WHERE product_id=? AND gauge_id=?').get(item.productId, item.gaugeId);
        if ((current?.balance_kgm || 0) < weightKgm) throw new Error(`Insufficient stock for ${product.name} / ${gauge.value}.`);
        const quantity = Number(item.quantity || 0);
        const rateCents = toCents(item.rate);
        const lineTotalCents = calculateLineTotalCents(weightKgm, rateCents);
        return { product, gauge, quantity, weightKgm, rateCents, lineTotalCents };
      });
      const total = mappedItems.reduce((s, i) => s + i.lineTotalCents, 0);
      const discount = toCents(payload.discount || 0);
      const net = total - discount;
      const paymentType = payload.paymentType || 'Credit';
      const paid = paymentType === 'Cash' ? net : paymentType === 'Credit' ? 0 : Math.min(toCents(payload.paid || 0), net);
      const remaining = net - paid;
      const saleId = db.prepare(`INSERT INTO sales(ref_no, customer_id, sale_date, payment_type, total_cents, discount_cents, net_cents, paid_cents, remaining_cents, notes, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(ref, payload.customerId, saleDate, paymentType, total, discount, net, paid, remaining, payload.notes || '', user.id).lastInsertRowid;
      mappedItems.forEach((item, idx) => {
        db.prepare('INSERT INTO sale_items(sale_id, product_id, gauge_id, quantity, weight_kgm, rate_cents, line_total_cents) VALUES (?,?,?,?,?,?,?)')
          .run(saleId, items[idx].productId, items[idx].gaugeId, item.quantity, item.weightKgm, item.rateCents, item.lineTotalCents);
        movement('Sale', 'OUT', ref, saleId, items[idx].productId, items[idx].gaugeId, item.quantity, item.weightKgm, 'Sale', payload.notes || '', user.id, saleDate);
      });
      logAction(user.id, 'create', 'sale', saleId, ref);
      return { saleId, refNo: ref, total, net, paid, remaining };
    });
  }

  function saveCustomerPayment(payload, user) {
    requirePermission(user, 'payment.edit');
    return withTx(() => {
      const customer = db.prepare('SELECT * FROM customers WHERE id=? AND active=1').get(payload.customerId);
      if (!customer) throw new Error('Unable to save the payment because the selected customer is no longer available.');
      const amount = toCents(payload.amount || 0);
      if (amount <= 0) throw new Error('Payment amount must be greater than zero.');
      const ref = payload.refNo || nextRef('CPY');
      const paymentDate = payload.paymentDate || nowIso();
      const id = db.prepare('INSERT INTO customer_payments(ref_no, customer_id, payment_date, amount_cents, method, notes, created_by) VALUES (?,?,?,?,?,?,?)')
        .run(ref, payload.customerId, paymentDate, amount, payload.method || 'Cash', payload.notes || '', user.id).lastInsertRowid;
      logAction(user.id, 'create', 'customer_payment', id, ref);
      return { id, refNo: ref, amount };
    });
  }

  function saveSupplierPayment(payload, user) {
    requirePermission(user, 'payment.edit');
    return withTx(() => {
      const supplier = db.prepare('SELECT * FROM suppliers WHERE id=? AND active=1').get(payload.supplierId);
      if (!supplier) throw new Error('Unable to save the payment because the selected supplier is no longer available.');
      const amount = toCents(payload.amount || 0);
      if (amount <= 0) throw new Error('Payment amount must be greater than zero.');
      const ref = payload.refNo || nextRef('SPY');
      const paymentDate = payload.paymentDate || nowIso();
      const id = db.prepare('INSERT INTO supplier_payments(ref_no, supplier_id, payment_date, amount_cents, method, notes, created_by) VALUES (?,?,?,?,?,?,?)')
        .run(ref, payload.supplierId, paymentDate, amount, payload.method || 'Cash', payload.notes || '', user.id).lastInsertRowid;
      logAction(user.id, 'create', 'supplier_payment', id, ref);
      return { id, refNo: ref, amount };
    });
  }

  function saveStockAdjustment(payload, user) {
    requirePermission(user, 'product.edit');
    return withTx(() => {
      const { product, gauge } = validateProductGauge(payload.productId, payload.gaugeId);
      const weightKgm = toKgm(payload.weightKg);
      if (weightKgm <= 0) throw new Error('Adjustment weight must be greater than zero.');
      const ref = payload.refNo || nextRef('ADJ');
      const id = db.prepare('INSERT INTO stock_adjustments(ref_no, product_id, gauge_id, adjustment_type, reason, notes, quantity, weight_kgm, created_by, adjustment_date) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(ref, payload.productId, payload.gaugeId, payload.adjustmentType, payload.reason, payload.notes || '', Number(payload.quantity || 0), weightKgm, user.id, payload.adjustmentDate || nowIso()).lastInsertRowid;
      movement('Adjustment', payload.adjustmentType === 'IN' ? 'IN' : 'OUT', ref, id, payload.productId, payload.gaugeId, Number(payload.quantity || 0), weightKgm, 'Adjustment', payload.reason, user.id, payload.adjustmentDate || nowIso());
      logAction(user.id, 'create', 'stock_adjustment', id, ref);
      return { id, refNo: ref, product, gauge };
    });
  }

  function listPurchases() { return db.prepare(`SELECT p.*, s.name supplier_name FROM purchases p JOIN suppliers s ON s.id=p.supplier_id ORDER BY p.purchase_date DESC, p.id DESC`).all(); }
  function listSales() { return db.prepare(`SELECT s.*, c.name customer_name FROM sales s JOIN customers c ON c.id=s.customer_id ORDER BY s.sale_date DESC, s.id DESC`).all(); }

  function customerLedger(customerId) {
    const openings = db.prepare('SELECT opening_balance_cents FROM customers WHERE id=?').get(customerId)?.opening_balance_cents || 0;
    const sales = db.prepare('SELECT id, ref_no, sale_date dt, net_cents debit, 0 credit, "Sale" type FROM sales WHERE customer_id=? AND status="posted"').all(customerId);
    const payments = db.prepare('SELECT id, ref_no, payment_date dt, 0 debit, amount_cents credit, "Payment" type FROM customer_payments WHERE customer_id=?').all(customerId);
    const entries = [...sales, ...payments].sort((a,b) => a.dt.localeCompare(b.dt));
    let bal = openings;
    const rows = [{ dt: '', ref_no: 'OPEN', type: 'Opening Balance', debit: 0, credit: 0, balance: bal }];
    for (const e of entries) {
      bal += (e.debit || 0) - (e.credit || 0);
      rows.push({ ...e, balance: bal });
    }
    return rows;
  }

  function supplierLedger(supplierId) {
    const openings = db.prepare('SELECT opening_balance_cents FROM suppliers WHERE id=?').get(supplierId)?.opening_balance_cents || 0;
    const purchases = db.prepare('SELECT id, ref_no, purchase_date dt, net_cents debit, 0 credit, "Purchase" type FROM purchases WHERE supplier_id=? AND status="posted"').all(supplierId);
    const payments = db.prepare('SELECT id, ref_no, payment_date dt, 0 debit, amount_cents credit, "Payment" type FROM supplier_payments WHERE supplier_id=?').all(supplierId);
    const entries = [...purchases, ...payments].sort((a,b) => a.dt.localeCompare(b.dt));
    let bal = openings;
    const rows = [{ dt: '', ref_no: 'OPEN', type: 'Opening Balance', debit: 0, credit: 0, balance: bal }];
    for (const e of entries) {
      bal += (e.debit || 0) - (e.credit || 0);
      rows.push({ ...e, balance: bal });
    }
    return rows;
  }

  function reports(filters = {}) {
    const rows = currentStockRows(filters);
    return {
      stock: rows.map((r) => ({ ...r, balance_kg: fromKgm(r.balance_kgm), balance_ton: kgmToTon(r.balance_kgm) })),
      sales: listSales(),
      purchases: listPurchases(),
      movements: db.prepare('SELECT * FROM stock_movements ORDER BY transaction_date DESC, id DESC LIMIT 500').all(),
      customers: db.prepare('SELECT c.*, (COALESCE((SELECT SUM(net_cents) FROM sales s WHERE s.customer_id=c.id AND s.status="posted"),0) - COALESCE((SELECT SUM(amount_cents) FROM customer_payments cp WHERE cp.customer_id=c.id),0) + c.opening_balance_cents) AS receivable FROM customers c ORDER BY c.name').all(),
      suppliers: db.prepare('SELECT s.*, (COALESCE((SELECT SUM(net_cents) FROM purchases p WHERE p.supplier_id=s.id AND p.status="posted"),0) - COALESCE((SELECT SUM(amount_cents) FROM supplier_payments sp WHERE sp.supplier_id=s.id),0) + s.opening_balance_cents) AS payable FROM suppliers s ORDER BY s.name').all(),
      customerLedger: filters.customerId ? customerLedger(filters.customerId) : [],
      supplierLedger: filters.supplierId ? supplierLedger(filters.supplierId) : [],
    };
  }

  function backupPath() {
    return store.dbPath + '.bak.' + Date.now();
  }

  function backupDatabase() {
    const fs = require('node:fs');
    const dest = backupPath();
    fs.copyFileSync(store.dbPath, dest);
    return { path: dest };
  }

  function restoreDatabase(fromPath) {
    const fs = require('node:fs');
    if (!fs.existsSync(fromPath)) throw new Error('Backup file not found.');
    store.db.reloadFromFile(fromPath);
    return { restored: true };
  }

  function ensureUser(user) { if (!user) throw new Error('Please sign in to continue.'); return user; }

  return {
    login,
    listLookups,
    dashboard,
    upsertCategory,
    upsertGauge,
    upsertProduct,
    upsertCustomer,
    upsertSupplier,
    savePurchase,
    saveSale,
    saveCustomerPayment,
    saveSupplierPayment,
    saveStockAdjustment,
    listPurchases,
    listSales,
    customerLedger,
    supplierLedger,
    reports,
    backupDatabase,
    restoreDatabase,
    ensureUser,
  };
}

module.exports = { createServices };
