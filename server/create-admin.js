
import 'dotenv/config';
import readline from 'node:readline';
import bcrypt from 'bcryptjs';
import pool from '../config/db.js';

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
});

const ask = (question) =>
  new Promise((resolve) => {
    rl.question(question, resolve);
  });

function askHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY || !process.stdin.setRawMode) {
      rl.question(question, resolve);
      return;
    }

    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');

    let value = '';

    const onData = (key) => {
      if (key === '\u0003') {
        process.stdin.setRawMode(false);
        process.exit(1);
      }

      if (key === '\r' || key === '\n') {
        process.stdin.setRawMode(false);
        process.stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value);
        return;
      }

      if (key === '\u007f' || key === '\b') {
        value = value.slice(0, -1);
        return;
      }

      if (key >= ' ') {
        value += key;
        process.stdout.write('*');
      }
    };

    process.stdin.on('data', onData);
  });
}

async function main() {
  try {
    console.log('\n=== MEAMS : สร้างบัญชี Admin ===\n');

    // ป้องกันการสร้าง Admin ซ้ำโดยไม่ตั้งใจ
    const countResult = await pool.query(
      'SELECT COUNT(*)::int AS total FROM users'
    );

    if (countResult.rows[0].total > 0) {
      throw new Error(
        'พบข้อมูลผู้ใช้ในระบบแล้ว ยกเลิกการสร้างบัญชีเริ่มต้นเพื่อป้องกันการเพิ่ม Admin ซ้ำ'
      );
    }

    const username = (await ask('Username: ')).trim();
    const email = (await ask('Email: ')).trim().toLowerCase();
    const fullName = (await ask('ชื่อ-นามสกุล: ')).trim();

    const password = await askHidden('Password: ');
    const confirmPassword = await askHidden('ยืนยัน Password: ');

    if (!username || !email || !fullName) {
      throw new Error('กรุณากรอก Username, Email และชื่อ-นามสกุลให้ครบ');
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Error('รูปแบบ Email ไม่ถูกต้อง');
    }

    if (password.length < 8) {
      throw new Error('รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร');
    }

    if (password !== confirmPassword) {
      throw new Error('รหัสผ่านทั้งสองครั้งไม่ตรงกัน');
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await pool.query(
      `
        INSERT INTO users (
          username,
          password_hash,
          full_name,
          email,
          role,
          status
        )
        VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [
        username,
        passwordHash,
        fullName,
        email,
        'admin',
        'active',
      ]
    );

    console.log('\nสร้างบัญชี Admin สำเร็จ');
    console.log('Username:', username);
    console.log('Email:', email);
    console.log('Role: admin');
    console.log('Status: active');
    console.log('\nสามารถใช้ Username หรือ Email เข้าสู่ระบบได้');
  } finally {
    rl.close();
    await pool.end();
  }
}

main().catch((error) => {
  console.error('\nสร้างบัญชีไม่สำเร็จ:', error.message);
  process.exitCode = 1;
});
