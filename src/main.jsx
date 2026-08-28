import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const money = (v) => new Intl.NumberFormat('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((Number(v || 0) / 100));
const kg = (v) => new Intl.NumberFormat('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format((Number(v || 0) / 1000));
const ton = (v) => new Intl.NumberFormat('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 }).format((Number(v || 0) / 1000000));

const initialLine = () => ({ productId: '', gaugeId: '', quantity: '1', weightKg: '0', rate: '0' });

function App() {
  const [session, setSession] = useState(null);
  const [lookups, setLookups] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [reports, setReports] = useState(null);
  const [section, setSection] = useState('dashboard');
  const [message, setMessage] = useState('');
  const [loginForm, setLoginForm] = useState({ username: 'admin', password: 'admin123' });
  const [purchaseForm, setPurchaseForm] = useState({ supplierId: '', purchaseDate: new Date().toISOString().slice(0, 10), paymentType: 'Credit', paid: '0', discount: '0', tax: '0', notes: '' });
  const [saleForm, setSaleForm] = useState({ customerId: '', saleDate: new Date().toISOString().slice(0, 10), paymentType: 'Credit', paid: '0', discount: '0', notes: '' });
  const [customerForm, setCustomerForm] = useState({ name: '', businessName: '', phone: '', address: '', openingBalance: '0', creditLimit: '0', active: true });
  const [supplierForm, setSupplierForm] = useState({ name: '', contact: '', address: '', openingBalance: '0', active: true });
  const [categoryForm, setCategoryForm] = useState({ name: '', active: true });
  const [gaugeForm, setGaugeForm] = useState({ name: 'Gauge', value: '18', active: true });
  const [productForm, setProductForm] = useState({ categoryId: '', productCode: '', name: '', gaugeId: '', description: '', stockUnit: 'KG', purchaseRate: '0', saleRate: '0', minimumStockKg: '0', active: true });
  const [adjustForm, setAdjustForm] = useState({ productId: '', gaugeId: '', adjustmentType: 'IN', reason: 'Opening Stock', notes: '', quantity: '1', weightKg: '0' });
  const [customerPayment, setCustomerPayment] = useState({ customerId: '', amount: '0', method: 'Cash', paymentDate: new Date().toISOString().slice(0, 10), notes: '' });
  const [supplierPayment, setSupplierPayment] = useState({ supplierId: '', amount: '0', method: 'Cash', paymentDate: new Date().toISOString().slice(0, 10), notes: '' });
  const [purchaseLines, setPurchaseLines] = useState([initialLine()]);
  const [saleLines, setSaleLines] = useState([initialLine()]);
  const [customerLedger, setCustomerLedger] = useState([]);
  const [supplierLedger, setSupplierLedger] = useState([]);
  const [selectedCustomerLedger, setSelectedCustomerLedger] = useState('');
  const [selectedSupplierLedger, setSelectedSupplierLedger] = useState('');

  useEffect(() => { (async () => { const s = await window.api.getSession(); setSession(s); if (s) loadAll(); })(); }, []);

  useEffect(() => { if (selectedCustomerLedger) window.api.customerLedger(Number(selectedCustomerLedger)).then(setCustomerLedger); }, [selectedCustomerLedger]);
  useEffect(() => { if (selectedSupplierLedger) window.api.supplierLedger(Number(selectedSupplierLedger)).then(setSupplierLedger); }, [selectedSupplierLedger]);

  async function loadAll() {
    const [lk, dash, rep] = await Promise.all([window.api.lookups(), window.api.dashboard(), window.api.reports({})]);
    setLookups(lk);
    setDashboard(dash);
    setReports(rep);
    setSelectedCustomerLedger(lk.customers[0]?.id || '');
    setSelectedSupplierLedger(lk.suppliers[0]?.id || '');
  }

  async function handleLogin(e) {
    e.preventDefault();
    const result = await window.api.login(loginForm);
    if (result.ok) { setSession(result.user); setMessage('Logged in'); loadAll(); }
    else setMessage(result.message);
  }

  async function save(entity, payload, reset) {
    const result = await entity(payload);
    if (!result.ok) return setMessage(result.message || 'Operation failed');
    setMessage('Saved successfully');
    reset?.();
    await loadAll();
    if (selectedCustomerLedger) setCustomerLedger(await window.api.customerLedger(Number(selectedCustomerLedger)));
    if (selectedSupplierLedger) setSupplierLedger(await window.api.supplierLedger(Number(selectedSupplierLedger)));
  }

  const canEdit = (perm) => !session?.permissions?.length || session.permissions.includes(perm) || session.permissions.includes('settings.manage') || session.permissions.includes('user.manage');
  const nav = [
    ['dashboard', 'Dashboard'], ['masters', 'Masters'], ['inventory', 'Inventory'], ['sales', 'Sales'], ['purchases', 'Purchases'], ['payments', 'Payments'], ['reports', 'Reports'], ['backup', 'Backup']
  ];

  if (!session) return <Login loginForm={loginForm} setLoginForm={setLoginForm} handleLogin={handleLogin} message={message} />;

  const totals = dashboard ? [
    ['Today Sales', money(dashboard.todaySales)], ['Today Purchases', money(dashboard.todayPurchases)], ['Current Stock KG', kg(dashboard.stock)], ['Stock Value', money(dashboard.stockValue)],
    ['Receivable', money(dashboard.receivable)], ['Payable', money(dashboard.payable)], ['Cash Sales', money(dashboard.cashSales)], ['Cash Purchases', money(dashboard.cashPurchases)], ['Cash Summary', money(dashboard.cashSummary)],
  ] : [];

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand">Iron & Steel POS</div>
      <div className="userbox">
        <strong>{session.display_name}</strong><span>{session.permissions?.join(', ')}</span>
        <button onClick={async()=>{await window.api.logout(); setSession(null);}}>Logout</button>
      </div>
      {nav.map(([id, label]) => <button key={id} className={section===id ? 'nav active':'nav'} onClick={()=>setSection(id)}>{label}</button>)}
    </aside>
    <main className="content">
      <header className="topbar"><h1>{section.toUpperCase()}</h1><div className="message">{message}</div></header>
      {section === 'dashboard' && <div>
        <div className="cards">{totals.map(([k,v]) => <Card key={k} title={k} value={v} />)}</div>
        <div className="panel grid-2">
          <div><h3>Low Stock</h3><Table rows={dashboard?.lowStock || []} columns={['product_name','gauge','balance_kgm','minimum_stock_kgm']} format={(k,v)=>k.includes('kgm') ? kg(v) : v} /></div>
          <div><h3>Recent Transactions</h3><Table rows={dashboard?.recentTransactions || []} columns={['type','ref_no','dt','amount']} format={(k,v)=>k==='amount'?money(v):v} /></div>
        </div>
      </div>}

      {section === 'masters' && <div className="grid-2">
        <Panel title="Category" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveCategory, categoryForm, ()=>setCategoryForm({name:'',active:true}));}}>{field('Name', categoryForm.name, v=>setCategoryForm({...categoryForm, name:v}))}<button>Save Category</button></form>} />
        <Panel title="Gauge" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveGauge, gaugeForm, ()=>setGaugeForm({name:'Gauge',value:'18',active:true}));}}>{field('Name', gaugeForm.name, v=>setGaugeForm({...gaugeForm, name:v}))}{field('Value', gaugeForm.value, v=>setGaugeForm({...gaugeForm, value:v}))}<button>Save Gauge</button></form>} />
        <Panel title="Customer" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveCustomer, customerForm, ()=>setCustomerForm({name:'',businessName:'',phone:'',address:'',openingBalance:'0',creditLimit:'0',active:true}));}}>{field('Name', customerForm.name, v=>setCustomerForm({...customerForm, name:v}))}{field('Business', customerForm.businessName, v=>setCustomerForm({...customerForm, businessName:v}))}{field('Phone', customerForm.phone, v=>setCustomerForm({...customerForm, phone:v}))}{field('Address', customerForm.address, v=>setCustomerForm({...customerForm, address:v}))}<button>Save Customer</button></form>} />
        <Panel title="Supplier" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveSupplier, supplierForm, ()=>setSupplierForm({name:'',contact:'',address:'',openingBalance:'0',active:true}));}}>{field('Name', supplierForm.name, v=>setSupplierForm({...supplierForm, name:v}))}{field('Contact', supplierForm.contact, v=>setSupplierForm({...supplierForm, contact:v}))}{field('Address', supplierForm.address, v=>setSupplierForm({...supplierForm, address:v}))}<button>Save Supplier</button></form>} />
      </div>}

      {section === 'inventory' && <div className="grid-2">
        <Panel title="Product" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveProduct, productForm, ()=>setProductForm({categoryId:'',productCode:'',name:'',gaugeId:'',description:'',stockUnit:'KG',purchaseRate:'0',saleRate:'0',minimumStockKg:'0',active:true}));}}>
          <Select label="Category" value={productForm.categoryId} onChange={v=>setProductForm({...productForm, categoryId:v})} options={lookups?.categories || []} />
          {field('Code', productForm.productCode, v=>setProductForm({...productForm, productCode:v}))}
          {field('Name', productForm.name, v=>setProductForm({...productForm, name:v}))}
          <Select label="Gauge" value={productForm.gaugeId} onChange={v=>setProductForm({...productForm, gaugeId:v})} options={lookups?.gauges || []} valueKey="id" labelKey={(o)=>`${o.name} ${o.value}`} />
          {field('Purchase Rate', productForm.purchaseRate, v=>setProductForm({...productForm, purchaseRate:v}))}
          {field('Sale Rate', productForm.saleRate, v=>setProductForm({...productForm, saleRate:v}))}
          {field('Min Stock KG', productForm.minimumStockKg, v=>setProductForm({...productForm, minimumStockKg:v}))}
          <button>Save Product</button></form>} />
        <Panel title="Stock Adjustment" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveAdjustment, adjustForm, ()=>setAdjustForm({productId:'',gaugeId:'',adjustmentType:'IN',reason:'Opening Stock',notes:'',quantity:'1',weightKg:'0'}));}}>
          <Select label="Product" value={adjustForm.productId} onChange={v=>setAdjustForm({...adjustForm, productId:v})} options={lookups?.products || []} />
          <Select label="Gauge" value={adjustForm.gaugeId} onChange={v=>setAdjustForm({...adjustForm, gaugeId:v})} options={lookups?.gauges || []} valueKey="id" labelKey={(o)=>`${o.name} ${o.value}`} />
          {field('Type IN/OUT', adjustForm.adjustmentType, v=>setAdjustForm({...adjustForm, adjustmentType:v}))}
          {field('Reason', adjustForm.reason, v=>setAdjustForm({...adjustForm, reason:v}))}
          {field('Weight KG', adjustForm.weightKg, v=>setAdjustForm({...adjustForm, weightKg:v}))}
          <button>Save Adjustment</button></form>} />
        <Panel title="Current Stock" body={<Table rows={reports?.stock || []} columns={['product_name','gauge_value','balance_kg','balance_ton']} format={(k,v)=>v} />} />
      </div>}

      {section === 'sales' && <div className="grid-2">
        <Panel title="New Sale" form={<TransactionForm form={saleForm} setForm={setSaleForm} lines={saleLines} setLines={setSaleLines} lookups={lookups} partyLabel="Customer" partyKey="customerId" submit={(payload)=>window.api.saveSale(payload)} onSaved={loadAll} reset={() => { setSaleForm({customerId:'',saleDate:new Date().toISOString().slice(0, 10),paymentType:'Credit',paid:'0',discount:'0',notes:''}); setSaleLines([initialLine()]); }} /> } />
        <Panel title="Customer Payment" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveCustomerPayment, customerPayment, ()=>setCustomerPayment({customerId:'',amount:'0',method:'Cash',paymentDate:new Date().toISOString().slice(0, 10),notes:''}));}}>
          <Select label="Customer" value={customerPayment.customerId} onChange={v=>setCustomerPayment({...customerPayment, customerId:v})} options={lookups?.customers || []} />
          {field('Amount', customerPayment.amount, v=>setCustomerPayment({...customerPayment, amount:v}))}
          {field('Payment Date', customerPayment.paymentDate, v=>setCustomerPayment({...customerPayment, paymentDate:v}))}
          <button>Save Payment</button></form>} />
        <Panel title="Customer Ledger" body={<div><Select label="Customer" value={selectedCustomerLedger} onChange={setSelectedCustomerLedger} options={lookups?.customers || []} /><Table rows={customerLedger} columns={['dt','ref_no','type','debit','credit','balance']} format={(k,v)=>['debit','credit','balance'].includes(k)?money(v):v} /></div>} />
      </div>}

      {section === 'purchases' && <div className="grid-2">
        <Panel title="New Purchase" form={<TransactionForm form={purchaseForm} setForm={setPurchaseForm} lines={purchaseLines} setLines={setPurchaseLines} lookups={lookups} partyLabel="Supplier" partyKey="supplierId" submit={(payload)=>window.api.savePurchase(payload)} onSaved={loadAll} reset={() => { setPurchaseForm({supplierId:'',purchaseDate:new Date().toISOString().slice(0, 10),paymentType:'Credit',paid:'0',discount:'0',tax:'0',notes:''}); setPurchaseLines([initialLine()]); }} purchase /> } />
        <Panel title="Supplier Payment" form={<form onSubmit={(e)=>{e.preventDefault();save(window.api.saveSupplierPayment, supplierPayment, ()=>setSupplierPayment({supplierId:'',amount:'0',method:'Cash',paymentDate:new Date().toISOString().slice(0, 10),notes:''}));}}>
          <Select label="Supplier" value={supplierPayment.supplierId} onChange={v=>setSupplierPayment({...supplierPayment, supplierId:v})} options={lookups?.suppliers || []} />
          {field('Amount', supplierPayment.amount, v=>setSupplierPayment({...supplierPayment, amount:v}))}
          {field('Payment Date', supplierPayment.paymentDate, v=>setSupplierPayment({...supplierPayment, paymentDate:v}))}
          <button>Save Payment</button></form>} />
        <Panel title="Supplier Ledger" body={<div><Select label="Supplier" value={selectedSupplierLedger} onChange={setSelectedSupplierLedger} options={lookups?.suppliers || []} /><Table rows={supplierLedger} columns={['dt','ref_no','type','debit','credit','balance']} format={(k,v)=>['debit','credit','balance'].includes(k)?money(v):v} /></div>} />
        <Panel title="Purchase History" body={<Table rows={reports?.purchases || []} columns={['ref_no','purchase_date','supplier_name','net_cents','remaining_cents']} format={(k,v)=>['net_cents','remaining_cents'].includes(k)?money(v):v} />} />
      </div>}

      {section === 'payments' && <div className="panel"><h3>Payments are managed in Sales/Purchases screens</h3><p>Use the dedicated payment panels to post customer and supplier payments with ledger updates.</p></div>}

      {section === 'reports' && <div className="grid-2">
        <Panel title="Stock Report" body={<Table rows={reports?.stock || []} columns={['product_name','gauge_value','balance_kg','balance_ton']} format={(k,v)=>v} />} />
        <Panel title="Sales Report" body={<Table rows={reports?.sales || []} columns={['ref_no','sale_date','customer_name','net_cents','paid_cents','remaining_cents']} format={(k,v)=>['net_cents','paid_cents','remaining_cents'].includes(k)?money(v):v} />} />
        <Panel title="Purchase Report" body={<Table rows={reports?.purchases || []} columns={['ref_no','purchase_date','supplier_name','net_cents','paid_cents','remaining_cents']} format={(k,v)=>['net_cents','paid_cents','remaining_cents'].includes(k)?money(v):v} />} />
        <Panel title="Receivables / Payables" body={<div className="grid-2"><Table rows={reports?.customers || []} columns={['name','receivable']} format={(k,v)=>k==='receivable'?money(v):v} /><Table rows={reports?.suppliers || []} columns={['name','payable']} format={(k,v)=>k==='payable'?money(v):v} /></div>} />
      </div>}

      {section === 'backup' && <div className="panel">
        <button onClick={async()=>{ const r = await window.api.backupCreate(); setMessage(r.ok ? `Backup created: ${r.path}` : r.message); }}>Create Backup</button>
        <button onClick={async()=>{ const p = await window.api.dialogBackup(); if (!p) return; const r = await window.api.backupRestore(p); setMessage(r.ok ? 'Database restored' : r.message); if (r.ok) loadAll(); }}>Restore Backup</button>
      </div>}
    </main>
  </div>;
}

function Login({ loginForm, setLoginForm, handleLogin, message }) {
  return <div className="login-screen"><form className="login-box" onSubmit={handleLogin}><h1>Iron & Steel POS</h1><p>Sign in to continue</p>
    {field('Username', loginForm.username, v=>setLoginForm({...loginForm, username:v}))}
    {field('Password', loginForm.password, v=>setLoginForm({...loginForm, password:v}), 'password')}
    <button>Login</button><div className="message">{message}</div><small>Default: admin / admin123</small></form></div>;
}

function TransactionForm({ form, setForm, lines, setLines, lookups, partyLabel, partyKey, submit, onSaved, reset, purchase = false }) {
  const setLine = (idx, key, value) => setLines(lines.map((l, i) => i === idx ? { ...l, [key]: value } : l));
  return <form onSubmit={async (e) => {
    e.preventDefault();
    const payload = { ...form, items: lines.map((l) => ({ ...l, productId: Number(l.productId), gaugeId: Number(l.gaugeId), quantity: Number(l.quantity), weightKg: Number(l.weightKg), rate: Number(l.rate) })) };
    const result = await submit(payload);
    if (result.ok) { reset(); await onSaved(); }
    else alert(result.message || 'Operation failed');
  }}>
    <Select label={partyLabel} value={form[partyKey]} onChange={v=>setForm({...form, [partyKey]: v})} options={lookups?.[partyKey.replace('Id','') + 's'] || []} />
    {field('Date', purchase ? form.purchaseDate : form.saleDate, v=>setForm({...form, [purchase ? 'purchaseDate' : 'saleDate']: v}))}
    {field('Payment Type', form.paymentType, v=>setForm({...form, paymentType:v}))}
    {field('Paid', form.paid, v=>setForm({...form, paid:v}))}
    {field('Discount', form.discount, v=>setForm({...form, discount:v}))}
    {purchase && field('Tax', form.tax || '0', v=>setForm({...form, tax:v}))}
    <div className="line-items"><h4>Items</h4>{lines.map((line, idx) => <div key={idx} className="line-row">
      <Select label="Product" value={line.productId} onChange={v=>setLine(idx,'productId',v)} options={lookups?.products || []} />
      <Select label="Gauge" value={line.gaugeId} onChange={v=>setLine(idx,'gaugeId',v)} options={lookups?.gauges || []} valueKey="id" labelKey={(o)=>`${o.name} ${o.value}`} />
      {field('Qty', line.quantity, v=>setLine(idx,'quantity',v))}
      {field('Weight KG', line.weightKg, v=>setLine(idx,'weightKg',v))}
      {field('Rate / KG', line.rate, v=>setLine(idx,'rate',v))}
      <button type="button" onClick={()=>setLines(lines.filter((_,i)=>i!==idx))}>Remove</button>
    </div>)}<button type="button" onClick={()=>setLines([...lines, initialLine()])}>Add Line</button></div>
    {field('Notes', form.notes || '', v=>setForm({...form, notes:v}))}
    <button>Save</button>
  </form>;
}

function Panel({ title, form, body }) { return <div className="panel"><h3>{title}</h3>{form || body}</div>; }
function Card({ title, value }) { return <div className="card"><div>{title}</div><strong>{value}</strong></div>; }
function Table({ rows = [], columns = [], format = (k, v) => v }) { return <div className="table-wrap"><table><thead><tr>{columns.map((c)=><th key={c}>{c}</th>)}</tr></thead><tbody>{rows.length ? rows.map((r,i)=><tr key={i}>{columns.map((c)=><td key={c}>{format(c, r[c])}</td>)}</tr>) : <tr><td colSpan={columns.length}>No data</td></tr>}</tbody></table></div>; }
function Select({ label, value, onChange, options, valueKey='id', labelKey='name' }) { return <label>{label}<select value={value} onChange={(e)=>onChange(e.target.value)}><option value="">Select</option>{(options||[]).map((o)=><option key={o[valueKey]} value={o[valueKey]}>{typeof labelKey === 'function' ? labelKey(o) : (o.gauge_value && labelKey === 'name' ? `${o.name} - ${o.gauge_value}` : o[labelKey])}</option>)}</select></label>; }
function field(label, value, onChange, type='text') { return <label>{label}<input type={type} value={value} onChange={(e)=>onChange(e.target.value)} /></label>; }

createRoot(document.getElementById('root')).render(<App />);
