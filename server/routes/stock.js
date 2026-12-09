import express from 'express';
import pool from '../config/db.js';

const router = express.Router();

const ALLOWED_ACTIONS = [
  'Inbound',
  'Adjustment',
  'Verified',
  'Discrepancy',
];

// ==========================================
// POST /api/stock/adjust
// ปรับยอดสินค้า
// ==========================================
router.post('/adjust', async (req, res) => {
  const { productId, newQuantity, action, note } = req.body;

  const parsedProductId = Number(productId);
  const parsedQuantity = Number(newQuantity);

  if (
    !Number.isSafeInteger(parsedProductId) ||
    parsedProductId <= 0
  ) {
    return res.status(400).json({  
      success: false,
      message: 'รหัสสินค้าไม่ถูกต้อง',
    });
  }

  if (
    !Number.isFinite(parsedQuantity) ||
    parsedQuantity < 0 ||
    !ALLOWED_ACTIONS.includes(action)
  ) {
    return res.status(400).json({
      success: false,
      message: 'ข้อมูลปรับยอดไม่ถูกต้อง',
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    // ล็อก SKU เพื่อป้องกันการปรับยอดพร้อมกัน
    await client.query(
      'SELECT pg_advisory_xact_lock($1::bigint)',
      [parsedProductId]
    );

    // อ่านและล็อกยอดสต็อก
    const balanceResult = await client.query(
      `
        SELECT
          sb.id,
          sb.product_id,
          sb.location_id,
          sb.quantity,
          p.sku,
          p.unit
        FROM stock_balances sb
        JOIN products p
          ON p.id = sb.product_id
        WHERE sb.product_id = $1
        ORDER BY sb.id
        FOR UPDATE OF sb
      `,
      [parsedProductId]
    );

    if (balanceResult.rowCount === 0) {
      throw Object.assign(
        new Error('ไม่พบข้อมูลสต็อกสินค้า'),
        { statusCode: 404 }
      );
    }

    if (balanceResult.rowCount > 1) {
      throw Object.assign(
        new Error(
          'สินค้านี้มีหลายตำแหน่งจัดเก็บ กรุณาเลือก Bin ก่อนปรับยอด'
        ),
        { statusCode: 409 }
      );
    }

    const balance = balanceResult.rows[0];

    const currentQuantity = Number(balance.quantity);
    const delta = parsedQuantity - currentQuantity;

    // ปรับยอดคงเหลือ
    const updateResult = await client.query(
      `
        UPDATE stock_balances
        SET
          quantity = $1,
          updated_at = NOW()
        WHERE id = $2
        RETURNING quantity
      `,
      [parsedQuantity, balance.id]
    );

    // บันทึกประวัติการเคลื่อนไหว
    const movementResult = await client.query(
      `
        INSERT INTO stock_movements (
          product_id,
          location_id,
          user_id,
          action,
          delta,
          resulting_qty,
          note
        )
        VALUES ($1, $2, NULL, $3, $4, $5, $6)
        RETURNING id, created_at
      `,
      [
        parsedProductId,
        balance.location_id,
        action,
        delta,
        parsedQuantity,
        note || null,
      ]
    );

    await client.query('COMMIT');
    transactionStarted = false;

    return res.json({
      success: true,
      message: 'บันทึกสต็อกเรียบร้อยแล้ว',
      data: {
        productId: parsedProductId,
        sku: balance.sku,
        locationId: balance.location_id,
        previousQuantity: currentQuantity,
        quantity: Number(updateResult.rows[0].quantity),
        delta,
        action,
        note: note || '',
        unit: balance.unit,
        movementId: movementResult.rows[0].id,
        createdAt: movementResult.rows[0].created_at,
      },
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query('ROLLBACK');
    }

    console.error('Adjust stock error:', error.message);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : 'ไม่สามารถบันทึกการปรับยอดสต็อกได้',
    });

  } finally {
    client.release();
  }
});


// ==========================================
// POST /api/stock/transfer
// ย้ายสินค้าจาก Bin ต้นทางไปยัง Bin ปลายทาง
// รองรับการย้ายบางส่วนหรือทั้งหมด
// ==========================================
router.post('/transfer', async (req, res) => {
  const {
    productId,
    sourceLocationId,
    destinationLocationId,
    quantity,
    note,
  } = req.body;

  const parsedProductId = Number(productId);
  const sourceId = Number(sourceLocationId);
  const destinationIdFromRequest = Number(destinationLocationId);
  const transferQty = Number(quantity);

  // ตรวจสอบรหัสสินค้าและตำแหน่ง
  if (
    !Number.isSafeInteger(parsedProductId) ||
    parsedProductId <= 0 ||
    !Number.isSafeInteger(sourceId) ||
    sourceId <= 0 ||
    !Number.isSafeInteger(destinationIdFromRequest) ||
    destinationIdFromRequest <= 0
  ) {
    return res.status(400).json({
      success: false,
      message: 'ข้อมูลสินค้าและตำแหน่งจัดเก็บไม่ถูกต้อง',
    });
  }

  // ตรวจสอบจำนวนสินค้าที่ต้องการย้าย
  if (
    !Number.isFinite(transferQty) ||
    transferQty <= 0 ||
    Math.round(transferQty * 100) !== transferQty * 100
  ) {
    return res.status(400).json({
      success: false,
      message: 'จำนวนสินค้าที่ต้องการย้ายไม่ถูกต้อง',
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query('BEGIN');
    transactionStarted = true;

    // ล็อก SKU ป้องกันการปรับยอดและย้ายพร้อมกัน
    await client.query(
      'SELECT pg_advisory_xact_lock($1::bigint)',
      [parsedProductId]
    );

    // ตรวจสอบสินค้า
    const productResult = await client.query(
      `
        SELECT id, sku, name_th, unit
        FROM products
        WHERE id = $1
      `,
      [parsedProductId]
    );

    if (productResult.rowCount === 0) {
      throw Object.assign(
        new Error('ไม่พบสินค้า'),
        { statusCode: 404 }
      );
    }

    const product = productResult.rows[0];

    // ตรวจสอบตำแหน่งปลายทาง
    const destinationResult = await client.query(
      `
        SELECT id, zone, bin
        FROM warehouse_locations
        WHERE id = $1
        FOR SHARE
      `,
      [destinationIdFromRequest]
    );

    if (destinationResult.rowCount === 0) {
      throw Object.assign(
        new Error('ไม่พบตำแหน่งปลายทางในระบบ'),
        { statusCode: 404 }
      );
    }

    const destination = destinationResult.rows[0];
    const destinationId = Number(destination.id);

    // ตรวจสอบว่าต้นทางและปลายทางไม่ใช่ตำแหน่งเดียวกัน
    if (sourceId === destinationId) {
      throw Object.assign(
        new Error('ตำแหน่งต้นทางและปลายทางเป็นตำแหน่งเดียวกัน'),
        { statusCode: 400 }
      );
    }

    // อ่านและล็อกยอดสินค้าทุกตำแหน่งของ SKU นี้
    const balancesResult = await client.query(
      `
        SELECT id, location_id, quantity
        FROM stock_balances
        WHERE product_id = $1
        ORDER BY id
        FOR UPDATE
      `,
      [parsedProductId]
    );

    // ค้นหายอดต้นทาง
    const sourceBalance = balancesResult.rows.find(
      (row) => Number(row.location_id) === sourceId
    );

    if (!sourceBalance) {
      throw Object.assign(
        new Error('ไม่พบยอดสินค้าในตำแหน่งต้นทาง'),
        { statusCode: 404 }
      );
    }

    const sourceBefore = Number(sourceBalance.quantity);

    // ตรวจสอบจำนวนที่ย้ายไม่ให้เกินยอดจริง
    if (transferQty > sourceBefore) {
      throw Object.assign(
        new Error(
          `จำนวนที่ย้ายเกินยอดคงเหลือ ปัจจุบันมี ${sourceBefore}`
        ),
        { statusCode: 400 }
      );
    }

    const sourceAfter = sourceBefore - transferQty;

    // ค้นหายอดปลายทาง
    const destinationBalance = balancesResult.rows.find(
      (row) => Number(row.location_id) === destinationId
    );

    const destinationBefore = destinationBalance
      ? Number(destinationBalance.quantity)
      : 0;

    const destinationAfter = destinationBefore + transferQty;

    // หักเฉพาะจำนวนที่ย้ายออกจากต้นทาง
    await client.query(
      `
        UPDATE stock_balances
        SET
          quantity = $1,
          updated_at = NOW()
        WHERE id = $2
      `,
      [sourceAfter, sourceBalance.id]
    );

    // เพิ่มยอดที่ปลายทาง
    await client.query(
      `
        INSERT INTO stock_balances (
          product_id,
          location_id,
          quantity,
          updated_at
        )
        VALUES ($1, $2, $3, NOW())
        ON CONFLICT (product_id, location_id)
        DO UPDATE SET
          quantity = stock_balances.quantity + EXCLUDED.quantity,
          updated_at = NOW()
      `,
      [parsedProductId, destinationId, transferQty]
    );

    // บันทึกประวัติฝั่งต้นทาง
    await client.query(
      `
        INSERT INTO stock_movements (
          product_id,
          location_id,
          user_id,
          action,
          delta,
          resulting_qty,
          note
        )
        VALUES ($1, $2, NULL, 'Transfer', $3, $4, $5)
      `,
      [
        parsedProductId,
        sourceId,
        -transferQty,
        sourceAfter,
        note || `ย้ายสินค้าไปยัง ${destination.zone} · ${destination.bin}`,
      ]
    );

    // บันทึกประวัติฝั่งปลายทาง
    const movementResult = await client.query(
      `
        INSERT INTO stock_movements (
          product_id,
          location_id,
          user_id,
          action,
          delta,
          resulting_qty,
          note
        )
        VALUES ($1, $2, NULL, 'Transfer', $3, $4, $5)
        RETURNING id, created_at
      `,
      [
        parsedProductId,
        destinationId,
        transferQty,
        destinationAfter,
        note || `รับย้ายสินค้าจาก Location ID ${sourceId}`,
      ]
    );

    // ยืนยันการทำรายการ
    await client.query('COMMIT');
    transactionStarted = false;

    return res.json({
      success: true,
      message: 'ย้ายตำแหน่งสินค้าเรียบร้อยแล้ว',
      data: {
        productId: parsedProductId,
        sku: product.sku,
        quantity: transferQty,

        source: {
          locationId: sourceId,
          quantity: sourceAfter,
        },

        destination: {
          locationId: destinationId,
          zone: destination.zone,
          bin: destination.bin,
          quantity: destinationAfter,
        },

        movementId: movementResult.rows[0].id,
        createdAt: movementResult.rows[0].created_at,
      },
    });

  } catch (error) {
    if (transactionStarted) {
      await client.query('ROLLBACK');
    }

    console.error('Transfer stock error:', error.message);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : 'ไม่สามารถย้ายตำแหน่งสินค้าได้',
    });

  } finally {
    client.release();
  }
});
// ==========================================
// GET /api/stock/inbound/summary
// โหลดสรุปยอดรับสินค้าจากฐานข้อมูล
// ==========================================

// GET: สรุปยอดรับสินค้าแยกตาม PO และ SKU
router.get('/inbound/summary', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        ir.po_number AS "poNumber",
        p.sku,
        SUM(ir.quantity)::numeric AS "receivedQty"
      FROM inbound_receipts ir
      JOIN products p
        ON p.id = ir.product_id
      GROUP BY
        ir.po_number,
        p.sku
      ORDER BY
        ir.po_number,
        p.sku
    `);

    return res.json({
      success: true,
      data: result.rows.map((row) => ({
        ...row,
        receivedQty: Number(row.receivedQty),
      })),
    });

  } catch (error) {
    console.error(
      'Get inbound summary error:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถโหลดประวัติรับสินค้าเข้าได้',
    });
  }
});


// ==========================================
// POST /api/stock/inbound
// รับสินค้าเข้าบางส่วนหรือหลายครั้ง
// ==========================================


router.post('/inbound', async (req, res) => {
  const {
    requestId,
    poId,
    poNumber,
    sku,
    targetBin,
    quantity,
    expectedQty,
    operator,
  } = req.body;

  const qty = Number(quantity);
  const expected = Number(expectedQty);

  const po = String(poId || '').trim();
  const poNo = String(poNumber || '').trim();
  const code = String(sku || '').trim();
  const bin = String(targetBin || '').trim().toUpperCase();

  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // ตรวจสอบข้อมูลเบื้องต้น
  if (
    !uuid.test(String(requestId || '')) ||
    !po ||
    !poNo ||
    !code ||
    !bin ||
    !Number.isFinite(qty) ||
    qty <= 0 ||
    Math.round(qty * 100) !== qty * 100 ||
    !Number.isFinite(expected) ||
    expected <= 0 ||
    Math.round(expected * 100) !== expected * 100
  ) {
    return res.status(400).json({
      success: false,
      message: 'ข้อมูลรับสินค้าเข้าไม่ถูกต้อง',
    });
  }

  const client = await pool.connect();
  let begun = false;

  try {
    await client.query('BEGIN');
    begun = true;

    // ป้องกันการรับสินค้าพร้อมกัน
    // ใช้ PO Number และ SKU เป็นกุญแจล็อก
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1)::bigint)',
      [`${poNo}:${code.toUpperCase()}`]
    );

    // ป้องกัน Request ID ซ้ำ
    const duplicate = await client.query(
      `SELECT id
       FROM inbound_receipts
       WHERE request_id = $1`,
      [requestId]
    );

    if (duplicate.rowCount > 0) {
      throw Object.assign(
        new Error('รายการรับสินค้านี้ถูกบันทึกไปแล้ว'),
        { statusCode: 409 }
      );
    }

    // ค้นหาสินค้าจาก SKU
    const productResult = await client.query(
      `SELECT id, sku, name_th, name, unit
       FROM products
       WHERE UPPER(sku) = UPPER($1)
       FOR SHARE`,
      [code]
    );

    if (productResult.rowCount === 0) {
      throw Object.assign(
        new Error(`ไม่พบ SKU ${code} ในฐานข้อมูล`),
        { statusCode: 404 }
      );
    }

    const product = productResult.rows[0];

    // ค้นหาตำแหน่ง Bin
    const locationResult = await client.query(
      `SELECT id, zone, bin
       FROM warehouse_locations
       WHERE UPPER(bin) = $1
       FOR SHARE`,
      [bin]
    );

    if (locationResult.rowCount === 0) {
      throw Object.assign(
        new Error(`ไม่พบ Bin ${bin} ในฐานข้อมูล`),
        { statusCode: 404 }
      );
    }

    if (locationResult.rowCount > 1) {
      throw Object.assign(
        new Error(`พบ Bin ${bin} ซ้ำ กรุณาตรวจสอบข้อมูลคลัง`),
        { statusCode: 409 }
      );
    }

    const location = locationResult.rows[0];

    // ตรวจสอบยอดรับสะสมด้วย PO Number และ Product ID
    // ไม่ใช้ po_id เป็นเงื่อนไขหลักอีกต่อไป
    const receivedResult = await client.query(
      `SELECT
         COALESCE(SUM(quantity), 0)::numeric AS total
       FROM inbound_receipts
       WHERE po_number = $1
         AND product_id = $2`,
      [poNo, product.id]
    );

    const receivedBefore = Number(
      receivedResult.rows[0].total
    );

    const remaining = Math.max(
      0,
      expected - receivedBefore
    );

    // ป้องกันการรับเกินจำนวนสั่งซื้อ
    if (remaining <= 0) {
      throw Object.assign(
        new Error('รายการนี้รับครบตามจำนวนสั่งซื้อแล้ว'),
        { statusCode: 409 }
      );
    }

    if (qty > remaining) {
      throw Object.assign(
        new Error(
          `จำนวนรับเกินยอดคงเหลือ รับได้อีก ${remaining}`
        ),
        { statusCode: 400 }
      );
    }

    // เพิ่มยอดสต็อกใน Bin
    const balance = await client.query(
      `INSERT INTO stock_balances
        (product_id, location_id, quantity, updated_at)
       VALUES ($1, $2, $3, NOW())

       ON CONFLICT (product_id, location_id)
       DO UPDATE SET
         quantity = stock_balances.quantity + EXCLUDED.quantity,
         updated_at = NOW()

       RETURNING quantity`,
      [
        product.id,
        location.id,
        qty,
      ]
    );

    const resultingQty = Number(
      balance.rows[0].quantity
    );

    // บันทึกประวัติ Stock Movement
    const note = `รับสินค้าเข้าตามใบสั่งซื้อ ${poNo}`;

    const movement = await client.query(
      `INSERT INTO stock_movements
        (
          product_id,
          location_id,
          user_id,
          action,
          delta,
          resulting_qty,
          note
        )
       VALUES ($1, $2, NULL, 'Inbound', $3, $4, $5)
       RETURNING id, created_at`,
      [
        product.id,
        location.id,
        qty,
        resultingQty,
        note,
      ]
    );

    // บันทึกประวัติรับสินค้า
    // บันทึกประวัติรับสินค้า
    await client.query(
      `
        INSERT INTO inbound_receipts
        (
          request_id,
          po_id,
          po_number,
          product_id,
          location_id,
          quantity,
          movement_id,
          operator
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      `,
      [
        requestId,
        po,
        poNo,
        product.id,
        location.id,
        qty,
        movement.rows[0].id,
        String(operator || 'ฝ่ายรับสินค้าเข้า').trim(),
      ]
    );

    await client.query('COMMIT');
    begun = false;

    return res.json({
      success: true,
      message: 'บันทึกรับสินค้าเข้าเรียบร้อยแล้ว',

      data: {
        productId: Number(product.id),
        sku: product.sku,
        itemName: product.name_th || product.name,

        locationId: Number(location.id),
        zone: location.zone,
        bin: location.bin,

        receivedThisTime: qty,
        receivedTotal: receivedBefore + qty,
        remaining: expected - receivedBefore - qty,
        expectedQty: expected,

        quantity: resultingQty,
        unit: product.unit,

        movementId: movement.rows[0].id,
        createdAt: movement.rows[0].created_at,

        operator: operator || 'ฝ่ายรับสินค้าเข้า',
      },
    });

  } catch (error) {
    if (begun) {
      await client.query('ROLLBACK');
    }

    console.error(
      'Inbound stock error:',
      error.message
    );

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : 'ไม่สามารถบันทึกรับสินค้าเข้าได้',
    });

  } finally {
    client.release();
  }
});

// ==========================================
// GET /api/stock/inbound/history
// ประวัติการรับสินค้าเข้าคลัง
// ==========================================

router.get('/inbound/history', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();

    const result = await pool.query(
      `
        SELECT
          ir.id AS "receiptId",
          ir.po_id AS "poId",
          ir.po_number AS "poNumber",
          p.id AS "productId",
          p.sku,
          COALESCE(p.name_th, p.name) AS "productName",
          p.unit,
          wl.zone,
          wl.bin,
          ir.quantity,
          ir.operator,
          ir.movement_id AS "movementId",
          ir.received_at AS "receivedAt"
        FROM inbound_receipts ir
        JOIN products p
          ON p.id = ir.product_id
        JOIN warehouse_locations wl
          ON wl.id = ir.location_id
        WHERE
          $1 = ''
          OR ir.po_number ILIKE '%' || $1 || '%'
          OR p.sku ILIKE '%' || $1 || '%'
          OR COALESCE(p.name_th, p.name, '') ILIKE '%' || $1 || '%'
          OR wl.bin ILIKE '%' || $1 || '%'
        ORDER BY ir.received_at DESC, ir.id DESC
        LIMIT 500
      `,
      [search]
    );

    return res.json({
      success: true,
      count: result.rowCount,
      data: result.rows.map((row) => ({
        ...row,
        receiptId: Number(row.receiptId),
        productId: Number(row.productId),
        quantity: Number(row.quantity),
        movementId: row.movementId
          ? Number(row.movementId)
          : null,
      })),
    });

  } catch (error) {
    console.error(
      'Get inbound history error:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถโหลดประวัติการรับสินค้าได้',
    });
  }
});

// ==========================================
// GET /api/stock/outbound/history
// ประวัติการนำสินค้าออกจากคลัง แยกประเภท
// ==========================================

router.get('/outbound/history', async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();

    const result = await pool.query(
      `
        SELECT
          sm.id AS "movementId",
          sm.product_id AS "productId",
          sm.location_id AS "locationId",
          p.sku,
          COALESCE(p.name_th, p.name) AS "productName",
          p.unit,
          wl.zone,
          wl.bin,
          sm.action,
          CASE
            WHEN sm.action = 'Outbound' THEN 'เบิกสินค้าออก'
            WHEN sm.action = 'Adjustment'
              AND sm.note ILIKE '%เบิกจ่าย%'
              THEN 'เบิกสินค้าออก'
            WHEN sm.action = 'Adjustment'
              THEN 'ปรับลดสต็อก'
            WHEN sm.action = 'Discrepancy'
              THEN 'ชำรุด/ตัดจำหน่าย'
          END AS category,
          ABS(sm.delta)::numeric AS quantity,
          sm.delta,
          sm.resulting_qty AS "resultingQty",
          sm.note,
          sm.created_at AS "createdAt"
        FROM stock_movements sm
        JOIN products p
          ON p.id = sm.product_id
        JOIN warehouse_locations wl
          ON wl.id = sm.location_id
        WHERE sm.delta < 0
          AND ($2 = '' OR sm.created_at >= $2::date)
          AND ($3 = '' OR sm.created_at < $3::date)
          AND sm.action IN (
            'Outbound',
            'Adjustment',
            'Discrepancy'
          )
          AND (
            $1 = ''
            OR p.sku ILIKE '%' || $1 || '%'
            OR COALESCE(p.name_th, p.name, '') ILIKE '%' || $1 || '%'
            OR wl.bin ILIKE '%' || $1 || '%'
            OR COALESCE(sm.note, '') ILIKE '%' || $1 || '%'
          )
        ORDER BY sm.created_at DESC, sm.id DESC
        LIMIT 5000
      `,
      [search, startDate, endDate]
    );

    return res.json({
      success: true,
      count: result.rowCount,
      data: result.rows.map((row) => ({
        ...row,
        movementId: Number(row.movementId),
        productId: Number(row.productId),
        locationId: Number(row.locationId),
        quantity: Number(row.quantity),
        delta: Number(row.delta),
        resultingQty: Number(row.resultingQty),
      })),
    });

  } catch (error) {
    console.error(
      'Get outbound history error:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถโหลดประวัติการนำสินค้าออกได้',
    });
  }
});


// ==========================================
// GET /api/stock/ledger/history
// บัญชีวัสดุรวมทุก Bin ตาม SKU พร้อมยอดยกมาก่อนช่วงเวลา
// Transfer ไม่แสดงเป็นรับ/จ่าย และไม่กระทบยอดรวม SKU
// ==========================================
router.get('/ledger/history', async (req, res) => {
  try {
    const startDate = String(req.query.startDate || '').trim();
    const endDate = String(req.query.endDate || '').trim();
    const search = String(req.query.search || '').trim();

    const result = await pool.query(`
      WITH current_totals AS (
        SELECT product_id, SUM(quantity)::numeric AS current_qty
        FROM stock_balances
        GROUP BY product_id
      ),
      movement_totals AS (
        SELECT product_id,
          COALESCE(SUM(delta) FILTER (WHERE action <> 'Transfer'), 0)::numeric AS movement_total
        FROM stock_movements
        GROUP BY product_id
      ),
      opening AS (
        SELECT p.id AS product_id,
          (COALESCE(ct.current_qty, 0) - COALESCE(mt.movement_total, 0)
            + COALESCE(SUM(sm.delta) FILTER (
                WHERE sm.action <> 'Transfer'
                  AND ($1 = '' OR sm.created_at < $1::date)
              ), 0))::numeric AS opening_qty
        FROM products p
        LEFT JOIN current_totals ct ON ct.product_id = p.id
        LEFT JOIN movement_totals mt ON mt.product_id = p.id
        LEFT JOIN stock_movements sm ON sm.product_id = p.id
        GROUP BY p.id, ct.current_qty, mt.movement_total
      ),
      ranged AS (
        SELECT sm.id, sm.product_id, sm.action, sm.delta, sm.note,
          sm.created_at, p.sku, COALESCE(p.name_th, p.name) AS product_name,
          p.unit, sm.user_id,
          SUM(CASE WHEN sm.action <> 'Transfer' THEN sm.delta ELSE 0 END)
            OVER (PARTITION BY sm.product_id ORDER BY sm.created_at, sm.id
              ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_delta
        FROM stock_movements sm
        JOIN products p ON p.id = sm.product_id
        WHERE ($1 = '' OR sm.created_at >= $1::date)
          AND ($2 = '' OR sm.created_at < $2::date)
          AND sm.action <> 'Transfer'
      )
      SELECT r.id AS "movementId", r.product_id AS "productId", r.sku,
        r.product_name AS "productName", r.unit, r.action, r.delta,
        CASE WHEN r.delta > 0 THEN r.delta ELSE 0 END::numeric AS "inboundQty",
        CASE WHEN r.delta < 0 THEN ABS(r.delta) ELSE 0 END::numeric AS "outboundQty",
        (o.opening_qty + r.running_delta)::numeric AS "balanceAfter",
        o.opening_qty::numeric AS "openingQty", r.note,
        r.created_at AS "createdAt",
        CASE WHEN r.action = 'Inbound' THEN 'รับสินค้าเข้า'
          WHEN r.action = 'Discrepancy' THEN 'ชำรุด/ตัดจำหน่าย'
          WHEN r.action = 'Outbound' THEN 'เบิกสินค้าออก'
          ELSE 'ปรับยอด' END AS "actionLabel"
      FROM ranged r
      JOIN opening o ON o.product_id = r.product_id
      WHERE ($3 = '' OR r.sku ILIKE '%' || $3 || '%'
        OR r.product_name ILIKE '%' || $3 || '%'
        OR COALESCE(r.note, '') ILIKE '%' || $3 || '%')
      ORDER BY r.sku, r.created_at, r.id
      LIMIT 20000
    `, [startDate, endDate, search]);

    return res.json({
      success: true,
      count: result.rowCount,
      data: result.rows.map((row) => ({
        ...row,
        movementId: Number(row.movementId),
        productId: Number(row.productId),
        delta: Number(row.delta),
        inboundQty: Number(row.inboundQty),
        outboundQty: Number(row.outboundQty),
        balanceAfter: Number(row.balanceAfter),
        openingQty: Number(row.openingQty),
      })),
    });
  } catch (error) {
    console.error('Get ledger history error:', error.message);
    return res.status(500).json({ success: false, message: 'ไม่สามารถโหลดบัญชีวัสดุได้' });
  }
});


// ==========================================
// GET /api/stock/ledger/history
// บัญชีวัสดุ รวมทุก Bin ตาม SKU
// ==========================================

router.get('/ledger/history', async (req, res) => {
  try {
    const startDate = String(
      req.query.startDate || ''
    ).trim();

    const endDate = String(
      req.query.endDate || ''
    ).trim();

    const search = String(
      req.query.search || ''
    ).trim();

    const validDate = (value) =>
      !value || /^\d{4}-\d{2}-\d{2}$/.test(value);

    if (
      !validDate(startDate) ||
      !validDate(endDate)
    ) {
      return res.status(400).json({
        success: false,
        message: 'รูปแบบวันที่ไม่ถูกต้อง',
      });
    }

    if (
      startDate &&
      endDate &&
      startDate >= endDate
    ) {
      return res.status(400).json({
        success: false,
        message: 'ช่วงวันที่ไม่ถูกต้อง',
      });
    }

    const result = await pool.query(
      `
      WITH current_stock AS (
        SELECT
          product_id,
          SUM(quantity)::numeric AS current_qty
        FROM stock_balances
        GROUP BY product_id
      ),

      net_since_start AS (
        SELECT
          sm.product_id,
          SUM(sm.delta)::numeric AS net_delta
        FROM stock_movements sm
        WHERE sm.action <> 'Transfer'
          AND (
            $1::date IS NULL
            OR sm.created_at >= $1::date
          )
        GROUP BY sm.product_id
      ),

      product_base AS (
        SELECT
          p.id AS product_id,
          p.sku,
          COALESCE(p.name_th, p.name) AS product_name,
          p.unit,
          COALESCE(
            cs.current_qty,
            0
          )::numeric AS current_qty,

          (
            COALESCE(cs.current_qty, 0)
            -
            COALESCE(ns.net_delta, 0)
          )::numeric AS opening_qty

        FROM products p

        LEFT JOIN current_stock cs
          ON cs.product_id = p.id

        LEFT JOIN net_since_start ns
          ON ns.product_id = p.id

        WHERE
          $3 = ''
          OR p.sku ILIKE '%' || $3 || '%'
          OR COALESCE(
            p.name_th,
            p.name,
            ''
          ) ILIKE '%' || $3 || '%'
      ),

      period_movements AS (
        SELECT
          sm.id AS movement_id,
          sm.product_id,
          sm.action,
          sm.delta::numeric AS delta,
          sm.note,
          sm.created_at,
          ir.po_number,

          NULL::text AS operator_email,

          wl.zone,
          wl.bin

        FROM stock_movements sm

        LEFT JOIN inbound_receipts ir
          ON ir.movement_id = sm.id

        LEFT JOIN warehouse_locations wl
          ON wl.id = sm.location_id

        JOIN product_base pb
          ON pb.product_id = sm.product_id

        WHERE sm.action <> 'Transfer'
          AND sm.delta <> 0

          AND (
            $1::date IS NULL
            OR sm.created_at >= $1::date
          )

          AND (
            $2::date IS NULL
            OR sm.created_at < $2::date
          )
      ),

      calculated AS (
        SELECT
          pb.product_id,
          pb.sku,
          pb.product_name,
          pb.unit,
          pb.opening_qty,
          pb.current_qty,

          pm.movement_id,
          pm.action,
          pm.delta,
          pm.note,
          pm.created_at,
          pm.po_number,
          pm.operator_email,
          pm.zone,
          pm.bin,

          (
            pb.opening_qty
            +
            SUM(
              COALESCE(pm.delta, 0)
            ) OVER (
              PARTITION BY pb.product_id
              ORDER BY
                pm.created_at,
                pm.movement_id
              ROWS BETWEEN
                UNBOUNDED PRECEDING
                AND CURRENT ROW
            )
          )::numeric AS balance_after

        FROM product_base pb

        LEFT JOIN period_movements pm
          ON pm.product_id = pb.product_id
      )

      SELECT
        product_id AS "productId",
        sku,
        product_name AS "productName",
        unit,

        opening_qty AS "openingQty",
        current_qty AS "currentQty",

        movement_id AS "movementId",
        action,

        COALESCE(
          delta,
          0
        )::numeric AS delta,

        CASE
          WHEN delta > 0 THEN delta
          ELSE 0
        END::numeric AS "inboundQty",

        CASE
          WHEN delta < 0 THEN ABS(delta)
          ELSE 0
        END::numeric AS "outboundQty",

        balance_after AS "balanceAfter",

        created_at AS "createdAt",

        COALESCE(
          po_number,
          CASE
            WHEN action = 'Inbound'
              THEN 'รับสินค้าเข้า'
            ELSE ''
          END
        ) AS counterparty,

        movement_id::text AS "documentNo",

        operator_email AS operator,

        zone,
        bin,
        note

      FROM calculated

      WHERE
        current_qty <> 0
        OR movement_id IS NOT NULL

      ORDER BY
        sku,
        created_at NULLS FIRST,
        movement_id NULLS FIRST
      `,
      [
        startDate || null,
        endDate || null,
        search,
      ]
    );

    return res.json({
      success: true,
      count: result.rowCount,

      data: result.rows.map((row) => ({
        ...row,

        productId: Number(row.productId),

        openingQty: Number(
          row.openingQty || 0
        ),

        currentQty: Number(
          row.currentQty || 0
        ),

        movementId:
          row.movementId == null
            ? null
            : Number(row.movementId),

        delta: Number(row.delta || 0),

        inboundQty: Number(
          row.inboundQty || 0
        ),

        outboundQty: Number(
          row.outboundQty || 0
        ),

        balanceAfter: Number(
          row.balanceAfter || 0
        ),
      })),
    });

  } catch (error) {
    console.error(
      'Get ledger history error:',
      error.message
    );

    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถโหลดข้อมูลบัญชีวัสดุได้',
    });
  }
});

export default router;
