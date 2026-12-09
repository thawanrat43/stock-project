
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import pool from '../config/db.js';

const router = express.Router();

// POST /api/auth/login
// เข้าสู่ระบบด้วย Username หรือ Email
router.post('/login', async (req, res) => {
  try {
    const { identifier, password, rememberMe = false } = req.body;

    const loginId = String(identifier || '').trim();
    const loginPassword = String(password || '');

    if (!loginId || !loginPassword) {
      return res.status(400).json({
        success: false,
        message: 'กรุณากรอกชื่อผู้ใช้หรืออีเมล และรหัสผ่าน',
      });
    }

    // ตรวจสอบว่ามี JWT Secret ใน .env
    const jwtSecret = process.env.AUTH_JWT_SECRET;

    if (!jwtSecret) {
      console.error('AUTH_JWT_SECRET is missing');

      return res.status(500).json({
        success: false,
        message: 'ระบบยืนยันตัวตนยังไม่ได้ตั้งค่า',
      });
    }

    // ค้นหาด้วย Username หรือ Email โดยไม่สนตัวพิมพ์เล็ก/ใหญ่
    const result = await pool.query(
      `
        SELECT
          id,
          username,
          password_hash,
          full_name,
          email,
          role,
          status
        FROM users
        WHERE LOWER(username) = LOWER($1)
           OR LOWER(email) = LOWER($1)
        LIMIT 1
      `,
      [loginId]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({
        success: false,
        message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
      });
    }

    const user = result.rows[0];

    // ตรวจสอบสถานะบัญชี
    if (String(user.status).toLowerCase() !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'บัญชีนี้ยังไม่ได้เปิดใช้งาน กรุณาติดต่อผู้ดูแลระบบ',
      });
    }

    // ตรวจสอบ Password Hash
    const passwordValid = await bcrypt.compare(
      loginPassword,
      user.password_hash
    );

    if (!passwordValid) {
      return res.status(401).json({
        success: false,
        message: 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง',
      });
    }

    // สร้าง JWT Token
    const token = jwt.sign(
      {
        userId: String(user.id),
        username: user.username,
        role: user.role,
      },
      jwtSecret,
      {
        expiresIn: rememberMe ? '30d' : '8h',
        issuer: 'MEAMS',
        audience: 'MEAMS-CLIENT',
      }
    );

    // ส่งข้อมูลผู้ใช้โดยไม่ส่ง Password Hash กลับไป
    return res.json({
      success: true,
      message: 'เข้าสู่ระบบสำเร็จ',
      token,
      expiresIn: rememberMe ? '30d' : '8h',
      user: {
        id: String(user.id),
        username: user.username,
        fullName: user.full_name,
        email: user.email,
        role: user.role,
        status: user.status,
      },
    });
  } catch (error) {
    console.error('Login API Error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'เกิดข้อผิดพลาดในการเข้าสู่ระบบ กรุณาลองใหม่',
    });
  }
});

export default router;
