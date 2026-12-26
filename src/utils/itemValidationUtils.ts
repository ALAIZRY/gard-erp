import { Item, ItemUnitDetail } from '../types';
import { getItemBarcodes } from './unitUtils';

export interface ItemValidationResult {
  valid: boolean;
  error?: string;
  field?: 'code' | 'barcode' | 'name';
}

/**
 * Convert Arabic-Indic numerals (٠-٩) to standard Western numerals (0-9)
 */
export const normalizeDigits = (str: string): string => {
  if (!str) return '';
  const arabicDigits = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
  let res = str.trim();
  for (let i = 0; i < 10; i++) {
    res = res.replace(new RegExp(arabicDigits[i], 'g'), i.toString());
  }
  return res;
};

/**
 * Check if a string contains any alphabetic letters (Arabic, English/Latin)
 */
export const containsLetters = (str: string): boolean => {
  if (!str) return false;
  // Arabic Unicode range + Latin/English alphabet
  return /[a-zA-Z\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(str);
};

/**
 * Check if an item code is strictly numeric digits only (0-9)
 */
export const isStrictlyNumeric = (str: string): boolean => {
  if (!str) return false;
  const normalized = normalizeDigits(str);
  return /^\d+$/.test(normalized);
};

/**
 * Extract all unique barcodes for a candidate item being added or edited
 */
export const extractAllCandidateBarcodes = (item: {
  barcode?: string;
  barcodes?: string[];
  altBarcodes?: string[];
  unitDetails?: ItemUnitDetail[];
}): string[] => {
  const set = new Set<string>();

  const addCode = (val: any) => {
    if (!val) return;
    const str = normalizeDigits(String(val).trim());
    if (str) set.add(str);
  };

  addCode(item.barcode);

  if (Array.isArray(item.barcodes)) {
    item.barcodes.forEach(addCode);
  }

  if (Array.isArray(item.altBarcodes)) {
    item.altBarcodes.forEach(addCode);
  }

  if (Array.isArray(item.unitDetails)) {
    item.unitDetails.forEach((ud) => {
      if (ud && ud.barcode) addCode(ud.barcode);
    });
  }

  return Array.from(set);
};

/**
 * Validate item code strictly:
 * 1. Must not be empty
 * 2. Must not contain letters (Arabic or Latin)
 * 3. Must be strictly numeric (0-9)
 * 4. Must not duplicate any other item's code in the database
 */
export const validateItemCode = (
  code: string,
  currentItemId: string | undefined,
  existingItems: Item[] = []
): ItemValidationResult => {
  const clean = code ? code.trim() : '';

  if (!clean) {
    return {
      valid: false,
      field: 'code',
      error: 'يرجى إدخال رقم/كود الصنف (حقل إجباري).'
    };
  }

  // 1. Requirement 2: منع استخدام الأحرف في رقم الصنف
  if (containsLetters(clean)) {
    return {
      valid: false,
      field: 'code',
      error: 'يمنع استخدام الأحرف في رقم الصنف! يجب أن يتكون رقم الصنف من أرقام فقط (0-9).'
    };
  }

  // 2. Ensure strictly numeric (no symbols or punctuation)
  const normalized = normalizeDigits(clean);
  if (!/^\d+$/.test(normalized)) {
    return {
      valid: false,
      field: 'code',
      error: 'رقم الصنف غير صالح! يجب أن يتكون رقم الصنف من أرقام فقط دون رموز أو مسافات.'
    };
  }

  // 3. Requirement 1: عدم تكرار رقم الصنف
  const duplicateItem = existingItems.find(
    (it) => it.id !== currentItemId && normalizeDigits(it.code.trim()) === normalized
  );

  if (duplicateItem) {
    return {
      valid: false,
      field: 'code',
      error: `رقم الصنف (${clean}) مسجل بالفعل لصنف آخر بعنوان "${duplicateItem.name}"! يمنع تكرار رقم الصنف نهائياً.`
    };
  }

  return { valid: true };
};

/**
 * Validate item barcodes:
 * 1. Must not duplicate across different items
 * 2. Must not duplicate inside the same item across units
 */
export const validateBarcodes = (
  candidateBarcodes: string[],
  currentItemId: string | undefined,
  existingItems: Item[] = []
): ItemValidationResult => {
  const seenInCandidate = new Set<string>();

  for (const rawBc of candidateBarcodes) {
    const bc = normalizeDigits(rawBc.trim());
    if (!bc) continue;

    // Check internal duplicate
    if (seenInCandidate.has(bc.toLowerCase())) {
      return {
        valid: false,
        field: 'barcode',
        error: `رقم الباركود (${bc}) مكرر أكثر من مرة في بيانات نفس الصنف! يرجى إدخال باركود فريد لكل وحدة.`
      };
    }
    seenInCandidate.add(bc.toLowerCase());

    // Requirement 1: عدم تكرار رقم الباركود بين الأصناف
    for (const otherItem of existingItems) {
      if (otherItem.id === currentItemId) continue;

      const otherBarcodes = getItemBarcodes(otherItem).map((b) => normalizeDigits(b.trim().toLowerCase()));
      if (otherBarcodes.includes(bc.toLowerCase())) {
        return {
          valid: false,
          field: 'barcode',
          error: `رقم الباركود (${bc}) مسجل مسبقاً لصنف آخر بعنوان "${otherItem.name}" [رقم الصنف: ${otherItem.code}]! يمنع تكرار رقم الباركود بين الأصناف.`
        };
      }
    }
  }

  return { valid: true };
};

/**
 * Comprehensive item validation before saving (Add or Edit)
 */
export const validateItemBeforeSave = (
  itemData: {
    id?: string;
    code: string;
    name: string;
    barcode?: string;
    barcodes?: string[];
    altBarcodes?: string[];
    unitDetails?: ItemUnitDetail[];
  },
  existingItems: Item[]
): ItemValidationResult => {
  // 1. Validate Code
  const codeValidation = validateItemCode(itemData.code, itemData.id, existingItems);
  if (!codeValidation.valid) {
    return codeValidation;
  }

  // 2. Validate Name
  if (!itemData.name || !itemData.name.trim()) {
    return {
      valid: false,
      field: 'name',
      error: 'يرجى إدخال اسم الصنف بالعربية.'
    };
  }

  // 3. Validate Barcodes (Requirement 1: منع تكرار رقم الباركود)
  const candidateBarcodes = extractAllCandidateBarcodes(itemData);
  const barcodeValidation = validateBarcodes(candidateBarcodes, itemData.id, existingItems);
  if (!barcodeValidation.valid) {
    return barcodeValidation;
  }

  return { valid: true };
};
