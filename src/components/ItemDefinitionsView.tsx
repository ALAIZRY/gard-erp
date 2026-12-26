import React, { useState, useMemo, useDeferredValue, useRef } from 'react';
import { Item, ItemUnitDetail } from '../types';
import {
  Plus,
  Search,
  Camera,
  Barcode,
  DollarSign,
  Package,
  Layers,
  Edit2,
  Trash2,
  Check,
  X,
  AlertCircle,
  Copy,
  Sparkles,
  CheckCircle2,
  FileSpreadsheet,
  Hash,
  FolderTree,
  FileText,
  Scale,
  ChevronLeft,
  ChevronRight,
  HelpCircle
} from 'lucide-react';
import { CameraBarcodeScanner } from './CameraBarcodeScanner';
import { CategoryImportModal } from './CategoryImportModal';
import { UnitImportModal } from './UnitImportModal';
import { ScreenInstructionsModal } from './ScreenInstructionsModal';
import { validateItemBeforeSave, normalizeDigits } from '../utils/itemValidationUtils';
import { exportItemsToExcel } from '../utils/excelUtils';
import { hasUserPermission } from '../utils/userUtils';
import { useBackButtonClose } from '../hooks/useBackButtonClose';
import { getItemBarcodes, getItemForeignNames, getItemUnits, getItemUnitDetails } from '../utils/unitUtils';
import {
  loadMainCategories,
  loadSubCategories,
  getSubCategoriesByParent,
  extractCategoryCode,
  generateHierarchicalItemCode,
  MainCategoryDefinition,
  SubCategoryDefinition
} from '../utils/categoryUtils';
import {
  loadUnitDefinitions,
  UnitDefinition
} from '../utils/unitDefinitionUtils';

const DEFAULT_MAIN_CATEGORIES: Record<string, string[]> = {
  'أدوية ومعالجة': [
    'مضادات حيوية',
    'مسكنات ومضادات التهاب',
    'أدوية القلب والضغط',
    'أدوية الجهاز الهضمي والقولون',
    'أدوية التنفس والحساسية',
    'أدوية السكر والغدد',
    'جلدية ومطهرات محلية',
    'قطرات عين وأذن'
  ],
  'مستلزمات طبية وتجهيزات': [
    'ضمادات وشاش مطهر',
    'سرنجات وإبر',
    'قفازات وكمامات طبية',
    'معقمات ومطهرات جلدية',
    'أجهزة قياس الضغط والسكر',
    'مستلزمات جروح وعناية خاصة'
  ],
  'تجميل وعناية شخصية': [
    'عناية بالبشرة والوجه',
    'عناية بالشعر والشامبو',
    'واقيات شمس ومرطبات',
    'عناية بالجسم واستحمام',
    'عناية بالفم والأسنان'
  ],
  'حليب وأغذية أطفال': [
    'حليب أطفال حديثي الولادة (1)',
    'حليب أطفال متابعة (2)',
    'حليب نمو أطفال (3)',
    'حليب حالات خاصة وحساسية',
    'أغذية وسيريلاك أطفال',
    'رضاعيات ومستلزمات أطفال'
  ],
  'فيتامينات ومكملات غذائية': [
    'فيتامينات متعددة (Multivitamins)',
    'فيتامين د وكالسيوم',
    'حديد ومعادن تقوية',
    'أوميغا 3 وزيت كبد الحوت',
    'مكملات رياضية وطاقة'
  ]
};

interface ItemDefinitionsViewProps {
  items: Item[];
  onAddItem: (newItem: Item) => void;
  onUpdateItem: (updatedItem: Item) => void;
  onDeleteItem?: (itemId: string) => void;
  currentUser?: { username: string; role?: string; permissions?: string[] } | null;
}

export const ItemDefinitionsView: React.FC<ItemDefinitionsViewProps> = ({
  items,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  currentUser
}) => {
  // Search & Filters State
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedMainCategoryFilter, setSelectedMainCategoryFilter] = useState<string>('all');
  const [barcodeFilterMode, setBarcodeFilterMode] = useState<'all' | 'with_barcode' | 'without_barcode'>('all');

  // Modals & Scanner state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<Item | null>(null);
  const [isFormScannerOpen, setIsFormScannerOpen] = useState(false);
  const [isFilterScannerOpen, setIsFilterScannerOpen] = useState(false);
  const [isCategoryImportModalOpen, setIsCategoryImportModalOpen] = useState(false);
  const [isUnitImportModalOpen, setIsUnitImportModalOpen] = useState(false);
  const [isInstructionsOpen, setIsInstructionsOpen] = useState(false);
  const [activeBarcodeTargetField, setActiveBarcodeTargetField] = useState<'main' | 'sub' | number>('main');

  // Delete confirmation modal state
  const [itemToDelete, setItemToDelete] = useState<Item | null>(null);

  // Success Toast & Copy state
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Toast notification helper
  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  // Step 7: Units Layout Mode (side_by_side grid vs unified table - default is unified table)
  const [unitsViewLayout, setUnitsViewLayout] = useState<'side_by_side' | 'table'>('table');

  // Step 8: Multi-Barcode Hub States (Support for 10+ Barcodes, Bulk Paste & Search Filter)
  const [barcodeSearchTerm, setBarcodeSearchTerm] = useState('');
  const [isBulkBarcodeOpen, setIsBulkBarcodeOpen] = useState(false);
  const [bulkBarcodesInput, setBulkBarcodesInput] = useState('');
  const subBarcodeInputRef = useRef<HTMLInputElement>(null);

  // 8-Step Form inputs state (Exact user specification)
  // Step 1: المجموعة الرئيسية
  const [formMainCategory, setFormMainCategory] = useState('');
  // Step 2: المجموعة الفرعية
  const [formSubCategory, setFormSubCategory] = useState('');
  // Searchable Category Selectors in Form
  const [mainCatSearchTerm, setMainCatSearchTerm] = useState('');
  const [isMainCatDropdownOpen, setIsMainCatDropdownOpen] = useState(false);
  const [subCatSearchTerm, setSubCatSearchTerm] = useState('');
  const [isSubCatDropdownOpen, setIsSubCatDropdownOpen] = useState(false);
  // Step 3: رقم الصنف
  const [formCode, setFormCode] = useState('');
  // Step 4: اسم الصنف
  const [formName, setFormName] = useState('');
  // Step 5: الاسم الأجنبي
  const [formForeignName, setFormForeignName] = useState('');
  // Step 6: مواصفات الصنف
  const [formSpecs, setFormSpecs] = useState('');
  // Step 7: وحدات القياس والأسعار والعبوة (Multi-Unit Support)
  const [formUnit, setFormUnit] = useState('حبة');
  const [primaryUnitSearchTerm, setPrimaryUnitSearchTerm] = useState('حبة');
  const [isPrimaryUnitDropdownOpen, setIsPrimaryUnitDropdownOpen] = useState(false);
  const [formSellingPrice, setFormSellingPrice] = useState<number | ''>(0);
  const [formInitialCost, setFormInitialCost] = useState<number | ''>(0);
  const [formPack, setFormPack] = useState('');

  // Additional units attached to the item (e.g. قرص -> شريط -> باكت -> علبة)
  const [formUnitDetails, setFormUnitDetails] = useState<ItemUnitDetail[]>([]);

  // Form state for adding an additional secondary unit
  const [isAddingSecondaryUnit, setIsAddingSecondaryUnit] = useState(false);
  const [secondaryUnitName, setSecondaryUnitName] = useState('');
  const [secondaryUnitSearchTerm, setSecondaryUnitSearchTerm] = useState('');
  const [isSecondaryUnitDropdownOpen, setIsSecondaryUnitDropdownOpen] = useState(false);
  const [secondaryUnitSellingPrice, setSecondaryUnitSellingPrice] = useState<number | ''>('');
  const [secondaryUnitInitialCost, setSecondaryUnitInitialCost] = useState<number | ''>('');
  const [secondaryUnitPack, setSecondaryUnitPack] = useState('');
  const [secondaryUnitBarcode, setSecondaryUnitBarcode] = useState('');

  // Handler to add a secondary unit to the item
  const handleAddSecondaryUnit = () => {
    const cleanName = secondaryUnitName.trim();
    if (!cleanName) {
      setFormError('يرجى اختيار اسم وحدة القياس الإضافية');
      return;
    }

    if (cleanName === formUnit.trim()) {
      setFormError(`وحدة القياس (${cleanName}) هي الوحدة الرئيسية الأساسية للصنف بالفعل`);
      return;
    }

    if (formUnitDetails.some((ud) => ud.unit.trim() === cleanName)) {
      setFormError(`وحدة القياس (${cleanName}) مضافة بالفعل لهذا الصنف`);
      return;
    }

    const numSelling = typeof secondaryUnitSellingPrice === 'number'
      ? secondaryUnitSellingPrice
      : parseFloat(String(secondaryUnitSellingPrice)) || 0;

    let numCost = typeof secondaryUnitInitialCost === 'number'
      ? secondaryUnitInitialCost
      : parseFloat(String(secondaryUnitInitialCost)) || 0;

    const secPackStr = secondaryUnitPack.trim() || '1';
    const secPackNum = parseFloat(secPackStr) || 1;

    // If cost was left empty but primary unit cost is present, auto-calculate cost for new unit!
    if (numCost === 0 && typeof formInitialCost === 'number' && formInitialCost > 0) {
      const primaryPackNum = parseFloat(formPack) || 1;
      const baseCost = formInitialCost / primaryPackNum;
      numCost = Math.round(baseCost * secPackNum * 100) / 100;
    }

    const newDetail: ItemUnitDetail = {
      unit: cleanName,
      sellingPrice: numSelling,
      initialCost: numCost,
      pack: secPackStr,
      barcode: secondaryUnitBarcode.trim() || undefined
    };

    setFormUnitDetails((prev) => [...prev, newDetail]);

    // Recalculate costs proportionally across all units if a non-zero cost was entered
    if (numCost > 0 && secPackNum > 0) {
      recalculateAllUnitCosts(numCost, secPackNum, 'secondary_input');
    }

    setSecondaryUnitName('');
    setSecondaryUnitSellingPrice('');
    setSecondaryUnitInitialCost('');
    setSecondaryUnitPack('');
    setSecondaryUnitBarcode('');
    setIsAddingSecondaryUnit(false);
    setFormError(null);
  };

  // Helper to recalculate unit costs proportionally across all units
  const recalculateAllUnitCosts = (
    enteredCost: number,
    enteredPack: number,
    source: 'primary' | 'secondary_input' | number
  ) => {
    if (enteredCost <= 0 || enteredPack <= 0) return;
    const baseCostPerUnit = enteredCost / enteredPack;

    // 1. Update Primary Unit cost
    if (source !== 'primary') {
      const primaryPackNum = parseFloat(formPack) || 1;
      const calcPrimaryCost = Math.round(baseCostPerUnit * primaryPackNum * 100) / 100;
      setFormInitialCost(calcPrimaryCost);
    }

    // 2. Update Secondary Input form cost if active
    if (source !== 'secondary_input' && secondaryUnitPack) {
      const secPackNum = parseFloat(secondaryUnitPack) || 1;
      const calcSecCost = Math.round(baseCostPerUnit * secPackNum * 100) / 100;
      setSecondaryUnitInitialCost(calcSecCost);
    }

    // 3. Update Existing Secondary Unit Details in list
    setFormUnitDetails((prevDetails) =>
      prevDetails.map((ud, idx) => {
        if (typeof source === 'number' && idx === source) {
          return ud; // keep target detail unchanged
        }
        const udPackNum = parseFloat(ud.pack) || 1;
        const calcUdCost = Math.round(baseCostPerUnit * udPackNum * 100) / 100;
        return { ...ud, initialCost: calcUdCost };
      })
    );
  };

  const handlePrimaryCostChange = (newCostVal: number | '') => {
    setFormInitialCost(newCostVal);
    if (newCostVal !== '' && !isNaN(Number(newCostVal))) {
      const numCost = Number(newCostVal);
      const primaryPackNum = parseFloat(formPack) || 1;
      recalculateAllUnitCosts(numCost, primaryPackNum, 'primary');
    }
  };

  const handlePrimaryPackChange = (newPackStr: string) => {
    setFormPack(newPackStr);
    if (formInitialCost !== '' && !isNaN(Number(formInitialCost))) {
      const numCost = Number(formInitialCost);
      const primaryPackNum = parseFloat(newPackStr) || 1;
      recalculateAllUnitCosts(numCost, primaryPackNum, 'primary');
    }
  };

  const handleSecondaryInputCostChange = (newCostVal: number | '', newPackStr?: string) => {
    setSecondaryUnitInitialCost(newCostVal);
    const packStr = newPackStr !== undefined ? newPackStr : secondaryUnitPack;
    if (newCostVal !== '' && !isNaN(Number(newCostVal))) {
      const numCost = Number(newCostVal);
      const secPackNum = parseFloat(packStr) || 1;
      recalculateAllUnitCosts(numCost, secPackNum, 'secondary_input');
    }
  };

  const handleSecondaryInputPackChange = (newPackStr: string) => {
    setSecondaryUnitPack(newPackStr);
    if (secondaryUnitInitialCost !== '' && !isNaN(Number(secondaryUnitInitialCost))) {
      const numCost = Number(secondaryUnitInitialCost);
      const secPackNum = parseFloat(newPackStr) || 1;
      recalculateAllUnitCosts(numCost, secPackNum, 'secondary_input');
    }
  };

  const handleUpdateSecondaryUnitDetail = (index: number, updatedFields: Partial<ItemUnitDetail>) => {
    setFormUnitDetails((prev) => {
      const next = [...prev];
      const targetItem = { ...next[index], ...updatedFields };
      next[index] = targetItem;

      if ('initialCost' in updatedFields || 'pack' in updatedFields) {
        const secCost = targetItem.initialCost || 0;
        const secPackNum = parseFloat(targetItem.pack) || 1;
        if (secCost > 0 && secPackNum > 0) {
          const baseCostPerUnit = secCost / secPackNum;

          // Update primary cost
          const primaryPackNum = parseFloat(formPack) || 1;
          const calcPrimaryCost = Math.round(baseCostPerUnit * primaryPackNum * 100) / 100;
          setFormInitialCost(calcPrimaryCost);

          // Update other secondary unit details in list
          return next.map((ud, i) => {
            if (i === index) return targetItem;
            const udPackNum = parseFloat(ud.pack) || 1;
            const calcUdCost = Math.round(baseCostPerUnit * udPackNum * 100) / 100;
            return { ...ud, initialCost: calcUdCost };
          });
        }
      }

      return next;
    });
  };

  const handleRemoveSecondaryUnit = (index: number) => {
    setFormUnitDetails((prev) => prev.filter((_, i) => i !== index));
  };

  // Add multiple new unit rows continuously to table/grid (completely empty initially)
  const handleAddEmptySecondaryUnitRow = () => {
    setFormUnitDetails((prev) => [
      ...prev,
      {
        unit: '',
        pack: '',
        initialCost: '',
        sellingPrice: ''
      }
    ]);
  };
  // Step 8: الباركودات
  const [formBarcode, setFormBarcode] = useState('');
  const [formSubBarcodes, setFormSubBarcodes] = useState<string[]>([]);
  const [newSubBarcodeInput, setNewSubBarcodeInput] = useState('');

  const [formError, setFormError] = useState<string | null>(null);

  // Hardware Back Button integration
  useBackButtonClose(isAddModalOpen, () => setIsAddModalOpen(false));
  useBackButtonClose(Boolean(editingItem), () => setEditingItem(null));
  useBackButtonClose(isFormScannerOpen, () => setIsFormScannerOpen(false));
  useBackButtonClose(isFilterScannerOpen, () => setIsFilterScannerOpen(false));
  useBackButtonClose(isCategoryImportModalOpen, () => setIsCategoryImportModalOpen(false));
  useBackButtonClose(isUnitImportModalOpen, () => setIsUnitImportModalOpen(false));
  useBackButtonClose(Boolean(itemToDelete), () => setItemToDelete(null));

  // Master Categories State
  const [mainCatsList, setMainCatsList] = useState<MainCategoryDefinition[]>(() => loadMainCategories());
  const [subCatsList, setSubCatsList] = useState<SubCategoryDefinition[]>(() => loadSubCategories());
  const [unitsList, setUnitsList] = useState<UnitDefinition[]>(() => loadUnitDefinitions());

  const refreshCategories = () => {
    setMainCatsList(loadMainCategories());
    setSubCatsList(loadSubCategories());
    setUnitsList(loadUnitDefinitions());
  };

  // Extract unique main categories for filtering
  const mainCategoriesFilterList = useMemo(() => {
    const set = new Set<string>();
    mainCatsList.forEach((m) => set.add(m.name));
    items.forEach((it) => {
      if (it.mainCategory && it.mainCategory.trim()) set.add(it.mainCategory.trim());
    });
    return Array.from(set).sort();
  }, [mainCatsList, items]);

  // High-performance search & filter calculation
  const filteredItems = useMemo(() => {
    const q = deferredSearchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedMainCategoryFilter !== 'all') {
        const itemCat = (item.mainCategory || item.category || '').trim();
        if (itemCat !== selectedMainCategoryFilter) return false;
      }

      const barcodes = getItemBarcodes(item);
      if (barcodeFilterMode === 'with_barcode' && barcodes.length === 0) return false;
      if (barcodeFilterMode === 'without_barcode' && barcodes.length > 0) return false;

      if (!q) return true;

      const codeMatch = (item.code || '').toLowerCase().includes(q);
      const nameMatch = (item.name || '').toLowerCase().includes(q);
      const foreignMatch = getItemForeignNames(item).some((fn) => fn.toLowerCase().includes(q));
      const mainCatMatch = (item.mainCategory || '').toLowerCase().includes(q);
      const subCatMatch = (item.subCategory || '').toLowerCase().includes(q);
      const catMatch = (item.category || '').toLowerCase().includes(q);
      const specsMatch = (item.specs || '').toLowerCase().includes(q);
      const barcodeMatch = barcodes.some((b) => b.toLowerCase().includes(q));

      return (
        codeMatch ||
        nameMatch ||
        foreignMatch ||
        mainCatMatch ||
        subCatMatch ||
        catMatch ||
        specsMatch ||
        barcodeMatch
      );
    });
  }, [items, deferredSearchQuery, selectedMainCategoryFilter, barcodeFilterMode]);

  // Fast Virtual Pagination State (eliminates UI lag and DOM bloat)
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(25);

  React.useEffect(() => {
    setCurrentPage(1);
  }, [deferredSearchQuery, selectedMainCategoryFilter, barcodeFilterMode]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredItems.slice(start, start + pageSize);
  }, [filteredItems, currentPage, pageSize]);

  // Overall Statistics
  const stats = useMemo(() => {
    const totalCount = items.length;
    let totalCostVal = 0;
    let totalSellingVal = 0;
    let itemsWithBarcode = 0;

    items.forEach((it) => {
      const cost = Number(it.initialCost) || 0;
      const sell = Number(it.sellingPrice) || 0;
      totalCostVal += cost;
      totalSellingVal += sell;
      if (getItemBarcodes(it).length > 0) itemsWithBarcode++;
    });

    const avgMargin = totalCostVal > 0 ? ((totalSellingVal - totalCostVal) / totalCostVal) * 100 : 0;

    return {
      totalCount,
      mainCategoriesCount: mainCategoriesFilterList.length,
      itemsWithBarcode,
      avgMargin: avgMargin.toFixed(1)
    };
  }, [items, mainCategoriesFilterList]);

  // Generate unique code suggestion
  const generateNewCode = () => {
    const maxNum = items.reduce((acc, it) => {
      const parsed = parseInt(it.code, 10);
      return !isNaN(parsed) && parsed > acc ? parsed : acc;
    }, 1000);
    return String(maxNum + 1);
  };

  // Open Add Item Modal (Resets form with completely empty fields)
  const handleOpenAddModal = () => {
    setFormMainCategory('');
    setFormSubCategory('');
    setMainCatSearchTerm('');
    setIsMainCatDropdownOpen(false);
    setSubCatSearchTerm('');
    setIsSubCatDropdownOpen(false);
    setFormCode('');
    setFormName('');
    setFormForeignName('');
    setFormSpecs('');
    setFormUnit('');
    setPrimaryUnitSearchTerm('');
    setIsPrimaryUnitDropdownOpen(false);
    setFormSellingPrice('');
    setFormInitialCost('');
    setFormPack('');
    setFormUnitDetails([]);
    setIsAddingSecondaryUnit(false);
    setSecondaryUnitName('');
    setSecondaryUnitSearchTerm('');
    setIsSecondaryUnitDropdownOpen(false);
    setSecondaryUnitSellingPrice('');
    setSecondaryUnitInitialCost('');
    setSecondaryUnitPack('');
    setSecondaryUnitBarcode('');
    setFormBarcode('');
    setFormSubBarcodes([]);
    setNewSubBarcodeInput('');
    setFormError(null);
    setIsAddModalOpen(true);
  };

  // Open Edit Item Modal
  const handleOpenEditModal = (item: Item) => {
    setEditingItem(item);
    const mainCatVal = item.mainCategory || item.category || '';
    const subCatVal = item.subCategory || '';
    setFormMainCategory(mainCatVal);
    setMainCatSearchTerm(mainCatVal);
    setIsMainCatDropdownOpen(false);
    setFormSubCategory(subCatVal);
    setSubCatSearchTerm(subCatVal);
    setIsSubCatDropdownOpen(false);
    setFormCode(item.code || '');
    setFormName(item.name || '');
    setFormForeignName(item.foreignName || (item as any).englishName || '');
    setFormSpecs(item.specs || item.scientificName || '');
    
    const primaryUnitName = item.unit || 'حبة';
    setFormUnit(primaryUnitName);
    setPrimaryUnitSearchTerm(primaryUnitName);
    setIsPrimaryUnitDropdownOpen(false);
    setSecondaryUnitSearchTerm('');
    setIsSecondaryUnitDropdownOpen(false);
    setFormSellingPrice(item.sellingPrice || '');
    setFormInitialCost(item.initialCost || '');
    setFormPack(item.pack || '');

    // Load secondary unit details
    if (item.unitDetails && Array.isArray(item.unitDetails) && item.unitDetails.length > 0) {
      const secondary = item.unitDetails.filter((ud) => ud.unit !== primaryUnitName);
      setFormUnitDetails(secondary);
    } else if (item.units && Array.isArray(item.units) && item.units.length > 1) {
      const secondaryUnits = item.units.filter((u) => u !== primaryUnitName);
      const constructed = secondaryUnits.map((u) => ({
        unit: u,
        sellingPrice: item.sellingPrice || 0,
        initialCost: item.initialCost || 0,
        pack: item.pack || '1'
      }));
      setFormUnitDetails(constructed);
    } else {
      setFormUnitDetails([]);
    }

    setIsAddingSecondaryUnit(false);
    setSecondaryUnitName('');
    setSecondaryUnitSellingPrice('');
    setSecondaryUnitInitialCost('');
    setSecondaryUnitPack('');
    setSecondaryUnitBarcode('');

    setFormBarcode(item.barcode || '');
    setFormSubBarcodes(Array.isArray((item as any).altBarcodes) ? (item as any).altBarcodes : []);
    setNewSubBarcodeInput('');
    setFormError(null);
  };

  // Add batch or continuous barcodes (supports scanning 10+ barcodes sequentially into list)
  const handleAddSubBarcodesBatch = (input: string) => {
    if (!input || !input.trim()) return;
    const tokens = input.split(/[,;\s/\n|]+/).map((t) => t.trim()).filter(Boolean);
    if (tokens.length === 0) return;

    let remainingTokens = [...tokens];
    let currentMainBarcode = formBarcode;

    // If main barcode is empty, set the very first scanned barcode as primary
    if (!currentMainBarcode && remainingTokens.length > 0) {
      currentMainBarcode = remainingTokens.shift()!;
      setFormBarcode(currentMainBarcode);
    }

    if (remainingTokens.length > 0) {
      setFormSubBarcodes((prev) => {
        const set = new Set(prev);
        let addedCount = 0;
        remainingTokens.forEach((t) => {
          if (t !== currentMainBarcode && !set.has(t)) {
            set.add(t);
            addedCount++;
          }
        });
        if (addedCount > 0) {
          showToast(`✓ تم إدراج ${addedCount} باركود جديد بقائمة الصنف بنجاح`);
        } else if (!currentMainBarcode) {
          setFormError('جميع الباركودات المدخلة مضافة بالفعل لهذا الصنف');
        }
        return Array.from(set);
      });
    } else if (currentMainBarcode) {
      showToast(`✓ تم تعيين الباركود الرئيسي (${currentMainBarcode}) وتهيئته في القائمة`);
    }

    setNewSubBarcodeInput('');
    setFormError(null);

    // Auto-refocus the scanner input box for continuous scanning
    setTimeout(() => {
      subBarcodeInputRef.current?.focus();
    }, 50);
  };

  // Add single or scanner barcode
  const handleAddSubBarcode = () => {
    handleAddSubBarcodesBatch(newSubBarcodeInput);
  };

  const handleRemoveSubBarcode = (index: number) => {
    setFormSubBarcodes((prev) => prev.filter((_, i) => i !== index));
    setTimeout(() => {
      subBarcodeInputRef.current?.focus();
    }, 50);
  };

  // Elevate a sub-barcode to become the Primary Barcode
  const handleMakeMainBarcode = (subIndex: number) => {
    const target = formSubBarcodes[subIndex];
    if (!target) return;
    const oldMain = formBarcode;
    setFormBarcode(target);
    setFormSubBarcodes((prev) => {
      const next = prev.filter((_, i) => i !== subIndex);
      if (oldMain && oldMain !== target && !next.includes(oldMain)) {
        next.unshift(oldMain);
      }
      return next;
    });
    showToast(`✓ تم تحويل الباركود (${target}) ليصبح الباركود الرئيسي للصنف`);
  };

  // Form Save Handler (Add / Edit)
  const handleSaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanCode = normalizeDigits(formCode.trim());
    const cleanName = formName.trim();

    // Comprehensive validation (Requirement 1: منع تكرار الرقم والباركود، Requirement 2: منع استخدام الحروف في رقم الصنف)
    const validation = validateItemBeforeSave(
      {
        id: editingItem ? editingItem.id : undefined,
        code: cleanCode,
        name: cleanName,
        barcode: formBarcode,
        barcodes: formSubBarcodes,
        altBarcodes: formSubBarcodes,
        unitDetails: formUnitDetails
      },
      items
    );

    if (!validation.valid) {
      setFormError(validation.error || 'خطأ في التحقق من صحة بيانات الصنف');
      return;
    }

    const numSelling = typeof formSellingPrice === 'number' ? formSellingPrice : parseFloat(String(formSellingPrice)) || 0;
    const numCost = typeof formInitialCost === 'number' ? formInitialCost : parseFloat(String(formInitialCost)) || 0;

    const primaryUnitName = formUnit.trim() || 'حبة';
    const primaryDetail: ItemUnitDetail = {
      unit: primaryUnitName,
      sellingPrice: numSelling,
      initialCost: numCost,
      pack: formPack.trim() || '1',
      barcode: formBarcode.trim() || undefined
    };

    const allDetailsMap = new Map<string, ItemUnitDetail>();
    allDetailsMap.set(primaryUnitName, primaryDetail);

    formUnitDetails.forEach((ud) => {
      if (ud.unit && ud.unit.trim()) {
        const uKey = ud.unit.trim();
        allDetailsMap.set(uKey, {
          ...ud,
          unit: uKey,
          sellingPrice: Number(ud.sellingPrice) || 0,
          initialCost: Number(ud.initialCost) || 0
        });
      }
    });

    const finalUnitDetails = Array.from(allDetailsMap.values());
    const finalUnitsArray = finalUnitDetails.map((ud) => ud.unit);

    const itemData: Item = {
      id: editingItem ? editingItem.id : `item-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      code: cleanCode,
      name: cleanName,
      foreignName: formForeignName.trim() || undefined,
      mainCategory: formMainCategory.trim(),
      subCategory: formSubCategory.trim(),
      category: `${formMainCategory.trim()} - ${formSubCategory.trim()}`,
      specs: formSpecs.trim() || undefined,
      scientificName: formSpecs.trim() || undefined,
      unit: primaryUnitName,
      units: finalUnitsArray,
      unitDetails: finalUnitDetails,
      sellingPrice: numSelling,
      initialCost: numCost,
      price: numSelling,
      pack: formPack.trim() || '1',
      barcode: formBarcode.trim() || undefined,
      altBarcodes: formSubBarcodes.length > 0 ? formSubBarcodes : undefined
    } as any;

    if (editingItem) {
      onUpdateItem(itemData);
      showToast(`✓ تم تحديث صنف (${cleanName}) بنجاح`);
      setEditingItem(null);
    } else {
      onAddItem(itemData);
      showToast(`✓ تم إضافة الصنف الجديد (${cleanName}) بنجاح إلى قاعدة البيانات`);
      setIsAddModalOpen(false);
    }
  };

  // Confirm delete item
  const handleConfirmDelete = () => {
    if (!itemToDelete) return;
    if (onDeleteItem) {
      onDeleteItem(itemToDelete.id);
      showToast(`✓ تم حذف الصنف (${itemToDelete.name}) بنجاح`);
    } else {
      alert('عذراً، خاصية الحذف غير مفعلة في صلاحياتك الحالية.');
    }
    setItemToDelete(null);
  };

  // Copy code helper
  const handleCopyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  const canEdit = !currentUser || hasUserPermission(currentUser, 'edit_items');
  const canDelete = !currentUser || hasUserPermission(currentUser, 'delete_items');

  return (
    <div className="space-y-4 text-slate-800 dir-rtl pb-10">
      
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-4 right-4 left-4 sm:left-auto z-50 bg-slate-900 text-white px-5 py-3 rounded-2xl shadow-2xl border border-emerald-500/40 flex items-center gap-3 animate-in fade-in slide-in-from-top duration-200">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="text-xs sm:text-sm font-bold">{toastMessage}</span>
        </div>
      )}

      {/* Screen Header Bar */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white p-4 sm:p-5 rounded-3xl border border-slate-700/80 shadow-lg space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-700/60 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-black border border-emerald-500/30 shrink-0 shadow-xs">
              <Package className="w-6 h-6 text-emerald-400" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-black tracking-tight text-white flex items-center gap-2">
                بيانات وتعريف الأصناف (Items Master Data)
                <span className="text-[10px] font-mono bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 px-2 py-0.5 rounded-full font-bold">
                  8 الخطوات المعتمدة
                </span>
              </h1>
              <p className="text-xs text-slate-300 mt-0.5">
                تعريف واضافة أصناف جديدة وفق التسلسل المعتمد (المجموعة الرئيسية، الفرعية، الرقم، الاسم، المواصفات، الوحدات، والباركودات)
              </p>
            </div>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {canEdit && (
              <button
                onClick={handleOpenAddModal}
                className="flex items-center gap-2 px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg transition active:scale-95 cursor-pointer"
              >
                <Plus className="w-4 h-4 text-slate-950 stroke-[3]" />
                <span>+ تعريف صنف جديد</span>
              </button>
            )}

            <button
              onClick={() => setIsFilterScannerOpen(true)}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 shadow-sm transition cursor-pointer"
            >
              <Camera className="w-4 h-4 text-emerald-400" />
              <span className="hidden sm:inline">مسح بالكاميرا</span>
            </button>

            <button
              onClick={() => exportItemsToExcel(filteredItems)}
              className="flex items-center gap-2 px-3.5 py-2.5 bg-emerald-950/80 hover:bg-emerald-900/80 text-emerald-300 font-bold text-xs rounded-xl border border-emerald-500/30 shadow-sm transition cursor-pointer"
              title="تصدير كشف الأصناف المعروضة إلى ملف Excel"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
              <span className="hidden sm:inline">تصدير Excel</span>
            </button>

            <button
              type="button"
              onClick={() => setIsInstructionsOpen(true)}
              className="w-8 h-8 flex items-center justify-center bg-indigo-950/80 hover:bg-indigo-900/80 text-indigo-300 rounded-xl border border-indigo-500/30 shadow-sm transition cursor-pointer active:scale-95 shrink-0"
              title="تعليمات شاشة تعريف الأصناف"
              aria-label="تعليمات شاشة تعريف الأصناف"
            >
              <HelpCircle className="w-4 h-4 text-indigo-300" />
            </button>
          </div>
        </div>

        {/* Quick Summary Metrics Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1 text-xs">
          <div className="bg-slate-800/80 p-3 rounded-2xl border border-slate-700/80">
            <span className="text-[10px] text-slate-400 block font-bold">إجمالي الأصناف المعرفة</span>
            <span className="text-base font-black text-emerald-400 font-mono mt-0.5 block">{stats.totalCount} صنف</span>
          </div>

          <div className="bg-slate-800/80 p-3 rounded-2xl border border-slate-700/80">
            <span className="text-[10px] text-slate-400 block font-bold">المجموعات الرئيسية</span>
            <span className="text-base font-black text-sky-400 font-mono mt-0.5 block">{stats.mainCategoriesCount} مجموعة</span>
          </div>

          <div className="bg-slate-800/80 p-3 rounded-2xl border border-slate-700/80">
            <span className="text-[10px] text-slate-400 block font-bold">أصناف بباركودات مسجلة</span>
            <span className="text-base font-black text-amber-400 font-mono mt-0.5 block">{stats.itemsWithBarcode} صنف</span>
          </div>

          <div className="bg-slate-800/80 p-3 rounded-2xl border border-slate-700/80">
            <span className="text-[10px] text-slate-400 block font-bold">متوسط نسبة الربحية</span>
            <span className="text-base font-black text-emerald-300 font-mono mt-0.5 block">{stats.avgMargin}%</span>
          </div>
        </div>
      </div>

      {/* Toolbar: Search & Main Category Filter */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 sm:p-4 shadow-sm space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5 items-center justify-between">
          
          {/* Fast Search Input */}
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث برقم الصنف، الاسم، الاسم الأجنبي، المجموعة، المواصفات أو الباركود..."
              className="w-full pr-10 pl-9 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:bg-white focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/10 focus:outline-none transition-all placeholder:text-slate-400"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Main Category Filter */}
          <div className="flex items-center gap-2 w-full md:w-auto overflow-x-auto pb-1 md:pb-0">
            <select
              value={selectedMainCategoryFilter}
              onChange={(e) => setSelectedMainCategoryFilter(e.target.value)}
              className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-700 focus:bg-white focus:border-emerald-500 focus:outline-none cursor-pointer shrink-0"
            >
              <option value="all">جميع المجموعات الرئيسية ({mainCategoriesFilterList.length})</option>
              {mainCategoriesFilterList.map((mcat) => (
                <option key={mcat} value={mcat}>
                  {mcat}
                </option>
              ))}
            </select>

            {/* Barcode Presence Filter Buttons */}
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl shrink-0">
              <button
                onClick={() => setBarcodeFilterMode('all')}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                  barcodeFilterMode === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                الكل
              </button>
              <button
                onClick={() => setBarcodeFilterMode('with_barcode')}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                  barcodeFilterMode === 'with_barcode'
                    ? 'bg-white text-emerald-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                بباركود
              </button>
              <button
                onClick={() => setBarcodeFilterMode('without_barcode')}
                className={`px-2.5 py-1 text-xs font-bold rounded-lg transition ${
                  barcodeFilterMode === 'without_barcode'
                    ? 'bg-white text-amber-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                بدون باركود
              </button>
            </div>
          </div>

        </div>

        {/* Search Results Metadata Bar */}
        <div className="flex items-center justify-between text-xs text-slate-500 pt-1 border-t border-slate-100">
          <div className="flex items-center gap-2">
            <span>عرض {filteredItems.length} صنف من أصل {items.length}</span>
            {searchQuery && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-bold">بحث: "{searchQuery}"</span>
              </>
            )}
          </div>

          {selectedMainCategoryFilter !== 'all' && (
            <button
              onClick={() => setSelectedMainCategoryFilter('all')}
              className="text-slate-600 hover:text-red-600 font-bold text-xs"
            >
              إلغاء تصفية المجموعة ×
            </button>
          )}
        </div>
      </div>

      {/* Master Items Table */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right border-collapse text-xs">
            <thead>
              <tr className="bg-slate-900 text-slate-200 border-b border-slate-800 font-bold">
                <th className="py-3 px-3.5 w-24">رقم الصنف</th>
                <th className="py-3 px-3.5 w-36">المجموعة الرئيسية/الفرعية</th>
                <th className="py-3 px-3.5">اسم الصنف والمواصفات</th>
                <th className="py-3 px-3.5 w-24">وحدة القياس</th>
                <th className="py-3 px-3.5 w-36">الباركودات</th>
                <th className="py-3 px-3.5 w-24 text-center">التكلفة</th>
                <th className="py-3 px-3.5 w-24 text-center">سعر البيع</th>
                <th className="py-3 px-3.5 w-28 text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {paginatedItems.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400 space-y-2">
                    <Package className="w-10 h-10 mx-auto text-slate-300" />
                    <p className="font-bold text-slate-600 text-sm">لم يتم العثور على أي أصناف مطابقة</p>
                    <p className="text-xs text-slate-400">انقر على "+ تعريف صنف جديد" لإضافة أول صنف بالمجموعات والوحدات والباركودات</p>
                  </td>
                </tr>
              ) : (
                paginatedItems.map((item, idx) => {
                  const barcodes = getItemBarcodes(item);
                  const cost = Number(item.initialCost) || 0;
                  const sell = Number(item.sellingPrice) || 0;
                  const mainCat = item.mainCategory || (item.category ? item.category.split(' - ')[0] : 'أدوية ومعالجة');
                  const subCat = item.subCategory || (item.category && item.category.includes(' - ') ? item.category.split(' - ')[1] : 'عام');

                  return (
                    <tr key={`def-item-${item.id || item.code}-${idx}`} className="hover:bg-slate-50/80 transition-colors">
                      {/* Code */}
                      <td className="py-2.5 px-3.5 font-mono font-bold text-slate-900">
                        <div className="flex items-center gap-1">
                          <span>{item.code}</span>
                          <button
                            onClick={() => handleCopyCode(item.code)}
                            className="p-1 text-slate-400 hover:text-emerald-600 transition"
                            title="نسخ رقم الصنف"
                          >
                            {copiedCode === item.code ? (
                              <Check className="w-3 h-3 text-emerald-600" />
                            ) : (
                              <Copy className="w-3 h-3" />
                            )}
                          </button>
                        </div>
                      </td>

                      {/* Main & Sub Category */}
                      <td className="py-2.5 px-3.5">
                        <div className="space-y-1">
                          <span className="text-[10px] font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 block truncate">
                            📁 {mainCat}
                          </span>
                          <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200/80 block truncate">
                            📂 {subCat}
                          </span>
                        </div>
                      </td>

                      {/* Name, Foreign Name & Specs */}
                      <td className="py-2.5 px-3.5">
                        <div className="space-y-0.5">
                          <div className="font-bold text-slate-900 text-xs sm:text-sm">
                            {item.name}
                          </div>
                          {(item.foreignName || (item as any).englishName) && (
                            <div className="text-[11px] font-medium text-slate-500 dir-ltr text-right">
                              {item.foreignName || (item as any).englishName}
                            </div>
                          )}
                          {(item.specs || item.scientificName) && (
                            <div className="text-[10px] text-slate-600 font-semibold flex items-center gap-1">
                              <Sparkles className="w-3 h-3 text-emerald-500 shrink-0" />
                              <span className="truncate">{item.specs || item.scientificName}</span>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Unit / Multi-Units */}
                      <td className="py-2.5 px-3.5 text-slate-800 font-bold">
                        <div className="flex flex-wrap gap-1">
                          {getItemUnits(item).map((u, i) => (
                            <span
                              key={i}
                              className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                i === 0
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-sky-50 text-sky-800 border-sky-200'
                              }`}
                            >
                              {u}
                            </span>
                          ))}
                        </div>
                      </td>

                      {/* Barcodes */}
                      <td className="py-2.5 px-3.5">
                        {barcodes.length > 0 ? (
                          <div className="space-y-1">
                            <span className="font-mono text-[11px] font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded border border-slate-200 block truncate" title={barcodes.join(', ')}>
                              <Barcode className="w-3 h-3 text-emerald-600 inline ml-1" />
                              {barcodes[0]}
                            </span>
                            {barcodes.length > 1 && (
                              <span className="text-[10px] text-slate-500 font-bold">
                                +{barcodes.length - 1} باركودات فرعية
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-400 font-bold bg-amber-50 text-amber-700 border border-amber-200/80 px-2 py-0.5 rounded">
                            بدون باركود
                          </span>
                        )}
                      </td>

                      {/* Cost */}
                      <td className="py-2.5 px-3.5 text-center font-mono font-bold text-slate-700">
                        {cost > 0 ? cost.toFixed(2) : '-'}
                      </td>

                      {/* Selling Price */}
                      <td className="py-2.5 px-3.5 text-center font-mono font-black text-emerald-700 text-xs sm:text-sm">
                        {sell > 0 ? sell.toFixed(2) : '-'}
                      </td>

                      {/* Actions */}
                      <td className="py-2.5 px-3.5 text-center">
                        <div className="flex items-center justify-center gap-1">
                          {canEdit && (
                            <button
                              onClick={() => handleOpenEditModal(item)}
                              className="p-1.5 bg-slate-100 hover:bg-emerald-500 hover:text-slate-950 text-slate-700 rounded-lg transition cursor-pointer"
                              title="تعديل بيانات الصنف"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {canDelete && (
                            <button
                              onClick={() => setItemToDelete(item)}
                              className="p-1.5 bg-slate-100 hover:bg-red-600 hover:text-white text-slate-600 rounded-lg transition cursor-pointer"
                              title="حذف الصنف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Table Pagination Bar (خفيف وسريع جداً بدون تعليق) */}
        {filteredItems.length > 0 && (
          <div className="bg-slate-50 px-4 py-3 border-t border-slate-200 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-600 font-bold">
              <span>عرض {Math.min((currentPage - 1) * pageSize + 1, filteredItems.length)} - {Math.min(currentPage * pageSize, filteredItems.length)} من أصل {filteredItems.length} صنف</span>
              <span className="text-slate-300">|</span>
              <span className="text-slate-500 font-normal">عدد العناصر بالصفحة:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setCurrentPage(1);
                }}
                className="bg-white border border-slate-300 rounded-lg px-2 py-1 font-bold text-slate-800 focus:outline-none cursor-pointer"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
                <option value={200}>200</option>
              </select>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.max(1, prev - 1))}
                  disabled={currentPage === 1}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-bold text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 transition flex items-center gap-1 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                  <span>السابق</span>
                </button>

                <div className="flex items-center gap-1 px-2">
                  <span className="font-bold text-slate-900 font-mono">{currentPage}</span>
                  <span className="text-slate-400">/</span>
                  <span className="font-bold text-slate-600 font-mono">{totalPages}</span>
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage((prev) => Math.min(totalPages, prev + 1))}
                  disabled={currentPage === totalPages}
                  className="px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg font-bold text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-100 transition flex items-center gap-1 cursor-pointer"
                >
                  <span>التالي</span>
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* STRICT 8-STEP ITEM DEFINITION & ADD MODAL DIALOG */}
      {(isAddModalOpen || editingItem) && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 dir-rtl">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden flex flex-col max-h-[92vh] animate-in fade-in zoom-in-95 duration-200">
            
            {/* Modal Header */}
            <div className="bg-slate-900 text-white p-4 sm:p-5 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold border border-emerald-500/30 shrink-0">
                  <Plus className="w-5 h-5 text-emerald-400" />
                </div>
                <div>
                  <h2 className="text-base sm:text-lg font-black text-white">
                    {editingItem ? `تعديل الصنف (${editingItem.name})` : 'تعريف وإضافة صنف جديد'}
                  </h2>
                  <p className="text-xs text-slate-300">
                    أدخل كافة بيانات الصنف وفق الخطوات المعيارية 8 الـ المعتمدة
                  </p>
                </div>
              </div>

              <button
                onClick={() => {
                  setIsAddModalOpen(false);
                  setEditingItem(null);
                }}
                className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-xl transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Form Body - Exact 8 Steps Requested by User */}
            <form onSubmit={handleSaveForm} className="p-3 sm:p-4 overflow-y-auto space-y-2 flex-1 overscroll-contain touch-pan-y" style={{ WebkitOverflowScrolling: 'touch' }}>
              
              {/* Form Error Toast */}
              {formError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs font-bold text-red-700 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* GRID ROW 1: STEP 1 (المجموعة الرئيسية) + STEP 2 (المجموعة الفرعية) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {/* STEP 1: اختيار المجموعة الرئيسية */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/80 space-y-1 relative">
                  <label className="block text-xs font-black text-slate-900 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <FolderTree className="w-3.5 h-3.5 text-emerald-600" />
                      <span>1. المجموعة الرئيسية</span>
                      <span className="text-red-500">*</span>
                    </span>
                    <span className="text-[10px] font-mono bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded">الخطوة 1</span>
                  </label>
                  
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                    <input
                      type="text"
                      value={mainCatSearchTerm || formMainCategory}
                      onChange={(e) => {
                        const val = e.target.value;
                        setMainCatSearchTerm(val);
                        setIsMainCatDropdownOpen(true);
                        if (!val) {
                          setFormMainCategory('');
                          setFormSubCategory('');
                          setSubCatSearchTerm('');
                          setFormCode('');
                        }
                      }}
                      onFocus={() => setIsMainCatDropdownOpen(true)}
                      placeholder="ابحث برقم أو اسم المجموعة..."
                      className="w-full pr-8 pl-7 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                      required
                    />
                    {(formMainCategory || mainCatSearchTerm) && (
                      <button
                        type="button"
                        onClick={() => {
                          setFormMainCategory('');
                          setMainCatSearchTerm('');
                          setFormSubCategory('');
                          setSubCatSearchTerm('');
                          setFormCode('');
                          setIsMainCatDropdownOpen(false);
                        }}
                        className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600 text-xs font-black z-10 cursor-pointer"
                        title="مسح الاختيار"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Main Category Search Results Floating Dropdown List */}
                  {isMainCatDropdownOpen && (
                    <div className="absolute top-full right-0 left-0 mt-1 max-h-48 overflow-y-auto bg-white border border-emerald-300 rounded-xl shadow-xl z-50 p-1 divide-y divide-slate-100">
                      {mainCatsList.filter(
                        (m) =>
                          !mainCatSearchTerm ||
                          m.code.toLowerCase().includes(mainCatSearchTerm.toLowerCase().trim()) ||
                          m.name.toLowerCase().includes(mainCatSearchTerm.toLowerCase().trim())
                      ).length === 0 ? (
                        <div className="p-2 text-center text-xs text-slate-400 font-bold">
                          لا توجد مجموعة رئيسية مطابقة لهذا البحث
                        </div>
                      ) : (
                        mainCatsList
                          .filter(
                            (m) =>
                              !mainCatSearchTerm ||
                              m.code.toLowerCase().includes(mainCatSearchTerm.toLowerCase().trim()) ||
                              m.name.toLowerCase().includes(mainCatSearchTerm.toLowerCase().trim())
                          )
                          .map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                const selectedVal = `${m.code} - ${m.name}`;
                                setFormMainCategory(selectedVal);
                                setMainCatSearchTerm(selectedVal);
                                setFormSubCategory('');
                                setSubCatSearchTerm('');
                                setFormCode('');
                                setIsMainCatDropdownOpen(false);
                              }}
                              className="w-full text-right p-2 hover:bg-emerald-50 rounded-lg text-xs font-bold text-slate-800 flex items-center justify-between cursor-pointer transition"
                            >
                              <span className="font-mono text-emerald-700 font-black">[{m.code}]</span>
                              <span className="text-slate-900 font-bold flex-1 mr-2">{m.name}</span>
                            </button>
                          ))
                      )}
                    </div>
                  )}
                </div>

                {/* STEP 2: اختيار المجموعة الفرعية */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/80 space-y-1 relative">
                  <label className="block text-xs font-black text-slate-900 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-emerald-600" />
                      <span>2. المجموعة الفرعية المرتبطة</span>
                      <span className="text-red-500">*</span>
                    </span>
                    <span className="text-[10px] font-mono bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded">الخطوة 2</span>
                  </label>

                  {!formMainCategory ? (
                    <div className="p-1.5 bg-amber-50 border border-amber-200/80 rounded-lg text-[11px] font-bold text-amber-800">
                      ⚠️ اختر المجموعة الرئيسية أولاً
                    </div>
                  ) : (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                      <input
                        type="text"
                        value={subCatSearchTerm || formSubCategory}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSubCatSearchTerm(val);
                          setIsSubCatDropdownOpen(true);
                          if (!val) {
                            setFormSubCategory('');
                            setFormCode('');
                          }
                        }}
                        onFocus={() => setIsSubCatDropdownOpen(true)}
                        placeholder="ابحث عن المجموعة الفرعية..."
                        className="w-full pr-8 pl-7 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                        required
                      />
                      {(formSubCategory || subCatSearchTerm) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormSubCategory('');
                            setSubCatSearchTerm('');
                            setFormCode('');
                            setIsSubCatDropdownOpen(false);
                          }}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-red-600 text-xs font-black z-10 cursor-pointer"
                          title="مسح الاختيار"
                        >
                          ✕
                        </button>
                      )}

                      {/* Sub Category Search Results Floating Dropdown List */}
                      {isSubCatDropdownOpen && (
                        <div className="absolute top-full right-0 left-0 mt-1 max-h-48 overflow-y-auto bg-white border border-emerald-300 rounded-xl shadow-xl z-50 p-1 divide-y divide-slate-100">
                          {getSubCategoriesByParent(subCatsList, formMainCategory).filter(
                            (s) =>
                              !subCatSearchTerm ||
                              s.code.toLowerCase().includes(subCatSearchTerm.toLowerCase().trim()) ||
                              s.name.toLowerCase().includes(subCatSearchTerm.toLowerCase().trim())
                          ).length === 0 ? (
                            <div className="p-2 text-center text-xs text-slate-400 font-bold">
                              لا توجد مجموعة فرعية مطابقة
                            </div>
                          ) : (
                            getSubCategoriesByParent(subCatsList, formMainCategory)
                              .filter(
                                (s) =>
                                  !subCatSearchTerm ||
                                  s.code.toLowerCase().includes(subCatSearchTerm.toLowerCase().trim()) ||
                                  s.name.toLowerCase().includes(subCatSearchTerm.toLowerCase().trim())
                              )
                              .map((s) => (
                                <button
                                  key={s.id}
                                  type="button"
                                  onClick={() => {
                                    const selectedVal = `${s.code} - ${s.name}`;
                                    setFormSubCategory(selectedVal);
                                    setSubCatSearchTerm(selectedVal);
                                    setIsSubCatDropdownOpen(false);
                                    const autoCode = generateHierarchicalItemCode(formMainCategory, selectedVal, items);
                                    setFormCode(autoCode);
                                  }}
                                  className="w-full text-right p-2 hover:bg-emerald-50 rounded-lg text-xs font-bold text-slate-800 flex items-center justify-between cursor-pointer transition"
                                >
                                  <span className="font-mono text-emerald-700 font-black">[{s.code}]</span>
                                  <span className="text-slate-900 font-bold flex-1 mr-2">{s.name}</span>
                                </button>
                              ))
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* GRID ROW 2: STEP 3 (رقم الصنف) + STEP 4 (اسم الصنف بالعربية) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {/* STEP 3: رقم الصنف التلقائي التسلسلي */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/80 space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5 text-emerald-600" />
                      <span>3. رقم الصنف (تسلسلي)</span>
                      <span className="text-red-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        if (formMainCategory && formSubCategory) {
                          setFormCode(generateHierarchicalItemCode(formMainCategory, formSubCategory, items));
                        }
                      }}
                      className="text-[10px] font-bold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                    >
                      تحديث الرقم
                    </button>
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    value={formCode}
                    onChange={(e) => {
                      const cleanDigits = e.target.value.replace(/[^0-9٠-٩]/g, '');
                      setFormCode(normalizeDigits(cleanDigits));
                    }}
                    className="w-full px-3 py-1.5 bg-emerald-50/60 border border-emerald-300 rounded-lg text-xs font-mono font-black text-emerald-950 focus:bg-white focus:border-emerald-500 focus:outline-none"
                    placeholder="أرقام فقط (0-9)..."
                    required
                  />
                  <div className="text-[10px] text-slate-500 font-bold flex items-center gap-1">
                    <span>* أرقام فقط (0-9) - يمنع استخدام الأحرف</span>
                  </div>
                </div>

                {/* STEP 4: اسم الصنف */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/80 space-y-1">
                  <label className="block text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-emerald-600" />
                    <span>4. اسم الصنف (بالعربية)</span>
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                    placeholder="أدخل اسم الصنف العربي..."
                    required
                  />
                </div>
              </div>

              {/* GRID ROW 3: STEP 5 (الاسم الأجنبي) + STEP 6 (مواصفات الصنف) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {/* STEP 5: الاسم الأجنبي */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/80 space-y-1">
                  <label className="block text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-emerald-600" />
                    <span>5. الاسم الأجنبي (Foreign Name)</span>
                  </label>
                  <input
                    type="text"
                    value={formForeignName}
                    onChange={(e) => setFormForeignName(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-900 dir-ltr text-right focus:border-emerald-500 focus:outline-none"
                    placeholder="English / Foreign Trade Name..."
                  />
                </div>

                {/* STEP 6: مواصفات الصنف */}
                <div className="bg-slate-50/80 p-2.5 rounded-xl border border-slate-200/80 space-y-1">
                  <label className="block text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                    <span>6. مواصفات الصنف والمادة الفعالة</span>
                  </label>
                  <input
                    type="text"
                    value={formSpecs}
                    onChange={(e) => setFormSpecs(e.target.value)}
                    className="w-full px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-bold text-slate-800 focus:border-emerald-500 focus:outline-none"
                    placeholder="تركيز المادة الفعالة والمواصفات..."
                  />
                </div>
              </div>

              {/* STEP 7: وحدات القياس والأسعار والعبوة (جدول جنب إلى جنب مع دعم إضافة صفوف متعددة) */}
              <div className="bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/90 space-y-3 dir-rtl">
                <div className="flex items-center justify-between flex-wrap gap-2 pb-1.5 border-b border-slate-200">
                  <label className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <DollarSign className="w-4 h-4 text-emerald-600" />
                    <span>7. وحدات القياس والأسعار والعبوة (جدول إدخال صفوف متعددة)</span>
                  </label>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Add New Unit Row Button */}
                    <button
                      type="button"
                      onClick={handleAddEmptySecondaryUnitRow}
                      className="px-2.5 py-1 bg-sky-600 hover:bg-sky-700 text-white font-black text-[11px] rounded-lg shadow-xs flex items-center gap-1 transition cursor-pointer"
                      title="إضافة صف وحدة جديد للجدول"
                    >
                      <Plus className="w-3.5 h-3.5 stroke-[3]" />
                      <span>+ إضافة صف وحدة</span>
                    </button>
                  </div>
                </div>

                {/* SIDE-BY-SIDE GRID LAYOUT (جدول الوحدات جنبًا إلى جنب) */}
                {unitsViewLayout === 'side_by_side' ? (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {/* CARD 1: الوحدة الرئيسية (الأساسية) */}
                      <div className="bg-white p-3 rounded-xl border-2 border-emerald-500/80 shadow-2xs space-y-2 relative">
                        <div className="flex items-center justify-between text-xs font-black text-emerald-950 pb-1 border-b border-emerald-100">
                          <span className="flex items-center gap-1.5">
                            <Scale className="w-3.5 h-3.5 text-emerald-600" />
                            <span>1. الوحدة الرئيسية (الأساسية)</span>
                          </span>
                          <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.2 rounded font-bold">
                            [الأصغر - معامل 1]
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          {/* Unit Selection */}
                          <div className="sm:col-span-3">
                            <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                              اسم الوحدة الرئيسية <span className="text-red-500">*</span>
                            </label>
                            <div className="relative">
                              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2.5 pointer-events-none" />
                              <input
                                type="text"
                                value={primaryUnitSearchTerm || formUnit}
                                onChange={(e) => {
                                  setPrimaryUnitSearchTerm(e.target.value);
                                  setIsPrimaryUnitDropdownOpen(true);
                                }}
                                onFocus={() => setIsPrimaryUnitDropdownOpen(true)}
                                className="w-full pr-8 pl-7 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-bold text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                                placeholder="ابحث عن وحدة (حبة، قرص، أمبولة...)"
                                required
                              />
                              {isPrimaryUnitDropdownOpen && (
                                <div className="absolute z-30 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-xl max-h-48 overflow-y-auto divide-y divide-slate-100">
                                  {unitsList
                                    .filter(
                                      (u) =>
                                        !primaryUnitSearchTerm ||
                                        u.name.toLowerCase().includes(primaryUnitSearchTerm.toLowerCase().trim())
                                    )
                                    .map((u) => (
                                      <button
                                        key={u.id}
                                        type="button"
                                        onClick={() => {
                                          setFormUnit(u.name);
                                          setPrimaryUnitSearchTerm(u.name);
                                          setIsPrimaryUnitDropdownOpen(false);
                                        }}
                                        className={`w-full text-right p-2 text-xs font-bold flex items-center justify-between hover:bg-emerald-50 cursor-pointer ${
                                          formUnit === u.name ? 'bg-emerald-50 text-emerald-950 font-black' : 'text-slate-800'
                                        }`}
                                      >
                                        <span>{u.name}</span>
                                        {formUnit === u.name && <Check className="w-4 h-4 text-emerald-600 stroke-[3]" />}
                                      </button>
                                    ))}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Pack / Factor */}
                          <div>
                            <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                              معامل العبوة
                            </label>
                            <input
                              type="text"
                              value={formPack || '1'}
                              onChange={(e) => handlePrimaryPackChange(e.target.value)}
                              className="w-full px-2.5 py-1.5 bg-slate-100 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800 focus:outline-none"
                              placeholder="1"
                            />
                          </div>

                          {/* Cost Price */}
                          <div>
                            <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                              سعر التكلفة
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={formInitialCost}
                              onChange={(e) => handlePrimaryCostChange(e.target.value === '' ? '' : parseFloat(e.target.value))}
                              className="w-full px-2.5 py-1.5 bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-mono font-bold text-emerald-950 focus:bg-white focus:border-emerald-500 focus:outline-none"
                              placeholder="0.00"
                            />
                          </div>

                          {/* Selling Price */}
                          <div>
                            <label className="block text-[10px] font-bold text-slate-700 mb-0.5">
                              سعر البيع <span className="text-red-500">*</span>
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={formSellingPrice}
                              onChange={(e) => setFormSellingPrice(e.target.value === '' ? '' : parseFloat(e.target.value))}
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-emerald-700 focus:border-emerald-500 focus:outline-none"
                              placeholder="0.00"
                              required
                            />
                          </div>
                        </div>
                      </div>

                        {/* SECONDARY UNITS CARDS (بطاقات الصفوف الإضافية جنبًا إلى جنب) */}
                      {formUnitDetails.map((ud, idx) => (
                        <div
                          key={idx}
                          className="bg-white p-3 rounded-xl border border-sky-300 shadow-2xs space-y-2 relative group hover:border-sky-400 transition"
                        >
                          <div className="flex items-center justify-between text-xs font-black text-sky-950 pb-1 border-b border-sky-100">
                            <span className="flex items-center gap-1.5">
                              <Package className="w-3.5 h-3.5 text-sky-600" />
                              <span>صف وحدة إضافي #{idx + 2} {ud.unit ? `[${ud.unit}]` : ''}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRemoveSecondaryUnit(idx)}
                              className="text-red-500 hover:text-red-700 text-xs font-bold flex items-center gap-1 p-0.5 hover:bg-red-50 rounded transition cursor-pointer"
                              title="حذف هذا الصف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>حذف الصف</span>
                            </button>
                          </div>

                          {/* Unit Selection Dropdown / Input for this row */}
                          <div>
                            <label className="block text-[10px] font-bold text-slate-700 mb-0.5">اسم الوحدة</label>
                            <select
                              value={ud.unit}
                              onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { unit: e.target.value })}
                              className="w-full px-2 py-1.5 bg-sky-50/60 border border-sky-200 rounded-lg text-xs font-bold text-slate-900 focus:bg-white focus:border-sky-500 focus:outline-none cursor-pointer"
                            >
                              <option value="">-- اختر اسم الوحدة --</option>
                              {unitsList
                                .filter((u) => u.name !== formUnit)
                                .map((u) => (
                                  <option key={u.id} value={u.name}>
                                    {u.name}
                                  </option>
                                ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-700 mb-0.5">العبوة</label>
                              <input
                                type="text"
                                value={ud.pack || ''}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { pack: e.target.value })}
                                className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800"
                                placeholder="العبوة"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-700 mb-0.5">التكلفة (تلقائي)</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={ud.initialCost || ''}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { initialCost: parseFloat(e.target.value) || 0 })}
                                className="w-full px-2.5 py-1.5 bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-mono font-bold text-emerald-950 focus:bg-white focus:border-emerald-500"
                                placeholder="0.00"
                              />
                            </div>

                            <div>
                              <label className="block text-[10px] font-bold text-slate-700 mb-0.5">سعر البيع *</label>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={ud.sellingPrice || ''}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { sellingPrice: parseFloat(e.target.value) || 0 })}
                                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-emerald-700"
                                placeholder="0.00"
                              />
                            </div>
                          </div>
                        </div>
                      ))}

                      {/* BUTTON TO ADD MORE ROWS DIRECTLY */}
                      <button
                        type="button"
                        onClick={handleAddEmptySecondaryUnitRow}
                        className="bg-sky-50/80 hover:bg-sky-100 border-2 border-dashed border-sky-300 rounded-xl p-4 flex flex-col items-center justify-center gap-1.5 text-sky-900 font-black text-xs transition cursor-pointer group min-h-[120px]"
                      >
                        <div className="w-8 h-8 rounded-full bg-white shadow-2xs border border-sky-200 flex items-center justify-center group-hover:scale-110 transition">
                          <Plus className="w-4 h-4 text-sky-600 stroke-[3]" />
                        </div>
                        <span>+ إضافة صف وحدة جديد (يمكن إضافة أكثر من صف)</span>
                        <span className="text-[10px] font-normal text-slate-500">(شريط / باكت / علبة / كرتون)</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* UNIFIED TABLE VIEW (عرض جدول مدمج كلياً يحتوي على أزرار إضافة صفوف متعددة) */
                  <div className="overflow-x-auto bg-white rounded-xl border border-slate-200 shadow-2xs space-y-0">
                    <table className="w-full text-right dir-rtl text-xs">
                      <thead>
                        <tr className="bg-slate-100 text-slate-800 font-black border-b border-slate-200 text-[11px]">
                          <th className="p-2.5">الوحدة</th>
                          <th className="p-2.5">نوع الوحدة</th>
                          <th className="p-2.5">العبوة</th>
                          <th className="p-2.5">سعر التكلفة الشراء</th>
                          <th className="p-2.5">سعر البيع للوحدة</th>
                          <th className="p-2.5 text-center">إجراءات</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-bold text-slate-800">
                        {/* Primary Unit Row */}
                        <tr className="bg-emerald-50/50 hover:bg-emerald-50 transition">
                          <td className="p-2.5 font-black text-emerald-950">
                            <select
                              value={formUnit}
                              onChange={(e) => {
                                const val = e.target.value;
                                setFormUnit(val);
                                setPrimaryUnitSearchTerm(val);
                              }}
                              className="px-2 py-1 bg-emerald-100/70 border border-emerald-300 rounded-lg text-xs font-bold text-emerald-950 focus:bg-white focus:border-emerald-600 focus:outline-none cursor-pointer"
                            >
                              <option value="">-- اختر الوحدة الرئيسية --</option>
                              {unitsList.map((u) => (
                                <option key={u.id} value={u.name}>
                                  {u.name}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2.5">
                            <span className="bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded text-[10px] font-black border border-emerald-200">
                              رئيسية أساسية
                            </span>
                          </td>
                          <td className="p-2.5">
                            <input
                              type="text"
                              value={formPack || ''}
                              onChange={(e) => handlePrimaryPackChange(e.target.value)}
                              placeholder="1"
                              className="w-16 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold focus:border-emerald-500 focus:outline-none"
                            />
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              step="0.01"
                              value={formInitialCost}
                              onChange={(e) => handlePrimaryCostChange(e.target.value === '' ? '' : parseFloat(e.target.value))}
                              placeholder="0.00"
                              className="w-24 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 focus:border-emerald-500 focus:outline-none"
                            />
                          </td>
                          <td className="p-2.5">
                            <input
                              type="number"
                              step="0.01"
                              value={formSellingPrice}
                              onChange={(e) => setFormSellingPrice(e.target.value === '' ? '' : parseFloat(e.target.value))}
                              placeholder="0.00"
                              className="w-24 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-emerald-700 focus:border-emerald-500 focus:outline-none"
                            />
                          </td>
                          <td className="p-2.5 text-center text-[10px] text-slate-400 font-bold">
                            الأساسية
                          </td>
                        </tr>

                        {/* Secondary Unit Rows */}
                        {formUnitDetails.map((ud, idx) => (
                          <tr key={idx} className="hover:bg-slate-50 transition">
                            <td className="p-2.5 font-black text-slate-900">
                              <select
                                value={ud.unit}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { unit: e.target.value })}
                                className="px-2 py-1 bg-sky-50/50 border border-sky-200 rounded-lg text-xs font-bold text-slate-900 focus:bg-white focus:border-sky-500 focus:outline-none cursor-pointer"
                              >
                                <option value="">-- اختر اسم الوحدة --</option>
                                {unitsList
                                  .filter((u) => u.name !== formUnit)
                                  .map((u) => (
                                    <option key={u.id} value={u.name}>
                                      {u.name}
                                    </option>
                                  ))}
                              </select>
                            </td>
                            <td className="p-2.5">
                              <span className="bg-sky-100 text-sky-800 px-2 py-0.5 rounded text-[10px] font-bold border border-sky-200">
                                صف فرعي #{idx + 2}
                              </span>
                            </td>
                            <td className="p-2.5">
                              <input
                                type="text"
                                value={ud.pack || ''}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { pack: e.target.value })}
                                placeholder="العبوة"
                                className="w-16 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold focus:border-sky-500 focus:outline-none"
                              />
                            </td>
                            <td className="p-2.5">
                              <input
                                type="number"
                                step="0.01"
                                value={ud.initialCost || ''}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { initialCost: parseFloat(e.target.value) || 0 })}
                                placeholder="0.00"
                                className="w-24 px-2 py-1 bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-mono font-bold text-emerald-950 focus:bg-white focus:border-emerald-500 focus:outline-none"
                              />
                            </td>
                            <td className="p-2.5">
                              <input
                                type="number"
                                step="0.01"
                                value={ud.sellingPrice || ''}
                                onChange={(e) => handleUpdateSecondaryUnitDetail(idx, { sellingPrice: parseFloat(e.target.value) || 0 })}
                                placeholder="0.00"
                                className="w-24 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs font-mono font-bold text-emerald-700 focus:border-emerald-500 focus:outline-none"
                              />
                            </td>
                            <td className="p-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleRemoveSecondaryUnit(idx)}
                                className="text-red-600 hover:text-red-700 p-1 hover:bg-red-50 rounded transition cursor-pointer"
                                title="حذف هذا الصف"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {/* Button to add infinite rows to the table */}
                    <button
                      type="button"
                      onClick={handleAddEmptySecondaryUnitRow}
                      className="w-full py-2.5 bg-sky-50 hover:bg-sky-100/90 text-sky-900 font-black text-xs flex items-center justify-center gap-2 border-t border-slate-200 transition cursor-pointer"
                    >
                      <Plus className="w-4 h-4 text-sky-600 stroke-[3]" />
                      <span>+ إضافة صف وحدة جديد إلى الجدول (إضافة صفوف متعددة)</span>
                    </button>
                  </div>
                )}
              </div>

              {/* STEP 8: إدارة ومسح الباركودات المتعددة للصنف (Multi-Barcode Continuous Scanner & Matrix) */}
              <div className="bg-slate-50/90 p-3.5 rounded-2xl border border-slate-200/90 space-y-3 dir-rtl">
                <div className="flex items-center justify-between flex-wrap gap-2 pb-1.5 border-b border-slate-200">
                  <label className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <Barcode className="w-4 h-4 text-emerald-600" />
                    <span>8. إدارة ومسح الباركودات المتعددة للصنف (Barcode Scanner & Matrix)</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-black bg-emerald-100 text-emerald-800 px-2 py-0.5 rounded-full">
                      {(formBarcode ? 1 : 0) + formSubBarcodes.length + formUnitDetails.filter(ud => ud.barcode && ud.barcode.trim()).length} باركود مسجل
                    </span>
                  </div>
                </div>

                {/* CONTINUOUS SCANNER INPUT BOX (خانة المسح والإدراج التلقائي المتتابع) */}
                <div className="bg-emerald-50/60 p-3 rounded-2xl border-2 border-emerald-400/80 shadow-2xs space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <label className="text-xs font-black text-emerald-950 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                      <span>مسح وإضافة الباركودات المباشرة (إدراج تلقائي متتابع):</span>
                    </label>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveBarcodeTargetField('sub');
                          setIsFormScannerOpen(true);
                        }}
                        className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-[11px] rounded-lg flex items-center gap-1 shadow-2xs transition cursor-pointer"
                      >
                        <Camera className="w-3 h-3" />
                        <span>مسح بالكاميرا</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setIsBulkBarcodeOpen(!isBulkBarcodeOpen)}
                        className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-800 font-bold text-[11px] rounded-lg border border-slate-300 transition cursor-pointer"
                      >
                        <Copy className="w-3 h-3 text-sky-600" />
                        <span>لصق دفعة (Bulk)</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <div className="relative flex-1">
                      <Barcode className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        ref={subBarcodeInputRef}
                        type="text"
                        value={newSubBarcodeInput}
                        onChange={(e) => setNewSubBarcodeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddSubBarcode();
                          }
                        }}
                        className="w-full pr-9 pl-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:border-emerald-600 focus:ring-2 focus:ring-emerald-500/20 focus:outline-none shadow-2xs placeholder:text-slate-400 placeholder:font-sans placeholder:font-normal"
                        placeholder="امسح الباركود هنا بالقارئ، وسيتم إدراجه فوراً وإعادة الضبط للمسح التالي..."
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleAddSubBarcode}
                      className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl shadow-xs transition cursor-pointer shrink-0"
                    >
                      + إضافة للقائمة
                    </button>
                  </div>

                  <p className="text-[10px] text-emerald-800 font-bold flex items-center gap-1">
                    <span>⚡ تتابع سريع:</span>
                    <span className="font-normal text-slate-600">
                      عند مسح الباركود بماسح الباركود أو إدخاله والضغط على Enter، يضاف فوراً للقائمة أدناه وتفرغ الخانة لمسح الباركود التالي مباشرة حتى 10+ باركودات.
                    </span>
                  </p>
                </div>

                {/* Bulk Barcodes Input Textarea (إضافة دفعة كبيرة لأكثر من 10 باركودات) */}
                {isBulkBarcodeOpen && (
                  <div className="bg-sky-50/90 p-3 rounded-xl border border-sky-300 space-y-2 animate-in fade-in zoom-in-95 duration-100">
                    <div className="flex items-center justify-between text-xs font-black text-sky-950">
                      <span>إضافة أو لصق باركودات متعددة للصنف (دفعة واحدة)</span>
                      <button
                        type="button"
                        onClick={() => setIsBulkBarcodeOpen(false)}
                        className="text-slate-400 hover:text-slate-700 text-xs font-bold cursor-pointer"
                      >
                        ✕ إغلاق
                      </button>
                    </div>

                    <textarea
                      rows={3}
                      value={bulkBarcodesInput}
                      onChange={(e) => setBulkBarcodesInput(e.target.value)}
                      placeholder="ألصق أو أدخل الباركودات تفصل بينها فاصلة أو مسافة أو سطر جديد (مثال: 62911001, 62911002, 62911003...)"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-xl text-xs font-mono font-bold text-slate-900 focus:border-sky-500 focus:outline-none"
                    />

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          handleAddSubBarcodesBatch(bulkBarcodesInput);
                          setBulkBarcodesInput('');
                          setIsBulkBarcodeOpen(false);
                        }}
                        className="px-4 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs rounded-xl shadow-xs transition cursor-pointer"
                      >
                        + إعتماد وإضافة الباركودات المدخلة
                      </button>
                    </div>
                  </div>
                )}

                {/* MAIN BARCODE DIRECT DISPLAY & EDIT */}
                <div className="bg-white p-2.5 rounded-xl border border-slate-200/90 space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] font-bold text-slate-800">الباركود الرئيسي المعتمد للصنف:</label>
                    {formBarcode && (
                      <span className="text-[10px] font-mono text-emerald-700 font-bold bg-emerald-50 px-2 py-0.5 rounded">
                        الرئيسي: {formBarcode}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={formBarcode}
                      onChange={(e) => setFormBarcode(e.target.value)}
                      className="flex-1 px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-900 focus:bg-white focus:border-emerald-500 focus:outline-none"
                      placeholder="يتعين تلقائياً من أوّل باركود يمسح، أو ادخله يدوياً..."
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setActiveBarcodeTargetField('main');
                        setIsFormScannerOpen(true);
                      }}
                      className="flex items-center gap-1 text-xs font-bold text-emerald-800 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 px-2.5 py-1.5 rounded-lg transition cursor-pointer shrink-0"
                      title="مسح الرئيسي بالكاميرا"
                    >
                      <Camera className="w-3.5 h-3.5 text-emerald-700" />
                      <span>مسح</span>
                    </button>
                  </div>
                </div>

                {/* MASTER BARCODES TABLE & MATRIX (جدول قائمة الباركودات المدرجة تحت) */}
                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                      <Barcode className="w-3.5 h-3.5 text-emerald-600" />
                      <span>قائمة الباركودات التابعة للصنف ({((formBarcode ? 1 : 0) + formSubBarcodes.length + formUnitDetails.filter(ud => ud.barcode && ud.barcode.trim()).length)} باركود):</span>
                    </span>

                    {/* Copy All Button */}
                    {((formBarcode ? 1 : 0) + formSubBarcodes.length) > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const allBc = [(formBarcode || ''), ...formSubBarcodes].filter(Boolean).join(', ');
                          navigator.clipboard.writeText(allBc);
                          showToast('✓ تم نسخ جميع باركودات الصنف للحافظة بنجاح');
                        }}
                        className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                      >
                        نسخ كل القائمة
                      </button>
                    )}

                    {/* Search Filter when > 5 barcodes */}
                    {((formBarcode ? 1 : 0) + formSubBarcodes.length + formUnitDetails.filter(ud => ud.barcode && ud.barcode.trim()).length) > 5 && (
                      <div className="relative">
                        <Search className="w-3 h-3 text-slate-400 absolute right-2.5 top-2 pointer-events-none" />
                        <input
                          type="text"
                          value={barcodeSearchTerm}
                          onChange={(e) => setBarcodeSearchTerm(e.target.value)}
                          placeholder="تصفية القائمة..."
                          className="pr-7 pl-3 py-1 text-[11px] bg-white border border-slate-300 rounded-lg font-mono focus:outline-none"
                        />
                      </div>
                    )}
                  </div>

                  {((formBarcode ? 1 : 0) + formSubBarcodes.length + formUnitDetails.filter(ud => ud.barcode && ud.barcode.trim()).length) === 0 ? (
                    <div className="p-4 text-center bg-white rounded-xl border border-dashed border-slate-300 text-xs font-bold text-slate-400">
                      📦 لا توجد باركودات مسجلة بعد. امسح الباركود الأول بالقارئ أعلاه ليتم إدراجه تلقائياً بقائمة الصنف...
                    </div>
                  ) : (
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 shadow-2xs">
                      {/* 1. Main Barcode Entry */}
                      {formBarcode && (!barcodeSearchTerm || formBarcode.toLowerCase().includes(barcodeSearchTerm.toLowerCase())) && (
                        <div className="p-2 flex items-center justify-between text-xs font-mono font-bold bg-emerald-50/70 border-r-4 border-emerald-500">
                          <div className="flex items-center gap-2">
                            <span className="bg-emerald-600 text-white text-[10px] px-2 py-0.5 rounded-md font-sans font-black">
                              رئيسي
                            </span>
                            <span className="text-slate-900 tracking-wide font-black">{formBarcode}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              navigator.clipboard.writeText(formBarcode);
                              showToast('✓ تم نسخ الباركود الرئيسي');
                            }}
                            className="text-slate-500 hover:text-slate-800 p-1 font-sans text-[11px] font-bold cursor-pointer"
                          >
                            نسخ
                          </button>
                        </div>
                      )}

                      {/* 2. Unit Barcodes Entries */}
                      {formUnitDetails
                        .filter((ud) => ud.barcode && ud.barcode.trim())
                        .filter((ud) => !barcodeSearchTerm || ud.barcode!.toLowerCase().includes(barcodeSearchTerm.toLowerCase()))
                        .map((ud, idx) => (
                          <div key={`unit-bc-${idx}`} className="p-2 flex items-center justify-between text-xs font-mono font-bold bg-sky-50/50">
                            <div className="flex items-center gap-2">
                              <span className="bg-sky-600 text-white text-[10px] px-2 py-0.5 rounded-md font-sans font-black">
                                وحدة: {ud.unit}
                              </span>
                              <span className="text-slate-900">{ud.barcode}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard.writeText(ud.barcode!);
                                showToast(`✓ تم نسخ باركود وحدة (${ud.unit})`);
                              }}
                              className="text-slate-500 hover:text-slate-800 p-1 font-sans text-[11px] font-bold cursor-pointer"
                            >
                              نسخ
                            </button>
                          </div>
                        ))}

                      {/* 3. Sub / Alt Barcodes Entries */}
                      {formSubBarcodes
                        .filter((bc) => !barcodeSearchTerm || bc.toLowerCase().includes(barcodeSearchTerm.toLowerCase()))
                        .map((bc, idx) => (
                          <div key={`sub-bc-${idx}`} className="p-2 flex items-center justify-between text-xs font-mono font-bold hover:bg-slate-50 transition">
                            <div className="flex items-center gap-2">
                              <span className="bg-slate-200 text-slate-800 text-[10px] px-2 py-0.5 rounded-md font-sans font-bold">
                                فرعي #{idx + 1}
                              </span>
                              <span className="text-slate-800 tracking-wide">{bc}</span>
                            </div>

                            <div className="flex items-center gap-2 font-sans">
                              <button
                                type="button"
                                onClick={() => handleMakeMainBarcode(idx)}
                                className="text-emerald-700 hover:text-emerald-800 hover:bg-emerald-50 px-1.5 py-0.5 rounded text-[10px] font-bold transition cursor-pointer border border-emerald-200"
                                title="تحويل ليصبح الباركود الرئيسي"
                              >
                                اجعله رئيسي
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard.writeText(bc);
                                  showToast('✓ تم نسخ الباركود الفرعي');
                                }}
                                className="text-slate-500 hover:text-slate-800 text-[11px] font-bold cursor-pointer"
                              >
                                نسخ
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSubBarcode(idx)}
                                className="text-red-500 hover:text-red-700 text-[11px] font-bold p-1 hover:bg-red-50 rounded cursor-pointer"
                                title="حذف هذا الباركود من القائمة"
                              >
                                ✕ حذف
                              </button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Form Controls Buttons */}
              <div className="flex items-center justify-between pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setEditingItem(null);
                  }}
                  className="px-4 py-2 text-slate-600 hover:bg-slate-100 font-bold text-xs rounded-xl"
                >
                  إلغاء
                </button>

                <button
                  type="submit"
                  className="flex items-center gap-2 px-6 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs sm:text-sm rounded-xl shadow-lg transition cursor-pointer active:scale-95"
                >
                  <Check className="w-4 h-4 text-slate-950 stroke-[3]" />
                  <span>{editingItem ? 'حفظ التعديلات' : 'اعتماد وتثبيت الصنف جديد'}</span>
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* Camera Barcode Scanner for Form */}
      <CameraBarcodeScanner
        isOpen={isFormScannerOpen}
        title={
          activeBarcodeTargetField === 'main'
            ? 'مسح الباركود الرئيسي للصنف'
            : typeof activeBarcodeTargetField === 'number'
            ? `مسح باركود وحدة (${formUnitDetails[activeBarcodeTargetField]?.unit || ''})`
            : 'مسح باركود فرعي / بديل للصنف'
        }
        onDetected={(scannedCode) => {
          if (activeBarcodeTargetField === 'main') {
            setFormBarcode(scannedCode);
            setIsFormScannerOpen(false);
          } else if (typeof activeBarcodeTargetField === 'number') {
            handleUpdateSecondaryUnitDetail(activeBarcodeTargetField, { barcode: scannedCode });
            setIsFormScannerOpen(false);
          } else {
            if (!formSubBarcodes.includes(scannedCode) && formBarcode !== scannedCode) {
              setFormSubBarcodes((prev) => [...prev, scannedCode]);
              showToast(`✓ تم مسح وإضافة الباركود الفرعي (${scannedCode}) بنجاح`);
            } else {
              showToast(`⚠️ الباركود (${scannedCode}) مضاف بالفعل للصنف`);
            }
            setIsFormScannerOpen(false);
          }
        }}
        onClose={() => setIsFormScannerOpen(false)}
      />

      {/* Camera Barcode Scanner for Filter */}
      <CameraBarcodeScanner
        isOpen={isFilterScannerOpen}
        title="مسح الباركود - تصفية البحث"
        allowContinuous={false}
        defaultContinuous={false}
        onDetected={(scannedCode) => {
          setSearchQuery(scannedCode);
          setIsFilterScannerOpen(false);
        }}
        onClose={() => setIsFilterScannerOpen(false)}
      />

      {/* Delete Item Confirmation Dialog */}
      {itemToDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4 dir-rtl">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-md w-full p-6 text-center space-y-4 animate-in fade-in zoom-in-95 duration-150">
            <div className="w-12 h-12 rounded-2xl bg-red-100 text-red-600 mx-auto flex items-center justify-center font-bold">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="space-y-1">
              <h3 className="font-bold text-base text-slate-900">تأكيد حذف الصنف</h3>
              <p className="text-xs text-slate-500">
                هل أنت تأكيد من حذف الصنف <span className="font-bold text-slate-800">({itemToDelete.name})</span> رقم <code className="font-mono text-emerald-700">({itemToDelete.code})</code>؟ لا يمكن التراجع عن هذا الإجراء.
              </p>
            </div>

            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                onClick={() => setItemToDelete(null)}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl"
              >
                إلغاء
              </button>

              <button
                onClick={handleConfirmDelete}
                className="px-5 py-2 bg-red-600 hover:bg-red-700 text-white font-bold text-xs rounded-xl shadow-md transition cursor-pointer"
              >
                تأكيد الحذف
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Category Import & Management Modal */}
      <CategoryImportModal
        isOpen={isCategoryImportModalOpen}
        onClose={() => {
          setIsCategoryImportModalOpen(false);
          refreshCategories();
        }}
        onCategoriesUpdated={refreshCategories}
      />

      {/* Units Import & Management Modal */}
      <UnitImportModal
        isOpen={isUnitImportModalOpen}
        onClose={() => {
          setIsUnitImportModalOpen(false);
          refreshCategories();
        }}
        onUnitsUpdated={refreshCategories}
      />

      {/* Screen Instructions Modal */}
      <ScreenInstructionsModal
        isOpen={isInstructionsOpen}
        onClose={() => setIsInstructionsOpen(false)}
        screenKey="definitions"
      />

    </div>
  );
};
