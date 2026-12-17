import express from 'express';
import pool from '../config/db.js';

const router = express.Router();

// GET /api/locations
// Admin/Manager เห็นทุก Zone; Staff เห็นเฉพาะ Zone ที่ได้รับมอบหมาย
router.get('/', async (req, res) => {
  try {
    const isStaff = String(req.user?.role || '').toLowerCase() === 'staff';
    const result = await pool.query(
      `
        SELECT
          wl.id,
          wl.zone,
          wl.zone_id AS "zoneId",
          wz.zone_code AS "zoneCode",
          wz.zone_name AS "zoneName",
          wl.bin,
          wl.description
        FROM warehouse_locations wl
        LEFT JOIN warehouse_zones wz ON wz.id = wl.zone_id
        WHERE (
          $1::boolean = false
          OR EXISTS (
            SELECT 1
            FROM user_zones uz
            WHERE uz.user_id = $2
              AND uz.zone_id = wl.zone_id
          )
        )
        ORDER BY wl.zone ASC, wl.bin ASC
      `,
      [isStaff, req.user.id]
    );

    return res.json({
      success: true,
      count: result.rowCount,
      data: result.rows,
    });
  } catch (error) {
    console.error('Get locations error:', error.message);
    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถดึงตำแหน่งจัดเก็บได้',
    });
  }
});

export default router;