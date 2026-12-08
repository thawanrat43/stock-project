
import { useCallback, useEffect, useState } from 'react';
import {
  History,
  Search,
  RefreshCw,
  Package,
  MapPin,
  ClipboardList,
  Download,
} from 'lucide-react';

import * as XLSX from 'xlsx';
import { formatNumber } from '../utils/stockHelpers.js';

const API_URL = 'http://localhost:4000/api/stock/inbound/history';
const OUTBOUND_API_URL =
  'http://localhost:4000/api/stock/outbound/history';

function formatDate(value) {
  if (!value) return '-';

  return new Date(value).toLocaleString('th-TH', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export default function InboundHistoryView() {
  const [records, setRecords] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [outboundExporting, setOutboundExporting] = useState(false);

  // ==========================================
  // โหลดประวัติการรับสินค้า
  // ==========================================

  const loadHistory = useCallback(async (keyword = '') => {
    setLoading(true);
    setError('');

    try {
      const params = new URLSearchParams();

      if (keyword.trim()) {
        params.set('search', keyword.trim());
      }

      const response = await fetch(
        `${API_URL}?${params.toString()}`
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.message || 'โหลดประวัติไม่สำเร็จ'
        );
      }

      setRecords(result.data || []);
    } catch (err) {
      console.error('Inbound history error:', err);
      setError(err.message || 'ไม่สามารถเชื่อมต่อ Backend ได้');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // ==========================================
  // ค้นหาประวัติการรับสินค้า
  // ==========================================

  const filteredRecords = records.filter((item) => {
    const keyword = search.trim().toLowerCase();

    if (!keyword) return true;

    return [
      item.poNumber,
      item.sku,
      item.productName,
      item.bin,
      item.operator,
    ].some((value) =>
      String(value || '').toLowerCase().includes(keyword)
    );
  });

  const totalQuantity = filteredRecords.reduce(
    (sum, item) => sum + Number(item.quantity || 0),
    0
  );

  // ==========================================
  // ส่งออกประวัติการนำออก Excel
  // ==========================================

  const exportOutboundToExcel = async () => {
    setOutboundExporting(true);

    try {
      const params = new URLSearchParams();

      if (search.trim()) {
        params.set('search', search.trim());
      }

      const response = await fetch(
        `${OUTBOUND_API_URL}?${params.toString()}`
      );

      const result = await response.json();

      if (!response.ok || !result.success) {
        throw new Error(
          result.message || 'ไม่สามารถโหลดประวัติการนำออกได้'
        );
      }

      const outboundRecords = result.data || [];

      if (outboundRecords.length === 0) {
        window.alert(
          'ไม่พบประวัติการนำสินค้าออกสำหรับส่งออก'
        );
        return;
      }

      // แยกประเภทการนำออก
      const dispatchRecords = outboundRecords.filter(
        (item) => item.category === 'เบิกสินค้าออก'
      );

      const adjustmentRecords = outboundRecords.filter(
        (item) => item.category === 'ปรับลดสต็อก'
      );

      const damagedRecords = outboundRecords.filter(
        (item) => item.category === 'ชำรุด/ตัดจำหน่าย'
      );

      // รวมจำนวนสินค้า
      const sumQuantity = (items) =>
        items.reduce(
          (sum, item) => sum + Number(item.quantity || 0),
          0
        );

      const exportDate = new Date();

      // หัวตาราง Excel
      const headers = [
        'Movement ID',
        'วันที่และเวลา',
        'ประเภทการนำออก',
        'SKU',
        'ชื่อสินค้า',
        'Zone',
        'Bin',
        'จำนวนที่นำออก',
        'หน่วย',
        'ยอดคงเหลือหลังรายการ',
        'หมายเหตุ',
      ];

      // แปลงข้อมูลเป็นแถว
      const toRows = (items) =>
        items.map((item) => [
          item.movementId ?? '',
          formatDate(item.createdAt),
          item.category || '',
          item.sku || '',
          item.productName || '',
          item.zone || '',
          item.bin || '',
          Number(item.quantity || 0),
          item.unit || '',
          Number(item.resultingQty || 0),
          item.note || '',
        ]);

      // สร้าง Worksheet
      const createSheet = (items) => {
        const worksheet = XLSX.utils.aoa_to_sheet([
          headers,
          ...toRows(items),
        ]);

        worksheet['!cols'] = [
          { wch: 14 },
          { wch: 24 },
          { wch: 22 },
          { wch: 18 },
          { wch: 35 },
          { wch: 14 },
          { wch: 18 },
          { wch: 20 },
          { wch: 12 },
          { wch: 25 },
          { wch: 45 },
        ];

        if (items.length > 0) {
          worksheet['!autofilter'] = {
            ref: `A1:K${items.length + 1}`,
          };
        }

        // รูปแบบตัวเลข
        for (let row = 2; row <= items.length + 1; row++) {
          ['H', 'J'].forEach((column) => {
            const cell = worksheet[`${column}${row}`];

            if (cell) {
              cell.t = 'n';
              cell.z = '#,##0.00';
            }
          });
        }

        worksheet['!freeze'] = {
          xSplit: 0,
          ySplit: 1,
          topLeftCell: 'A2',
          activePane: 'bottomLeft',
          state: 'frozen',
        };

        return worksheet;
      };

      // ==========================================
      // สร้าง Workbook
      // ==========================================

      const workbook = XLSX.utils.book_new();

      // Sheet 1: สรุปการนำออก
      const summarySheet = XLSX.utils.aoa_to_sheet([
        ['รายงานสรุปการนำสินค้าออกจากคลัง'],
        ['วันที่ส่งออกรายงาน', formatDate(exportDate)],
        ['คำค้นหา', search.trim() || 'ทั้งหมด'],
        [],
        [
          'ประเภทการนำออก',
          'จำนวนรายการ',
          'จำนวนสินค้ารวม',
        ],
        [
          'เบิกสินค้าออก',
          dispatchRecords.length,
          sumQuantity(dispatchRecords),
        ],
        [
          'ปรับลดสต็อก',
          adjustmentRecords.length,
          sumQuantity(adjustmentRecords),
        ],
        [
          'ชำรุด/ตัดจำหน่าย',
          damagedRecords.length,
          sumQuantity(damagedRecords),
        ],
        [],
        [
          'รวมทั้งหมด',
          outboundRecords.length,
          sumQuantity(outboundRecords),
        ],
      ]);

      summarySheet['!cols'] = [
        { wch: 30 },
        { wch: 20 },
        { wch: 24 },
      ];

      XLSX.utils.book_append_sheet(
        workbook,
        summarySheet,
        'สรุปการนำออก'
      );

      // Sheet 2: รายการนำออกทั้งหมด
      XLSX.utils.book_append_sheet(
        workbook,
        createSheet(outboundRecords),
        'รายการนำออกทั้งหมด'
      );

      // Sheet 3: เบิกสินค้าออก
      XLSX.utils.book_append_sheet(
        workbook,
        createSheet(dispatchRecords),
        'เบิกสินค้าออก'
      );

      // Sheet 4: ปรับลดสต็อก
      XLSX.utils.book_append_sheet(
        workbook,
        createSheet(adjustmentRecords),
        'ปรับลดสต็อก'
      );

      // Sheet 5: ชำรุดและตัดจำหน่าย
      XLSX.utils.book_append_sheet(
        workbook,
        createSheet(damagedRecords),
        'ชำรุด-ตัดจำหน่าย'
      );

      // ชื่อไฟล์
      const dateTag = [
        exportDate.getFullYear(),
        String(exportDate.getMonth() + 1).padStart(2, '0'),
        String(exportDate.getDate()).padStart(2, '0'),
      ].join('-');

      XLSX.writeFile(
        workbook,
        `Outbound_History_${dateTag}.xlsx`
      );

    } catch (err) {
      console.error('Export outbound Excel error:', err);

      window.alert(
        err.message || 'ไม่สามารถส่งออก Excel ได้'
      );
    } finally {
      setOutboundExporting(false);
    }
  };

  // ==========================================
  // ส่วนแสดงผล
  // ==========================================

  return (
    <div className="space-y-4">

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-[#1E40AF]" />

            <h2 className="text-[18px] font-semibold text-[#0B1C30]">
              ประวัติการรับสินค้า
            </h2>
          </div>

          <p className="text-[13px] text-[#64748B] mt-1">
            ตรวจสอบประวัติการรับสินค้าแต่ละครั้งจาก PostgreSQL
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">

          {/* ส่งออกประวัติการนำออก */}
          <button
            type="button"
            onClick={exportOutboundToExcel}
            disabled={outboundExporting}
            className="min-h-[40px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-[#ECFDF5] disabled:opacity-50 text-[13px] font-medium inline-flex items-center gap-2"
          >
            <Download className="w-4 h-4 text-[#047857]" />

            {outboundExporting
              ? 'กำลังส่งออก...'
              : 'ส่งออกประวัตินำออก'}
          </button>

          {/* รีเฟรชประวัติรับสินค้า */}
          <button
            type="button"
            onClick={() => loadHistory()}
            disabled={loading}
            className="min-h-[40px] px-3 rounded border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] disabled:opacity-50 text-[13px] font-medium inline-flex items-center gap-2"
          >
            <RefreshCw
              className={`w-4 h-4 ${
                loading ? 'animate-spin' : ''
              }`}
            />

            รีเฟรช
          </button>

        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">

        <div className="apex-card p-4">
          <div className="text-[12px] text-[#64748B]">
            จำนวนรายการรับ
          </div>

          <div className="font-mono text-[24px] font-bold mt-1">
            {formatNumber(filteredRecords.length)}
          </div>

          <div className="text-[11px] text-[#64748B]">
            รายการ
          </div>
        </div>

        <div className="apex-card p-4">
          <div className="text-[12px] text-[#64748B]">
            จำนวนสินค้าที่รับรวม
          </div>

          <div className="font-mono text-[24px] font-bold text-[#047857] mt-1">
            {formatNumber(totalQuantity)}
          </div>

          <div className="text-[11px] text-[#64748B]">
            รวมทุกหน่วยตามรายการ
          </div>
        </div>

        <div className="apex-card p-4 col-span-2 lg:col-span-1">
          <div className="text-[12px] text-[#64748B]">
            สถานะข้อมูล
          </div>

          <div className="font-semibold text-[16px] mt-2">
            {loading
              ? 'กำลังโหลด...'
              : 'เชื่อมต่อฐานข้อมูล'}
          </div>

          <div className="text-[11px] text-[#047857] mt-1">
            PostgreSQL
          </div>
        </div>

      </div>

      {/* Search */}
      <div className="apex-card p-3">
        <div className="relative">

          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748B]" />

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ค้นหาเลขที่ PO, SKU, ชื่อสินค้า หรือ Bin..."
            className="apex-input w-full h-[42px] pl-10 pr-3 text-[13px]"
          />

        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="p-3 rounded border border-red-200 bg-red-50 text-red-700 text-[13px]">
          {error}
        </div>
      )}

      {/* Loading */}
      {loading && (
        <div className="apex-card p-8 text-center text-[13px] text-[#64748B]">
          กำลังโหลดประวัติการรับสินค้า...
        </div>
      )}

      {/* Empty */}
      {!loading && !error && filteredRecords.length === 0 && (
        <div className="apex-card p-10 text-center">

          <Package className="w-10 h-10 text-[#94A3B8] mx-auto mb-3" />

          <div className="font-semibold text-[#334155]">
            ไม่พบประวัติการรับสินค้า
          </div>

          <div className="text-[12px] text-[#64748B] mt-1">
            ลองค้นหาด้วยเลขที่ PO หรือ SKU อื่น
          </div>

        </div>
      )}

      {/* History Table */}
      {!loading && !error && filteredRecords.length > 0 && (
        <div className="apex-card overflow-hidden">

          <div className="px-4 py-3 border-b border-[#E2E8F0] flex items-center gap-2">

            <ClipboardList className="w-4 h-4 text-[#1E40AF]" />

            <span className="font-semibold text-[14px]">
              รายการรับสินค้า
            </span>

            <span className="text-[11px] text-[#64748B]">
              ({filteredRecords.length} รายการ)
            </span>

          </div>

          <div className="overflow-x-auto">

            <table className="w-full text-left text-[12px] min-w-[950px]">

              <thead className="bg-[#F8FAFC] text-[#475569]">
                <tr>
                  <th className="px-3 py-3 font-semibold">
                    วันที่รับ
                  </th>

                  <th className="px-3 py-3 font-semibold">
                    เลขที่ PO
                  </th>

                  <th className="px-3 py-3 font-semibold">
                    SKU / สินค้า
                  </th>

                  <th className="px-3 py-3 font-semibold">
                    ตำแหน่ง Bin
                  </th>

                  <th className="px-3 py-3 font-semibold text-right">
                    จำนวนรับ
                  </th>

                  <th className="px-3 py-3 font-semibold">
                    ผู้รับสินค้า
                  </th>

                  <th className="px-3 py-3 font-semibold">
                    Movement ID
                  </th>
                </tr>
              </thead>

              <tbody className="divide-y divide-[#E2E8F0]">

                {filteredRecords.map((item) => (
                  <tr
                    key={item.receiptId}
                    className="hover:bg-[#F8FAFC]"
                  >

                    <td className="px-3 py-3 whitespace-nowrap text-[#475569]">
                      {formatDate(item.receivedAt)}
                    </td>

                    <td className="px-3 py-3 font-mono font-semibold text-[#1E40AF]">
                      {item.poNumber}
                    </td>

                    <td className="px-3 py-3">
                      <div className="font-mono font-semibold">
                        {item.sku}
                      </div>

                      <div className="text-[#64748B] mt-0.5">
                        {item.productName}
                      </div>
                    </td>

                    <td className="px-3 py-3">

                      <div className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-[#64748B]" />
                        {item.bin}
                      </div>

                      <div className="text-[#64748B] mt-0.5">
                        {item.zone}
                      </div>

                    </td>

                    <td className="px-3 py-3 text-right">

                      <span className="font-mono font-bold text-[#047857]">
                        {formatNumber(item.quantity)}
                      </span>

                      <span className="ml-1 text-[#64748B]">
                        {item.unit}
                      </span>

                    </td>

                    <td className="px-3 py-3">
                      {item.operator || 'ไม่ระบุ (รายการเดิม)'}
                    </td>

                    <td className="px-3 py-3 font-mono text-[#64748B]">
                      {item.movementId ?? '-'}
                    </td>

                  </tr>
                ))}

              </tbody>

            </table>

          </div>
        </div>
      )}

    </div>
  );
}
