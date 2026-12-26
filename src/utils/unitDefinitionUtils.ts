import * as XLSX from 'xlsx';
import { saveWorkbookToFile } from './excelUtils';
import { markSettingsUnsyncedLocally } from './storage';

export interface UnitDefinition {
  id: string;
  code: string;       // كود أو رقم وحدة القياس (مثل: 01, 02)
  name: string;       // اسم وحدة القياس (مثل: حبة، علبة، كرتون)
  symbol?: string;    // رمز أو اختصار الوحدة
  notes?: string;     // ملاحظات
}

const UNITS_STORAGE_KEY = 'rama_units_definitions_v1';

export const DEFAULT_INITIAL_UNITS: UnitDefinition[] = [
  { id: 'unit-01', code: '01', name: 'حبة', symbol: 'حبة' },
  { id: 'unit-02', code: '02', name: 'علبة', symbol: 'علبة' },
  { id: 'unit-03', code: '03', name: 'كرتون', symbol: 'كرتون' },
  { id: 'unit-04', code: '04', name: 'شريط', symbol: 'شريط' },
  { id: 'unit-05', code: '05', name: 'أمبول', symbol: 'أمبول' },
  { id: 'unit-06', code: '06', name: 'باكت', symbol: 'باكت' },
  { id: 'unit-07', code: '07', name: 'زجاجة', symbol: 'زجاجة' },
  { id: 'unit-08', code: '08', name: 'درزن', symbol: 'درزن' },
  { id: 'unit-09', code: '09', name: 'طقم', symbol: 'طقم' },
  { id: 'unit-10', code: '10', name: 'كجم', symbol: 'kg' },
  { id: 'unit-11', code: '11', name: 'جرام', symbol: 'g' },
  { id: 'unit-12', code: '12', name: 'لتر', symbol: 'L' },
  { id: 'unit-13', code: '13', name: 'مل', symbol: 'ml' },
  { id: 'unit-14', code: '14', name: 'متر', symbol: 'm' }
];

/**
 * Load Unit Definitions from Local Storage
 */
export const loadUnitDefinitions = (): UnitDefinition[] => {
  try {
    const raw = localStorage.getItem(UNITS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const seen = new Set<string>();
        return parsed.map((item, idx) => {
          let uniqueId = item.id || `unit-${item.code || idx}-${idx}`;
          if (seen.has(uniqueId)) {
            uniqueId = `unit-${item.code || idx}-${idx}-${Math.random().toString(36).substring(2, 6)}`;
          }
          seen.add(uniqueId);
          return {
            ...item,
            id: uniqueId,
            code: String(item.code || '').trim(),
            name: String(item.name || '').trim(),
            symbol: item.symbol ? String(item.symbol).trim() : undefined,
            notes: item.notes ? String(item.notes).trim() : undefined
          };
        });
      }
    }
  } catch (e) {
    console.error('Error loading unit definitions:', e);
  }
  saveUnitDefinitions(DEFAULT_INITIAL_UNITS, false);
  return DEFAULT_INITIAL_UNITS;
};

/**
 * Save Unit Definitions to Local Storage
 */
export const saveUnitDefinitions = (units: UnitDefinition[], syncToFile: boolean = true): void => {
  try {
    localStorage.setItem(UNITS_STORAGE_KEY, JSON.stringify(units));
    if (syncToFile) {
      markSettingsUnsyncedLocally();
    }
  } catch (e) {
    console.error('Error saving unit definitions:', e);
  }
};

/**
 * Helper: Read cell value preserving exact raw text and leading zeros
 */
const getExactCellString = (val: any): string => {
  if (val === undefined || val === null || val === '') return '';
  return String(val).trim();
};

/**
 * Generate next sequential code for Units
 */
export const getNextUnitCode = (existingUnits: UnitDefinition[]): string => {
  if (!existingUnits || existingUnits.length === 0) return '01';

  let maxNum = 0;
  let maxCodeStr = '';
  let maxCodeLen = 2;

  existingUnits.forEach((u) => {
    const clean = u.code ? u.code.trim() : '';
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
 * Check if Unit code is duplicate
 */
export const isUnitCodeDuplicate = (existingUnits: UnitDefinition[], code: string): boolean => {
  const clean = code.trim().toLowerCase();
  return existingUnits.some((u) => u.code.trim().toLowerCase() === clean);
};

/**
 * Check if Unit name is duplicate
 */
export const isUnitNameDuplicate = (existingUnits: UnitDefinition[], name: string): boolean => {
  const clean = name.trim().toLowerCase();
  return existingUnits.some((u) => u.name.trim().toLowerCase() === clean);
};

/**
 * Parse Excel File for Units
 */
export const parseUnitsExcelFile = (file: File): Promise<UnitDefinition[]> => {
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

        const list: UnitDefinition[] = jsonData.map((row, idx) => {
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
            getValue('رقم الوحدة', 'كود الوحدة', 'رقم وحدة القياس', 'كود', 'رقم', 'code', 'unit_code')
          ) || String(idx + 1).padStart(2, '0');

          const name = getExactCellString(
            getValue('اسم الوحدة', 'وحدة القياس', 'اسم وحدة القياس', 'الاسم', 'الوحدة', 'name', 'unit_name')
          ) || `وحدة ${idx + 1}`;

          const symbol = getExactCellString(
            getValue('رمز الوحدة', 'رمز', 'اختصار الوحدة', 'symbol', 'unit_symbol')
          );

          const notes = getExactCellString(
            getValue('ملاحظات', 'الملاحظات', 'notes')
          );

          return {
            id: `unit-${rawCode}-${idx}-${Math.random().toString(36).substring(2, 7)}`,
            code: rawCode,
            name,
            symbol: symbol || name,
            notes: notes || undefined
          };
        });

        resolve(list.filter((u) => u.code && u.name));
      } catch (err) {
        console.error('Error parsing units excel file:', err);
        reject(new Error('تعذر قراءة ملف وحدات القياس. تأكد من وجود عمودي (رقم الوحدة) و (اسم الوحدة).'));
      }
    };

    reader.onerror = () => {
      reject(new Error('حدث خطأ أثناء قراءة الملف من الجهاز.'));
    };

    reader.readAsArrayBuffer(file);
  });
};

/**
 * Download Excel Template for Units
 */
export const downloadUnitsTemplate = () => {
  const sampleData = [
    {
      'رقم الوحدة': '01',
      'اسم الوحدة': 'حبة',
      'رمز الوحدة': 'حبة',
      'ملاحظات': 'وحدة فردية أساسية'
    },
    {
      'رقم الوحدة': '02',
      'اسم الوحدة': 'علبة',
      'رمز الوحدة': 'علبة',
      'ملاحظات': 'عبوة متوسطة'
    },
    {
      'رقم الوحدة': '03',
      'اسم الوحدة': 'كرتون',
      'رمز الوحدة': 'كرتون',
      'ملاحظات': 'عبوة كبيرة بالجملة'
    },
    {
      'رقم الوحدة': '04',
      'اسم الوحدة': 'شريط',
      'رمز الوحدة': 'شريط',
      'ملاحظات': 'شريط دوائي'
    },
    {
      'رقم الوحدة': '05',
      'اسم الوحدة': 'أمبول',
      'رمز الوحدة': 'أمبول',
      'ملاحظات': 'أمبولات طبية'
    }
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  worksheet['!cols'] = [
    { wch: 15 }, // رقم الوحدة
    { wch: 25 }, // اسم الوحدة
    { wch: 20 }, // رمز الوحدة
    { wch: 35 }  // ملاحظات
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'وحدات القياس');

  saveWorkbookToFile(workbook, 'نموذج_إستيراد_وحدات_القياس.xlsx');
};
