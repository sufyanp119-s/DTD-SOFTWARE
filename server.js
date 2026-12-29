require('dotenv').config();
const express = require('express');
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
  console.error('ERROR: .env mein SUPABASE_URL ya SUPABASE_ANON_KEY missing hai.');
}

const supabase = createClient(
  process.env.SUPABASE_URL || '',
  process.env.SUPABASE_ANON_KEY || ''
);

const uploadsDir = path.join(__dirname, 'public', 'uploads');
if (!fs.existsSync(uploadsDir)) {
 // fs.mkdirSync(uploadsDir, { recursive: true });
}

// --- UNIFIED INVOICE NUMBER GENERATOR (Starts from 10000) ---
async function getNextInvoiceNo() {
  try {
    const { data, error } = await supabase
      .from('sales')
      .select('invoice_no')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error || !data || data.length === 0) {
      return '10000';
    }

    let maxNo = 9999;
    for (const row of data) {
      const digits = String(row.invoice_no || '').replace(/\D/g, '');
      const num = parseInt(digits, 10);
      if (Number.isFinite(num) && num >= 10000 && num > maxNo) {
        maxNo = num;
      }
    }
    return String(maxNo + 1);
  } catch {
    return '10000';
  }
}

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type,Authorization');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, app: 'dtd-pos-pwa' });
});

app.get('/api/next-invoice', async (req, res) => {
  const nextNo = await getNextInvoiceNo();
  res.json({ next_invoice_no: nextNo });
});

app.post('/api/upload-image', (req, res) => {
  try {
    const { dataUrl, fileName = 'product.jpg' } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return res.status(400).json({ error: 'Valid image file select karein.' });
    }

    const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
    if (!match) {
      return res.status(400).json({ error: 'Image format support nahi ho raha.' });
    }

    const extRaw = match[1].toLowerCase().replace('jpeg', 'jpg').replace('+xml', '');
    const safeExt = ['jpg', 'png', 'webp', 'gif'].includes(extRaw) ? extRaw : 'jpg';
    const baseClean = String(fileName).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'item';
    const savedName = `${Date.now()}-${baseClean}.${safeExt}`;
    const fullPath = path.join(uploadsDir, savedName);

    fs.writeFileSync(fullPath, Buffer.from(match[2], 'base64'));
    return res.json({ image_url: `/uploads/${savedName}` });
  } catch (err) {
    console.error('Upload error:', err);
    return res.status(500).json({ error: err.message || 'Upload failed' });
  }
});

app.get('/api/meta', async (req, res) => {
  try {
    let { data: customers, error: cErr } = await supabase
      .from('customers')
      .select('id, name, phone, created_at')
      .order('name', { ascending: true });

    if (cErr) return res.status(500).json({ error: cErr.message });

    let cashCustomer = (customers || []).find(
      c => (c.name || '').trim().toLowerCase() === 'cash sale'
    );

    if (!cashCustomer) {
      const { data: createdCash } = await supabase
        .from('customers')
        .insert([{ name: 'Cash Sale', phone: null }])
        .select('id, name, phone, created_at')
        .single();
      if (createdCash) {
        customers = [createdCash, ...(customers || [])];
        cashCustomer = createdCash;
      }
    }

    const { data: salesmen, error: smErr } = await supabase
      .from('salesmen')
      .select('id, name, phone, is_active')
      .eq('is_active', true)
      .order('name', { ascending: true });

    if (smErr) return res.status(500).json({ error: smErr.message });

    return res.json({
      customers: customers || [],
      salesmen: salesmen || [],
      defaultCustomerId: cashCustomer ? cashCustomer.id : null
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/customers', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const phone = req.body.phone && String(req.body.phone).trim()
      ? String(req.body.phone).trim()
      : null;

    if (!name) {
      return res.status(400).json({ error: 'Customer ka naam zaroori hai.' });
    }

    let query = supabase.from('customers').select('*').ilike('name', name);
    if (phone) {
      query = query.eq('phone', phone);
    }

    const { data: existing } = await query.limit(1).maybeSingle();
    if (existing) {
      return res.status(200).json(existing);
    }

    const { data, error } = await supabase
      .from('customers')
      .insert([{ name, phone }])
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.status(201).json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/salesmen', async (req, res) => {
  try {
    const name = String(req.body.name || '').trim();
    const phone = req.body.phone && String(req.body.phone).trim()
      ? String(req.body.phone).trim()
      : null;

    if (!name) {
      return res.status(400).json({ error: 'Salesman ka naam zaroori hai.' });
    }

    const { data, error } = await supabase
      .from('salesmen')
      .insert([{ name, phone, is_active: true }])
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.status(201).json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/products', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('products')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/website-products', async (req, res) => {
  try {
    const { data, error } = await supabase
      .from('products')
      .select('id, name, sku, barcode, selling_price, stock_qty, image_url, updated_at')
      .eq('is_active', true)
      .not('image_url', 'is', null)
      .neq('image_url', '')
      .order('updated_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    return res.json(data || []);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/products', async (req, res) => {
  try {
    const {
      name,
      sku,
      barcode,
      cost_price = 0,
      selling_price = 0,
      stock_qty = 0,
      image_url = null
    } = req.body || {};

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Product name zaroori hai.' });
    }

    const { data, error } = await supabase
      .from('products')
      .insert([{
        name: String(name).trim(),
        sku: sku ? String(sku).trim() : null,
        barcode: barcode ? String(barcode).trim() : null,
        cost_price: Number(cost_price) || 0,
        selling_price: Number(selling_price) || 0,
        stock_qty: Number(stock_qty) || 0,
        image_url: image_url && String(image_url).trim() ? String(image_url).trim() : null,
        is_active: true
      }])
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.status(201).json(data);
  } catch (err) {
    console.error('POST /api/products error:', err);
    return res.status(500).json({ error: err.message || 'Failed to create product' });
  }
});

app.patch('/api/products/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const updates = { updated_at: new Date().toISOString() };

    if (req.body.selling_price !== undefined) {
      updates.selling_price = Number(req.body.selling_price) || 0;
    }
    if (req.body.stock_qty !== undefined) {
      updates.stock_qty = Number(req.body.stock_qty) || 0;
    }
    if (req.body.image_url !== undefined) {
      updates.image_url = req.body.image_url && String(req.body.image_url).trim()
        ? String(req.body.image_url).trim()
        : null;
    }

    const { data, error } = await supabase
      .from('products')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) return res.status(400).json({ error: error.message });
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/products/:id', async (req, res) => {
  try {
    const { id } = req.params;

    // 1. Check karein ke is item ki koi sale entry to nahi hai
    const { data: usedInSales, error: chkErr } = await supabase
      .from('sale_items')
      .select('id')
      .eq('product_id', id)
      .limit(1);

    if (chkErr) return res.status(500).json({ error: chkErr.message });

    if (usedInSales && usedInSales.length > 0) {
      return res.status(400).json({
        error: 'Yeh item delete nahi ho sakta kyunki is ki Sale entry maujood hai!'
      });
    }

    const { error } = await supabase.from('products').delete().eq('id', id);
    if (error) return res.status(400).json({ error: error.message });
    return res.json({ deleted: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.get('/api/sales', async (req, res) => {
  try {
    const { data: salesRows, error } = await supabase
      .from('sales')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) return res.status(500).json({ error: error.message });

    const { data: custRows } = await supabase
      .from('customers')
      .select('id, name, phone');

    const custMap = new Map((custRows || []).map(c => [String(c.id), c]));

    const saleIds = (salesRows || []).map(s => s.id);
    let itemsBySale = {};

    if (saleIds.length > 0) {
      const { data: itemsRows } = await supabase
        .from('sale_items')
        .select('*')
        .in('sale_id', saleIds);

      for (const item of itemsRows || []) {
        if (!itemsBySale[item.sale_id]) itemsBySale[item.sale_id] = [];
        itemsBySale[item.sale_id].push(item);
      }
    }

    const enriched = (salesRows || []).map(s => {
      const cust = s.customer_id ? custMap.get(String(s.customer_id)) : null;
      return {
        ...s,
        customer_name: cust ? cust.name : 'Cash Sale',
        items: itemsBySale[s.id] || []
      };
    });

    return res.json(enriched);
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post('/api/sales', async (req, res) => {
  try {
    const {
      items = [],
      customer_id = null,
      customer_name = '',
      customer_phone = '',
      salesman_name = '',
      payment_method = 'cash',
      bill_discount_amount = 0
    } = req.body || {};

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Kam az kam ek item cart mein hona chahiye.' });
    }

    const productIds = items.map(i => i.product_id).filter(Boolean);
    const { data: dbProducts, error: prodErr } = await supabase
      .from('products')
      .select('*')
      .in('id', productIds);

    if (prodErr) return res.status(500).json({ error: prodErr.message });

    const prodMap = new Map((dbProducts || []).map(p => [String(p.id), p]));

    let grossSubtotal = 0;
    let preBillSubtotal = 0;
    const prepared = [];

    for (const raw of items) {
      const prod = prodMap.get(String(raw.product_id));
      const qty = Number(raw.qty ?? raw.quantity ?? 0);
      if (qty === 0) continue;

      const listPrice = prod ? Number(prod.selling_price) : Number(raw.unit_price || 0);
      const currentStock = prod ? Number(prod.stock_qty) : null;

      if (currentStock !== null && qty > 0 && qty > currentStock) {
        return res.status(400).json({
          error: `"${prod.name}" ka stock kam hai (${currentStock} pcs available).`
        });
      }

      const manualUnit = raw.final_unit_price !== undefined && raw.final_unit_price !== null
        ? Math.max(0, Number(raw.final_unit_price))
        : listPrice;

      const lineGross = listPrice * qty;
      const linePreBill = manualUnit * qty;

      grossSubtotal += lineGross;
      preBillSubtotal += linePreBill;

      prepared.push({
        product_id: raw.product_id || null,
        product_name: prod ? prod.name : (raw.product_name || 'Item'),
        qty,
        unit_price: Number(listPrice.toFixed(2)),
        manual_unit: Number(manualUnit.toFixed(2)),
        line_gross: Number(lineGross.toFixed(2)),
        line_pre_bill: Number(linePreBill.toFixed(2)),
        current_stock: currentStock
      });
    }

    if (prepared.length === 0) {
      return res.status(400).json({ error: 'Valid sale items nahi mile.' });
    }

    const extraBillDiscount = Math.min(
      preBillSubtotal,
      Math.max(0, Number(bill_discount_amount) || 0)
    );

    const finalSaleItems = prepared.map(p => {
      const propBillDisc = preBillSubtotal > 0
        ? extraBillDiscount * (p.line_pre_bill / preBillSubtotal)
        : 0;
      const lineTotal = p.line_pre_bill < 0 ? p.line_pre_bill : Math.max(0, p.line_pre_bill - propBillDisc);
      const totalLineDisc = p.line_gross < 0 ? 0 : Math.max(0, p.line_gross - lineTotal);
      const finalUnitPrice = p.qty !== 0 ? Math.abs(lineTotal / p.qty) : 0;
      const discPct = p.line_gross > 0 ? (totalLineDisc / p.line_gross) * 100 : 0;

      return {
        product_id: p.product_id,
        product_name: p.product_name,
        qty: p.qty,
        unit_price: p.unit_price,
        final_unit_price: Number(finalUnitPrice.toFixed(2)),
        discount_amount: Number(totalLineDisc.toFixed(2)),
        discount_percent: Number(discPct.toFixed(2)),
        line_total: Number(lineTotal.toFixed(2))
      };
    });

    const totalAmount = Math.round(
      finalSaleItems.reduce((sum, i) => sum + i.line_total, 0)
    );
    const totalDiscountAmount = Math.round(
      Math.max(0, grossSubtotal - totalAmount)
    );
    const totalDiscountPercent = grossSubtotal > 0
      ? Number(((totalDiscountAmount / grossSubtotal) * 100).toFixed(2))
      : 0;

    let resolvedCustomerId = customer_id || null;
    let resolvedCustomerName = customer_name ? String(customer_name).trim() : 'Cash Sale';

    if (!resolvedCustomerId) {
      const { data: cashCust } = await supabase
        .from('customers')
        .select('id, name')
        .ilike('name', 'Cash Sale')
        .limit(1)
        .maybeSingle();

      if (cashCust) {
        resolvedCustomerId = cashCust.id;
        resolvedCustomerName = cashCust.name;
      } else {
        const { data: createdCash } = await supabase
          .from('customers')
          .insert([{ name: 'Cash Sale', phone: null }])
          .select('id, name')
          .single();
        if (createdCash) {
          resolvedCustomerId = createdCash.id;
          resolvedCustomerName = createdCash.name;
        }
      }
    } else if (!customer_name) {
      const { data: foundCust } = await supabase
        .from('customers')
        .select('name')
        .eq('id', resolvedCustomerId)
        .maybeSingle();
      if (foundCust && foundCust.name) resolvedCustomerName = foundCust.name;
    }

    const invoiceNo = await getNextInvoiceNo();

    const { data: saleRow, error: saleErr } = await supabase
      .from('sales')
      .insert([{
        invoice_no: invoiceNo,
        customer_id: resolvedCustomerId,
        salesman_name: salesman_name ? String(salesman_name).trim() : null,
        subtotal: Math.round(grossSubtotal),
        bill_discount_amount: totalDiscountAmount,
        bill_discount_percent: totalDiscountPercent,
        total_amount: totalAmount,
        paid_amount: totalAmount,
        payment_status: 'paid',
        payment_method
      }])
      .select()
      .single();

    if (saleErr) return res.status(400).json({ error: saleErr.message });

    const itemsToInsert = finalSaleItems.map(i => ({
      ...i,
      sale_id: saleRow.id
    }));

    const { error: itemsErr } = await supabase
      .from('sale_items')
      .insert(itemsToInsert);

    if (itemsErr) return res.status(400).json({ error: itemsErr.message });

    for (const p of prepared) {
      if (p.product_id && p.current_stock !== null) {
        const nextStock = Math.max(0, p.current_stock - p.qty);
        await supabase
          .from('products')
          .update({ stock_qty: nextStock, updated_at: new Date().toISOString() })
          .eq('id', p.product_id);
      }
    }

    return res.status(201).json({
      ...saleRow,
      customer_name: resolvedCustomerName,
      items: finalSaleItems
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.delete('/api/sales/:id', async (req, res) => {
  try {
    const { id } = req.params;

    const { error: itemsErr } = await supabase
      .from('sale_items')
      .delete()
      .eq('sale_id', id);

    if (itemsErr) return res.status(400).json({ error: itemsErr.message });

    const { error: saleErr } = await supabase
      .from('sales')
      .delete()
      .eq('id', id);

    if (saleErr) return res.status(400).json({ error: saleErr.message });

    return res.json({ deleted: true, id });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.use('/api', (req, res) => {
  return res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (req.originalUrl.startsWith('/api')) {
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
  return res.status(500).send(err.message || 'Server error');
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on http://localhost:${PORT}`);
});



