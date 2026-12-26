import React, { useEffect } from 'react';
import {
  X,
  BookOpen,
  CheckCircle2,
  AlertTriangle,
  Lightbulb,
  Package,
  Layers,
  Search,
  ClipboardList,
  BarChart3,
  Settings,
  Hash,
  Barcode,
  Sparkles
} from 'lucide-react';
import { useBackButtonClose } from '../hooks/useBackButtonClose';

export type ScreenInstructionKey = 'catalog' | 'definitions' | 'inquiry' | 'audit' | 'reports' | 'import';

interface ScreenInstructionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  screenKey: ScreenInstructionKey;
}

interface ScreenGuideContent {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  badge: string;
  purpose: string;
  steps: Array<{ title: string; desc: string }>;
  rules: string[];
  tips: string[];
}

const GUIDES: Record<ScreenInstructionKey, ScreenGuideContent> = {
  catalog: {
    title: 'دليل شاشة الكتالوج والمخزون',
    subtitle: 'استعراض وإدارة سجلات الأصناف والمخزون والأسعار',
    icon: <Package className="w-5 h-5 text-emerald-400" />,
    badge: 'الكتالوج والمخزون',
    purpose: 'تتيح لك هذه الشاشة استعراض كافة الأصناف المسجلة، مراقبة إجمالي التكاليف وأسعار البيع، البحث السريع بالباركود أو الاسم، وإجراء التعديلات والحذف الجماعي.',
    steps: [
      {
        title: '1. البحث والتصفية الفورية',
        desc: 'استخدم مربع البحث بالأعلى للبحث برقم الصنف، الاسم، أو مسح الباركود بالكاميرا، أو فلتر حسب المجموعة لتضييق النتائج.'
      },
      {
        title: '2. التعديل السريع للأسعار',
        desc: 'يمكنك تعديل سعر البيع والتكلفة مباشرة من الجدول أو النقر على زر التعديل لفتح نموذج الصنف الكامل.'
      },
      {
        title: '3. تحديد الأصناف والإجراءات الجماعية',
        desc: 'استخدم مربعات الاختيار لتحديد عدة أصناف في الصفحة أو كافة النتائج المفلترة لحذفها أو معالجتها دفعة واحدة.'
      },
      {
        title: '4. تصدير وطباعة كشف المخزون',
        desc: 'اضغط على زر "تصدير Excel" لتنزيل ملف جدول البيانات أو زر "طباعة" لإصدار كشف رسمي بالترويسة المعتمدة.'
      }
    ],
    rules: [
      'عدم تكرار رقم الصنف: كل صنف يجب أن يحمل رقماً فريداً غير مكرر مع أي صنف آخر.',
      'عدم استخدام الأحرف في رقم الصنف: رقم الصنف يتكون من أرقام فقط (0-9) ويمنع إدخال الحروف العربية أو الإنجليزية.',
      'عدم تكرار الباركود: يمنع استخدام نفس رقم الباركود لأكثر من صنف في قاعدة البيانات.'
    ],
    tips: [
      'يمكنك النقر على عناوين الأعمدة (الاسم، التكلفة، البيع، الباركود) لترتيب الجدول تصاعدياً أو تنازلياً.',
      'زر مسح الباركود بالكاميرا يقوم الآن بالالتقاط الفوري المباشر ويغلق تلقائياً بمجرد قراءة الصنف.'
    ]
  },
  definitions: {
    title: 'دليل شاشة تعريف الأصناف',
    subtitle: 'إضافة وتعريف الأصناف الجديدة وفق الخطوات الـ 8 المعتمدة',
    icon: <Layers className="w-5 h-5 text-emerald-400" />,
    badge: 'تعريف الأصناف',
    purpose: 'الشاشة المخصصة لبناء قاعدة بيانات الأصناف وفق التسلسل الهيكلي الدقيق المعتمد في أنظمة إدارة الصيدليات والمخازن.',
    steps: [
      {
        title: 'الخطوة 1: اختيار المجموعة الرئيسية',
        desc: 'ابحث برقم أو اسم المجموعة الرئيسية (مثال: أدوية ومعالجة، مستلزمات طبية، تجميل وعناية).'
      },
      {
        title: 'الخطوة 2: اختيار المجموعة الفرعية',
        desc: 'تحديد التصنيف الفرعي التابع للمجموعة الرئيسية المختارة لتنظيم الصنف داخل رفوف وتصنيفات المنشأة.'
      },
      {
        title: 'الخطوة 3: رقم الصنف (أرقام فقط)',
        desc: 'يتولد رقم الصنف تلقائياً بنظام هرمي تسلسلي مكون من أرقام فقط، مع إمكانية تعديله يدوياً بشرط أن يكون أرقاماً بحتة وغير مكرر.'
      },
      {
        title: 'الخطوة 4 و 5: الاسم بالعربية والاسم الأجنبي',
        desc: 'إدخال الاسم التجاري بالعربية بدقة، والاسم الأجنبي/الإنجليزي المطابق لتسهيل البحث باللغتين.'
      },
      {
        title: 'الخطوة 6: مواصفات الصنف والاسم العلمي',
        desc: 'تسجيل المادة الفعالة، العيار، أو أي مواصفات صيدلانية وفنية خاصة بالصنف.'
      },
      {
        title: 'الخطوة 7: وحدات القياس والتسعير',
        desc: 'تعيين الوحدة الأساسية (حبة) وأسعارها وتكلفتها، ثم إضافة وحدات القياس الأخرى (باكت، كرتون) ومعامل العبوة لكل وحدة.'
      },
      {
        title: 'الخطوة 8: الباركودات المتعددة',
        desc: 'مسح أو كتابة الباركود الرئيسي وباقي الباركودات البديلة، مع التأكد من عدم استخدام باركود مسجل لصنف آخر.'
      }
    ],
    rules: [
      'شرط صارم: يمنع استخدام الأحرف في رقم الصنف (أرقام فقط 0-9).',
      'شرط صارم: يمنع تكرار رقم الصنف نهائياً عبر كافة سجلات النظام.',
      'شرط صارم: يمنع تكرار رقم الباركود بين الأصناف، ولا يجوز تكرار نفس الباركود بين وحدات مختلفة لنفس الصنف.'
    ],
    tips: [
      'عند اختيار المجموعة الرئيسية والفرعية، اضغط زر "تحديث الرقم" لإعادة احتساب الرقم التسلسلي التلقائي الرقمي.',
      'يمكنك مسح باركود كل وحدة قياس بكاميرا الجوال مباشرة أثناء تعبئة جدول الوحدات.'
    ]
  },
  inquiry: {
    title: 'دليل شاشة الاستعلام والباركود',
    subtitle: 'البحث الفوري واستعراض كرت الصنف الشامل ومواقع الجرد',
    icon: <Search className="w-5 h-5 text-emerald-400" />,
    badge: 'الاستعلام والباركود',
    purpose: 'شاشة مخصصة للكاشير وموظفي المخزن للاستعلام السريع واللحظي عن أي صنف بواسطة قارئ الباركود أو الكاميرا أو الاسم ومعرفة كافة أسعاره وأماكن تواجده في الأعمدة والرفوف.',
    steps: [
      {
        title: '1. مسح الباركود أو إدخال الاسم',
        desc: 'وجه قارئ الباركود السلكي أو اضغط زر "مسح باركود كاميرا"؛ يتم التقاط الباركود فورياً وإغلاق الماسح تلقائياً وعرض الصنف في أقل من ثانية.'
      },
      {
        title: '2. كرت الصنف الشامل',
        desc: 'يعرض الكرت أسعار البيع والتكلفة لكافة الوحدات، نسبة الربح، الباركودات البديلة، والمواصفات.'
      },
      {
        title: '3. تفاصيل الجرد وتوزيع الأعمدة والرفوف',
        desc: 'استعرض في أسفل البطاقة سجل كافة عمليات الجرد السابقة للصنف، الكميات المجرودة في كل عمود/رف، واسم الجارد، وتواريخ الصلاحية.'
      },
      {
        title: '4. التعديل المباشر من الاستعلام',
        desc: 'يمكن لحاملي الصلاحية الضغط على زر "تعديل الصنف" لتحديث الأسعار أو الباركود مباشرة دون مغادرة شاشة الاستعلام.'
      }
    ],
    rules: [
      'الماسح مضبوط على نظام المسح الفردي المباشر: يلتقط الصنف ثم يغلق تلقائياً لتسهيل الاستعلام.',
      'عند تعديل بيانات الصنف من شاشة الاستعلام، يُشترط خلو رقم الصنف من الأحرف وعدم تكرار الباركود.'
    ],
    tips: [
      'اضغط على زر النسخ بجانب أي باركود أو رقم صنف لنسخه للحافظة بلمسة واحدة.',
      'اضغط على زر "طباعة كرت الصنف" لإصدار بطاقة بيانات ورقية أو ملصق باركود للصنف.'
    ]
  },
  audit: {
    title: 'دليل شاشة الجرد الميداني',
    subtitle: 'إجراء وحفظ جلسات الجرد بدون اتصال بالإنترنت',
    icon: <ClipboardList className="w-5 h-5 text-emerald-400" />,
    badge: 'الجرد الميداني',
    purpose: 'إدارة عمليات الجرد الفعلي للمخزون داخل الصيدلية والمستودع، وتسجيل الكميات على مستوى العمود والرف ووحدة القياس بدون نت مع حفظ فوري محلي 100%.',
    steps: [
      {
        title: '1. بدء جلسة الجرد وتحديد العمود',
        desc: 'اختر جلسة مفتوحة أو افتح جلسة جديدة، وسجل اسم الجارد ورقم العمود/الرف الذي تقوم بجرده حالياً.'
      },
      {
        title: '2. البحث عن الصنف أو مسح الباركود',
        desc: 'امسح باركود العلبة بالماسح أو اكتب اسم/رقم الصنف في شريط البحث للوصول إليه فوراً.'
      },
      {
        title: '3. تسجيل الكمية ووحدة القياس',
        desc: 'أدخل العدد الفعلي الموجود على الرف، وحدد وحدة القياس (حبة، شريط، باكت، كرتون).'
      },
      {
        title: '4. تدوين الصلاحية والتشغيلة (اختياري)',
        desc: 'سجل تاريخ انتهاء الصلاحية ورقم التشغيلة لمتابعة الرواكد والتواريخ القريبة.'
      },
      {
        title: '5. اعتماد وترحيل الجلسة',
        desc: 'بعد الانتهاء من جرد كافة الرفوف، اضغط "اعتماد الجلسة" لحفظها ونقلها إلى التقارير والتحليلات المالية.'
      }
    ],
    rules: [
      'جميع الحركات تسجل محلياً في ذاكرة الهاتف وتعمل بالكامل بدون الحاجة لشبكة إنترنت.',
      'إذا لم تجد الصنف أثناء الجرد، تأكد من تعريفه في شاشة تعريف الأصناف أولاً.'
    ],
    tips: [
      'يمكنك تعديل كمية أي بند تم جرده بالضغط على أيقونة القلم في جدول سجلات الجرد الحالية.',
      'استخدم تصفية "أعمدة الجرد" لمعاينة الكميات المحصورة في كل عمود على حدة قبل الاعتماد.'
    ]
  },
  reports: {
    title: 'دليل شاشة التقارير المالية والتحليلية',
    subtitle: 'استعراض جلسات الجرد المعتمدة، كشف الأصناف الصفرية، وتحليل الفروقات والطباعة',
    icon: <BarChart3 className="w-5 h-5 text-emerald-400" />,
    badge: 'التقارير المالية',
    purpose: 'استخراج النتائج الختامية لعمليات الجرد، مطابقة المخزون الدفتري مع الجرد الفعلي، كشف المجرودات التي تكلفتها أو سعرها صفراً لتصحيحها، احتساب القيمة المالية بالتكلفة وسعر البيع، وطباعة التقارير الرسمية.',
    steps: [
      {
        title: '1. استعراض الجلسات المعتمدة',
        desc: 'تصفح قائمة الجلسات مع إجمالي القطع، التكلفة الإجمالية، وسعر البيع الإجمالي وتاريخ الجرد.'
      },
      {
        title: '2. كشف المجرودات الصفرية (تكلفة أو سعر = 0)',
        desc: 'انتقل لتبويب "كشف المجرودات الصفرية" لحصر وتدقيق كافة الأصناف التي تم جردها وكانت تكلفتها أو سعر بيعها صفراً، مع إمكانية تصحيح الأسعار فورياً، وتصدير إكسل وطباعة كشف رسمي معتمد.'
      },
      {
        title: '3. تقرير الجرد التفصيلي بالعمود',
        desc: 'انقر على أي جلسة لعرض كافة بنودها مرتبة حسب رقم العمود، مع إمكانية التصفية حسب عمود محدد وتعديل السجلات.'
      },
      {
        title: '4. تقرير الصلاحيات القريبة والمنتهية',
        desc: 'انتقل لتبويب "الصلاحيات" لمشاهدة الأصناف المجرودة ذات الصلاحية القريبة أو المنتهية لتداركها.'
      },
      {
        title: '5. التصدير والطباعة الشاملة',
        desc: 'تصدير أي كشف أو جلسة إلى Excel بضغطة زر، أو طباعة التقرير الرسمي الشامل بترويسة صيدلية راما وشعارها.'
      }
    ],
    rules: [
      'الجلسات المعتمدة محمية، ولا يمكن حذفها إلا بواسطة المستخدمين الذين يملكون صلاحية الحذف الإداري.',
      'التقارير تدعم الطباعة المباشرة على طابعات الشبكة وطابعات البلوتوث وتوليد ملفات PDF.',
      'كشف المجرودات الصفرية يتيح تصحيح السعر والتكلفة مباشرة في الجلسة وفي بطاقة الصنف بالكتالوج الرئيسي بلمسة واحدة.'
    ],
    tips: [
      'استخدم زر "طباعة كشف الأصناف الصفرية" لإصدار محضر رسمي بتوقيعات القائم بالجرد وأمين المستودع والإدارة.',
      'استخدم زر "طباعة تقرير الجرد الكامل" لدمج جميع الجلسات في وثيقة جرد موحدة وشاملة.',
      'يمكنك إعادة فتح جلسة مغلقة (Reopen) لإجراء تعديل عليها إن توفرت لديك الصلاحية.'
    ]
  },
  import: {
    title: 'دليل شاشة الضبط والتهيئة',
    subtitle: 'استيراد إكسل، النسخ الاحتياطي، وإدارة المستخدمين والترويسة',
    icon: <Settings className="w-5 h-5 text-emerald-400" />,
    badge: 'الضبط والتهيئة',
    purpose: 'إدارة الإعدادات العامة للنظام، استيراد وتصدير قاعدة البيانات من وإلى Excel، عمل نسخ احتياطية شاملة، وضبط الترويسة وصلاحيات المستخدمين.',
    steps: [
      {
        title: '1. استيراد الأصناف من ملف Excel',
        desc: 'حمل نموذج الإكسل المعتمد، وقم بتعبئة بيانات الأصناف (رقم الصنف، الاسم، الباركود، الوحدات، الأسعار)، ثم ارفعه للنظام.'
      },
      {
        title: '2. التحقق التلقائي من البيانات المستوردة',
        desc: 'يقوم النظام آلياً بفحص ملف الإكسل للتأكد من خلو رقم الصنف من الأحرف وعدم وجود أرقام أصناف أو باركودات مكررة.'
      },
      {
        title: '3. الربط بملف تخزين محلي والنسخ الاحتياطي',
        desc: 'اربط التطبيق بملف JSON محلي على جهازك أو حدد مسار ملف على القرص ليتم حفظ كافة البيانات داخله تلقائياً عند كل تعديل، مع إمكانية التصدير والاستعادة في أي وقت.'
      },
      {
        title: '4. بيانات الترويسة والمخزن',
        desc: 'تخصيص اسم المنشأة، الهاتف، العنوان، السجل التجاري، وشعار الصيدلية الظاهر في ترويسة التقارير المطبوعة.'
      },
      {
        title: '5. إدارة المستخدمين والصلاحيات',
        desc: 'إنشاء حسابات المستخدمين (مدير، جارد، مستعلم) وتعيين الصلاحيات المخصصة لكل حساب.'
      }
    ],
    rules: [
      'قاعدة البيانات مخزنة محلياً بالكامل على المتصفح/الجهاز، ويمكن ربطها بملف تخزين محلي للحفظ الفوري المستمر داخله.',
      'أي صنف في ملف الإكسل يحتوي على أحرف في رقم الصنف أو باركود مكرر يتم استبعاده وتنبيه المستخدم لتصحيحه.'
    ],
    tips: [
      'من تبويب "النسخ الاحتياطي والنظام"، يمكنك إنشاء أو ربط ملف محلي (.json) ليحفظ التطبيق بداخله تلقائياً كل حركة جرد أو تعديل صنف.',
      'في حال رغبتك بالبدء من الصفر، يمكنك استخدام زر "إعادة تعيين البيانات" بعد أخذ نسخة احتياطية.'
    ]
  }
};

export const ScreenInstructionsModal: React.FC<ScreenInstructionsModalProps> = ({
  isOpen,
  onClose,
  screenKey
}) => {
  useBackButtonClose(isOpen, onClose);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const guide = GUIDES[screenKey] || GUIDES.catalog;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-3 sm:p-5 dir-rtl animate-in fade-in duration-200">
      <div className="bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 max-w-2xl w-full overflow-hidden flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200 text-slate-800 dark:text-slate-100">
        
        {/* Modal Header */}
        <div className="bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-950 text-white p-4 sm:p-5 flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0 shadow-xs">
              <BookOpen className="w-5 h-5 text-emerald-400" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-black text-sm sm:text-base text-white">{guide.title}</h3>
                <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 px-2 py-0.5 rounded-full font-bold">
                  {guide.badge}
                </span>
              </div>
              <p className="text-xs text-slate-300 mt-0.5">{guide.subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition cursor-pointer"
            title="إغلاق التعليمات"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 text-xs font-medium leading-relaxed">
          
          {/* Section 1: الهدف من الشاشة */}
          <div className="bg-emerald-50/70 dark:bg-emerald-950/30 p-3.5 sm:p-4 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/50 space-y-1.5">
            <h4 className="font-black text-emerald-900 dark:text-emerald-300 text-xs sm:text-sm flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>الهدف من هذه الشاشة:</span>
            </h4>
            <p className="text-slate-700 dark:text-slate-300 leading-normal">
              {guide.purpose}
            </p>
          </div>

          {/* Section 2: القواعد والإرشادات الإلزامية */}
          <div className="bg-amber-50/80 dark:bg-amber-950/30 p-3.5 sm:p-4 rounded-2xl border border-amber-200/80 dark:border-amber-800/50 space-y-2">
            <h4 className="font-black text-amber-900 dark:text-amber-300 text-xs sm:text-sm flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>شروط وقواعد نظامية هامة:</span>
            </h4>
            <ul className="space-y-1.5 text-slate-800 dark:text-slate-200">
              {guide.rules.map((rule, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span className="font-bold text-[11px] sm:text-xs">{rule}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Section 3: خطوات الاستخدام */}
          <div className="space-y-3">
            <h4 className="font-black text-slate-900 dark:text-white text-xs sm:text-sm flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>طريقة وخطوات الاستخدام:</span>
            </h4>
            <div className="space-y-2.5">
              {guide.steps.map((st, idx) => (
                <div
                  key={idx}
                  className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-200/80 dark:border-slate-700/60 space-y-1"
                >
                  <div className="font-black text-slate-900 dark:text-emerald-400 text-xs flex items-center gap-1.5">
                    <span className="w-5 h-5 rounded-md bg-emerald-500 text-slate-950 flex items-center justify-center text-[10px] font-black shrink-0">
                      {idx + 1}
                    </span>
                    <span>{st.title}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 text-[11px] sm:text-xs pr-6">
                    {st.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Section 4: نصائح وميزات ذكية */}
          {guide.tips.length > 0 && (
            <div className="bg-sky-50/70 dark:bg-sky-950/30 p-3.5 sm:p-4 rounded-2xl border border-sky-200/80 dark:border-sky-800/50 space-y-2">
              <h4 className="font-black text-sky-900 dark:text-sky-300 text-xs sm:text-sm flex items-center gap-2">
                <Lightbulb className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>نصائح وتلميحات سريعة:</span>
              </h4>
              <ul className="space-y-1 text-slate-700 dark:text-slate-300 text-[11px] sm:text-xs">
                {guide.tips.map((tip, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="text-sky-500 font-bold">•</span>
                    <span>{tip}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

        </div>

        {/* Modal Footer */}
        <div className="p-3 sm:p-4 bg-slate-50 dark:bg-slate-800/80 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-bold">
            <Hash className="w-3.5 h-3.5 text-emerald-600" />
            <span>نظام أرقام الأصناف: أرقام بحتة بدون أحرف</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white dark:bg-emerald-600 dark:hover:bg-emerald-500 font-black text-xs rounded-xl shadow-sm transition cursor-pointer"
          >
            فهمت التعليمات (إغلاق)
          </button>
        </div>

      </div>
    </div>
  );
};
