import React, { useState } from 'react';
import { Item, ItemUnitDetail } from '../types';
import {
  X,
  Package,
  Barcode,
  Layers,
  Copy,
  Check,
  Edit2,
  PlusCircle,
  Sparkles,
  Printer,
  Scale,
  DollarSign,
  Tag,
  CheckCircle2
} from 'lucide-react';
import { getItemBarcodes, getItemForeignNames, getItemUnitDetails, getItemUnits } from '../utils/unitUtils';
import { smartPrintOrExportPDF } from '../utils/pdfUtils';
import { useBackButtonClose } from '../hooks/useBackButtonClose';

interface ItemDetailsModalProps {
  isOpen: boolean;
  onClose: () => void;
  item: Item | null;
  scannedBarcode?: string;
  onEditItem?: (item: Item) => void;
  onAddToAudit?: (item: Item) => void;
}

export const ItemDetailsModal: React.FC<ItemDetailsModalProps> = ({
  isOpen,
  onClose,
  item,
  scannedBarcode,
  onEditItem,
  onAddToAudit
}) => {
  useBackButtonClose(isOpen, onClose);

  const [copiedText, setCopiedText] = useState<string | null>(null);

  if (!isOpen || !item) return null;

  const handleCopy = (text: string, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 2000);
  };

  const barcodes = getItemBarcodes(item);
  const foreignNames = getItemForeignNames(item);
  const unitDetails = getItemUnitDetails(item);
  const allUnits = getItemUnits(item);

  const mainCategory =
    item.mainCategory || (item.category ? item.category.split(' - ')[0] : 'عام');
  const subCategory =
    item.subCategory || (item.category && item.category.includes(' - ') ? item.category.split(' - ')[1] : '');

  const handlePrint = () => {
    smartPrintOrExportPDF('scanned-item-details-card', `بيانات_صنف_${item.code || item.name}.pdf`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-md font-['Cairo',sans-serif] overflow-y-auto overscroll-contain touch-pan-y"
      style={{ WebkitOverflowScrolling: 'touch' }}
      dir="rtl"
    >
      <div
        id="scanned-item-details-card"
        className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150 my-auto"
      >
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white p-3.5 sm:p-4.5 flex items-center justify-between shrink-0 border-b border-slate-700">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center border border-emerald-500/30 shrink-0 shadow-xs">
              <Package className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-black text-white">بيانات وتفاصيل الصنف</h2>
                <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-2 py-0.5 rounded-full text-[10px] font-bold flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  تم مسح الباركود
                </span>
              </div>
              {scannedBarcode && (
                <p className="text-[11px] text-emerald-200/80 font-mono mt-0.5">
                  الباركود الممسوح: <span className="font-bold text-white bg-slate-800/80 px-1.5 py-0.2 rounded border border-emerald-500/30">{scannedBarcode}</span>
                </p>
              )}
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white flex items-center justify-center border border-slate-700 transition cursor-pointer"
            title="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div
          className="p-3.5 sm:p-5 overflow-y-auto space-y-3.5 flex-1 overscroll-contain touch-pan-y"
          style={{ WebkitOverflowScrolling: 'touch' }}
        >
          {/* Main Item Header Card */}
          <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="bg-emerald-600 text-white font-mono font-black text-xs px-2.5 py-1 rounded-xl shadow-xs">
                  كود الصنف: {item.code}
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(item.code, 'code')}
                  className="p-1 text-slate-400 hover:text-slate-700 transition cursor-pointer"
                  title="نسخ الكود"
                >
                  {copiedText === 'code' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {/* Categories */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-bold text-slate-800 bg-white px-2 py-0.5 rounded-lg border border-slate-200 flex items-center gap-1">
                  <Layers className="w-3 h-3 text-emerald-600" />
                  {mainCategory}
                </span>
                {subCategory && (
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded-lg border border-emerald-200">
                    {subCategory}
                  </span>
                )}
              </div>
            </div>

            {/* Arabic Name */}
            <div>
              <h1 className="text-base sm:text-lg font-black text-slate-900 leading-snug">
                {item.name}
              </h1>
              {foreignNames.length > 0 && (
                <p className="text-xs font-semibold text-slate-500 font-mono dir-ltr text-right mt-0.5">
                  {foreignNames.join(' | ')}
                </p>
              )}
            </div>

            {/* Specs / Scientific Name */}
            {(item.specs || item.scientificName) && (
              <div className="flex items-start gap-1.5 text-xs text-slate-700 bg-white p-2 rounded-xl border border-slate-200/80 font-medium">
                <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                <span>{item.specs || item.scientificName}</span>
              </div>
            )}
          </div>

          {/* Units & Prices Table */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                <DollarSign className="w-4 h-4 text-emerald-600" />
                <span>وحدات القياس والأسعار والتكلفة</span>
              </label>
              <span className="text-[10px] font-bold text-slate-400">
                {unitDetails.length} وحدة مسجلة
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {unitDetails.map((ud, idx) => {
                const sell = Number(ud.sellingPrice) || 0;
                const cost = Number(ud.initialCost) || 0;
                const isPrimary = idx === 0;
                const margin = cost > 0 && sell > 0 ? Math.round(((sell - cost) / cost) * 100) : null;

                return (
                  <div
                    key={`ud-${idx}`}
                    className={`p-3 rounded-2xl border transition ${
                      isPrimary
                        ? 'bg-emerald-50/50 border-emerald-300 ring-1 ring-emerald-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between pb-1.5 border-b border-slate-150">
                      <div className="flex items-center gap-1.5">
                        <Scale className={`w-3.5 h-3.5 ${isPrimary ? 'text-emerald-600' : 'text-sky-600'}`} />
                        <span className="text-xs font-black text-slate-900">{ud.unit}</span>
                        {isPrimary && (
                          <span className="text-[9px] bg-emerald-600 text-white font-bold px-1.5 py-0.2 rounded">
                            رئيسية
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">
                        عبوة: {ud.pack || '1'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-2 text-center">
                      <div className="bg-slate-50/80 p-1.5 rounded-xl border border-slate-150">
                        <span className="text-[9px] text-slate-500 block font-bold">سعر البيع</span>
                        <span className="text-sm font-black text-emerald-700 font-mono block">
                          {sell.toLocaleString('ar-SA')} ر.س
                        </span>
                      </div>
                      <div className="bg-slate-50/80 p-1.5 rounded-xl border border-slate-150">
                        <span className="text-[9px] text-slate-500 block font-bold">التكلفة الأولية</span>
                        <span className="text-xs font-bold text-slate-700 font-mono block">
                          {cost > 0 ? `${cost.toLocaleString('ar-SA')} ر.س` : '-'}
                        </span>
                      </div>
                    </div>

                    {margin !== null && (
                      <div className="pt-1.5 text-center text-[10px] text-emerald-700 font-bold">
                        نسبة الربح التقديرية: +{margin}%
                      </div>
                    )}

                    {ud.barcode && (
                      <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[10px] font-mono">
                        <span className="text-slate-500 font-sans">باركود الوحدة:</span>
                        <div className="flex items-center gap-1">
                          <span className="text-slate-800 font-bold">{ud.barcode}</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(ud.barcode!, `bc-unit-${idx}`)}
                            className="text-slate-400 hover:text-emerald-600"
                          >
                            <Copy className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Barcodes Section */}
          <div className="space-y-1.5">
            <label className="text-xs font-black text-slate-900 flex items-center gap-1.5">
              <Barcode className="w-4 h-4 text-emerald-600" />
              <span>الباركودات المسجلة ({barcodes.length})</span>
            </label>

            {barcodes.length === 0 ? (
              <div className="p-2.5 bg-amber-50 rounded-xl border border-amber-200 text-amber-800 text-xs font-bold text-center">
                لا توجد باركودات مسجلة لهذا الصنف
              </div>
            ) : (
              <div className="bg-slate-50 p-2 rounded-xl border border-slate-200 space-y-1">
                {barcodes.map((bc, idx) => {
                  const isScanned = scannedBarcode && (bc === scannedBarcode || bc.includes(scannedBarcode));
                  return (
                    <div
                      key={`bc-${idx}`}
                      className={`p-2 rounded-lg flex items-center justify-between text-xs font-mono transition ${
                        isScanned
                          ? 'bg-emerald-100/90 text-emerald-950 font-black border border-emerald-400'
                          : 'bg-white text-slate-800 border border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-[9px] px-1.5 py-0.2 rounded font-sans font-bold ${
                            idx === 0 ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {idx === 0 ? 'رئيسي' : `فرعي #${idx}`}
                        </span>
                        <span>{bc}</span>
                        {isScanned && (
                          <span className="text-[9px] bg-emerald-600 text-white font-sans px-1.5 py-0.2 rounded font-bold">
                            المطابق للمسح
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => handleCopy(bc, `bc-${idx}`)}
                        className="p-1 text-slate-400 hover:text-slate-800 flex items-center gap-1 text-[10px] font-sans font-bold cursor-pointer"
                        title="نسخ الباركود"
                      >
                        {copiedText === `bc-${idx}` ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>نسخ</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Inventory & Batch context (if present) */}
          {(item.batchNo || item.expiryDate || item.currentStock !== undefined) && (
            <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-200 grid grid-cols-3 gap-2 text-center text-xs">
              {item.currentStock !== undefined && (
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold">الرصيد المتاح</span>
                  <span className="font-black text-slate-900 font-mono">{item.currentStock} {item.unit}</span>
                </div>
              )}
              {item.batchNo && (
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold">رقم التشغيلة</span>
                  <span className="font-bold text-purple-700 font-mono">{item.batchNo}</span>
                </div>
              )}
              {item.expiryDate && (
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold">تاريخ الانتهاء</span>
                  <span className="font-bold text-amber-700 font-mono">{item.expiryDate}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="p-3 sm:p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-300 transition flex items-center gap-1.5 cursor-pointer"
              title="طباعة بطاقة الصنف"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">طباعة</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {onAddToAudit && (
              <button
                type="button"
                onClick={() => {
                  onAddToAudit(item);
                  onClose();
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl shadow-md transition flex items-center gap-1.5 cursor-pointer active:scale-95"
                title="إضافة الصنف إلى جلسة الجرد النشطة"
              >
                <PlusCircle className="w-4 h-4" />
                <span>إضافة للجرد</span>
              </button>
            )}

            {onEditItem && (
              <button
                type="button"
                onClick={() => {
                  onEditItem(item);
                  onClose();
                }}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl transition flex items-center gap-1.5 cursor-pointer"
                title="تعديل بيانات الصنف"
              >
                <Edit2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>تعديل</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold text-xs rounded-xl transition cursor-pointer"
            >
              إغلاق
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
