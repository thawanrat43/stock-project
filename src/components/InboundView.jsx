import { useState } from 'react';

import {
  CheckCircle2,
  Minus,
  PackageCheck,
  Plus,
  Truck,
} from 'lucide-react';

import { formatNumber } from '../utils/stockHelpers.js';

export default function InboundView({
  purchaseOrders,
  onReceiveLineItem,
}) {

  const [qtyEdits, setQtyEdits] = useState({});
  const [submitting, setSubmitting] = useState({});

  const getQty = (poId, item) => {

    const key = `${poId}-${item.skuId}`;

    return qtyEdits[key] !== undefined
      ? qtyEdits[key]
      : Math.max(
          0,
          Number(item.expectedQty) -
          Number(item.receivedQty || 0)
        );
  };

  const setQty = (poId, item, value) => {

    const key = `${poId}-${item.skuId}`;

    const remaining = Math.max(
      0,
      Number(item.expectedQty) -
      Number(item.receivedQty || 0)
    );

    setQtyEdits((prev) => ({
      ...prev,
      [key]: Math.min(
        remaining,
        Math.max(0, value)
      ),
    }));
  };

  const submit = async (po, item, qty) => {

    const key = `${po.id}-${item.skuId}`;

    if (submitting[key]) return;

    setSubmitting((prev) => ({
      ...prev,
      [key]: true,
    }));

    try {

      const success = await onReceiveLineItem(
        po.id,
        po.poNumber,
        item.skuId,
        qty
      );

      if (success) {

        setQtyEdits((prev) => {

          const next = { ...prev };

          delete next[key];

          return next;
        });
      }

    } finally {

      setSubmitting((prev) => ({
        ...prev,
        [key]: false,
      }));
    }
  };

  return (
    <div className="space-y-4">

      <div>
        <h2 className="text-[18px] font-semibold text-[#0B1C30]">
          รับสินค้าเข้าคลังและตรวจนับพาเลท
        </h2>

        <p className="text-[13px] text-[#444653] mt-0.5">
          รับสินค้าได้หลายครั้ง ระบบสะสมยอดรับและบันทึกแต่ละครั้งลง PostgreSQL
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

        {purchaseOrders.map((po) => {

          const allReceived = po.items.every(
            (item) => item.received
          );

          return (

            <section
              key={po.id}
              className="apex-card overflow-hidden"
            >

              <div className="px-4 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between gap-3 bg-[#F8FAFC]">

                <div className="min-w-0">

                  <div className="flex items-center gap-2">

                    <Truck className="w-4 h-4 text-[#1E40AF] shrink-0" />

                    <span className="font-mono text-[14px] font-bold text-[#0F172A]">
                      {po.poNumber}
                    </span>

                  </div>

                  <div className="text-[12px] text-[#444653] mt-0.5 truncate">
                    {po.supplier} · {po.dock} · {po.eta}
                  </div>

                </div>

                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${
                    allReceived
                      ? 'bg-[#ECFDF5] text-[#065F46] border-[#A7F3D0]'
                      : 'bg-[#FFFBEB] text-[#92400E] border-[#FDE68A]'
                  }`}
                >
                  {allReceived ? 'รับครบแล้ว' : po.status}
                </span>

              </div>

              <ul className="divide-y divide-[#E2E8F0]">

                {po.items.map((item) => {

                  const received = Number(
                    item.receivedQty || 0
                  );

                  const expected = Number(
                    item.expectedQty || 0
                  );

                  const remaining = Math.max(
                    0,
                    expected - received
                  );

                  const qty = getQty(po.id, item);

                  const key = `${po.id}-${item.skuId}`;

                  const busy = Boolean(submitting[key]);

                  return (

                    <li
                      key={item.skuId}
                      className="p-4 space-y-3"
                    >

                      <div className="flex items-start justify-between gap-3">

                        <div className="min-w-0">

                          <h3 className="text-[15px] font-semibold text-[#0F172A]">
                            {item.name}
                          </h3>

                          <div className="font-mono text-[12px] text-[#64748B] mt-0.5">
                            {item.sku} · เป้าหมาย{' '}
                            <span className="text-[#1E40AF] font-medium">
                              {item.targetBin}
                            </span>
                          </div>

                        </div>

                        <div className="text-right font-mono text-[12px] text-[#444653] shrink-0">
                          ยอดสั่ง:
                          <strong>
                            {formatNumber(expected)}
                          </strong>{' '}
                          {item.unit}
                        </div>

                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center text-[12px] rounded border border-[#E2E8F0] bg-[#F8FAFC] p-2">

                        <div>
                          <div className="text-[#64748B]">
                            รับแล้ว
                          </div>

                          <strong className="font-mono text-[#047857]">
                            {formatNumber(received)}
                          </strong>
                        </div>

                        <div>
                          <div className="text-[#64748B]">
                            รับครั้งนี้
                          </div>

                          <strong className="font-mono text-[#1E40AF]">
                            {formatNumber(Math.min(qty, remaining))}
                          </strong>
                        </div>

                        <div>
                          <div className="text-[#64748B]">
                            คงเหลือ
                          </div>

                          <strong className="font-mono text-[#B45309]">
                            {formatNumber(remaining)}
                          </strong>
                        </div>

                      </div>

                      {remaining === 0 ? (

                        <div className="flex items-center justify-between px-3 py-2 rounded bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[13px] font-medium">

                          <span className="inline-flex items-center gap-1.5">

                            <CheckCircle2 className="w-4 h-4" />

                            รับเข้าตำแหน่ง {item.targetBin} ครบแล้ว

                          </span>

                          <span className="font-mono font-bold">
                            {formatNumber(received)} {item.unit}
                          </span>

                        </div>

                      ) : (

                        <div className="flex flex-wrap items-center justify-between gap-3">

                          <div className="flex items-center gap-1.5">

                            <button
                              type="button"
                              onClick={() =>
                                setQty(
                                  po.id,
                                  item,
                                  qty - 5
                                )
                              }
                              disabled={busy}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded border border-[#CBD5E1] bg-white disabled:opacity-40"
                            >
                              <Minus className="w-4 h-4" />
                            </button>

                            <input
                              type="number"
                              min="0"
                              max={remaining}
                              value={qty}
                              disabled={busy}
                              onChange={(e) =>
                                setQty(
                                  po.id,
                                  item,
                                  Number.parseFloat(e.target.value) || 0
                                )
                              }
                              className="apex-input w-24 h-[44px] px-2 text-center font-mono text-[15px] font-bold"
                              aria-label={`จำนวนที่รับจริงสำหรับ ${item.sku}`}
                            />

                            <button
                              type="button"
                              onClick={() =>
                                setQty(
                                  po.id,
                                  item,
                                  qty + 5
                                )
                              }
                              disabled={busy}
                              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded border border-[#CBD5E1] bg-white disabled:opacity-40"
                            >
                              <Plus className="w-4 h-4" />
                            </button>

                            <span className="font-mono text-[12px] text-[#64748B] ml-1">
                              {item.unit}
                            </span>

                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              submit(po, item, qty)
                            }
                            disabled={
                              qty <= 0 ||
                              qty > remaining ||
                              busy
                            }
                            className="min-h-[44px] px-4 rounded bg-[#1E40AF] hover:bg-[#1E3A8A] disabled:opacity-40 text-white text-[13px] font-semibold inline-flex items-center gap-1.5"
                          >

                            <PackageCheck className="w-4 h-4" />

                            <span>
                              {busy
                                ? 'กำลังบันทึก...'
                                : 'ยืนยันรับเข้า Bin'}
                            </span>

                          </button>

                        </div>

                      )}

                    </li>

                  );

                })}

              </ul>

            </section>

          );

        })}

      </div>

    </div>
  );
}