// src/utils/deliveryNotesExcel.js
// ייצוא תעודות המשלוח של חודש לאקסל, לשליחה ללקוח.
//
// בקשת הלקוחה (02/12/2026): לקוחה מבקשת כל חודש את פירוט התעודות עם
// סכומים, כמו שהתוכנה הקודמת הוציאה — שורה לכל מוצר בכל תעודה, מחיר וסכום
// כולל מע"מ, וסך הכול בראש הקובץ.
//
// המחירים במערכת שמורים לפני מע"מ, והקובץ מציג כולל מע"מ (כמו הדוח הישן).
// שורה פטורה (isVatFree) נשארת בלי תוספת. הנחה ומשלוח של תעודה מופיעים
// בשורה משלהם, והנחה מחושבת כהפרש מול הסכום שהשרת חישב לתעודה — כך סכום
// השורות של כל תעודה שווה בדיוק לסכום שמודפס עליה, בלי פער עיגול.
import dayjs from "dayjs";
import * as XLSX from "xlsx";

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const withVat = (amount, vatFree, rate) =>
  round2(vatFree ? Number(amount || 0) : Number(amount || 0) * (1 + rate));

const customerLabel = (note) => {
  const s = note.customerSnapshot || {};
  return [s.name, s.customerNumber].filter(Boolean).join("-");
};

/**
 * שורות הפירוט: מוצר לכל שורה, ועוד שורות משלוח/הנחה לפי הצורך.
 * @returns {{rows: object[], grandTotal: number, summary: object[], customers: string[]}}
 */
export const buildDeliveryNotesRows = (notes = [], vatRate = 0.18) => {
  const rows = [];
  const summary = [];
  const customers = [...new Set(notes.map(customerLabel).filter(Boolean))];
  let grandTotal = 0;

  for (const note of notes) {
    const totals = note.totals || {};
    const base = {
      customer: customerLabel(note),
      number: note.number,
      date: note.issuedAt ? dayjs(note.issuedAt).format("DD/MM/YYYY HH:mm") : "",
      invoice: note.billing?.icountDocNum || "",
    };

    let linesSum = 0;
    for (const item of note.items || []) {
      const amount = withVat(item.lineTotal, item.isVatFree, vatRate);
      linesSum += amount;
      rows.push({
        ...base,
        sku: item.sku || "",
        name: item.name || "",
        quantity: Number(item.quantity) || 0,
        unitPrice: withVat(item.unitPrice, item.isVatFree, vatRate),
        amount,
        category: item.categoryName || "",
      });
    }

    // משלוח חייב במע"מ תמיד (lib/billing/vat.js)
    const shipping = withVat(totals.shipping ?? note.shippingCost, false, vatRate);
    if (shipping) {
      linesSum += shipping;
      rows.push({ ...base, sku: "", name: "דמי משלוח", quantity: 1, unitPrice: shipping, amount: shipping, category: "" });
    }

    const noteTotal = round2(totals.total ?? linesSum);
    const gap = round2(noteTotal - linesSum);
    // פער של אגורות בלי הנחה הוא עיגול המע"מ (שורה מול מסמך) — נבלע בשורה
    // האחרונה של התעודה. כל פער אחר מוצג בשורה משלו ולא מוסתר: הנחה, או
    // "התאמה" כשאין הנחה ובכל זאת הסכומים לא נפגשים
    const hasDiscount = Number(totals.discount ?? note.discount) > 0;
    if (gap && (hasDiscount || Math.abs(gap) >= 0.5)) {
      const name = hasDiscount ? "הנחה" : "התאמה לסכום התעודה";
      rows.push({ ...base, sku: "", name, quantity: 1, unitPrice: gap, amount: gap, category: "" });
    } else if (gap && (note.items || []).length) {
      rows[rows.length - 1].amount = round2(rows[rows.length - 1].amount + gap);
    }

    grandTotal += noteTotal;
    summary.push({
      ...base,
      beforeVat: round2(totals.beforeVat ?? note.total),
      vat: round2(totals.vat),
      total: noteTotal,
    });
  }

  return { rows, summary, customers, grandTotal: round2(grandTotal) };
};

const monthRange = (month) => {
  const start = dayjs(`${month}-01`);
  return `${start.format("DD/MM/YYYY")}-${start.endOf("month").format("DD/MM/YYYY")}`;
};

const money = (n) =>
  Number(n || 0).toLocaleString("he-IL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** בונה את חוברת האקסל. company: { name, vatNumber } מהגדרות החנות. */
export const buildDeliveryNotesWorkbook = ({ notes, vatRate, month, company = {} }) => {
  const { rows, summary, customers, grandTotal } = buildDeliveryNotesRows(notes, vatRate);
  // יותר מלקוח אחד (חיפוש שתפס כמה) — מוסיפים עמודת לקוח כדי שהשורות לא
  // יתערבבו. ללקוח אחד השם כבר בכותרת
  const manyCustomers = customers.length > 1;
  const who = manyCustomers ? `${customers.length} לקוחות` : customers[0] || "";

  const companyLine = [company.name, company.vatNumber && `ח.פ ${company.vatNumber}`]
    .filter(Boolean)
    .join("   ");
  const title = `תעודות משלוח ${monthRange(month)} - ${who} - סך הכל: ${money(grandTotal)} ש"ח כולל מע"מ`;

  const headers = [
    ...(manyCustomers ? ["לקוח"] : []),
    "מספר תעודה",
    "תאריך",
    'מק"ט',
    "תיאור המוצר",
    "כמות",
    'מחיר ליחידה כולל מע"מ',
    'סכום כולל מע"מ',
    "קטגוריה",
    "חשבונית",
  ];
  const body = rows.map((r) => [
    ...(manyCustomers ? [r.customer] : []),
    r.number,
    r.date,
    r.sku,
    r.name,
    r.quantity,
    r.unitPrice,
    r.amount,
    r.category,
    r.invoice,
  ]);
  const amountCol = headers.indexOf('סכום כולל מע"מ');
  const totalRow = headers.map((_, i) =>
    i === amountCol ? grandTotal : i === amountCol - 1 ? 'סה"כ' : ""
  );

  const detail = XLSX.utils.aoa_to_sheet([
    [companyLine],
    [title],
    [],
    headers,
    ...body,
    [],
    totalRow,
  ]);
  detail["!cols"] = headers.map((h) =>
    ({ "תיאור המוצר": { wch: 42 }, תאריך: { wch: 17 }, לקוח: { wch: 28 } })[h] || { wch: 13 }
  );
  setMoneyFormat(detail, [amountCol - 1, amountCol], 4, 4 + body.length + 2);

  const summarySheet = XLSX.utils.aoa_to_sheet([
    [title],
    [],
    [...(manyCustomers ? ["לקוח"] : []), "מספר תעודה", "תאריך", 'לפני מע"מ', 'מע"מ', 'סה"כ כולל מע"מ', "חשבונית"],
    ...summary.map((s) => [
      ...(manyCustomers ? [s.customer] : []),
      s.number,
      s.date,
      s.beforeVat,
      s.vat,
      s.total,
      s.invoice,
    ]),
    [],
    [...(manyCustomers ? [""] : []), 'סה"כ', "", "", "", grandTotal, ""],
  ]);
  summarySheet["!cols"] = [...(manyCustomers ? [{ wch: 28 }] : []), { wch: 12 }, { wch: 17 }, { wch: 12 }, { wch: 12 }, { wch: 15 }, { wch: 12 }];
  const off = manyCustomers ? 1 : 0;
  setMoneyFormat(summarySheet, [off + 2, off + 3, off + 4], 3, 3 + summary.length + 2);

  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, detail, "פירוט תעודות");
  XLSX.utils.book_append_sheet(book, summarySheet, "סיכום לפי תעודה");
  // גיליון מימין לשמאל, כמו בדוח הישן
  book.Workbook = { Views: [{ RTL: true }] };

  const fileName = `תעודות משלוח ${month}${manyCustomers || !who ? "" : ` - ${who}`}.xlsx`
    .replace(/[\\/:*?"<>|]/g, "");
  return { book, fileName, count: notes.length, grandTotal };
};

// הורדה ב-Blob ולא ב-XLSX.writeFile — אותו שיקול כמו בדוח הרכישות
// (PurchaseReports.jsx): writeFile בוחר דרך כתיבה לפי זיהוי סביבה
export const downloadWorkbook = (book, fileName) => {
  const buffer = XLSX.write(book, { bookType: "xlsx", type: "array" });
  const url = URL.createObjectURL(
    new Blob([buffer], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    })
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

// שני מקומות עשרוניים בתאים המספריים של העמודות הכספיות
function setMoneyFormat(sheet, cols, fromRow, toRow) {
  for (let r = fromRow; r <= toRow; r += 1) {
    for (const c of cols) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell && cell.t === "n") cell.z = "#,##0.00";
    }
  }
}
