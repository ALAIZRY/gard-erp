import React, { useState, useRef } from 'react';
import {
  Package,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  X,
  Check,
  Search,
  Scale,
  Tag
} from 'lucide-react';
import {
  UnitDefinition,
  loadUnitDefinitions,
  saveUnitDefinitions,
  parseUnitsExcelFile,
  downloadUnitsTemplate,
  getNextUnitCode,
  isUnitCodeDuplicate,
  isUnitNameDuplicate
} from '../utils/unitDefinitionUtils';
import { useBackButtonClose } from '../hooks/useBackButtonClose';

interface UnitImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUnitsUpdated?: () => void;
}

export const UnitImportModal: React.FC<UnitImportModalProps> = ({
  isOpen,
  onClose,
  onUnitsUpdated
}) => {
  const [units, setUnits] = useState<UnitDefinition[]>(() => loadUnitDefinitions());
  const [searchQuery, setSearchQuery] = useState('');

  // Import States
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUnits, setPreviewUnits] = useState<UnitDefinition[]>([]);
  const [importMode, setImportMode] = useState<'append' | 'replace'>('append');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Manual Addition Form States
  const [isAddingManual, setIsAddingManual] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualSymbol, setManualSymbol] = useState('');
  const [manualNotes, setManualNotes] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useBackButtonClose(isOpen, onClose);

  if (!isOpen) return null;

  // Handle Excel File Selection
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile(file);
    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const parsed = await parseUnitsExcelFile(file);
      if (parsed.length === 0) {
        setError('الملف لا يحتوي على بيانات وحدات قياس صالحة. يرجى التأكد من الأعمدة (رقم الوحدة، اسم الوحدة).');
        setPreviewUnits([]);
      } else {
        setPreviewUnits(parsed);
      }
    } catch (err: any) {
      setError(err.message || 'تعذر قراءة ملف وحدات القياس.');
      setPreviewUnits([]);
    } finally {
      setLoading(false);
    }
  };

  // Confirm Units Excel Import
  const handleConfirmImport = () => {
    if (previewUnits.length === 0) return;

    let updatedList: UnitDefinition[] = [];

    if (importMode === 'replace') {
      updatedList = previewUnits;
    } else {
      const existingMap = new Map<string, UnitDefinition>();
      units.forEach((u) => existingMap.set(u.code.trim().toLowerCase(), u));

      previewUnits.forEach((pu) => {
        existingMap.set(pu.code.trim().toLowerCase(), pu);
      });

      updatedList = Array.from(existingMap.values());
    }

    setUnits(updatedList);
    saveUnitDefinitions(updatedList);

    if (onUnitsUpdated) onUnitsUpdated();

    setSuccessMessage(`✓ تم استيراد وحفظ ${previewUnits.length} وحدة قياس بنجاح! الإجمالي الحالي: ${updatedList.length} وحدة قياس.`);
    setSelectedFile(null);
    setPreviewUnits([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Toggle Manual Add Form
  const handleToggleManualAdd = () => {
    const nextState = !isAddingManual;
    setIsAddingManual(nextState);
    if (nextState) {
      setManualCode(getNextUnitCode(units));
      setManualName('');
      setManualSymbol('');
      setManualNotes('');
    }
  };

  // Handle Manual Unit Addition
  const handleAddManualUnit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanCode = manualCode.trim();
    const cleanName = manualName.trim();

    if (!cleanCode || !cleanName) {
      setError('يرجى أدخال رقم واسم وحدة القياس');
      return;
    }

    if (isUnitCodeDuplicate(units, cleanCode)) {
      setError(`رقم وحدة القياس (${cleanCode}) مستخدم بالفعل! لا يمكن تكرار الكود.`);
      return;
    }

    if (isUnitNameDuplicate(units, cleanName)) {
      setError(`اسم وحدة القياس (${cleanName}) مستخدم بالفعل! لا يمكن تكرار الاسم.`);
      return;
    }

    const newUnit: UnitDefinition = {
      id: `unit-${cleanCode}-${Date.now()}`,
      code: cleanCode,
      name: cleanName,
      symbol: manualSymbol.trim() || cleanName,
      notes: manualNotes.trim() || undefined
    };

    const updated = [...units, newUnit];
    setUnits(updated);
    saveUnitDefinitions(updated);
    setSuccessMessage(`✓ تم إضافة وحدة القياس (${cleanName}) برقم (${cleanCode}) بنجاح`);

    // Reset and suggest next sequential unit code
    setManualCode(getNextUnitCode(updated));
    setManualName('');
    setManualSymbol('');
    setManualNotes('');

    if (onUnitsUpdated) onUnitsUpdated();
  };

  // Handle Unit Deletion
  const handleDeleteUnit = (id: string) => {
    const updated = units.filter((u) => u.id !== id);
    setUnits(updated);
    saveUnitDefinitions(updated);
    if (onUnitsUpdated) onUnitsUpdated();
  };

  // Filtered units list
  const filteredUnits = units.filter(
    (u) =>
      u.code.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      u.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      (u.symbol || '').toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 dir-rtl">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-3xl w-full overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200">
        
        {/* Modal Header */}
        <div className="bg-slate-900 text-white p-4 sm:p-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-sky-500/20 text-sky-400 flex items-center justify-center font-black border border-sky-500/30 shrink-0">
              <Scale className="w-6 h-6 text-sky-400" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                إدارة وإستيراد وحدات القياس
                <span className="text-[10px] font-mono bg-sky-500/30 text-sky-200 border border-sky-400/40 px-2 py-0.5 rounded-full font-bold">
                  {units.length} وحدة معتمدة
                </span>
              </h2>
              <p className="text-xs text-slate-300">
                استيراد وحدات القياس من Excel أو إضافتها يدوياً برقم تسلسلي (حبة، علبة، كرتون...)
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1 text-slate-800">
          
          {/* Notifications */}
          {error && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-2xl text-xs font-bold text-red-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-2xl text-xs font-bold text-emerald-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* SECTION 1: Excel Import Card */}
          <div className="bg-slate-50/90 border border-slate-200/90 rounded-2xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/60 pb-2.5">
              <div className="flex items-center gap-2">
                <Package className="w-4.5 h-4.5 text-sky-600" />
                <h3 className="text-xs font-black text-slate-900">
                  إستيراد وحدات القياس من ملف Excel
                </h3>
              </div>

              <button
                type="button"
                onClick={downloadUnitsTemplate}
                className="flex items-center gap-1.5 text-xs font-bold text-sky-700 hover:text-sky-800 bg-sky-100/70 border border-sky-200 px-3 py-1 rounded-xl transition cursor-pointer shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>تنزيل نموذج إكسيل وحدات القياس</span>
              </button>
            </div>

            {/* Upload Zone */}
            <div className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-sky-500 rounded-2xl p-4 bg-white transition text-center space-y-2">
              <Upload className="w-8 h-8 text-slate-400" />
              <div className="space-y-0.5">
                <p className="text-xs font-bold text-slate-800">
                  اختر ملف إكسيل وحدات القياس (.xlsx / .csv)
                </p>
                <p className="text-[11px] text-slate-400">
                  الأعمدة المطلوب: <code className="font-bold text-sky-700">رقم الوحدة</code> و <code className="font-bold text-sky-700">اسم الوحدة</code>
                </p>
              </div>

              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".xlsx,.xls,.csv"
                className="hidden"
                id="units-excel-input"
              />

              <label
                htmlFor="units-excel-input"
                className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer shadow-md"
              >
                اختيار ملف وحدات القياس
              </label>
            </div>

            {/* Import Preview */}
            {previewUnits.length > 0 && (
              <div className="space-y-3 pt-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-sky-50 p-3 rounded-xl border border-sky-200 text-xs">
                  <span className="font-bold text-sky-900">
                    ✓ معاينة {previewUnits.length} وحدة قياس جاهزة للاستيراد
                  </span>

                  <div className="flex items-center gap-2">
                    <label className="flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="importMode"
                        checked={importMode === 'append'}
                        onChange={() => setImportMode('append')}
                        className="accent-sky-600"
                      />
                      <span>دمج وإضافة</span>
                    </label>
                    <label className="flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                      <input
                        type="radio"
                        name="importMode"
                        checked={importMode === 'replace'}
                        onChange={() => setImportMode('replace')}
                        className="accent-sky-600"
                      />
                      <span>استبدال الكل</span>
                    </label>
                  </div>
                </div>

                {/* Preview Table */}
                <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl bg-white text-xs">
                  <table className="w-full text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-800 text-white font-bold">
                        <th className="p-2 w-28">رقم الوحدة</th>
                        <th className="p-2">اسم الوحدة</th>
                        <th className="p-2">الرمز</th>
                        <th className="p-2">ملاحظات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewUnits.map((u, i) => (
                        <tr key={u.id || i} className="hover:bg-slate-50">
                          <td className="p-2 font-mono font-bold text-sky-700">{u.code}</td>
                          <td className="p-2 font-bold text-slate-900">{u.name}</td>
                          <td className="p-2 text-slate-600 font-bold">{u.symbol || u.name}</td>
                          <td className="p-2 text-slate-500">{u.notes || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-end pt-1">
                  <button
                    type="button"
                    onClick={handleConfirmImport}
                    className="flex items-center gap-2 px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg transition cursor-pointer active:scale-95"
                  >
                    <Check className="w-4 h-4 text-slate-950 stroke-[3]" />
                    <span>اعتماد وحفظ وحدات القياس</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* SECTION 2: Manual Unit Creation Form */}
          <div className="border border-slate-200 rounded-2xl p-4 bg-white space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-900 flex items-center gap-2">
                <Plus className="w-4 h-4 text-sky-600" />
                <span>إضافة وحدة قياس جديدة يدوياً</span>
              </h3>
              <button
                type="button"
                onClick={handleToggleManualAdd}
                className="text-xs font-bold text-sky-700 hover:text-sky-800 underline cursor-pointer"
              >
                {isAddingManual ? 'إلغاء' : '+ إضافة يدوية (تسلسلي تلقائي)'}
              </button>
            </div>

            {isAddingManual && (
              <form onSubmit={handleAddManualUnit} className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-2 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-slate-700">
                      رقم الوحدة <span className="text-red-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setManualCode(getNextUnitCode(units))}
                      className="text-[10px] text-sky-700 font-bold underline cursor-pointer"
                    >
                      توليد تسلسلي
                    </button>
                  </div>
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="مثال: 15"
                    className="w-full px-3 py-2 bg-sky-50/80 border border-sky-200 rounded-xl text-xs font-mono font-black text-sky-900 focus:bg-white focus:border-sky-500 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    اسم الوحدة <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={manualName}
                    onChange={(e) => setManualName(e.target.value)}
                    placeholder="مثال: طقم / درزن / علبة..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-700 mb-1">
                    الرمز الاختصاري
                  </label>
                  <input
                    type="text"
                    value={manualSymbol}
                    onChange={(e) => setManualSymbol(e.target.value)}
                    placeholder="اختصاري (مثل: علبة / pcs)..."
                    className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div className="flex items-end">
                  <button
                    type="submit"
                    className="w-full py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl shadow-sm transition cursor-pointer"
                  >
                    + حفظ وحدة القياس
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* SECTION 3: Units Master Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-900 flex items-center gap-2">
                <Scale className="w-4 h-4 text-sky-600" />
                <span>وحدات القياس المعتمدة ({filteredUnits.length})</span>
              </h3>

              <div className="relative w-48 sm:w-64">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ابحث برقم أو اسم الوحدة..."
                  className="w-full pr-8 pl-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-sky-500 focus:outline-none"
                />
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto border border-slate-200 rounded-2xl bg-white shadow-xs">
              <table className="w-full text-right border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-900 text-slate-200 font-bold sticky top-0">
                    <th className="p-2.5 w-24">رقم الوحدة</th>
                    <th className="p-2.5">اسم وحدة القياس</th>
                    <th className="p-2.5">الرمز الاختصاري</th>
                    <th className="p-2.5 w-20 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUnits.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-slate-400">
                        لا توجد وحدات قياس مطابقة
                      </td>
                    </tr>
                  ) : (
                    filteredUnits.map((u, idx) => (
                      <tr key={u.id || idx} className="hover:bg-slate-50">
                        <td className="p-2.5 font-mono font-bold text-sky-700">{u.code}</td>
                        <td className="p-2.5 font-bold text-slate-900">{u.name}</td>
                        <td className="p-2.5 font-bold text-slate-600">{u.symbol || u.name}</td>
                        <td className="p-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteUnit(u.id)}
                            className="p-1 text-slate-400 hover:text-red-600 transition"
                            title="حذف"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-slate-100 border-t border-slate-200/80 flex items-center justify-between shrink-0">
          <span className="text-xs font-bold text-slate-500">
            الإجمالي: {units.length} وحدة قياس
          </span>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer"
          >
            إغلاق
          </button>
        </div>

      </div>
    </div>
  );
};
