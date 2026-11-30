// בדיקות לבורר הלקוח במסך סגירת החודש.
//
// מה שהן שומרות עליו:
// 1. הקלדת חלק משם הלקוח או ממספרו מצמצמת את הרשימה אליו, גם בכמה מילים
//    ובכל סדר, ובלי להתאים למספר התעודות או לסכום שבתווית.
// 2. בחירה מהרשימה היא הלקוח שהתצוגה המקדימה נשלחת עליו.

import React from "react";
import { createRoot } from "react-dom/client";
import { act } from "react-dom/test-utils";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/services/BillingServices", () => ({
  default: {
    getNotesMonth: async () => ({ started: false }),
    getIcountMode: vi.fn(() => Promise.resolve({ demo: false })),
    getOpenCustomers: vi.fn(),
    previewMonth: vi.fn(() => Promise.resolve({ results: [], failures: [] })),
    closeMonth: vi.fn(),
  },
}));

vi.mock("@/utils/toast", () => ({
  notifyError: vi.fn(),
  notifySuccess: vi.fn(),
}));

import BillingServices from "@/services/BillingServices";
import MonthlyBilling from "@/pages/MonthlyBilling";

const CUSTOMERS = [
  { id: "c1", name: "טבולה קום", customerNumber: "553", noteCount: 4, netTotal: 1200 },
  { id: "c2", name: "מאפיית השכונה", customerNumber: "210", noteCount: 2, netTotal: 300 },
  { id: "c3", name: "קפה ברחוב", customerNumber: "", noteCount: 1, netTotal: 80 },
];

const flush = () => act(() => new Promise((r) => setTimeout(r, 0)));

const optionTexts = () =>
  [...document.querySelectorAll('[id^="react-select-"][id*="-option-"]')].map(
    (el) => el.textContent
  );

// react-select מגיב לאירועי input אמיתיים, ולא להשמה ישירה של value
const typeInto = (input, text) => {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};

describe("MonthlyBilling — בורר לקוח", () => {
  let container;
  let root;

  beforeEach(async () => {
    BillingServices.getOpenCustomers.mockResolvedValue({ customers: CUSTOMERS });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <MonthlyBilling />
        </MemoryRouter>
      );
    });
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  const input = () => document.getElementById("billing-customer");

  it("הקלדת שם או מספר לקוח מצמצמת את הרשימה", async () => {
    await act(async () => {
      input().focus();
      typeInto(input(), "מאפי");
    });
    expect(optionTexts()).toHaveLength(1);
    expect(optionTexts()[0]).toContain("מאפיית השכונה");

    await act(async () => typeInto(input(), "553"));
    expect(optionTexts()).toHaveLength(1);
    expect(optionTexts()[0]).toContain("טבולה קום");

    // כמה מילים, בכל סדר
    await act(async () => typeInto(input(), "קום 553"));
    expect(optionTexts()).toHaveLength(1);
    expect(optionTexts()[0]).toContain("טבולה קום");
  });

  it("מספר התעודות והסכום שבתווית אינם נכנסים לחיפוש", async () => {
    await act(async () => {
      input().focus();
      // 4 מופיע רק בתווית "4 תעודות" של טבולה קום
      typeInto(input(), "4");
    });
    expect(optionTexts()).toHaveLength(0);
  });

  it("לקוח בלי שם ומספר שאינו מחרוזת מוצגים בלי לקרוס", async () => {
    act(() => root.unmount());
    BillingServices.getOpenCustomers.mockResolvedValue({
      customers: [{ id: "c9", name: "", customerNumber: 777, noteCount: 1, netTotal: 10 }],
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <MonthlyBilling />
        </MemoryRouter>
      );
    });
    await flush();

    await act(async () => {
      input().focus();
      typeInto(input(), "777");
    });
    expect(optionTexts()).toEqual([expect.stringContaining("777 — ללא שם")]);
  });

  it("הלקוח שנבחר מהחיפוש הוא זה שהתצוגה המקדימה נשלחת עליו", async () => {
    await act(async () => {
      input().focus();
      typeInto(input(), "קפה");
    });
    const option = document.querySelector('[id^="react-select-"][id*="-option-"]');
    await act(async () => {
      option.click();
    });

    const previewButton = [...container.querySelectorAll("button")].find((b) =>
      b.textContent.includes("תצוגה מקדימה")
    );
    await act(async () => previewButton.click());

    expect(BillingServices.previewMonth).toHaveBeenCalledWith(
      expect.objectContaining({ customer: "c3" })
    );
  });

  it("תעודות זיכוי: מורידות מהסכום, ונשלחות לפי הסימון", async () => {
    BillingServices.previewMonth.mockResolvedValue({
      month: "2026-10",
      invoicesCreated: 1,
      customersProcessed: 1,
      failures: [],
      results: [
        {
          customerId: "c3",
          invoices: [{ netTotal: 850 }],
          notes: [
            { id: "n1", number: 1001, issuedAt: "2026-10-05", netTotal: 1000, categories: [] },
          ],
          creditNotes: [
            { id: "k1", number: 9001, issuedAt: "2026-10-06", reason: "החזרה", total: 150, blocked: null },
            { id: "k2", number: 9002, issuedAt: "2026-10-07", reason: "גדול", total: 5000, blocked: "הזיכוי גדול מסכום החשבונית" },
          ],
        },
      ],
    });
    BillingServices.closeMonth.mockResolvedValue({ message: "ok", results: [], failures: [] });

    await act(async () => {
      input().focus();
      typeInto(input(), "קפה");
    });
    await act(async () => {
      document.querySelector('[id^="react-select-"][id*="-option-"]').click();
    });
    const button = (text) =>
      [...container.querySelectorAll("button")].find((b) => b.textContent.includes(text));
    await act(async () => button("תצוגה מקדימה").click());
    await flush();

    expect(container.textContent).toContain("-150.00 ₪");
    expect(container.textContent).toContain("850.00 ₪");
    expect(container.textContent).toContain("לא תיכנס לחשבונית: הזיכוי גדול מסכום החשבונית");
    expect(container.querySelector("input[aria-label='תעודת זיכוי 9002']").checked).toBe(false);

    const confirm = [...container.querySelectorAll("label")]
      .find((l) => l.textContent.includes("בדקתי את הרשימה"))
      .querySelector("input");
    await act(async () => confirm.click());
    await act(async () => button("הפק 1 חשבוניות").click());
    await flush();

    expect(BillingServices.closeMonth).toHaveBeenCalledWith(
      expect.objectContaining({ notes: ["n1"], creditNotes: ["k1"] })
    );
  });

  it("מעבר מוקדם לחודש הבא: הכפתור שולח start=true והמסך מתעדכן", async () => {
    const base = { currentMonth: "2026-11", nextMonth: "2026-12", maxDaysAhead: 7, canStart: true };
    const get = vi
      .spyOn(BillingServices, "getNotesMonth")
      .mockResolvedValue({ ...base, notesMonth: "2026-11", started: false });
    BillingServices.setNotesMonth = vi.fn(() =>
      Promise.resolve({ ...base, notesMonth: "2026-12", started: true })
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    act(() => root.unmount());
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <MonthlyBilling />
        </MemoryRouter>
      );
    });
    await flush();

    const button = [...container.querySelectorAll("button")].find((b) =>
      b.textContent.includes("להתחיל את חודש 12/2026")
    );
    await act(async () => button.click());
    await flush();

    expect(BillingServices.setNotesMonth).toHaveBeenCalledWith(true, "2026-12");
    expect(container.textContent).toContain("תעודות חדשות נרשמות בחודש 12/2026");
    expect(container.textContent).toContain("חזרה לחודש 11/2026");
    get.mockRestore();
  });
});
