
import jwt from 'jsonwebtoken';
import pool from '../config/db.js';

// ตรวจสอบ JWT และสถานะบัญชีผู้ใช้
export const authenticateToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');

    if (scheme !== 'Bearer' || !token) {
      return res.status(401).json({
        success: false,
        message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน',
        code: 'TOKEN_REQUIRED',
      });
    }

    const secret = process.env.AUTH_JWT_SECRET;

    if (!secret) {
      console.error('AUTH_JWT_SECRET is missing');

      return res.status(500).json({
        success: false,
        message: 'ระบบยืนยันตัวตนยังไม่ได้ตั้งค่า',
      });
    }

    const decoded = jwt.verify(token, secret, {
      issuer: 'MEAMS',
      audience: 'MEAMS-CLIENT',
    });

    if (!decoded.userId) {
      return res.status(401).json({
        success: false,
        message: 'Token ไม่ถูกต้อง',
      });
    }

    // ตรวจสอบบัญชีจริงจากฐานข้อมูลทุกครั้ง
    const result = await pool.query(
      `SELECT id, username, full_name, email, role, status
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [decoded.userId]
    );

    if (result.rowCount === 0) {
      return res.status(401).json({
        success: false,
        message: 'ไม่พบบัญชีผู้ใช้งาน',
      });
    }

    const user = result.rows[0];

    if (String(user.status).toLowerCase() !== 'active') {
      return res.status(403).json({
        success: false,
        message: 'บัญชีนี้ถูกระงับหรือปิดใช้งาน',
        code: 'ACCOUNT_INACTIVE',
      });
    }

    req.user = {
      id: user.id,
      username: user.username,
      fullName: user.full_name,
      email: user.email,
      role: user.role,
    };

    next();
  } catch (error) {
    if (
      error.name === 'TokenExpiredError' ||
      error.name === 'JsonWebTokenError' ||
      error.name === 'NotBeforeError'
    ) {
      return res.status(401).json({
        success: false,
        message: 'Session หมดอายุหรือ Token ไม่ถูกต้อง กรุณาเข้าสู่ระบบใหม่',
        code: 'TOKEN_INVALID',
      });
    }

    console.error('Authentication error:', error);

    return res.status(500).json({
      success: false,
      message: 'ไม่สามารถตรวจสอบสิทธิ์ผู้ใช้งานได้',
    });
  }
};

// ตรวจสอบสิทธิ์ตาม Role
export const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'กรุณาเข้าสู่ระบบก่อนใช้งาน',
      });
    }

    const role = String(req.user.role || '').toLowerCase();

    const allowed = allowedRoles.some(
      (item) => String(item).toLowerCase() === role
    );

    if (!allowed) {
      return res.status(403).json({
        success: false,
        message: 'คุณไม่มีสิทธิ์ดำเนินการนี้',
        code: 'FORBIDDEN',
      });
    }

    next();
  };
};
