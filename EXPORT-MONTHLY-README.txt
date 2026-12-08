การส่งออก Excel รายเดือน

1) Frontend: ไฟล์ src/components/AuditLogView.jsx และ src/utils/exportOutboundExcel.js ถูกปรับแล้ว
2) คัดลอกไฟล์ server-patch/routes/stock.js ไปแทนไฟล์ server/routes/stock.js ในโปรเจกต์ Backend ของคุณ (ไฟล์นี้อ้างอิงจาก stock.js ที่คุณส่งมา)
3) ตรวจสอบว่า server.js mount router ที่ /api/stock เช่น app.use('/api/stock', stockRoutes)
4) API รองรับ GET /api/stock/outbound/history?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD และ GET /api/stock/ledger/history?startDate=...&endDate=...
5) ถ้า Backend ไม่ได้อยู่ localhost:4000 ให้กำหนด VITE_API_URL ใน .env ของ Vite เช่น VITE_API_URL=http://localhost:4000/api
6) ช่วงปีใช้ ค.ศ. ในช่องปี (เช่น 2026); เดือนเลือกจากช่องเดือนของเบราว์เซอร์
7) บัญชีวัสดุรวมทุก Bin ตาม SKU; Transfer ไม่ถูกแสดงเป็นรับ/จ่าย และถูกตัดออกจากยอดสะสม

ข้อจำกัด/ตรวจสอบก่อนใช้งานจริง:
- API ledger คำนวณยอดยกมาจากยอด stock_balances ปัจจุบัน ลบยอด movement สะสมย้อนหลัง เพื่ออนุมานยอดตั้งต้น หากมีการแก้ stock_balances โดยไม่บันทึก stock_movements อาจทำให้ยอดย้อนหลังคลาดเคลื่อน
- ใบเบิกพัสดุใช้แบบฟอร์มเปล่าใน template และแสดงได้สูงสุด 15 รายการต่อหน้า; รายการมากกว่านั้นต้องทำหน้าใบต่อ
- ฟิลด์ผู้ดำเนินการ/เลขที่เอกสารใน stock_movements ปัจจุบันอาจไม่มีข้อมูล จึงเว้นว่างหรือใช้ Movement ID ตามที่มี

