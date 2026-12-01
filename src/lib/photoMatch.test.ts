import { describe, expect, it } from "vitest";
import { fileNameWords, matchPhotoToChild } from "./photoMatch";

// Made-up names only (POPIA: no real children's data in tests).
const kids = [
  { id: "a", firstName: "Testa", lastName: "Mokoena" },
  { id: "b", firstName: "Lwazi", lastName: "Mokoena" },
  { id: "c", firstName: "Zoë", lastName: "van der Berg" },
  { id: "d", firstName: "Lwazi", lastName: "Dube" },
];

describe("fileNameWords", () => {
  it("drops the extension, folders, digits and separators", () => {
    expect(fileNameWords("Photos/Testa_Mokoena (2).JPG")).toEqual(["testa", "mokoena"]);
  });
});

describe("matchPhotoToChild", () => {
  it("matches a full name in any order", () => {
    expect(matchPhotoToChild("mokoena-testa.jpg", kids)).toEqual({ childId: "a", how: "full name" });
    expect(matchPhotoToChild("Zoe van der Berg.png", kids)).toEqual({ childId: "c", how: "full name" });
  });

  it("matches a first name only when no other child has it", () => {
    expect(matchPhotoToChild("Testa.jpg", kids)).toEqual({ childId: "a", how: "first name only" });
  });

  it("refuses a name that fits several children", () => {
    expect(matchPhotoToChild("Lwazi.jpg", kids).childId).toBeNull();
    expect(matchPhotoToChild("Mokoena.jpg", kids).childId).toBeNull();
  });

  it("refuses unknown names and nameless files", () => {
    expect(matchPhotoToChild("IMG_2041.jpg", kids)).toEqual({ childId: null, reason: "No child with this name" });
    expect(matchPhotoToChild("2041.jpg", kids)).toEqual({ childId: null, reason: "No name in the file name" });
  });
});
