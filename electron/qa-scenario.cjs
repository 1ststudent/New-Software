const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openDatabase } = require('./db.cjs');
const { createServices } = require('./services.cjs');

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iron-steel-qa-'));
  const app = { getPath: () => tmp };
  const store = await openDatabase(app);
  const api = createServices(store);

  const auth = api.login('admin', 'admin123');
  if (!auth.ok) throw new Error('Login failed');
  const user = auth.user;

  const categoryId = api.upsertCategory({ name: 'Sheet', active: true }, user);
  const gaugeId = api.upsertGauge({ name: 'Gauge', value: '18', active: true }, user);
  const supplierId = api.upsertSupplier({ name: 'ABC Steel', contact: '0300-1111111', address: 'Industrial Area', openingBalance: 0, active: true }, user);
  const customerId = api.upsertCustomer({ name: 'Ali Traders', businessName: 'Ali Traders', phone: '0300-2222222', address: 'Market', openingBalance: 0, creditLimit: 0, active: true }, user);
  const productId = api.upsertProduct({ categoryId, productCode: 'IRON-18', name: 'Iron Chadar', gaugeId, description: 'Demo product', stockUnit: 'KG', purchaseRate: 100, saleRate: 120, minimumStockKg: 1000, active: true }, user);

  const purchase = api.savePurchase({ supplierId, purchaseDate: new Date().toISOString(), paymentType: 'Credit', paid: 0, discount: 0, tax: 0, notes: 'Initial stock', items: [{ productId, gaugeId, quantity: 1, weightKg: 10000, rate: 100 }] }, user);
  const stockAfterPurchase = api.reports({}).stock.find((r) => r.product_name === 'Iron Chadar');
  const sale = api.saveSale({ customerId, saleDate: new Date().toISOString(), paymentType: 'Partial', paid: 300000, discount: 0, notes: 'First sale', items: [{ productId, gaugeId, quantity: 1, weightKg: 2500, rate: 120 }] }, user);
  const stockAfterSale = api.reports({}).stock.find((r) => r.product_name === 'Iron Chadar');
  api.saveCustomerPayment({ customerId, amount: 150000, method: 'Cash', paymentDate: new Date().toISOString(), notes: 'Customer payment' }, user);
  api.saveSupplierPayment({ supplierId, amount: 200000, method: 'Cash', paymentDate: new Date().toISOString(), notes: 'Supplier payment' }, user);
  const ledgerCustomer = api.customerLedger(customerId);
  const ledgerSupplier = api.supplierLedger(supplierId);
  const report = api.reports({});

  console.log(JSON.stringify({
    purchase,
    sale,
    stockAfterPurchase,
    stockAfterSale,
    receivable: report.customers.find((r) => r.id === customerId),
    payable: report.suppliers.find((r) => r.id === supplierId),
    customerLedger: ledgerCustomer,
    supplierLedger: ledgerSupplier,
  }, null, 2));
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
