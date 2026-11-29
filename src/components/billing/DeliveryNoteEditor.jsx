// src/components/billing/DeliveryNoteEditor.jsx
//
// עריכת תעודת משלוח שעדיין לא חויבה.
//
// המקרה: התעודה יצאה, ומתברר שצריך לתקן — כמות שנמסרה בפועל, שורה
// שנוספה, מחיר שסוכם אחרת. עד עכשיו הדרך היחידה הייתה לבטל ולהקליד מחדש,
// כלומר מספר תעודה חדש ללקוח על אותו משלוח.
//
// המחירים נטענים כמו שהם ולא מתומחרים מחדש: התעודה היא צילום מצב, ומחירון
// שהתעדכן בינתיים אינו אמור לשנות משלוח שכבר יצא. שינוי מחיר נעשה ביד.
//
// הכיוון ההפוך כן קיים (13/10/2026): מחיר ששונה כאן נשמר תמיד גם במחירון,
// כדי שיתפוס בתעודה הבאה. בלי בחירה — בקשת המנהל ("לתמיד, אפשר לשנות
// במחירון אחר כך"). מוצר שמתומחר מהמחירון הקבוצתי מתעדכן שם, לכל לקוחות
// הקבוצה; כל השאר במחירון הפרטי של הלקוח.
//
// תעודה שחויבה אינה מגיעה לכאן — השרת חוסם אותה, והמסך לא מציג את הכפתור.
// התיקון שם עובר דרך זיכוי, שמחזיר את התעודה למצב פתוח.
//
// ⚠️ תעודה שנערכה מסומנת manuallyEdited, והסנכרון מההזמנה מפסיק לגעת בה.
//    בלי זה עריכה של ההזמנה הייתה מוחקת בשקט את מה שתוקן כאן.

import React, { useMemo, useState } from "react";
import {
  Button,
  Card,
  CardBody,
  Input,
  Label,
} from "@windmill/react-ui";
import { FiAlertTriangle, FiPlus, FiTrash2 } from "react-icons/fi";

import ProductPicker from "@/components/billing/ProductPicker";
import CustomerPicker from "@/components/billing/CustomerPicker";
import CatalogScopeToggle from "@/components/billing/CatalogScopeToggle";
import BarcodeInput from "@/components/billing/BarcodeInput";
import ExpectedPrice, { isPriceListSource, useExpectedPrices } from "@/components/billing/ExpectedPrice";
import BillingServices from "@/services/BillingServices";
import CustomerPriceListServices from "@/services/CustomerPriceListServices";
import useCustomerKnownSkus from "@/hooks/useCustomerKnownSkus";
import useRowEntryKeys from "@/hooks/useRowEntryKeys";
import { notifyError, notifySuccess } from "@/utils/toast";

const shekel = (n) =>
  Number(n || 0).toLocaleString("he-IL", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const dayValue = (d) =>
  d
    ? new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" })
    : new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });

/**
 * @param {object}   note      - התעודה כפי שחזרה מהשרת
 * @param {function} onSaved   - נקרא עם התעודה המעודכנת
 * @param {function} onCancel
 */
const DeliveryNoteEditor = ({ note, onSaved, onCancel }) => {
  const [rows, setRows] = useState(() =>
    // שורות הפיקדון נערכות ברשימה נפרדת למטה: השרת מחשב אותן לפי המשקאות,
    // אלא אם נקבעה להן כמות ביד (sweet-backend/lib/billing/deposits.js)
    (note.items || []).filter((i) => !i.isDeposit).map((i) => ({
      sku: String(i.sku || ""),
      name: i.name,
      barcode: i.barcode || "",
      quantity: String(i.quantity ?? ""),
      unitPrice: String(i.unitPrice ?? ""),
      // המוצר והמחיר כפי שהיו על התעודה — לפיהם נקבע אם המחיר שונה
      originalSku: String(i.sku || ""),
      originalPrice: Number(i.unitPrice),
      // שורה שהגיעה מהתעודה עצמה. ההבחנה נחוצה כדי לא לאבד שורה בשקט:
      // שורת מק"ט ריקה שנוספה עכשיו היא סתם שורה שלא מולאה, אבל שורה
      // *מהתעודה* בלי מק"ט (יכולה להיווצר מהזמנה שנקלטה בלי מק"ט) הייתה
      // נופלת מהסינון ונעלמת מהתעודה בשמירה.
      fromNote: true,
    }))
  );
  // שורה אחת לכל מוצר פיקדון. manual = הכמות נקבעה ביד וגוברת על החישוב;
  // פיקדון שנקבע ל-0 אינו בשורות התעודה ומגיע רק מ-depositOverrides.
  const [deposits, setDeposits] = useState(() => {
    const byProduct = new Map();
    for (const i of note.items || []) {
      if (!i.isDeposit || !i.productId) continue;
      const id = String(i.productId);
      const d = byProduct.get(id) || {
        id,
        sku: String(i.sku || ""),
        name: i.name,
        quantity: 0,
        unitPrice: Number(i.unitPrice) || 0,
      };
      d.quantity += Number(i.quantity) || 0;
      byProduct.set(id, d);
    }
    for (const o of note.depositOverrides || []) {
      const id = String(o.product);
      const d = byProduct.get(id) || { id, sku: String(o.sku || ""), name: o.name || "פיקדון" };
      byProduct.set(id, { ...d, quantity: Number(o.quantity) || 0, manual: true });
    }
    return [...byProduct.values()].map((d) => ({
      ...d,
      manual: Boolean(d.manual),
      quantity: String(Number(Number(d.quantity).toFixed(3))),
    })).map((d) => ({ ...d, autoQuantity: d.manual ? null : d.quantity }));
  });

  const updateDeposit = (id, patch) =>
    setDeposits((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));

  const badDeposits = deposits.filter(
    (d) => d.manual && (String(d.quantity).trim() === "" || !(Number(d.quantity) >= 0))
  );
  const [issuedAt, setIssuedAt] = useState(dayValue(note.issuedAt));
  const [manualReference, setManualReference] = useState(note.manualReference || "");
  const [notes, setNotes] = useState(note.notes || "");
  const [shippingCost, setShippingCost] = useState(String(note.shippingCost ?? 0));

  // ההנחה שבשדה היא זו שהוקלדה, בלי החלק שאחוז ההנחה הקבוע של הלקוח יצר.
  // השרת מוסיף אותו בעצמו, ובלי ההפרדה כל שמירה הייתה מוסיפה אותו שוב.
  const [discount, setDiscount] = useState(
    String(
      Math.max(0, Number((Number(note.discount || 0) - Number(note.customerDiscount || 0)).toFixed(2)))
    )
  );
  const [saving, setSaving] = useState(false);

  // כמו בטופס התעודה הידנית: הבורר מציג רק מוצרים שהלקוח קנה או שבמחירון שלו,
  // ו"כל הקטלוג" פותח את השאר. שדה הלקוח מגיע כמזהה או כאובייקט מאוכלס.
  //
  // הלקוח ניתן להחלפה (26/10/2026) — תעודה שיצאה על סניף אחד של רשת וצריכה
  // להיות על סניף אחר. מכאן והלאה הכול (מוצרים מוכרים, מחירון, שמירת מחיר)
  // הולך לפי הלקוח שנבחר, כי הוא זה שיחויב.
  const originalCustomerId = String(note.customer?._id || note.customer || "");
  const [customerId, setCustomerId] = useState(originalCustomerId);
  const customerChanged = customerId !== originalCustomerId;
  const knownSkus = useCustomerKnownSkus(customerId);
  const [wholeCatalog, setWholeCatalog] = useState(false);
  const pickerSkus = wholeCatalog ? null : knownSkus;

  const updateRow = (index, field, value) =>
    setRows((prev) =>
      prev.map((r, i) => {
        if (i !== index) return r;
        const next = { ...r, [field]: value };
        // כמו בטופס הידני: מוצר שהוחלף בשורה אינו יורש את המחיר של קודמו,
        // אחרת המחיר היה נכנס גם למחירון של המוצר החדש. שדה ריק מתומחר
        // בשרת מהמחירון
        if (field === "sku" && r.sku?.trim() && value !== r.sku) next.unitPrice = "";
        // מוצר שנבחר בשורה בלי כמות מקבל 1 (בקשת הלקוחה, 19/10/2026). הערך
        // מסומן כשהמיקוד עובר לשדה, ולכן הקלדה מחליפה אותו
        if (field === "sku" && value && String(r.quantity ?? "").trim() === "") next.quantity = "1";
        return next;
      })
    );

  const emptyRow = () => ({ sku: "", name: "", barcode: "", quantity: "", unitPrice: "", fromNote: false });

  // מחיר ששונה: הוקלד מחיר, והוא אינו המחיר שהיה על התעודה לאותו מוצר.
  // שורה חדשה עם מחיר ידני נחשבת גם היא
  const priceChanged = (r) =>
    Boolean(r.sku?.trim()) &&
    Number(r.unitPrice) > 0 &&
    !(r.fromNote && r.sku.trim() === r.originalSku && Number(r.unitPrice) === r.originalPrice);

  // ── מה כתוב היום במחירון, לכל מוצר שבתעודה ──
  //
  // מוצג מתחת לשדה המחיר כמו בטופס התעודה הרגיל, נחוץ כדי לומר בשורה שהמחיר
  // ישתנה במחירון הקבוצתי, וכדי לא לשלוח מחיר שזהה למה שכבר במחירון.
  // ההכרעה לאיזה מחירון המחיר נכתב היא של השרת.
  const pricedRows = useMemo(() => [...rows, ...deposits], [rows, deposits]);
  const { expectedFor } = useExpectedPrices(customerId, pricedRows);

  const inGroupPriceList = (r) => expectedFor(r.sku)?.source === "groupPriceList";

  // כישלון כאן אינו מבטל את התעודה שכבר נשמרה — רק אומר במפורש שהמחירון
  // לא עודכן
  const savePricesToPriceList = async () => {
    const items = validRows
      .filter(priceChanged)
      .filter((r) => {
        const known = expectedFor(r.sku);
        // מחיר שזהה למה שכבר במחירון — אין מה לשמור
        return !(isPriceListSource(known?.source) && known.unitPrice === Number(r.unitPrice));
      })
      .map((r) => ({ sku: r.sku.trim(), price: Number(r.unitPrice) }));
    if (!items.length || !customerId) return;

    try {
      // applyToGroup: השרת כותב כל מוצר למחירון שממנו הוא מתומחר
      const res = await CustomerPriceListServices.upsertItems(customerId, { items, applyToGroup: true });
      notifySuccess(res.message);
    } catch (err) {
      notifyError(
        `התעודה עודכנה, אבל המחיר לא נשמר במחירון: ${err?.response?.data?.message || err.message}`
      );
    }
  };

  const addRow = () => setRows((prev) => [...prev, emptyRow()]);

  // הקלדה רצופה בלי עכבר, כמו בטופס התעודה הרגיל: בחירת מוצר מעבירה
  // לכמות, ו-Enter שם עובר לשורה הבאה ופותח חדשה אם זו האחרונה
  const keys = useRowEntryKeys({
    rows,
    addRow,
    hasItem: (r) => !!r.sku?.trim(),
    onScan: (i) => {
      updateRow(i, "quantity", "");
      notifyError('נראה שנסרק ברקוד בשדה הכמות — הערך נמחק. לסריקה יש להשתמש בשדה "הקלדת ברקוד"');
    },
  });
  // שורה שנשכחה באמצע: נכנסת מעל השורה שנלחצה, כדי שסדר התעודה יישמר.
  // הכפתור שבתחתית ממשיך להוסיף בסוף
  const insertRow = (index) =>
    setRows((prev) => [...prev.slice(0, index), emptyRow(), ...prev.slice(index)]);

  const removeRow = (index) => setRows((prev) => prev.filter((_, i) => i !== index));

  const addByBarcode = (product) => {
    if (!product?.sku) return;
    setRows((prev) => {
      if (prev.some((r) => String(r.sku) === String(product.sku))) {
        notifyError(`${product.name} כבר נמצא בתעודה`);
        return prev;
      }
      const filled = {
        sku: String(product.sku),
        name: product.name,
        barcode: product.barcode || "",
        quantity: "1",
        unitPrice: "",
        fromNote: false,
      };
      const emptyIndex = prev.findIndex((r) => !r.sku?.trim());
      if (emptyIndex === -1) return [...prev, filled];
      return prev.map((r, i) => (i === emptyIndex ? filled : r));
    });
  };

  const validRows = useMemo(
    () => rows.filter((r) => r.sku?.trim() && Number(r.quantity) > 0),
    [rows]
  );

  // שורות שהיו על התעודה ואי אפשר לשלוח אותן — הן לא יישמרו, וזו סחורה
  // שנעלמת מהמסמך. חוסמות את השמירה במקום להיעלם בשקט.
  const brokenRows = useMemo(
    () => rows.filter((r) => r.fromNote && !(r.sku?.trim() && Number(r.quantity) > 0)),
    [rows]
  );

  const itemsTotal = validRows.reduce(
    (sum, r) => sum + (Number(r.unitPrice) || 0) * (Number(r.quantity) || 0),
    0
  );
  // פיקדון שהוסר אינו בשורות התעודה ואין לו מחיר משם — מתומחר מהמחירון
  const depositsTotal = deposits.reduce(
    (sum, d) =>
      sum + (d.unitPrice ?? (Number(expectedFor(d.sku)?.unitPrice) || 0)) * (Number(d.quantity) || 0),
    0
  );
  const preview = itemsTotal + depositsTotal + (Number(shippingCost) || 0) - (Number(discount) || 0);

  const changeCustomer = (id) => {
    // ניקוי הבורר אינו "בלי לקוח" — לתעודה תמיד יש לקוח, וחוזרים למקורי
    setCustomerId(id || originalCustomerId);
    setWholeCatalog(false);
  };

  const save = async () => {
    if (!validRows.length) return notifyError("תעודה חייבת לכלול לפחות שורה אחת עם כמות");
    if (brokenRows.length) {
      return notifyError(
        `יש ${brokenRows.length} שורות מהתעודה בלי מוצר או בלי כמות — הן יימחקו מהתעודה. ` +
          `יש להשלים אותן או להסיר אותן במפורש.`
      );
    }
    // מוצר פיקדון שנוסף גם כשורה רגילה: הכמות שברשימת הפיקדון גוברת, והשורה
    // הייתה נעלמת בשמירה
    const typedDeposit = deposits.find((d) => d.sku && validRows.some((r) => r.sku.trim() === d.sku));
    if (typedDeposit) {
      return notifyError(
        `"${typedDeposit.name}" כבר ברשימת הפיקדון — יש לשנות שם את הכמות ולהסיר את השורה`
      );
    }
    if (badDeposits.length) {
      return notifyError("יש להזין כמות פיקדון — 0 אם אין לחייב פיקדון");
    }

    setSaving(true);
    try {
      const res = await BillingServices.updateDeliveryNote(note._id, {
        items: validRows.map((r) => ({
          sku: r.sku.trim(),
          quantity: Number(r.quantity),
          // מחיר ריק = ייקבע מהמחירון. שורה קיימת תמיד נושאת מחיר, ולכן
          // זה רלוונטי רק לשורה שנוספה עכשיו
          unitPrice: r.unitPrice === "" ? undefined : Number(r.unitPrice),
        })),
        issuedAt,
        manualReference: manualReference.trim(),
        notes,
        shippingCost: Number(shippingCost) || 0,
        discount: Number(discount) || 0,
        ...(customerChanged ? { customerId } : {}),
        // רק כשיש פיקדון בתעודה; רשימה ריקה = הכול לפי החישוב
        ...(deposits.length
          ? {
              depositOverrides: deposits
                .filter((d) => d.manual)
                .map((d) => ({ product: d.id, quantity: Number(d.quantity) })),
            }
          : {}),
      });
      notifySuccess(res.message);
      // אחרי השמירה ולא לפניה: מחיר שנכנס למחירון כשהתעודה לא עודכנה היה
      // משנה ללקוח את המחיר בלי שום תעודה שמסבירה למה
      await savePricesToPriceList();
      onSaved?.(res.note);
    } catch (err) {
      notifyError(err?.response?.data?.message || err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="min-w-0 shadow-xs bg-white dark:bg-gray-800 mb-6 border-r-4 border-blue-500">
      <CardBody>
        <div className="mb-4">
          <h3 className="font-semibold text-lg">עריכת תעודה {note.number}</h3>
          <p className="text-sm text-gray-500">
            אחרי השמירה התעודה תישלח שוב למדפסת, והסנכרון מההזמנה יפסיק לעדכן
            אותה — התיקון שנעשה כאן הוא האמת.
          </p>
        </div>

        <div className="mb-4 max-w-md">
          <Label>
            <span>לקוח</span>
            <CustomerPicker className="mt-1" value={customerId} onChange={changeCustomer} />
          </Label>
          {customerChanged && (
            <p className="text-xs text-yellow-700 dark:text-yellow-500 mt-2 flex items-start gap-2">
              <FiAlertTriangle className="mt-0.5 shrink-0" />
              <span>
                התעודה תעבור ללקוח שנבחר ותחויב אצלו, באותו מספר ובאותם מחירים.
                היא תודפס מחדש (מקור + העתק) על השם החדש
                {note.order ? ", וההזמנה עצמה נשארת על הלקוח הקודם" : ""}.
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-4 mb-4">
          <Label className="w-48">
            <span>תאריך המסירה</span>
            <Input
              className="mt-1"
              type="date"
              value={issuedAt}
              onChange={(e) => setIssuedAt(e.target.value)}
            />
          </Label>

          <Label className="w-48">
            <span>מספר תעודה בפנקס</span>
            <Input
              className="mt-1"
              value={manualReference}
              onChange={(e) => setManualReference(e.target.value)}
              placeholder="אופציונלי"
            />
          </Label>

          <Label className="w-36">
            <span>דמי משלוח</span>
            <Input
              className="mt-1"
              type="number"
              min="0"
              step="0.01"
              value={shippingCost}
              onChange={(e) => setShippingCost(e.target.value)}
            />
          </Label>

          <Label className="w-36">
            <span>הנחה נוספת</span>
            <Input
              className="mt-1"
              type="number"
              min="0"
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </Label>
        </div>

        {/* האחוז שעל התעודה הוא של הלקוח המקורי; אחרי החלפה השרת מחשב לפי
            החדש, ומה שכתוב כאן כבר לא היה נכון */}
        {customerChanged ? (
          <p className="text-xs text-green-700 dark:text-green-500 mb-3">
            אם ללקוח שנבחר יש הנחה קבועה — היא תחושב בשרת בשמירה ותתווסף להנחה שכאן.
          </p>
        ) : Number(note.discountPercent) > 0 && (
          <p className="text-xs text-green-700 dark:text-green-500 mb-3">
            ללקוח יש הנחה קבועה של {note.discountPercent}% — היא מחושבת בשרת
            ומתווספת להנחה שכאן.
          </p>
        )}

        <p className="text-xs text-yellow-700 dark:text-yellow-500 mb-4 flex items-start gap-2">
          <FiAlertTriangle className="mt-0.5 shrink-0" />
          <span>
            שינוי תאריך המסירה מזיז את התעודה לחודש חיוב אחר. אם היא כבר
            נכללה בתצוגה מקדימה של סגירת חודש — כדאי לבדוק שם שוב.
          </span>
        </p>

        <div className="mb-4 max-w-sm">
          <BarcodeInput onPick={addByBarcode} hint="הוספת שורה לפי ברקוד ואז Enter" />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-2">
          <p className="text-sm font-medium">שורות</p>
          <CatalogScopeToggle
            knownSkus={knownSkus}
            wholeCatalog={wholeCatalog}
            onChange={setWholeCatalog}
          />
        </div>
        {rows.map((row, i) => (
          // items-start: הרמז שמתחת לשדה המחיר מגביה רק את העמודה שלו
          <div key={i} className="flex flex-wrap gap-2 mb-2 items-start">
            <div className="flex-1 min-w-[220px]">
              <ProductPicker
                value={row.sku}
                onChange={(sku) => {
                  updateRow(i, "sku", sku);
                  // ניקוי הבחירה (X) אינו סיבה לקפוץ לשדה הכמות
                  if (sku) keys.focusQuantity(i);
                }}
                onlySkus={pickerSkus}
                selectRef={keys.itemRef(i)}
              />
              {/* שורה שהייתה על התעודה ואין לה מוצר בקטלוג — בלי הסימון
                  הזה היא פשוט נעלמת בשמירה, וזו סחורה שיצאה ולא תחויב */}
              {row.fromNote && !row.sku && (
                <p className="mt-1 text-xs text-red-600">
                  {row.name ? `"${row.name}" — ` : ""}אין לשורה מק"ט. יש לבחור מוצר
                  מהקטלוג, אחרת היא תרד מהתעודה.
                </p>
              )}
            </div>
            <div className="w-28">
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="כמות"
                value={row.quantity}
                ref={keys.quantityRef(i)}
                onChange={(e) => updateRow(i, "quantity", e.target.value)}
                onKeyDown={(e) => keys.onQuantityKeyDown(e, i)}
              />
            </div>
            <div className="w-28">
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder="מחיר יח'"
                value={row.unitPrice}
                onChange={(e) => updateRow(i, "unitPrice", e.target.value)}
                onKeyDown={(e) => keys.onRowEnter(e, i)}
              />
              {/* מחיר שנשאר כפי שהיה על התעודה אינו נשמר במחירון, ולכן מוצג
                  לצידו רק מה שכתוב במחירון היום */}
              <ExpectedPrice known={expectedFor(row.sku)} typed={row.unitPrice} kept={!priceChanged(row)} />
            </div>
            {/* מוצר שמתומחר מהמחירון הקבוצתי: המחיר החדש נשמר שם, ולכן משנה
                את המחיר לכל לקוחות הקבוצה ולא רק ללקוח שבתעודה */}
            {priceChanged(row) &&
              inGroupPriceList(row) &&
              Number(row.unitPrice) !== expectedFor(row.sku).unitPrice && (
                <span className="py-2 text-xs text-yellow-700 dark:text-yellow-500 shrink-0">
                  ישתנה במחירון הקבוצתי — לכל לקוחות הקבוצה
                </span>
              )}
            <button
              type="button"
              onClick={() => insertRow(i)}
              className="p-2 text-gray-500 hover:text-gray-800 dark:hover:text-gray-200"
              title="הוספת שורה מעל שורה זו"
              aria-label="הוספת שורה מעל שורה זו"
            >
              <FiPlus />
            </button>
            <button
              type="button"
              onClick={() => removeRow(i)}
              disabled={rows.length === 1}
              className="p-2 text-red-500 disabled:opacity-30"
              title="הסרת שורה"
            >
              <FiTrash2 />
            </button>
          </div>
        ))}

        <Button size="small" layout="outline" onClick={addRow} className="mt-2">
          <FiPlus className="ml-1" /> שורה
        </Button>
        {deposits.length > 0 && (
          <div className="mt-4">
            <p className="text-sm font-medium mb-2">פיקדון</p>
            {deposits.map((d) => (
              <div key={d.id} className="flex flex-wrap gap-2 mb-2 items-center">
                <span className="flex-1 min-w-[220px] text-sm text-gray-700 dark:text-gray-300">
                  {d.name}
                </span>
                <div className="w-28">
                  <Input
                    type="number"
                    min="0"
                    step="1"
                    aria-label={`כמות ${d.name}`}
                    value={d.quantity}
                    onChange={(e) => updateDeposit(d.id, { quantity: e.target.value, manual: true })}
                  />
                </div>
                {d.manual ? (
                  <button
                    type="button"
                    className="text-xs text-blue-700 dark:text-blue-400 underline"
                    onClick={() =>
                      updateDeposit(d.id, { manual: false, quantity: d.autoQuantity ?? d.quantity })
                    }
                  >
                    נקבע ידנית — חזרה לחישוב אוטומטי
                  </button>
                ) : (
                  <span className="text-xs text-gray-600 dark:text-gray-400">
                    מחושב בשמירה לפי המשקאות
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => updateDeposit(d.id, { quantity: "0", manual: true })}
                  className="p-2 text-red-500"
                  title="בלי פיקדון"
                  aria-label={`הסרת ${d.name}`}
                >
                  <FiTrash2 />
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-gray-500 mt-2">
          מחיר ששונה כאן נשמר גם במחירון ויתפוס בתעודה הבאה — במחירון
          הקבוצתי אם המוצר מתומחר ממנו (לכל לקוחות הקבוצה), אחרת במחירון
          הלקוח. אפשר לשנות אותו אחר כך במחירון.
        </p>

        <Label className="mt-4">
          <span>הערות (מופיעות על התעודה ועל החשבונית)</span>
          <Input className="mt-1" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Label>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="text-sm">
            <p>
              סה"כ לפני מע"מ:{" "}
              <span className="font-semibold text-lg">{shekel(preview)} ₪</span>
            </p>
            <p className="text-xs text-gray-500">
              שורות {shekel(itemsTotal)} ₪
              {depositsTotal > 0 && ` · פיקדון ${shekel(depositsTotal)} ₪`}
              {Number(shippingCost) > 0 && ` · משלוח ${shekel(shippingCost)} ₪`}
              {Number(discount) > 0 && ` · הנחה ${shekel(discount)} ₪`}
              {Number(note.discountPercent) > 0 &&
                ` · ועוד ${note.discountPercent}% הנחת לקוח`}
            </p>
          </div>

          <div className="flex gap-2">
            {brokenRows.length > 0 && (
              <p className="text-sm text-red-600 self-center">
                {brokenRows.length} שורות מהתעודה חסרות מוצר או כמות
              </p>
            )}
            <Button layout="outline" onClick={onCancel} disabled={saving}>
              ביטול
            </Button>
            <Button
              onClick={save}
              disabled={saving || !validRows.length || brokenRows.length > 0}
            >
              {saving ? "שומר..." : "שמירה והדפסה מחדש"}
            </Button>
          </div>
        </div>
      </CardBody>
    </Card>
  );
};

export default DeliveryNoteEditor;
