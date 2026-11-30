import { describe, expect, it } from "vitest";
import { findSaIdNumbers, labelledFields, parseScannedDocument, parseSmartIdBarcode, titleCase } from "./documentFields";

// Made-up people and numbers only (POPIA). makeId builds a valid SA ID
// from a date and sequence by adding the Luhn check digit.
function makeId(yymmdd: string, seq: string): string {
  const first12 = `${yymmdd}${seq}08`;
  for (let c = 0; c <= 9; c++) {
    const id = first12 + c;
    let sum = 0;
    for (let i = 0; i < 13; i++) {
      let d = Number(id[12 - i]);
      if (i % 2 === 1) {
        d *= 2;
        if (d > 9) d -= 9;
      }
      sum += d;
    }
    if (sum % 10 === 0) return id;
  }
  throw new Error("unreachable");
}

const child = makeId("220314", "0123");
const mum = makeId("900101", "0456");
const dad = makeId("880921", "5123");

describe("parseSmartIdBarcode", () => {
  it("reads the fixed fields", () => {
    expect(parseSmartIdBarcode(`TESTER|JANE ANNE|F|RSA|${mum}|01 JAN 1990|RSA|CITIZEN|12 AUG 2023|12345|123456789|1234567890`)).toEqual({
      surname: "Tester",
      names: "Jane Anne",
      sex: "FEMALE",
      idNumber: mum,
      dateOfBirth: "1990-01-01",
    });
  });

  it("rejects other barcodes and bad ID numbers", () => {
    expect(parseSmartIdBarcode("hello world")).toBeNull();
    expect(parseSmartIdBarcode(`A|B|M|RSA|1234567890123|x`)).toBeNull();
  });
});

describe("findSaIdNumbers", () => {
  it("finds ID numbers with spaces, in order, without repeats", () => {
    const spaced = `${mum.slice(0, 6)} ${mum.slice(6, 10)} ${mum.slice(10)}`;
    const found = findSaIdNumbers([`Identity number ${child}`, "Mother", `ID No: ${spaced}`, `again ${child}`]);
    expect(found.map((f) => f.idNumber)).toEqual([child, mum]);
    expect(found[0]).toMatchObject({ dateOfBirth: "2022-03-14", gender: "FEMALE", line: 0 });
  });

  it("fixes letters misread for digits, but only when the check digit agrees", () => {
    const misread = dad.replace(/0/g, "O").replace(/1/g, "l");
    expect(findSaIdNumbers([misread]).map((f) => f.idNumber)).toEqual([dad]);
  });

  it("ignores a number with one wrong digit, and ordinary words", () => {
    const wrong = dad.slice(0, 12) + ((Number(dad[12]) + 1) % 10);
    expect(findSaIdNumbers([wrong, "SURNAME SIBISI BOSSIES"])).toEqual([]);
  });
});

describe("labelledFields", () => {
  it("takes the value after the label, or on the next line", () => {
    expect(
      labelledFields([
        "REPUBLIC OF SOUTH AFRICA",
        "Surname / Van: TESTER",
        "Forenames / Voorname",
        "LERATO GRACE",
        "Date of birth 2022-03-14",
        "Sex: Female",
      ])
    ).toEqual({ surname: "Tester", forenames: "Lerato Grace", dateOfBirth: "2022-03-14", sex: "Female" });
  });

  it("doesn't take the next label as a value", () => {
    expect(labelledFields(["Surname", "Forenames", "LERATO"])).toEqual({ forenames: "Lerato" });
  });
});

describe("titleCase", () => {
  it("capitalises each name part", () => {
    expect(titleCase("VAN DER MERWE")).toBe("Van Der Merwe");
    expect(titleCase("o'brien-smith")).toBe("O'Brien-Smith");
  });
});

describe("parseScannedDocument", () => {
  const today = new Date("2026-11-30T10:00:00Z");

  it("splits a birth certificate into child, mother and father", () => {
    const people = parseScannedDocument(
      [
        "REPUBLIC OF SOUTH AFRICA",
        "BIRTH CERTIFICATE",
        `Identity number / Identiteitsnommer ${child}`,
        "Surname / Van",
        "TESTER",
        "Forenames / Voorname",
        "LERATO GRACE",
        "Date of birth 2022-03-14",
        "MOTHER / MOEDER",
        "Surname / Van: SAMPLE",
        "Forenames / Voorname: JANE",
        `Identity number ${mum}`,
        "FATHER / VADER",
        "Surname TESTER",
        "Forenames JOHN PETER",
        `Identity number ${dad}`,
      ],
      null,
      today
    );
    expect(people).toEqual([
      { role: "child", firstName: "Lerato Grace", lastName: "Tester", idNumber: child, dateOfBirth: "2022-03-14", sex: "FEMALE" },
      { role: "mother", firstName: "Jane", lastName: "Sample", idNumber: mum, dateOfBirth: "1990-01-01", sex: "FEMALE" },
      { role: "father", firstName: "John Peter", lastName: "Tester", idNumber: dad, dateOfBirth: "1988-09-21", sex: "MALE" },
    ]);
  });

  it("handles labels like \"Mother's surname\"", () => {
    const people = parseScannedDocument(["Mother's surname: SAMPLE", "Mother's forenames: JANE"], null, today);
    expect(people).toEqual([{ role: "mother", firstName: "Jane", lastName: "Sample", idNumber: "", dateOfBirth: "", sex: "" }]);
  });

  it("places ID numbers by age and sex when there are no headings", () => {
    const people = parseScannedDocument([`${dad}`, `${child}`, `${mum}`], null, today);
    expect(people.map((p) => [p.role, p.idNumber])).toEqual([
      ["child", child],
      ["mother", mum],
      ["father", dad],
    ]);
  });

  it("reads a parent's ID book as that parent", () => {
    const people = parseScannedDocument(["Surname", "SAMPLE", "Forenames", "JANE", mum], null, today);
    expect(people).toEqual([{ role: "mother", firstName: "Jane", lastName: "Sample", idNumber: mum, dateOfBirth: "1990-01-01", sex: "FEMALE" }]);
  });

  it("prefers the smart ID barcode", () => {
    const people = parseScannedDocument(["blurry text"], `TESTER|JOHN|M|RSA|${dad}|21 SEP 1988|RSA|CITIZEN`, today);
    expect(people).toEqual([{ role: "father", firstName: "John", lastName: "Tester", idNumber: dad, dateOfBirth: "1988-09-21", sex: "MALE" }]);
  });

  it("returns nothing when nothing matched", () => {
    expect(parseScannedDocument(["hello", "world"], null, today)).toEqual([]);
  });
});
