import * as XLSX from 'xlsx';
import { saveWorkbookToFile } from './excelUtils';
import { markSettingsUnsyncedLocally } from './storage';

export interface MainCategoryDefinition {
  id: string;
  code: string; // رقم المجموعة الرئيسية (مثل: 0001)
  name: string; // اسم المجموعة الرئيسية (مثل: ارض الجنتين)
}

export interface SubCategoryDefinition {
  id: string;
  code: string;       // رقم المجموعة الفرعية (مثل: 01)
  name: string;       // اسم المجموعة الفرعية (مثل: جلفار)
  parentCode?: string;// رقم المجموعة الرئيسية التابعة لها (مثل: 0001)
  parentName?: string;// اسم المجموعة الرئيسية التابعة لها (مثل: ارض الجنتين)
}

const MAIN_CATEGORIES_STORAGE_KEY = 'rama_main_categories_v2';
const SUB_CATEGORIES_STORAGE_KEY = 'rama_sub_categories_v2';

export const DEFAULT_INITIAL_MAIN_CATEGORIES: MainCategoryDefinition[] = [
  { id: 'main-cat-0001', code: '0001', name: 'ارض الجنتين' },
  { id: 'main-cat-0002', code: '0002', name: 'صيدلية الصحة والجمال' },
  { id: 'main-cat-0003', code: '0003', name: 'مستلزمات ومطهرات طبية' },
  { id: 'main-cat-0004', code: '0004', name: 'حليب وأغذية أطفال' },
  { id: 'main-cat-0005', code: '0005', name: 'فيتامينات ومكملات غذائية' }
];

export const DEFAULT_INITIAL_SUB_CATEGORIES: SubCategoryDefinition[] = [
  { id: 'sub-cat-01', code: '01', name: 'جلفار', parentCode: '0001', parentName: 'ارض الجنتين' },
  { id: 'sub-cat-02', code: '02', name: 'سبيماكو', parentCode: '0001', parentName: 'ارض الجنتين' },
  { id: 'sub-cat-03', code: '03', name: 'مضادات حيوية', parentCode: '0001', parentName: 'ارض الجنتين' },
  { id: 'sub-cat-04', code: '04', name: 'مسكنات ومضادات التهاب', parentCode: '0001', parentName: 'ارض الجنتين' },
  { id: 'sub-cat-05', code: '05', name: 'عناية بالبشرة', parentCode: '0002', parentName: 'صيدلية الصحة والجمال' },
  { id: 'sub-cat-06', code: '06', name: 'ضمادات وشاش', parentCode: '0003', parentName: 'مستلزمات ومطهرات طبية' }
];

/**
 * Load Main Categories from Local Storage
 */
export const loadMainCategories = (): MainCategoryDefinition[] => {
  try {
    const raw = localStorage.getItem(MAIN_CATEGORIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const seen = new Set<string>();
        return parsed.map((item, idx) => {
          let uniqueId = item.id || `mcat-${item.code || idx}-${idx}`;
          if (seen.has(uniqueId)) {
            uniqueId = `mcat-${item.code || idx}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
          }
          seen.add(uniqueId);
          return { ...item, id: uniqueId, code: String(item.code || '').trim(), name: String(item.name || '').trim() };
        });
      }
    }
  } catch (e) {
    console.error('Error loading main categories:', e);
  }
  saveMainCategories(DEFAULT_INITIAL_MAIN_CATEGORIES, false);
  return DEFAULT_INITIAL_MAIN_CATEGORIES;
};

/**
 * Save Main Categories to Local Storage
 */
export const saveMainCategories = (categories: MainCategoryDefinition[], syncToFile: boolean = true): void => {
  try {
    localStorage.setItem(MAIN_CATEGORIES_STORAGE_KEY, JSON.stringify(categories));
    if (syncToFile) {
      markSettingsUnsyncedLocally();
    }
  } catch (e) {
    console.error('Error saving main categories:', e);
  }
};

/**
 * Load Sub Categories from Local Storage
 */
export const loadSubCategories = (): SubCategoryDefinition[] => {
  try {
    const raw = localStorage.getItem(SUB_CATEGORIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const seen = new Set<string>();
        return parsed.map((item, idx) => {
          let uniqueId = item.id || `scat-${item.code || idx}-${idx}`;
          if (seen.has(uniqueId)) {
            uniqueId = `scat-${item.code || idx}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
          }
          seen.add(uniqueId);
          return {
            ...item,
            id: uniqueId,
            code: String(item.code || '').trim(),
            name: String(item.name || '').trim(),
            parentCode: item.parentCode ? String(item.parentCode).trim() : undefined,
            parentName: item.parentName ? String(item.parentName).trim() : undefined
          };
        });
      }
    }
  } catch (e) {
    console.error('Error loading sub categories:', e);
  }
  saveSubCategories(DEFAULT_INITIAL_SUB_CATEGORIES, false);
  return DEFAULT_INITIAL_SUB_CATEGORIES;
};

/**
 * Save Sub Categories to Local Storage
 */
export const saveSubCategories = (subCategories: SubCategoryDefinition[], syncToFile: boolean = true): void => {
  try {
    localStorage.setItem(SUB_CATEGORIES_STORAGE_KEY, JSON.stringify(subCategories));
    if (syncToFile) {
      markSettingsUnsyncedLocally();
    }
  } catch (e) {
    console.error('Error saving sub categories:', e);
  }
};

/**
 * Helper: Read cell value preserving exact raw text and leading zeros (e.g. '0001', '01')
 */
const getExactCellString = (val: any): string => {
  if (val === undefined || val === null || val === '') return '';
  return String(val).trim();
};

/**
 * 1. Parse Excel for Main Categories ONLY (المجموعات الرئيسية لحالها)
 * Headers: رقم المجموعة الرئيسية, اسم المجموعة الرئيسية
 */
export const parseMainCategoriesExcelFile = (file: File): Promise<MainCategoryDefinition[]> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array', cellText: true, cellDates: false });

        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];

        // Defval string and raw: false preserves formatted text e.g., '0001'
        const jsonData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '', raw: false });

        if (!jsonData || jsonData.length === 0) {
          resolve([]);
          return;
        }

        const list: MainCategoryDefinition[] = jsonData.map((row, idx) => {
          const normalizedRow: Record<string, any> = {};
          Object.keys(row).forEach((k) => {
            const cleanKey = k.replace(/[\\/]/g, '').trim().toLowerCase();
            normalizedRow[cleanKey] = row[k];
            normalizedRow[k.trim().toLowerCase()] = row[k];
          });

          const getValue = (...keys: string[]): any => {
            for (const k of keys) {
              const target = k.toLowerCase().replace(/[\\/]/g, '');
              const matchedKey = Object.keys(normalizedRow).find(
                (rk) => rk.includes(target) || rk === target || rk === k.toLowerCase()
              );
              if (matchedKey && normalizedRow[matchedKey] !== undefined && normalizedRow[matchedKey] !== '') {
                return normalizedRow[matchedKey];
              }
            }
            return '';
          };

          const rawCode = getExactCellString(
            getValue('رقم المجموعة الرئيسية', 'كود المجموعة الرئيسية', 'رقم المجموعة', 'كود المجموعة', 'رقم', 'كود', 'code', 'main_code', 'group_code')
          ) || String(idx + 1).padStart(4, '0');

          const name = getExactCellString(
            getValue('اسم المجموعة الرئيسية', 'اسم المجموعة', 'المجموعة الرئيسية', 'الاسم', 'name', 'main_name', 'group_name')
          ) || `مجموعة رئيسية ${idx + 1}`;

          return {
            id: `mcat-${rawCode}-${idx}-${Math.random().toString(36).substring(2, 7)}`,
            code: rawCode,
            name
          };
        });

        resolve(list.filter((c) => c.code && c.name));
      } catch (err) {
        console.error('Error parsing main categories excel file:', err);
        reject(new Error('تعذر قراءة ملف المجموعات الرئيسية. تأكد من إدراج عمودي (رقم المجموعة الرئيسية) و (اسم المجموعة الرئيسية).'));
      }
    };

    reader.onerror = () => {
      reject(new Error('حدث خطأ أثناء قراءة الملف من الجهاز.'));
    };

    reader.readAsArrayBuffer(file);
  });
};

/**
 * 2. Parse Excel for Sub Categories ONLY (المجموعات الفرعية لحالها)
 * Headers: رقم المجموعة الفرعية, اسم المجموعة الفرعية, رقم المجموعة الرئيسية / اسم المجموعة الرئيسية
 */
export const parseSubCategoriesExcelFile = (file: File): Promise<SubCategoryDefinition[]> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array', cellText: true, cellDates: false });

        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];

        const jsonData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '', raw: false });

        if (!jsonData || jsonData.length === 0) {
          resolve([]);
          return;
        }

        const list: SubCategoryDefinition[] = jsonData.map((row, idx) => {
          const normalizedRow: Record<string, any> = {};
          Object.keys(row).forEach((k) => {
            const cleanKey = k.replace(/[\\/]/g, '').trim().toLowerCase();
            normalizedRow[cleanKey] = row[k];
            normalizedRow[k.trim().toLowerCase()] = row[k];
          });

          const getValue = (...keys: string[]): any => {
            for (const k of keys) {
              const target = k.toLowerCase().replace(/[\\/]/g, '');
              const matchedKey = Object.keys(normalizedRow).find(
                (rk) => rk.includes(target) || rk === target || rk === k.toLowerCase()
              );
              if (matchedKey && normalizedRow[matchedKey] !== undefined && normalizedRow[matchedKey] !== '') {
                return normalizedRow[matchedKey];
              }
            }
            return '';
          };

          const rawCode = getExactCellString(
            getValue('رقم المجموعة الفرعية', 'كود المجموعة الفرعية', 'رقم الفرعية', 'رقم المجموعة', 'كود', 'code', 'sub_code')
          ) || String(idx + 1).padStart(2, '0');

          const name = getExactCellString(
            getValue('اسم المجموعة الفرعية', 'اسم الفرعية', 'اسم المجموعة', 'الاسم', 'name', 'sub_name')
          ) || `مجموعة فرعية ${idx + 1}`;

          const parentCode = getExactCellString(
            getValue('رقم المجموعة الرئيسية', 'كود المجموعة الرئيسية', 'رقم الرئيسية', 'parent_code', 'main_code')
          );

          const parentName = getExactCellString(
            getValue('اسم المجموعة الرئيسية', 'المجموعة الرئيسية', 'اسم الرئيسية', 'parent_name', 'main_name')
          );

          return {
            id: `scat-${rawCode}-${idx}-${Math.random().toString(36).substring(2, 7)}`,
            code: rawCode,
            name,
            parentCode: parentCode || undefined,
            parentName: parentName || undefined
          };
        });

        resolve(list.filter((c) => c.code && c.name));
      } catch (err) {
        console.error('Error parsing sub categories excel file:', err);
        reject(new Error('تعذر قراءة ملف المجموعات الفرعية. تأكد من إدراج عمودي (رقم المجموعة الفرعية) و (اسم المجموعة الفرعية).'));
      }
    };

    reader.onerror = () => {
      reject(new Error('حدث خطأ أثناء قراءة الملف من الجهاز.'));
    };

    reader.readAsArrayBuffer(file);
  });
};

/**
 * Download Excel Template for Main Categories ONLY
 */
export const downloadMainCategoriesTemplate = () => {
  const sampleData = [
    {
      'رقم المجموعة الرئيسية': '0001',
      'اسم المجموعة الرئيسية': 'ارض الجنتين'
    },
    {
      'رقم المجموعة الرئيسية': '0002',
      'اسم المجموعة الرئيسية': 'صيدلية الصحة والجمال'
    },
    {
      'رقم المجموعة الرئيسية': '0003',
      'اسم المجموعة الرئيسية': 'مستلزمات ومطهرات طبية'
    },
    {
      'رقم المجموعة الرئيسية': '0004',
      'اسم المجموعة الرئيسية': 'حليب وأغذية أطفال'
    }
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  worksheet['!cols'] = [
    { wch: 25 }, // رقم المجموعة الرئيسية
    { wch: 35 }  // اسم المجموعة الرئيسية
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'المجموعات الرئيسية');

  saveWorkbookToFile(workbook, 'نموذج_إستيراد_المجموعات_الرئيسية.xlsx');
};

/**
 * Download Excel Template for Sub Categories ONLY
 */
export const downloadSubCategoriesTemplate = () => {
  const sampleData = [
    {
      'رقم المجموعة الفرعية': '01',
      'اسم المجموعة الفرعية': 'جلفار',
      'رقم المجموعة الرئيسية': '0001',
      'اسم المجموعة الرئيسية': 'ارض الجنتين'
    },
    {
      'رقم المجموعة الفرعية': '02',
      'اسم المجموعة الفرعية': 'سبيماكو',
      'رقم المجموعة الرئيسية': '0001',
      'اسم المجموعة الرئيسية': 'ارض الجنتين'
    },
    {
      'رقم المجموعة الفرعية': '03',
      'اسم المجموعة الفرعية': 'مضادات حيوية',
      'رقم المجموعة الرئيسية': '0001',
      'اسم المجموعة الرئيسية': 'ارض الجنتين'
    },
    {
      'رقم المجموعة الفرعية': '01',
      'اسم المجموعة الفرعية': 'عناية بالبشرة',
      'رقم المجموعة الرئيسية': '0002',
      'اسم المجموعة الرئيسية': 'صيدلية الصحة والجمال'
    }
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  worksheet['!cols'] = [
    { wch: 22 }, // رقم المجموعة الفرعية
    { wch: 30 }, // اسم المجموعة الفرعية
    { wch: 25 }, // رقم المجموعة الرئيسية
    { wch: 35 }  // اسم المجموعة الرئيسية
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'المجموعات الفرعية');

  saveWorkbookToFile(workbook, 'نموذج_إستيراد_المجموعات_الفرعية.xlsx');
};

/**
 * Generate next sequential code for Main Categories (مثلاً إذا آخر مجموعة 100 سيكون الجديد 101 أو 0001 -> 0002)
 */
export const getNextMainCategoryCode = (existingMains: MainCategoryDefinition[]): string => {
  if (!existingMains || existingMains.length === 0) return '0001';

  let maxNum = 0;
  let maxCodeStr = '';
  let maxCodeLen = 0;

  existingMains.forEach((m) => {
    const clean = m.code ? m.code.trim() : '';
    const parsed = parseInt(clean, 10);
    if (!isNaN(parsed) && parsed >= maxNum) {
      maxNum = parsed;
      maxCodeStr = clean;
      maxCodeLen = clean.length;
    }
  });

  if (maxNum === 0) return '0001';

  const nextNum = maxNum + 1;
  const nextStr = String(nextNum);

  if (maxCodeStr.startsWith('0') && nextStr.length < maxCodeLen) {
    return nextStr.padStart(maxCodeLen, '0');
  }

  return nextStr;
};

/**
 * Filter sub categories associated with a given Main Category
 */
export const getSubCategoriesByParent = (
  existingSubs: SubCategoryDefinition[],
  parentCodeOrName?: string
): SubCategoryDefinition[] => {
  if (!existingSubs || !parentCodeOrName) return [];

  const cleanParent = parentCodeOrName.trim().toLowerCase();
  if (!cleanParent) return [];

  return existingSubs.filter((s) => {
    const pCode = (s.parentCode || '').trim().toLowerCase();
    const pName = (s.parentName || '').trim().toLowerCase();
    
    if (pCode && cleanParent === pCode) return true;
    if (pName && cleanParent === pName) return true;
    if (pCode && cleanParent.includes(pCode)) return true;
    if (pName && cleanParent.includes(pName)) return true;
    return false;
  });
};

/**
 * Generate next sequential code for Sub Categories under a specific parent
 */
export const getNextSubCategoryCode = (
  existingSubs: SubCategoryDefinition[],
  parentCodeOrName?: string
): string => {
  if (!existingSubs) return '01';

  const targetList = getSubCategoriesByParent(existingSubs, parentCodeOrName);

  let maxNum = 0;
  let maxCodeStr = '';
  let maxCodeLen = 2;

  targetList.forEach((s) => {
    const clean = s.code ? s.code.trim() : '';
    const parsed = parseInt(clean, 10);
    if (!isNaN(parsed) && parsed >= maxNum) {
      maxNum = parsed;
      maxCodeStr = clean;
      maxCodeLen = Math.max(clean.length, 2);
    }
  });

  if (maxNum === 0) return '01';

  const nextNum = maxNum + 1;
  const nextStr = String(nextNum);

  if ((maxCodeStr.startsWith('0') || maxCodeLen >= 2) && nextStr.length < maxCodeLen) {
    return nextStr.padStart(maxCodeLen, '0');
  }

  return nextStr.length === 1 ? nextStr.padStart(2, '0') : nextStr;
};

/**
 * Check if Main Category code is duplicate
 */
export const isMainCategoryCodeDuplicate = (
  existingMains: MainCategoryDefinition[],
  code: string
): boolean => {
  const clean = code.trim().toLowerCase();
  return existingMains.some((m) => m.code.trim().toLowerCase() === clean);
};

/**
 * Check if Sub Category code is duplicate WITHIN the specified parent main category
 */
export const isSubCategoryCodeDuplicateInParent = (
  existingSubs: SubCategoryDefinition[],
  parentCodeOrName: string,
  subCode: string
): boolean => {
  const cleanSubCode = subCode.trim().toLowerCase();
  const parentSubs = getSubCategoriesByParent(existingSubs, parentCodeOrName);
  return parentSubs.some((s) => s.code.trim().toLowerCase() === cleanSubCode);
};

/**
 * Extract code from category string e.g. "0002 - صيدلية الصحة والجمال" -> "0002"
 */
export const extractCategoryCode = (str: string): string => {
  if (!str) return '';
  const clean = str.trim();
  if (clean.includes('-')) {
    const parts = clean.split('-');
    return parts[0].trim();
  }
  return clean;
};

/**
 * Generate hierarchical item code: [MainCode]-[SubCode]-[3-digit Sequence]
 * Example: 0002-05-008
 */
export const generateHierarchicalItemCode = (
  mainCatStr: string,
  subCatStr: string,
  existingItems: any[]
): string => {
  if (!mainCatStr || !subCatStr) return '';

  const rawMainCode = extractCategoryCode(mainCatStr);
  const rawSubCode = extractCategoryCode(subCatStr);

  const mainDigits = rawMainCode.replace(/\D/g, '') || '01';
  const subDigits = rawSubCode.replace(/\D/g, '') || '01';

  const prefix = `${mainDigits}${subDigits}`;

  let maxSeq = 0;

  if (Array.isArray(existingItems)) {
    existingItems.forEach((it) => {
      const code = (it.code || '').trim().replace(/\D/g, '');
      if (code.startsWith(prefix) && code.length > prefix.length) {
        const suffix = code.substring(prefix.length);
        const parsed = parseInt(suffix, 10);
        if (!isNaN(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    });
  }

  const nextSeq = maxSeq + 1;
  const formattedSeq = String(nextSeq).padStart(3, '0');

  return `${prefix}${formattedSeq}`;
};

