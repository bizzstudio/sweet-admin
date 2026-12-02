import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { buildDeliveryNotesRows, buildDeliveryNotesWorkbook } from "./deliveryNotesExcel";

const note = (over = {}) => ({
  number: 211285,
  issuedAt: "2026-11-02T09:46:00.000Z",
  customerSnapshot: { name: "המרכז לטכנולוגיה חינוכית", customerNumber: "616" },
  billing: { icountDocNum: "2471" },
  items: [
    { sku: "39", name: "חלב 3%", quantity: 32, unitPrice: 6.21, lineTotal: 198.72, categoryName: "חלב" },
    { sku: "900", name: "תפוחים", quantity: 2, unitPrice: 10, lineTotal: 20, isVatFree: true },
  ],
  totals: { shipping: 0, discount: 0, beforeVat: 218.72, vat: 35.77, total: 254.49 },
  ...over,
});

describe("buildDeliveryNotesRows", () => {
  it("adds VAT to taxable lines only, rows sum to the note total", () => {
    const { rows, grandTotal } = buildDeliveryNotesRows([note()], 0.18);
    expect(rows[0].unitPrice).toBe(7.33);
    expect(rows[0].amount).toBe(234.49);
    expect(rows[1].amount).toBe(20);
    expect(rows[1].unitPrice).toBe(10);
    expect(grandTotal).toBe(254.49);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(254.49, 2);
  });

  it("shows discount and shipping as their own rows", () => {
    const n = note({
      totals: { shipping: 30, discount: 20, beforeVat: 228.72, vat: 0, total: 250 },
    });
    const { rows } = buildDeliveryNotesRows([n], 0.18);
    const names = rows.map((r) => r.name);
    expect(names).toContain("דמי משלוח");
    expect(names).toContain("הנחה");
    expect(rows.find((r) => r.name === "דמי משלוח").amount).toBe(35.4);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(250, 2);
  });
});

describe("gaps", () => {
  it("a few agorot of VAT rounding fold into the last line, no extra row", () => {
    const n = note({ totals: { shipping: 0, discount: 0, beforeVat: 218.72, vat: 35.78, total: 254.5 } });
    const { rows } = buildDeliveryNotesRows([n], 0.18);
    expect(rows).toHaveLength(2);
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBeCloseTo(254.5, 2);
  });

  it("a real gap without a discount gets its own visible row", () => {
    const n = note({ totals: { shipping: 0, discount: 0, beforeVat: 218.72, vat: 35.77, total: 264.49 } });
    const { rows } = buildDeliveryNotesRows([n], 0.18);
    expect(rows.at(-1).name).toBe("התאמה לסכום התעודה");
    expect(rows.at(-1).amount).toBe(10);
  });

  it("credit lines (negative quantity) stay negative", () => {
    const n = note({
      items: [{ sku: "2103", name: "ממרח", quantity: -24, unitPrice: 1.7, lineTotal: -40.8 }],
      totals: { shipping: 0, discount: 0, beforeVat: -40.8, vat: -7.34, total: -48.14 },
    });
    const { rows, grandTotal } = buildDeliveryNotesRows([n], 0.18);
    expect(rows[0].amount).toBe(-48.14);
    expect(grandTotal).toBe(-48.14);
  });
});

describe("buildDeliveryNotesWorkbook", () => {
  it("written file opens right-to-left with money formats", () => {
    const { book } = buildDeliveryNotesWorkbook({ notes: [note()], vatRate: 0.18, month: "2026-11" });
    const back = XLSX.read(XLSX.write(book, { bookType: "xlsx", type: "array" }), { type: "array", cellNF: true });
    expect(back.Workbook.Views[0].RTL).toBe(true);
    expect(back.Sheets["פירוט תעודות"].G5.z).toBe("#,##0.00");
  });

  it("one customer: name in title, no customer column, RTL", () => {
    const { book, fileName } = buildDeliveryNotesWorkbook({
      notes: [note(), note({ number: 211286 })],
      vatRate: 0.18,
      month: "2026-11",
      company: { name: "המתוקיה של בני", vatNumber: "515007037" },
    });
    const grid = XLSX.utils.sheet_to_json(book.Sheets["פירוט תעודות"], { header: 1 });
    expect(grid[0][0]).toContain("515007037");
    expect(grid[1][0]).toContain("01/11/2026-30/11/2026");
    expect(grid[1][0]).toContain("המרכז לטכנולוגיה חינוכית-616");
    expect(grid[1][0]).toContain("508.98");
    expect(grid[3][0]).toBe("מספר תעודה");
    expect(book.Workbook.Views[0].RTL).toBe(true);
    expect(fileName).toBe("תעודות משלוח 2026-11 - המרכז לטכנולוגיה חינוכית-616.xlsx");
  });

  it("several customers: adds a customer column", () => {
    const other = note({ customerSnapshot: { name: "פתאל", customerNumber: "722" } });
    const { book } = buildDeliveryNotesWorkbook({ notes: [note(), other], vatRate: 0.18, month: "2026-10" });
    const grid = XLSX.utils.sheet_to_json(book.Sheets["פירוט תעודות"], { header: 1 });
    expect(grid[3][0]).toBe("לקוח");
    expect(grid[1][0]).toContain("2 לקוחות");
  });
});
