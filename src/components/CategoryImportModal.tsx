import React, { useState, useRef } from 'react';
import {
  FolderTree,
  Upload,
  Download,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  X,
  FileSpreadsheet,
  Check,
  Search,
  Layers,
  Building2,
  Tag
} from 'lucide-react';
import {
  MainCategoryDefinition,
  SubCategoryDefinition,
  loadMainCategories,
  saveMainCategories,
  loadSubCategories,
  saveSubCategories,
  parseMainCategoriesExcelFile,
  parseSubCategoriesExcelFile,
  downloadMainCategoriesTemplate,
  downloadSubCategoriesTemplate,
  getNextMainCategoryCode,
  getNextSubCategoryCode,
  getSubCategoriesByParent,
  isMainCategoryCodeDuplicate,
  isSubCategoryCodeDuplicateInParent
} from '../utils/categoryUtils';
import { useBackButtonClose } from '../hooks/useBackButtonClose';

interface CategoryImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCategoriesUpdated?: () => void;
}

export const CategoryImportModal: React.FC<CategoryImportModalProps> = ({
  isOpen,
  onClose,
  onCategoriesUpdated
}) => {
  const [activeTab, setActiveTab] = useState<'main' | 'sub'>('main');

  // Loaded Category Lists
  const [mainCategories, setMainCategories] = useState<MainCategoryDefinition[]>(() => loadMainCategories());
  const [subCategories, setSubCategories] = useState<SubCategoryDefinition[]>(() => loadSubCategories());

  const [searchQuery, setSearchQuery] = useState('');

  // Main Category Import States
  const [mainFile, setMainFile] = useState<File | null>(null);
  const [previewMainList, setPreviewMainList] = useState<MainCategoryDefinition[]>([]);
  const [mainImportMode, setMainImportMode] = useState<'append' | 'replace'>('append');

  // Sub Category Import States
  const [subFile, setSubFile] = useState<File | null>(null);
  const [previewSubList, setPreviewSubList] = useState<SubCategoryDefinition[]>([]);
  const [subImportMode, setSubImportMode] = useState<'append' | 'replace'>('append');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Manual Creation Form States
  const [isAddingManual, setIsAddingManual] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [manualName, setManualName] = useState('');
  const [manualParentCode, setManualParentCode] = useState('');
  const [manualParentName, setManualParentName] = useState('');
  const [mainCategorySearchTerm, setMainCategorySearchTerm] = useState('');
  const [isMainDropdownOpen, setIsMainDropdownOpen] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useBackButtonClose(isOpen, onClose);

  if (!isOpen) return null;

  // Handle Main Categories Excel File Selection
  const handleMainFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    setMainFile(selectedFile);
    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const parsed = await parseMainCategoriesExcelFile(selectedFile);
      if (parsed.length === 0) {
        setError('الملف لا يحتوي على بيانات مجموعات رئيسية صالحة. يرجى التأكد من المسميات (رقم المجموعة الرئيسية، اسم المجموعة الرئيسية).');
        setPreviewMainList([]);
      } else {
        setPreviewMainList(parsed);
      }
    } catch (err: any) {
      setError(err.message || 'تعذر قراءة ملف المجموعات الرئيسية.');
      setPreviewMainList([]);
    } finally {
      setLoading(false);
    }
  };

  // Handle Sub Categories Excel File Selection
  const handleSubFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (!selectedFile) return;

    setSubFile(selectedFile);
    setLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const parsed = await parseSubCategoriesExcelFile(selectedFile);
      if (parsed.length === 0) {
        setError('الملف لا يحتوي على بيانات مجموعات فرعية صالحة. يرجى التأكد من المسميات (رقم المجموعة الفرعية، اسم المجموعة الفرعية).');
        setPreviewSubList([]);
      } else {
        setPreviewSubList(parsed);
      }
    } catch (err: any) {
      setError(err.message || 'تعذر قراءة ملف المجموعات الفرعية.');
      setPreviewSubList([]);
    } finally {
      setLoading(false);
    }
  };

  // Confirm Main Categories Import
  const handleConfirmMainImport = () => {
    if (previewMainList.length === 0) return;

    let updatedList: MainCategoryDefinition[] = [];

    if (mainImportMode === 'replace') {
      updatedList = previewMainList;
    } else {
      const existingMap = new Map<string, MainCategoryDefinition>();
      mainCategories.forEach((m) => existingMap.set(m.code.trim(), m));

      previewMainList.forEach((pm) => {
        existingMap.set(pm.code.trim(), pm);
      });

      updatedList = Array.from(existingMap.values());
    }

    setMainCategories(updatedList);
    saveMainCategories(updatedList);

    if (onCategoriesUpdated) onCategoriesUpdated();

    setSuccessMessage(`✓ تم استيراد وحفظ ${previewMainList.length} مجموعة رئيسية بنجاح! الإجمالي الحالي: ${updatedList.length} مجموعة رئيسية.`);
    setMainFile(null);
    setPreviewMainList([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Confirm Sub Categories Import
  const handleConfirmSubImport = () => {
    if (previewSubList.length === 0) return;

    let updatedList: SubCategoryDefinition[] = [];

    if (subImportMode === 'replace') {
      updatedList = previewSubList;
    } else {
      const existingMap = new Map<string, SubCategoryDefinition>();
      subCategories.forEach((s) => existingMap.set(`${s.parentCode || ''}_${s.code.trim()}`, s));

      previewSubList.forEach((ps) => {
        existingMap.set(`${ps.parentCode || ''}_${ps.code.trim()}`, ps);
      });

      updatedList = Array.from(existingMap.values());
    }

    setSubCategories(updatedList);
    saveSubCategories(updatedList);

    if (onCategoriesUpdated) onCategoriesUpdated();

    setSuccessMessage(`✓ تم استيراد وحفظ ${previewSubList.length} مجموعة فرعية بنجاح! الإجمالي الحالي: ${updatedList.length} مجموعة فرعية.`);
    setSubFile(null);
    setPreviewSubList([]);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Handle Manual Category Creation
  const handleToggleManualAdd = () => {
    const nextState = !isAddingManual;
    setIsAddingManual(nextState);
    if (nextState) {
      if (activeTab === 'main') {
        setManualCode(getNextMainCategoryCode(mainCategories));
      } else {
        const parentKey = manualParentCode ? `${manualParentCode} - ${manualParentName}` : manualParentName;
        setManualCode(getNextSubCategoryCode(subCategories, parentKey));
      }
    }
  };

  // Manual Creation Handlers
  const handleAddManualItem = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanCode = manualCode.trim();
    const cleanName = manualName.trim();

    if (!cleanCode || !cleanName) {
      setError('يرجى إدخال رقم واسم المجموعة');
      return;
    }

    if (activeTab === 'main') {
      if (isMainCategoryCodeDuplicate(mainCategories, cleanCode)) {
        setError(`رقم المجموعة الرئيسية (${cleanCode}) مستخدم بالفعل! رقم المجموعة الرئيسية يجب أن يكون فريداً ولا يتكرر.`);
        return;
      }

      const newMain: MainCategoryDefinition = {
        id: `mcat-${cleanCode}-${Date.now()}`,
        code: cleanCode,
        name: cleanName
      };

      const updated = [...mainCategories, newMain];
      setMainCategories(updated);
      saveMainCategories(updated);
      setSuccessMessage(`✓ تم إضافة المجموعة الرئيسية (${cleanName}) برقم (${cleanCode}) بنجاح`);
      
      // Auto-suggest next sequential code for the next main group addition
      setManualCode(getNextMainCategoryCode(updated));
      setManualName('');
    } else {
      if (!manualParentName && !manualParentCode) {
        setError('يرجى اختيار المجموعة الرئيسية التابعة لها أولاً');
        return;
      }

      const parentKeyStr = `${manualParentCode || ''} ${manualParentName || ''}`.trim();

      if (isSubCategoryCodeDuplicateInParent(subCategories, parentKeyStr, cleanCode)) {
        setError(`رقم المجموعة الفرعية (${cleanCode}) مستخدم بالفعل في هذه المجموعة الرئيسية! لا يمكن تكرار رقم المجموعة الفرعية في نفس المجموعة الرئيسية.`);
        return;
      }

      const newSub: SubCategoryDefinition = {
        id: `scat-${cleanCode}-${Date.now()}`,
        code: cleanCode,
        name: cleanName,
        parentCode: manualParentCode.trim() || undefined,
        parentName: manualParentName.trim() || undefined
      };

      const updated = [...subCategories, newSub];
      setSubCategories(updated);
      saveSubCategories(updated);
      setSuccessMessage(`✓ تم إضافة المجموعة الفرعية (${cleanName}) برقم (${cleanCode}) التابعة للمجموعة الرئيسية (${manualParentName}) بنجاح`);

      // Auto-suggest next sequential sub category code for this parent group
      setManualCode(getNextSubCategoryCode(updated, parentKeyStr));
      setManualName('');
    }

    if (onCategoriesUpdated) onCategoriesUpdated();
  };

  // Delete Main Category
  const handleDeleteMainCategory = (id: string) => {
    const updated = mainCategories.filter((m) => m.id !== id);
    setMainCategories(updated);
    saveMainCategories(updated);
    if (onCategoriesUpdated) onCategoriesUpdated();
  };

  // Delete Sub Category
  const handleDeleteSubCategory = (id: string) => {
    const updated = subCategories.filter((s) => s.id !== id);
    setSubCategories(updated);
    saveSubCategories(updated);
    if (onCategoriesUpdated) onCategoriesUpdated();
  };

  // Filtered lists
  const filteredMainCategories = mainCategories.filter(
    (m) =>
      m.code.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      m.name.toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  const filteredSubCategories = subCategories.filter(
    (s) =>
      s.code.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      s.name.toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      (s.parentName || '').toLowerCase().includes(searchQuery.trim().toLowerCase()) ||
      (s.parentCode || '').toLowerCase().includes(searchQuery.trim().toLowerCase())
  );

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 dir-rtl">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-3xl w-full overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200">
        
        {/* Modal Header */}
        <div className="bg-slate-900 text-white p-4 sm:p-5 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black border border-emerald-500/30 shrink-0">
              <FolderTree className="w-6 h-6 text-emerald-400" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-black text-white flex items-center gap-2">
                إستيراد المجموعات الرئيسية والفرعية
                <span className="text-[10px] font-mono bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 px-2 py-0.5 rounded-full font-bold">
                  تنسيق الأرقام النصي 100%
                </span>
              </h2>
              <p className="text-xs text-slate-300">
                إستيراد المجموعات الرئيسية لحالها والمجموعات الفرعية لحالها بدون تغيير أرقام الكود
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

        {/* Sub Tab Selection Bar */}
        <div className="bg-slate-100 p-2 border-b border-slate-200/80 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveTab('main');
              setError(null);
              setSuccessMessage(null);
            }}
            className={`flex-1 py-2 px-3 rounded-xl font-black text-xs transition-all flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'main'
                ? 'bg-slate-900 text-white shadow-md'
                : 'text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-4 h-4 text-emerald-400" />
            <span>1. المجموعات الرئيسية ({mainCategories.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('sub');
              setError(null);
              setSuccessMessage(null);
            }}
            className={`flex-1 py-2 px-3 rounded-xl font-black text-xs transition-all flex items-center justify-center gap-2 cursor-pointer ${
              activeTab === 'sub'
                ? 'bg-slate-900 text-white shadow-md'
                : 'text-slate-600 hover:bg-slate-200/80 hover:text-slate-900'
            }`}
          >
            <Layers className="w-4 h-4 text-sky-400" />
            <span>2. المجموعات الفرعية ({subCategories.length})</span>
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

          {/* TAB 1: MAIN CATEGORIES (المجموعات الرئيسية لحالها) */}
          {activeTab === 'main' && (
            <div className="space-y-4">
              
              {/* Main Categories Import Card */}
              <div className="bg-slate-50/90 border border-slate-200/90 rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/60 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4.5 h-4.5 text-emerald-600" />
                    <h3 className="text-xs font-black text-slate-900">
                      إستيراد المجموعات الرئيسية لحالها من Excel
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={downloadMainCategoriesTemplate}
                    className="flex items-center gap-1.5 text-xs font-bold text-emerald-700 hover:text-emerald-800 bg-emerald-100/70 border border-emerald-200 px-3 py-1 rounded-xl transition cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تنزيل نموذج المجموعات الرئيسية</span>
                  </button>
                </div>

                <div className="bg-amber-50/80 border border-amber-200/80 rounded-xl p-2.5 text-[11px] font-bold text-amber-900 flex items-center gap-2">
                  <span>💡 أرقام المجموعات الرئيسية مثل (0001 - ارض الجنتين) تحفظ بالنص الكامل مع حفظ الأصفار على اليسار.</span>
                </div>

                {/* Upload Zone */}
                <div className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-emerald-500 rounded-2xl p-4 bg-white transition text-center space-y-2">
                  <Upload className="w-8 h-8 text-slate-400" />
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-slate-800">
                      اختر ملف إكسيل المجموعات الرئيسية (.xlsx / .csv)
                    </p>
                    <p className="text-[11px] text-slate-400">
                      الأعمدة المطلوب: <code className="font-bold text-emerald-700">رقم المجموعة الرئيسية</code> و <code className="font-bold text-emerald-700">اسم المجموعة الرئيسية</code>
                    </p>
                  </div>

                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleMainFileChange}
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    id="main-cat-excel-input"
                  />

                  <label
                    htmlFor="main-cat-excel-input"
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer shadow-md"
                  >
                    اختيار ملف المجموعات الرئيسية
                  </label>
                </div>

                {/* Main Category Preview */}
                {previewMainList.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-emerald-50 p-3 rounded-xl border border-emerald-200 text-xs">
                      <span className="font-bold text-emerald-900">
                        ✓ معاينة {previewMainList.length} مجموعة رئيسية جاهزة للاستيراد
                      </span>

                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="radio"
                            name="mainImportMode"
                            checked={mainImportMode === 'append'}
                            onChange={() => setMainImportMode('append')}
                            className="accent-emerald-600"
                          />
                          <span>دمج وإضافة</span>
                        </label>
                        <label className="flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="radio"
                            name="mainImportMode"
                            checked={mainImportMode === 'replace'}
                            onChange={() => setMainImportMode('replace')}
                            className="accent-emerald-600"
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
                            <th className="p-2 w-36">رقم المجموعة الرئيسية</th>
                            <th className="p-2">اسم المجموعة الرئيسية</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previewMainList.map((pm, i) => (
                            <tr key={pm.id || i} className="hover:bg-slate-50">
                              <td className="p-2 font-mono font-bold text-emerald-700">{pm.code}</td>
                              <td className="p-2 font-bold text-slate-900">{pm.name}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex items-center justify-end pt-1">
                      <button
                        type="button"
                        onClick={handleConfirmMainImport}
                        className="flex items-center gap-2 px-5 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg transition cursor-pointer active:scale-95"
                      >
                        <Check className="w-4 h-4 text-slate-950 stroke-[3]" />
                        <span>اعتماد وحفظ المجموعات الرئيسية</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Manual Main Category Creation Form */}
              <div className="border border-slate-200 rounded-2xl p-4 bg-white space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black text-slate-900 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-emerald-600" />
                    <span>إضافة مجموعة رئيسية يدوياً</span>
                  </h3>
                  <button
                    type="button"
                    onClick={handleToggleManualAdd}
                    className="text-xs font-bold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                  >
                    {isAddingManual ? 'إلغاء' : '+ إضافة يدوية (تسلسلي تلقائي)'}
                  </button>
                </div>

                {isAddingManual && (
                  <form onSubmit={handleAddManualItem} className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="block text-[11px] font-bold text-slate-700">
                          رقم المجموعة الرئيسية <span className="text-red-500">*</span>
                        </label>
                        <button
                          type="button"
                          onClick={() => setManualCode(getNextMainCategoryCode(mainCategories))}
                          className="text-[10px] text-emerald-700 font-bold underline cursor-pointer"
                          title="توليد الرقم التسلسلي القادم تلقائياً"
                        >
                          توليد تسلسلي
                        </button>
                      </div>
                      <input
                        type="text"
                        value={manualCode}
                        onChange={(e) => setManualCode(e.target.value)}
                        placeholder="مثال: 101"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        اسم المجموعة الرئيسية <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        value={manualName}
                        onChange={(e) => setManualName(e.target.value)}
                        placeholder="مثال: ارض الجنتين"
                        className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                        required
                      />
                    </div>

                    <div className="flex items-end">
                      <button
                        type="submit"
                        className="w-full py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl shadow-sm cursor-pointer"
                      >
                        حفظ المجموعة الرئيسية
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Main Categories Master Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black text-slate-900 flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-600" />
                    <span>المجموعات الرئيسية المعتمدة ({filteredMainCategories.length})</span>
                  </h3>

                  <div className="relative w-48 sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ابحث برقم أو اسم..."
                      className="w-full pr-8 pl-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-2xl bg-white shadow-xs">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-900 text-slate-200 font-bold sticky top-0">
                        <th className="p-2.5 w-36">رقم المجموعة الرئيسية</th>
                        <th className="p-2.5">اسم المجموعة الرئيسية</th>
                        <th className="p-2.5 w-20 text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredMainCategories.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="p-8 text-center text-slate-400">
                            لا توجد مجموعات رئيسية مطابقة
                          </td>
                        </tr>
                      ) : (
                        filteredMainCategories.map((mainItem, idx) => (
                          <tr key={mainItem.id || idx} className="hover:bg-slate-50">
                            <td className="p-2.5 font-mono font-bold text-emerald-700">{mainItem.code}</td>
                            <td className="p-2.5 font-bold text-slate-900">{mainItem.name}</td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteMainCategory(mainItem.id)}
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
          )}

          {/* TAB 2: SUB CATEGORIES (المجموعات الفرعية لحالها) */}
          {activeTab === 'sub' && (
            <div className="space-y-4">
              
              {/* Sub Categories Import Card */}
              <div className="bg-slate-50/90 border border-slate-200/90 rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200/60 pb-2.5">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4.5 h-4.5 text-sky-600" />
                    <h3 className="text-xs font-black text-slate-900">
                      إستيراد المجموعات الفرعية لحالها من Excel
                    </h3>
                  </div>

                  <button
                    type="button"
                    onClick={downloadSubCategoriesTemplate}
                    className="flex items-center gap-1.5 text-xs font-bold text-sky-700 hover:text-sky-800 bg-sky-100/70 border border-sky-200 px-3 py-1 rounded-xl transition cursor-pointer shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>تنزيل نموذج المجموعات الفرعية</span>
                  </button>
                </div>

                <div className="bg-sky-50/80 border border-sky-200/80 rounded-xl p-2.5 text-[11px] font-bold text-sky-900 flex items-center gap-2">
                  <span>💡 مثال على المجموعة الفرعية: (رقم المجموعة الفرعية: 01، اسمها: جلفار، المجموعة الرئيسية: ارض الجنتين).</span>
                </div>

                {/* Upload Zone */}
                <div className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-sky-500 rounded-2xl p-4 bg-white transition text-center space-y-2">
                  <Upload className="w-8 h-8 text-slate-400" />
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold text-slate-800">
                      اختر ملف إكسيل المجموعات الفرعية (.xlsx / .csv)
                    </p>
                    <p className="text-[11px] text-slate-400">
                      الأعمدة المطلوبة: <code className="font-bold text-sky-700">رقم المجموعة الفرعية</code>, <code className="font-bold text-sky-700">اسم المجموعة الفرعية</code>, <code className="font-bold text-sky-700">المجموعة الرئيسية</code>
                    </p>
                  </div>

                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleSubFileChange}
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    id="sub-cat-excel-input"
                  />

                  <label
                    htmlFor="sub-cat-excel-input"
                    className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl transition cursor-pointer shadow-md"
                  >
                    اختيار ملف المجموعات الفرعية
                  </label>
                </div>

                {/* Sub Category Preview */}
                {previewSubList.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-sky-50 p-3 rounded-xl border border-sky-200 text-xs">
                      <span className="font-bold text-sky-900">
                        ✓ معاينة {previewSubList.length} مجموعة فرعية جاهزة للاستيراد
                      </span>

                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="radio"
                            name="subImportMode"
                            checked={subImportMode === 'append'}
                            onChange={() => setSubImportMode('append')}
                            className="accent-sky-600"
                          />
                          <span>دمج وإضافة</span>
                        </label>
                        <label className="flex items-center gap-1 font-bold text-slate-700 cursor-pointer">
                          <input
                            type="radio"
                            name="subImportMode"
                            checked={subImportMode === 'replace'}
                            onChange={() => setSubImportMode('replace')}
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
                            <th className="p-2 w-28">رقم الفرعية</th>
                            <th className="p-2">اسم المجموعة الفرعية</th>
                            <th className="p-2">المجموعة الرئيسية التابعة لها</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {previewSubList.map((ps, i) => (
                            <tr key={ps.id || i} className="hover:bg-slate-50">
                              <td className="p-2 font-mono font-bold text-sky-700">{ps.code}</td>
                              <td className="p-2 font-bold text-slate-900">{ps.name}</td>
                              <td className="p-2 text-slate-600 font-bold">{ps.parentName || ps.parentCode || '-'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>

                    <div className="flex items-center justify-end pt-1">
                      <button
                        type="button"
                        onClick={handleConfirmSubImport}
                        className="flex items-center gap-2 px-5 py-2.5 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg transition cursor-pointer active:scale-95"
                      >
                        <Check className="w-4 h-4 text-slate-950 stroke-[3]" />
                        <span>اعتماد وحفظ المجموعات الفرعية</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Manual Sub Category Creation Form */}
              <div className="border border-slate-200 rounded-2xl p-4 bg-white space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black text-slate-900 flex items-center gap-2">
                    <Plus className="w-4 h-4 text-sky-600" />
                    <span>إضافة مجموعة فرعية يدوياً</span>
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
                  <form onSubmit={handleAddManualItem} className="space-y-3 pt-2 bg-slate-50 p-3.5 rounded-xl border border-slate-200">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {/* 1. Select Main Category First with Live Search */}
                      <div className="relative sm:col-span-1 space-y-1">
                        <label className="block text-[11px] font-bold text-slate-700">
                          1. اختيار المجموعة الرئيسية <span className="text-red-500">* (ابحث بالاسم/الكود)</span>
                        </label>
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 z-10" />
                          <input
                            type="text"
                            value={mainCategorySearchTerm || (manualParentName ? `${manualParentCode ? manualParentCode + ' - ' : ''}${manualParentName}` : '')}
                            onChange={(e) => {
                              setMainCategorySearchTerm(e.target.value);
                              setIsMainDropdownOpen(true);
                            }}
                            onFocus={() => setIsMainDropdownOpen(true)}
                            placeholder="ابحث برقم أو اسم المجموعة (مثال: 0001)..."
                            className="w-full pr-8 pl-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                          />
                          {(manualParentName || mainCategorySearchTerm) && (
                            <button
                              type="button"
                              onClick={() => {
                                setMainCategorySearchTerm('');
                                setManualParentCode('');
                                setManualParentName('');
                                setIsMainDropdownOpen(false);
                              }}
                              className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600 text-xs font-bold z-10"
                            >
                              ✕
                            </button>
                          )}
                        </div>

                        {/* Search Results Dropdown List */}
                        {isMainDropdownOpen && (
                          <div className="absolute top-full right-0 left-0 mt-1 max-h-48 overflow-y-auto bg-white border border-sky-300 rounded-xl shadow-xl z-40 p-1 divide-y divide-slate-100">
                            {mainCategories.filter(
                              (m) =>
                                !mainCategorySearchTerm ||
                                m.code.toLowerCase().includes(mainCategorySearchTerm.toLowerCase().trim()) ||
                                m.name.toLowerCase().includes(mainCategorySearchTerm.toLowerCase().trim())
                            ).length === 0 ? (
                              <div className="p-3 text-center text-xs text-slate-400 font-bold">
                                لا توجد مجموعة رئيسية مطابقة لهذا البحث
                              </div>
                            ) : (
                              mainCategories
                                .filter(
                                  (m) =>
                                    !mainCategorySearchTerm ||
                                    m.code.toLowerCase().includes(mainCategorySearchTerm.toLowerCase().trim()) ||
                                    m.name.toLowerCase().includes(mainCategorySearchTerm.toLowerCase().trim())
                                )
                                .map((m) => (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => {
                                      setManualParentCode(m.code);
                                      setManualParentName(m.name);
                                      setMainCategorySearchTerm(`${m.code} - ${m.name}`);
                                      setIsMainDropdownOpen(false);
                                      const nextSubCode = getNextSubCategoryCode(subCategories, `${m.code} - ${m.name}`);
                                      setManualCode(nextSubCode);
                                    }}
                                    className="w-full text-right p-2 hover:bg-sky-50 rounded-lg text-xs font-bold text-slate-800 flex items-center justify-between cursor-pointer"
                                  >
                                    <span className="font-mono text-emerald-700 font-black">[{m.code}]</span>
                                    <span className="text-slate-900 font-bold flex-1 mr-2">{m.name}</span>
                                  </button>
                                ))
                            )}
                          </div>
                        )}
                      </div>

                      {/* 2. Sub Category Code (Auto-Sequential) */}
                      <div className="sm:col-span-1">
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-[11px] font-bold text-slate-700">
                            2. رقم المجموعة الفرعية <span className="text-red-500">* (تلقائي تسلسلي)</span>
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              const parentKey = manualParentCode ? `${manualParentCode} - ${manualParentName}` : manualParentName;
                              setManualCode(getNextSubCategoryCode(subCategories, parentKey));
                            }}
                            className="text-[10px] text-sky-700 font-bold underline cursor-pointer"
                            title="إعادة التوليد التسلسلي"
                          >
                            تحديث التسلسلي
                          </button>
                        </div>
                        <input
                          type="text"
                          value={manualCode}
                          onChange={(e) => setManualCode(e.target.value)}
                          placeholder="تلقائي تسلسلي (مثال: 04)..."
                          className="w-full px-3 py-2 bg-sky-50/80 border border-sky-200 rounded-xl text-xs font-mono font-black text-sky-900 focus:bg-white focus:border-sky-500 focus:outline-none"
                          required
                        />
                      </div>

                      {/* 3. Sub Category Name */}
                      <div className="sm:col-span-1">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          3. اسم المجموعة الفرعية <span className="text-red-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={manualName}
                          onChange={(e) => setManualName(e.target.value)}
                          placeholder="مثال: جلفار"
                          className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                          required
                        />
                      </div>
                    </div>

                    {/* Attached Sub Categories Dropdown / List View for Selected Main Category */}
                    {manualParentName && (
                      <div className="bg-sky-50/90 border border-sky-200 rounded-xl p-3 space-y-2 text-xs">
                        <div className="flex items-center justify-between font-bold text-sky-900">
                          <span className="flex items-center gap-1.5">
                            <Layers className="w-4 h-4 text-sky-600" />
                            <span>المجموعات الفرعية المرتبطة حالياً بالمجموعة الرئيسية ({manualParentCode || ''} - {manualParentName}):</span>
                          </span>
                          <span className="bg-sky-200 text-sky-900 px-2.5 py-0.5 rounded-full text-[10px] font-black">
                            {getSubCategoriesByParent(subCategories, `${manualParentCode || ''} ${manualParentName}`).length} مجموعة فرعية
                          </span>
                        </div>

                        {getSubCategoriesByParent(subCategories, `${manualParentCode || ''} ${manualParentName}`).length === 0 ? (
                          <p className="text-[11px] text-slate-600 font-bold">
                            لا توجد مجموعات فرعية سابقة لهذه المجموعة الرئيسية. المجموعة الأولى ستكون رقم (<span className="font-mono text-sky-700 font-black">01</span>).
                          </p>
                        ) : (
                          <div className="space-y-1">
                            <label className="block text-[10px] font-bold text-slate-600">
                              قائمة المجموعات الفرعية التابعة لهذه المجموعة الرئيسية (للمعاينة وعدم التكرار):
                            </label>
                            <select
                              className="w-full p-2 bg-white border border-sky-300 rounded-xl text-xs font-bold text-slate-800 focus:outline-none cursor-default"
                              size={Math.min(
                                getSubCategoriesByParent(subCategories, `${manualParentCode || ''} ${manualParentName}`).length,
                                4
                              )}
                            >
                              {getSubCategoriesByParent(subCategories, `${manualParentCode || ''} ${manualParentName}`).map((s) => (
                                <option key={s.id} value={s.code} disabled className="p-1 font-bold text-slate-800">
                                  رقم الفرعية: {s.code}  |  اسم المجموعة الفرعية: {s.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="flex items-center justify-end border-t border-slate-200/80 pt-2">
                      <button
                        type="submit"
                        className="px-6 py-2 bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-xs rounded-xl shadow-sm transition cursor-pointer"
                      >
                        + حفظ واعتماد المجموعة الفرعية
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Sub Categories Master Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-black text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-sky-600" />
                    <span>المجموعات الفرعية المعتمدة ({filteredSubCategories.length})</span>
                  </h3>

                  <div className="relative w-48 sm:w-64">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ابحث برقم أو اسم الفرعية..."
                      className="w-full pr-8 pl-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="max-h-52 overflow-y-auto border border-slate-200 rounded-2xl bg-white shadow-xs">
                  <table className="w-full text-right border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-900 text-slate-200 font-bold sticky top-0">
                        <th className="p-2.5 w-28">رقم الفرعية</th>
                        <th className="p-2.5">اسم المجموعة الفرعية</th>
                        <th className="p-2.5">المجموعة الرئيسية التابعة لها</th>
                        <th className="p-2.5 w-20 text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredSubCategories.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="p-8 text-center text-slate-400">
                            لا توجد مجموعات فرعية مطابقة
                          </td>
                        </tr>
                      ) : (
                        filteredSubCategories.map((subItem, idx) => (
                          <tr key={subItem.id || idx} className="hover:bg-slate-50">
                            <td className="p-2.5 font-mono font-bold text-sky-700">{subItem.code}</td>
                            <td className="p-2.5 font-bold text-slate-900">{subItem.name}</td>
                            <td className="p-2.5 text-slate-600 font-bold">
                              {subItem.parentName || subItem.parentCode || 'غير محدد'}
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteSubCategory(subItem.id)}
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
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-end shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs rounded-xl cursor-pointer"
          >
            إغلاق
          </button>
        </div>

      </div>
    </div>
  );
};
