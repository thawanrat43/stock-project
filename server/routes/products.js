
import express from 'express';
import pool from '../config/db.js';

const router = express.Router();

// GET /api/products
// ดึงข้อมูลสินค้า พร้อมยอดรวมและตำแหน่งจัดเก็บ
router.get('/', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        p.id,
        p.sku,
        p.barcode,
        p.name,
        p.name_th,
        p.category,
        p.batch,
        p.supplier,
        p.unit,
        p.min_threshold,
        p.last_verified,
        p.verified_by,
        p.created_at,

        COALESCE(
          (
            SELECT SUM(sb.quantity)
            FROM stock_balances sb
            WHERE sb.product_id = p.id
          ),
          0
        ) AS quantity,

        COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'locationId', wl.id,
                'zone', wl.zone,
                'bin', wl.bin,
                'quantity', sb.quantity
              )
              ORDER BY wl.zone, wl.bin
            )
            FROM stock_balances sb
            INNER JOIN warehouse_locations wl
              ON wl.id = sb.location_id
            WHERE sb.product_id = p.id
              AND sb.quantity > 0
          ),
          '[]'::jsonb
        ) AS locations

      FROM products p
      ORDER BY p.id ASC
    `);

    const data = result.rows.map((item) => ({
      ...item,

      id: Number(item.id),
      quantity: Number(item.quantity),
      minThreshold: Number(item.min_threshold),

      nameTh: item.name_th,
      lastVerified: item.last_verified,
      verifiedBy: item.verified_by,

      // เลือกตำแหน่งแรกที่มียอดสินค้า
      zone: item.locations?.[0]?.zone || '',
      bin: item.locations?.[0]?.bin || '',
    }));

    return res.json({
      success: true,
      count: data.length,
      data,
    });
  } catch (error) {
    console.error('Get products error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถดึงข้อมูลสินค้าได้',
    });
  }
});

export default router;
