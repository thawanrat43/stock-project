
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api.js';
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:4000/api';
const TEMPLATE_URL = '/templates/stock-forms.xlsx';
const LEDGER_TEMPLATE = 'บัญชีวัสดุ (สตก.4-6)';
const WITHDRAWAL_TEMPLATE = 'ใบเบิกพัสดุ (แบบฟอร์มเปล่า)';

function dateText(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString('th-TH');
}

function safeName(value) {
  return String(value || 'รายงาน')
    .replace(/[\\/:*?"<>|]/g, '-')
    .slice(0, 31);
}

function dateRange({ period, month, year }) {
  if (period === 'all') {
    return { startDate: '', endDate: '' };
  }

  if (period === 'year') {
    const y = Number(year);

    if (!Number.isInteger(y) || y < 2000 || y > 2100) {
      throw new Error('กรุณาเลือกปี ค.ศ. ให้ถูกต้อง');
    }

    return {
      startDate: `${y}-01-01`,
      endDate: `${y + 1}-01-01`,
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

function periodLabel(options) {
  if (options.period === 'all') return 'ข้อมูลทั้งหมด';

  if (options.period === 'year') {
    return `ปี${Number(options.year) + 543}`;
  }

  const [year, month] = options.month.split('-');
  return `${month}-${Number(year) + 543}`;
}


async function getJson(path, params) {
  const query = new URLSearchParams(
    Object.entries(params).filter(
      ([, value]) => value !== '' && value != null
    )
  );

  const response = await apiFetch(
    `/api/stock/${path}?${query.toString()}`
  );

  const result = await response.json();

  if (!response.ok || !result.success) {
    throw new Error(
      result.message || 'ไม่สามารถดึงข้อมูลจากฐานข้อมูลได้'
    );
  }

  return result.data || [];
}


async function loadTemplate() {
  const response = await fetch(TEMPLATE_URL);

  if (!response.ok) {
    throw new Error(
      'โหลดแบบฟอร์ม Excel ไม่สำเร็จ ตรวจสอบ public/templates/stock-forms.xlsx'
    );
  }

  const buffer = await response.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (
    bytes.length < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b
  ) {
    throw new Error(
      'ไฟล์ต้นแบบที่โหลดมาไม่ใช่ไฟล์ XLSX กรุณาตรวจสอบชื่อและตำแหน่งไฟล์'
    );
  }

  return XLSX.read(buffer, {
    type: 'array',
    cellStyles: true,
  });
}

function setCell(ws, address, value) {
  if (value === undefined || value === null) return;

  const previous = ws[address] || {};

  ws[address] = {
    ...previous,
    t: typeof value === 'number' ? 'n' : 's',
    v: value,
  };
}

function cloneSheet(ws) {
  return JSON.parse(JSON.stringify(ws));
}

function freshWorkbook() {
  return XLSX.utils.book_new();
}

function saveWorkbook(wb, type, label) {
  XLSX.writeFile(
    wb,
    `รายงาน${type}-${String(label).replace(
      /[\\/:*?"<>|]/g,
      '-'
    )}.xlsx`
  );
}

function actionLabel(row) {
  if (row.action === 'Inbound') return 'รับสินค้าเข้า';

  if (row.action === 'Discrepancy') {
    return 'ชำรุด/ตัดจำหน่าย';
  }

  if (
    row.action === 'Adjustment' &&
    String(row.note || '').includes('เบิกจ่าย')
  ) {
    return 'เบิกสินค้าออก';
  }

  if (row.action === 'Adjustment') {
    return Number(row.delta) < 0
      ? 'ปรับลดสต็อก'
      : 'ปรับเพิ่มสต็อก';
  }

  if (row.action === 'Verified') {
    return 'ตรวจนับปรับยอด';
  }

  return row.action || '';
}

function movementRowsForProduct(rows) {
  return rows
    .filter((row) => row.movementId != null)
    .map((row) => ({
      ...row,
      delta: Number(row.delta || 0),
      inboundQty: Math.max(0, Number(row.delta || 0)),
      outboundQty: Math.max(0, -Number(row.delta || 0)),
      balanceAfter: Number(
        row.balanceAfter ?? row.openingQty ?? 0
      ),
      balanceBefore:
        Number(row.balanceAfter ?? row.openingQty ?? 0) -
        Number(row.delta || 0),
      actionLabel: actionLabel(row),
    }));
}

function makeLedgerSheet(templateWs, productRows, label) {
  const ws = cloneSheet(templateWs);
  const first = productRows[0];
  const opening = Number(first.openingQty || 0);

  setCell(ws, 'A3', 'แผ่นที่ 1');
  setCell(
    ws,
    'C4',
    `ชื่อหรือชนิดวัสดุ ${first.productName || ''}`
  );
  setCell(ws, 'G4', `รหัส ${first.sku || ''}`);
  setCell(ws, 'A6', 'ที่เก็บ ทุก Bin');
  setCell(ws, 'G5', `หน่วยนับ ${first.unit || ''}`);
  setCell(ws, 'C6', `ช่วงเวลา ${label}`);

  const rows = productRows.map((row) => [
    row.movementId == null
      ? ''
      : dateText(row.createdAt),
    row.movementId == null
      ? 'ยอดยกมาต้นงวด'
      : row.counterparty || row.actionLabel,
    row.movementId == null
      ? ''
      : row.documentNo || row.movementId,
    '',
    Number(row.inboundQty || 0),
    Number(row.outboundQty || 0),
    Number(row.balanceAfter ?? opening),
    row.note || '',
  ]);

  XLSX.utils.sheet_add_aoa(ws, rows, {
    origin: 'A10',
  });

  ws['!cols'] = [
    { wch: 16 },
    { wch: 25 },
    { wch: 18 },
    { wch: 16 },
    { wch: 12 },
    { wch: 12 },
    { wch: 14 },
    { wch: 30 },
  ];

  return ws;
}

function addDataSheet(wb, name, headers, rows) {
  const ws = XLSX.utils.aoa_to_sheet([
    headers,
    ...rows,
  ]);

  ws['!cols'] = headers.map((header) => ({
    wch: Math.max(14, String(header).length + 4),
  }));

  if (ws['!ref']) {
    ws['!autofilter'] = {
      ref: ws['!ref'],
    };
  }

  XLSX.utils.book_append_sheet(wb, ws, name);
}

export async function exportOutboundExcel(type, options) {
  const range = dateRange(options);
  const label = periodLabel(options);

  const params = {
    ...range,
    search: options.search || '',
  };

  const ledgerRows = await getJson(
    'ledger/history',
    params
  );

  if (!ledgerRows.length) {
    throw new Error(
      'ไม่พบข้อมูลสินค้าในช่วงเวลาที่เลือก'
    );
  }

  const byProduct = new Map();

  for (const row of ledgerRows) {
    const key = row.productId;

    if (!byProduct.has(key)) {
      byProduct.set(key, []);
    }

    byProduct.get(key).push(row);
  }

  const productMovements = [
    ...byProduct.values(),
  ].map((rows) => {
    const movements = movementRowsForProduct(rows);
    return { rows, movements };
  });

  // ==========================================
  // 1. บัญชีวัสดุ สตก.4-6
  // ==========================================

  if (type === 'ledger') {
    const templateWb = await loadTemplate();

    const templateWs =
      templateWb.Sheets[LEDGER_TEMPLATE];

    if (!templateWs) {
      throw new Error(
        `ไม่พบชีตแบบฟอร์ม ${LEDGER_TEMPLATE}`
      );
    }

    const output = freshWorkbook();

    for (const { rows, movements } of productMovements) {
      const first = rows[0];
      const opening = Number(first.openingQty || 0);

      const ledgerLines = [
        {
          ...first,
          movementId: null,
          inboundQty: 0,
          outboundQty: 0,
          balanceAfter: opening,
          note: 'ยอดยกมาต้นงวด',
        },
        ...movements,
      ];

      const ws = makeLedgerSheet(
        templateWs,
        ledgerLines,
        label
      );

      const name =
        safeName(`${first.sku}-${first.productName}`) ||
        String(first.productId);

      XLSX.utils.book_append_sheet(
        output,
        ws,
        name
      );
    }

    saveWorkbook(
      output,
      'บัญชีวัสดุ-สตก4-6',
      label
    );

    return;
  }

  // ==========================================
  // 2. กรองรายการนำสินค้าออก
  // ==========================================

  const outbound = productMovements.flatMap(
    ({ movements }) =>
      movements.filter(
        (row) =>
          row.delta < 0 &&
          row.action !== 'Transfer'
      )
  );

  if (!outbound.length) {
    throw new Error(
      'ไม่พบรายการนำสินค้าออกในช่วงเวลาที่เลือก'
    );
  }

  // ==========================================
  // 3. สรุปการนำออก
  // ==========================================

  if (type === 'summary') {
    const categories = [
      'เบิกสินค้าออก',
      'ปรับลดสต็อก',
      'ชำรุด/ตัดจำหน่าย',
    ];

    const rows = categories.map((category) => {
      const selected = outbound.filter(
        (row) => row.actionLabel === category
      );

      return [
        category,
        selected.length,
        selected.reduce(
          (sum, row) => sum + row.outboundQty,
          0
        ),
      ];
    });

    const wb = freshWorkbook();

    addDataSheet(
      wb,
      'สรุปการนำออก',
      ['ประเภท', 'จำนวนรายการ', 'จำนวนรวม'],
      rows
    );

    saveWorkbook(
      wb,
      'สรุปการนำออก',
      label
    );

    return;
  }

  // ==========================================
  // 4. รายการนำออกทั้งหมด
  // ==========================================

  if (type === 'all') {
    const rows = outbound.map((row) => [
      dateText(row.createdAt),
      row.sku,
      row.productName,
      row.actionLabel,
      row.outboundQty,
      row.unit,
      row.balanceBefore,
      row.balanceAfter,
      [row.zone, row.bin]
        .filter(Boolean)
        .join(' '),
      row.operator || '',
      row.note || '',
    ]);

    const wb = freshWorkbook();

    addDataSheet(
      wb,
      'รายการนำออกทั้งหมด',
      [
        'วัน/เดือน/ปี',
        'รหัสสินค้า',
        'รายการสินค้า',
        'ประเภท',
        'จำนวนที่นำออก',
        'หน่วย',
        'ยอดก่อนนำออก (รวมทุก Bin)',
        'ยอดคงเหลือ (รวมทุก Bin)',
        'Bin ที่ทำรายการ',
        'ผู้ดำเนินการ',
        'หมายเหตุ',
      ],
      rows
    );

    saveWorkbook(
      wb,
      'รายการนำออกทั้งหมด',
      label
    );

    return;
  }

  // ==========================================
  // 5. ใบเบิกพัสดุ
  // ==========================================

  if (type === 'withdrawal') {
    const templateWb = await loadTemplate();

    const templateWs =
      templateWb.Sheets[WITHDRAWAL_TEMPLATE];

    if (!templateWs) {
      throw new Error(
        `ไม่พบชีตแบบฟอร์ม ${WITHDRAWAL_TEMPLATE}`
      );
    }

    const output = freshWorkbook();

    const pageSize = 15;
    const pageCount = Math.ceil(
      outbound.length / pageSize
    );

    for (
      let page = 0;
      page < pageCount;
      page += 1
    ) {
      const ws = cloneSheet(templateWs);

      const pageRows = outbound.slice(
        page * pageSize,
        (page + 1) * pageSize
      );

      setCell(
        ws,
        'G2',
        `เลขที่ ${page + 1}/${pageCount}`
      );

      setCell(
        ws,
        'G3',
        `วันที่ ${new Date().toLocaleDateString('th-TH')}`
      );

      setCell(
        ws,
        'A6',
        `มีความประสงค์ขอเบิกพัสดุ ช่วง ${label}`
      );

      pageRows.forEach((row, index) => {
        const excelRow = 9 + index;

        const values = [
          index + 1,
          `${row.sku} ${row.productName || ''}`.trim(),
          row.outboundQty,
          row.unit || '',
          row.balanceBefore,
          row.balanceAfter,
          `${row.actionLabel}${
            row.bin ? ` · ${row.bin}` : ''
          }`,
        ];

        values.forEach((value, column) => {
          setCell(
            ws,
            XLSX.utils.encode_cell({
              r: excelRow - 1,
              c: column,
            }),
            value
          );
        });
      });

      XLSX.utils.book_append_sheet(
        output,
        ws,
        safeName(`ใบเบิก-${page + 1}`)
      );
    }

    saveWorkbook(
      output,
      'ใบเบิกพัสดุ',
      label
    );

    return;
  }

  throw new Error(
    'ไม่รู้จักรูปแบบ Excel ที่เลือก'
  );
}
