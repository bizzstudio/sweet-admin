// src/pages/DeliveryNotes.jsx
//
// רשימת תעודות המשלוח ומצב החיוב שלהן. זה המסך שעונה על "מה עוד לא חויב"
// ועל "באיזו חשבונית נסגרה התעודה הזו".

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardBody,
  Input,
  Label,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHeader,
  TableRow,
} from "@windmill/react-ui";
import { Link, useLocation } from "react-router-dom";
import { FiCopy, FiDownload, FiPlus, FiPrinter, FiX } from "react-icons/fi";
import { MdOutlineReceiptLong } from "react-icons/md";
import useQueryParam from "@/hooks/useQueryParam";

import PageTitle from "@/components/Typography/PageTitle";
import ManualDeliveryNoteForm from "@/components/billing/ManualDeliveryNoteForm";
import NoteDraftsBar from "@/components/billing/NoteDraftsBar";
import { newDraftId } from "@/utils/noteDrafts";
import TableLoading from "@/components/preloader/TableLoading";
import ListPager from "@/components/table/ListPager";
import PrintNoteOffer from "@/components/billing/PrintNoteOffer";
import NotFound from "@/components/table/NotFound";
import BillingServices from "@/services/BillingServices";
import { notifyError, notifySuccess } from "@/utils/toast";
import { buildDeliveryNotesWorkbook, downloadWorkbook } from "@/utils/deliveryNotesExcel";
import useUtilsFunction from "@/hooks/useUtilsFunction";

import TableHeaderCell from "@/components/table/TableHeaderCell";
const LIMIT = 25;

const STATUS_LABELS = {
  open: { text: "ממתינה לחיוב", type: "warning" },
  billing: { text: "בתהליך חיוב", type: "neutral" },
  billed: { text: "חויבה", type: "success" },
  cancelled: { text: "בוטלה", type: "danger" },
};

const shekel = (n) =>
  Number(n || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// מפתח נגד שליחה כפולה. randomUUID אינו זמין בהקשר לא מאובטח (http בלי TLS)
const newIdempotencyKey = () =>
  globalThis.crypto?.randomUUID?.() ||
  `dup-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const DeliveryNotes = () => {
  const [notes, setNotes] = useState([]);
  // תעודה ידנית שהופקה זה עתה — מציעים להדפיס אותה בלי לחפש אותה ברשימה
  const [printOffer, setPrintOffer] = useState(null);
  const [total, setTotal] = useState(0);
  // כל הסינון והעמוד יושבים בכתובת ולא ב-state: מי שפותחת תעודה מתוך
  // "ספטמבר, עמוד 2" ולוחצת "חזרה" צריכה לנחות בדיוק שם, ולא ברשימה מאופסת
  const location = useLocation();
  const [pageParam, setPageParam] = useQueryParam("page");
  const page = Number(pageParam) || 1;
  const setPage = useCallback((p) => setPageParam(p > 1 ? String(p) : null), [setPageParam]);
  const toFirstPage = useCallback(() => setPageParam(null), [setPageParam]);
  const [status, setStatus] = useQueryParam("status");
  const [month, setMonth] = useQueryParam("month");
  const [kind, setKind] = useQueryParam("kind");
  // searchInput הוא מה שמוקלד; search הוא מה שנשלח לשרת, אחרי השהיה קצרה —
  // כדי שלא תצא בקשה על כל אות
  const [search, setSearch] = useQueryParam("q");
  const [searchInput, setSearchInput] = useState(search);
  const [loading, setLoading] = useState(true);
  // הטיוטה שפתוחה בטופס (null — הטופס סגור). כל טופס נשמר כטיוטה, וסגירה
  // מהכותרת או "השהה" משאירות אותה ברשימה להמשך (בקשת הלקוחה, 19/10/2026)
  const [building, setBuilding] = useState(null);
  // התעודה שעליה רצה כרגע פעולה — מנטרל את הכפתורים שלה בלבד, כדי
  // שלחיצה כפולה לא תיצור שתי תעודות או שתי חשבוניות
  const [working, setWorking] = useState(null);

  // סינון לפי לקוח מגיע מה-URL (קישור מכרטיס הלקוח) ולא מבורר במסך.
  // כך הקישור ניתן לשיתוף ולרענון בלי לאבד את הסינון.
  const [customerFilter, setCustomerFilter] = useQueryParam("customer");

  // מספר הבקשה האחרונה שיצאה. תשובה איטית של חיפוש קודם שחוזרת אחרי
  // החדשה לא תדרוס אותה — אחרת מוצגות תעודות של לקוח שכבר לא מחפשים
  const requestSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const res = await BillingServices.getDeliveryNotes({
        page,
        limit: LIMIT,
        status,
        month,
        kind,
        search,
        customer: customerFilter,
      });
      if (seq !== requestSeq.current) return;
      setNotes(res.notes || []);
      setTotal(res.total || 0);
      // עמוד מהכתובת שכבר לא קיים — למשל חזרה לעמוד האחרון אחרי שהמסמך
      // היחיד בו בוטל ויצא מהסינון. בלי זה: מסך ריק בלי עימוד לצאת ממנו
      const lastPage = Math.ceil((res.total || 0) / LIMIT);
      if (lastPage && page > lastPage) setPage(lastPage);
    } catch (err) {
      if (seq !== requestSeq.current) return;
      notifyError(err?.response?.data?.message || err.message);
      setNotes([]);
      setTotal(0);
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [page, setPage, status, month, kind, search, customerFilter]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const next = searchInput.trim();
    if (next === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(next);
      toFirstPage();
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput, search, toFirstPage]);

  /** "עוד אחת בדיוק כמו זו" — תעודה חדשה עם אותן שורות ואותם מחירים. */
  const duplicate = async (note) => {
    setWorking(note._id);
    try {
      const res = await BillingServices.duplicateDeliveryNote(note._id, {
        idempotencyKey: newIdempotencyKey(),
      });
      notifySuccess(res.message);
      toFirstPage();
      load();
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
    } finally {
      setWorking(null);
    }
  };

  /** הפקת חשבונית מס על התעודה עכשיו, בלי להמתין לסגירת החודש. */
  const bill = async (note) => {
    if (
      !window.confirm(
        `להפיק חשבונית מס מפורטת על תעודה ${note.number} (${note.customerSnapshot?.name || "הלקוח"})?\n\n` +
          `כל מוצר יופיע בחשבונית בשורה משלו.\n` +
          `חשבונית מס נרשמת בספרים ואי אפשר למחוק אותה — רק להוציא זיכוי.`
      )
    ) {
      return;
    }

    setWorking(note._id);
    try {
      const res = await BillingServices.billDeliveryNote(note._id);
      notifySuccess(res.message);
      load();
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
    } finally {
      setWorking(null);
    }
  };

  // ייצוא לאקסל של כל התעודות בסינון הנוכחי (לא רק העמוד המוצג), לשליחה
  // ללקוח. חודש חובה — בלעדיו זו כל ההיסטוריה
  const { globalSetting } = useUtilsFunction();
  const [exporting, setExporting] = useState(false);
  const exportExcel = async () => {
    if (!month) {
      notifyError("יש לבחור חודש חיוב לפני הייצוא");
      return;
    }
    setExporting(true);
    try {
      const res = await BillingServices.exportDeliveryNotes({
        status,
        month,
        kind,
        search,
        customer: customerFilter,
      });
      if (!res.notes?.length) {
        notifyError("אין תעודות לייצוא בסינון הזה");
        return;
      }
      const { book, fileName, count } = buildDeliveryNotesWorkbook({
        notes: res.notes,
        vatRate: res.vatRate,
        month,
        company: {
          name: globalSetting?.company_name || globalSetting?.shop_name || "",
          vatNumber: globalSetting?.vat_number || "",
        },
      });
      downloadWorkbook(book, fileName);
      notifySuccess(`יוצאו ${count} תעודות`);
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
    } finally {
      setExporting(false);
    }
  };

  // שינוי סינון מחזיר לעמוד הראשון — אחרת המשתמשת נשארת בעמוד 4 של תוצאה
  // שיש בה עמוד אחד, ורואה מסך ריק
  const changeFilter = (setter) => (e) => {
    setter(e.target.value);
    toFirstPage();
  };

  return (
    <>
      <div className="flex items-center justify-between my-6">
        <PageTitle style={{ margin: 0 }}>תעודות משלוח</PageTitle>
        <Button onClick={() => setBuilding((v) => (v ? null : newDraftId()))}>
          {building ? <FiX className="ml-2" /> : <FiPlus className="ml-2" />}
          {building ? "השהה" : "תעודה ידנית"}
        </Button>
      </div>

      <NoteDraftsBar kind="note" activeId={building} onResume={setBuilding} />

      {building && (
        <ManualDeliveryNoteForm
          key={building}
          draftId={building}
          onCancel={() => setBuilding(null)}
          onPause={() => setBuilding(null)}
          onCreated={(created) => {
            setBuilding(null);
            setPrintOffer(created || null);
            toFirstPage();
            load();
          }}
        />
      )}

      <PrintNoteOffer note={printOffer} onClose={() => setPrintOffer(null)} />

      {customerFilter && notes.length > 0 && (
        <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
          מוצגות תעודות של {notes[0].customerSnapshot?.name || "לקוח נבחר"} בלבד
        </p>
      )}

      <Card className="min-w-0 shadow-xs overflow-hidden bg-white dark:bg-gray-800 mb-5">
        <CardBody>
          <div className="flex flex-wrap items-end gap-4">
            <Label>
              <span>חיפוש</span>
              <Input
                className="mt-1"
                type="search"
                placeholder="שם לקוח, מס' לקוח, מס' תעודה או מס' חשבונית"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
              />
            </Label>

            <Label>
              <span>סטטוס</span>
              <Select className="mt-1" value={status} onChange={changeFilter(setStatus)}>
                <option value="">הכל</option>
                <option value="open">ממתינה לחיוב</option>
                <option value="billed">חויבה</option>
                <option value="cancelled">בוטלה</option>
                <option value="billing">בתהליך חיוב</option>
              </Select>
            </Label>

            <Label>
              <span>סוג</span>
              <Select className="mt-1" value={kind} onChange={changeFilter(setKind)}>
                <option value="">הכל</option>
                <option value="auto">מהזמנה</option>
                <option value="manual">ידנית (משקל בפועל)</option>
              </Select>
            </Label>

            <Label>
              <span>חודש חיוב</span>
              <Input
                className="mt-1"
                type="month"
                value={month}
                onChange={changeFilter(setMonth)}
              />
            </Label>

            <Button
              layout="outline"
              onClick={exportExcel}
              disabled={exporting}
              title={month ? "כל התעודות בסינון, כולל סכומים" : "יש לבחור חודש חיוב"}
            >
              <FiDownload className="ml-2" />
              {exporting ? "מייצא..." : "ייצוא לאקסל"}
            </Button>

            {(status || month || kind || searchInput || customerFilter) && (
              <Button
                layout="link"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                  setStatus("");
                  setMonth("");
                  setKind("");
                  setCustomerFilter(null);
                  toFirstPage();
                }}
              >
                נקה סינון
              </Button>
            )}
          </div>
        </CardBody>
      </Card>

      {/* שלד הטעינה מוצג רק כשאין מה להציג. כשכבר יש שורות, הטבלה נשארת
          במקומה (מעומעמת) בזמן הטעינה: אם היא הייתה מוסרת, רכיב העימוד היה
          נבנה מחדש, מדווח "עמוד 1", ומעבר לעמוד 2 היה קופץ מיד חזרה */}
      {loading && notes.length === 0 ? (
        <TableLoading row={10} col={9} width={160} height={20} />
      ) : notes.length === 0 ? (
        <NotFound title="לא נמצאו תעודות משלוח" />
      ) : (
        <TableContainer
          className={`mb-8 ${loading ? "opacity-50 pointer-events-none" : ""}`}
          aria-busy={loading}
        >
          <Table className="w-full whitespace-nowrap admin-table">
            <TableHeader>
              <tr>
                <TableHeaderCell>מספר</TableHeaderCell>
                <TableHeaderCell>סוג</TableHeaderCell>
                <TableHeaderCell>תאריך</TableHeaderCell>
                <TableHeaderCell>לקוח</TableHeaderCell>
                <TableHeaderCell>הזמנה</TableHeaderCell>
                <TableHeaderCell className="text-center">שורות</TableHeaderCell>
                <TableHeaderCell className="text-left">סכום לפני מע"מ</TableHeaderCell>
                <TableHeaderCell>סטטוס</TableHeaderCell>
                <TableHeaderCell>חשבונית</TableHeaderCell>
                <TableHeaderCell></TableHeaderCell>
              </tr>
            </TableHeader>
            <TableBody>
              {notes.map((note) => {
                const label = STATUS_LABELS[note.billing?.status] || STATUS_LABELS.open;
                // רק תעודה שממתינה לחיוב נצבעת: שם השאלה "הודפסה או לא" פתוחה.
                // חויבה ובוטלה כבר מסומנות בסטטוס שלהן
                const printed = Boolean(note.originalPrintedAt);
                const highlight = printed && (note.billing?.status || "open") === "open";
                return (
                  <TableRow key={note._id} className={highlight ? "row-printed" : ""}>
                    <TableCell className="font-mono font-semibold">{note.number}</TableCell>
                    <TableCell>
                      {note.kind === "manual" ? (
                        <span
                          className="text-xs text-green-700 dark:text-green-500"
                          title="הכמות בתעודה היא המשקל שנשקל בפועל"
                        >
                          ידנית
                          {note.manualReference ? ` · ${note.manualReference}` : ""}
                        </span>
                      ) : (
                        <span className="text-xs text-gray-500">מהזמנה</span>
                      )}
                    </TableCell>
                    <TableCell>
                      {note.issuedAt
                        ? new Date(note.issuedAt).toLocaleDateString("he-IL")
                        : "—"}
                    </TableCell>
                    <TableCell>{note.customerSnapshot?.name || "—"}</TableCell>
                    <TableCell>
                      {note.order ? (
                        <Link
                          to={`/order/${note.order}`}
                          className="text-blue-600 hover:underline"
                        >
                          {note.orderNumber}
                        </Link>
                      ) : (
                        note.orderNumber || "—"
                      )}
                    </TableCell>
                    <TableCell className="text-center">{note.items?.length || 0}</TableCell>
                    <TableCell className="text-left">{shekel(note.total)} ₪</TableCell>
                    <TableCell>
                      <Badge type={label.type}>{label.text}</Badge>
                      {printed && (
                        <span
                          className="mr-2 text-xs text-blue-700 dark:text-blue-300 inline-flex items-center gap-1"
                          title={`המקור הודפס ב-${new Date(note.originalPrintedAt).toLocaleString("he-IL")}`}
                        >
                          <FiPrinter /> הודפסה
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="font-mono">
                      {note.billing?.icountDocNum || "—"}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <Link
                          to={{
                            pathname: `/delivery-note/${note._id}`,
                            // לכפתור "חזרה" בתעודה — הרשימה עם הסינון שלה
                            state: { from: location.pathname + location.search },
                          }}
                          className="text-blue-600 hover:underline text-sm"
                        >
                          פתיחה
                        </Link>

                        <button
                          onClick={() => duplicate(note)}
                          disabled={working === note._id}
                          className="text-sm text-gray-600 dark:text-gray-300 hover:underline flex items-center gap-1 disabled:opacity-40"
                          title="יצירת תעודה חדשה זהה לזו"
                        >
                          <FiCopy /> העתק
                        </button>

                        {/* רק תעודה פתוחה. תעודה שחויבה כבר סגורה מול מסמך
                            מס, ותעודה מבוטלת אינה מחייבת דבר */}
                        {note.billing?.status === "open" && (
                          <button
                            onClick={() => bill(note)}
                            disabled={working === note._id}
                            className="text-sm text-blue-700 dark:text-blue-400 hover:underline flex items-center gap-1 disabled:opacity-40"
                            title="הפקת חשבונית מס מפורטת (כל מוצר בשורה) על התעודה הזו עכשיו"
                          >
                            <MdOutlineReceiptLong /> חשבונית
                          </button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          <TableFooter>
            <ListPager
              totalResults={total}
              resultsPerPage={LIMIT}
              page={page}
              onChange={setPage}
              label="ניווט בין עמודים"
            />
          </TableFooter>
        </TableContainer>
      )}
    </>
  );
};

export default DeliveryNotes;
