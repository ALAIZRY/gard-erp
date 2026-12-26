import * as XLSX from 'xlsx';
import { Item, AuditSession } from '../types';
import { formatRawBarcode } from './unitUtils';
import { saveBase64File } from './nativeFilesystem';
import {
  containsLetters,
  isStrictlyNumeric,
  normalizeDigits,
  validateItemBeforeSave
} from './itemValidationUtils';

export interface ExcelRejectedRow {
  rowNumber: number;
  code: string;
  name: string;
  barcode: string;
  reason: string;
}

export interface ExcelParseValidationResult {
  validItems: Item[];
  rejectedRows: ExcelRejectedRow[];
  totalRows: number;
}

/**
 * Universal helper to save XLSX Workbook on mobile WebViews, Capacitor, and Desktop
 */
export const saveWorkbookToFile = async (workbook: XLSX.WorkBook, fileName: string) => {
  try {
    const base64Data = XLSX.write(workbook, { bookType: 'xlsx', type: 'base64' });
    const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    await saveBase64File(fileName, base64Data, mimeType);
  } catch (err) {
    console.warn('Error saving workbook via Base64/Capacitor, falling back to XLSX.writeFile:', err);
    XLSX.writeFile(workbook, fileName);
  }
};

const formatExcelDate = (val: any): string => {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val === 'number' && val > 20000 && val < 60000) {
    try {
      const dateObj = XLSX.SSF.parse_date_code(val);
      if (dateObj) {
        const y = dateObj.y;
        const m = String(dateObj.m).padStart(2, '0');
        const d = String(dateObj.d).padStart(2, '0');
        return `${y}-${m}-${d}`;
      }
    } catch {
      // fallback
    }
  }
  return String(val).trim();
};

export const parseExcelFileWithValidation = (
  file: File,
  existingItems: Item[] = [],
  mode: 'replace' | 'append' = 'append'
): Promise<ExcelParseValidationResult> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });

        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const jsonData = XLSX.utils.sheet_to_json<Record<string, any>>(worksheet, { defval: '' });

        if (!jsonData || jsonData.length === 0) {
          resolve({ validItems: [], rejectedRows: [], totalRows: 0 });
          return;
        }

        const validItems: Item[] = [];
        const rejectedRows: ExcelRejectedRow[] = [];
        const comparisonPool: Item[] = mode === 'append' ? [...existingItems] : [];

        jsonData.forEach((row, index) => {
          const rowNumber = index + 2; // Excel row index including header row
          const normalizedRow: Record<string, any> = {};
          Object.keys(row).forEach((key) => {
            const cleanKey = key.replace(/[\\/]/g, '').trim().toLowerCase();
            normalizedRow[cleanKey] = row[key];
            normalizedRow[key.trim().toLowerCase()] = row[key];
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

          const rawCode = getValue('رقم الصنف', 'كود الصنف', 'الكود', 'رقم', 'code', 'item code', 'item_code');
          const rawCodeStr = rawCode !== undefined && rawCode !== null ? String(rawCode).trim() : '';
          const name = String(getValue('اسم الصنف', 'الاصناف', 'البيان', 'الاسم', 'اسم_الصنف', 'name', 'item name', 'description') || `صنف ${index + 1}`);

          const rawBarcode = getValue(
            'رقم الباركود',
            'الباركود',
            'باركود',
            'barcode',
            'ean',
            'upc',
            'gtin',
            'رمز الباركود',
            'كود الباركود',
            'رمز المنتج',
            'الرمز'
          );
          const barcode = formatRawBarcode(rawBarcode);

          const rawBarcode1 = getValue('بار كود 1', 'باركود 1', 'باركود1', 'باركود بديل', 'الباركود البديل', 'barcode1', 'barcode_1', 'alt_barcode');
          const barcode1 = rawBarcode1 ? formatRawBarcode(rawBarcode1) : undefined;

          const rawBarcode2 = getValue('بار كود 2', 'باركود 2', 'باركود2', 'barcode2', 'barcode_2');
          const barcode2 = rawBarcode2 ? formatRawBarcode(rawBarcode2) : undefined;

          const rawBarcode3 = getValue('بار كود 3', 'باركود 3', 'باركود3', 'barcode3', 'barcode_3');
          const barcode3 = rawBarcode3 ? formatRawBarcode(rawBarcode3) : undefined;

          // Strict check: item code is mandatory and must contain digits only
          if (!rawCodeStr) {
            rejectedRows.push({
              rowNumber,
              code: '',
              name,
              barcode,
              reason: 'رقم الصنف فارغ! يجب إدخال رقم صنف رقمي فريد لكل صف.'
            });
            return;
          }
          if (containsLetters(rawCodeStr)) {
            rejectedRows.push({
              rowNumber,
              code: rawCodeStr,
              name,
              barcode,
              reason: `يمنع استخدام الأحرف في رقم الصنف ("${rawCodeStr}"). يجب أن يتكون من أرقام فقط (0-9).`
            });
            return;
          }
          if (!isStrictlyNumeric(rawCodeStr)) {
            rejectedRows.push({
              rowNumber,
              code: rawCodeStr,
              name,
              barcode,
              reason: `رقم الصنف ("${rawCodeStr}") يحتوي على رموز أو مسافات غير صالحة.`
            });
            return;
          }

          const code = normalizeDigits(rawCodeStr);

          const foreignName = String(getValue('الاسم الأجنبي', 'الاسم الاجني', 'foreign name', 'foreign') || '');
          const englishName = String(getValue('الاسم الانجليزي', 'الاسم الإنجليزي', 'english name', 'english') || '') || foreignName;
          const scientificName = String(getValue('الاسم العلمي', 'اسم علمي', 'scientific name', 'scientific') || '');
          const specs = String(getValue('المواصفات', 'مواصفات', 'specs', 'specifications') || '');
          const description = String(getValue('الوصف', 'شرح الصنف', 'description', 'details') || '');

          const unitRaw = String(
            getValue('الوح\\ة', 'الوح/ة', 'الوحـة', 'الوحدة', 'الوحدات', 'وحدة', 'unit', 'units') || 'حبة'
          );

          const parsedUnits = unitRaw
            .split(/[,/،\-+|]/)
            .map((u) => u.trim())
            .filter(Boolean);
          const primaryUnit = parsedUnits[0] || 'حبة';

          const pack = String(getValue('العبوه', 'العبوة', 'pack', 'packaging') || '1');

          const parseNum = (val: any): number => {
            if (typeof val === 'number') return isNaN(val) ? 0 : val;
            if (!val) return 0;
            const cleaned = String(val).replace(/[^0-9.-]+/g, '');
            const num = parseFloat(cleaned);
            return isNaN(num) ? 0 : num;
          };

          const initialCost = parseNum(
            getValue('التكلفة', 'التكلفة الأولية', 'التكلفة الاولية', 'التكلفة الأولي', 'initial cost', 'cost initial', 'cost')
          );
          const price = parseNum(getValue('السعر', 'سعر التكلفة', 'cost', 'price')) || initialCost;
          // Do not fabricate a 20% markup when selling price is missing or 0 so zero-price audits stay accurate
          const sellingPrice = parseNum(getValue('سعر البيع', 'البيع', 'selling price', 'retail price'));

          const maxSellingPrice = parseNum(
            getValue('اعلى سعر بيع', 'أعلى سعر بيع', 'اعلى سعر', 'أعلى سعر', 'max selling price', 'max_price')
          );
          const minSellingPrice = parseNum(
            getValue('اقل سعر بيع', 'أقل سعر بيع', 'اقل سعر', 'أقل سعر', 'min selling price', 'min_price')
          );

          const qtyNum = parseNum(getValue('الكمية', 'كمية', 'المخزون', 'الرصيد', 'quantity', 'qty', 'stock'));
          const batchNo = String(getValue('التشغيلة', 'رقم التشغيلة', 'تشغيلة', 'batch', 'batch_no', 'lot') || '');
          const rawExp = getValue('تاريخ الانتهاء', 'تاريخ انقضاء', 'تاريخ الصلاحية', 'تاريخ_الانتهاء', 'expiry', 'exp_date');
          const expiryDate = formatExcelDate(rawExp);

          const candidate: Item = {
            id: `item-${Date.now()}-${index}`,
            code,
            name,
            foreignName,
            englishName: englishName || undefined,
            scientificName: scientificName || undefined,
            specs: specs || undefined,
            description: description || undefined,
            unit: primaryUnit,
            units: parsedUnits.length > 0 ? parsedUnits : [primaryUnit],
            barcode,
            barcode1: barcode1 || undefined,
            barcode2: barcode2 || undefined,
            barcode3: barcode3 || undefined,
            pack,
            initialCost: Number(initialCost.toFixed(2)),
            price: Number(price.toFixed(2)),
            sellingPrice: Number(sellingPrice.toFixed(2)),
            currentStock: qtyNum,
            quantity: qtyNum,
            batchNo: batchNo || undefined,
            expiryDate: expiryDate || undefined,
            maxSellingPrice: maxSellingPrice > 0 ? Number(maxSellingPrice.toFixed(2)) : undefined,
            minSellingPrice: minSellingPrice > 0 ? Number(minSellingPrice.toFixed(2)) : undefined,
            lastUpdated: new Date().toISOString()
          };

          const validation = validateItemBeforeSave(
            {
              id: candidate.id,
              code: candidate.code,
              name: candidate.name,
              barcode: candidate.barcode,
              barcodes: [candidate.barcode, candidate.barcode1 || '', candidate.barcode2 || '', candidate.barcode3 || ''].filter(Boolean)
            },
            comparisonPool
          );

          if (!validation.valid) {
            rejectedRows.push({
              rowNumber,
              code: candidate.code,
              name: candidate.name,
              barcode: candidate.barcode,
              reason: validation.error || 'بيانات مكررة أو غير صالحة'
            });
            return;
          }

          validItems.push(candidate);
          comparisonPool.push(candidate);
        });

        resolve({
          validItems,
          rejectedRows,
          totalRows: jsonData.length
        });
      } catch (err) {
        console.error('Error parsing excel:', err);
        reject(new Error('فشل في قراءة ملف الإكسل. يرجى التأكد من أن الملف صيغته صحيحة (.xlsx, .xls, .csv)'));
      }
    };

    reader.onerror = () => reject(new Error('حدث خطأ أثناء قراءة الملف.'));
    reader.readAsArrayBuffer(file);
  });
};

// Map various possible Arabic/English header names to Item keys (backwards-compatible wrapper)
export const parseExcelFile = async (file: File): Promise<Item[]> => {
  const result = await parseExcelFileWithValidation(file, [], 'replace');
  return result.validItems;
};

export const exportItemsToExcel = (items: Item[], fileName = 'قائمة_الأصناف.xlsx') => {
  const exportData = items.map((item) => ({
    'رقم الصنف': item.code,
    'اسم الصنف': item.name,
    'الاسم الأجنبي': item.foreignName || '',
    'الوحدة': item.unit,
    'رقم الباركود': item.barcode,
    'التشغيلة': item.batchNo || '',
    'تاريخ الانتهاء': item.expiryDate || '',
    'الكمية': item.currentStock ?? item.quantity ?? 0,
    'اعلى سعر بيع': item.maxSellingPrice || '',
    'اقل سعر بيع': item.minSellingPrice || '',
    'التكلفة': item.initialCost,
    'سعر البيع': item.sellingPrice
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'الأصناف');
  saveWorkbookToFile(workbook, fileName);
};

export const exportAuditSessionToExcel = (session: AuditSession, fileName?: string) => {
  const name = fileName || `جرد_${session.title}_${session.date}.xlsx`;

  const exportData = session.records.map((rec, index) => ({
    'م': index + 1,
    'رقم الصنف': rec.itemCode,
    'اسم الصنف': rec.itemName,
    'الاسم الأجنبي': rec.foreignName || '-',
    'رقم الباركود': rec.barcode,
    'الوحدة': rec.unit,
    'رقم العمود / الرف': rec.columnNo || '1',
    'تاريخ الانتهاء': rec.expiryDate || 'غير محدد',
    'كمية الجرد': rec.auditedQty,
    'التكلفة الأولية (للوحدة)': rec.initialCost,
    'سعر البيع (للوحدة)': rec.sellingPrice,
    'إجمالي التكلفة': rec.totalCostValue,
    'إجمالي سعر البيع': rec.totalSellingValue,
    'ملاحظات': rec.notes || ''
  }));

  const worksheet = XLSX.utils.json_to_sheet(exportData);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'تفاصيل الجرد');
  saveWorkbookToFile(workbook, name);
};

export const exportAllSessionsToExcel = (sessions: AuditSession[], fileName?: string) => {
  const name = fileName || `تقرير_الجرد_الشامل_جميع_المجرودات_${new Date().toISOString().slice(0, 10)}.xlsx`;

  const allRecords: any[] = [];
  let index = 1;

  sessions.forEach((session) => {
    session.records.forEach((rec) => {
      allRecords.push({
        'م': index++,
        'جلسة الجرد': session.title,
        'تاريخ الجلسة': session.date,
        'القائم بالجرد': session.auditorName,
        'رقم الصنف': rec.itemCode,
        'اسم الصنف': rec.itemName,
        'الاسم الأجنبي': rec.foreignName || '-',
        'رقم الباركود': rec.barcode,
        'الوحدة': rec.unit,
        'رقم العمود / الرف': rec.columnNo || '1',
        'تاريخ الانتهاء': rec.expiryDate || 'غير محدد',
        'كمية الجرد': rec.auditedQty,
        'التكلفة الأولية (للوحدة)': rec.initialCost,
        'سعر البيع (للوحدة)': rec.sellingPrice,
        'إجمالي التكلفة': rec.totalCostValue,
        'إجمالي سعر البيع': rec.totalSellingValue,
        'المستخدم المدخل': rec.createdBy || session.auditorName,
        'ملاحظات': rec.notes || ''
      });
    });
  });

  const worksheet = XLSX.utils.json_to_sheet(allRecords);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'جميع المجرودات');
  saveWorkbookToFile(workbook, name);
};

export const exportZeroPriceAuditedRecordsToExcel = (
  records: Array<{
    sessionTitle: string;
    sessionDate: string;
    auditorName: string;
    record: any;
    isCostZero?: boolean;
    isPriceZero?: boolean;
    isBothZero?: boolean;
  }>,
  fileName: string = `كشف_المجرودات_الصفرية_${new Date().toISOString().split('T')[0]}.xlsx`
) => {
  const data = records.map((item, idx) => {
    const rec = item.record;
    const cost = Number(rec.initialCost) || 0;
    const price = Number(rec.sellingPrice) || 0;
    const costZero = cost === 0;
    const priceZero = price === 0;

    let defectType = 'سليم';
    if (costZero && priceZero) {
      defectType = 'تكلفة وسعر صفر (0)';
    } else if (costZero) {
      defectType = 'تكلفة صفر (0)';
    } else if (priceZero) {
      defectType = 'سعر بيع صفر (0)';
    }

    return {
      'م': idx + 1,
      'رقم الصنف': rec.itemCode,
      'اسم الصنف': rec.itemName,
      'الباركود': rec.barcode ? `'${rec.barcode}` : '',
      'الوحدة': rec.unit || 'حبة',
      'العمود / الرف': rec.columnNo || '1',
      'كمية الجرد': rec.auditedQty,
      'سعر التكلفة': cost,
      'سعر البيع': price,
      'إجمالي قيمة التكلفة': rec.totalCostValue ?? Number((rec.auditedQty * cost).toFixed(2)),
      'إجمالي قيمة البيع': rec.totalSellingValue ?? Number((rec.auditedQty * price).toFixed(2)),
      'نوع الخلل التسعيري': defectType,
      'جلسة الجرد': item.sessionTitle,
      'تاريخ الجلسة': item.sessionDate,
      'القائم بالجرد': rec.createdBy || item.auditorName,
      'تاريخ الانتهاء': rec.expiryDate || 'غير محدد',
      'ملاحظات': rec.notes || ''
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(data);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'المجرودات الصفرية');
  saveWorkbookToFile(workbook, fileName);
};

export const downloadSampleTemplate = (formatType: 'standard' | 'batch_db' = 'batch_db') => {
  if (formatType === 'batch_db') {
    const sampleRows = [
      {
        'رقم الصنف': '1001',
        'اسم الصنف': 'بنادول إكسترا 24 قرص',
        'الوحدة': 'علبة',
        'سعر البيع': 15.50,
        'التكلفة': 11.00,
        'اقل سعر بيع': 14.00,
        'اعلى سعر بيع': 16.50,
        'الكمية': 150,
        'تاريخ الانتهاء': '2027-12-31',
        'التشغيلة': 'BN-99201'
      },
      {
        'رقم الصنف': '1002',
        'اسم الصنف': 'فيتامين سي 1000 ملجم',
        'الوحدة': 'حبة',
        'سعر البيع': 28.00,
        'التكلفة': 20.00,
        'اقل سعر بيع': 25.00,
        'اعلى سعر بيع': 30.00,
        'الكمية': 80,
        'تاريخ الانتهاء': '2026-10-15',
        'التشغيلة': 'LOT-44109'
      }
    ];

    const worksheet = XLSX.utils.json_to_sheet(sampleRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'قاعدة_بيانات_الأصناف');
    saveWorkbookToFile(workbook, 'نموذج_قاعدة_البيانات_التشغيلة_والانتهاء.xlsx');
  } else {
    const sampleRows = [
      {
        'رقم الصنف': '1011',
        'اسم الصنف': 'باراسيتامول 500 ملجم 20 قرص',
        'الاسم الأجنبي': 'Paracetamol 500mg 20 Tablets',
        'الوحدة': 'علبة',
        'رقم الباركود': '6281099887766',
        'العبوه': '1',
        'التكلفة الأولية': 7.50,
        'السعر': 8.50,
        'سعر البيع': 10.00
      }
    ];

    const worksheet = XLSX.utils.json_to_sheet(sampleRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'نموذج الأصناف');
    saveWorkbookToFile(workbook, 'نموذج_إستيراد_الأصناف.xlsx');
  }
};
