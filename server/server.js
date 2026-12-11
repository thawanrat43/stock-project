
import 'dotenv/config';
import express from 'express';
import cors from 'cors';

import productsRouter from './routes/products.js';
import stockRouter from './routes/stock.js';
import locationsRouter from './routes/locations.js';
import authRouter from './routes/auth.js';

import pool from './config/db.js';
import { authenticateToken } from './middleware/auth.js';

const app = express();

app.use(cors({
  origin: process.env.CLIENT_URL || 'http://localhost:3000',
}));

app.use(express.json());

// ตรวจสอบ Backend
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'Apex Stock Backend is running',
  });
});

// ตรวจสอบ PostgreSQL
app.get('/api/health/db', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT
        current_database() AS database,
        current_user AS username,
        NOW() AS server_time
    `);

    res.json({
      success: true,
      message: 'PostgreSQL connected successfully',
      data: result.rows[0],
    });
  } catch (error) {
    console.error('Database error:', error.message);

    res.status(500).json({
      success: false,
      message: 'Database connection failed',
    });
  }
});

// Login ไม่ต้องใช้ Token
app.use('/api/auth', authRouter);

// API ต่อไปนี้ต้อง Login ก่อน
app.use('/api/products', authenticateToken, productsRouter);
app.use('/api/stock', authenticateToken, stockRouter);
app.use('/api/locations', authenticateToken, locationsRouter);

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`Apex Stock API running at http://localhost:${PORT}`);
});
