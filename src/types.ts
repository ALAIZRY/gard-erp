export type SyncStatus = 'pending' | 'synced' | 'conflict';

export type SyncProviderMode = 'none' | 'api' | 'firebase';

export type OutboxEntityType = 'item' | 'session' | 'branch' | 'settings';

export type OutboxOperationType = 'upsert' | 'delete' | 'batch_upsert' | 'batch_delete';

export interface SyncMetadata {
  branch_id?: string;
  client_tx_id?: string;
  sync_status?: SyncStatus;
  updated_at?: string;
}

export interface OutboxQueueEntry {
  client_tx_id: string;
  branch_id: string;
  entity_type: OutboxEntityType;
  entity_id: string;
  operation: OutboxOperationType;
  payload: any;
  sync_status: SyncStatus;
  attempts: number;
  last_error?: string;
  created_at: string;
  updated_at: string;
}

export interface SyncConflictRecord {
  id: string;
  client_tx_id: string;
  branch_id: string;
  entity_type: OutboxEntityType;
  entity_id: string;
  local_payload: any;
  remote_payload?: any;
  reason: string;
  status: 'open' | 'kept_local' | 'accepted_remote';
  created_at: string;
  resolved_at?: string;
}

export interface SyncEndpointConfig {
  syncProvider: SyncProviderMode;
  apiBaseUrl: string;
  branchId: string;
  batchSize: number;
  autoSyncEnabled: boolean;
  apiAuthToken?: string;
}

export type OperationJournalType =
  | 'item_add'
  | 'item_update'
  | 'item_delete'
  | 'item_batch_delete'
  | 'item_batch_import'
  | 'item_clear_all'
  | 'item_reset_default'
  | 'price_change'
  | 'audit_draft_save'
  | 'audit_session_complete'
  | 'audit_session_update'
  | 'audit_session_delete'
  | 'audit_sessions_batch_delete'
  | 'settings_update'
  | 'branch_update'
  | 'backup_restore'
  | 'sync_pull'
  | 'enterprise_sync'
  | 'custom';

export interface OperationJournalEntry {
  id: string;
  client_tx_id: string;
  operation_type: OperationJournalType;
  entity_type: 'item' | 'session' | 'branch' | 'settings' | 'backup' | 'journal';
  entity_id: string;
  summary: string;
  data?: any;
  user: {
    id?: string;
    name: string;
    role?: string;
  };
  device_id: string;
  branch_id: string;
  platform: 'android' | 'web';
  timestamp: string;
  sync_status: SyncStatus;
}

export interface ItemUnitDetail {
  unit: string;           // اسم الوحدة (مثل: حبة، كرتون، علبة)
  sellingPrice: number;   // سعر البيع المخصص لهذه الوحدة
  initialCost: number;    // التكلفة المخصصة لهذه الوحدة
  barcode?: string;       // الباركود المخصص لهذه الوحدة
  barcode1?: string;      // باركود بديل 1 للوحدة
  barcode2?: string;      // باركود بديل 2 للوحدة
  barcodes?: string[] | string; // باركودات إضافية للوحدة
  pack?: string;          // سعة العبوة لهذه الوحدة
}

export interface Item extends SyncMetadata {
  id: string;
  code: string;           // رقم الصنف (فريد وواحد فقط لكل صنف)
  name: string;           // اسم الصنف العربي الرئيسي
  foreignName: string;    // الاسم الأجنبي الرئيسي
  englishName?: string;   // الاسم الإنجليزي
  foreignNames?: string[] | string; // أسماء أجنبية إضافية للصنف
  scientificName?: string;// الاسم العلمي للصنف
  specs?: string;         // المواصفات
  description?: string;   // الوصف
  unit: string;           // الوحدة الأساسية
  units?: string[];       // الوحدات المربوطة بالصنف (أسماء)
  unitDetails?: ItemUnitDetail[]; // تفاصيل كل وحدة (اسم الوحدة + سعر البيع + التكلفة + باركود)
  barcode: string;        // الباركود الرئيسي
  barcode1?: string;      // الباركود البديل الأول
  barcode2?: string;      // الباركود البديل الثاني
  barcode3?: string;      // الباركود البديل الثالث
  barcodes?: string[] | string; // أرقام الباركود الإضافية للصنف
  pack: string;           // العبوه
  initialCost: number;    // التكلفة الأولية الأساسية
  price: number;          // السعر
  sellingPrice: number;   // سعر البيع الأساسي
  currentStock?: number;  // كمية المخزون الدفترية / الكمية
  quantity?: number;      // الكمية
  batchNo?: string;       // التشغيلة / رقم التشغيلة
  expiryDate?: string;    // تاريخ الانتهاء
  maxSellingPrice?: number; // أعلى سعر بيع
  minSellingPrice?: number; // أقل سعر بيع
  category?: string;      // التصنيف
  mainCategory?: string;  // المجموعة الرئيسية
  subCategory?: string;   // المجموعة الفرعية
  lastUpdated?: string;   // تاريخ آخر تحديث
}

export interface AuditRecord extends SyncMetadata {
  id: string;
  auditSessionId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  foreignName?: string;
  barcode: string;
  unit: string;           // الوحدة المختارة
  pack?: string;
  columnNo?: string;      // رقم العمود / الرف
  expiryDate: string;     // تاريخ الانتهاء
  auditedQty: number;     // كمية الجرد
  initialCost: number;    // التكلفة الأولية
  sellingPrice: number;   // سعر البيع
  totalCostValue: number; // إجمالي قيمة التكلفة = auditedQty * initialCost
  totalSellingValue: number; // إجمالي قيمة البيع = auditedQty * sellingPrice
  notes?: string;
  timestamp: string;
  createdBy?: string;      // اسم المستخدم الذي أدخل السجل
}

export interface AuditSession extends SyncMetadata {
  id: string;
  title: string;
  date: string;
  status: 'active' | 'completed';
  auditorName: string;
  records: AuditRecord[];
  notes?: string;
}

export interface ColumnMapping {
  code: string;
  name: string;
  foreignName: string;
  unit: string;
  barcode: string;
  pack: string;
  initialCost: string;
  price: string;
  sellingPrice: string;
}

export interface PriceChangeRecord {
  id: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  oldInitialCost: number;
  newInitialCost: number;
  oldSellingPrice: number;
  newSellingPrice: number;
  changedBy: string;
  changeType: 'manual_edit' | 'batch_percentage' | 'excel_import' | 'inline_edit';
  reason?: string;
  timestamp: string;
}
