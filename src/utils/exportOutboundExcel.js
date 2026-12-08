import * as XLSX from 'xlsx';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';
const TEMPLATE_URL = '/templates/stock-forms.xlsx';
const dateText = (value) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString('th-TH');
};
const cell = (ws, address, value) => {
  if (value === undefined || value === null) return;
  const old = ws[address] || { t: typeof value === 'number' ? 'n' : 's' };
  ws[address] = { ...old, v: value, t: typeof value === 'number' ? 'n' : 's' };
};
const setRows = (ws, startRow, rows, columns) => {
  rows.forEach((row, index) => {
    columns.forEach((key, col) => {
      const address = XLSX.utils.encode_cell({ r: startRow - 1 + index, c: col });
      cell(ws, address, row[key]);
    });
  });
};
const safeName = (value) => String(value || '').replace(/[\\/:*?"<>|]/g, '-');
const formatPeriod = ({ period, month, year }) => {
  if (period === 'all') return 'ข้อมูลทั้งหมด';
  if (period === 'year') return `ปี${Number(year) + 543}`;
  return `${month}-${Number(year) + 543}`;
};


function dateRange({ period, month, year }) {
  if (period === 'all') {
    return {
      startDate: '',
      endDate: '',
    };
  }

  if (period === 'year') {
    const selectedYear = Number(year);

    if (
      !Number.isInteger(selectedYear) ||
      selectedYear < 2000 ||
      selectedYear > 2100
    ) {
      throw new Error('กรุณาเลือกปีให้ถูกต้อง');
    }

    return {
      startDate: `${selectedYear}-01-01`,
      endDate: `${selectedYear + 1}-01-01`,
    };
  }

  if (
    typeof month !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)
  ) {
    throw new Error('กรุณาเลือกเดือนและปีที่ต้องการส่งออก');
  }

  const [y, m] = month.split('-').map(Number);
  const next = new Date(Date.UTC(y, m, 1));

  return {
    startDate: `${month}-01`,
    endDate: `${next.getUTCFullYear()}-${String(
      next.getUTCMonth() + 1
    ).padStart(2, '0')}-01`,
  };
}


async function getJson(path, params) {
  const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null));
  const response = await fetch(`${API_BASE}/stock/${path}?${query.toString()}`);
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || 'ไม่สามารถดึงข้อมูลจากฐานข้อมูลได้');
  return result.data || [];
}
async function loadTemplate() {
  const response = await fetch(TEMPLATE_URL);
  if (!response.ok) throw new Error('ไม่สามารถโหลดไฟล์แบบฟอร์ม Excel ได้');
  return XLSX.read(await response.arrayBuffer(), { type: 'array', cellStyles: true });
}
function addSheet(wb, name, headers, rows) {
  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
  ws['!cols'] = headers.map((h) => ({ wch: Math.max(14, String(h).length + 4) }));
  if (ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
  XLSX.utils.book_append_sheet(wb, ws, name);
}
function save(wb, type, periodLabel) {
  XLSX.writeFile(wb, `รายงาน${type}-${safeName(periodLabel)}.xlsx`);
}

export async function exportOutboundExcel(type, periodOptions) {
  const range = dateRange(periodOptions);
  const periodLabel = formatPeriod(periodOptions);
  const params = { ...range, search: periodOptions.search || '' };
  const wb = await loadTemplate();

  if (type === 'ledger') {
    const ledger = await getJson('ledger/history', params);
    if (!ledger.length) throw new Error('ไม่พบประวัติบัญชีวัสดุในช่วงเวลาที่เลือก');
    const grouped = new Map();
    for (const row of ledger) {
      if (!grouped.has(row.productId)) grouped.set(row.productId, []);
      grouped.get(row.productId).push(row);
    }
    // สร้างหนึ่งชีตต่อสินค้า เพื่อให้แบบ สตก.4-6 ระบุชื่อและรหัสสินค้าได้ชัดเจน
    wb.SheetNames = [];
    wb.Sheets = {};
    for (const [productId, entries] of grouped) {
      const first = entries[0];
      const ws = XLSX.utils.aoa_to_sheet([
        ['สตก. 4-6'], ['บัญชีวัสดุ'],
        [`ส่วนราชการ`, '', '', '', '', '', `หน่วยงาน`],
        [`ประเภท`, '', `ชื่อหรือชนิดวัสดุ: ${first.productName}`, '', '', '', `รหัส: ${first.sku}`],
        [`ขนาดหรือลักษณะ`, '', '', '', '', '', `หน่วยนับ: ${first.unit || ''}`],
        [`ที่เก็บ: ทุก Bin`, '', '', '', '', '', `ยอดยกมา: ${Number(first.openingQty) || 0}`],
        [],
        ['วัน เดือน ปี', 'รับจาก/จ่ายให้', 'เลขที่เอกสาร', 'ราคาต่อหน่วย (บาท)', 'รับ', 'จ่าย', 'คงเหลือ', 'หมายเหตุ'],
      ]);
      const data = entries.map((x) => [
        dateText(x.createdAt), x.counterparty || x.actionLabel, x.movementId,
        '', Number(x.inboundQty) || 0, Number(x.outboundQty) || 0,
        Number(x.balanceAfter) || 0, x.note || '',
      ]);
      XLSX.utils.sheet_add_aoa(ws, data, { origin: 'A9' });
      ws['!cols'] = [{wch:16},{wch:24},{wch:18},{wch:18},{wch:12},{wch:12},{wch:14},{wch:32}];
      const sheetName = safeName(`${first.sku}-${first.productName}`).slice(0, 31) || String(productId);
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
    }
    save(wb, 'บัญชีวัสดุ-สตก4-6', periodLabel);
    return;
  }

  const rows = await getJson('outbound/history', params);
  if (!rows.length) throw new Error('ไม่พบรายการนำออกสินค้าในช่วงเวลาที่เลือก');
  const normalized = rows.map((x) => ({
    ...x,
    quantity: Number(x.quantity) || Math.abs(Number(x.delta) || 0),
    balanceAfter: Number(x.resultingQty) || 0,
    balanceBefore: (Number(x.resultingQty) || 0) + Math.abs(Number(x.delta) || 0),
  }));
  const allRows = normalized.map((x) => [dateText(x.createdAt), x.sku, x.productName, x.category, x.quantity, x.unit, x.balanceBefore, x.balanceAfter, `${x.zone || ''} ${x.bin || ''}`.trim(), x.operator || '', x.note || '']);

  if (type === 'summary') {
    const categories = ['เบิกสินค้าออก', 'ปรับลดสต็อก', 'ชำรุด/ตัดจำหน่าย'];
    const summary = categories.map((category) => {
      const list = normalized.filter((x) => x.category === category);
      return [category, list.length, list.reduce((sum, x) => sum + x.quantity, 0)];
    });
    addSheet(wb, 'สรุปการนำออก', ['ประเภทการนำออก', 'จำนวนรายการ', 'จำนวนรวม'], summary);
  } else if (type === 'all') {
    addSheet(wb, 'รายการนำออกทั้งหมด', ['วัน/เดือน/ปี', 'รหัสสินค้า', 'รายการสินค้า', 'ประเภท', 'จำนวนที่นำออก', 'หน่วย', 'ยอดก่อนนำออก (Bin)', 'ยอดคงเหลือ (Bin)', 'ตำแหน่ง', 'ผู้ดำเนินการ', 'หมายเหตุ'], allRows);
  } else if (type === 'withdrawal') {
    const ws = wb.Sheets['ใบเบิกพัสดุ (แบบฟอร์มเปล่า)'];
    if (!ws) throw new Error('ไม่พบแบบฟอร์มใบเบิกพัสดุในไฟล์ต้นแบบ');
    cell(ws, 'G2', `เลขที่ ${Date.now().toString().slice(-6)}`);
    cell(ws, 'G3', `วันที่ ${new Date().toLocaleDateString('th-TH')}`);
    cell(ws, 'A5', 'ผู้เบิก........................................................................ ตำแหน่ง........................................................................');
    cell(ws, 'A6', `รายการนำออกช่วง ${periodLabel}`);
    normalized.slice(0, 15).forEach((x, i) => {
      const r = 9 + i;
      [i + 1, `${x.sku} ${x.productName}`, x.quantity, x.unit, x.balanceBefore, x.balanceAfter, `${x.category} · ${x.bin || ''}`].forEach((v, c) => cell(ws, XLSX.utils.encode_cell({r:r-1,c}), v));
    });
    wb.SheetNames = ['ใบเบิกพัสดุ (แบบฟอร์มเปล่า)'];
    wb.Sheets = { 'ใบเบิกพัสดุ (แบบฟอร์มเปล่า)': ws };
  } else {
    throw new Error('ไม่รู้จักรูปแบบ Excel ที่เลือก');
  }
  save(wb, type, periodLabel);
}
