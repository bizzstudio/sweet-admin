// src/pages/MonthlyBilling.jsx
//
// מסך סגירת חודש. הזרימה מכוונת: קודם תצוגה מקדימה, ורק אחריה אפשר להפיק.
// חשבונית מס אינה ניתנת למחיקה, ולכן כפתור ההפקה נעול עד שנטענה תצוגה
// מקדימה ונדרש אישור מפורש בתיבת סימון.
//
// שני מצבים במסך:
//   כל הלקוחות — סגירת החודש הרגילה. אפשרית רק על חודש שהסתיים.
//   לקוח בודד  — הפקה נקודתית, גם באמצע החודש, ועם בחירה אילו תעודות
//                ייכנסו לחשבונית. מה שלא נבחר נשאר פתוח ויחויב בסגירת החודש.

import React, { useContext, useEffect, useMemo, useState } from "react";
import ReactSelect from "react-select";
import {
  Button,
  Card,
  CardBody,
  Label,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHeader,
  TableRow,
  WindmillContext,
} from "@windmill/react-ui";
import { Link } from "react-router-dom";
import { FiAlertTriangle, FiCheckCircle, FiExternalLink, FiEye, FiList } from "react-icons/fi";
import { notifyError, notifySuccess } from "@/utils/toast";

import PageTitle from "@/components/Typography/PageTitle";
import DemoModeBanner from "@/components/common/DemoModeBanner";
import BillingServices from "@/services/BillingServices";
import { pickerStyles } from "@/components/billing/CustomerPicker";

import TableHeaderCell from "@/components/table/TableHeaderCell";
const monthKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/**
 * החודשים לבחירה: החודש הנוכחי ו-12 שקדמו לו.
 *
 * החודש הנוכחי נכלל כי הפקה ללקוח בודד באמצעו היא בדיוק מה שהמסך נועד
 * לאפשר. סגירה גורפת שלו חסומה בשרת, והמסך מסביר זאת במקום.
 */
const billingMonths = () => {
  const now = new Date();
  const out = [];
  for (let i = 0; i <= 12; i++) {
    out.push(monthKey(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  }
  return out;
};

// "2026-12" ← "12/2026"
const monthLabel = (m) => String(m || "").split("-").reverse().join("/");

const shekel = (n) =>
  Number(n || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// חייב להתאים ל-MAX_ITEMS_PER_REQUEST בשרת. רשימה ארוכה מזה נדחית ב-400.
const MAX_SELECTABLE_NOTES = 500;

const shortDate = (d) =>
  d
    ? new Date(d).toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit", year: "2-digit" })
    : "—";

const MonthlyBilling = () => {
  const months = useMemo(billingMonths, []);
  const currentMonth = months[0];

  const [month, setMonth] = useState(months[1]); // ברירת מחדל: החודש שהסתיים
  const [customer, setCustomer] = useState(""); // "" = כל הלקוחות
  const [openCustomers, setOpenCustomers] = useState([]);
  const [preview, setPreview] = useState(null);
  const [selected, setSelected] = useState([]); // מזהי התעודות שסומנו
  const [selectedCredits, setSelectedCredits] = useState([]); // תעודות הזיכוי שסומנו
  // מצב ההתחלה מגיע מהשרת (BILLING_EMAIL_DOCUMENTS) ואינו מנוחש: תיבה
  // שמתחילה כבויה בזמן שהמדיניות שולחת הייתה מפסיקה את השליחה בשקט, ותיבה
  // שמתחילה דלוקה בזמן שהמדיניות כבויה הייתה מדליקה שליחה שכיבו בכוונה.
  const [emailDocument, setEmailDocument] = useState(true);
  // הערה שתודפס על החשבונית ("כיבוד אוכל חד פעמי") — ללקוח בודד בלבד
  const [remarks, setRemarks] = useState("");
  // "הכול בחשבונית אחת": ההפקה הזו בלי הפיצול שמוגדר ללקוח
  const [singleInvoice, setSingleInvoice] = useState(false);
  const [result, setResult] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [closing, setClosing] = useState(false);
  // כשהשרת מחובר לחשבון דמו הסגירה חסומה בצד השרת. בלי הבדיקה הזאת
  // הכפתור נראה זמין והלחיצה מחזירה שגיאה שנראית כמו תקלה
  const [demoMode, setDemoMode] = useState(false);
  // לאיזה חודש נרשמות תעודות חדשות. null — לא נטען, והכרטיס אינו מוצג
  const [notesMonth, setNotesMonth] = useState(null);
  const [switchingMonth, setSwitchingMonth] = useState(false);

  const { mode } = useContext(WindmillContext);
  const selectStyles = useMemo(() => pickerStyles(mode), [mode]);
  // האפשרות הראשונה היא "כל הלקוחות" (id ריק). search מחזיק רק את מספר
  // הלקוח ואת שמו: התווית כוללת גם מספר תעודות וסכום, וחיפוש "4" היה
  // מוצא כל לקוח עם ארבע תעודות.
  const customerOptions = useMemo(
    () => [
      { id: "", label: `כל הלקוחות (${openCustomers.length})`, search: "" },
      ...openCustomers.map((c) => {
        const number = String(c.customerNumber ?? "").trim();
        const name = c.name || "ללא שם";
        return {
          id: c.id,
          label: `${number ? `${number} — ` : ""}${name} (${c.noteCount} תעודות · ${shekel(
            c.netTotal
          )} ₪)`,
          search: `${number} ${name}`.toLowerCase(),
        };
      }),
    ],
    [openCustomers]
  );

  const isCurrentMonth = month === currentMonth;
  const singleCustomer = Boolean(customer);

  // סגירה גורפת של חודש שעדיין רץ חסומה בשרת. עדיף להסביר זאת לפני
  // הלחיצה מאשר להחזיר שגיאה אחרי שהתצוגה המקדימה כבר נטענה.
  // השרת מתיר אותה כשתעודות חדשות כבר מתוארכות לחודש הבא, ומודיע על כך
  // בתצוגה המקדימה (bulkCloseAllowed).
  const blockedBulkClose = isCurrentMonth && !singleCustomer && !preview?.bulkCloseAllowed;

  useEffect(() => {
    // גם מסלול הכשלון נושא את שני הערכים — מסך שלא הצליח להתחבר עדיין
    // חייב להציג את המצב הנכון ולא ברירת מחדל שהומצאה בצד הלקוח
    const apply = (s) => {
      setDemoMode(s?.demo === true);
      if (typeof s?.emailDocuments === "boolean") setEmailDocument(s.emailDocuments);
    };

    // getIcountStatus מתחבר מחדש ל-iCount; כאן נדרשים רק המצב ומדיניות
    // השליחה, ושניהם מגיעים מהסביבה
    BillingServices.getIcountMode()
      .then(apply)
      .catch((err) => apply(err?.response?.data));
  }, []);

  useEffect(() => {
    BillingServices.getNotesMonth()
      .then(setNotesMonth)
      .catch(() => setNotesMonth(null));
  }, []);

  const switchNotesMonth = async (start) => {
    const target = start ? notesMonth.nextMonth : notesMonth.currentMonth;
    if (
      !window.confirm(
        `מעכשיו כל תעודה חדשה תירשם בחודש ${monthLabel(target)}. ` +
          "תעודות שכבר קיימות לא ישתנו. להמשיך?"
      )
    ) {
      return;
    }
    setSwitchingMonth(true);
    try {
      setNotesMonth(await BillingServices.setNotesMonth(start, notesMonth.nextMonth));
      // התצוגה המקדימה נושאת את ההרשאה לסגירה גורפת, והיא השתנתה
      resetPreview();
      notifySuccess(`תעודות חדשות נרשמות בחודש ${monthLabel(target)}`);
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
    } finally {
      setSwitchingMonth(false);
    }
  };

  const resetPreview = () => {
    setPreview(null);
    setSelected([]);
    setSelectedCredits([]);
    setResult(null);
    setConfirmed(false);
    // הערה שהוקלדה ללקוח אחד לא עוברת ללקוח אחר, וגם לא ביטול הפיצול
    setRemarks("");
    setSingleInvoice(false);
  };

  // הלקוחות שיש להם תעודות פתוחות בחודש הנבחר. נטענים עם המסך ובכל
  // החלפת חודש — הבורר צריך להציג רק את מי שבאמת אפשר לחייב.
  const loadOpenCustomers = (targetMonth) =>
    BillingServices.getOpenCustomers({ month: targetMonth })
      .then((res) => res?.customers || [])
      .catch((err) => {
        notifyError(err?.response?.data?.message || err.message);
        return [];
      });

  useEffect(() => {
    let cancelled = false;

    loadOpenCustomers(month).then((list) => {
      if (cancelled) return;
      setOpenCustomers(list);
      // לקוח שנבחר ואין לו תעודות פתוחות בחודש הזה — הבחירה מתאפסת,
      // אחרת הבורר מציג שם שאינו ברשימה והתצוגה המקדימה תחזור ריקה
      setCustomer((prev) => (prev && !list.some((c) => c.id === prev) ? "" : prev));
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month]);

  const loadPreview = async () => {
    setLoading(true);
    setResult(null);
    setConfirmed(false);
    try {
      const res = await BillingServices.previewMonth({ month, customer });
      setPreview(res);
      // ברירת המחדל היא הכל מסומן. הפקה חלקית היא החריג, ולא מה שקורה
      // כשלוחצים בלי לשים לב
      setSelected((res?.results || []).flatMap((r) => (r.notes || []).map((n) => n.id)));
      // תעודת זיכוי שלא תיכנס לחשבונית נשארת לא מסומנת, עם הסיבה בשורה שלה
      setSelectedCredits(
        (res?.results || []).flatMap((r) =>
          (r.creditNotes || []).filter((c) => !c.blocked).map((c) => c.id)
        )
      );
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
      setPreview(null);
      setSelected([]);
      setSelectedCredits([]);
    } finally {
      setLoading(false);
    }
  };

  // התעודות של הלקוח הבודד. במצב "כל הלקוחות" אין בחירה נקודתית — סימון
  // תעודות בודדות מתוך עשרות לקוחות אינו פעולה שמישהו מתכוון אליה.
  const customerResult = singleCustomer ? preview?.results?.[0] : null;
  const notes = customerResult?.notes || [];
  const isSplit = Boolean(
    customerResult?.splitByCategory ||
      customerResult?.separateDisposables ||
      customerResult?.separateFruit ||
      customerResult?.separateMilk
  );
  const credits = customerResult?.creditNotes || [];

  const toggleCredit = (id) => {
    setConfirmed(false);
    setSelectedCredits((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleNote = (id) => {
    setConfirmed(false);
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleAll = () => {
    setConfirmed(false);
    setSelected((prev) =>
      notes.every((n) => prev.includes(n.id)) ? [] : notes.map((n) => n.id)
    );
  };

  const selectedNotes = notes.filter((n) => selected.includes(n.id));
  const chosenCredits = credits.filter((c) => selectedCredits.includes(c.id));
  const isPartial =
    singleCustomer && selectedNotes.length > 0 && selectedNotes.length < notes.length;

  // הסכומים הם נטו — המע"מ מתווסף ב-iCount, ולכן מוצג גם האומדן ברוטו
  // כדי שהמספר על המסך יהיה מה שהלקוח יראה על החשבונית.
  //
  // אצל לקוח בודד הסיכום מחושב מהתעודות שסומנו ולא מהתצוגה המקדימה
  // המלאה, אחרת המספר על המסך אינו מה שיופק בפועל.
  const summary = useMemo(() => {
    if (!preview) return null;

    if (!singleCustomer) {
      return {
        customers: preview.customersProcessed,
        invoices: preview.invoicesCreated,
        netTotal: (preview.results || []).reduce(
          (sum, r) => sum + r.invoices.reduce((s, i) => s + i.netTotal, 0),
          0
        ),
      };
    }

    // הסכום שיופק בפועל: שורות + משלוח - הנחה. עד 30/08/26 המשלוח וההנחה
    // לא נשלחו ל-iCount ולכן לא נספרו כאן; היום הם חלק מהחשבונית, ומספר
    // שמתעלם מהם אינו מה שהלקוח יקבל.
    const netTotal =
      selectedNotes.reduce(
        (s, n) => s + n.netTotal + (n.shippingCost || 0) - (n.discount || 0),
        0
      ) - chosenCredits.reduce((s, c) => s + c.total, 0);

    // לקוח עם פיצול לפי קטגוריה מקבל חשבונית לכל קטגוריה *דומיננטית*
    // (או, עם separateDisposables/separateFruit, חשבונית לחד פעמי ו/או
    // לפירות, וחשבונית לכל השאר).
    // invoiceCategory מגיע מהשרת ומחושב שם (dominantCategory): הקיבוץ הוא
    // ברמת התעודה ולא ברמת השורה, וספירת איחוד ה-categories הייתה מבטיחה
    // יותר חשבוניות ממה שיופקו.
    const splitCount = isSplit
      ? new Set(selectedNotes.map((n) => n.invoiceCategory || "כללי")).size
      : selectedNotes.length
        ? 1
        : 0;

    return {
      customers: selectedNotes.length ? 1 : 0,
      invoices: singleInvoice ? Math.min(splitCount, 1) : splitCount,
      // כמה היו יוצאות בלי "הכול בחשבונית אחת" — לפי זה מציגים את התיבה
      splitCount,
      netTotal,
    };
  }, [preview, singleCustomer, selectedNotes, chosenCredits, isSplit, singleInvoice]);

  // הסימון פועל רק כשיש מה לאחד; אחרי שינוי הבחירה הוא יכול להישאר דלוק
  const mergeAll = singleCustomer && singleInvoice && summary?.splitCount > 1;

  const doClose = async () => {
    // הגנה אחרונה. הכפתור אינו מוצג במצב הזה, אבל רשימה ריקה שתגיע לשרת
    // הייתה נקראת כ"אין בחירה" — כלומר חיוב של כל התעודות הפתוחות.
    if (singleCustomer && !selectedNotes.length) {
      notifyError("לא נבחרה אף תעודה להפקה");
      return;
    }

    // מעל תקרת השרת: בחירה חלקית נחסמת, כי שליחה בלי הרשימה הייתה מחייבת
    // גם את מה שלא נבחר. בחירה מלאה פשוט נשלחת בלי הרשימה — זו בדיוק
    // התנהגות סגירת החודש הרגילה, ואין מה לקבע.
    const oversized = singleCustomer && selectedNotes.length > MAX_SELECTABLE_NOTES;
    if (oversized && isPartial) {
      notifyError(
        `אפשר לבחור עד ${MAX_SELECTABLE_NOTES} תעודות בהפקה אחת. יש לצמצם את הבחירה.`
      );
      return;
    }

    setClosing(true);
    try {
      const res = await BillingServices.closeMonth({
        month,
        customer: customer || undefined,
        // אצל לקוח בודד נשלחת תמיד רשימת התעודות המדויקת שהוצגה ואושרה,
        // גם כשסומן הכל: בין התצוגה המקדימה ללחיצה יכולה להיכנס תעודה
        // חדשה (הזמנה שנקלטה, שקילה שהוקלדה), והיא הייתה נכנסת לחשבונית
        // שאיש לא ראה. הרשימה מקבעת את מה שאושר.
        // נגזר מ-selectedNotes ולא מ-selected: רק מזהים שקיימים בתצוגה
        // המקדימה שהוצגה על המסך נשלחים לחיוב
        notes: singleCustomer && !oversized ? selectedNotes.map((n) => n.id) : undefined,
        // גם כאן הרשימה המדויקת, וריקה פירושה שאף זיכוי לא נכנס. בלעדיה
        // השרת סוגר את כל תעודות הזיכוי הפתוחות של הלקוח
        creditNotes: singleCustomer ? chosenCredits.map((c) => c.id) : undefined,
        emailDocument,
        remarks: singleCustomer ? remarks : undefined,
        singleInvoice: mergeAll,
      });
      // נשמר עם התוצאה: בלעדיו חשבונית שבחרו לא לשלוח הייתה מסומנת
      // "אין מייל תקין", כאילו נכשלה השליחה
      setResult({ ...res, emailDocument });
      setPreview(null);
      setSelected([]);
      setSelectedCredits([]);
      setConfirmed(false);
      setRemarks("");
      setSingleInvoice(false);
      notifySuccess(res.message);
      // תעודות שחויבו ירדו מהרשימה — הבורר חייב לשקף זאת
      loadOpenCustomers(month).then(setOpenCustomers);
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
    } finally {
      setClosing(false);
    }
  };

  return (
    <>
      <PageTitle>סגירת חודש והפקת חשבוניות</PageTitle>

      <DemoModeBanner>
        סגירת החודש תרוץ במלואה ותפיק חשבוניות לחשבון הדמו, בלי לשלוח אותן
        לאף לקוח. החיוב נרשם בכיס נפרד — התעודות עדיין ממתינות לחיוב האמיתי,
        והסגירה האוטומטית של סוף החודש מושבתת כל עוד המצב הזה פעיל.
      </DemoModeBanner>

      {notesMonth && (
        <Card className="min-w-0 shadow-xs overflow-hidden bg-white dark:bg-gray-800 mb-5">
          <CardBody className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-semibold text-gray-800 dark:text-gray-200">
                תעודות חדשות נרשמות בחודש {monthLabel(notesMonth.notesMonth)}
              </p>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                {notesMonth.started
                  ? `תעודות חדשות מקבלות תאריך ${shortDate(notesMonth.defaultDate)}, חוץ מלקוחות שמחויבים בכל משלוח.`
                  : `ב-1 לחודש המעבר קורה לבד. אפשר לעבור מוקדם יותר, עד ${notesMonth.maxDaysAhead} ימים לפני.`}
              </p>
            </div>
            {notesMonth.started ? (
              <Button
                layout="outline"
                disabled={switchingMonth}
                onClick={() => switchNotesMonth(false)}
              >
                חזרה לחודש {monthLabel(notesMonth.currentMonth)}
              </Button>
            ) : (
              notesMonth.canStart && (
                <Button disabled={switchingMonth} onClick={() => switchNotesMonth(true)}>
                  להתחיל את חודש {monthLabel(notesMonth.nextMonth)}
                </Button>
              )
            )}
          </CardBody>
        </Card>
      )}

      <Card className="min-w-0 shadow-xs overflow-hidden bg-white dark:bg-gray-800 mb-5">
        <CardBody>
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <Label>
                <span>חודש לחיוב</span>
                <Select
                  className="mt-1"
                  value={month}
                  onChange={(e) => {
                    setMonth(e.target.value);
                    resetPreview();
                  }}
                >
                  {months.map((m) => (
                    <option key={m} value={m}>
                      {m}
                      {m === currentMonth ? " — החודש הנוכחי" : ""}
                    </option>
                  ))}
                </Select>
              </Label>
            </div>

            <div className="flex-1 min-w-64">
              {/* react-select מחוץ ל-<label>: לחיצה בתוך label מועברת לשדה
                  ומפריעה לפתיחה ולסגירה של התפריט */}
              <Label htmlFor="billing-customer">
                <span>לקוח</span>
              </Label>
              {/* בורר עם הקלדה: מאות לקוחות ברשימה אחת, ומי שמכיר את
                  הלקוח בשם או במספר מגיע אליו בלי לגלול */}
              <ReactSelect
                className="mt-1"
                inputId="billing-customer"
                value={customerOptions.find((o) => o.id === customer) || customerOptions[0]}
                onChange={(opt) => {
                  setCustomer(opt?.id || "");
                  resetPreview();
                }}
                options={customerOptions}
                getOptionValue={(o) => o.id}
                getOptionLabel={(o) => o.label}
                // כל מילה שהוקלדה צריכה להופיע, בכל סדר: "טבולה 553" מוצא
                // את "553 — טבולה קום"
                filterOption={(opt, input) =>
                  input
                    .trim()
                    .toLowerCase()
                    .split(/\s+/)
                    .every((t) => opt.data.search.includes(t))
                }
                styles={selectStyles}
                placeholder="הקלידי שם או מספר לקוח..."
                noOptionsMessage={() => "לא נמצא לקוח עם תעודות פתוחות בחודש הזה"}
                menuPortalTarget={document.body}
                menuPosition="fixed"
                menuPlacement="auto"
              />
            </div>

            <Button layout="outline" onClick={loadPreview} disabled={loading}>
              <FiEye className="ml-2" />
              {loading ? "טוען..." : "תצוגה מקדימה"}
            </Button>
          </div>

          <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">
            סגירת חודש אוספת את כל תעודות המשלוח הפתוחות של אותו חודש ומפיקה
            חשבונית מס אחת לכל לקוח. לקוח שמוגדר לו פיצול לפי קטגוריה יקבל
            חשבונית נפרדת לכל קטגוריה. בחירת לקוח מסוים מאפשרת להפיק לו
            חשבונית גם באמצע החודש, ולבחור אילו תעודות ייכנסו אליה. תעודות
            הזיכוי הפתוחות של הלקוח נסגרות בתוך החשבונית ומורידות את הסכום שלה.
          </p>

          {blockedBulkClose && (
            <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
              חודש {month} עדיין רץ. תצוגה מקדימה זמינה, אבל סגירה לכל הלקוחות
              תיפתח רק בסופו — ובלילה האחרון של החודש היא מתבצעת ממילא
              אוטומטית. להפקה עכשיו יש לבחור לקוח מסוים למעלה.
            </p>
          )}
        </CardBody>
      </Card>

      {preview && summary && (
        <>
          <Card className="min-w-0 shadow-xs overflow-hidden bg-white dark:bg-gray-800 mb-5">
            <CardBody>
              <div className="flex flex-wrap gap-8">
                <div>
                  <p className="text-xs text-gray-500">
                    {singleCustomer ? "תעודות שנבחרו" : "לקוחות לחיוב"}
                  </p>
                  <p className="text-2xl font-semibold">
                    {singleCustomer
                      ? `${selectedNotes.length} / ${notes.length}`
                      : summary.customers}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">חשבוניות שייווצרו</p>
                  <p className="text-2xl font-semibold">{summary.invoices}</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">סה"כ לפני מע"מ</p>
                  <p className="text-2xl font-semibold">{shekel(summary.netTotal)} ₪</p>
                </div>
                <div>
                  <p className="text-xs text-gray-500">אומדן כולל מע"מ</p>
                  <p className="text-2xl font-semibold text-gray-500">
                    ~{shekel(summary.netTotal * 1.18)} ₪
                  </p>
                </div>
              </div>

              {preview.failures?.length > 0 && (
                <div className="mt-4 p-3 rounded bg-red-50 dark:bg-red-900/20 text-sm">
                  <p className="font-semibold text-red-700 dark:text-red-400 flex items-center gap-2">
                    <FiAlertTriangle /> {preview.failures.length} לקוחות עם בעיה
                  </p>
                  <ul className="mt-2 list-disc pr-5 text-red-700 dark:text-red-400">
                    {preview.failures.map((f, i) => (
                      <li key={i}>
                        {f.customerName || f.customerId}: {f.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </CardBody>
          </Card>

          {/* לקוח בודד — טבלת התעודות עצמן, עם בחירה */}
          {singleCustomer && notes.length > 0 && (
            <TableContainer className="mb-5">
              <Table className="w-full whitespace-nowrap admin-table">
                <TableHeader>
                  <tr>
                    <TableHeaderCell>
                      <input
                        type="checkbox"
                        className="w-4 h-4"
                        checked={selectedNotes.length === notes.length}
                        onChange={toggleAll}
                        aria-label="בחר הכל"
                      />
                    </TableHeaderCell>
                    <TableHeaderCell>תעודה</TableHeaderCell>
                    <TableHeaderCell>סוג</TableHeaderCell>
                    <TableHeaderCell>הזמנה</TableHeaderCell>
                    <TableHeaderCell>תאריך</TableHeaderCell>
                    <TableHeaderCell>חודש חיוב</TableHeaderCell>
                    <TableHeaderCell>הערה</TableHeaderCell>
                    {isSplit && <TableHeaderCell>שייכת לחשבונית</TableHeaderCell>}
                    <TableHeaderCell className="text-left">סכום לפני מע"מ</TableHeaderCell>
                  </tr>
                </TableHeader>
                <TableBody>
                  {notes.map((n) => (
                    <TableRow key={n.id} className={selected.includes(n.id) ? "" : "opacity-50"}>
                      <TableCell>
                        <input
                          type="checkbox"
                          className="w-4 h-4"
                          checked={selected.includes(n.id)}
                          onChange={() => toggleNote(n.id)}
                          aria-label={`תעודה ${n.number}`}
                        />
                      </TableCell>
                      <TableCell className="font-mono">{n.number}</TableCell>
                      <TableCell>{n.kind === "manual" ? "ידנית" : "אוטומטית"}</TableCell>
                      <TableCell>{n.orderNumber || "—"}</TableCell>
                      <TableCell>{shortDate(n.issuedAt)}</TableCell>
                      <TableCell>{n.billingMonth || "—"}</TableCell>
                      {/* במקום מספר השורות: לפי ההערה מזהים את התעודה בסגירה */}
                      <TableCell className="whitespace-normal" title={`${n.itemCount} שורות`}>
                        {n.note || "—"}
                      </TableCell>
                      {isSplit && (
                        <TableCell className="whitespace-normal">
                          {n.invoiceCategory || "כללי"}
                          {n.categories?.length > 1 && (
                            <span className="block text-xs text-gray-500">
                              בתעודה: {n.categories.join(", ")}
                            </span>
                          )}
                        </TableCell>
                      )}
                      <TableCell className="text-left">
                        {shekel(n.netTotal + (n.shippingCost || 0) - (n.discount || 0))} ₪
                        {/* הפירוט מוצג רק כשיש מה לפרט. בלעדיו הסכום כאן
                            אינו מסתדר עם סכום השורות שבתעודה עצמה */}
                        {(n.discount > 0 || n.shippingCost > 0) && (
                          <span className="block text-xs text-gray-500">
                            שורות {shekel(n.netTotal)}
                            {n.shippingCost > 0 && ` · משלוח ${shekel(n.shippingCost)}`}
                            {n.discount > 0 && ` · הנחה ${shekel(n.discount)}`}
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                  {/* תעודות הזיכוי באותה טבלה, במינוס: הן חלק מאותה חשבונית */}
                  {credits.map((c) => (
                    <TableRow
                      key={c.id}
                      className={selectedCredits.includes(c.id) ? "" : "opacity-50"}
                    >
                      <TableCell>
                        <input
                          type="checkbox"
                          className="w-4 h-4"
                          checked={selectedCredits.includes(c.id)}
                          onChange={() => toggleCredit(c.id)}
                          aria-label={`תעודת זיכוי ${c.number}`}
                        />
                      </TableCell>
                      <TableCell className="font-mono">{c.number}</TableCell>
                      <TableCell>זיכוי</TableCell>
                      <TableCell>—</TableCell>
                      <TableCell>{shortDate(c.issuedAt)}</TableCell>
                      <TableCell>—</TableCell>
                      <TableCell className="whitespace-normal">
                        {c.note || c.reason}
                        {c.blocked && !mergeAll && (
                          <span className="block text-xs text-amber-700 dark:text-amber-400">
                            לא תיכנס לחשבונית: {c.blocked}. תישאר פתוחה לחודש הבא.
                          </span>
                        )}
                      </TableCell>
                      {isSplit && <TableCell>{c.invoiceCategory || "כללי"}</TableCell>}
                      <TableCell className="text-left text-red-600 dark:text-red-400" dir="ltr">
                        -{shekel(c.total)} ₪
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {/* כל הלקוחות — הפירוט לפי חשבונית, בלי בחירה נקודתית */}
          {!singleCustomer && preview.invoicesCreated > 0 && (
            <TableContainer className="mb-5">
              <Table className="w-full whitespace-nowrap admin-table">
                <TableHeader>
                  <tr>
                    <TableHeaderCell>לקוח</TableHeaderCell>
                    <TableHeaderCell>קטגוריה</TableHeaderCell>
                    <TableHeaderCell className="text-center">תעודות</TableHeaderCell>
                    <TableHeaderCell className="text-center">שורות</TableHeaderCell>
                    <TableHeaderCell className="text-left">הנחה / משלוח / זיכוי</TableHeaderCell>
                    <TableHeaderCell className="text-left">סכום לפני מע"מ</TableHeaderCell>
                  </tr>
                </TableHeader>
                <TableBody>
                  {preview.results.flatMap((r) =>
                    r.invoices.map((inv, idx) => (
                      <TableRow key={`${r.customerId}-${idx}`}>
                        <TableCell>{idx === 0 ? r.customerName : ""}</TableCell>
                        <TableCell>{inv.category || "—"}</TableCell>
                        <TableCell className="text-center">{inv.noteCount}</TableCell>
                        <TableCell className="text-center">
                          {inv.itemCount}
                          {/* אחרי ריכוז זו שורה לקטגוריה ולא שורה למוצר.
                              בלי הסימון הזה "3 שורות" על 12 תעודות נראה
                              כאילו משהו נעלם */}
                          {inv.summarized && inv.detailCount > inv.itemCount && (
                            <span
                              className="block text-xs text-gray-500"
                              title={`${inv.detailCount} שורות מוצרים רוכזו ל-${inv.itemCount}`}
                            >
                              מרוכז מ-{inv.detailCount}
                            </span>
                          )}
                          {inv.merged && inv.detailCount > inv.itemCount && (
                            <span
                              className="block text-xs text-gray-500"
                              title={`${inv.detailCount} שורות מוצרים אוחדו ל-${inv.itemCount}, שורה לכל מוצר`}
                            >
                              אוחד מ-{inv.detailCount}
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-left text-xs text-gray-500">
                          {inv.discount > 0 && <div>-{shekel(inv.discount)} ₪ הנחה</div>}
                          {inv.shipping > 0 && <div>+{shekel(inv.shipping)} ₪ משלוח</div>}
                          {inv.creditTotal > 0 && (
                            <div>
                              -{shekel(inv.creditTotal)} ₪ זיכוי ({inv.creditCount})
                            </div>
                          )}
                          {!inv.discount && !inv.shipping && !inv.creditTotal && "—"}
                        </TableCell>
                        <TableCell className="text-left">{shekel(inv.netTotal)} ₪</TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {summary.invoices > 0 && !blockedBulkClose && (
            <Card
              className={`min-w-0 shadow-xs overflow-hidden bg-white dark:bg-gray-800 mb-8 border-r-4 ${
                demoMode ? "border-yellow-500" : "border-red-500"
              }`}
            >
              <CardBody>
                {/* אזהרת "בלתי הפיכה" על הפקה לחשבון דמו היא אזהרה שקרית,
                    ומי שרואה אותה פעמיים מפסיק לקרוא אותה גם באמת */}
                {demoMode ? (
                  <>
                    <p className="font-semibold flex items-center gap-2 text-yellow-800 dark:text-yellow-300">
                      <FiAlertTriangle /> הפקה לחשבון הדמו
                    </p>
                    <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
                      המסמכים ייווצרו בחשבון הדמו ולא יישלחו לאף לקוח. החיוב
                      נרשם בכיס הדמו בלבד, והחיוב האמיתי של התעודות האלה עדיין
                      ממתין.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold flex items-center gap-2 text-red-700 dark:text-red-400">
                      <FiAlertTriangle /> פעולה בלתי הפיכה
                    </p>
                    <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
                      חשבונית מס אינה ניתנת למחיקה. ביטול אפשרי רק בהוצאת חשבונית
                      זיכוי, שגם היא נרשמת בספרים. ודאי שהמחירים בתעודות נכונים
                      לפני ההפקה.
                    </p>
                  </>
                )}

                {isPartial && (
                  <p className="mt-2 text-sm text-amber-700 dark:text-amber-400">
                    הפקה חלקית: {notes.length - selectedNotes.length} תעודות לא נבחרו
                    ויישארו פתוחות. הן ייכנסו לחשבונית בסגירת החודש.
                  </p>
                )}

                {singleCustomer && summary.splitCount > 1 && (
                  <label className="mt-4 flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={singleInvoice}
                      onChange={(e) => {
                        setSingleInvoice(e.target.checked);
                        setConfirmed(false);
                      }}
                      className="w-4 h-4 mt-1"
                    />
                    <span className="text-sm">
                      הכול בחשבונית אחת
                      <span className="block text-xs text-gray-500">
                        החשבוניות של הלקוח מפוצלות, והתעודות שנבחרו שייכות ל-
                        {summary.splitCount} חשבוניות (ראו בטבלה). הסימון מאחד אותן
                        בהפקה הזו בלבד, בלי לשנות את הגדרות הלקוח.
                      </span>
                    </span>
                  </label>
                )}

                {singleCustomer && (
                  <label className="mt-4 block">
                    <span className="text-sm font-medium">הערה לחשבונית (לא חובה)</span>
                    <textarea
                      value={remarks}
                      onChange={(e) => setRemarks(e.target.value)}
                      maxLength={500}
                      rows={2}
                      placeholder="למשל: כיבוד אוכל חד פעמי"
                      className="mt-1 block w-full rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 dark:text-gray-300 p-2 text-sm"
                    />
                    <span className="block text-xs text-gray-500">
                      מודפסת בחשבונית מתחת לסיכום. כשהחשבונית מפוצלת — על כל אחת מהן.
                    </span>
                  </label>
                )}

                <label className="mt-4 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={emailDocument}
                    onChange={(e) => setEmailDocument(e.target.checked)}
                    className="w-4 h-4"
                  />
                  <span className="text-sm">שלח את החשבונית ללקוח במייל מ-iCount</span>
                </label>

                <label className="mt-3 flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    className="w-4 h-4"
                  />
                  <span className="text-sm">
                    בדקתי את הרשימה למעלה ואני מאשרת הפקת {summary.invoices} חשבוניות
                    {singleCustomer ? ` על ${selectedNotes.length} תעודות` : ""}
                  </span>
                </label>

                <Button
                  className="mt-4"
                  disabled={!confirmed || closing}
                  onClick={doClose}
                >
                  {closing
                    ? "מפיק חשבוניות..."
                    : `הפק ${summary.invoices} חשבוניות${demoMode ? " (דמו)" : ""}`}
                </Button>
              </CardBody>
            </Card>
          )}

          {singleCustomer && notes.length > 0 && selectedNotes.length === 0 && (
            <Card className="mb-8">
              <CardBody>
                <p className="text-gray-600 dark:text-gray-400">
                  לא נבחרה אף תעודה — אין מה להפיק.
                </p>
              </CardBody>
            </Card>
          )}

          {preview.invoicesCreated === 0 && (
            <Card className="mb-8">
              <CardBody>
                <p className="text-gray-600 dark:text-gray-400">
                  אין תעודות משלוח פתוחות בחודש {preview.month}
                  {singleCustomer ? " ללקוח שנבחר" : ""}.
                </p>
              </CardBody>
            </Card>
          )}
        </>
      )}

      {result && (
        <Card className="min-w-0 shadow-xs overflow-hidden bg-white dark:bg-gray-800 mb-8 border-r-4 border-green-500">
          <CardBody>
            <p className="font-semibold flex items-center gap-2 text-green-700 dark:text-green-400">
              <FiCheckCircle /> {result.message}
            </p>

            {result.demo && (
              <p className="mt-2 text-sm text-yellow-800 dark:text-yellow-300">
                חשבוניות דמו — נוצרו בחשבון הדמו ולא נשלחו. הן מופיעות במסך
                החשבוניות ואפשר לרשום עליהן תשלום, אבל החיוב האמיתי לא בוצע.
              </p>
            )}

            <TableContainer className="mt-4">
              <Table className="w-full whitespace-nowrap admin-table">
                <TableHeader>
                  <tr>
                    <TableHeaderCell>לקוח</TableHeaderCell>
                    <TableHeaderCell>קטגוריה</TableHeaderCell>
                    <TableHeaderCell>מספר חשבונית</TableHeaderCell>
                    <TableHeaderCell className="text-center">תעודות</TableHeaderCell>
                    <TableHeaderCell>נשלח במייל</TableHeaderCell>
                    <TableHeaderCell></TableHeaderCell>
                  </tr>
                </TableHeader>
                <TableBody>
                  {result.results.flatMap((r) =>
                    r.invoices.map((inv, idx) => (
                      <TableRow key={`${r.customerId}-${idx}`}>
                        <TableCell>{idx === 0 ? r.customerName : ""}</TableCell>
                        <TableCell>{inv.category || "—"}</TableCell>
                        <TableCell className="font-mono">
                          {inv.docNum}
                          {inv.allocationNumber && (
                            <span className="block text-xs text-gray-500">
                              הקצאה {inv.allocationNumber}
                            </span>
                          )}
                          {inv.allocationError && (
                            <span className="block text-xs text-red-600" title={inv.allocationError}>
                              חסר מספר הקצאה
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          {inv.noteCount}
                          {inv.creditNotes?.length > 0 && (
                            <span className="block text-xs text-gray-500">
                              + {inv.creditNotes.length} זיכויים
                            </span>
                          )}
                        </TableCell>
                        {/* חשבונית שלא נשלחה קיימת רק ב-iCount והלקוח אינו
                            יודע עליה. זו השורה היחידה שבה רואים את זה. */}
                        <TableCell className="text-xs">
                          {inv.emailedTo ? (
                            <span className="text-green-700 dark:text-green-400">
                              {inv.emailedTo}
                            </span>
                          ) : result.emailDocument === false ? (
                            <span className="text-gray-600 dark:text-gray-400">
                              לא נשלח — לפי בחירתך
                            </span>
                          ) : (
                            <span className="text-red-600 dark:text-red-400">
                              לא נשלח — אין מייל תקין
                            </span>
                          )}
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            {inv.url && (
                              <a
                                href={inv.url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-blue-600 hover:underline flex items-center gap-1"
                              >
                                צפייה <FiExternalLink />
                              </a>
                            )}
                            {/* הנספח של החשבונית — טבלת התעודות שהיא סגרה, עם
                                ההערה של כל תעודה. ישר מסגירת החודש, בלי לחפש
                                את החשבונית ברשימה (בקשת המנהלת, 28/10/2026) */}
                            {inv.docNum && (
                              <Link
                                to={(loc) => ({
                                  pathname: `/invoice-summary/${encodeURIComponent(inv.docNum)}`,
                                  state: { from: loc.pathname + loc.search },
                                })}
                                className="text-blue-600 hover:underline flex items-center gap-1"
                              >
                                <FiList /> ריכוז תעודות
                              </Link>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </TableContainer>

            {result.failures?.length > 0 && (
              <div className="mt-4 p-3 rounded bg-red-50 dark:bg-red-900/20 text-sm">
                <p className="font-semibold text-red-700 dark:text-red-400">
                  {result.failures.length} לקוחות נכשלו — התעודות שלהם נשארו פתוחות
                </p>
                <ul className="mt-2 list-disc pr-5 text-red-700 dark:text-red-400">
                  {result.failures.map((f, i) => (
                    <li key={i}>
                      {f.customerName || f.customerId}: {f.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </CardBody>
        </Card>
      )}
    </>
  );
};

export default MonthlyBilling;
